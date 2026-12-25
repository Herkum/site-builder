import os
import re
import uuid

import boto3

from common import (audited, caller_email, caller_families, family_player_ids, json_body, json_response, query_all, refresh_site, staff_member, staff_roles, team_parent_ids, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])

# One row per game, practice, or event (after basketball-website's Schedule).
# Kinds keep different fields (KIND_FIELDS; the rest are blanked on save):
# games have matchups and scores; events may run several days and be club-wide
# (team_id ""); practices are a time and place.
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
# location_id is a saved venue; free-text location/address (from before
# venues) render only without it.
COMMON_FIELDS = {"date", "time", "location_id", "location", "address"}
KIND_FIELDS = {
    # Games carry `tags` (the old single `title` shows when there are none).
    # Games and events can link an album.
    "game": COMMON_FIELDS | {"opponent", "home_away", "title", "tags", "our_score", "opponent_score", "notes", "album_id"},
    # Times are 24-hour "HH:MM" ("" = not set). Practices and events have a
    # start and end; games a start.
    "practice": COMMON_FIELDS | {"end_time", "notes"},
    # Events may be a sponsor's (`sponsor_id`, admins and content editors).
    "event": COMMON_FIELDS | {"title", "end_date", "end_time", "details", "link", "album_id", "sponsor_id"},
}
BLANKS = {**{field: "" for field in TEXT_LIMITS}, "tags": [], "location_id": "", "album_id": "", "sponsor_id": "", "end_date": "", "our_score": "", "opponent_score": "", "home_away": "home"}
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
MAX_TAGS, TAG_LIMIT = 6, 30
SCORE_RE = re.compile(r"[0-9]{1,3}")
TIME_RE = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")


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
        if not valid_date(body.get("date")):
            return "Choose a date."
        game["date"] = body["date"]
    if "end_date" in body:
        value = body.get("end_date") or ""
        if value and not valid_date(value):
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
    if "sponsor_id" in body:
        sponsor_id = str(body.get("sponsor_id") or "")
        if sponsor_id and not sponsors_table.get_item(Key={"site_id": game["site_id"], "sponsor_id": sponsor_id}).get("Item"):
            return "That sponsor doesn't exist."
        game["sponsor_id"] = sponsor_id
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


def _sponsor_limit_error(site, game, before=None):
    """A sponsor's events are capped by its level's `event_limit` (unset =
    no cap), counting its events dated within its sponsorship (start_date to
    end_date, either open). Checked when an event becomes a sponsor's or
    moves; events already over a lowered cap stay."""
    sponsor_id = game.get("sponsor_id")
    if game.get("kind") != "event" or not sponsor_id:
        return None
    if before and before.get("sponsor_id") == sponsor_id and before.get("date") == game.get("date"):
        return None
    sponsor = sponsors_table.get_item(Key={"site_id": site["site_id"], "sponsor_id": sponsor_id}).get("Item") or {}
    levels = site.get("sponsor_levels") if isinstance(site.get("sponsor_levels"), list) else []
    level = next((lv for lv in levels if isinstance(lv, dict) and lv.get("name") == sponsor.get("tier")), {})
    limit = level.get("event_limit")
    if limit is None:
        return None
    start, end = sponsor.get("start_date") or "", sponsor.get("end_date") or ""

    def in_window(row):
        date = str(row.get("date") or "")
        return (not start or date >= start) and (not end or date <= end)

    if not in_window(game):
        return None  # outside the sponsorship: not counted
    used = sum(
        1
        for row in query_all(schedule_table, site["site_id"])
        if row.get("kind") == "event" and row.get("sponsor_id") == sponsor_id and row.get("game_id") != game["game_id"] and in_window(row)
    )
    if used >= int(limit):
        name = sponsor.get("name") or "This sponsor"
        if int(limit) == 0:
            return f"{name}'s level ({sponsor.get('tier')}) includes no sponsor events."
        return f"{name}'s level ({sponsor.get('tier')}) includes {int(limit)} event{'' if int(limit) == 1 else 's'}, and they're used."
    return None


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, game_id = params.get("site_id"), params.get("game_id")

    member = staff_member(site_id, email)
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if site is None:
        return json_response(404, {"error": "not found"})
    is_admin = bool(staff_roles(member) & {"admin", "club_manager", "content_editor"})
    scorekeeper = "scorekeeper" in staff_roles(member)
    event_teams = set() if is_admin else team_parent_ids(site_id, email, family_player_ids(caller_families(site, email)))
    if member is None and not event_teams:
        return json_response(404, {"error": "not found"})

    def may_use(team_id, kind):
        """Admins schedule any team and club-wide events (team_id ""); coaches
        only the teams they coach; Scorekeepers games (not practices or events)
        of any team; Team Parents only events, for their teams."""
        if not team_id:
            return kind == "event" and is_admin
        team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item")
        if team is None:
            return False
        if is_admin or email in (team.get("coach_emails") or []):
            return True
        if kind == "game" and scorekeeper:
            return True
        return kind == "event" and team_id in event_teams

    def team_error(kind):
        if kind == "practice" and scorekeeper:
            return "Scorekeepers add and update games only. Practices are for the team's coaches."
        if kind != "event":
            return "Choose one of your teams."
        return "Choose a team." if is_admin else "Choose one of your teams. Only admins add events for every team."

    if method == "POST" and not game_id:
        body = json_body(event)
        if not is_admin:
            body.pop("sponsor_id", None)
        game = {"site_id": site_id, "game_id": str(uuid.uuid4()), "team_id": "", "kind": "game", **BLANKS}
        error = _apply_fields(game, body)
        if error:
            return json_response(400, {"error": error})
        team_id = str(body.get("team_id") or "")
        if not may_use(team_id, game["kind"]):
            return json_response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        game["team_id"] = team_id
        error = _sponsor_limit_error(site, game)
        if error:
            return json_response(400, {"error": error})
        schedule_table.put_item(Item=game)
        refresh_site(site_id)
        return json_response(201, game)

    game = schedule_table.get_item(Key={"site_id": site_id, "game_id": game_id}).get("Item") if game_id else None
    if game is None:
        return json_response(404, {"error": "not found"})
    if not is_admin and not may_use(game.get("team_id"), game.get("kind")):
        return json_response(403, {"error": "You can only change your own teams' schedules."})

    if method == "PUT":
        body = json_body(event)
        if not is_admin:
            body.pop("sponsor_id", None)
        before = dict(game)
        error = _apply_fields(game, body)
        if error:
            return json_response(400, {"error": error})
        team_id = str(body.get("team_id") or "") if "team_id" in body else game.get("team_id", "")
        # Re-checked even when unchanged: changing an event into a game
        # needs a team.
        if not may_use(team_id, game["kind"]):
            return json_response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        game["team_id"] = team_id
        error = _sponsor_limit_error(site, game, before)
        if error:
            return json_response(400, {"error": error})
        schedule_table.put_item(Item=game)
        refresh_site(site_id)
        return json_response(200, game)

    if method == "DELETE":
        schedule_table.delete_item(Key={"site_id": site_id, "game_id": game_id})
        refresh_site(site_id)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
