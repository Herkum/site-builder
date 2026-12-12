import json
import os
import re
import uuid
from datetime import datetime
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
family_table = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Modelled on basketball-website's Players: one row per player per team
# (a player on two teams, or back next season, is another row). Public
# fields can appear on the site through Roster blocks; PRIVATE_FIELDS
# never do (the renderers don't read them) and coaches only see them for
# their own teams (see the sites Lambda). Minors' data: keep it minimal.
PUBLIC_TEXT = {"first_name": 50, "last_name": 50, "position": 30, "height": 12, "photo": 500, "bio": 2000}
# Whole numbers only (weight in pounds).
# Rows saved before this may hold free text, which renders as is.
WHOLE_NUMBERS = {"grade": (re.compile(r"[0-9]{1,2}"), "Grade is a number (e.g. 8)."),
                 "weight": (re.compile(r"[0-9]{1,3}"), "Weight is a number of pounds (e.g. 150).")}
PRIVATE_TEXT = {"email": 254, "phone": 40}
# birth_date is private unless birth_date_public is true.
PRIVATE_FIELDS = ("birth_date", "email", "phone", "guardians")
GUARDIAN_TEXT = {"name": 100, "relationship": 30, "phone": 40, "email": 254}
MAX_GUARDIANS = 4
NUMBER_RE = re.compile(r"[0-9]{1,3}")
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def _caller_email(event):
    # Club access is granted by email (see the Staff table), so only a
    # verified email counts. HTTP API passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email

# Staff roles. A person can hold several in one club:
#   admin          - everything
#   site_builder   - pages, design (club settings), and publishing
#   content_editor - schedule, events, and news for every team
#   coach          - their own teams (coach_emails): roster, schedule, details
ROLES = ("admin", "site_builder", "content_editor", "coach")


