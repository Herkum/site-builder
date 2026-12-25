import os
import time
import uuid

import boto3
from botocore.exceptions import ClientError

from common import (app_link, audited, caller_email, caller_families, club_today, family_players, family_sign_in_emails, json_body, json_response, query_all, send_email, staff_member, staff_roles, statement, valid_date)
from payments import provider as payment_provider

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
ledger_table = dynamodb.Table(os.environ["LEDGER_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
registrations_table = dynamodb.Table(os.environ["REGISTRATIONS_TABLE_NAME"])
payments_table = dynamodb.Table(os.environ["PAYMENTS_TABLE_NAME"])

# Billing (docs/architecture.md, Billing): a ledger per family. Staff
# record what families paid the club; parents can also pay online through
# the configured provider (payments.py: a mock in test mode until Stripe),
# which adds its own payment entry (method "card", `payment_id`).
#
# Entries (one row each, never deleted; a mistake is voided):
# - charge: what a family owes (description, amount, due date; optional
#   child). Billing a team or every family writes one charge per child or
#   family, sharing a `batch_id`.
# - payment: money the club received (method, reference such as a check
#   number).
# - credit: a discount, scholarship or adjustment that lowers the balance.
# - donation: a gift to the club (method, reference). Recorded and listed,
#   but outside the balance: it pays nothing and is owed by no one.
# Balance = charges - payments - credits. Payments and credits pay charges
# off oldest due date first, which gives each charge its status.
#
# Admins and Accounting manage every family; parents read their own
# families' statements (no internal notes or who entered what).
KINDS = ("charge", "payment", "credit", "donation")
ACTIVE_REGISTRATIONS = ("pending", "accepted", "waitlisted")
METHODS = ("check", "cash", "venmo", "zelle", "paypal", "cashapp", "card", "bank", "other")
MAX_CENTS = 10_000_000  # $100,000 per entry
MANAGERS = {"admin", "accounting"}
PRIVATE = ("note", "created_by", "voided_by", "void_reason", "site_id")
# Online payments: at least $1, and a checkout is good for an hour.
MIN_ONLINE_CENTS = 100
CHECKOUT_MS = 60 * 60 * 1000


def _now():
    return int(time.time() * 1000)


def _cents(value):
    """Whole cents from a number or string of cents; None if invalid."""
    try:
        cents = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return cents if 0 < cents <= MAX_CENTS else None


def _family_name(family):
    parent = family.get("parent") or {}
    return str(parent.get("name") or "").strip() or str(parent.get("email") or "").strip() or "Family"


def _player_name(player):
    return " ".join(filter(None, (player.get("first_name"), player.get("last_name")))) or "Player"


def _view(entry, figures, private=True):
    row = {k: v for k, v in entry.items() if private or k not in PRIVATE}
    row.pop("site_id", None)
    if entry.get("kind") == "charge" and entry["entry_id"] in figures["charges"]:
        row.update(figures["charges"][entry["entry_id"]])
    return row


def _by_family(entries):
    grouped = {}
    for e in entries:
        grouped.setdefault(e.get("family_id"), []).append(e)
    return grouped


def _manager_view(site):
    site_id = site["site_id"]
    today = club_today(site)
    families = query_all(families_table, site_id)
    players = {p["player_id"]: p for p in query_all(players_table, site_id)}
    teams = query_all(teams_table, site_id)
    entries = query_all(ledger_table, site_id)
    grouped = _by_family(entries)
    rows, views = [], []
    for family in families:
        own = grouped.get(family["family_id"], [])
        figures = statement(own, today)
        views += [_view(e, figures) for e in own]
        kids = [players[pid] for pid in family_players(family) if pid in players]
        rows.append({
            "family_id": family["family_id"], "name": _family_name(family),
            "children": [{"player_id": p["player_id"], "name": _player_name(p), "team_id": p.get("team_id", "")} for p in kids],
            **{k: figures[k] for k in ("billed_cents", "received_cents", "balance_cents", "overdue_cents")},
        })
    month = today[:7]
    live = [e for e in entries if not e.get("voided_at")]
    return json_response(200, {
        "online": _online(),
        "today": today,
        "families": sorted(rows, key=lambda r: r["name"].lower()),
        "entries": sorted(views, key=lambda e: (e.get("date", ""), e.get("created_at", 0)), reverse=True),
        "teams": [{f: t.get(f, "") for f in ("team_id", "name", "division", "order")} for t in teams],
        "totals": {
            "outstanding_cents": sum(max(r["balance_cents"], 0) for r in rows),
            "overdue_cents": sum(r["overdue_cents"] for r in rows),
            "received_month_cents": sum(int(e.get("amount_cents", 0)) for e in live
                                        if e.get("kind") == "payment" and str(e.get("date", "")).startswith(month)),
            "donations_month_cents": sum(int(e.get("amount_cents", 0)) for e in live
                                         if e.get("kind") == "donation" and str(e.get("date", "")).startswith(month)),
            "credit_cents": sum(-r["balance_cents"] for r in rows if r["balance_cents"] < 0),
        },
        "methods": list(METHODS),
    })


def _targets(site_id, body):
    """[(family, player or None)] a charge goes to, and names skipped
    (children on no family). Exactly one of family_id, player_id,
    team_id, all."""
    families = query_all(families_table, site_id)
    owner = {pid: f for f in families for pid in family_players(f)}
    players = {p["player_id"]: p for p in query_all(players_table, site_id)}
    if body.get("all") is True:
        return [(f, None) for f in families if family_players(f)], [], None
    if body.get("team_id"):
        team_id = str(body["team_id"])
        if not teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"):
            return [], [], "That team doesn't exist."
        roster = [p for p in players.values() if p.get("team_id") == team_id]
        if not roster:
            return [], [], "That team has no players."
        found = [(owner[p["player_id"]], p) for p in roster if p["player_id"] in owner]
        skipped = [_player_name(p) for p in roster if p["player_id"] not in owner]
        return found, skipped, None if found else "None of the team's players are in a family yet (Parents)."
    if body.get("player_id"):
        player = players.get(str(body["player_id"]))
        if not player:
            return [], [], "That player doesn't exist."
        if player["player_id"] not in owner:
            return [], [], f"{_player_name(player)} isn't in a family yet. Add them in Parents first."
        return [(owner[player["player_id"]], player)], [], None
    family = next((f for f in families if f["family_id"] == body.get("family_id")), None)
    if not family:
        return [], [], "Pick a family, a player, a team, or every family."
    return [(family, None)], [], None


def _create(site, email, body):
    site_id = site["site_id"]
    kind = body.get("kind")
    if kind not in KINDS:
        return json_response(400, {"error": "Choose a charge, a payment, a credit, or a donation."})
    amount = _cents(body.get("amount_cents"))
    if amount is None:
        return json_response(400, {"error": "Enter an amount up to $100,000."})
    date = str(body.get("date") or club_today(site))
    if not valid_date(date):
        return json_response(400, {"error": "Choose a date."})
    description = str(body.get("description") or "").strip()[:200]
    entry = {"kind": kind, "amount_cents": amount, "date": date, "description": description,
             "note": str(body.get("note") or "").strip()[:1000], "created_at": _now(), "created_by": email}
    if kind == "charge":
        if not description:
            return json_response(400, {"error": "Say what the charge is for, like \"Spring uniform\"."})
        due = str(body.get("due_date") or "")
        if due and not valid_date(due):
            return json_response(400, {"error": "Choose a valid due date."})
        entry["due_date"] = due
        targets, skipped, error = _targets(site_id, body)
    else:
        if kind in ("payment", "donation"):
            method = body.get("method") or "other"
            if method not in METHODS:
                return json_response(400, {"error": "Choose how it was paid."})
            entry.update(method=method, reference=str(body.get("reference") or "").strip()[:100])
        elif not description:
            return json_response(400, {"error": "Say what the credit is for, like \"Sibling discount\"."})
        if body.get("team_id") or body.get("all") is True:
            return json_response(400, {"error": "Payments, credits and donations go to one family."})
        targets, skipped, error = _targets(site_id, {"family_id": body.get("family_id")})
    if error:
        return json_response(400, {"error": error})
    batch = uuid.uuid4().hex if len(targets) > 1 else ""
    made = []
    with ledger_table.batch_writer() as writer:
        for family, player in targets:
            row = {**entry, "site_id": site_id, "entry_id": str(uuid.uuid4()), "family_id": family["family_id"]}
            if player:
                row.update(player_id=player["player_id"], player_name=_player_name(player))
            if batch:
                row["batch_id"] = batch
            writer.put_item(Item=row)
            made.append({k: v for k, v in row.items() if k != "site_id"})
    return json_response(201, {"entries": made, "skipped": skipped})


def _update(site, email, entry_id, body):
    """Fix the words (description, note, due date, reference), or void the
    entry with a reason. Amounts never change: void and enter again."""
    site_id = site["site_id"]
    entry = ledger_table.get_item(Key={"site_id": site_id, "entry_id": entry_id}).get("Item") if entry_id else None
    if not entry:
        return json_response(404, {"error": "not found"})
    if entry.get("voided_at"):
        return json_response(400, {"error": "This entry was voided."})
    if body.get("void") is True:
        reason = str(body.get("reason") or "").strip()[:200]
        if not reason:
            return json_response(400, {"error": "Say why it's being voided."})
        entry.update(voided_at=_now(), voided_by=email, void_reason=reason)
    else:
        if "amount_cents" in body and _cents(body["amount_cents"]) != entry.get("amount_cents"):
            return json_response(400, {"error": "Amounts can't change: void this entry and enter a new one."})
        for field, limit in (("description", 200), ("note", 1000), ("reference", 100)):
            if field in body:
                entry[field] = str(body.get(field) or "").strip()[:limit]
        if entry.get("kind") in ("charge", "credit") and not entry.get("description"):
            return json_response(400, {"error": "Add a description."})
        if "due_date" in body and entry.get("kind") == "charge":
            due = str(body.get("due_date") or "")
            if due and not valid_date(due):
                return json_response(400, {"error": "Choose a valid due date."})
            entry["due_date"] = due
        entry.update(updated_at=_now(), updated_by=email)
    ledger_table.put_item(Item=entry)
    return json_response(200, {k: v for k, v in entry.items() if k != "site_id"})


def _parent_view(site, families):
    """The caller's families' statements: live entries without internal
    notes, figures, and the club's payment methods (Club Info)."""
    site_id = site["site_id"]
    today = club_today(site)
    grouped = _by_family(query_all(ledger_table, site_id))
    out = []
    for family in families:
        own = [e for e in grouped.get(family["family_id"], []) if not e.get("voided_at")]
        figures = statement(own, today)
        out.append({
            "family_id": family["family_id"], "name": _family_name(family),
            **{k: figures[k] for k in ("billed_cents", "received_cents", "balance_cents", "overdue_cents")},
            "entries": sorted((_view(e, figures, private=False) for e in own),
                              key=lambda e: (e.get("date", ""), e.get("created_at", 0)), reverse=True),
        })
    info = site.get("info") or {}
    return json_response(200, {"today": today, "families": out, "payments": info.get("payments") or [], "online": _online(),
                               "mailing_address": info.get("mailing_address", ""), "club": site.get("name", "")})


# --- online payments ---------------------------------------------------------
#
# A checkout is a Payments row (open -> paid, or expired/canceled). The
# provider takes the card; `record_payment` turns a paid checkout into a
# ledger entry exactly once (a conditional open -> paid in the same
# transaction), whether the mock or, later, Stripe's webhook reports it.


def _online():
    prov = payment_provider()
    return prov.public() if prov else None


def _balance(site, family_id):
    entries = [e for e in query_all(ledger_table, site["site_id"]) if e.get("family_id") == family_id]
    return statement(entries, club_today(site))["balance_cents"]


def _payment_view(site, payment, families):
    family = next((f for f in families if f["family_id"] == payment["family_id"]), {})
    prov = payment_provider()
    return {**{k: payment.get(k) for k in ("payment_id", "family_id", "amount_cents", "fee_cents", "donation_cents",
                                           "registration_id", "description", "player_name", "status", "error", "last4",
                                           "entry_id", "created_at", "expires_at", "paid_at")},
            "family_name": _family_name(family), "club": site.get("name", ""),
            "online": prov.public() if prov and prov.name == payment.get("provider") else None}


def _registration_checkout(site, families, body):
    """(fields, error) for paying a registration when submitting it: its fee
    (unless already billed in full and paid) plus an optional donation if
    the program asks and the club is a non-profit. Once per registration."""
    site_id = site["site_id"]
    registration = registrations_table.get_item(
        Key={"site_id": site_id, "registration_id": str(body.get("registration_id") or "")}).get("Item")
    if not registration or registration["family_id"] not in {f["family_id"] for f in families}:
        return None, json_response(404, {"error": "not found"})
    if registration["status"] not in ACTIVE_REGISTRATIONS:
        return None, json_response(400, {"error": "This registration was withdrawn or declined."})
    entries = query_all(ledger_table, site_id)
    if any(e.get("registration_id") == registration["registration_id"] and e.get("kind") in ("payment", "donation")
           and not e.get("voided_at") for e in entries):
        return None, json_response(400, {"error": "This registration is already paid. See Billing for your balance."})
    program = programs_table.get_item(Key={"site_id": site_id, "program_id": registration["program_id"]}).get("Item") or {}
    donation = 0
    if body.get("donation_cents"):
        asks = (site.get("info") or {}).get("nonprofit") == "on" and (program.get("donation") or {}).get("on")
        donation = _cents(body.get("donation_cents"))
        if not asks:
            return None, json_response(400, {"error": "This program doesn't take donations."})
        if donation is None or donation < MIN_ONLINE_CENTS:
            return None, json_response(400, {"error": "A donation is $1.00 or more."})
    fee = int(registration.get("fee_cents") or 0)
    if fee + donation < MIN_ONLINE_CENTS:
        return None, json_response(400, {"error": "Nothing to pay for this registration."})
    name = " ".join(filter(None, (registration.get("first_name"), registration.get("last_name"))))
    return {"family_id": registration["family_id"], "registration_id": registration["registration_id"],
            "fee_cents": fee, "donation_cents": donation, "amount_cents": fee + donation,
            "player_id": registration.get("roster_player_id") or registration.get("player_id", ""), "player_name": name,
            "description": f"{program.get('name') or 'Program'} registration"}, None


def _checkout(site, email, families, body):
    prov = payment_provider()
    if prov is None:
        return json_response(400, {"error": "Online payments aren't turned on for this club."})
    if body.get("registration_id"):
        fields, error = _registration_checkout(site, families, body)
        if error:
            return error
    else:
        family = next((f for f in families if f["family_id"] == str(body.get("family_id") or "")), None)
        if family is None:
            return json_response(404, {"error": "not found"})
        amount = _cents(body.get("amount_cents"))
        balance = _balance(site, family["family_id"])
        if amount is None or amount < MIN_ONLINE_CENTS:
            return json_response(400, {"error": "Pay at least $1.00."})
        if amount > balance:
            return json_response(400, {"error": "That's more than your family owes."})
        fields = {"family_id": family["family_id"], "amount_cents": amount, "fee_cents": amount, "donation_cents": 0}
    now = _now()
    payment = {"site_id": site["site_id"], "payment_id": str(uuid.uuid4()), **fields,
               "status": "open", "provider": prov.name, "created_by": email,
               "created_at": now, "updated_at": now, "expires_at": now + CHECKOUT_MS, "attempts": 0}
    payments_table.put_item(Item=payment, ConditionExpression="attribute_not_exists(payment_id)")
    return json_response(201, {**_payment_view(site, payment, families),
                               "checkout_url": prov.checkout_url(site["site_id"], payment["payment_id"])})


def _close(payment, status, error=""):
    """Marks an open checkout expired or canceled (if still open)."""
    try:
        payments_table.update_item(
            Key={"site_id": payment["site_id"], "payment_id": payment["payment_id"]},
            UpdateExpression="SET #s = :s, #e = :e, updated_at = :now",
            ConditionExpression="#s = :open",
            ExpressionAttributeNames={"#s": "status", "#e": "error"},
            ExpressionAttributeValues={":s": status, ":e": error, ":now": _now(), ":open": "open"})
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    payment.update(status=status, error=error)


def record_payment(site, payment, last4, actor):
    """A paid checkout -> one ledger payment. Safe to call twice (a retried
    webhook): only the call that moves the row from open writes the entry."""
    prov = payment_provider()
    now = _now()
    common = {"site_id": site["site_id"], "family_id": payment["family_id"], "date": club_today(site), "method": "card",
              "reference": f"Online{f' ({prov.label})' if prov and prov.test_mode else ''} ···· {last4}",
              "payment_id": payment["payment_id"], "note": "", "created_at": now, "created_by": actor}
    for key in ("registration_id", "player_id", "player_name"):
        if payment.get(key):
            common[key] = payment[key]
    fee = int(payment.get("fee_cents", payment["amount_cents"]) or 0)
    donation = int(payment.get("donation_cents") or 0)
    entries = []
    if fee:
        entries.append({**common, "entry_id": str(uuid.uuid4()), "kind": "payment", "amount_cents": fee,
                        "description": payment.get("description") or "Online payment"})
    if donation:
        entries.append({**common, "entry_id": str(uuid.uuid4()), "kind": "donation", "amount_cents": donation,
                        "description": "Donation"})
    entry = entries[0]
    try:
        dynamodb.meta.client.transact_write_items(TransactItems=[
            {"Update": {"TableName": payments_table.name,
                        "Key": {"site_id": site["site_id"], "payment_id": payment["payment_id"]},
                        "UpdateExpression": "SET #s = :paid, entry_id = :entry, last4 = :last4, paid_at = :now, updated_at = :now, #e = :none",
                        "ConditionExpression": "#s = :open",
                        "ExpressionAttributeNames": {"#s": "status", "#e": "error"},
                        "ExpressionAttributeValues": {":paid": "paid", ":entry": entry["entry_id"], ":last4": last4, ":now": now,
                                                      ":open": "open", ":none": ""}}},
            *({"Put": {"TableName": ledger_table.name, "Item": e, "ConditionExpression": "attribute_not_exists(entry_id)"}}
              for e in entries),
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] not in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            raise
        return payments_table.get_item(Key={"site_id": site["site_id"], "payment_id": payment["payment_id"]})["Item"]
    payment.update(status="paid", entry_id=entry["entry_id"], last4=last4, paid_at=now, error="")
    _receipt(site, payment, fee, donation, common["reference"])
    return payment


def _receipt(site, payment, fee, donation, reference):
    """Emails the family a receipt (common.send_email: test mode)."""
    family = families_table.get_item(Key={"site_id": site["site_id"], "family_id": payment["family_id"]}).get("Item") or {}
    club = site.get("name") or "The club"
    lines = [f"Thank you! {club} received your payment of {_dollars(fee + donation)} ({reference})."]
    if fee:
        lines.append(f"{payment.get('description') or 'Payment'}: {_dollars(fee)}")
    if donation:
        lines.append(f"Donation: {_dollars(donation)}")
    site_id = site["site_id"]
    lines.append(f"Your statement: {app_link(f'#/sites/{site_id}/parent/billing')}")
    send_email(family_sign_in_emails(family), f"{club}: payment received, {_dollars(fee + donation)}", "\n\n".join(lines + [club]))


def _dollars(cents):
    return f"${cents / 100:,.2f}".replace(".00", "")


def _mock_pay(site, email, families, payment, body):
    """The mock provider's checkout: a test card succeeds or is declined,
    as Stripe's hosted page would, then record_payment as its webhook would."""
    prov = payment_provider()
    if not prov or prov.name != "mock" or payment.get("provider") != "mock":
        return json_response(404, {"error": "not found"})
    if payment["status"] == "paid":
        return json_response(200, _payment_view(site, payment, families))
    if payment["status"] != "open":
        return json_response(400, {"error": "This checkout is closed. Start again from Billing."})
    if _now() > int(payment.get("expires_at") or 0):
        _close(payment, "expired")
        return json_response(400, {"error": "This checkout expired. Start again from Billing."})
    if not payment.get("registration_id") and int(payment["amount_cents"]) > _balance(site, payment["family_id"]):
        _close(payment, "canceled", "The balance changed before payment.")
        return json_response(400, {"error": "Your balance changed since you started. Start again from Billing."})
    if payment.get("registration_id") and any(
            e.get("registration_id") == payment["registration_id"] and e.get("kind") in ("payment", "donation")
            and not e.get("voided_at") for e in query_all(ledger_table, site["site_id"])):
        _close(payment, "canceled", "This registration was already paid.")
        return json_response(400, {"error": "This registration is already paid. See Billing for your balance."})
    ok, error, last4 = prov.charge(body.get("card_number"))
    if not last4:  # not a test card: refused, nothing recorded
        return json_response(400, {"error": error})
    if not ok:
        payments_table.update_item(
            Key={"site_id": site["site_id"], "payment_id": payment["payment_id"]},
            UpdateExpression="SET #e = :e, attempts = :n, updated_at = :now",
            ExpressionAttributeNames={"#e": "error"},
            ExpressionAttributeValues={":e": error, ":n": int(payment.get("attempts") or 0) + 1, ":now": _now()})
        payment.update(error=error)
        return json_response(402, {"error": error, "payment": _payment_view(site, payment, families)})
    return json_response(200, _payment_view(site, record_payment(site, payment, last4, email), families))


def _family_route(event, site, email, method, params):
    # Families waiting for approval can pay for their registrations (and
    # see what they owe), the only other thing they can do.
    families = caller_families(site, email, pending=True)
    if not families:
        return json_response(404, {"error": "not found"})
    route = event.get("routeKey") or ""
    if "/checkout" not in route:
        return _parent_view(site, families) if method == "GET" else json_response(404, {"error": "not found"})
    if method == "POST" and not params.get("payment_id"):
        return _checkout(site, email, families, json_body(event))
    payment = payments_table.get_item(Key={"site_id": site["site_id"], "payment_id": params.get("payment_id") or ""}).get("Item")
    if not payment or payment["family_id"] not in {f["family_id"] for f in families}:
        return json_response(404, {"error": "not found"})
    if method == "GET":
        if payment["status"] == "open" and _now() > int(payment.get("expires_at") or 0):
            _close(payment, "expired")
        return json_response(200, _payment_view(site, payment, families))
    if method == "POST" and route.endswith("/pay"):
        return _mock_pay(site, email, families, payment, json_body(event))
    return json_response(405, {"error": "method not allowed"})


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    method = event.get("requestContext", {}).get("http", {}).get("method")
    params = event.get("pathParameters") or {}
    site_id = params.get("site_id")
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return json_response(404, {"error": "not found"})

    if "/family/" in (event.get("routeKey") or ""):
        return _family_route(event, site, email, method, params)

    member = staff_member(site_id, email)
    if member is None:
        return json_response(404, {"error": "not found"})
    if not staff_roles(member) & MANAGERS:
        return json_response(403, {"error": "Only club admins and accounting can manage billing."})
    if method == "GET":
        return _manager_view(site)
    if method == "POST" and not params.get("entry_id"):
        return _create(site, email, json_body(event))
    if method == "PUT" and params.get("entry_id"):
        return _update(site, email, params["entry_id"], json_body(event))
    return json_response(405, {"error": "method not allowed"})
