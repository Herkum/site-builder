import re
import uuid

import common
from common import db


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
    "event": COMMON_FIELDS | {"title", "tags", "end_date", "end_time", "details", "link", "album_id", "sponsor_id"},
}
BLANKS = {**{field: "" for field in TEXT_LIMITS}, "tags": [], "location_id": "", "album_id": "", "sponsor_id": "", "end_date": "", "our_score": "", "opponent_score": "", "home_away": "home"}
SCORE_RE = re.compile(r"[0-9]{1,3}")
SCORE_FIELDS = ("our_score", "opponent_score")
SCORES_ONLY = "Scorekeepers enter the scores of scheduled games. The team's coaches and admins add, change and delete games."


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
        if not common.valid_date(body.get("date")):
            return "Choose a date."
        game["date"] = body["date"]
    if "end_date" in body:
        value = body.get("end_date") or ""
        if value and not common.valid_date(value):
            return "Choose an end date."
        game["end_date"] = value
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            game[field] = str(body.get(field) or "").strip()[:limit]
    for field in ("time", "end_time"):
        if field in body and game.get(field) and not common.TIME_RE.fullmatch(game[field]):
            return "Times must be HH:MM (24-hour)."
    if "tags" in body:
        cleaned, error = common.clean_tags(body.get("tags"))
        if error:
            return error
        game["tags"] = cleaned
        if cleaned and game["kind"] == "game":
            game["title"] = ""  # tags replace the old single label
    if "location_id" in body:
        location_id = str(body.get("location_id") or "")
        if location_id and not db.locations.get_item(Key={"site_id": game["site_id"], "location_id": location_id}).get("Item"):
            return "That location doesn't exist."
        game["location_id"] = location_id
        if location_id:
            # The saved venue replaces any old free-text place.
            game["location"] = ""
            game["address"] = ""
    if "album_id" in body:
        album_id = str(body.get("album_id") or "")
        if album_id and not db.albums.get_item(Key={"site_id": game["site_id"], "album_id": album_id}).get("Item"):
            return "That photo album doesn't exist."
        game["album_id"] = album_id
    if "sponsor_id" in body:
        sponsor_id = str(body.get("sponsor_id") or "")
        if sponsor_id and not db.sponsors.get_item(Key={"site_id": game["site_id"], "sponsor_id": sponsor_id}).get("Item"):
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
    if game.get("link") and not common.LINK_RE.fullmatch(game["link"]):
        return "The link must start with http:// or https://"
    return None


def _sponsor_limit_error(site, game, before=None):
    """A sponsor's events are capped by its level's `event_limit` (unset =
    no cap), counting its events dated within its level's dates (start_date
    to end_date, either open). Checked when an event becomes a sponsor's or
    moves; events already over a lowered cap stay."""
    sponsor_id = game.get("sponsor_id")
    if game.get("kind") != "event" or not sponsor_id:
        return None
    if before and before.get("sponsor_id") == sponsor_id and before.get("date") == game.get("date"):
        return None
    sponsor = db.sponsors.get_item(Key={"site_id": site["site_id"], "sponsor_id": sponsor_id}).get("Item") or {}
    level = common.sponsor_level(common.sponsor_levels(site), sponsor) or {}
    limit = level.get("event_limit")
    if limit is None:
        return None
    dated = common.with_level_dates(site, [sponsor])[0]
    start, end = dated["start_date"], dated["end_date"]

    def in_window(row):
        date = str(row.get("date") or "")
        return (not start or date >= start) and (not end or date <= end)

    if not in_window(game):
        return None  # outside the sponsorship: not counted
    used = sum(
        1
        for row in common.query_all(db.schedule, site["site_id"])
        if row.get("kind") == "event" and row.get("sponsor_id") == sponsor_id and row.get("game_id") != game["game_id"] and in_window(row)
    )
    if used >= int(limit):
        name = sponsor.get("name") or "This sponsor"
        if int(limit) == 0:
            return f"{name}'s level ({sponsor.get('tier')}) includes no sponsor events."
        return f"{name}'s level ({sponsor.get('tier')}) includes {int(limit)} event{'' if int(limit) == 1 else 's'}, and they're used."
    return None


def _same(value):
    """A stored value for comparing: missing, None and blanks ("", [])
    are the same."""
    return None if value in (None, "", []) else value


# What the Scores screen shows a Scorekeeper (Scores.jsx): each game's own
# fields, never notes, practices or events.
SCORE_VIEW = ("game_id", "team_id", "date", "time", "opponent", "home_away", "location_id", "location", "our_score", "opponent_score")


def _scores(site, teams_ids):
    """GET .../scores: the games of the teams that tag the caller, with the
    teams' names and the games' places; nothing else of the club."""
    site_id = site["site_id"]
    teams = [t for t in common.query_all(db.teams, site_id) if t["team_id"] in teams_ids]
    games = [{k: g[k] for k in SCORE_VIEW if k in g} for g in common.query_all(db.schedule, site_id)
             if g.get("kind") == "game" and g.get("team_id") in teams_ids]
    used = {g.get("location_id") for g in games} - {None, ""}
    places = [{"location_id": loc["location_id"], "name": loc.get("name", ""), "address": loc.get("address", "")}
              for loc in common.query_all(db.locations, site_id) if loc["location_id"] in used]
    info = site.get("info") or {}
    return common.json_response(200, {
        "club": {"site_id": site_id, "name": site.get("name", ""), "logo": site.get("logo", ""), "theme": site.get("theme") or {},
                 "timezone": info.get("timezone", "")},
        "teams": [{k: t.get(k, "") for k in ("team_id", "name", "division", "season_id")} for t in teams],
        "games": games, "locations": places})


