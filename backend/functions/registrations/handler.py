import os
import time
import uuid

import boto3
from botocore.exceptions import ClientError

from common import (caller_email, caller_families, club_today, family_players, family_sign_in_emails, json_body,
                    json_response, query_all, refresh_site, save_family, staff_member, staff_roles, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
registrations_table = dynamodb.Table(os.environ["REGISTRATIONS_TABLE_NAME"])

# Programs and registrations (docs/architecture.md). No payments yet: fees
# are recorded and admins mark them paid. Parents see `open` programs while
# registration runs (the program's dates, else its season's), submit
# (pending, or waitlisted when full) and withdraw until accepted; accepting
# puts the child on the division's team (_place). Parent routes are under
# /family/registrations; the rest are admins'.
PROGRAM_TEXT = {"name": 100, "location": 100, "summary": 1000}
DIVISION_TEXT = {"name": 60, "schedule": 100}
PROGRAM_STATUSES = ("draft", "open", "closed")
STATUSES = ("pending", "accepted", "waitlisted", "declined", "withdrawn")
ACTIVE = ("pending", "accepted", "waitlisted")
MAX_DIVISIONS = 20
MAX_FEE_CENTS = 10_000_000
MAX_CAPACITY = 999
MAX_MONTHS = 24
FEES = ("fee_cents", "monthly_cents")
NOTE_LIMIT = 500
MAX_PLAYERS = 20
# Copied to a child's new roster row when accepted onto another team.
IDENTITY_FIELDS = ("first_name", "last_name", "birth_date", "birth_date_public", "email", "phone", "hide_contact")


def _now():
    return int(time.time() * 1000)


def _whole(value, limit):
    """A whole number 0..limit from JSON (int or digits), else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str) and value.strip().isdigit():
        value = int(value.strip())
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number == value and 0 <= number <= limit else None


def _name(row):
    return " ".join(filter(None, (str(row.get("first_name") or "").strip(), str(row.get("last_name") or "").strip())))


def _same_child(a, b):
    return _name(a).lower() == _name(b).lower()


def _duplicate(registrations, division_id, family, child, skip=None):
    """The child's active registration for this division, if any, from any
    family: the same player row (two families can share a child), or one
    of this family's rows with the same name (a child has a row per team)."""
    rows = set(family_players(family)) | {child["player_id"]}
    return next((r for r in registrations if r["division_id"] == division_id and r["status"] in ACTIVE
                 and r["registration_id"] != skip
                 and (r["player_id"] == child["player_id"]
                      or ((r["family_id"] == family["family_id"] or r["player_id"] in rows) and _same_child(r, child)))), None)


def _accept_lock(program):
    """A transaction action that bumps the program's `accept_rev`, on
    condition that no other accept changed it since `program` was read: so
    two accepts can't both pass the capacity count."""
    key = {"site_id": program["site_id"], "program_id": program["program_id"]}
    update = {"TableName": programs_table.name, "Key": key, "UpdateExpression": "SET accept_rev = :new",
              "ExpressionAttributeValues": {":new": uuid.uuid4().hex}}
    if program.get("accept_rev"):
        update["ConditionExpression"] = "accept_rev = :old"
        update["ExpressionAttributeValues"][":old"] = program["accept_rev"]
    else:
        update["ConditionExpression"] = "attribute_not_exists(accept_rev)"
    return {"Update": update}


def _fees(program, division):
    """A division's fees: its own where set, else the program's."""
    return {k: division[k] if k in division else program.get(k, 0) for k in FEES} | {"months": program.get("months", 0)}


# --- programs ----------------------------------------------------------------


def _apply_program(program, body, site_id, registrations):
    """Copies editable fields from body onto program; returns an error or None."""
    for field, limit in PROGRAM_TEXT.items():
        if field in body:
            program[field] = str(body.get(field) or "").strip()[:limit]
    if not program.get("name"):
        return "Add the program's name."
    if "season_id" in body:
        season_id = str(body.get("season_id") or "")
        if season_id and not seasons_table.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item"):
            return "That season no longer exists. Pick another."
        program["season_id"] = season_id
    if "status" in body:
        if body.get("status") not in PROGRAM_STATUSES:
            return "Status is Draft, Open, or Closed."
        program["status"] = body["status"]
    for field in ("registration_opens", "registration_closes"):
        if field in body:
            value = str(body.get(field) or "")
            if value and not valid_date(value):
                return "Registration dates are YYYY-MM-DD."
            program[field] = value
    for field, label in (("fee_cents", "The registration fee"), ("monthly_cents", "The monthly fee")):
        if field in body:
            fee = _whole(body.get(field) or 0, MAX_FEE_CENTS)
            if fee is None:
                return f"{label} is a dollar amount up to $100,000."
            program[field] = fee
    if "months" in body:
        months = _whole(body.get("months") or 0, MAX_MONTHS)
        if months is None:
            return f"Months is a number up to {MAX_MONTHS} (blank = until they withdraw)."
        program["months"] = months
    opens, closes = program.get("registration_opens"), program.get("registration_closes")
    if opens and closes and closes < opens:
        return "Registration can't close before it opens."
    if "divisions" in body:
        error = _apply_divisions(program, body["divisions"], site_id, registrations)
        if error:
            return error
    return None


def _apply_divisions(program, divisions, site_id, registrations):
    if not isinstance(divisions, list) or len(divisions) > MAX_DIVISIONS or not all(isinstance(d, dict) for d in divisions):
        return f"Up to {MAX_DIVISIONS} divisions per program."
    teams = {t["team_id"] for t in query_all(teams_table, site_id)}
    known = {d["division_id"] for d in program.get("divisions") or []}
    cleaned = []
    for d in divisions:
        entry = {field: str(d.get(field) or "").strip()[:limit] for field, limit in DIVISION_TEXT.items()}
        if not entry["name"]:
            return "Name each division."
        team_id = str(d.get("team_id") or "")
        if team_id and team_id not in teams:
            return f"{entry['name']}'s team no longer exists. Pick another."
        # Blank (or missing) = the program's fee.
        for field in FEES:
            if d.get(field) not in (None, ""):
                fee = _whole(d[field], MAX_FEE_CENTS)
                if fee is None:
                    return f"{entry['name']}: fees are dollar amounts up to $100,000."
                entry[field] = fee
        capacity = _whole(d.get("capacity") or 0, MAX_CAPACITY)
        if capacity is None:
            return f"{entry['name']}: capacity is a number of players (0 = no limit)."
        division_id = str(d.get("division_id") or "")
        entry.update(division_id=division_id if division_id in known else str(uuid.uuid4()), team_id=team_id,
                     capacity=capacity)
        cleaned.append(entry)
    ids = [d["division_id"] for d in cleaned]
    if len(set(ids)) != len(ids):
        return "A division is listed twice."
    removed = known - set(ids)
    used = {r["division_id"] for r in registrations if r["program_id"] == program["program_id"]}
    if removed & used:
        return "A division with registrations can't be removed. Decline or move them first."
    program["divisions"] = cleaned
    return None


def _window(program, seasons, today):
    """'open', 'upcoming', or 'closed': an open program's registration dates
    (unset ones fall back to its season's)."""
    if program.get("status") != "open":
        return "closed"
    season = seasons.get(program.get("season_id")) or {}
    opens = program.get("registration_opens") or season.get("registration_opens") or ""
    closes = program.get("registration_closes") or season.get("registration_closes") or ""
    if opens and today < opens:
        return "upcoming"
    if closes and today > closes:
        return "closed"
    return "open"


def _division(program, division_id):
    return next((d for d in program.get("divisions") or [] if d["division_id"] == division_id), None)


def _accepted(registrations, division_id, skip=None):
    return sum(1 for r in registrations if r["division_id"] == division_id and r["status"] == "accepted"
               and r["registration_id"] != skip)


def _programs(site_id, body, email, program_id, method):
    registrations = query_all(registrations_table, site_id)
    if method == "POST" and not program_id:
        program = {"site_id": site_id, "program_id": str(uuid.uuid4()), "name": "", "season_id": "", "location": "",
                   "fee_cents": 0, "monthly_cents": 0, "months": 0,
                   "summary": "", "status": "draft", "registration_opens": "", "registration_closes": "",
                   "divisions": [], "created_at": _now(), "created_by": email}
        error = _apply_program(program, body, site_id, registrations)
        if error:
            return json_response(400, {"error": error})
        program.update(updated_at=program["created_at"], updated_by=email)
        programs_table.put_item(Item=program)
        return json_response(201, program)

    program = programs_table.get_item(Key={"site_id": site_id, "program_id": program_id}).get("Item") if program_id else None
    if program is None:
        return json_response(404, {"error": "not found"})
    if method == "PUT":
        error = _apply_program(program, body, site_id, registrations)
        if error:
            return json_response(400, {"error": error})
        program.update(updated_at=_now(), updated_by=email)
        # Don't put back an `accept_rev` an accept changed meanwhile.
        check = ({"ConditionExpression": "accept_rev = :old", "ExpressionAttributeValues": {":old": program["accept_rev"]}}
                 if program.get("accept_rev") else {"ConditionExpression": "attribute_not_exists(accept_rev)"})
        try:
            programs_table.put_item(Item=program, **check)
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return json_response(409, {"error": "A registration was just accepted. Reload and save again."})
            raise
        return json_response(200, program)
    if method == "DELETE":
        count = sum(1 for r in registrations if r["program_id"] == program_id)
        if count:
            return json_response(400, {"error": f"This program has {count} registration(s). Close it instead."})
        programs_table.delete_item(Key={"site_id": site_id, "program_id": program_id})
        return json_response(204, {})
    return json_response(400, {"error": "unsupported request"})


# --- registrations -----------------------------------------------------------


def _new_registration(site_id, program, division, family, child, status, note, email):
    now = _now()
    return {
        "site_id": site_id, "registration_id": str(uuid.uuid4()), "program_id": program["program_id"],
        "division_id": division["division_id"], "family_id": family["family_id"], "player_id": child["player_id"],
        "first_name": child.get("first_name", ""), "last_name": child.get("last_name", ""),
        "birth_date": child.get("birth_date", ""), "status": status, **_fees(program, division),
        "paid": False, "paid_at": 0, "paid_by": "", "note": note, "admin_note": "", "roster_player_id": "",
        "created_at": now, "created_by": email, "updated_at": now, "updated_by": email, "revision": uuid.uuid4().hex,
    }


def _put(registration, family=None, writes=(), actor="", original=None, extra=()):
    """Writes the registration (conditional on the revision it was read at),
    with the family (as it was: `original`) and its children's player rows
    when they changed."""
    old = registration.get("revision")
    item = {**registration, "revision": uuid.uuid4().hex}
    put = {"TableName": registrations_table.name, "Item": item}
    if registration.get("_new"):
        item.pop("_new")
        put["ConditionExpression"] = "attribute_not_exists(registration_id)"
    else:
        put.update(ConditionExpression="revision = :old", ExpressionAttributeValues={":old": old})
    if family is not None:
        links = {"family": family_sign_in_emails(family)}
        error = save_family(dynamodb, family, links, links, actor=actor, original=original,
                            children=writes, team_actions=[{"Put": put}, *extra])
        if error:
            return None, error
    elif extra:
        try:
            dynamodb.meta.client.transact_write_items(TransactItems=[{"Put": put}, *extra])
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "TransactionCanceledException":
                return None, json_response(409, {"error": "Registrations changed. Reload and try again."})
            raise
    else:
        try:
            registrations_table.put_item(**{k: v for k, v in put.items() if k != "TableName"})
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None, json_response(409, {"error": "This registration changed. Reload and try again."})
            raise
    registration.clear()
    registration.update(item)
    return registration, None


def _player_links(player):
    own = str(player.get("email") or "").strip().lower()
    return {"player": {own} if own else set()}


def _place(site_id, registration, division, family):
    """Puts an accepted child on the division's team. Returns (error,
    roster_player_id, writes): the child's row on that team, or a family
    row of theirs with no team moved onto it, else a new row with their
    details (the family links it)."""
    team_id = division.get("team_id") or ""
    if not team_id:
        return None, "", []
    if not teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"):
        return f"{division['name']}'s team no longer exists. Edit the program first.", "", []
    rows = [players_table.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item") for pid in family_players(family)]
    rows = [r for r in rows if r]
    mine = [r for r in rows if r["player_id"] == registration["player_id"] or _same_child(r, registration)]
    on_team = next((r for r in mine if r.get("team_id") == team_id), None)
    if on_team:
        return None, on_team["player_id"], []
    loose = next((r for r in mine if not r.get("team_id")), None)
    if loose:
        player = {**loose, "team_id": team_id}
        return None, player["player_id"], [(player, _player_links(loose), _player_links(player), loose)]
    if len(rows) >= MAX_PLAYERS:
        return f"This family already has {MAX_PLAYERS} player rows. Remove one in Parents first.", "", []
    source = next((r for r in mine if r["player_id"] == registration["player_id"]), mine[0] if mine else registration)
    player = {"site_id": site_id, "player_id": str(uuid.uuid4()), "team_id": team_id, "number": "", "grade": "",
              "weight": "", "position": "", "height": "", "photo": "", "bio": "", "birth_date_public": False,
              "sign_in_allowed": False, "email": "", "phone": "", "birth_date": ""}
    player.update({k: source[k] for k in IDENTITY_FIELDS if k in source})
    family["player_ids"] = family_players(family) + [player["player_id"]]
    family.pop("children", None)
    return None, player["player_id"], [(player, {}, _player_links(player), {})]


def _admin_registration(site_id, body, email, registration_id, method):
    if method == "POST" and not registration_id:
        family = families_table.get_item(Key={"site_id": site_id, "family_id": str(body.get("family_id") or "")}).get("Item")
        if not family:
            return json_response(400, {"error": "Pick a family."})
        return _submit(site_id, family, body, email, admin=True)

    registration = (registrations_table.get_item(Key={"site_id": site_id, "registration_id": registration_id}).get("Item")
                    if registration_id else None)
    if registration is None:
        return json_response(404, {"error": "not found"})
    if method == "DELETE":
        registrations_table.delete_item(Key={"site_id": site_id, "registration_id": registration_id})
        return json_response(204, {})
    if method != "PUT":
        return json_response(400, {"error": "unsupported request"})
    if body.get("revision", registration.get("revision")) != registration.get("revision"):
        return json_response(409, {"error": "This registration changed. Reload and try again."})

    program = programs_table.get_item(Key={"site_id": site_id, "program_id": registration["program_id"]}).get("Item")
    if program is None:
        return json_response(400, {"error": "This registration's program was deleted."})
    moved = "division_id" in body and body["division_id"] != registration["division_id"]
    if moved:
        division = _division(program, str(body["division_id"] or ""))
        if division is None:
            return json_response(400, {"error": "Pick one of the program's divisions."})
        owner = families_table.get_item(Key={"site_id": site_id, "family_id": registration["family_id"]}).get("Item") or {
            "family_id": registration["family_id"]}
        if _duplicate(query_all(registrations_table, site_id), division["division_id"], owner, registration,
                      skip=registration["registration_id"]):
            return json_response(400, {"error": f"{_name(registration)} is already registered for {division['name']}."})
        registration.update(division_id=division["division_id"], **_fees(program, division))
    division = _division(program, registration["division_id"])
    if division is None:
        return json_response(400, {"error": "This registration's division was removed. Pick another."})
    if "admin_note" in body:
        registration["admin_note"] = str(body.get("admin_note") or "").strip()[:NOTE_LIMIT]
    for field in FEES:
        if field in body:
            fee = _whole(body.get(field) or 0, MAX_FEE_CENTS)
            if fee is None:
                return json_response(400, {"error": "Fees are dollar amounts up to $100,000."})
            registration[field] = fee
    if "paid" in body:
        paid = body.get("paid") is True
        if paid != registration.get("paid"):
            registration.update(paid=paid, paid_at=_now() if paid else 0, paid_by=email if paid else "")

    family, original, writes, lock = None, None, [], []
    status = body.get("status", registration["status"])
    if status not in STATUSES:
        return json_response(400, {"error": "Unknown status."})
    accepting = status == "accepted" and (registration["status"] != "accepted" or moved)
    if accepting:
        lock = [_accept_lock(program)]  # `program` was read before the count below
        registrations = query_all(registrations_table, site_id)
        capacity = division.get("capacity") or 0
        taken = _accepted(registrations, division["division_id"], skip=registration["registration_id"])
        if capacity and taken >= capacity:
            return json_response(400, {"error": f"{division['name']} is full ({taken} of {capacity}). "
                                                "Raise its capacity first, or waitlist this registration."})
        family = families_table.get_item(Key={"site_id": site_id, "family_id": registration["family_id"]}).get("Item")
        if family is None:
            return json_response(400, {"error": "This registration's family was deleted."})
        original = dict(family)
        error, roster_id, writes = _place(site_id, registration, division, family)
        if error:
            return json_response(400, {"error": error})
        registration["roster_player_id"] = roster_id
        if not writes:
            family = None
        else:
            family.update(updated_at=_now(), updated_by=email)
    registration.update(status=status, updated_at=_now(), updated_by=email)
    saved, error = _put(registration, family, writes, email, original, lock)
    if error:
        return error
    if writes:
        refresh_site(site_id)  # a roster changed
    return json_response(200, {**saved, "players": [w[0] for w in writes], **({"family": family} if family else {})})


def _submit(site_id, family, body, email, *, admin=False):
    """A new registration for one child of `family`: an existing child
    (player_id), or, from parents, a new one ({first_name, last_name,
    birth_date}), added to the family on no team."""
    program = programs_table.get_item(Key={"site_id": site_id, "program_id": str(body.get("program_id") or "")}).get("Item")
    if program is None or (not admin and program.get("status") == "draft"):
        return json_response(400, {"error": "Pick a program."})
    if not admin:
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
        seasons = {s["season_id"]: s for s in query_all(seasons_table, site_id)}
        if _window(program, seasons, club_today(site)) != "open":
            return json_response(400, {"error": f"Registration for {program['name']} isn't open."})
    division = _division(program, str(body.get("division_id") or ""))
    if division is None:
        return json_response(400, {"error": "Pick a division."})
    note = str(body.get("note") or "").strip()[:NOTE_LIMIT]

    writes = []
    player_id = str(body.get("player_id") or "")
    if player_id:
        if player_id not in family_players(family):
            return json_response(400, {"error": "Pick one of the family's children."})
        child = players_table.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item")
        if not child:
            return json_response(400, {"error": "That child was removed. Reload and try again."})
    else:
        new = body.get("child")
        if admin or not isinstance(new, dict):
            return json_response(400, {"error": "Pick a child."})
        child = {"site_id": site_id, "player_id": str(uuid.uuid4()), "team_id": "", "number": "", "grade": "",
                 "weight": "", "position": "", "height": "", "photo": "", "bio": "", "birth_date_public": False,
                 "sign_in_allowed": False, "email": "", "phone": "",
                 "first_name": str(new.get("first_name") or "").strip()[:50],
                 "last_name": str(new.get("last_name") or "").strip()[:50],
                 "birth_date": str(new.get("birth_date") or "")}
        if not child["first_name"]:
            return json_response(400, {"error": "Add the child's first name."})
        if not valid_date(child["birth_date"]):
            return json_response(400, {"error": "Add the child's birth date."})
        # A child the family already has (same name) is that child, not a
        # second one.
        rows = [players_table.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item") for pid in family_players(family)]
        known = next((r for r in rows if r and _same_child(r, child)), None)
        if known:
            child = known
        elif len(family_players(family)) >= MAX_PLAYERS:
            return json_response(400, {"error": "Ask the club to add this child."})
        else:
            writes = [(child, {}, {"player": set()}, {})]

    registrations = query_all(registrations_table, site_id)
    # A child may take several divisions of a program, each once.
    if _duplicate(registrations, division["division_id"], family, child):
        return json_response(400, {"error": f"{_name(child)} is already registered for {program['name']} · {division['name']}."})
    capacity = division.get("capacity") or 0
    full = capacity and _accepted(registrations, division["division_id"]) >= capacity
    status = body.get("status") if admin and body.get("status") in ACTIVE else "waitlisted" if full else "pending"
    if status == "accepted":
        status = "pending"  # admins accept with a PUT, which places the child
    registration = _new_registration(site_id, program, division, family, child, status, note, email)
    registration["_new"] = True
    save_with, original = None, None
    if writes:
        original = dict(family)
        family = dict(family, player_ids=family_players(family) + [child["player_id"]], updated_at=_now(), updated_by=email)
        family.pop("children", None)
        save_with = family
    saved, error = _put(registration, save_with, writes, email, original)
    if error:
        return error
    return json_response(201, {**saved, "players": [w[0] for w in writes]})


# --- parents -----------------------------------------------------------------


def _parent_view(site, families):
    """Open programs (and ones the family registered for), the families'
    registrations, and their children to pick from."""
    site_id = site["site_id"]
    today = club_today(site)
    seasons = {s["season_id"]: s for s in query_all(seasons_table, site_id)}
    teams = {t["team_id"]: t for t in query_all(teams_table, site_id)}
    family_ids = {f["family_id"] for f in families}
    registrations = query_all(registrations_table, site_id)
    mine = [r for r in registrations if r["family_id"] in family_ids]
    registered = {r["program_id"] for r in mine}
    programs = []
    for p in query_all(programs_table, site_id):
        if p.get("status") != "open" and p["program_id"] not in registered:
            continue
        season = seasons.get(p.get("season_id")) or {}
        divisions = []
        for d in p.get("divisions") or []:
            team = teams.get(d.get("team_id")) or {}
            capacity = d.get("capacity") or 0
            divisions.append({**{k: d.get(k) for k in ("division_id", "name", "schedule")}, **_fees(p, d),
                              "team": team.get("name", ""),
                              "full": bool(capacity and _accepted(registrations, d["division_id"]) >= capacity)})
        programs.append({
            **{k: p.get(k, "") for k in ("program_id", "name", "location", "summary")},
            "season": season.get("name", ""), "start_date": season.get("start_date", ""),
            "end_date": season.get("end_date", ""),
            "registration_closes": p.get("registration_closes") or season.get("registration_closes") or "",
            "registration_opens": p.get("registration_opens") or season.get("registration_opens") or "",
            "state": _window(p, seasons, today), "divisions": divisions,
        })
    children = []
    for f in families:
        for pid in family_players(f):
            row = players_table.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item")
            if row:
                children.append({"family_id": f["family_id"], "player_id": pid, "first_name": row.get("first_name", ""),
                                 "last_name": row.get("last_name", ""), "team": (teams.get(row.get("team_id")) or {}).get("name", "")})
    return json_response(200, {
        "programs": programs,
        "registrations": [{k: v for k, v in r.items() if k not in ("admin_note", "paid_by", "site_id")} for r in mine],
        "children": children,
        "families": [{"family_id": f["family_id"], "name": (f.get("parent") or {}).get("name", "")} for f in families],
    })


def _parent(site, email, method, body, registration_id):
    families = caller_families(site, email)
    if not families:
        return json_response(404, {"error": "not found"})
    site_id = site["site_id"]
    if method == "GET" and not registration_id:
        return _parent_view(site, families)
    if method == "POST" and not registration_id:
        family = next((f for f in families if f["family_id"] == body.get("family_id")), None) if len(families) > 1 else families[0]
        if family is None:
            return json_response(400, {"error": "Pick a family."})
        return _submit(site_id, family, body, email)
    if method == "PUT" and registration_id:
        registration = registrations_table.get_item(Key={"site_id": site_id, "registration_id": registration_id}).get("Item")
        if not registration or registration["family_id"] not in {f["family_id"] for f in families}:
            return json_response(404, {"error": "not found"})
        if body.get("status") != "withdrawn":
            return json_response(400, {"error": "You can only withdraw a registration."})
        if registration["status"] not in ("pending", "waitlisted"):
            return json_response(400, {"error": "Ask the club to withdraw an accepted registration."})
        registration.update(status="withdrawn", updated_at=_now(), updated_by=email)
        saved, error = _put(registration)
        if error:
            return error
        return json_response(200, {k: v for k, v in saved.items() if k not in ("admin_note", "paid_by", "site_id")})
    return json_response(400, {"error": "unsupported request"})


def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id = params.get("site_id")
    body = json_body(event) if method in ("POST", "PUT") else {}

    if "/family/" in (event.get("routeKey") or ""):
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
        if not site:
            return json_response(404, {"error": "not found"})
        return _parent(site, email, method, body, params.get("registration_id"))

    member = staff_member(site_id, email)
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return json_response(404, {"error": "not found"})
    if "admin" not in staff_roles(member):
        return json_response(403, {"error": "Only club admins can manage registration."})
    if "/programs" in (event.get("routeKey") or ""):
        return _programs(site_id, body, email, params.get("program_id"), method)
    return _admin_registration(site_id, body, email, params.get("registration_id"), method)
