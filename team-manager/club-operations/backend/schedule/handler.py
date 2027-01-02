# COPY of backend/functions/schedule/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import re
import uuid

import common
from common import db

api = common.Api(__name__)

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
BLANKS = {**dict.fromkeys(TEXT_LIMITS, ""), "tags": [], "location_id": "", "album_id": "", "sponsor_id": "", "end_date": "", "our_score": "", "opponent_score": "", "home_away": "home"}
SCORE_RE = re.compile(r"[0-9]{1,3}")
SCORE_FIELDS = ("our_score", "opponent_score")
SCORES_ONLY = "Scorekeepers enter the scores of scheduled games. The team's coaches and admins add, change and delete games."


def _apply_fields(game, body):
    """Copies editable fields from body onto game, or raises Bad.
    team_id is checked by the routes, which know who may use which team (_Caller)."""
    _apply_choices(game, body)
    _apply_text(game, body)
    _apply_links(game, body)
    _apply_scores(game, body)
    for field, blank in BLANKS.items():
        if field not in KIND_FIELDS[game["kind"]]:
            game[field] = list(blank) if isinstance(blank, list) else blank
    _check_game(game)


def _apply_choices(game, body):
    """Kind, home/away and the dates."""
    if "kind" in body:
        if body.get("kind") not in KINDS:
            raise common.Bad("Choose game, practice, or event.")
        game["kind"] = body["kind"]
    if "home_away" in body:
        if body.get("home_away") not in HOME_AWAY:
            raise common.Bad("Choose home, away, or neutral.")
        game["home_away"] = body["home_away"]
    if "date" in body:
        if not common.valid_date(body.get("date")):
            raise common.Bad("Choose a date.")
        game["date"] = body["date"]
    if "end_date" in body:
        value = body.get("end_date") or ""
        if value and not common.valid_date(value):
            raise common.Bad("Choose an end date.")
        game["end_date"] = value


def _apply_text(game, body):
    """Free text (trimmed to its limit), times and labels."""
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            game[field] = str(body.get(field) or "").strip()[:limit]
    for field in ("time", "end_time"):
        if field in body and game.get(field) and not common.TIME_RE.fullmatch(game[field]):
            raise common.Bad("Times must be HH:MM (24-hour).")
    if "tags" in body:
        cleaned, error = common.clean_tags(body.get("tags"))
        if error:
            raise common.Bad(error)
        game["tags"] = cleaned
        if cleaned and game["kind"] == "game":
            game["title"] = ""  # tags replace the old single label


# Fields naming another of the club's rows: (table, its key, the error when
# it doesn't exist).
LINKS = {
    "location_id": ("locations", "That location doesn't exist."),
    "album_id": ("albums", "That photo album doesn't exist."),
    "sponsor_id": ("sponsors", "That sponsor doesn't exist."),
}


def _apply_links(game, body):
    """A location, album or sponsor, each one the club has ("" = none)."""
    for field, (table, missing) in LINKS.items():
        if field not in body:
            continue
        value = str(body.get(field) or "")
        if value and not getattr(db, table).get_item(Key={"site_id": game["site_id"], field: value}).get("Item"):
            raise common.Bad(missing)
        game[field] = value
        if field == "location_id" and value:
            # The saved venue replaces any old free-text place.
            game["location"] = ""
            game["address"] = ""


def _apply_scores(game, body):
    for field in SCORE_FIELDS:
        if field in body:
            value = str(body.get(field) if body.get(field) is not None else "").strip()
            if value and not SCORE_RE.fullmatch(value):
                raise common.Bad("Scores must be whole numbers.")
            game[field] = value


def _check_game(game):
    """What every saved row needs, by kind."""
    if not game.get("date"):
        raise common.Bad("Choose a date.")
    if game["kind"] == "game" and not game.get("opponent"):
        raise common.Bad("Who is the game against?")
    if game["kind"] == "event" and not game.get("title"):
        raise common.Bad("Give the event a name.")
    # ISO dates compare correctly as strings.
    if game.get("end_date") and game["end_date"] < game["date"]:
        raise common.Bad("The event ends before it starts.")
    if game.get("link") and not common.LINK_RE.fullmatch(game["link"]):
        raise common.Bad("The link must start with http:// or https://")


