import json
import os
import re
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
family_table = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])

# The family portal (TODO.md §0): what Parents, Players, and Team Parents
# see of a club, and the family's own contact edits. None of them are
# staff; access comes from verified email on club data:
#   parent      - a guardian email on a player: that player's profile,
#                 team schedule, and contacts (phones, the player's email,
#                 and approving an under-13's sign-in)
#   player      - the player's own email, if 13 or older or approved by a
#                 parent: their profile and team schedule
#   team_parent - listed on a team (team_parent_emails): its schedule and
#                 contact list; events go through the schedule Lambda
# The Family table only finds candidates; everything is re-checked against
# the player and team rows here. Guardian emails stay admin-only: they
# decide who can see a child's details and files.
SIGN_IN_AGE = 13
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
SITE_FIELDS = ("site_id", "name", "slug", "logo", "theme", "published_at")
TEAM_FIELDS = ("team_id", "name", "division", "season_id", "photo", "description")
# The player's own view of their record: no guardians.
OWN_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "position", "grade", "height", "weight",
              "photo", "bio", "birth_date", "birth_date_public", "email", "phone")
CONTACT_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "guardians")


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
    # Access is granted by email, so only a verified email counts. HTTP API
    # passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _query_all(table, site_id):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _today():
    return datetime.now(timezone.utc).date()


def _age(birth_date, today):
    try:
        born = datetime.strptime(str(birth_date), "%Y-%m-%d").date()
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def _needs_approval(player, today):
    """Under 13, or no birth date: a parent must approve the player's own
    sign-in (COPPA). Kept in step with the sites Lambda."""
    age = _age(player.get("birth_date") or "", today)
    return age is None or age < SIGN_IN_AGE


def _guardian_emails(player):
    return {str(g.get("email") or "").strip().lower() for g in player.get("guardians") or []} - {""}


def _own_email(player):
    return str(player.get("email") or "").strip().lower()


def _access(site_id, email):
    """This email's family access to the club, re-checked against the rows:
    {"parent": [players], "player": [players], "team_parent": [teams]}."""
    today = _today()
    access = {"parent": [], "player": [], "team_parent": []}
    # An admin disabled this person's access to the club (Edit Access).
    if blocks_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
        return access
    links = family_table.query(KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    for link in links:
        if link.get("site_id") != site_id:
            continue
        kind, ref_id = link.get("kind"), link.get("ref_id")
        if kind == "team_parent":
            team = teams_table.get_item(Key={"site_id": site_id, "team_id": ref_id}).get("Item")
            if team and email in (team.get("team_parent_emails") or []):
                access["team_parent"].append(team)
            continue
        player = players_table.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item")
        if not player:
            continue
        if kind == "parent" and email in _guardian_emails(player):
            access["parent"].append(player)
        elif kind == "player" and _own_email(player) == email:
            if not _needs_approval(player, today) or player.get("sign_in_allowed") is True:
                access["player"].append(player)
    return access


def _child_view(player, today):
    """A parent's view of their child: the whole record, plus whether the
    child's own sign-in needs (or has) the parent's approval."""
    return {**player, "needs_approval": _needs_approval(player, today), "sign_in_allowed": player.get("sign_in_allowed") is True}


def _sync_player_link(site_id, player_id, before, after):
    """Keeps the Family index's player link in step with the player's email."""
    link = f"{site_id}#player#{player_id}"
    if before and before != after:
        family_table.delete_item(Key={"email": before, "link": link})
    if after:
        family_table.put_item(Item={"email": after, "link": link, "site_id": site_id, "kind": "player", "ref_id": player_id})


def _get(site, access):
    site_id = site["site_id"]
    today = _today()
    children, me, team_parent = access["parent"], access["player"], access["team_parent"]
    team_ids = {p.get("team_id") for p in children + me} | {t["team_id"] for t in team_parent}
    teams = [t for t in _query_all(teams_table, site_id) if t["team_id"] in team_ids]
    # Their teams' schedule, plus club-wide events.
    schedule = [g for g in _query_all(schedule_table, site_id) if g.get("team_id") in team_ids or g.get("team_id") == ""]
    rosters = {}
    if team_parent:
        mine = {t["team_id"] for t in team_parent}
        for p in _query_all(players_table, site_id):
            if p.get("team_id") in mine:
                rosters.setdefault(p["team_id"], []).append({f: p.get(f, "") for f in CONTACT_FIELDS})
    return _response(200, {
        "site": {f: site.get(f) for f in SITE_FIELDS},
        "roles": [r for r in ("parent", "team_parent", "player") if access[r]],
        "children": [_child_view(p, today) for p in children],
        "me": [{f: p.get(f, "") for f in OWN_FIELDS} for p in me],
        "teams": [{f: t.get(f, "") for f in TEAM_FIELDS} | {"team_parent": t["team_id"] in {x["team_id"] for x in team_parent}}
                  for t in teams],
        "schedule": schedule,
        "locations": _query_all(locations_table, site_id),
        "rosters": rosters,
    })


def _update_child(site_id, player, body):
    """A parent's edits: phones, the player's own email, and approving an
    under-13's sign-in. Names, numbers, team, birth date, and guardian
    emails stay with the club's admins and coaches."""
    before = _own_email(player)
    if "phone" in body:
        player["phone"] = str(body.get("phone") or "").strip()[:40]
    if "email" in body:
        value = str(body.get("email") or "").strip()[:254]
        if value and not EMAIL_RE.fullmatch(value):
            return _response(400, {"error": "Check the player's email."})
        player["email"] = value
        if value.lower() != before:
            player["sign_in_allowed"] = False  # an approval was for the old address
    if "guardians" in body:
        guardians = body.get("guardians")
        current = player.get("guardians") or []
        if not isinstance(guardians, list) or len(guardians) != len(current) or not all(isinstance(g, dict) for g in guardians):
            return _response(400, {"error": "Invalid parent or guardian."})
        for entry, change in zip(current, guardians):
            if "phone" in change:
                entry["phone"] = str(change.get("phone") or "").strip()[:40]
    if "sign_in_allowed" in body:
        player["sign_in_allowed"] = body.get("sign_in_allowed") is True
    players_table.put_item(Item=player)
    _sync_player_link(site_id, player["player_id"], before, _own_email(player))
    return _response(200, _child_view(player, _today()))


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id = params.get("site_id"), params.get("player_id")

    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    access = _access(site_id, email) if site else None
    # No family access looks the same as no such club.
    if not access or not any(access.values()):
        return _response(404, {"error": "not found"})

    if method == "GET" and not player_id:
        return _get(site, access)

    if method == "PUT" and player_id:
        player = next((p for p in access["parent"] if p["player_id"] == player_id), None)
        if player is None:
            return _response(404, {"error": "not found"})
        return _update_child(site_id, player, _body(event))

    return _response(400, {"error": "unsupported request"})
