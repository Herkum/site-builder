import uuid

import common
from common import db


# One row per player per team. Public fields reach the site through Roster
# blocks; PRIVATE_FIELDS never do, and coaches see them only for their teams.
# Keep minors' data minimal.
PUBLIC_TEXT = {"first_name": 50, "last_name": 50, "position": 30, "height": 12, "photo": 500, "photo_preview": 500, "bio": 2000}
PRIVATE_TEXT = {"email": 254, "contact_email": 254, "phone": 40}
# birth_date is private unless birth_date_public is true. Parents are in
# Families (the families Lambda), not on the player.
PRIVATE_FIELDS = ("birth_date", "email", "contact_email", "phone")


def _apply_fields(player, body):
    """Copies editable fields from body onto player; returns an error or None."""
    for field, limit in {**PUBLIC_TEXT, **PRIVATE_TEXT}.items():
        if field in body:
            value = str(body.get(field) or "")
            player[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    common.keep_preview(player, "photo")
    error = common.apply_roster(player, body)
    if error:
        return error
    if "birth_date_public" in body:
        player["birth_date_public"] = body.get("birth_date_public") is True
    if "birth_date" in body:
        value = body.get("birth_date") or ""
        if value and not common.valid_date(value):
            return "Birth date must be YYYY-MM-DD."
        player["birth_date"] = value
    if any(player.get(k) and not common.EMAIL_RE.fullmatch(player[k]) for k in ("email", "contact_email")):
        return "Check the player's email."
    if not player.get("first_name") and not player.get("last_name"):
        return "Add the player's name."
    return None


def _place(site_id, player_id, body, email, roles):
    """A Team Manager places a child onto one of their teams (decided
    2026-12-26): a child already accepted (Registration) who is on no team,
    or a child on another of their teams. Only `team_id` changes; they never
    accept, waitlist or decline registrations."""
    player = db.players.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item")
    if player is None:
        return common.json_response(404, {"error": "not found"})
    if set(body) - {"team_id"}:
        return common.json_response(403, {"error": "Team Managers only place children on their teams."})
    team_of = lambda tid: db.teams.get_item(Key={"site_id": site_id, "team_id": tid}).get("Item") if tid else None  # noqa: E731
    target = team_of(str(body.get("team_id") or ""))
    if target is None or not common.manages_team(target, email, roles):
        return common.json_response(403, {"error": "Choose one of the teams you manage."})
    current = player.get("team_id") or ""
    if current:
        if not common.manages_team(team_of(current) or {}, email, roles):
            return common.json_response(403, {"error": "They're on a team you don't manage. Ask an Admin."})
    elif not any(r.get("status") == "accepted" and player_id in (r.get("roster_player_id"), r.get("player_id"))
                 for r in common.query_all(db.registrations, site_id)):
        return common.json_response(403, {"error": "Only children whose registration was accepted can be placed."})
    if current == target["team_id"]:
        return common.json_response(200, player)
    if any(r.get("team_id") == target["team_id"] for r in common.person_rows(db.players, site_id, common.person_of(player))):
        return common.json_response(400, {"error": "They're already on that team."})
    before = common.player_links(player)
    original = dict(player)
    player["team_id"] = target["team_id"]
    error = common.save_player(db.resource, player, before, common.player_links(player), actor=email, original=original)
    if error:
        return error
    common.refresh_site(site_id)
    return common.json_response(200, player)


@common.audited
def handler(event, context):
    email = common.caller_email(event)
    if not email:
        return common.json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id = params.get("site_id"), params.get("player_id")

    member = common.staff_member(site_id, email)
    if member is None or not db.sites.get_item(Key={"site_id": site_id}).get("Item"):
        return common.json_response(404, {"error": "not found"})
    if not common.runs_club(member):
        if "team_manager" in common.staff_roles(member) and method == "PUT" and player_id:
            return _place(site_id, player_id, common.json_body(event), email, common.staff_roles(member))
        return common.json_response(403, {"error": "Only Club Managers can manage players here."})

    def may_use(team_id):
        return not team_id or bool(db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"))

    if method == "POST" and not player_id:
        body = common.json_body(event)
        if not body.get("team_id") or not may_use(body.get("team_id")):
            return common.json_response(400, {"error": "Choose one of your teams."})
        # `person_id` (or `same_as`, a row of theirs): the same person on
        # another team, taking their profile.
        same = str(body.get("same_as") or "")
        source = db.players.get_item(Key={"site_id": site_id, "player_id": same}).get("Item") if same else None
        if same and not source:
            return common.json_response(400, {"error": "That player doesn't exist."})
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
            **{field: "" for field in {**PUBLIC_TEXT, **PRIVATE_TEXT}},
        }
        if source:
            if any(r.get("team_id") == body["team_id"] for r in common.person_rows(db.players, site_id, common.person_of(source))):
                return common.json_response(400, {"error": "They're already on that team."})
            player.update({k: source[k] for k in common.PERSON_FIELDS if k in source}, person_id=common.person_of(source))
        error = _apply_fields(player, body)
        if error:
            return common.json_response(400, {"error": error})
        error = common.save_player(db.resource, player, {}, common.player_links(player), actor=email)
        if error:
            return error
        common.sync_person(db.resource, player, email)
        common.refresh_site(site_id)
        return common.json_response(201, player)

    player = db.players.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item") if player_id else None
    if player is None:
        return common.json_response(404, {"error": "not found"})
    original = dict(player)

    if method == "PUT":
        body = common.json_body(event)
        if "team_id" in body and body["team_id"] != player.get("team_id"):
            if not may_use(body.get("team_id")):
                return common.json_response(400, {"error": "Choose one of your teams."})
            player["team_id"] = body["team_id"]
        before = common.player_links(player)
        error = _apply_fields(player, body)
        if error:
            return common.json_response(400, {"error": error})
        if common.player_links(player)["player"] != before["player"]:
            # A parent's approval was for the old address.
            player["sign_in_allowed"] = False
        error = common.save_player(db.resource, player, before, common.player_links(player), actor=email, original=original)
        if error:
            return error
        others = common.sync_person(db.resource, player, email)
        common.refresh_site(site_id)
        return common.json_response(200, {**player, "also_changed": [r["player_id"] for r in others]})

    if method == "DELETE":
        # Files are records (contracts): an admin deletes them first, and
        # their history stays in the log.
        files = common.player_files(db.player_files, player_id)
        count = sum(1 for f in files if f.get("status") == "ready")
        if count:
            return common.json_response(400, {"error": f"This player has {count} file(s). Delete them first."})
        error = common.save_player(db.resource, player, common.player_links(player), {}, actor=email, delete=True)
        if error:
            return error
        common.refresh_site(site_id)
        return common.json_response(204, {})

    return common.json_response(400, {"error": "unsupported request"})
