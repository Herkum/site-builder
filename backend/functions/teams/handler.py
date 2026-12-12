import json
import os
import re
import time
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
family_table = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Fields a coach may edit on a team they coach. Name, season, and who
# coaches it stay with admins.
COACH_FIELDS = {"description", "photo"}
# Team Parents (family role, TODO.md §0): parents or guardians of the
# team's players, not staff. They sign in to the family portal for the
# team's contact list and events.
MAX_TEAM_PARENTS = 6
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


def _apply_fields(team, body, site_id, fields):
    """Copies the allowed fields from body onto team; returns an error or None."""
    if "name" in fields and "name" in body:
        team["name"] = str(body.get("name") or "").strip()[:100]
    if "season_id" in fields and "season_id" in body:
        season_id = body.get("season_id") or ""
        if season_id and not seasons_table.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item"):
            return "That season doesn't exist."
        team["season_id"] = season_id
    if "division" in fields and "division" in body:
        team["division"] = str(body.get("division") or "").strip()[:60]
    if "description" in fields and "description" in body:
        team["description"] = str(body.get("description") or "")[:2000]
    if "photo" in fields and "photo" in body:
        team["photo"] = str(body.get("photo") or "")[:500]
    if "coach_emails" in fields and "coach_emails" in body:
        emails = body.get("coach_emails") or []
        if not isinstance(emails, list):
            return "Invalid coaches."
        emails = sorted({str(e).strip().lower() for e in emails})
        coaches = {
            m["email"]
            for m in staff_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
            if "coach" in _roles(m)
        }
        if any(e not in coaches for e in emails):
            return "Coaches must be on the club staff with the Coach role."
        team["coach_emails"] = emails
    if "team_parent_emails" in fields and "team_parent_emails" in body:
        emails = body.get("team_parent_emails") or []
        if not isinstance(emails, list) or len(emails) > MAX_TEAM_PARENTS:
            return f"Up to {MAX_TEAM_PARENTS} team parents."
        emails = sorted({str(e).strip().lower() for e in emails} - {""})
        if any(not EMAIL_RE.fullmatch(e) or len(e) > 254 for e in emails):
            return "Check the team parents' emails."
        # New ones must be a parent or guardian of one of the team's players
        # (ones already set stay, even if their child has moved on).
        added = set(emails) - set(team.get("team_parent_emails") or [])
        if added:
            players = players_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
            parents = {
                str(g.get("email") or "").strip().lower()
                for p in players
                if p.get("team_id") == team.get("team_id")
                for g in p.get("guardians") or []
            }
            if added - parents:
                return "Team parents must be a parent or guardian of one of the team's players."
        team["team_parent_emails"] = emails
    if not team.get("name"):
        return "Give the team a name."
    return None


def _sync_family(team, before, after):
    """Keeps the Family index (infra/dynamodb.tf) in step with a team's
    Team Parents; every current one is re-put, repairing failed writes."""
    link = f"{team['site_id']}#team_parent#{team['team_id']}"
    for email in set(before) - set(after):
        family_table.delete_item(Key={"email": email, "link": link})
    for email in after:
        family_table.put_item(Item={"email": email, "link": link, "site_id": team["site_id"], "kind": "team_parent", "ref_id": team["team_id"]})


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
    site_id, team_id = params.get("site_id"), params.get("team_id")

    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return _response(404, {"error": "not found"})
    is_admin = "admin" in _roles(member)
    all_fields = {"name", "season_id", "division", "description", "photo", "coach_emails", "team_parent_emails"}

    if method == "POST" and not team_id:
        if not is_admin:
            return _response(403, {"error": "Only club admins can add teams."})
        team = {
            "site_id": site_id,
            "team_id": str(uuid.uuid4()),
            "coach_emails": [],
            "team_parent_emails": [],
            # New teams go to the end; order is only ever set here.
            "order": int(time.time() * 1000),
        }
        error = _apply_fields(team, _body(event), site_id, all_fields)
        if error:
            return _response(400, {"error": error})
        teams_table.put_item(Item=team)
        _sync_family(team, [], team["team_parent_emails"])
        _refresh_site(site_id)
        return _response(201, team)

    team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id else None
    if team is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        if is_admin:
            fields = all_fields | {"order"}
        elif email in (team.get("coach_emails") or []):
            fields = COACH_FIELDS
        else:
            return _response(403, {"error": "You can only edit teams you coach."})
        body = _body(event)
        before = list(team.get("team_parent_emails") or [])
        error = _apply_fields(team, body, site_id, fields)
        if error:
            return _response(400, {"error": error})
        if "order" in fields and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
            team["order"] = body["order"]
        teams_table.put_item(Item=team)
        _sync_family(team, before, team.get("team_parent_emails") or [])
        _refresh_site(site_id)
        return _response(200, team)

    if method == "DELETE":
        if not is_admin:
            return _response(403, {"error": "Only club admins can delete teams."})
        games = schedule_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        count = sum(1 for g in games if g.get("team_id") == team_id)
        if count:
            return _response(400, {"error": f"“{team['name']}” has {count} scheduled item(s). Delete those first."})
        players = players_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        count = sum(1 for p in players if p.get("team_id") == team_id)
        if count:
            return _response(400, {"error": f"“{team['name']}” has {count} player(s) on its roster. Move or delete them first."})
        teams_table.delete_item(Key={"site_id": site_id, "team_id": team_id})
        _sync_family(team, team.get("team_parent_emails") or [], [])
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
