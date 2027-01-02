# COPY of backend/functions/players/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import uuid

import common
from common import db

api = common.Api(__name__)

# One row per player per team. Public fields reach the site through Roster
# blocks; PRIVATE_FIELDS never do, and coaches see them only for their teams.
# Keep minors' data minimal.
PUBLIC_TEXT = {"first_name": 50, "last_name": 50, "position": 30, "height": 12, "photo": 500, "photo_preview": 500, "bio": 2000}
PRIVATE_TEXT = {"email": 254, "contact_email": 254, "phone": 40}
# birth_date is private unless birth_date_public is true. Parents are in
# Families (the families Lambda), not on the player.
PRIVATE_FIELDS = ("birth_date", "email", "contact_email", "phone")


def _apply_fields(player, body):
    """Copies editable fields from body onto player, or raises Bad."""
    for field, limit in {**PUBLIC_TEXT, **PRIVATE_TEXT}.items():
        if field in body:
            value = str(body.get(field) or "")
            player[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    common.keep_preview(player, "photo")
    error = common.apply_roster(player, body)
    if error:
        raise common.Bad(error)
    if "birth_date_public" in body:
        player["birth_date_public"] = body.get("birth_date_public") is True
    if "birth_date" in body:
        value = body.get("birth_date") or ""
        if value and not common.valid_date(value):
            raise common.Bad("Birth date must be YYYY-MM-DD.")
        player["birth_date"] = value
    if any(player.get(k) and not common.EMAIL_RE.fullmatch(player[k]) for k in ("email", "contact_email")):
        raise common.Bad("Check the player's email.")
    if not player.get("first_name") and not player.get("last_name"):
        raise common.Bad("Add the player's name.")


MANAGERS_ONLY = "Only Club Managers can manage players here."


def _place(req):
    """A Team Manager places a child onto one of their teams (decided
    2026-12-26): a child already accepted (Registration) who is on no team,
    or a child on another of their teams. Only `team_id` changes; they never
    accept, waitlist or decline registrations."""
    site_id, body, email, roles = req.site_id, req.body, req.email, req.roles
    player = req.get_or_404(db.players, player_id=req.params.get("player_id"))
    player_id = player["player_id"]
    if set(body) - {"team_id"}:
        raise common.Forbidden("Team Managers only place children on their teams.")
    team_of = lambda tid: db.teams.get_item(Key={"site_id": site_id, "team_id": tid}).get("Item") if tid else None  # noqa: E731
    target = team_of(str(body.get("team_id") or ""))
    if target is None or not common.manages_team(target, email, roles):
        raise common.Forbidden("Choose one of the teams you manage.")
    current = player.get("team_id") or ""
    if current:
        if not common.manages_team(team_of(current) or {}, email, roles):
            raise common.Forbidden("They're on a team you don't manage. Ask an Admin.")
    elif not any(r.get("status") == "accepted" and player_id in (r.get("roster_player_id"), r.get("player_id"))
                 for r in common.query_all(db.registrations, site_id)):
        raise common.Forbidden("Only children whose registration was accepted can be placed.")
    if current == target["team_id"]:
        return 200, player
    if any(r.get("team_id") == target["team_id"] for r in common.person_rows(db.players, site_id, common.person_of(player))):
        raise common.Bad("They're already on that team.")
    before = common.player_links(player)
    original = dict(player)
    player["team_id"] = target["team_id"]
    error = common.save_player(db.resource, player, before, common.player_links(player), actor=email, original=original)
    if error:
        return error
    common.refresh_site(site_id)
    return 200, player


def _team_exists(site_id, team_id):
    return bool(db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"))


@api.route("POST /sites/{site_id}/players", who=common.staff(error=MANAGERS_ONLY))
def create(req):
    site_id, body = req.site_id, req.body
    if not body.get("team_id") or not _team_exists(site_id, body["team_id"]):
        raise common.Bad("Choose one of your teams.")
    # `person_id` (or `same_as`, a row of theirs): the same person on
    # another team, taking their profile.
    same = str(body.get("same_as") or "")
    source = db.players.get_item(Key={"site_id": site_id, "player_id": same}).get("Item") if same else None
    if same and not source:
        raise common.Bad("That player doesn't exist.")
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
        **dict.fromkeys({**PUBLIC_TEXT, **PRIVATE_TEXT}, ""),
    }
    if source:
        if any(r.get("team_id") == body["team_id"] for r in common.person_rows(db.players, site_id, common.person_of(source))):
            raise common.Bad("They're already on that team.")
        player.update({k: source[k] for k in common.PERSON_FIELDS if k in source}, person_id=common.person_of(source))
    _apply_fields(player, body)
    error = common.save_player(db.resource, player, {}, common.player_links(player), actor=req.email)
    if error:
        return error
    common.sync_person(db.resource, player, req.email)
    common.refresh_site(site_id)
    return 201, player


@api.route("PUT /sites/{site_id}/players/{player_id}", who=common.staff("team_manager", error=MANAGERS_ONLY))
def update(req):
    if not common.runs_club(req.member):
        return _place(req)
    player = req.get_or_404(db.players, player_id=req.params.get("player_id"))
    original, body = dict(player), req.body
    if "team_id" in body and body["team_id"] != player.get("team_id"):
        if body["team_id"] and not _team_exists(req.site_id, body["team_id"]):
            raise common.Bad("Choose one of your teams.")
        player["team_id"] = body["team_id"]
    before = common.player_links(player)
    _apply_fields(player, body)
    if common.player_links(player)["player"] != before["player"]:
        # A parent's approval was for the old address.
        player["sign_in_allowed"] = False
    error = common.save_player(db.resource, player, before, common.player_links(player), actor=req.email, original=original)
    if error:
        return error
    others = common.sync_person(db.resource, player, req.email)
    common.refresh_site(req.site_id)
    return 200, {**player, "also_changed": [r["player_id"] for r in others]}


@api.route("DELETE /sites/{site_id}/players/{player_id}", who=common.staff(error=MANAGERS_ONLY))
def delete(req):
    player = req.get_or_404(db.players, player_id=req.params.get("player_id"))
    # Files are records (contracts): an admin deletes them first, and
    # their history stays in the log.
    count = sum(1 for f in common.player_files(db.player_files, player["player_id"]) if f.get("status") == "ready")
    if count:
        raise common.Bad(f"This player has {count} file(s). Delete them first.")
    error = common.save_player(db.resource, player, common.player_links(player), {}, actor=req.email, delete=True)
    if error:
        return error
    common.refresh_site(req.site_id)
    return 204, {}


handler = api