def _roles(member):
    """A staff row's roles. Rows written before people could hold several
    roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)



def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def _apply_fields(player, body):
    """Copies editable fields from body onto player; returns an error or None."""
    for field, limit in {**PUBLIC_TEXT, **PRIVATE_TEXT}.items():
        if field in body:
            value = str(body.get(field) or "")
            player[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    if "number" in body:
        number = str(body.get("number") if body.get("number") is not None else "").strip()
        if number and not NUMBER_RE.fullmatch(number):
            return "Jersey numbers are up to three digits."
        player["number"] = number
    for field, (pattern, message) in WHOLE_NUMBERS.items():
        if field in body:
            value = str(body.get(field) if body.get(field) is not None else "").strip()
            if value and not pattern.fullmatch(value):
                return message
            player[field] = value
    if "birth_date_public" in body:
        player["birth_date_public"] = body.get("birth_date_public") is True
    if "birth_date" in body:
        value = body.get("birth_date") or ""
        if value and not _valid_date(value):
            return "Birth date must be YYYY-MM-DD."
        player["birth_date"] = value
    if "guardians" in body:
        guardians = body.get("guardians") or []
        if not isinstance(guardians, list) or len(guardians) > MAX_GUARDIANS:
            return f"Up to {MAX_GUARDIANS} parents or guardians."
        cleaned = []
        for g in guardians:
            if not isinstance(g, dict):
                return "Invalid parent or guardian."
            entry = {field: str(g.get(field) or "").strip()[:limit] for field, limit in GUARDIAN_TEXT.items()}
            if not any(entry.values()):
                continue
            if entry["email"] and not EMAIL_RE.fullmatch(entry["email"]):
                return f"Check the email for {entry['name'] or 'a parent or guardian'}."
            cleaned.append(entry)
        player["guardians"] = cleaned
    if player.get("email") and not EMAIL_RE.fullmatch(player["email"]):
        return "Check the player's email."
    if not player.get("first_name") and not player.get("last_name"):
        return "Add the player's name."
    return None


def _family_emails(player):
    """Who the player's row lets sign in: guardians as parents, and the
    player's own email (the family Lambda decides whether a player may
    actually sign in: 13 or older, or approved by a parent)."""
    parents = {str(g.get("email") or "").strip().lower() for g in player.get("guardians") or []} - {""}
    own = str(player.get("email") or "").strip().lower()
    return {"parent": parents, "player": {own} if own else set()}


def _sync_family(site_id, player_id, before, after):
    """Keeps the Family index (infra/dynamodb.tf) in step with a player's
    emails. Every current email is re-put, so a write that failed before is
    repaired by the next save."""
    for kind in ("parent", "player"):
        link = f"{site_id}#{kind}#{player_id}"
        for email in before.get(kind, set()) - after.get(kind, set()):
            family_table.delete_item(Key={"email": email, "link": link})
        for email in after.get(kind, set()):
            family_table.put_item(Item={"email": email, "link": link, "site_id": site_id, "kind": kind, "ref_id": player_id})


def _refresh_site(site_id):
    """Asks the publish Lambda to bring the club's live site up to date. It
    runs async and republishes only if what the site shows has changed, so
    calling it after every save is cheap. A failure must not fail the save:
    the nightly check catches up."""
    try:
        lambda_client.invoke(FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id = params.get("site_id"), params.get("player_id")

    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return _response(404, {"error": "not found"})
    is_admin = "admin" in _roles(member)

    def may_use(team_id):
        """Admins manage every roster; coaches the teams they coach."""
        team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id else None
        return team is not None and (is_admin or email in (team.get("coach_emails") or []))

    if method == "POST" and not player_id:
        body = _body(event)
        if not may_use(body.get("team_id")):
            return _response(400 if is_admin else 403, {"error": "Choose one of your teams."})
        player = {
            "site_id": site_id,
            "player_id": str(uuid.uuid4()),
            "team_id": body["team_id"],
            "number": "",
            "birth_date": "",
            "birth_date_public": False,
            # Set only by a parent, in the family portal (under-13s).
            "sign_in_allowed": False,
            "grade": "",
            "weight": "",
            "guardians": [],
            **{field: "" for field in {**PUBLIC_TEXT, **PRIVATE_TEXT}},
        }
        error = _apply_fields(player, body)
        if error:
            return _response(400, {"error": error})
        players_table.put_item(Item=player)
        _sync_family(site_id, player["player_id"], {}, _family_emails(player))
        _refresh_site(site_id)
        return _response(201, player)

    player = players_table.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item") if player_id else None
    if player is None:
        return _response(404, {"error": "not found"})
    if not may_use(player.get("team_id")):
        return _response(403, {"error": "You can only change your own teams' rosters."})

    if method == "PUT":
        body = _body(event)
        if "team_id" in body and body["team_id"] != player.get("team_id"):
            if not may_use(body.get("team_id")):
                return _response(400 if is_admin else 403, {"error": "Choose one of your teams."})
            player["team_id"] = body["team_id"]
        before = _family_emails(player)
        error = _apply_fields(player, body)
        if error:
            return _response(400, {"error": error})
        if _family_emails(player)["player"] != before["player"]:
            # A parent's approval was for the old address.
            player["sign_in_allowed"] = False
        players_table.put_item(Item=player)
        _sync_family(site_id, player_id, before, _family_emails(player))
        _refresh_site(site_id)
        return _response(200, player)

    if method == "DELETE":
        # Files are records (contracts): an admin deletes them first, and
        # their history stays in the log.
        files = files_table.query(IndexName="by_player", KeyConditionExpression=Key("player_id").eq(player_id)).get("Items", [])
        count = sum(1 for f in files if f.get("status") == "ready")
        if count:
            return _response(400, {"error": f"This player has {count} file(s). Delete them first."})
        players_table.delete_item(Key={"site_id": site_id, "player_id": player_id})
        _sync_family(site_id, player_id, _family_emails(player), {})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