@common.audited
def handler(event, context):
    email = common.caller_email(event)
    if not email:
        return common.json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, game_id = params.get("site_id"), params.get("game_id")

    member = common.staff_member(site_id, email)
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if site is None:
        return common.json_response(404, {"error": "not found"})
    is_admin = bool(common.staff_roles(member) & {"admin", "content_editor"})
    # Teams that tag the caller as Scorekeeper (not staff: common.py).
    score_teams = set() if is_admin else common.scorekeeper_team_ids(site_id, email)
    scorekeeper = bool(score_teams)
    if str(event.get("routeKey", "")).endswith("/scores"):
        return _scores(site, score_teams) if score_teams else common.json_response(404, {"error": "not found"})
    event_teams = set() if is_admin else common.team_parent_ids(site_id, email, common.family_player_ids(common.caller_families(site, email)))
    if member is None and not event_teams and not score_teams:
        return common.json_response(404, {"error": "not found"})

    def scores_only(team_id, kind):
        """Only a Scorekeeper's way in: they enter scores of the scheduled
        games of the teams that tag them (decided 2026-12-26), never add,
        move, edit or delete one."""
        if is_admin or team_id not in score_teams or kind != "game":
            return False
        team = db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") or {}
        return email not in (team.get("coach_emails") or [])

    def may_use(team_id, kind):
        """Admins schedule any team and club-wide events (team_id ""); coaches
        only the teams they coach; Scorekeepers the scores of the games of the
        teams that tag them (scores_only); Team Parents only events, for
        their teams."""
        if not team_id:
            return kind == "event" and is_admin
        team = db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item")
        if team is None:
            return False
        if is_admin or email in (team.get("coach_emails") or []):
            return True
        if kind == "game" and team_id in score_teams:
            return True  # only to score it (scores_only)
        return kind == "event" and team_id in event_teams

    def team_error(kind):
        if kind == "practice" and scorekeeper:
            return SCORES_ONLY
        if kind != "event":
            return "Choose one of your teams."
        return "Choose a team." if is_admin else "Choose one of your teams. Only admins add events for every team."

    if method == "POST" and not game_id:
        body = common.json_body(event)
        if not is_admin:
            body.pop("sponsor_id", None)
        game = {"site_id": site_id, "game_id": str(uuid.uuid4()), "team_id": "", "kind": "game", **BLANKS}
        error = _apply_fields(game, body)
        if error:
            return common.json_response(400, {"error": error})
        team_id = str(body.get("team_id") or "")
        if not may_use(team_id, game["kind"]):
            return common.json_response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        if scores_only(team_id, game["kind"]):
            return common.json_response(403, {"error": SCORES_ONLY})
        game["team_id"] = team_id
        error = _sponsor_limit_error(site, game)
        if error:
            return common.json_response(400, {"error": error})
        db.schedule.put_item(Item=game)
        common.refresh_site(site_id)
        return common.json_response(201, game)

    game = db.schedule.get_item(Key={"site_id": site_id, "game_id": game_id}).get("Item") if game_id else None
    if game is None:
        return common.json_response(404, {"error": "not found"})
    if not is_admin and not may_use(game.get("team_id"), game.get("kind")):
        return common.json_response(403, {"error": "You can only change your own teams' schedules."})

    if method == "PUT":
        body = common.json_body(event)
        if not is_admin:
            body.pop("sponsor_id", None)
        before = dict(game)
        error = _apply_fields(game, body)
        if error:
            return common.json_response(400, {"error": error})
        team_id = str(body.get("team_id") or "") if "team_id" in body else game.get("team_id", "")
        # Re-checked even when unchanged: changing an event into a game
        # needs a team.
        if not may_use(team_id, game["kind"]):
            return common.json_response(400 if is_admin else 403, {"error": team_error(game["kind"])})
        game["team_id"] = team_id
        # A Scorekeeper changes the scores only. Compared as stored values
        # ("" = missing: older rows lack keys the save fills in as blanks).
        scoring = scores_only(before.get("team_id"), before.get("kind"))
        if scoring and any(_same(game.get(k)) != _same(before.get(k)) for k in set(game) | set(before) if k not in SCORE_FIELDS):
            return common.json_response(403, {"error": SCORES_ONLY})
        error = _sponsor_limit_error(site, game, before)
        if error:
            return common.json_response(400, {"error": error})
        db.schedule.put_item(Item=game)
        common.refresh_site(site_id)
        # A Scorekeeper gets back only what the Scores screen shows.
        return common.json_response(200, {k: game[k] for k in SCORE_VIEW if k in game} if scoring else game)

    if method == "DELETE":
        if scores_only(game.get("team_id"), game.get("kind")):
            return common.json_response(403, {"error": SCORES_ONLY})
        db.schedule.delete_item(Key={"site_id": site_id, "game_id": game_id})
        common.refresh_site(site_id)
        return common.json_response(204, {})

    return common.json_response(400, {"error": "unsupported request"})
