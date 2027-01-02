# COPY of backend/functions/signups/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import contextlib
import uuid

from botocore.exceptions import ClientError

from datetime import date, timedelta

import common
from common import db

api = common.Api(__name__)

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
#
# A **club-wide** sheet has team_id "" (CLUB): club admins manage it, every
# parent of an open family may volunteer, every coach reads it. A sheet may
# be **for a game or event** (`game_id`, a Schedule row of its team, or a
# club-wide event): picking it fills the date, time and place. Taking a
# spot emails a confirmation; a daily run (`{"reminders": true}`) emails
# each volunteer the day before (optional emails: opt-outs skipped);
# managers can message a sheet's volunteers.
CLUB = ""
MAX_SLOTS = 20
MAX_NEEDED = 50
WRITE_TRIES = 3


def _club(site_id, email):
    """The club, today, the caller's admin flag, and per team: whether the
    caller is a parent of it (with their name) and whether they manage it."""
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return None
    today = common.club_today(site)
    member = common.staff_member(site_id, email)
    admin = common.runs_club(member)
    teams = {t["team_id"]: t for t in common.query_all(db.teams, site_id)}
    coach_of = {tid for tid, t in teams.items() if email in map(common.lower, t.get("coach_emails") or [])} \
        if "coach" in common.staff_roles(member) else set()
    parent_of, name, any_family = set(), "", False
    if not common.access_blocked(site_id, email):
        players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
        for family in common.query_all(db.families, site_id):
            if not common.family_open(family, today):
                continue
            people = [family.get("parent") or {}] + [c for c in family.get("contacts") or [] if c.get("can_sign_in") is True]
            me = next((p for p in people if common.lower(p.get("email")) == email), None)
            if not me:
                continue
            name = name or str(me.get("name") or "").strip()
            any_family = True
            parent_of |= {players[pid].get("team_id") for pid in common.family_players(family) if pid in players} - {"", None}
    parent_of &= set(teams)  # a child's row may name a team that's gone
    manages = {tid for tid in parent_of if email in map(common.lower, teams[tid].get("team_parent_emails") or [])}
    if admin:
        manages = set(teams) | {CLUB}
    if any_family:
        parent_of.add(CLUB)
    if "coach" in common.staff_roles(member):
        coach_of.add(CLUB)
    return {"site": site, "today": today, "admin": admin, "teams": teams, "parent_of": parent_of,
            "coach_of": coach_of, "manages": manages, "name": name}


def _game_label(game):
    if not game:
        return ""
    if game.get("kind") == "event":
        return str(game.get("title") or "Event")
    if game.get("kind") == "practice":
        return "Practice"
    side = "at" if game.get("home_away") == "away" else "vs"
    return f"Game {side} {game.get('opponent') or 'TBD'}"


def _game(site_id, game_id):
    return db.schedule.get_item(Key={"site_id": site_id, "game_id": game_id}).get("Item") if game_id else None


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
            "volunteers": [{"id": common.person_id(site_id, v.get("email", "")), "name": v.get("name") or "Parent",
                            "mine": v.get("email") == email} for v in volunteers],
        })
    game = _game(site_id, sheet.get("game_id"))
    return {**{f: sheet.get(f, "") for f in ("sheet_id", "team_id", "title", "date", "start_time", "end_time", "location_id",
                                            "location", "notes", "game_id")},
            "game": {"label": _game_label(game), "date": game.get("date", ""), "kind": game.get("kind", "")} if game else None,
            "revision": sheet.get("revision", 0), "past": past, "can_manage": team_id in club["manages"], "slots": slots}


def _clean(club, sheet, body):
    """Copies a manager's fields from body onto sheet; returns an error or None."""
    for field, limit in (("title", 100), ("location", 200), ("notes", 2000)):
        if field in body:
            sheet[field] = str(body.get(field) or "").strip()[:limit]
    error, body = _clean_game(club, sheet, body)
    if error:
        return error
    if not sheet.get("title"):
        return "Give the sign-up a title, like \"Home game vs Eagles\"."
    return _clean_when(club, sheet, body) or ("slots" in body and _clean_slots(sheet, body.get("slots"))) or None