def _check_sponsor_limit(site, game, before=None):
    """A sponsor's events are capped by its level's `event_limit` (unset =
    no cap), counting its events dated within its level's dates (start_date
    to end_date, either open). Checked when an event becomes a sponsor's or
    moves; events already over a lowered cap stay."""
    sponsor_id = game.get("sponsor_id")
    if game.get("kind") != "event" or not sponsor_id:
        return
    if before and before.get("sponsor_id") == sponsor_id and before.get("date") == game.get("date"):
        return
    sponsor = db.sponsors.get_item(Key={"site_id": site["site_id"], "sponsor_id": sponsor_id}).get("Item") or {}
    level = common.sponsor_level(common.sponsor_levels(site), sponsor) or {}
    limit = level.get("event_limit")
    if limit is None:
        return
    dated = common.with_level_dates(site, [sponsor])[0]
    start, end = dated["start_date"], dated["end_date"]

    def in_window(row):
        date = str(row.get("date") or "")
        return (not start or date >= start) and (not end or date <= end)

    if not in_window(game):
        return  # outside the sponsorship: not counted
    used = sum(
        1
        for row in common.query_all(db.schedule, site["site_id"])
        if row.get("kind") == "event" and row.get("sponsor_id") == sponsor_id and row.get("game_id") != game["game_id"] and in_window(row)
    )
    if used >= int(limit):
        name = sponsor.get("name") or "This sponsor"
        if int(limit) == 0:
            raise common.Bad(f"{name}'s level ({sponsor.get('tier')}) includes no sponsor events.")
        raise common.Bad(f"{name}'s level ({sponsor.get('tier')}) includes {int(limit)} event{'' if int(limit) == 1 else 's'}, and they're used.")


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
    return 200, {
        "club": {"site_id": site_id, "name": site.get("name", ""), "logo": site.get("logo", ""), "theme": site.get("theme") or {},
                 "timezone": info.get("timezone", "")},
        "teams": [{k: t.get(k, "") for k in ("team_id", "name", "division", "season_id")} for t in teams],
        "games": games, "locations": places}


class _Caller:
    """What someone may do with the club's schedule."""

    def __init__(self, req, site):
        self.site_id, self.email = req.site_id, req.email
        self.member = common.staff_member(req.site_id, req.email)
        self.is_admin = bool(common.staff_roles(self.member) & {"admin", "content_editor"})
        # Teams that tag the caller as Scorekeeper (not staff: common.py).
        self.score_teams = set() if self.is_admin else common.scorekeeper_team_ids(req.site_id, req.email)
        self.event_teams = set() if self.is_admin else common.team_parent_ids(
            req.site_id, req.email, common.family_player_ids(common.caller_families(site, req.email)))

    def scores_only(self, team_id, kind):
        """Only a Scorekeeper's way in: they enter scores of the scheduled
        games of the teams that tag them (decided 2026-12-26), never add,
        move, edit or delete one."""
        if self.is_admin or team_id not in self.score_teams or kind != "game":
            return False
        team = db.teams.get_item(Key={"site_id": self.site_id, "team_id": team_id}).get("Item") or {}
        return self.email not in (team.get("coach_emails") or [])

    def may_use(self, team_id, kind):
        """Admins schedule any team and club-wide events (team_id ""); coaches
        only the teams they coach; Scorekeepers the scores of the games of the
        teams that tag them (scores_only); Team Parents only events, for
        their teams."""
        if not team_id:
            return kind == "event" and self.is_admin
        team = db.teams.get_item(Key={"site_id": self.site_id, "team_id": team_id}).get("Item")
        if team is None:
            return False
        if self.is_admin or self.email in (team.get("coach_emails") or []):
            return True
        if kind == "game" and team_id in self.score_teams:
            return True  # only to score it (scores_only)
        return kind == "event" and team_id in self.event_teams

    def check_team(self, team_id, kind):
        """Refuses a team (or no team) they can't put this kind on."""
        if self.may_use(team_id, kind):
            return
        if kind == "practice" and self.score_teams:
            error = SCORES_ONLY
        elif kind != "event":
            error = "Choose one of your teams."
        else:
            error = "Choose a team." if self.is_admin else "Choose one of your teams. Only admins add events for every team."
        raise (common.Bad if self.is_admin else common.Forbidden)(error)


