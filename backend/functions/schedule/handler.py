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
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Modelled on basketball-website's Schedule: one row per game, practice, or
# event. Location is free text plus an optional address for a map link (no
# Locations table yet). The kinds keep different fields (KIND_FIELDS):
# games are matchups with scores; events are informational, may run
# several days, and may be for every team (team_id ""); practices are a
# time and place. Fields that don't apply to a kind are blanked on save.
KINDS = ("game", "practice", "event")
HOME_AWAY = ("home", "away", "neutral")
TEXT_LIMITS = {
    "title": 100,
    "time": 40,
    "end_time": 40,
    "opponent": 100,
    "location": 150,
    "address": 200,
    "notes": 500,
    "details": 3000,
    "link": 500,
}
# location_id points at a saved venue (the locations Lambda); location and
# address are free text from before saved venues, still rendered when a row
# has no location_id.
COMMON_FIELDS = {"date", "time", "location_id", "location", "address"}
KIND_FIELDS = {
    # Games carry `tags` (e.g. League, Playoffs); `title` is the single label
    # games had before tags, still shown when a game has no tags.
    # Games and events can link a photo album (album_id, the albums Lambda).
    "game": COMMON_FIELDS | {"opponent", "home_away", "title", "tags", "our_score", "opponent_score", "notes", "album_id"},
    # Times are 24-hour "HH:MM" from a time picker (shown as "6:00 PM"); empty
    # means not set yet. Practices and events have a start (`time`) and an
    # end; games just a start.
    "practice": COMMON_FIELDS | {"end_time", "notes"},
    "event": COMMON_FIELDS | {"title", "end_date", "end_time", "details", "link", "album_id"},
}
BLANKS = {**{field: "" for field in TEXT_LIMITS}, "tags": [], "location_id": "", "album_id": "", "end_date": "", "our_score": "", "opponent_score": "", "home_away": "home"}
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
MAX_TAGS, TAG_LIMIT = 6, 30
SCORE_RE = re.compile(r"[0-9]{1,3}")
TIME_RE = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")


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


def _apply_fields(game, body):
    """Copies editable fields from body onto game; returns an error or None.
    team_id is checked by the handler, which knows who may use which team."""
    if "kind" in body:
        if body.get("kind") not in KINDS:
            return "Choose game, practice, or event."
        game["kind"] = body["kind"]
    if "home_away" in body:
        if body.get("home_away") not in HOME_AWAY:
            return "Choose home, away, or neutral."
        game["home_away"] = body["home_away"]
    if "date" in body:
        if not _valid_date(body.get("date")):
            return "Choose a date."
        game["date"] = body["date"]
    if "end_date" in body:
        value = body.get("end_date") or ""
        if value and not _valid_date(value):
            return "Choose an end date."
        game["end_date"] = value
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            game[field] = str(body.get(field) or "").strip()[:limit]
    for field in ("time", "end_time"):
        if field in body and game.get(field) and not TIME_RE.fullmatch(game[field]):
            return "Times must be HH:MM (24-hour)."
    if "tags" in body:
        tags = body.get("tags") or []
        if not isinstance(tags, list):
            return "Invalid tags."
        cleaned = []
        for tag in tags:
            tag = str(tag).strip()[:TAG_LIMIT]
            if tag and tag.lower() not in {t.lower() for t in cleaned}:
                cleaned.append(tag)
        if len(cleaned) > MAX_TAGS:
            return f"Up to {MAX_TAGS} tags."
        game["tags"] = cleaned
        if cleaned:
            game["title"] = ""  # tags replace the old single label
    if "location_id" in body:
        location_id = str(body.get("location_id") or "")
        if location_id and not locations_table.get_item(Key={"site_id": game["site_id"], "location_id": location_id}).get("Item"):
            return "That location doesn't exist."
        game["location_id"] = location_id
        if location_id:
            # The saved venue replaces any old free-text place.
            game["location"] = ""
            game["address"] = ""
    if "album_id" in body:
        album_id = str(body.get("album_id") or "")
        if album_id and not albums_table.get_item(Key={"site_id": game["site_id"], "album_id": album_id}).get("Item"):
            return "That photo album doesn't exist."
        game["album_id"] = album_id
    for field in ("our_score", "opponent_score"):
        if field in body:
            value = str(body.get(field) if body.get(field) is not None else "").strip()
            if value and not SCORE_RE.fullmatch(value):
                return "Scores must be whole numbers."
            game[field] = value
    for field, blank in BLANKS.items():
        if field not in KIND_FIELDS[game["kind"]]:
            game[field] = list(blank) if isinstance(blank, list) else blank
    if not game.get("date"):
        return "Choose a date."
    if game["kind"] == "game" and not game.get("opponent"):
        return "Who is the game against?"
    if game["kind"] == "event" and not game.get("title"):
        return "Give the event a name."
    # ISO dates compare correctly as strings.
    if game.get("end_date") and game["end_date"] < game["date"]:
        return "The event ends before it starts."
    if game.get("link") and not LINK_RE.fullmatch(game["link"]):
        return "The link must start with http:// or https://"
    return None