def _clean_game(club, sheet, body):
    """The game or event it's for: (error, body with the game's date, time
    and place filled in where the body sets none)."""
    if "game_id" not in body:
        return None, body
    game_id = str(body.get("game_id") or "")
    game = _game(club["site"]["site_id"], game_id)
    if game_id and (not game or (game.get("team_id") or CLUB) not in (sheet.get("team_id"), CLUB)
                    or (sheet.get("team_id") == CLUB and game.get("team_id"))):
        return "Pick a game or event of this sign-up's team.", body
    sheet["game_id"] = game_id
    if not game:
        return None, body
    if not sheet.get("title"):
        sheet["title"] = _game_label(game)[:100]
    for field, source in (("date", "date"), ("start_time", "time"), ("end_time", "end_time"), ("location_id", "location_id")):
        timed = field in ("start_time", "end_time")
        if not body.get(field) and game.get(source) and (not timed or common.TIME_RE.fullmatch(str(game[source]))):
            body = {**body, field: game[source]}
    return None, body


def _clean_when(club, sheet, body):
    """Date, start and end time, and place."""
    if "date" in body:
        sheet["date"] = str(body.get("date") or "")
    if not common.valid_date(sheet.get("date")):
        return "Choose a date."
    for field in ("start_time", "end_time"):
        if field in body:
            value = str(body.get(field) or "")[:5]
            if value and not common.TIME_RE.fullmatch(value):
                return "Times must be HH:MM (24-hour)."
            sheet[field] = value
    if sheet.get("start_time") and sheet.get("end_time") and sheet["end_time"] < sheet["start_time"]:
        return "The end time is before the start time."
    if "location_id" in body:
        location_id = str(body.get("location_id") or "")
        site_id = club["site"]["site_id"]
        if location_id and not db.locations.get_item(Key={"site_id": site_id, "location_id": location_id}).get("Item"):
            return "That location doesn't exist."
        sheet["location_id"] = location_id
    return None


def _clean_slots(sheet, wanted):
    """The things to volunteer for, keeping each one's volunteers; a slot
    with volunteers can't go or drop below their count."""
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
    db.signups.put_item(Item=sheet, **condition)


def _get_sheet(site_id, sheet_id):
    return db.signups.get_item(Key={"site_id": site_id, "sheet_id": sheet_id}).get("Item") if sheet_id else None


def _list(club, email):
    site_id = club["site"]["site_id"]
    visible = _visible(club)
    sheets = sorted((s for s in common.query_all(db.signups, site_id) if s.get("team_id") in visible),
                    key=lambda s: (s.get("date", ""), s.get("start_time", ""), s.get("title", "")))
    teams = sorted((club["teams"][tid] for tid in visible if tid != CLUB), key=lambda t: (t.get("order", 0), t.get("name", "")))
    if CLUB in visible:
        teams.insert(0, {"team_id": CLUB, "name": "Whole club", "division": ""})
    # Upcoming games and events a manager can tie a sign-up to.
    games = [{"game_id": g["game_id"], "team_id": g.get("team_id") or CLUB, "label": _game_label(g), "date": g.get("date", ""),
              "time": g.get("time", "")}
             for g in common.query_all(db.schedule, site_id)
             if (g.get("team_id") or CLUB) in club["manages"] and g.get("kind") in ("game", "event") and g.get("date", "") >= club["today"]]
    return common.json_response(200, {
        "admin": club["admin"], "today": club["today"],
        "teams": [{"team_id": t["team_id"], "name": t.get("name", ""), "division": t.get("division", ""),
                   "can_manage": t["team_id"] in club["manages"], "parent": t["team_id"] in club["parent_of"]} for t in teams],
        "games": sorted(games, key=lambda g: (g["date"], g["time"])),
        "locations": [{f: loc.get(f, "") for f in ("location_id", "name", "address")} for loc in common.query_all(db.locations, site_id)],
        "sheets": [_view(club, s, email) for s in sheets],
    })