def _scheduler(req):
    """`who`: the club's staff, Team Parents and Scorekeepers; what each may
    change is `req.caller`'s (_Caller)."""
    site = common.club_exists(req)
    req.caller = _Caller(req, site)
    if req.caller.member is None and not req.caller.event_teams and not req.caller.score_teams:
        raise common.NotFound()
    return site


def _body(req):
    """Only admins and content editors make an event a sponsor's."""
    return req.body if req.caller.is_admin else {k: v for k, v in req.body.items() if k != "sponsor_id"}


def _game(req):
    game = req.get_or_404(db.schedule, game_id=req.params.get("game_id"))
    if not req.caller.is_admin and not req.caller.may_use(game.get("team_id"), game.get("kind")):
        raise common.Forbidden("You can only change your own teams' schedules.")
    return game


@api.route("GET /sites/{site_id}/scores", who=common.club_exists)
def scores(req):
    # Scorekeepers' own screen: admins and content editors have the schedule.
    roles = common.staff_roles(common.staff_member(req.site_id, req.email))
    teams = set() if roles & {"admin", "content_editor"} else common.scorekeeper_team_ids(req.site_id, req.email)
    if not teams:
        raise common.NotFound()
    return _scores(req.site, teams)


@api.route("POST /sites/{site_id}/schedule", who=_scheduler)
def create(req):
    body = _body(req)
    game = {"site_id": req.site_id, "game_id": str(uuid.uuid4()), "team_id": "", "kind": "game", **BLANKS}
    _apply_fields(game, body)
    team_id = str(body.get("team_id") or "")
    req.caller.check_team(team_id, game["kind"])
    if req.caller.scores_only(team_id, game["kind"]):
        raise common.Forbidden(SCORES_ONLY)
    game["team_id"] = team_id
    _check_sponsor_limit(req.site, game)
    db.schedule.put_item(Item=game)
    common.refresh_site(req.site_id)
    return 201, game


@api.route("PUT /sites/{site_id}/schedule/{game_id}", who=_scheduler)
def update(req):
    game, body = _game(req), _body(req)
    before = dict(game)
    _apply_fields(game, body)
    team_id = str(body.get("team_id") or "") if "team_id" in body else game.get("team_id", "")
    # Re-checked even when unchanged: changing an event into a game
    # needs a team.
    req.caller.check_team(team_id, game["kind"])
    game["team_id"] = team_id
    # A Scorekeeper changes the scores only. Compared as stored values
    # ("" = missing: older rows lack keys the save fills in as blanks).
    scoring = req.caller.scores_only(before.get("team_id"), before.get("kind"))
    if scoring and any(_same(game.get(k)) != _same(before.get(k)) for k in set(game) | set(before) if k not in SCORE_FIELDS):
        raise common.Forbidden(SCORES_ONLY)
    _check_sponsor_limit(req.site, game, before)
    db.schedule.put_item(Item=game)
    common.refresh_site(req.site_id)
    # A Scorekeeper gets back only what the Scores screen shows.
    return 200, {k: game[k] for k in SCORE_VIEW if k in game} if scoring else game


@api.route("DELETE /sites/{site_id}/schedule/{game_id}", who=_scheduler)
def delete(req):
    game = _game(req)
    if req.caller.scores_only(game.get("team_id"), game.get("kind")):
        raise common.Forbidden(SCORES_ONLY)
    db.schedule.delete_item(Key={"site_id": req.site_id, "game_id": game["game_id"]})
    common.refresh_site(req.site_id)
    return 204, {}


handler = api
