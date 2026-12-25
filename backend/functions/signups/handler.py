import hashlib
import os
import re
import time
import uuid

import boto3
from botocore.exceptions import ClientError

from common import (access_blocked, audited, caller_email, club_today, family_open, family_players, json_body, json_response, query_all, runs_club, staff_member, staff_roles, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
signups_table = dynamodb.Table(os.environ["SIGNUPS_TABLE_NAME"])

# Volunteer sign-up sheets (docs/access.md, Volunteer sign-up). One sheet =
# one team, one date/time and place, and slots: what's needed ("Snacks")
# and how many. Who's who comes from club data on every request:
# - manager: club admins (every team), and a team's Team Parents (an
#   active parent with a child on the team, in team_parent_emails)
# - volunteer: parents of the team (sign-in emails of an open family with
#   a child on it); Team Parents too
# - reader: the team's coaches (Coach-role staff in coach_emails) see its
#   sign-ups and who's volunteering, nothing more
# Volunteers are kept on the sheet row; `revision` makes each write
# conditional, so two parents can't take the last spot at once.
TIME_RE = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")
MAX_SLOTS = 20
MAX_NEEDED = 50
WRITE_TRIES = 3


def _lower(value):
    return str(value or "").strip().lower()


def _person_id(site_id, email):
    """An opaque id for a volunteer: sign-in emails stay private."""
    return hashlib.sha256(f"{site_id}|{email}".encode()).hexdigest()[:16]


def _club(site_id, email):
    """The club, today, the caller's admin flag, and per team: whether the
    caller is a parent of it (with their name) and whether they manage it."""
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return None
    today = club_today(site)
    member = staff_member(site_id, email)
    admin = runs_club(member)
    teams = {t["team_id"]: t for t in query_all(teams_table, site_id)}
    coach_of = {tid for tid, t in teams.items() if email in map(_lower, t.get("coach_emails") or [])} \
        if "coach" in staff_roles(member) else set()
    parent_of, name = set(), ""
    if not access_blocked(site_id, email):
        players = {p["player_id"]: p for p in query_all(players_table, site_id)}
        for family in query_all(families_table, site_id):
            if not family_open(family, today):
                continue
            people = [family.get("parent") or {}] + [c for c in family.get("contacts") or [] if c.get("can_sign_in") is True]
            me = next((p for p in people if _lower(p.get("email")) == email), None)
            if not me:
                continue
            name = name or str(me.get("name") or "").strip()
            parent_of |= {players[pid].get("team_id") for pid in family_players(family) if pid in players} - {"", None}
    manages = {tid for tid in parent_of if email in map(_lower, teams[tid].get("team_parent_emails") or [])} if parent_of else set()
    if admin:
        manages = set(teams)
    return {"site": site, "today": today, "admin": admin, "teams": teams, "parent_of": parent_of & set(teams),
            "coach_of": coach_of, "manages": manages, "name": name}


def _visible(club):
    return club["manages"] | club["parent_of"] | club["coach_of"]


def _view(club, sheet, email):
    site_id = club["site"]["site_id"]
    team_id = sheet.get("team_id")
    past = sheet.get("date", "") < club["today"]
    slots = []
    for slot in sheet.get("slots") or []:
        volunteers = slot.get("volunteers") or []
        mine = any(v.get("email") == email for v in volunteers)
        slots.append({
            "slot_id": slot["slot_id"], "task": slot.get("task", ""), "needed": int(slot.get("needed", 1)),
            "filled": len(volunteers), "mine": mine,
            "can_sign_up": not past and not mine and team_id in club["parent_of"] and len(volunteers) < int(slot.get("needed", 1)),
            "volunteers": [{"id": _person_id(site_id, v.get("email", "")), "name": v.get("name") or "Parent",
                            "mine": v.get("email") == email} for v in volunteers],
        })
    return {**{f: sheet.get(f, "") for f in ("sheet_id", "team_id", "title", "date", "start_time", "end_time", "location_id",
                                            "location", "notes")},
            "revision": sheet.get("revision", 0), "past": past, "can_manage": team_id in club["manages"], "slots": slots}


def _clean(club, sheet, body):
    """Copies a manager's fields from body onto sheet; returns an error or None."""
    for field, limit in (("title", 100), ("location", 200), ("notes", 2000)):
        if field in body:
            sheet[field] = str(body.get(field) or "").strip()[:limit]
    if not sheet.get("title"):
        return "Give the sign-up a title, like \"Home game vs Eagles\"."
    if "date" in body:
        sheet["date"] = str(body.get("date") or "")
    if not valid_date(sheet.get("date")):
        return "Choose a date."
    for field in ("start_time", "end_time"):
        if field in body:
            value = str(body.get(field) or "")
            if value and not TIME_RE.fullmatch(value):
                return "Times must be HH:MM (24-hour)."
            sheet[field] = value
    if sheet.get("start_time") and sheet.get("end_time") and sheet["end_time"] < sheet["start_time"]:
        return "The end time is before the start time."
    if "location_id" in body:
        location_id = str(body.get("location_id") or "")
        site_id = club["site"]["site_id"]
        if location_id and not locations_table.get_item(Key={"site_id": site_id, "location_id": location_id}).get("Item"):
            return "That location doesn't exist."
        sheet["location_id"] = location_id
    if "slots" in body:
        wanted = body.get("slots")
        if not isinstance(wanted, list) or not 1 <= len(wanted) <= MAX_SLOTS or not all(isinstance(s, dict) for s in wanted):
            return f"Add 1 to {MAX_SLOTS} things to volunteer for."
        current = {s["slot_id"]: s for s in sheet.get("slots") or []}
        slots = []
        for item in wanted:
            task = str(item.get("task") or "").strip()[:100]
            try:
                needed = int(item.get("needed"))
            except (TypeError, ValueError):
                needed = 0
            if not task:
                return "Say what each volunteer is for, like \"Snacks\"."
            if not 1 <= needed <= MAX_NEEDED:
                return f"Each slot needs 1 to {MAX_NEEDED} volunteers."
            old = current.pop(str(item.get("slot_id") or ""), None)
            volunteers = (old or {}).get("volunteers") or []
            if needed < len(volunteers):
                return f"{task} already has {len(volunteers)} volunteers. Remove some before lowering the number."
            slots.append({"slot_id": old["slot_id"] if old else uuid.uuid4().hex[:12], "task": task, "needed": needed,
                          "volunteers": volunteers})
        taken = next((s for s in current.values() if s.get("volunteers")), None)
        if taken:
            return f"{taken.get('task') or 'A slot'} has volunteers. Remove them before taking it off."
        sheet["slots"] = slots
    return None


def _write(sheet, revision):
    """Saves the sheet if nobody changed it since `revision`."""
    sheet["revision"] = revision + 1
    condition = {"ConditionExpression": "revision = :rev", "ExpressionAttributeValues": {":rev": revision}} if revision else {
        "ConditionExpression": "attribute_not_exists(sheet_id)"}
    signups_table.put_item(Item=sheet, **condition)


def _get_sheet(site_id, sheet_id):
    return signups_table.get_item(Key={"site_id": site_id, "sheet_id": sheet_id}).get("Item") if sheet_id else None


def _list(club, email):
    site_id = club["site"]["site_id"]
    visible = _visible(club)
    sheets = sorted((s for s in query_all(signups_table, site_id) if s.get("team_id") in visible),
                    key=lambda s: (s.get("date", ""), s.get("start_time", ""), s.get("title", "")))
    teams = sorted((club["teams"][tid] for tid in visible), key=lambda t: (t.get("order", 0), t.get("name", "")))
    return json_response(200, {
        "admin": club["admin"], "today": club["today"],
        "teams": [{"team_id": t["team_id"], "name": t.get("name", ""), "division": t.get("division", ""),
                   "can_manage": t["team_id"] in club["manages"], "parent": t["team_id"] in club["parent_of"]} for t in teams],
        "locations": [{f: loc.get(f, "") for f in ("location_id", "name", "address")} for loc in query_all(locations_table, site_id)],
        "sheets": [_view(club, s, email) for s in sheets],
    })


def _save(club, email, sheet_id, body):
    site_id = club["site"]["site_id"]
    now = int(time.time() * 1000)
    if sheet_id:
        sheet = _get_sheet(site_id, sheet_id)
        if not sheet or sheet.get("team_id") not in _visible(club):
            return json_response(404, {"error": "not found"})
        if sheet["team_id"] not in club["manages"]:
            return json_response(403, {"error": "Only the team's Team Parents and club admins change sign-ups."})
        if "revision" in body and body["revision"] != sheet.get("revision"):
            return json_response(409, {"error": "Someone changed this sign-up. Reload it and try again."})
        team_id = str(body.get("team_id") or sheet["team_id"])
    else:
        sheet = {"site_id": site_id, "sheet_id": str(uuid.uuid4()), "created_at": now, "created_by": email,
                 "title": "", "date": "", "start_time": "", "end_time": "", "location_id": "", "location": "", "notes": "",
                 "slots": []}
        team_id = str(body.get("team_id") or "")
        if "slots" not in body:
            return json_response(400, {"error": "Add at least one thing to volunteer for."})
    if team_id not in club["manages"]:
        return json_response(403, {"error": "Choose a team you're the Team Parent of."})
    sheet["team_id"] = team_id
    revision = int(sheet.get("revision", 0))
    error = _clean(club, sheet, body)
    if error:
        return json_response(400, {"error": error})
    sheet.update(updated_at=now, updated_by=email)
    try:
        _write(sheet, revision)
    except ClientError:
        return json_response(409, {"error": "Someone changed this sign-up. Reload it and try again."})
    return json_response(200 if sheet_id else 201, _view(club, sheet, email))


def _delete(club, sheet_id):
    site_id = club["site"]["site_id"]
    sheet = _get_sheet(site_id, sheet_id)
    if not sheet or sheet.get("team_id") not in _visible(club):
        return json_response(404, {"error": "not found"})
    if sheet["team_id"] not in club["manages"]:
        return json_response(403, {"error": "Only the team's Team Parents and club admins change sign-ups."})
    signups_table.delete_item(Key={"site_id": site_id, "sheet_id": sheet_id})
    return json_response(204, {})


def _volunteer(club, email, sheet_id, slot_id, joining, person=None):
    """Takes or gives up a spot. Managers may also remove someone (`person`)."""
    site_id = club["site"]["site_id"]
    for _ in range(WRITE_TRIES):
        sheet = _get_sheet(site_id, sheet_id)
        if not sheet or sheet.get("team_id") not in _visible(club):
            return json_response(404, {"error": "not found"})
        slot = next((s for s in sheet.get("slots") or [] if s.get("slot_id") == slot_id), None)
        if not slot:
            return json_response(404, {"error": "not found"})
        volunteers = slot.setdefault("volunteers", [])
        if person and not joining:
            if sheet["team_id"] not in club["manages"]:
                return json_response(403, {"error": "Only the team's Team Parents and club admins remove volunteers."})
            kept = [v for v in volunteers if _person_id(site_id, v.get("email", "")) != person]
        else:
            if sheet.get("date", "") < club["today"]:
                return json_response(403, {"error": "This sign-up has passed."})
            if joining:
                if sheet["team_id"] not in club["parent_of"]:
                    return json_response(403, {"error": "Only parents on this team can sign up."})
                if any(v.get("email") == email for v in volunteers):
                    return json_response(200, _view(club, sheet, email))
                if len(volunteers) >= int(slot.get("needed", 1)):
                    return json_response(409, {"error": f"{slot.get('task') or 'This slot'} is full."})
                kept = volunteers + [{"email": email, "name": club["name"] or "Parent", "at": int(time.time() * 1000)}]
            else:
                kept = [v for v in volunteers if v.get("email") != email]
        if kept == volunteers:
            return json_response(200, _view(club, sheet, email))
        slot["volunteers"] = kept
        try:
            _write(sheet, int(sheet.get("revision", 0)))
            return json_response(200, _view(club, sheet, email))
        except ClientError:
            continue  # someone else signed up at the same moment: read again
    return json_response(409, {"error": "Lots of people are signing up right now. Try again."})


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    method = event.get("requestContext", {}).get("http", {}).get("method")
    path = event.get("pathParameters") or {}
    club = _club(path.get("site_id"), email)
    # Not a manager, parent or coach of any team looks the same as no such club.
    if not club or not _visible(club) and not club["admin"]:
        return json_response(404, {"error": "not found"})
    sheet_id, slot_id = path.get("sheet_id"), path.get("slot_id")
    if slot_id and method in ("POST", "DELETE"):
        person = (event.get("queryStringParameters") or {}).get("person")
        return _volunteer(club, email, sheet_id, slot_id, method == "POST", person)
    if method == "GET" and not sheet_id:
        return _list(club, email)
    if method == "POST" and not sheet_id:
        return _save(club, email, None, json_body(event))
    if method == "PUT" and sheet_id:
        return _save(club, email, sheet_id, json_body(event))
    if method == "DELETE" and sheet_id:
        return _delete(club, sheet_id)
    return json_response(405, {"error": "method not allowed"})