def _save(club, email, sheet_id, body):
    site_id = club["site"]["site_id"]
    now = common.now_ms()
    if sheet_id:
        sheet = _get_sheet(site_id, sheet_id)
        if not sheet or sheet.get("team_id") not in _visible(club):
            return common.json_response(404, {"error": "not found"})
        if sheet["team_id"] not in club["manages"]:
            return common.json_response(403, {"error": "Only the team's Team Parents and Club Managers change sign-ups."})
        if "revision" in body and body["revision"] != sheet.get("revision"):
            return common.json_response(409, {"error": "Someone changed this sign-up. Reload it and try again."})
        team_id = str(body.get("team_id", sheet["team_id"]) or "")
        if team_id != sheet["team_id"] and any(s.get("volunteers") for s in sheet.get("slots") or []):
            return common.json_response(400, {"error": "People have signed up, so the team can't change. Make a new sign-up instead."})
    else:
        sheet = {"site_id": site_id, "sheet_id": str(uuid.uuid4()), "created_at": now, "created_by": email,
                 "title": "", "date": "", "start_time": "", "end_time": "", "location_id": "", "location": "", "notes": "",
                 "slots": []}
        team_id = str(body.get("team_id") or "")
        if "slots" not in body:
            return common.json_response(400, {"error": "Add at least one thing to volunteer for."})
    if team_id not in club["manages"]:
        return common.json_response(403, {"error": "Only Club Managers post club-wide sign-ups." if team_id == CLUB else
                                            "Choose a team you're the Team Parent of."})
    sheet["team_id"] = team_id
    revision = int(sheet.get("revision", 0))
    error = _clean(club, sheet, body)
    if error:
        return common.json_response(400, {"error": error})
    sheet.update(updated_at=now, updated_by=email)
    try:
        _write(sheet, revision)
    except ClientError:
        return common.json_response(409, {"error": "Someone changed this sign-up. Reload it and try again."})
    return common.json_response(200 if sheet_id else 201, _view(club, sheet, email))


def _delete(club, sheet_id):
    site_id = club["site"]["site_id"]
    sheet = _get_sheet(site_id, sheet_id)
    if not sheet or sheet.get("team_id") not in _visible(club):
        return common.json_response(404, {"error": "not found"})
    if sheet["team_id"] not in club["manages"]:
        return common.json_response(403, {"error": "Only the team's Team Parents and Club Managers change sign-ups."})
    db.signups.delete_item(Key={"site_id": site_id, "sheet_id": sheet_id})
    return common.json_response(204, {})


def _volunteer(club, email, sheet_id, slot_id, joining, person=None):
    """Takes or gives up a spot. Managers may also remove someone (`person`)."""
    site_id = club["site"]["site_id"]
    for _ in range(WRITE_TRIES):
        sheet = _get_sheet(site_id, sheet_id)
        if not sheet or sheet.get("team_id") not in _visible(club):
            return common.json_response(404, {"error": "not found"})
        slot = next((s for s in sheet.get("slots") or [] if s.get("slot_id") == slot_id), None)
        if not slot:
            return common.json_response(404, {"error": "not found"})
        volunteers = slot.setdefault("volunteers", [])
        if person and not joining:
            if sheet["team_id"] not in club["manages"]:
                return common.json_response(403, {"error": "Only the team's Team Parents and Club Managers remove volunteers."})
            kept = [v for v in volunteers if common.person_id(site_id, v.get("email", "")) != person]
        else:
            if sheet.get("date", "") < club["today"]:
                return common.json_response(403, {"error": "This sign-up has passed."})
            if joining:
                if sheet["team_id"] not in club["parent_of"]:
                    return common.json_response(403, {"error": "Only parents on this team can sign up."})
                if any(v.get("email") == email for v in volunteers):
                    return common.json_response(200, _view(club, sheet, email))
                if len(volunteers) >= int(slot.get("needed", 1)):
                    return common.json_response(409, {"error": f"{slot.get('task') or 'This slot'} is full."})
                kept = volunteers + [{"email": email, "name": club["name"] or "Parent", "at": common.now_ms()}]
                joined = slot
            else:
                kept = [v for v in volunteers if v.get("email") != email]
        if kept == volunteers:
            return common.json_response(200, _view(club, sheet, email))
        slot["volunteers"] = kept
        try:
            _write(sheet, int(sheet.get("revision", 0)))
            if joining and not person:
                _confirm(club, sheet, joined, email)
            return common.json_response(200, _view(club, sheet, email))
        except ClientError:
            continue  # someone else signed up at the same moment: read again
    return common.json_response(409, {"error": "Lots of people are signing up right now. Try again."})