def _refresh_site(site_id):
    """Asks the publish Lambda to bring the club's live site up to date. It
    runs async and republishes only if what the site shows has changed, so
    calling it after every save is cheap. A failure must not fail the save:
    the nightly check catches up."""
    try:
        lambda_client.invoke(FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


def _club_teams(site_id):
    return teams_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, game_id = params.get("site_id"), params.get("game_id")

    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    # Team Parents aren't staff: they get in through a team that lists them.
    if site is not None and member is None:
        if not any(email in (t.get("team_parent_emails") or []) for t in _club_teams(site_id)):
            site = None
        elif blocks_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
            site = None  # access disabled (Edit Access)
    if site is None:
        return _response(404, {"error": "not found"})
    # Admins and content editors schedule every team (and club-wide
    # events); coaches only the teams they coach; Team Parents only their
    # teams' events.
    is_admin = bool(_roles(member) & {"admin", "content_editor"})

    def may_use(team_id, kind):
        """Admins schedule any team and club-wide events (team_id ""); coaches
        only the teams they coach; Team Parents only events, for their teams."""
        if not team_id:
            return kind == "event" and is_admin
        team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item")
        if team is None:
            return False
        if is_admin or email in (team.get("coach_emails") or []):
            return True
        return kind == "event" and email in (team.get("team_parent_emails") or [])

    def team_error(kind):
        if kind != "event":
            return "Choose one of your teams."
        return "Choose a team." if is_admin else "Choose one of your teams. Only admins add events for every team."

    if method == "POST" and not game_id:
        body = _body(event)
        game = {"site_id": site_id, "game_id": str(uuid.uuid4()), "team_id": "", "kind": "game", **BLANKS}
        error = _apply_fields(game, body)
        if error:
            return _response(400, {"error": error})
        team_id = str(body.get("team_id") or "")
        if not may_use(team_id, game["kind"]):
            return _response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        game["team_id"] = team_id
        schedule_table.put_item(Item=game)
        _refresh_site(site_id)
        return _response(201, game)

    game = schedule_table.get_item(Key={"site_id": site_id, "game_id": game_id}).get("Item") if game_id else None
    if game is None:
        return _response(404, {"error": "not found"})
    if not is_admin and not may_use(game.get("team_id"), game.get("kind")):
        return _response(403, {"error": "You can only change your own teams' schedules."})

    if method == "PUT":
        body = _body(event)
        error = _apply_fields(game, body)
        if error:
            return _response(400, {"error": error})
        team_id = str(body.get("team_id") or "") if "team_id" in body else game.get("team_id", "")
        # Re-checked even when unchanged: changing an event into a game
        # needs a team.
        if not may_use(team_id, game["kind"]):
            return _response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        game["team_id"] = team_id
        schedule_table.put_item(Item=game)
        _refresh_site(site_id)
        return _response(200, game)

    if method == "DELETE":
        schedule_table.delete_item(Key={"site_id": site_id, "game_id": game_id})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
