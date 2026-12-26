import hashlib
import os
import re
import time
import uuid
from datetime import date as Date, timedelta

import boto3
from botocore.exceptions import ClientError

from common import (RUNS_CLUB, app_link, audited, billed_and_paid_into, caller_email, caller_families, club_today, family_players, family_sign_in_emails, json_body, json_response, payment_terms, person_of, query_all, refresh_site, save_family, send_email, staff_member, staff_roles, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
registrations_table = dynamodb.Table(os.environ["REGISTRATIONS_TABLE_NAME"])
ledger_table = dynamodb.Table(os.environ["LEDGER_TABLE_NAME"])
discounts_table = dynamodb.Table(os.environ["DISCOUNTS_TABLE_NAME"])

# Programs and registrations (docs/architecture.md). A program may have
# waivers to sign and questions to answer (copied onto each registration
# when submitted), and ask for a donation (non-profit clubs; paid only at
# the pay-now checkout, billing Lambda). Discount codes (Discounts table;
# admins and Accounting) lower a registration's fee when submitted.
# Accepting posts the registration fee to the family's Billing ledger as a
# charge (`registration_id` on the entry, _fee_actions); payments are
# recorded in Billing, which says whether it's paid. Parents see `open` programs while
# registration runs (the program's dates, else its season's), submit
# (pending, or waitlisted when full) and withdraw until accepted; accepting
# puts the child on the team staff pick (_team_for, _place). Parent routes are under
# /family/registrations; the rest are admins'.
PROGRAM_TEXT = {"name": 100, "location": 100, "schedule": 200, "summary": 1000}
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
MAX_WAIVERS = 5
WAIVER_TEXT = 10_000
MAX_QUESTIONS = 10
QUESTION_KINDS = ("text", "choice", "yes_no")
MAX_OPTIONS = 20
ANSWER_LIMIT = 500
MAX_DONATION_AMOUNTS = 5
CODE_RE = re.compile(r"^[A-Z0-9-]{3,20}$")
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


# Emails to the family (common.send_email; test mode sends them all to one
# inbox): a registration received, and staff's accept / waitlist / decline.
EMAIL_STATUS = {
    "pending": ("received", "The club will review it and let you know."),
    "waitlisted": ("waitlisted", "It's full, so {child} is on the waitlist. The club will let you know if a spot opens."),
    "accepted": ("accepted", "{child} is in! Any registration fee is now on your Billing statement."),
    "declined": ("declined", "The club couldn't take this registration. Contact the club with any questions."),
}


def _ordinal(day):
    return f"{day}{'th' if 10 < day < 14 else {1: 'st', 2: 'nd', 3: 'rd'}.get(day % 10, 'th')}"


def _terms_text(site, registration, status):
    """What the registration costs, when it's due and by when the club must
    receive it, for the family's emails ("" once declined or withdrawn)."""
    terms, lines = payment_terms(site), []
    fee, monthly, months = (int(registration.get(k) or 0) for k in ("fee_cents", "monthly_cents", "months"))
    if status not in ACTIVE:
        return ""
    if fee:
        lines.append(f"- Registration fee: ${fee / 100:,.2f}, {'due now' if status == 'accepted' else 'due when the club accepts'}"
                     + (f"; the club must receive it within {terms['fee_days']} days of accepting" if terms["fee_days"] else ""))
    if monthly:
        lines.append(f"- Monthly fee: ${monthly / 100:,.2f}" + (f" for {months} months" if months else "")
                     + f", due on the {_ordinal(terms['due_day'])} of each month"
                     + (f"; the club must receive it by the {_ordinal(terms['received_day'])}" if terms["received_day"] else ""))
    return "Payment:\n" + "\n".join(lines) + "\n\n" if lines else ""


def _email_family(site_id, registration, family=None, *, submitted=False):
    status = registration.get("status")
    if status not in EMAIL_STATUS or (submitted and status not in ("pending", "waitlisted")):
        return
    family = family or families_table.get_item(Key={"site_id": site_id, "family_id": registration.get("family_id")}).get("Item")
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
    program = programs_table.get_item(Key={"site_id": site_id, "program_id": registration.get("program_id")}).get("Item") or {}
    division = next((d for d in program.get("divisions") or [] if d.get("division_id") == registration.get("division_id")), {})
    child, club = _name(registration) or "Your child", site.get("name") or "The club"
    word, line = EMAIL_STATUS[status]
    if submitted and status == "pending":
        word = "received"
    what = " · ".join(filter(None, (program.get("name"), division.get("name"))))
    send_email(family_sign_in_emails(family or {}),
               f"{club}: {child}'s registration {word}",
               f"{child}'s registration for {what} was {word}.\n\n{line.format(child=child)}\n\n{_terms_text(site, registration, status)}"
               f"See your registrations: {app_link(f'#/sites/{site_id}/parent/registration')}\n\n{club}")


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
    # Invite-only: only invited families (or families with a child on an
    # invited team) see it and register; never on the public site.
    if "invite_only" in body:
        program["invite_only"] = body.get("invite_only") is True
    for field, table, key, label in (("invited_families", families_table, "family_id", "family"),
                                     ("invited_teams", teams_table, "team_id", "team")):
        if field in body:
            ids = body.get(field) or []
            if not isinstance(ids, list) or len(ids) > 500:
                return "Invite up to 500 of each."
            known = {r[key] for r in query_all(table, site_id)}
            if any(str(i) not in known for i in ids):
                return f"An invited {label} no longer exists."
            program[field] = list(dict.fromkeys(str(i) for i in ids))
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
    # How many registrations the program takes, over all its divisions.
    if "capacity" in body:
        capacity = _whole(body.get("capacity") or 0, MAX_CAPACITY)
        if capacity is None:
            return "Capacity is a number of players (blank = no limit)."
        program["capacity"] = capacity
    if "waivers" in body:
        error = _apply_waivers(program, body["waivers"])
        if error:
            return error
    if "questions" in body:
        error = _apply_questions(program, body["questions"])
        if error:
            return error
    if "donation" in body:
        error = _apply_donation(program, body["donation"])
        if error:
            return error
    opens, closes = program.get("registration_opens"), program.get("registration_closes")
    if opens and closes and closes < opens:
        return "Registration can't close before it opens."
    if "divisions" in body:
        error = _apply_divisions(program, body["divisions"], site_id, registrations)
        if error:
            return error
    return None


def _items(value, limit, what):
    if not isinstance(value, list) or len(value) > limit or not all(isinstance(v, dict) for v in value):
        return None, f"Up to {limit} {what}."
    return value, None


def _apply_waivers(program, waivers):
    """Waivers parents sign when registering: [{waiver_id, title, text}]."""
    items, error = _items(waivers, MAX_WAIVERS, "waivers")
    if error:
        return error
    known = {w["waiver_id"] for w in program.get("waivers") or []}
    cleaned = []
    for w in items:
        title, text = str(w.get("title") or "").strip()[:100], str(w.get("text") or "").strip()[:WAIVER_TEXT]
        if not title or not text:
            return "Give each waiver a title and its text."
        waiver_id = str(w.get("waiver_id") or "")
        cleaned.append({"waiver_id": waiver_id if waiver_id in known else uuid.uuid4().hex[:12], "title": title, "text": text})
    program["waivers"] = cleaned
    return None


def _apply_questions(program, questions):
    """Questions on the registration form: [{question_id, label, kind
    text/choice/yes_no, options (choice), required}]."""
    items, error = _items(questions, MAX_QUESTIONS, "questions")
    if error:
        return error
    known = {q["question_id"] for q in program.get("questions") or []}
    cleaned = []
    for q in items:
        label, kind = str(q.get("label") or "").strip()[:200], q.get("kind") or "text"
        if not label:
            return "Write each question."
        if kind not in QUESTION_KINDS:
            return f"{label}: the answer is text, a choice, or yes/no."
        options = []
        if kind == "choice":
            raw = q.get("options") if isinstance(q.get("options"), list) else []
            options = [o for o in dict.fromkeys(str(o or "").strip()[:60] for o in raw) if o][:MAX_OPTIONS]
            if len(options) < 2:
                return f"{label}: give at least two choices."
        question_id = str(q.get("question_id") or "")
        cleaned.append({"question_id": question_id if question_id in known else uuid.uuid4().hex[:12], "label": label,
                        "kind": kind, "options": options, "required": q.get("required") is True})
    program["questions"] = cleaned
    return None


def _apply_donation(program, donation):
    """Ask for a donation at the pay-now checkout (non-profit clubs only):
    {on, amounts (suggested, cents), message}."""
    if not isinstance(donation, dict):
        return "Donation settings are invalid."
    raw = donation.get("amounts") if isinstance(donation.get("amounts"), list) else []
    amounts = [_whole(a, MAX_FEE_CENTS) for a in raw][:MAX_DONATION_AMOUNTS]
    if any(a is None or a < 100 for a in amounts):
        return "Suggested donations are dollar amounts of $1 or more."
    program["donation"] = {"on": donation.get("on") is True, "amounts": sorted(set(amounts)),
                           "message": str(donation.get("message") or "").strip()[:300]}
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


def _full(program, division, registrations, skip=None):
    """(name, taken, capacity) of what is full, else None: the program
    (counting all its divisions), or a division with a limit of its own
    (from before programs had one)."""
    capacity = int(program.get("capacity") or 0)
    taken = sum(1 for r in registrations if r["program_id"] == program["program_id"] and r["status"] == "accepted"
                and r["registration_id"] != skip)
    if capacity and taken >= capacity:
        return program.get("name") or "This program", taken, capacity
    capacity = int(division.get("capacity") or 0)
    taken = _accepted(registrations, division["division_id"], skip=skip)
    return (division["name"], taken, capacity) if capacity and taken >= capacity else None


def _money(program):
    """A program's fees, to tell whether a save changed them: the program's,
    and each division's own ({division_id: (fee, monthly)}; None = none)."""
    return ((int(program.get("fee_cents") or 0), int(program.get("monthly_cents") or 0), int(program.get("months") or 0)),
            {d["division_id"]: (d.get("fee_cents"), d.get("monthly_cents")) for d in program.get("divisions") or []})


def _fees_changed(before, after):
    """Whether `after` changes any fee in `before`: the program's, a kept
    division's, or a new division with fees of its own."""
    if before[0] != after[0]:
        return True
    return any(fees != before[1].get(division_id, (None, None)) for division_id, fees in after[1].items())


FEES_ERROR = "Only Admins and Accounting set fees. Save without changing them, or ask them."
FEES_ONLY_ERROR = "Accounting sets fees only. Programs, seasons, divisions, statuses and notes are for Club Managers."


def _without_fees(program):
    """A program with its fees taken out, to tell whether a save changed
    anything else."""
    rest = {k: v for k, v in program.items() if k not in ("fee_cents", "monthly_cents", "months", "updated_at", "updated_by")}
    rest["divisions"] = [{k: v for k, v in d.items() if k not in FEES} for d in program.get("divisions") or []]
    # Settings an older program doesn't have yet read as their defaults, so
    # saving them unchanged isn't a change.
    rest.setdefault("waivers", [])
    rest.setdefault("questions", [])
    rest.setdefault("schedule", "")
    rest.setdefault("capacity", 0)
    rest.setdefault("donation", {"on": False, "amounts": [], "message": ""})
    return rest


def _programs(site_id, body, email, program_id, method, may_set_fees=True, fees_only=False):
    """`fees_only` (Accounting): may change fees and nothing else."""
    registrations = query_all(registrations_table, site_id)
    if fees_only and method != "PUT":
        return json_response(403, {"error": FEES_ONLY_ERROR})
    if method == "POST" and not program_id:
        program = {"site_id": site_id, "program_id": str(uuid.uuid4()), "name": "", "season_id": "", "location": "",
                   "fee_cents": 0, "monthly_cents": 0, "months": 0,
                   "summary": "", "status": "draft", "registration_opens": "", "registration_closes": "",
                   "divisions": [], "created_at": _now(), "created_by": email}
        before = _money(program)
        error = _apply_program(program, body, site_id, registrations)
        if error:
            return json_response(400, {"error": error})
        if not may_set_fees and _fees_changed(before, _money(program)):
            return json_response(403, {"error": FEES_ERROR})
        program.update(updated_at=program["created_at"], updated_by=email)
        programs_table.put_item(Item=program)
        _invite_emails(site_id, program, None)
        return json_response(201, program)

    program = programs_table.get_item(Key={"site_id": site_id, "program_id": program_id}).get("Item") if program_id else None
    if program is None:
        return json_response(404, {"error": "not found"})
    if method == "PUT":
        before, rest = _money(program), _without_fees(program)
        previous = dict(program)
        error = _apply_program(program, body, site_id, registrations)
        if error:
            return json_response(400, {"error": error})
        if not may_set_fees and _fees_changed(before, _money(program)):
            return json_response(403, {"error": FEES_ERROR})
        if fees_only and _without_fees(program) != rest:
            return json_response(403, {"error": FEES_ONLY_ERROR})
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
        _invite_emails(site_id, program, previous)
        return json_response(200, program)
    if method == "DELETE":
        count = sum(1 for r in registrations if r["program_id"] == program_id)
        if count:
            return json_response(400, {"error": f"This program has {count} registration(s). Close it instead."})
        programs_table.delete_item(Key={"site_id": site_id, "program_id": program_id})
        return json_response(204, {})
    return json_response(400, {"error": "unsupported request"})


# --- discount codes ----------------------------------------------------------
#
# A code (Discounts: site_id + code) takes a percent or an amount off a
# registration fee: optional programs, expiry (club time zone), total uses
# and uses per family. Uses count when a registration is submitted with it
# (a conditional update in the same transaction, so the last use can't be
# taken twice); a withdrawn or declined registration doesn't give it back.


def _clean_code(value):
    return str(value or "").strip().upper()


def _discounts(site_id, body, email, code, method):
    """Admins and Accounting (money)."""
    if method == "POST" and not code:
        code = _clean_code(body.get("code"))
        if not CODE_RE.match(code):
            return json_response(400, {"error": "Codes are 3-20 letters, digits or dashes."})
        discount = {"site_id": site_id, "code": code, "uses": 0}
        error = _apply_discount(discount, body, site_id)
        discount.update(created_at=_now(), created_by=email)
        if error:
            return json_response(400, {"error": error})
        try:
            discounts_table.put_item(Item=discount, ConditionExpression="attribute_not_exists(code)")
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return json_response(400, {"error": f"{code} already exists."})
            raise
        return json_response(201, discount)
    discount = discounts_table.get_item(Key={"site_id": site_id, "code": _clean_code(code)}).get("Item") if code else None
    if discount is None:
        return json_response(404, {"error": "not found"})
    if method == "PUT":
        uses = discount.get("uses", 0)
        error = _apply_discount(discount, body, site_id)
        if error:
            return json_response(400, {"error": error})
        discount.update(updated_at=_now(), updated_by=email)
        try:  # don't put back a use count a registration changed meanwhile
            discounts_table.put_item(Item=discount, ConditionExpression="uses = :uses", ExpressionAttributeValues={":uses": uses})
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return json_response(409, {"error": "Someone just used this code. Reload and save again."})
            raise
        return json_response(200, discount)
    if method == "DELETE":
        if discount.get("uses"):
            return json_response(400, {"error": "This code has been used. Turn it off instead."})
        discounts_table.delete_item(Key={"site_id": site_id, "code": discount["code"]})
        return json_response(204, {})
    return json_response(400, {"error": "unsupported request"})


def _apply_discount(discount, body, site_id):
    kind = body.get("kind", discount.get("kind", "percent"))
    if kind not in ("percent", "amount"):
        return "A discount is a percent or an amount."
    discount["kind"] = kind
    if kind == "percent":
        percent = _whole(body.get("percent", discount.get("percent")), 100)
        if not percent:
            return "The percent is 1 to 100."
        discount.update(percent=percent, amount_cents=0)
    else:
        amount = _whole(body.get("amount_cents", discount.get("amount_cents")), MAX_FEE_CENTS)
        if not amount:
            return "The amount off is a dollar amount."
        discount.update(amount_cents=amount, percent=0)
    if "program_ids" in body:
        ids = body["program_ids"] if isinstance(body["program_ids"], list) else []
        known = {p["program_id"] for p in query_all(programs_table, site_id)}
        if any(i not in known for i in ids):
            return "A program for this code no longer exists."
        discount["program_ids"] = list(dict.fromkeys(ids))
    discount.setdefault("program_ids", [])
    for field, limit, label in (("max_uses", 100_000, "Total uses"), ("per_family", 100, "Uses per family")):
        if field in body or field not in discount:
            value = _whole(body.get(field) or 0, limit)
            if value is None:
                return f"{label} is a number (0 = no limit)."
            discount[field] = value
    if "expires" in body or "expires" not in discount:
        expires = str(body.get("expires") or "")
        if expires and not valid_date(expires):
            return "The end date is YYYY-MM-DD."
        discount["expires"] = expires
    if "active" in body or "active" not in discount:
        discount["active"] = body.get("active", True) is not False
    discount["note"] = str(body.get("note", discount.get("note", "")) or "").strip()[:200]
    # Where the code works: registration fees, family bills (Billing:
    # a credit), or both.
    if "applies" in body or "applies" not in discount:
        applies = body.get("applies") or ["registration"]
        if not isinstance(applies, list) or not applies or any(a not in ("registration", "bills") for a in applies):
            return "A code works on registration fees, bills, or both."
        discount["applies"] = sorted(set(applies))
    # A code for registration names its program. (An older one without works
    # for every program until it's edited; it can still be turned off.)
    if (not discount.get("created_at") or "program_ids" in body or "applies" in body) and discount["active"] \
            and "registration" in discount["applies"] and not discount["program_ids"]:
        return "Pick the program this code is for."
    # One family only ("" = any).
    if "family_id" in body or "family_id" not in discount:
        family_id = str(body.get("family_id") or "")
        if family_id and family_id != discount.get("family_id") and not families_table.get_item(
                Key={"site_id": site_id, "family_id": family_id}).get("Item"):
            return "That family no longer exists. Pick another."
        discount["family_id"] = family_id
    return None


def _discount_off(discount, fee):
    """Cents off `fee` (never more than the fee)."""
    if discount.get("kind") == "percent":
        return min(fee, fee * int(discount.get("percent") or 0) // 100)
    return min(fee, int(discount.get("amount_cents") or 0))


def _discount_for(site, code, program, family, registrations):
    """(discount, error) for a parent's code on this program."""
    discount = discounts_table.get_item(Key={"site_id": site["site_id"], "code": _clean_code(code)}).get("Item")
    bad = "That code isn't valid for this program."
    if not discount or not discount.get("active") or "registration" not in (discount.get("applies") or ["registration"]):
        return None, bad
    if discount.get("program_ids") and program["program_id"] not in discount["program_ids"]:
        return None, bad
    if discount.get("family_id") and discount["family_id"] != family["family_id"]:
        return None, "That code is for another family."
    if discount.get("expires") and club_today(site) > discount["expires"]:
        return None, "That code has expired."
    if discount.get("max_uses") and discount.get("uses", 0) >= discount["max_uses"]:
        return None, "That code has been used up."
    if discount.get("per_family"):
        used = sum(1 for r in registrations if r["family_id"] == family["family_id"] and r.get("discount_code") == discount["code"])
        if used >= discount["per_family"]:
            return None, "Your family has already used that code."
    return discount, None


def _use_action(discount):
    """Counts one use, on condition nobody counted one since it was read."""
    return {"Update": {"TableName": discounts_table.name, "Key": {"site_id": discount["site_id"], "code": discount["code"]},
                       "UpdateExpression": "SET uses = :new", "ConditionExpression": "uses = :old",
                       "ExpressionAttributeValues": {":new": int(discount.get("uses", 0)) + 1, ":old": int(discount.get("uses", 0))}}}


def _apply_code(registration, discount):
    """Sets the registration's fee from its list fee and the discount."""
    listed = int(registration.get("list_fee_cents", registration.get("fee_cents")) or 0)
    off = _discount_off(discount, listed)
    registration.update(list_fee_cents=listed, discount_code=discount["code"], discount_cents=off, fee_cents=listed - off,
                        discount_kind=discount.get("kind"), discount_percent=int(discount.get("percent") or 0),
                        discount_amount_cents=int(discount.get("amount_cents") or 0))


def _reapply_code(registration):
    """After a division change brings new fees: the same discount on them."""
    if registration.get("discount_code"):
        registration["list_fee_cents"] = int(registration.get("fee_cents") or 0)
        _apply_code(registration, {"code": registration["discount_code"], "kind": registration.get("discount_kind"),
                                   "percent": registration.get("discount_percent"),
                                   "amount_cents": registration.get("discount_amount_cents")})


# --- waivers and questions at submit ------------------------------------------


def _signed_waivers(program, body, email):
    """(records, error): every program waiver signed with a typed name."""
    given = {str(w.get("waiver_id")): w for w in body.get("waivers") or [] if isinstance(w, dict)}
    records = []
    for w in program.get("waivers") or []:
        sign = given.get(w["waiver_id"]) or {}
        name = str(sign.get("signed_name") or "").strip()[:100]
        if sign.get("agreed") is not True or not name:
            return None, f"Read and sign “{w['title']}”: check the box and type your name."
        records.append({"waiver_id": w["waiver_id"], "title": w["title"], "signed_name": name, "signed_by": email,
                        "signed_at": _now(), "text_sha256": hashlib.sha256(w["text"].encode()).hexdigest()})
    return records, None


def _answers(program, body, required=True):
    """(answers, error): the program's questions answered, labels copied."""
    given = body.get("answers") if isinstance(body.get("answers"), dict) else {}
    out = []
    for q in program.get("questions") or []:
        value = str(given.get(q["question_id"]) or "").strip()[:ANSWER_LIMIT]
        if q["kind"] == "choice" and value and value not in q["options"]:
            return None, f"{q['label']}: pick one of the choices."
        if q["kind"] == "yes_no" and value and value not in ("yes", "no"):
            return None, f"{q['label']}: answer yes or no."
        if required and q.get("required") and not value:
            return None, f"Answer “{q['label']}”."
        out.append({"question_id": q["question_id"], "label": q["label"], "value": value})
    return out, None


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


def _fee_charge(site_id, registration_id):
    """The registration's live (not voided) fee charge in the ledger, if any."""
    return next((e for e in query_all(ledger_table, site_id)
                 if e.get("registration_id") == registration_id and e.get("kind") == "charge" and not e.get("voided_at")), None)


def _days_after(day, days):
    return (Date.fromisoformat(day) + timedelta(days=days)).isoformat()


def _fee_actions(registration, program, division, email, moved):
    """Transaction actions posting an accepted registration's fee to Billing:
    a charge to the family for the child (none for a free division, or when
    one is already there), voiding the old one first if the child moved to
    another division."""
    site_id = registration["site_id"]
    actions, existing = [], _fee_charge(site_id, registration["registration_id"])
    if existing and moved:
        voided = {**existing, "voided_at": _now(), "voided_by": email,
                  "void_reason": f"Moved to {division.get('name') or 'another division'} in Registration"}
        actions.append({"Put": {"TableName": ledger_table.name, "Item": voided,
                                "ConditionExpression": "attribute_not_exists(voided_at)"}})
        existing = None
    fee = int(registration.get("fee_cents") or 0)
    if existing or not fee:
        return actions
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
    today = club_today(site) if site else time.strftime("%Y-%m-%d")
    days = payment_terms(site)["fee_days"]
    charge = {
        "site_id": site_id, "entry_id": str(uuid.uuid4()), "family_id": registration["family_id"], "kind": "charge",
        "amount_cents": fee, "date": today, "due_date": _days_after(today, days) if days else "",
        "program_id": registration.get("program_id", ""),
        "description": f"{program.get('name') or 'Program'} · {division.get('name') or 'Division'} registration",
        "player_id": registration.get("roster_player_id") or registration.get("player_id", ""),
        "player_name": _name(registration), "registration_id": registration["registration_id"],
        "note": "", "created_at": _now(), "created_by": email,
    }
    actions.append({"Put": {"TableName": ledger_table.name, "Item": charge, "ConditionExpression": "attribute_not_exists(entry_id)"}})
    return actions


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


def _team_for(site_id, division, picked):
    """(error, team_id) an accepted child joins: the one staff `picked` (""
    = none), else the one an older program set on the division."""
    if picked is None:
        return None, division.get("team_id") or ""
    if picked and not teams_table.get_item(Key={"site_id": site_id, "team_id": picked}).get("Item"):
        return "That team no longer exists. Pick another.", ""
    return None, picked


def _place(site_id, registration, division, family, team_id):
    """Puts an accepted child on the team. Returns (error,
    roster_player_id, writes): the child's row on that team, or a family
    row of theirs with no team moved onto it, else a new row with their
    details (the family links it)."""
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
    if source.get("player_id"):  # the same person on another team (People)
        player["person_id"] = person_of(source)
    family["player_ids"] = family_players(family) + [player["player_id"]]
    family.pop("children", None)
    return None, player["player_id"], [(player, {}, _player_links(player), {})]


def _admin_registration(site_id, body, email, registration_id, method, may_set_fees=True, fees_only=False):
    """Admins, Club Managers and Accounting, without overlap: Club Managers
    do everything but fees (`may_set_fees`); Accounting only fees
    (`fees_only`: no adding, deleting, moving, status or notes)."""
    if fees_only and method != "PUT":
        return json_response(403, {"error": FEES_ONLY_ERROR})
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
    if fees_only:
        current = {"admin_note": str(registration.get("admin_note") or "")}
        for key, value in body.items():
            if key in FEES or key == "revision":
                continue
            if key == "admin_note":
                value = str(value or "").strip()[:NOTE_LIMIT]
            if value != current.get(key, registration.get(key)):
                return json_response(403, {"error": FEES_ONLY_ERROR})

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
        _reapply_code(registration)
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
            if not may_set_fees and fee != int(registration.get(field) or 0) and not moved:
                return json_response(403, {"error": FEES_ERROR})
            if (field == "fee_cents" and not moved and fee != int(registration.get("fee_cents") or 0)
                    and _fee_charge(site_id, registration_id)):
                return json_response(400, {"error": "This fee is in Billing now. To change it, void the charge there and bill the new amount."})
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
    if accepting and registration["status"] != "accepted":
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
        registration["accepted_at"] = club_today(site) if site else time.strftime("%Y-%m-%d")  # monthly fees start this month
    if accepting:
        lock = [_accept_lock(program)]  # `program` was read before the count below
        registrations = query_all(registrations_table, site_id)
        full = _full(program, division, registrations, skip=registration["registration_id"])
        if full:
            return json_response(400, {"error": f"{full[0]} is full ({full[1]} of {full[2]}). "
                                                "Raise its capacity first, or waitlist this registration."})
        family = families_table.get_item(Key={"site_id": site_id, "family_id": registration["family_id"]}).get("Item")
        if family is None:
            return json_response(400, {"error": "This registration's family was deleted."})
        original = dict(family)
        error, team_id = _team_for(site_id, division, str(body["team_id"] or "") if "team_id" in body else None)
        if error:
            return json_response(400, {"error": error})
        error, roster_id, writes = _place(site_id, registration, division, family, team_id)
        if error:
            return json_response(400, {"error": error})
        registration["roster_player_id"] = roster_id
        lock += _fee_actions(registration, program, division, email, moved)
        if not writes:
            family = None
        else:
            family.update(updated_at=_now(), updated_by=email)
    previous = registration["status"]
    registration.update(status=status, updated_at=_now(), updated_by=email)
    saved, error = _put(registration, family, writes, email, original, lock)
    if error:
        return error
    if writes:
        refresh_site(site_id)  # a roster changed
    if status != previous:
        _email_family(site_id, saved, family)
    return json_response(200, {**saved, "players": [w[0] for w in writes], **({"family": family} if family else {})})


def _submit(site_id, family, body, email, *, admin=False):
    """A new registration for one child of `family`: an existing child
    (player_id), or, from parents, a new one ({first_name, last_name,
    birth_date}), added to the family on no team."""
    program = programs_table.get_item(Key={"site_id": site_id, "program_id": str(body.get("program_id") or "")}).get("Item")
    if program is None or (not admin and program.get("status") == "draft"):
        return json_response(400, {"error": "Pick a program."})
    if not admin and not invited(program, family, site_id):
        return json_response(400, {"error": f"{program['name']} is by invitation. Ask the club."})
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
    full = _full(program, division, registrations)
    status = body.get("status") if admin and body.get("status") in ACTIVE else "waitlisted" if full else "pending"
    if status == "accepted":
        status = "pending"  # admins accept with a PUT, which places the child
    registration = _new_registration(site_id, program, division, family, child, status, note, email)
    registration["_new"] = True
    # Admins entering a registration skip waivers (the family signs) and
    # required answers.
    answers, error = _answers(program, body, required=not admin)
    if error:
        return json_response(400, {"error": error})
    registration["answers"] = answers
    if not admin:
        waivers, error = _signed_waivers(program, body, email)
        if error:
            return json_response(400, {"error": error})
        registration["waivers"] = waivers
    extra = []
    if str(body.get("code") or "").strip() and not admin:
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
        discount, error = _discount_for(site, body["code"], program, family, registrations)
        if error:
            return json_response(400, {"error": error})
        _apply_code(registration, discount)
        extra.append(_use_action(discount))
    save_with, original = None, None
    if writes:
        original = dict(family)
        family = dict(family, player_ids=family_players(family) + [child["player_id"]], updated_at=_now(), updated_by=email)
        family.pop("children", None)
        save_with = family
    saved, error = _put(registration, save_with, writes, email, original, extra=extra)
    if error:
        return error
    _email_family(site_id, saved, save_with or family, submitted=True)
    return json_response(201, {**saved, "players": [w[0] for w in writes]})


# --- parents -----------------------------------------------------------------


def invited(program, family, site_id):
    """Whether `family` may see and register for `program` (not invite-only,
    or invited itself or through a child's team)."""
    if not program.get("invite_only"):
        return True
    if family["family_id"] in (program.get("invited_families") or []):
        return True
    teams = set(program.get("invited_teams") or [])
    if not teams:
        return False
    for pid in family_players(family):
        row = players_table.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item") or {}
        if row.get("team_id") in teams:
            return True
    return False


def _invite_emails(site_id, program, before):
    """Emails families newly invited to an open invite-only program."""
    if not program.get("invite_only") or program.get("status") != "open":
        return
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
    club = site.get("name") or "The club"
    for family in query_all(families_table, site_id):
        # Skip families already invited to it while it was open.
        if not invited(program, family, site_id) or (before and before.get("invite_only") and before.get("status") == "open"
                                                     and invited(before, family, site_id)):
            continue
        send_email(family_sign_in_emails(family), f"{club}: you're invited to register for {program['name']}",
                   f"{club} invited your family to register for {program['name']}.\n\n"
                   f"Register: {app_link(f'#/sites/{site_id}/parent/registration')}\n\n{club}", site=site)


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
    # Donations are asked only by non-profit clubs (Club Info).
    nonprofit = (site.get("info") or {}).get("nonprofit") == "on"
    online = bool(os.environ.get("PAYMENT_PROVIDER"))
    entries = query_all(ledger_table, site_id)
    paid_ahead = {e.get("registration_id") for e in entries
                  if e.get("kind") in ("payment", "donation") and e.get("registration_id") and not e.get("voided_at")}
    programs = []
    for p in query_all(programs_table, site_id):
        if p.get("status") != "open" and p["program_id"] not in registered:
            continue
        if p["program_id"] not in registered and not any(invited(p, f, site_id) for f in families):
            continue
        season = seasons.get(p.get("season_id")) or {}
        divisions = []
        for d in p.get("divisions") or []:
            team = teams.get(d.get("team_id")) or {}
            divisions.append({**{k: d.get(k) for k in ("division_id", "name", "schedule")}, **_fees(p, d),
                              "team": team.get("name", ""),
                              "full": bool(_full(p, d, registrations))})
        programs.append({
            **{k: p.get(k, "") for k in ("program_id", "name", "location", "schedule", "summary")},
            "season": season.get("name", ""), "start_date": season.get("start_date", ""),
            "end_date": season.get("end_date", ""),
            "registration_closes": p.get("registration_closes") or season.get("registration_closes") or "",
            "registration_opens": p.get("registration_opens") or season.get("registration_opens") or "",
            "state": _window(p, seasons, today), "divisions": divisions,
            "waivers": p.get("waivers") or [], "questions": p.get("questions") or [],
            "donation": p["donation"] if nonprofit and (p.get("donation") or {}).get("on") else None,
        })
    children = []
    for f in families:
        for pid in family_players(f):
            row = players_table.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item")
            if row:
                children.append({"family_id": f["family_id"], "player_id": pid, "first_name": row.get("first_name", ""),
                                 "last_name": row.get("last_name", ""), "team": (teams.get(row.get("team_id")) or {}).get("name", "")})
    by_id = {p["program_id"]: p for p in programs}

    def pay_now(r):
        # Pay the fee (and any donation) at registration, once.
        asks = int(r.get("fee_cents") or 0) or (by_id.get(r["program_id"]) or {}).get("donation")
        return (online and bool(asks) and r["status"] in ACTIVE and r["registration_id"] not in paid_ahead
                and not billed_and_paid_into(entries, r, today))

    return json_response(200, {
        "programs": programs,
        "online": online, "cart": True,  # billing takes a cart (_cart_checkout)
        "terms": payment_terms(site),
        "registrations": [{**{k: v for k, v in r.items() if k not in ("admin_note", "paid_by", "site_id")},
                           "paid_ahead": r["registration_id"] in paid_ahead, "pay_now": pay_now(r)} for r in mine],
        "children": children,
        "families": [{"family_id": f["family_id"], "name": (f.get("parent") or {}).get("name", "")} for f in families],
    })


def _check_code(site, family, body):
    """What a code takes off a division's fee, before submitting."""
    program = programs_table.get_item(Key={"site_id": site["site_id"], "program_id": str(body.get("program_id") or "")}).get("Item")
    division = _division(program, str(body.get("division_id") or "")) if program else None
    if not division or program.get("status") != "open":
        return json_response(400, {"error": "Pick a program and division."})
    discount, error = _discount_for(site, body.get("code"), program, family, query_all(registrations_table, site["site_id"]))
    if error:
        return json_response(400, {"error": error})
    fee = int(_fees(program, division)["fee_cents"] or 0)
    off = _discount_off(discount, fee)
    return json_response(200, {"code": discount["code"], "list_fee_cents": fee, "discount_cents": off, "fee_cents": fee - off})


def _parent(site, email, method, body, registration_id, check_code=False):
    # Families waiting for approval register too (the one thing they can do).
    families = caller_families(site, email, pending=True)
    if not families:
        return json_response(404, {"error": "not found"})
    site_id = site["site_id"]
    if method == "GET" and not registration_id:
        return _parent_view(site, families)
    if method == "POST" and not registration_id:
        family = next((f for f in families if f["family_id"] == body.get("family_id")), None) if len(families) > 1 else families[0]
        if family is None:
            return json_response(400, {"error": "Pick a family."})
        if check_code:
            return _check_code(site, family, body)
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


# Monthly fees (a division's monthly_cents for `months`, 0 = until withdrawn
# or the season ends) post to Billing on the club's due day (payment_terms, the 1st unless
# changed) in its time zone: one charge per accepted registration per month, from the month
# it was accepted (or the season starts, if later). A daily run catches up;
# each charge's id is fixed by registration and month, so nothing is billed
# twice. Months before automatic billing started were billed by hand.
MONTHLY_BILLING_FROM = "2027-01"
MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
               "November", "December")


def _next_month(month):
    year, m = int(month[:4]), int(month[5:7])
    return f"{year + (m == 12):04d}-{m % 12 + 1:02d}"


def _months_due(registration, season, this_month):
    """The months (YYYY-MM) a registration's monthly fee is owed for, up to
    this month."""
    start = max(MONTHLY_BILLING_FROM, str(registration.get("accepted_at") or "")[:7] or this_month,
                str((season or {}).get("start_date") or "")[:7])
    count = int(registration.get("months") or 0)
    end = str((season or {}).get("end_date") or "")[:7] if not count else ""
    out, month = [], start
    while month <= this_month and (not count or len(out) < count) and (not end or month <= end):
        out.append(month)
        month = _next_month(month)
    return out


def _bill_monthly():
    billed = 0
    kwargs = {}
    while True:
        page = sites_table.scan(ProjectionExpression="site_id, info, billing_settings", **kwargs)
        for site in page.get("Items", []):
            site_id = site["site_id"]
            due = [r for r in query_all(registrations_table, site_id)
                   if r.get("status") == "accepted" and int(r.get("monthly_cents") or 0) > 0]
            if not due:
                continue
            today, terms = club_today(site), payment_terms(site)
            programs = {p["program_id"]: p for p in query_all(programs_table, site_id)}
            seasons = {s["season_id"]: s for s in query_all(seasons_table, site_id)}
            for r in due:
                program = programs.get(r.get("program_id")) or {}
                division = next((d for d in program.get("divisions") or [] if d.get("division_id") == r.get("division_id")), {})
                for month in _months_due(r, seasons.get(program.get("season_id")), today[:7]):
                    # Billed on the club's due day (or the day accepted, if
                    # later), to be received as many days on as its terms say.
                    day = f"{month}-{terms['due_day']:02d}"
                    if day > today:
                        continue
                    day = max(day, str(r.get("accepted_at") or ""))
                    grace = terms["received_day"] - terms["due_day"] if terms["received_day"] else None
                    charge = {
                        "site_id": site_id, "entry_id": f"monthly-{r['registration_id']}-{month}", "family_id": r["family_id"],
                        "kind": "charge", "amount_cents": int(r["monthly_cents"]),
                        "date": day, "due_date": "" if grace is None else _days_after(day, max(grace, 0)),
                        "program_id": r.get("program_id", ""),
                        "description": f"{program.get('name') or 'Program'} · {division.get('name') or 'Division'} monthly fee "
                                       f"({MONTH_NAMES[int(month[5:7]) - 1]} {month[:4]})",
                        "player_id": r.get("roster_player_id") or r.get("player_id", ""), "player_name": _name(r),
                        "monthly_registration_id": r["registration_id"], "month": month,
                        "note": "", "created_at": _now(), "created_by": "Monthly billing",
                    }
                    try:
                        ledger_table.put_item(Item=charge, ConditionExpression="attribute_not_exists(entry_id)")
                        billed += 1
                    except Exception as error:  # noqa: BLE001 - already billed
                        if "ConditionalCheckFailed" not in str(error) and "ConditionalCheckFailed" not in type(error).__name__:
                            raise
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    if billed:
        print(f"monthly fees: {billed} charge(s)")
    return {"billed": billed}


@audited
def handler(event, context):
    if event.get("monthly_fees") is True and "requestContext" not in event:
        return _bill_monthly()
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
        return _parent(site, email, method, body, params.get("registration_id"), (event.get("routeKey") or "").endswith("/code"))

    member = staff_member(site_id, email)
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return json_response(404, {"error": "not found"})
    roles = staff_roles(member)
    if not roles & {"admin", "club_manager", "accounting"}:
        return json_response(403, {"error": "Only Club Managers and Accounting can manage registration."})
    # No overlap: Club Managers run Registration but not its fees;
    # Accounting sets fees and nothing else here. Admins do both.
    may_set_fees = bool(roles & {"admin", "accounting"})
    fees_only = not roles & RUNS_CLUB
    if "/discounts" in (event.get("routeKey") or ""):
        if not may_set_fees:
            return json_response(403, {"error": "Only Admins and Accounting manage discount codes."})
        return _discounts(site_id, body, email, params.get("code"), method)
    if "/programs" in (event.get("routeKey") or ""):
        return _programs(site_id, body, email, params.get("program_id"), method, may_set_fees, fees_only)
    return _admin_registration(site_id, body, email, params.get("registration_id"), method, may_set_fees, fees_only)