def _when(sheet):
    day = date.fromisoformat(sheet["date"])
    text = f"{day.strftime('%A')}, {day.strftime('%B')} {day.day}"

    def clock(value):
        h, m = int(value[:2]), value[3:5]
        return f"{h % 12 or 12}:{m} {'PM' if h >= 12 else 'AM'}"
    if sheet.get("start_time"):
        text += f", {clock(sheet['start_time'])}" + (f" to {clock(sheet['end_time'])}" if sheet.get("end_time") else "")
    elif sheet.get("end_time"):
        text += f", until {clock(sheet['end_time'])}"
    return text


def _place_text(site_id, sheet):
    if sheet.get("location_id"):
        loc = db.locations.get_item(Key={"site_id": site_id, "location_id": sheet["location_id"]}).get("Item") or {}
        return ", ".join(filter(None, (loc.get("name"), loc.get("address"))))
    return sheet.get("location") or ""


def _details(site_id, sheet, task):
    lines = [f"What: {task}", f"Sign-up: {sheet.get('title') or 'Volunteer sign-up'}", f"When: {_when(sheet)}"]
    place = _place_text(site_id, sheet)
    if place:
        lines.append(f"Where: {place}")
    if sheet.get("notes"):
        lines.append(f"Notes: {sheet['notes']}")
    lines.append(f"Change or drop out: {common.app_link(f'#/sites/{site_id}/parent/signups')}")
    return "\n".join(lines)


def _confirm(club, sheet, slot, email):
    site = club["site"]
    common.send_email([email], f"You're signed up: {slot.get('task') or 'volunteer'}",
               f"Thanks for volunteering with {site.get('name') or 'the club'}!\n\n"
               f"{_details(site['site_id'], sheet, slot.get('task') or 'Volunteer')}", site=site)


def _reachable(site):
    """Sign-in email -> phone ("" if none) of everyone who may still
    volunteer: sign-in people of open families, not disabled (Edit Access).
    Volunteers who lost access get no reminders or messages; texts still
    need the phone's consent (send_sms_bulk)."""
    site_id, today = site["site_id"], common.club_today(site)
    people = {}
    for family in common.query_all(db.families, site_id):
        if not common.family_open(family, today):
            continue
        for person in [family.get("parent") or {}] + [c for c in family.get("contacts") or [] if c.get("can_sign_in") is True]:
            email = common.lower(person.get("email"))
            if email and not people.get(email):
                people[email] = person.get("phone") if common.normalize_phone(person.get("phone")) else ""
    return {e: p for e, p in people.items() if not common.access_blocked(site_id, e)}


