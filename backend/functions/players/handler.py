import os
import re
import uuid

import boto3

from common import (keep_preview, PERSON_FIELDS, apply_roster, audited, caller_email, json_body, json_response, person_of, person_rows, player_files, refresh_site, runs_club, save_player, staff_member, sync_person, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])

# One row per player per team. Public fields reach the site through Roster
# blocks; PRIVATE_FIELDS never do, and coaches see them only for their teams.
# Keep minors' data minimal.
PUBLIC_TEXT = {"first_name": 50, "last_name": 50, "position": 30, "height": 12, "photo": 500, "photo_preview": 500, "bio": 2000}
PRIVATE_TEXT = {"email": 254, "contact_email": 254, "phone": 40}
# birth_date is private unless birth_date_public is true. Parents are in
# Families (the families Lambda), not on the player.
PRIVATE_FIELDS = ("birth_date", "email", "contact_email", "phone")
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def _apply_fields(player, body):
    """Copies editable fields from body onto player; returns an error or None."""
    for field, limit in {**PUBLIC_TEXT, **PRIVATE_TEXT}.items():
        if field in body:
            value = str(body.get(field) or "")
            player[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    keep_preview(player, "photo")
    error = apply_roster(player, body)
    if error:
        return error
    if "birth_date_public" in body:
        player["birth_date_public"] = body.get("birth_date_public") is True
    if "birth_date" in body:
        value = body.get("birth_date") or ""
        if value and not valid_date(value):
            return "Birth date must be YYYY-MM-DD."
        player["birth_date"] = value
    if any(player.get(k) and not EMAIL_RE.fullmatch(player[k]) for k in ("email", "contact_email")):
        return "Check the player's email."
    if not player.get("first_name") and not player.get("last_name"):
        return "Add the player's name."
    return None


def _family_emails(player):
    """Who the row lets sign in: the player's own email (the family Lambda
    checks 13+ or approval). Parents sign in through Families."""
    own = str(player.get("email") or "").strip().lower()
    return {"player": {own} if own else set()}


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id = params.get("site_id"), params.get("player_id")

    member = staff_member(site_id, email)
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return json_response(404, {"error": "not found"})
    if not runs_club(member):
        return json_response(403, {"error": "Only admins and club managers can manage players here."})

    def may_use(team_id):
        return not team_id or bool(teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"))

    if method == "POST" and not player_id:
        body = json_body(event)
        if not body.get("team_id") or not may_use(body.get("team_id")):
            return json_response(400, {"error": "Choose one of your teams."})
        # `person_id` (or `same_as`, a row of theirs): the same person on
        # another team, taking their profile.
        same = str(body.get("same_as") or "")
        source = players_table.get_item(Key={"site_id": site_id, "player_id": same}).get("Item") if same else None
        if same and not source:
            return json_response(400, {"error": "That player doesn't exist."})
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
            if any(r.get("team_id") == body["team_id"] for r in person_rows(players_table, site_id, person_of(source))):
                return json_response(400, {"error": "They're already on that team."})
            player.update({k: source[k] for k in PERSON_FIELDS if k in source}, person_id=person_of(source))
        error = _apply_fields(player, body)
        if error:
            return json_response(400, {"error": error})
        error = save_player(dynamodb, player, {}, _family_emails(player), actor=email)
        if error:
            return error
        sync_person(dynamodb, player, email)
        refresh_site(site_id)
        return json_response(201, player)

    player = players_table.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item") if player_id else None
    if player is None:
        return json_response(404, {"error": "not found"})
    original = dict(player)

    if method == "PUT":
        body = json_body(event)
        if "team_id" in body and body["team_id"] != player.get("team_id"):
            if not may_use(body.get("team_id")):
                return json_response(400, {"error": "Choose one of your teams."})
            player["team_id"] = body["team_id"]
        before = _family_emails(player)
        error = _apply_fields(player, body)
        if error:
            return json_response(400, {"error": error})
        if _family_emails(player)["player"] != before["player"]:
            # A parent's approval was for the old address.
            player["sign_in_allowed"] = False
        error = save_player(dynamodb, player, before, _family_emails(player), actor=email, original=original)
        if error:
            return error
        others = sync_person(dynamodb, player, email)
        refresh_site(site_id)
        return json_response(200, {**player, "also_changed": [r["player_id"] for r in others]})

    if method == "DELETE":
        # Files are records (contracts): an admin deletes them first, and
        # their history stays in the log.
        files = player_files(files_table, player_id)
        count = sum(1 for f in files if f.get("status") == "ready")
        if count:
            return json_response(400, {"error": f"This player has {count} file(s). Delete them first."})
        error = save_player(dynamodb, player, _family_emails(player), {}, actor=email, delete=True)
        if error:
            return error
        refresh_site(site_id)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