@api.job("reminders")
def remind(event):
    """Daily: email (and text, where the phone agreed to texts) each
    volunteer of tomorrow's sign-ups (club time zone), once per sheet and
    date."""
    sent = 0
    texts = 0
    kwargs = {}
    while True:
        page = db.sites.scan(**kwargs)
        for site in page.get("Items", []):
            site_id = site["site_id"]
            if common.club_stopped(site):
                continue  # stopped for not renewing: nothing is sent
            tomorrow = (date.fromisoformat(common.club_today(site)) + timedelta(days=1)).isoformat()
            reachable = None
            for sheet in common.query_all(db.signups, site_id):
                if sheet.get("date") != tomorrow or sheet.get("reminded_on") == tomorrow:
                    continue
                if reachable is None:
                    reachable = _reachable(site)
                for slot in sheet.get("slots") or []:
                    for v in slot.get("volunteers") or []:
                        if v.get("email") not in reachable:
                            continue
                        sent += common.send_email([v.get("email")], f"Reminder: {slot.get('task') or 'volunteering'} tomorrow",
                                           f"A reminder that you're volunteering with {site.get('name') or 'the club'} tomorrow.\n\n"
                                           f"{_details(site_id, sheet, slot.get('task') or 'Volunteer')}", site=site, optional=True)
                    numbers = [reachable[v["email"]] for v in slot.get("volunteers") or [] if reachable.get(v.get("email"))]
                    if numbers:
                        place = _place_text(site_id, sheet)
                        text = (f"Reminder: you're volunteering tomorrow ({slot.get('task') or 'volunteer'}), "
                                f"{sheet.get('title') or 'sign-up'}, {_when(sheet)}" + (f", {place}" if place else "") + ".")
                        texts += len(common.send_sms_bulk(site, numbers, text[:400])[0])
                sheet["reminded_on"] = tomorrow
                with contextlib.suppress(ClientError):  # changed meanwhile; the reminders went
                    _write(sheet, int(sheet.get("revision", 0)))
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return {"reminders": sent, "texts": texts}


def _message(club, email, sheet_id, body):
    """Managers email a sheet's volunteers (club updates: opt-outs skipped)."""
    site = club["site"]
    sheet = _get_sheet(site["site_id"], sheet_id)
    if not sheet or sheet.get("team_id") not in _visible(club):
        return common.json_response(404, {"error": "not found"})
    if sheet["team_id"] not in club["manages"]:
        return common.json_response(403, {"error": "Only the sign-up's managers message its volunteers."})
    text = str(body.get("body") or "").strip()
    subject = " ".join(str(body.get("subject") or "").split())[:120] or f"About {sheet.get('title') or 'your sign-up'}"
    if not text or len(text) > 2000:
        return common.json_response(400, {"error": "Write a message (up to 2,000 characters)."})
    emails = {v.get("email") for s in sheet.get("slots") or [] for v in s.get("volunteers") or []} & set(_reachable(site))
    if not emails:
        return common.json_response(400, {"error": "Nobody has signed up yet."})
    sent = common.send_email(sorted(emails), subject, f"{text}\n\n—\n{sheet.get('title') or 'Volunteer sign-up'}: {_when(sheet)}",
                      site=site, optional=True)
    return common.json_response(200, {"sent": sent, "volunteers": len(emails)})


def _member(req):
    """`who`: a manager, parent or coach of a team (`req.club`, _club);
    anyone else sees no such club."""
    req.club = _club(req.site_id, req.email)
    if not req.club or not _visible(req.club) and not req.club["admin"]:
        raise common.NotFound()
    return req.club["site"]


@api.route("GET /sites/{site_id}/signups", who=_member)
def sheets(req):
    return _list(req.club, req.email)


@api.route("POST /sites/{site_id}/signups", who=_member)
def create(req):
    return _save(req.club, req.email, None, req.body)


@api.route("PUT /sites/{site_id}/signups/{sheet_id}", who=_member)
def update(req):
    return _save(req.club, req.email, req.params["sheet_id"], req.body)


@api.route("DELETE /sites/{site_id}/signups/{sheet_id}", who=_member)
def delete(req):
    return _delete(req.club, req.params["sheet_id"])


@api.route("POST /sites/{site_id}/signups/{sheet_id}/message", who=_member)
def message(req):
    return _message(req.club, req.email, req.params["sheet_id"], req.body)


@api.route("POST /sites/{site_id}/signups/{sheet_id}/slots/{slot_id}", who=_member)
def volunteer(req):
    return _volunteer(req.club, req.email, req.params["sheet_id"], req.params["slot_id"], True, req.query.get("person"))


@api.route("DELETE /sites/{site_id}/signups/{sheet_id}/slots/{slot_id}", who=_member)
def give_up(req):
    return _volunteer(req.club, req.email, req.params["sheet_id"], req.params["slot_id"], False, req.query.get("person"))


handler = api
