import calendar
import json
import re
import uuid
from datetime import date as Date, datetime, timedelta
from zoneinfo import ZoneInfo

from botocore.exceptions import ClientError

import common
from common import db
from payments import provider as payment_provider

api = common.Api(__name__)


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
# - refund: money the club gave back (method, reference); it raises the
#   balance, so at most the family's credit.
# Balance = charges - payments - credits + refunds. Payments and credits pay charges
# off oldest due date first, which gives each charge its status.
#
# Admins and Accounting manage every family; parents read their own
# families' statements (no internal notes or who entered what).
#
# Giving and the store (public site; `.../give` routes): anyone signed in
# with a verified email (never anonymous) gives a donation (non-profit
# clubs) or support payment, or buys Club Info store items, through the
# same checkout. Recorded with family_id "" and the giver's email and name:
# a `donation` (`purpose` donation/support) or a `sale` (`items`), both
# outside every balance. The giver gets the receipt.
GIFTS = ("donation", "support")
MAX_ORDER_LINES = 30  # a line per item, size and color
MAX_QUANTITY = 20
MAX_CART_REGISTRATIONS = 20
KINDS = ("charge", "payment", "credit", "donation", "refund")
ACTIVE_REGISTRATIONS = ("pending", "accepted", "waitlisted")
METHODS = ("check", "cash", "venmo", "zelle", "paypal", "cashapp", "card", "bank", "other")
MANAGERS = {"admin", "accounting"}
PRIVATE = ("note", "created_by", "voided_by", "void_reason", "site_id")
# Online payments: at least $1, and a checkout is good for an hour.
MIN_ONLINE_CENTS = 100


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
    today = common.club_today(site)
    families = common.query_all(db.families, site_id)
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
    teams = common.query_all(db.teams, site_id)
    entries = common.query_all(db.ledger, site_id)
    grouped = _by_family(entries)
    rows, views = [], []
    for family in families:
        own = grouped.get(family["family_id"], [])
        figures = common.statement(own, today)
        views += [_view(e, figures) for e in own]
        kids = [players[pid] for pid in common.family_players(family) if pid in players]
        rows.append({
            "family_id": family["family_id"], "name": common.family_name(family),
            "children": [{"player_id": p["player_id"], "name": common.player_name(p), "team_id": p.get("team_id", "")} for p in kids],
            **{k: figures[k] for k in ("billed_cents", "received_cents", "balance_cents", "overdue_cents")},
        })
    # Gifts and store orders from the public site belong to no family.
    views += [_view(e, {"charges": {}}) for e in grouped.get("", [])]
    month = today[:7]
    live = [e for e in entries if not e.get("voided_at")]
    return common.json_response(200, {
        "online": _online(),
        "today": today,
        "club": site.get("name", ""),
        "families": sorted(rows, key=lambda r: r["name"].lower()),
        "entries": sorted(views, key=lambda e: (e.get("date", ""), e.get("created_at", 0)), reverse=True),
        "failed": _failed_tries(site),
        "carts": _carts_view(site, families, entries),
        "teams": [{f: t.get(f, "") for f in ("team_id", "name", "division", "order")} for t in teams],
        "totals": {
            "outstanding_cents": sum(max(r["balance_cents"], 0) for r in rows),
            "overdue_cents": sum(r["overdue_cents"] for r in rows),
            "received_month_cents": sum(int(e.get("amount_cents", 0)) for e in live
                                        if e.get("kind") == "payment" and str(e.get("date", "")).startswith(month)),
            "donations_month_cents": sum(int(e.get("amount_cents", 0)) for e in live
                                         if e.get("kind") == "donation" and str(e.get("date", "")).startswith(month)),
            "credit_cents": sum(-r["balance_cents"] for r in rows if r["balance_cents"] < 0),
            "sales_month_cents": sum(int(e.get("amount_cents", 0)) for e in live
                                     if e.get("kind") == "sale" and str(e.get("date", "")).startswith(month)),
        },
        "methods": list(METHODS),
        "schedules": sorted((_schedule_view(s) for s in common.query_all(db.bill_schedules, site_id)), key=lambda s: s["description"].lower()),
        "settings": _settings(site),
    })


# --- recurring bills, overdue reminders --------------------------------------
#
# A schedule bills a family, a team (one charge per player) or every family
# the same amount each month on `day` (1-28), from `start_month` to
# `end_month` ("" = no end), due `due_days` later. The daily run
# (`{"billing_daily": true}`) posts what's due, once each (entry id
# sched-<schedule>-<YYYY-MM>-<family>[-<player>]), and emails overdue
# reminders when the club turned them on (`billing_settings`), at most
# every `every_days` per family.
MONTH_RE = re.compile(r"\d{4}-(0[1-9]|1[0-2])")
REMINDER_DAYS = (7, 14, 30)


def _settings(site):
    s = site.get("billing_settings") or {}
    every = int(s.get("every_days") or 14)
    return {"overdue_reminders": "on" if s.get("overdue_reminders") == "on" else "",
            "every_days": every if every in REMINDER_DAYS else 14, **common.payment_terms(site)}


def _save_settings(site, email, body):
    settings = {"overdue_reminders": "on" if body.get("overdue_reminders") == "on" else ""}
    try:
        every = int(body.get("every_days") or 14)
    except (TypeError, ValueError):
        every = 0
    if every not in REMINDER_DAYS:
        return common.json_response(400, {"error": "Remind every 7, 14 or 30 days."})
    settings["every_days"] = every
    # The club's payment terms (common.payment_terms). Charges already made
    # keep their dates.
    terms = common.payment_terms(site)
    for field, most in (("due_day", 28), ("received_day", 28), ("fee_days", 60)):
        if field in body:
            try:
                value = int(body.get(field) or 0)
            except (TypeError, ValueError):
                value = -1
            if not (1 if field == "due_day" else 0) <= value <= most:
                return common.json_response(400, {"error": "Days are 1 to 28 of the month, or up to 60 days for the registration fee."})
            terms[field] = value
    if terms["received_day"] and terms["received_day"] < terms["due_day"]:
        return common.json_response(400, {"error": "The received-by day can't be before the due day."})
    settings.update(terms)
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET billing_settings = :s",
                            ExpressionAttributeValues={":s": {**(site.get("billing_settings") or {}), **settings,
                                                              "updated_at": common.now_ms(), "updated_by": email}})
    return common.json_response(200, settings)


def _schedule_view(s):
    return {k: s.get(k, "") for k in ("schedule_id", "description", "amount_cents", "family_id", "team_id", "all", "day",
                                      "start_month", "end_month", "due_days", "active", "last_month")}


def _save_schedule(site, email, schedule_id, body):
    site_id = site["site_id"]
    current = db.bill_schedules.get_item(Key={"site_id": site_id, "schedule_id": schedule_id}).get("Item") if schedule_id else None
    if schedule_id and not current:
        return common.json_response(404, {"error": "not found"})
    s = dict(current or {"site_id": site_id, "schedule_id": uuid.uuid4().hex[:12], "created_at": common.now_ms(), "created_by": email,
                         "last_month": ""})
    s["description"] = str(body.get("description", s.get("description", "")) or "").strip()[:200]
    if not s["description"]:
        return common.json_response(400, {"error": "Say what the bill is for, like \"Monthly dues\"."})
    amount = common.cents(body.get("amount_cents", s.get("amount_cents")))
    if amount is None:
        return common.json_response(400, {"error": "Enter an amount up to $100,000."})
    s["amount_cents"] = amount
    if not current or any(k in body for k in ("family_id", "team_id", "all")):
        target = {k: body.get(k) for k in ("family_id", "team_id", "all") if body.get(k)}
        if len(target) != 1:
            return common.json_response(400, {"error": "Bill one family, one team, or every family."})
        _found, _skipped, error = _targets(site_id, target)
        if error:
            return common.json_response(400, {"error": error})
        s.update(family_id=str(target.get("family_id") or ""), team_id=str(target.get("team_id") or ""),
                 all=target.get("all") is True)
    try:
        day = int(body.get("day", s.get("day", 1)))
        due_days = int(body.get("due_days", s.get("due_days", 0)) or 0)
    except (TypeError, ValueError):
        return common.json_response(400, {"error": "The day and days until due are numbers."})
    if not 1 <= day <= 28 or not 0 <= due_days <= 60:
        return common.json_response(400, {"error": "Bill on day 1 to 28; due 0 to 60 days later."})
    s.update(day=day, due_days=due_days)
    for field in ("start_month", "end_month"):
        value = str(body.get(field, s.get(field, "")) or "")
        if value and not MONTH_RE.fullmatch(value):
            return common.json_response(400, {"error": "Months look like 2027-03."})
        s[field] = value
    if not s["start_month"]:
        s["start_month"] = common.club_today(site)[:7]
    if s["end_month"] and s["end_month"] < s["start_month"]:
        return common.json_response(400, {"error": "The last month is before the first."})
    s["active"] = body.get("active", s.get("active", True)) is not False
    s.update(updated_at=common.now_ms(), updated_by=email)
    db.bill_schedules.put_item(Item=s)
    return common.json_response(200 if current else 201, _schedule_view(s))


def _post_schedules(site, today):
    """Posts this month's charge of every active schedule whose day has come."""
    site_id, month, posted = site["site_id"], today[:7], 0
    for s in common.query_all(db.bill_schedules, site_id):
        if not s.get("active") or month < s.get("start_month", "") or (s.get("end_month") and month > s["end_month"]):
            continue
        if int(today[8:10]) < int(s.get("day") or 1) or s.get("last_month") == month:
            continue
        target = {"family_id": s["family_id"]} if s.get("family_id") else {"team_id": s["team_id"]} if s.get("team_id") else {"all": True}
        targets, _skipped, error = _targets(site_id, target)
        if error:
            continue
        bill_day = f"{month}-{int(s.get('day') or 1):02d}"
        due = (Date.fromisoformat(bill_day) + timedelta(days=int(s.get("due_days") or 0))).isoformat() if s.get("due_days") else ""
        label = f"{calendar.month_name[int(month[5:])]} {month[:4]}"
        for family, player in targets:
            row = {"site_id": site_id, "family_id": family["family_id"], "kind": "charge", "amount_cents": int(s["amount_cents"]),
                   "date": bill_day, "due_date": due, "description": f"{s['description']} ({label})", "note": "",
                   "schedule_id": s["schedule_id"], "month": month, "created_at": common.now_ms(), "created_by": "Recurring bill",
                   "entry_id": "-".join(filter(None, ("sched", s["schedule_id"], month, family["family_id"],
                                                      player["player_id"] if player else "")))}
            if player:
                row.update(player_id=player["player_id"], player_name=common.player_name(player))
            try:
                db.ledger.put_item(Item=row, ConditionExpression="attribute_not_exists(entry_id)")
                posted += 1
            except ClientError as exc:
                if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
        db.bill_schedules.update_item(Key={"site_id": site_id, "schedule_id": s["schedule_id"]},
                                    UpdateExpression="SET last_month = :m", ExpressionAttributeValues={":m": month})
    return posted


def _remind_overdue(site, today):
    """Emails families with an overdue amount (account emails), at most
    every `every_days` each."""
    settings = _settings(site)
    if settings["overdue_reminders"] != "on":
        return 0
    site_id = site["site_id"]
    grouped = _by_family(common.query_all(db.ledger, site_id))
    last = dict((site.get("billing_settings") or {}).get("reminded") or {})
    cutoff = (Date.fromisoformat(today) - timedelta(days=settings["every_days"])).isoformat()
    sent = 0
    club = site.get("name") or "The club"
    for family in common.query_all(db.families, site_id):
        figures = common.statement(grouped.get(family["family_id"], []), today)
        if figures["overdue_cents"] <= 0 or last.get(family["family_id"], "") > cutoff:
            continue
        body = (f"{club}: your family has {_dollars(figures['overdue_cents'])} overdue "
                f"(balance {_dollars(figures['balance_cents'])}).\n\n"
                f"See your statement and pay: {common.app_link(f'#/sites/{site_id}/parent/billing')}\n\n{club}")
        sent += common.send_email(common.family_sign_in_emails(family), f"{club}: payment overdue, {_dollars(figures['overdue_cents'])}",
                           body, site=site)
        last[family["family_id"]] = today
    if sent:
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET billing_settings.reminded = :r",
                                ExpressionAttributeValues={":r": last})
    return sent


@api.job("billing_daily")
def billing_daily(event):
    posted = reminded = 0
    kwargs = {}
    while True:
        page = db.sites.scan(**kwargs)
        for site in page.get("Items", []):
            if common.club_stopped(site):
                continue  # stopped for not renewing: no bills, no reminders
            today = common.club_today(site)
            posted += _post_schedules(site, today)
            reminded += _remind_overdue(site, today)
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return {"posted": posted, "reminded": reminded}


# --- discount codes on bills --------------------------------------------------
# A code whose `applies` includes "bills" (registrations Lambda, Discounts)
# gives a family a credit: percent of its balance, or an amount (never more
# than the balance). Uses count conditionally, as at registration.
def _bill_code(site, email, families, body):
    family = next((f for f in families if f["family_id"] == str(body.get("family_id") or "")), None)
    if family is None:
        return common.json_response(404, {"error": "not found"})
    code = str(body.get("code") or "").strip().upper()
    discount = db.discounts.get_item(Key={"site_id": site["site_id"], "code": code}).get("Item") if code else None
    bad = "That code isn't valid for bills."
    if not discount or not discount.get("active") or "bills" not in (discount.get("applies") or ["registration"]):
        return common.json_response(400, {"error": bad})
    if discount.get("family_id") and discount["family_id"] != family["family_id"]:
        return common.json_response(400, {"error": "That code is for another family."})
    today = common.club_today(site)
    if discount.get("expires") and today > discount["expires"]:
        return common.json_response(400, {"error": "That code has expired."})
    if discount.get("max_uses") and discount.get("uses", 0) >= discount["max_uses"]:
        return common.json_response(400, {"error": "That code has been used up."})
    entries = common.query_all(db.ledger, site["site_id"])
    own = [e for e in entries if e.get("family_id") == family["family_id"]]
    if discount.get("per_family") and sum(1 for e in own if e.get("discount_code") == code and not e.get("voided_at")) >= discount["per_family"]:
        return common.json_response(400, {"error": "Your family has already used that code."})
    balance = common.statement(own, today)["balance_cents"]
    off = balance * int(discount.get("percent") or 0) // 100 if discount.get("kind") == "percent" else int(discount.get("amount_cents") or 0)
    off = min(off, balance)
    if off <= 0:
        return common.json_response(400, {"error": "Your family has nothing to pay right now."})
    if body.get("check") is True:
        return common.json_response(200, {"code": code, "off_cents": off})
    row = {"site_id": site["site_id"], "entry_id": _adjust_id(own, family["family_id"]), "family_id": family["family_id"], "kind": "credit",
           "amount_cents": off, "date": today, "description": f"Discount code {code}", "note": "", "discount_code": code,
           "created_at": common.now_ms(), "created_by": email}
    uses = int(discount.get("uses", 0))
    try:
        db.client.transact_write_items(TransactItems=[
            {"Update": {"TableName": db.discounts.name, "Key": {"site_id": site["site_id"], "code": code},
                        "UpdateExpression": "SET uses = :new", "ConditionExpression": "uses = :old",
                        "ExpressionAttributeValues": {":new": uses + 1, ":old": uses}}},
            {"Put": {"TableName": db.ledger.name, "Item": row, "ConditionExpression": "attribute_not_exists(entry_id)"}},
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] not in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            raise
        return common.json_response(409, {"error": "Someone just used this code, or the balance changed. Try again."})
    return common.json_response(201, {k: v for k, v in row.items() if k != "site_id"})


def _targets(site_id, body):
    """[(family, player or None)] a charge goes to, and names skipped
    (children on no family). Exactly one of family_id, player_id,
    team_id, all."""
    families = common.query_all(db.families, site_id)
    owner = {pid: f for f in families for pid in common.family_players(f)}
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
    if body.get("all") is True:
        return [(f, None) for f in families if common.family_players(f)], [], None
    if body.get("team_id"):
        team_id = str(body["team_id"])
        if not db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item"):
            return [], [], "That team doesn't exist."
        roster = [p for p in players.values() if p.get("team_id") == team_id]
        if not roster:
            return [], [], "That team has no players."
        found = [(owner[p["player_id"]], p) for p in roster if p["player_id"] in owner]
        skipped = [common.player_name(p) for p in roster if p["player_id"] not in owner]
        return found, skipped, None if found else "None of the team's players are in a family yet (Parents)."
    if body.get("player_id"):
        player = players.get(str(body["player_id"]))
        if not player:
            return [], [], "That player doesn't exist."
        if player["player_id"] not in owner:
            return [], [], f"{common.player_name(player)} isn't in a family yet. Add them in Parents first."
        return [(owner[player["player_id"]], player)], [], None
    family = next((f for f in families if f["family_id"] == body.get("family_id")), None)
    if not family:
        return [], [], "Pick a family, a player, a team, or every family."
    return [(family, None)], [], None


def _create(site, email, body):
    site_id = site["site_id"]
    kind = body.get("kind")
    if kind not in KINDS:
        raise common.Bad("Choose a charge, a payment, a credit, a donation or a refund.")
    amount = common.cents(body.get("amount_cents"))
    if amount is None:
        raise common.Bad("Enter an amount up to $100,000.")
    date = str(body.get("date") or common.club_today(site))
    if not common.valid_date(date):
        raise common.Bad("Choose a date.")
    description = str(body.get("description") or "").strip()[:200]
    entry = {"kind": kind, "amount_cents": amount, "date": date, "description": description,
             "note": str(body.get("note") or "").strip()[:1000], "created_at": common.now_ms(), "created_by": email}
    if kind == "charge":
        targets, skipped, error = _charge_targets(site_id, entry, body)
    else:
        targets, skipped, error = _family_entry(site, entry, body)
    if error:
        raise common.Bad(error)
    if entry.get("entry_id"):  # a credit or refund: one family, written only if new (ADJUSTS)
        [(family, _player)] = targets
        row = {**entry, "site_id": site_id, "family_id": family["family_id"]}
        try:
            db.ledger.put_item(Item=row, ConditionExpression="attribute_not_exists(entry_id)")
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            return common.json_response(409, {"error": "The family's balance just changed. Check it and try again."})
        return common.json_response(201, {"entries": [{k: v for k, v in row.items() if k != "site_id"}], "skipped": skipped})
    batch = uuid.uuid4().hex if len(targets) > 1 else ""
    made = []
    with db.ledger.batch_writer() as writer:
        for family, player in targets:
            row = {**entry, "site_id": site_id, "entry_id": str(uuid.uuid4()), "family_id": family["family_id"]}
            if player:
                row.update(player_id=player["player_id"], player_name=common.player_name(player))
            if batch:
                row["batch_id"] = batch
            writer.put_item(Item=row)
            made.append({k: v for k, v in row.items() if k != "site_id"})
    return common.json_response(201, {"entries": made, "skipped": skipped})


def _charge_targets(site_id, entry, body):
    """A charge: its due date, and who it goes to (a family, a team's
    families or every family)."""
    if not entry["description"]:
        raise common.Bad("Say what the charge is for, like \"Spring uniform\".")
    due = str(body.get("due_date") or "")
    if due and not common.valid_date(due):
        raise common.Bad("Choose a valid due date.")
    entry["due_date"] = due
    return _targets(site_id, body)


def _family_entry(site, entry, body):
    """A payment, credit, donation or refund: to one family; how it was paid
    (or refunded); a refund at most the family's credit."""
    kind = entry["kind"]
    if kind in ("payment", "donation", "refund"):
        method = body.get("method") or "other"
        if method not in METHODS:
            raise common.Bad("Choose how it was paid." if kind != "refund" else "Choose how it was refunded.")
        entry.update(method=method, reference=str(body.get("reference") or "").strip()[:100])
    family_id = str(body.get("family_id") or "")
    if kind in ADJUSTS:
        own = _own(site, family_id)
        balance = common.statement(own, common.club_today(site))["balance_cents"]
        entry["entry_id"] = _adjust_id(own, family_id)
    if kind == "refund":
        if body.get("registration_id"):
            entry["registration_id"] = str(body["registration_id"])[:64]
        most = min(-balance, _paid_in(own))
        if entry["amount_cents"] > most:
            raise common.Bad(f"Refund at most what the family paid and has as credit ({_dollars(max(most, 0))}).")
    elif kind == "credit":
        if not entry["description"]:
            raise common.Bad("Say what the credit is for, like \"Sibling discount\".")
        if entry["amount_cents"] > balance:
            raise common.Bad(f"A credit can be at most what the family owes ({_dollars(max(balance, 0))}).")
    if body.get("team_id") or body.get("all") is True:
        raise common.Bad("Payments, credits, donations and refunds go to one family.")
    return _targets(site["site_id"], {"family_id": body.get("family_id")})


def _update(site, email, entry_id, body):
    """Fix the words (description, note, due date, reference), or void the
    entry with a reason. Amounts never change: void and enter again."""
    site_id = site["site_id"]
    entry = db.ledger.get_item(Key={"site_id": site_id, "entry_id": entry_id}).get("Item") if entry_id else None
    if not entry:
        return common.json_response(404, {"error": "not found"})
    if entry.get("voided_at"):
        return common.json_response(400, {"error": "This entry was voided."})
    if body.get("void") is True:
        reason = str(body.get("reason") or "").strip()[:200]
        if not reason:
            return common.json_response(400, {"error": "Say why it's being voided."})
        entry.update(voided_at=common.now_ms(), voided_by=email, void_reason=reason)
    else:
        if "amount_cents" in body and common.cents(body["amount_cents"]) != entry.get("amount_cents"):
            return common.json_response(400, {"error": "Amounts can't change: void this entry and enter a new one."})
        for field, limit in (("description", 200), ("note", 1000), ("reference", 100)):
            if field in body:
                entry[field] = str(body.get(field) or "").strip()[:limit]
        if entry.get("kind") in ("charge", "credit") and not entry.get("description"):
            return common.json_response(400, {"error": "Add a description."})
        if "due_date" in body and entry.get("kind") == "charge":
            due = str(body.get("due_date") or "")
            if due and not common.valid_date(due):
                return common.json_response(400, {"error": "Choose a valid due date."})
            entry["due_date"] = due
        entry.update(updated_at=common.now_ms(), updated_by=email)
    db.ledger.put_item(Item=entry)
    return common.json_response(200, {k: v for k, v in entry.items() if k != "site_id"})


def _parent_view(site, families):
    """The caller's families' statements: live entries without internal
    notes, figures, and the club's payment methods (Club Info)."""
    site_id = site["site_id"]
    today = common.club_today(site)
    grouped = _by_family(common.query_all(db.ledger, site_id))
    out = []
    for family in families:
        own = [e for e in grouped.get(family["family_id"], []) if not e.get("voided_at")]
        figures = common.statement(own, today)
        out.append({
            "family_id": family["family_id"], "name": common.family_name(family),
            **{k: figures[k] for k in ("billed_cents", "received_cents", "balance_cents", "overdue_cents")},
            "entries": sorted((_view(e, figures, private=False) for e in own),
                              key=lambda e: (e.get("date", ""), e.get("created_at", 0)), reverse=True),
        })
    info = site.get("info") or {}
    return common.json_response(200, {"today": today, "families": out, "payments": info.get("payments") or [], "online": _online(),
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


def _own(site, family_id):
    return [e for e in common.query_all(db.ledger, site["site_id"]) if e.get("family_id") == family_id]


def _balance(site, family_id):
    return common.statement(_own(site, family_id), common.club_today(site))["balance_cents"]


# Credits and refunds never give money away (decided 2026-12-30): a credit,
# by staff or a discount code, is at most what the family owes, so it never
# leaves a negative balance; a refund is at most the family's credit and
# what it actually paid in (payments less refunds), never money a credit
# gave. Each one's entry_id is the family's next adjustment number, written
# only if new, so two at once can't both use the same balance.
ADJUSTS = ("credit", "refund")


def _adjust_id(own, family_id):
    return f"adj-{family_id}-{1 + sum(1 for e in own if e.get('kind') in ADJUSTS)}"


def _paid_in(own):
    live = [e for e in own if not e.get("voided_at")]
    return sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") == "payment") \
        - sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") == "refund")


def _part_lines(part):
    """A cart registration as lines to show: its fee, then its donation."""
    return [{"label": label, "amount_cents": cents} for label, cents in (
        (part["label"], int(part["fee_cents"])),
        (f"Donation with {part['player_name']}'s registration", int(part["donation_cents"]))) if cents]


def _payment_view(site, payment, families):
    family = next((f for f in families if f["family_id"] == payment["family_id"]), {})
    prov = payment_provider()
    return {**{k: payment.get(k) for k in ("payment_id", "family_id", "amount_cents", "fee_cents", "donation_cents",
                                           "registration_id", "description", "player_name", "status", "error", "last4",
                                           "entry_id", "created_at", "expires_at", "paid_at", "gift", "items", "note",
                                           "donor_name", "cart", "level_name", "business", "sponsor_id")},
            "lines": [line for p in payment.get("parts") or [] for line in _part_lines(p)],
            "family_name": common.family_name(family) if family else "", "club": site.get("name", ""),
            "online": prov.public() if prov and prov.name == payment.get("provider") else None}


def _registration_paid(entries, registration_id):
    return any(e.get("registration_id") == registration_id and e.get("kind") in ("payment", "donation")
               and not e.get("voided_at") for e in entries)


def _registration_checkout(site, families, body, entries=None):
    """(fields, error) for paying a registration when submitting it: its fee
    (unless already billed in full and paid) plus an optional donation if
    the program asks and the club is a non-profit. Once per registration."""
    site_id = site["site_id"]
    registration = db.registrations.get_item(
        Key={"site_id": site_id, "registration_id": str(body.get("registration_id") or "")}).get("Item")
    if not registration or registration["family_id"] not in {f["family_id"] for f in families}:
        return None, common.json_response(404, {"error": "not found"})
    if registration["status"] not in ACTIVE_REGISTRATIONS:
        return None, common.json_response(400, {"error": "This registration was withdrawn or declined."})
    entries = common.query_all(db.ledger, site_id) if entries is None else entries
    if _registration_paid(entries, registration["registration_id"]):
        return None, common.json_response(400, {"error": "This registration is already paid. See Billing for your balance."})
    if common.billed_and_paid_into(entries, registration, common.club_today(site)):
        return None, common.json_response(400, {"error": "This registration's fee is on your statement, and payments have gone toward it. Pay the rest from Billing."})
    program = db.programs.get_item(Key={"site_id": site_id, "program_id": registration["program_id"]}).get("Item") or {}
    donation = 0
    if body.get("donation_cents"):
        asks = (site.get("info") or {}).get("nonprofit") == "on" and (program.get("donation") or {}).get("on")
        donation = common.cents(body.get("donation_cents"))
        if not asks:
            return None, common.json_response(400, {"error": "This program doesn't take donations."})
        if donation is None or donation < MIN_ONLINE_CENTS:
            return None, common.json_response(400, {"error": "A donation is $1.00 or more."})
    fee = int(registration.get("fee_cents") or 0)
    if fee + donation < MIN_ONLINE_CENTS:
        return None, common.json_response(400, {"error": "Nothing to pay for this registration."})
    name = common.full_name(registration)
    division = next((d.get("name") for d in program.get("divisions") or [] if d.get("division_id") == registration.get("division_id")), "")
    return {"family_id": registration["family_id"], "registration_id": registration["registration_id"],
            "fee_cents": fee, "donation_cents": donation, "amount_cents": fee + donation,
            # Payments voided before: this one needs entry ids of its own.
            "voided": sum(1 for e in entries if e.get("voided_at")
                          and str(e.get("entry_id")).startswith((f"regpay-{registration['registration_id']}", f"regdon-{registration['registration_id']}"))),
            "player_id": registration.get("roster_player_id") or registration.get("player_id", ""), "player_name": name,
            "label": f"{name}: {', '.join(filter(None, (program.get('name') or 'Program', division)))} registration",
            "description": f"{program.get('name') or 'Program'} registration"}, None


# A person's cart (Carts, one row per email): what they picked and haven't
# paid for, the same on every device they use. Their own: a family's other
# parent has another. `registrations` are ids, `items` store lines.
# `version` changes with every save, so a device with an older copy is told
# (409) and the app puts the two together.
def _read_cart(site_id, email):
    return db.carts.get_item(Key={"site_id": site_id, "email": email}, ConsistentRead=True).get("Item") or {}


def _cart_body(row):
    return {"registrations": row.get("registrations") or [], "items": row.get("items") or [], "version": row.get("version", "")}


def _put_cart(site_id, email, registrations, items, seen):
    """Saves over the version `seen` ("" = none yet): the row, or None if
    another device saved first."""
    row = {"site_id": site_id, "email": email, "registrations": registrations, "items": items,
           "version": uuid.uuid4().hex, "updated_at": common.now_ms()}
    condition = {"ConditionExpression": "version = :seen", "ExpressionAttributeValues": {":seen": seen}} if seen else {
        "ConditionExpression": "attribute_not_exists(email)"}
    try:
        db.carts.put_item(Item=row, **condition)
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return None
    return row


def _save_cart(site, email, body):
    ids = body.get("registrations")
    lines = body.get("items")
    if not isinstance(ids, list) or not isinstance(lines, list) or len(lines) > MAX_ORDER_LINES or len(ids) > MAX_CART_REGISTRATIONS:
        return common.json_response(400, {"error": f"A cart holds up to {MAX_CART_REGISTRATIONS} registrations and {MAX_ORDER_LINES} store items."})
    store = {i["item_id"]: i for i in (site.get("info") or {}).get("store") or []}
    items = []
    for line in lines:  # on sale or not: that's checked when it's shown and paid
        item = store.get(str(line.get("item_id") or "")) if isinstance(line, dict) else None
        quantity = line.get("quantity") if item else None
        if item and isinstance(quantity, int) and not isinstance(quantity, bool) and 1 <= quantity <= MAX_QUANTITY:
            items.append({"item_id": item["item_id"], "name": item["name"], "price_cents": int(item["price_cents"]),
                          "size": str(line.get("size") or "")[:30], "color": str(line.get("color") or "")[:30], "quantity": quantity})
    ids = list(dict.fromkeys(i for i in ids if isinstance(i, str) and 0 < len(i) <= 60))
    row = _put_cart(site["site_id"], email, ids, items, str(body.get("version") or ""))
    if row is None:
        return common.json_response(409, {"error": "Your cart was changed on another device.", "cart": _cart_body(_read_cart(site["site_id"], email))})
    return common.json_response(200, {"cart": _cart_body(row)})


def _empty_cart(site_id, payment):
    """Takes what was just paid out of the payer's cart; anything added
    since stays. Never fails the payment."""
    try:
        paid = {p["registration_id"] for p in payment.get("parts") or []}
        for _ in range(3):
            row = _read_cart(site_id, payment["donor_email"])
            if not row:
                return
            bought = {}
            for i in payment.get("items") or []:
                key = (i["item_id"], i.get("size") or "", i.get("color") or "")
                bought[key] = bought.get(key, 0) + int(i["quantity"])
            left = [{**i, "quantity": int(i["quantity"]) - bought.get((i["item_id"], i["size"], i["color"]), 0)} for i in row["items"]]
            if _put_cart(site_id, payment["donor_email"], [r for r in row["registrations"] if r not in paid],
                         [i for i in left if i["quantity"] > 0], row["version"]):
                return
    except Exception as e:  # noqa: BLE001 - paid either way; the app leaves paid registrations out
        print(json.dumps({"cart_not_emptied": repr(e)}))


def _carts_view(site, families, entries):
    """People's carts for staff, newest first: only what could be paid for
    now, at today's prices."""
    out = []
    for row in common.query_all(db.carts, site["site_id"]):
        email = row["email"]
        own = [f for f in families if email in common.family_sign_in_emails(f)]
        if not own or not (row.get("registrations") or row.get("items")):
            continue
        parts = [p for p, error in (_registration_checkout(site, own, {"registration_id": r}, entries) for r in row["registrations"]) if not error]
        items = [line for order, _error in (_priced_order(site, [i]) for i in row["items"]) for line in order or []]
        if parts or items:
            people = [p for f in own for p in [f.get("parent") or {}, *(f.get("contacts") or [])]]
            name = next((str(p["name"]).strip() for p in people if common.lower(p.get("email")) == email and str(p.get("name") or "").strip()), "")
            out.append({"email": email, "name": name or email, "family_ids": [f["family_id"] for f in own],
                        "lines": [line for p in parts for line in _part_lines(p)], "items": items,
                        "total_cents": sum(p["amount_cents"] for p in parts) + _order_cents(items),
                        "updated_at": row.get("updated_at", 0)})
    return sorted(out, key=lambda c: c["updated_at"], reverse=True)


def _cart_checkout(site, email, families, cart):
    """(fields, error) for a parent's cart: registrations (each with its
    donation, if any) and store items, in one payment. `parts` are the
    registrations, `items` the order; `family_id` says whose checkout it is."""
    if not isinstance(cart, dict):
        return None, common.json_response(400, {"error": "Your cart is empty."})
    asked = [r for r in cart.get("registrations") or [] if isinstance(r, dict)] if isinstance(cart.get("registrations"), list) else []
    ids = [str(r.get("registration_id") or "") for r in asked]
    if len(ids) > MAX_CART_REGISTRATIONS or len(set(ids)) != len(ids):
        return None, common.json_response(400, {"error": f"Pay for up to {MAX_CART_REGISTRATIONS} registrations at once."})
    entries = common.query_all(db.ledger, site["site_id"]) if asked else []
    parts, order = [], []
    for row in asked:
        part, error = _registration_checkout(site, families, row, entries)
        if error:
            return None, error
        parts.append(part)
    if cart.get("items"):
        order, error = _priced_order(site, cart["items"])
        if error:
            return None, common.json_response(400, {"error": error})
    if not parts and not order:
        return None, common.json_response(400, {"error": "Your cart is empty."})
    amount = sum(p["amount_cents"] for p in parts) + _order_cents(order)
    if amount > common.MAX_CENTS:
        return None, common.json_response(400, {"error": "That's more than one online payment can be."})
    family = next(f for f in families if f["family_id"] == (parts[0]["family_id"] if parts else families[0]["family_id"]))
    what = [p["label"] for p in parts] + [_order_line(i) for i in order]
    return {"cart": True, "family_id": family["family_id"], "parts": parts, "items": order, "amount_cents": amount,
            "fee_cents": sum(p["fee_cents"] for p in parts), "donation_cents": sum(p["donation_cents"] for p in parts),
            "description": "; ".join(what)[:500], "donor_email": email, "donor_name": common.family_name(family)[:100],
            "note": " ".join(str(cart.get("note") or "").split())[:300]}, None


def _checkout(site, email, families, body):
    prov = payment_provider()
    if prov is None:
        return common.json_response(400, {"error": "Online payments aren't turned on for this club."})
    if "cart" in body:
        fields, error = _cart_checkout(site, email, families, body["cart"])
        if error:
            return error
    elif body.get("registration_id"):
        fields, error = _registration_checkout(site, families, body)
        if error:
            return error
    else:
        family = next((f for f in families if f["family_id"] == str(body.get("family_id") or "")), None)
        if family is None:
            return common.json_response(404, {"error": "not found"})
        amount = common.cents(body.get("amount_cents"))
        balance = _balance(site, family["family_id"])
        if amount is None or amount < MIN_ONLINE_CENTS:
            return common.json_response(400, {"error": "Pay at least $1.00."})
        if amount > balance:
            return common.json_response(400, {"error": "That's more than your family owes."})
        fields = {"family_id": family["family_id"], "amount_cents": amount, "fee_cents": amount, "donation_cents": 0}
    now = common.now_ms()
    payment = {"site_id": site["site_id"], "payment_id": str(uuid.uuid4()), **fields,
               "status": "open", "provider": prov.name, "created_by": email,
               "created_at": now, "updated_at": now, "expires_at": now + common.CHECKOUT_MS, "attempts": 0}
    db.payments.put_item(Item=payment, ConditionExpression="attribute_not_exists(payment_id)")
    return common.json_response(201, {**_payment_view(site, payment, families),
                               "checkout_url": prov.checkout_url(site["site_id"], payment["payment_id"])})


def _close(payment, status, error=""):
    """Marks an open checkout expired or canceled (if still open)."""
    try:
        db.payments.update_item(
            Key={"site_id": payment["site_id"], "payment_id": payment["payment_id"]},
            UpdateExpression="SET #s = :s, #e = :e, updated_at = :now",
            ConditionExpression="#s = :open",
            ExpressionAttributeNames={"#s": "status", "#e": "error"},
            ExpressionAttributeValues={":s": status, ":e": error, ":now": common.now_ms(), ":open": "open"})
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    payment.update(status=status, error=error)


def _priced_order(site, lines):
    """What someone picked from the store, at the store's prices: (order, error)."""
    items = {i["item_id"]: i for i in common.store_for_sale(site, common.club_today(site))}
    if not isinstance(lines, list) or not 1 <= len(lines) <= MAX_ORDER_LINES:
        return None, "Choose something from the store."
    order = []
    for line in lines:
        item = items.get(str((line or {}).get("item_id") or "")) if isinstance(line, dict) else None
        try:
            quantity = int(line.get("quantity"))
        except (TypeError, ValueError, AttributeError):
            quantity = 0
        if not item:
            return None, "Something in your order isn't for sale any more. Reload the store."
        if not 1 <= quantity <= MAX_QUANTITY:
            return None, f"Order 1 to {MAX_QUANTITY} of each item."
        picked = {}
        for key, choices in (("size", item.get("sizes")), ("color", item.get("colors"))):
            if choices:
                picked[key] = str(line.get(key) or "")
                if picked[key] not in choices:
                    return None, f"{item['name']}: pick a {key}."
        order.append({"item_id": item["item_id"], "name": item["name"], "price_cents": int(item["price_cents"]),
                      "quantity": quantity, **picked})
    return order, None


def _order_cents(order):
    return sum(int(i["price_cents"]) * int(i["quantity"]) for i in order or [])


def _order_line(item):
    """"2 × Jersey (YM, Navy)"."""
    choice = ", ".join(filter(None, (item.get("size"), item.get("color"))))
    return f"{item['quantity']} × {item['name']}{f' ({choice})' if choice else ''}"


def _gift_entries(payment, shared):
    """The ledger entry for a public-site gift or store order."""
    base = {**shared, "entry_id": str(uuid.uuid4()), "amount_cents": int(payment["amount_cents"]),
            "donor_email": payment.get("donor_email", ""), "donor_name": payment.get("donor_name", "")}
    if payment["gift"] == "sponsor":
        return [{**base, "kind": "sale", "sponsor_id": payment["sponsor_id"], "level_id": payment["level_id"],
                 "description": f"Sponsorship: {payment['level_name']} ({payment['business']})"[:2000]}]
    if payment["gift"] == "store":
        lines = ", ".join(_order_line(i) for i in payment.get("items") or [])
        return [{**base, "kind": "sale", "items": payment.get("items") or [], "note": payment.get("note", ""),
                 "description": f"Store: {lines}"[:2000]}]
    return [{**base, "kind": "donation", "purpose": payment["gift"],
             "description": "Donation" if payment["gift"] == "donation" else "Support payment"}]


def _paid_entries(paid, shared):
    """The ledger entries for a paid balance, or a registration's fee and
    donation. A registration's have fixed ids, so two checkouts for the same
    one (two tabs, a double click) can't both record: the second
    transaction's conditional put fails."""
    rid = paid.get("registration_id")
    again = f"-{paid['voided']}" if paid.get("voided") else ""
    shared = {**shared, "family_id": paid["family_id"], **{k: paid[k] for k in ("registration_id", "player_id", "player_name") if paid.get(k)}}
    entries = []
    for kind, prefix, cents, description in (
            ("payment", "regpay", int(paid.get("fee_cents", paid.get("amount_cents")) or 0), paid.get("description") or "Online payment"),
            ("donation", "regdon", int(paid.get("donation_cents") or 0), "Donation")):
        if cents:
            entries.append({**shared, "entry_id": f"{prefix}-{rid}{again}" if rid else str(uuid.uuid4()), "kind": kind,
                            "amount_cents": cents, "description": description})
    return entries


def record_payment(site, payment, last4, actor):
    """A paid checkout -> one ledger payment. Safe to call twice (a retried
    webhook): only the call that moves the row from open writes the entry."""
    prov = payment_provider()
    now = common.now_ms()
    shared = {"site_id": site["site_id"], "family_id": payment["family_id"], "date": common.club_today(site), "method": "card",
              "reference": f"Online{f' ({prov.label})' if prov and prov.test_mode else ''} ···· {last4}",
              "payment_id": payment["payment_id"], "note": "", "created_at": now, "created_by": actor}
    fee = int(payment.get("fee_cents", payment["amount_cents"]) or 0)
    donation = int(payment.get("donation_cents") or 0)
    if payment.get("cart"):
        entries = [e for part in payment.get("parts") or [] for e in _paid_entries(part, shared)]
        if payment.get("items"):  # outside every balance, like the public store's orders
            entries += _gift_entries({**payment, "gift": "store", "amount_cents": _order_cents(payment["items"])}, {**shared, "family_id": ""})
    elif payment.get("gift"):
        entries = _gift_entries(payment, shared)
    else:
        entries = _paid_entries(payment, shared)
    extra = _sponsor_items(site, payment, last4, now) if payment.get("gift") == "sponsor" else []
    rid = payment.get("registration_id") or bool(payment.get("parts"))
    entry = entries[0]
    try:
        db.client.transact_write_items(TransactItems=[
            {"Update": {"TableName": db.payments.name,
                        "Key": {"site_id": site["site_id"], "payment_id": payment["payment_id"]},
                        "UpdateExpression": "SET #s = :paid, entry_id = :entry, last4 = :last4, paid_at = :now, updated_at = :now, #e = :none",
                        "ConditionExpression": "#s = :open",
                        "ExpressionAttributeNames": {"#s": "status", "#e": "error"},
                        "ExpressionAttributeValues": {":paid": "paid", ":entry": entry["entry_id"], ":last4": last4, ":now": now,
                                                      ":open": "open", ":none": ""}}},
            *({"Put": {"TableName": db.ledger.name, "Item": e, "ConditionExpression": "attribute_not_exists(entry_id)"}}
              for e in entries),
            *extra,
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] not in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            raise
        current = db.payments.get_item(Key={"site_id": site["site_id"], "payment_id": payment["payment_id"]})["Item"]
        if current.get("status") == "open" and rid:  # another checkout paid this registration first
            _close(current, "canceled", CART_PAID if payment.get("cart") else "This registration was already paid.")
            current = db.payments.get_item(Key={"site_id": site["site_id"], "payment_id": payment["payment_id"]})["Item"]
        return current
    payment.update(status="paid", entry_id=entry["entry_id"], last4=last4, paid_at=now, error="")
    if payment.get("cart"):
        _empty_cart(site["site_id"], payment)
        _cart_receipt(site, payment, shared["reference"])
    elif payment.get("gift"):
        _gift_receipt(site, payment, entry, shared["reference"])
    else:
        _receipt(site, payment, fee, donation, shared["reference"])
    return payment


def _sponsor_items(site, payment, last4, now):
    """A bought sponsorship (decided 2026-12-26): the buyer's Sponsors row,
    waiting for an admin (`approval` "pending": nothing shows before), and
    their Family index row (the Sponsor role on Home), written with the
    payment so a paid sponsorship always has both."""
    site_id, email = site["site_id"], payment["donor_email"]
    sponsor = {"site_id": site_id, "sponsor_id": payment["sponsor_id"], "name": payment["business"], "kind": "",
               "website": "", "logo": "", "message": "", "tier": payment["level_name"], "level_id": payment["level_id"],
               "order": now, "owner_email": email, "owner_name": payment.get("donor_name", ""), "approval": "pending",
               "listing_pending": {"name": payment["business"], "logo": "", "website": "", "at": now},
               "events": [], "paid": [{"payment_id": payment["payment_id"], "amount_cents": int(payment["amount_cents"]),
                                       "paid_at": now, "last4": last4}],
               "created_at": now, "created_by": email}
    link = {"email": email, "link": f"{site_id}#sponsor#{payment['sponsor_id']}", "site_id": site_id,
            "kind": "sponsor", "ref_id": payment["sponsor_id"]}
    return [{"Put": {"TableName": db.sponsors.name, "Item": sponsor, "ConditionExpression": "attribute_not_exists(sponsor_id)"}},
            {"Put": {"TableName": db.family.name, "Item": link}}]


def _cart_receipt(site, payment, reference):
    """One email for everything in the cart, to the family and whoever paid."""
    club = site.get("name") or "The club"
    total = _dollars(int(payment["amount_cents"]))
    lines = [f"{line['label']}: {_dollars(line['amount_cents'])}" for p in payment.get("parts") or [] for line in _part_lines(p)]
    lines += [f"{_order_line(i)}: {_dollars(int(i['price_cents']) * int(i['quantity']))}" for i in payment.get("items") or []]
    text = [f"Thank you! {club} received your payment of {total} ({reference}).", "\n".join(lines)]
    if payment.get("note"):
        text.append(f"Your note: {payment['note']}")
    if payment.get("parts"):
        site_id = site["site_id"]
        text.append(f"Your statement: {common.app_link(f'#/sites/{site_id}/parent/billing')}")
    emails = {payment["donor_email"]}
    for family_id in {p["family_id"] for p in payment.get("parts") or []}:
        family = db.families.get_item(Key={"site_id": site["site_id"], "family_id": family_id}).get("Item") or {}
        emails |= common.family_sign_in_emails(family)
    common.send_email(sorted(emails), f"{club}: payment received, {total}", "\n\n".join(text + [club]), site=site)


def _gift_receipt(site, payment, entry, reference):
    club = site.get("name") or "The club"
    info = site.get("info") or {}
    lines = [f"Thank you! {club} received {_dollars(entry['amount_cents'])} ({reference}).", entry["description"]]
    if payment.get("note"):
        lines.append(f"Your note: {payment['note']}")
    if payment["gift"] == "sponsor":
        site_id = site["site_id"]
        lines.append("Next: add your logo, website link and message. They show on the club's website once the club "
                     f"approves them: {common.app_link(f'#/sites/{site_id}/sponsor/sponsorship')}")
    if payment["gift"] == "donation" and info.get("nonprofit") == "on":
        ein = f" (EIN {info['ein']})" if info.get("ein") else ""
        lines.append(f"{club} is a non-profit organization{ein}. No goods or services were provided in exchange for this gift. "
                     "Keep this email for your records.")
    common.send_email([payment["donor_email"]], f"{club}: thank you, {_dollars(entry['amount_cents'])}", "\n\n".join(lines + [club]), site=site)


CART_PAID = "One of these registrations was already paid. Nothing was charged: open your cart again."
ALREADY_PAID = "Already paid, so it wasn't charged again."


def _give_info(site):
    """What the Give screen needs: giving choices, the store, the provider."""
    info = site.get("info") or {}
    return common.json_response(200, {
        "club": site.get("name", ""), "online": _online(), "cart": True, "nonprofit": info.get("nonprofit") == "on", "ein": info.get("ein", ""),
        "gifts": [g for g in GIFTS if g != "donation" or info.get("nonprofit") == "on"],
        "store": [{k: i.get(k, "") for k in ("item_id", "name", "price_cents", "description", "image")}
                  | {k: i.get(k) or [] for k in ("sizes", "colors")}
                  for i in common.store_for_sale(site, common.club_today(site))],
        # Sponsorships anyone signed in can buy (a price, not ended).
        "sponsorships": [{k: lv.get(k) for k in ("level_id", "name", "period", "price_cents", "description", "benefits",
                                                  "start_date", "end_date")}
                         for lv in common.buyable_levels(site, common.club_today(site))],
    })


def _give_checkout(site, email, body):
    prov = payment_provider()
    if prov is None:
        return common.json_response(400, {"error": "Online payments aren't turned on for this club."})
    info = site.get("info") or {}
    gift = body.get("gift")
    donor = " ".join(str(body.get("name") or "").split())[:100]
    if not donor:  # a parent ordering inside the club: we know who they are
        donor = next((common.family_name(f) for f in common.caller_families(site, email)), "")[:100]
    note = " ".join(str(body.get("note") or "").split())[:300]
    if gift == "store":
        order, error = _priced_order(site, body.get("items"))
        if error:
            return common.json_response(400, {"error": error})
        amount = _order_cents(order)
        fields = {"gift": "store", "items": order, "description": "Store order"}
    elif gift == "sponsor":
        level = next((lv for lv in common.buyable_levels(site, common.club_today(site)) if lv["level_id"] == str(body.get("level_id") or "")), None)
        if not level:
            return common.json_response(400, {"error": "That sponsorship isn't for sale. Pick another."})
        business = " ".join(str(body.get("business") or "").split())[:100]
        if not business:
            return common.json_response(400, {"error": "Give the name of the business or family sponsoring."})
        amount = int(level["price_cents"])
        fields = {"gift": "sponsor", "level_id": level["level_id"], "level_name": level["name"], "business": business,
                  "sponsor_id": str(uuid.uuid4()), "description": f"Sponsorship: {level['name']}"}
    elif gift in GIFTS:
        if gift == "donation" and info.get("nonprofit") != "on":
            return common.json_response(400, {"error": "This club takes support payments, not donations."})
        amount = common.cents(body.get("amount_cents"))
        if amount is None or amount < MIN_ONLINE_CENTS:
            return common.json_response(400, {"error": "Give $1.00 or more (up to $100,000)."})
        fields = {"gift": gift, "description": "Donation" if gift == "donation" else "Support payment"}
    else:
        return common.json_response(400, {"error": "Choose a donation, a support payment, a sponsorship, or store items."})
    if amount > common.MAX_CENTS:
        return common.json_response(400, {"error": "That's more than one online payment can be."})
    now = common.now_ms()
    payment = {"site_id": site["site_id"], "payment_id": str(uuid.uuid4()), "family_id": "", **fields,
               "amount_cents": amount, "fee_cents": 0, "donation_cents": 0, "donor_email": email, "donor_name": donor,
               "note": note, "status": "open", "provider": prov.name, "created_by": email, "created_at": now,
               "updated_at": now, "expires_at": now + common.CHECKOUT_MS, "attempts": 0}
    db.payments.put_item(Item=payment, ConditionExpression="attribute_not_exists(payment_id)")
    return common.json_response(201, {**_payment_view(site, payment, []),
                               "checkout_url": prov.checkout_url(site["site_id"], payment["payment_id"], give=True)})


def _receipt(site, payment, fee, donation, reference):
    """Emails the family a receipt (common.send_email: test mode)."""
    family = db.families.get_item(Key={"site_id": site["site_id"], "family_id": payment["family_id"]}).get("Item") or {}
    club = site.get("name") or "The club"
    lines = [f"Thank you! {club} received your payment of {_dollars(fee + donation)} ({reference})."]
    if fee:
        lines.append(f"{payment.get('description') or 'Payment'}: {_dollars(fee)}")
    if donation:
        lines.append(f"Donation: {_dollars(donation)}")
    site_id = site["site_id"]
    lines.append(f"Your statement: {common.app_link(f'#/sites/{site_id}/parent/billing')}")
    common.send_email(common.family_sign_in_emails(family), f"{club}: payment received, {_dollars(fee + donation)}", "\n\n".join(lines + [club]), site=site)


def _dollars(cents):
    return f"${cents / 100:,.2f}".replace(".00", "")


# Failed tries kept per checkout: enough for anyone's mistakes.
MAX_TRIES = 50


def _failed_tries(site):
    """Payments that didn't happen, for staff, as rows beside the ledger's
    (`kind` failed). They are no part of any balance or total."""
    try:
        payments = common.query_all(db.payments, site["site_id"])
    except ClientError as exc:  # Billing still opens without them
        print(json.dumps({"failed_payments_not_read": repr(exc)}))
        return []
    zone = ZoneInfo(common.club_timezone(site))
    return [{
        "entry_id": f"{p['payment_id']}-try-{n}", "kind": "failed", "outcome": t.get("outcome"), "reason": t.get("reason", ""),
        "last4": t.get("last4", ""), "amount_cents": p.get("amount_cents", 0), "created_at": t.get("at", 0),
        "date": datetime.fromtimestamp(int(t.get("at") or 0) / 1000, zone).date().isoformat(),
        **{k: p.get(k, "") for k in ("family_id", "description", "player_name", "donor_name", "donor_email")},
    } for p in payments for n, t in enumerate(p.get("tries") or [])]


def _not_paid(response, payment, outcome, reason, last4=""):
    """The response, with a line for the club's Activity log: a payment that
    didn't happen (`declined` by the card, or `stopped` here because it was
    already paid). Kept on the checkout too (`tries`), for Billing. Never a
    card number, only its last 4."""
    if len(payment.get("tries") or []) < MAX_TRIES:
        try:
            db.payments.update_item(
                Key={"site_id": payment["site_id"], "payment_id": payment["payment_id"]},
                UpdateExpression="SET tries = list_append(if_not_exists(tries, :none), :try)",
                ExpressionAttributeValues={":none": [], ":try": [{"outcome": outcome, "reason": reason, "last4": last4, "at": common.now_ms()}]})
        except ClientError as exc:  # the answer to the payer matters more
            print(json.dumps({"try_not_recorded": repr(exc)}))
    return {**response, "audit": {"outcome": outcome, "reason": reason, "amount_cents": int(payment.get("amount_cents") or 0),
                                  "about": payment.get("description") or "Online payment", "last4": last4}}


def _mock_pay(site, email, families, payment, body):
    """The mock provider's checkout: a test card succeeds or is declined,
    as Stripe's hosted page would, then record_payment as its webhook would."""
    prov = payment_provider()
    if not prov or prov.name != "mock" or payment.get("provider") != "mock":
        return common.json_response(404, {"error": "not found"})
    if payment["status"] == "paid":
        return _not_paid(common.json_response(200, _payment_view(site, payment, families)), payment, "stopped", ALREADY_PAID)
    if payment["status"] != "open":
        return common.json_response(400, {"error": "This checkout is closed. Start again from Billing."})
    if common.now_ms() > int(payment.get("expires_at") or 0):
        _close(payment, "expired")
        return common.json_response(400, {"error": "This checkout expired. Start again from Billing."})
    if not payment.get("registration_id") and not payment.get("gift") and not payment.get("cart") and int(payment["amount_cents"]) > _balance(site, payment["family_id"]):
        _close(payment, "canceled", "The balance changed before payment.")
        return _not_paid(common.json_response(400, {"error": "Your balance changed since you started. Start again from Billing."}),
                         payment, "stopped", "The family owed less than this by then, so it wasn't charged.")
    ids = [payment["registration_id"]] if payment.get("registration_id") else [p["registration_id"] for p in payment.get("parts") or []]
    entries = common.query_all(db.ledger, site["site_id"]) if ids else []
    if any(_registration_paid(entries, rid) for rid in ids):
        cart = payment.get("cart")
        _close(payment, "canceled", CART_PAID if cart else "This registration was already paid.")
        return _not_paid(common.json_response(400, {"error": CART_PAID if cart else "This registration is already paid. See Billing for your balance."}),
                         payment, "stopped", "This registration was already paid, so it wasn't charged again.")
    ok, error, last4 = prov.charge(body.get("card_number"))
    if not last4:  # not a test card: refused, nothing recorded
        return common.json_response(400, {"error": error})
    if not ok:
        db.payments.update_item(
            Key={"site_id": site["site_id"], "payment_id": payment["payment_id"]},
            UpdateExpression="SET #e = :e, attempts = :n, updated_at = :now",
            ExpressionAttributeNames={"#e": "error"},
            ExpressionAttributeValues={":e": error, ":n": int(payment.get("attempts") or 0) + 1, ":now": common.now_ms()})
        payment.update(error=error)
        return _not_paid(common.json_response(402, {"error": error, "payment": _payment_view(site, payment, families)}),
                         payment, "declined", error, last4)
    recorded = record_payment(site, payment, last4, email)
    response = common.json_response(200, _payment_view(site, recorded, families))
    # Another tab or a double click got there first (record_payment).
    return response if recorded is payment else _not_paid(response, payment, "stopped", ALREADY_PAID, last4)


# --- the club's side: Admins read Billing; changing it is Accounting's
# (decided 2026-12-26). An Admin who handles the money gives themselves
# Accounting too.

READERS = common.staff(*MANAGERS, error="Only Admins and Accounting can manage billing.")


def _accounting(req):
    site = READERS(req)
    if "accounting" not in req.roles:
        raise common.Forbidden("Billing changes are Accounting's. Add the Accounting role (Edit Access) to make them.")
    return site


@api.route("GET /sites/{site_id}/billing", who=READERS)
def ledger(req):
    return _manager_view(req.site)


@api.route("POST /sites/{site_id}/billing", who=_accounting)
def add_entry(req):
    return _create(req.site, req.email, req.body)


@api.route("PUT /sites/{site_id}/billing/{entry_id}", who=_accounting)
def update_entry(req):
    return _update(req.site, req.email, req.params["entry_id"], req.body)


@api.route("PUT /sites/{site_id}/billing/settings", who=_accounting)
def save_settings(req):
    return _save_settings(req.site, req.email, req.body)


@api.route("POST /sites/{site_id}/billing/schedules", who=_accounting)
def add_schedule(req):
    return _save_schedule(req.site, req.email, None, req.body)


@api.route("PUT /sites/{site_id}/billing/schedules/{schedule_id}", who=_accounting)
def update_schedule(req):
    return _save_schedule(req.site, req.email, req.params["schedule_id"], req.body)


@api.route("DELETE /sites/{site_id}/billing/schedules/{schedule_id}", who=_accounting)
def delete_schedule(req):
    db.bill_schedules.delete_item(Key={"site_id": req.site_id, "schedule_id": req.params["schedule_id"]})  # posted charges stay
    return 204, {}


# --- a family's side ---


def _payer(req):
    """`who`: a parent who sees their family's statement (`req.families`).
    Families waiting for approval can pay for their registrations (and see
    what they owe), the only other thing they can do. Alternate contacts see
    the statement only as a Spouse, Mother or Father."""
    site = common.club_exists(req)
    req.families = [f for f in common.caller_families(site, req.email, pending=True) if common.sees_statement(f, req.email)]
    if not req.families:
        raise common.NotFound()
    return site


def _giver(req):
    """`who`: anyone signed in whose access the club hasn't disabled."""
    site = common.club_exists(req)
    if common.access_blocked(req.site_id, req.email):
        raise common.NotFound()
    return site


def _payment(req):
    payment = db.payments.get_item(Key={"site_id": req.site_id, "payment_id": req.params.get("payment_id") or ""}).get("Item")
    if not payment:
        raise common.NotFound()
    return payment


def _family_payment(req):
    payment = _payment(req)
    if payment["family_id"] not in {f["family_id"] for f in req.families}:
        raise common.NotFound()
    return payment


def _gift_payment(req):
    payment = _payment(req)
    if not payment.get("gift") or payment.get("donor_email") != req.email:
        raise common.NotFound()
    return payment


def _show_payment(site, payment, families):
    if payment["status"] == "open" and common.now_ms() > int(payment.get("expires_at") or 0):
        _close(payment, "expired")
    return 200, _payment_view(site, payment, families)


@api.route("GET /sites/{site_id}/family/billing", who=_payer)
def statement(req):
    return _parent_view(req.site, req.families)


@api.route("POST /sites/{site_id}/family/billing/code", who=_payer)
def use_code(req):
    return _bill_code(req.site, req.email, req.families, req.body)


@api.route("GET /sites/{site_id}/family/billing/cart", who=_payer)
def cart(req):
    return 200, {"cart": _cart_body(_read_cart(req.site_id, req.email))}


@api.route("PUT /sites/{site_id}/family/billing/cart", who=_payer)
def save_cart(req):
    return _save_cart(req.site, req.email, req.body)


@api.route("POST /sites/{site_id}/family/billing/checkout", who=_payer)
def checkout(req):
    return _checkout(req.site, req.email, req.families, req.body)


@api.route("GET /sites/{site_id}/family/billing/checkout/{payment_id}", who=_payer)
def read_checkout(req):
    return _show_payment(req.site, _family_payment(req), req.families)


@api.route("POST /sites/{site_id}/family/billing/checkout/{payment_id}/pay", who=_payer)
def pay_checkout(req):
    return _mock_pay(req.site, req.email, req.families, _family_payment(req), req.body)


# --- gifts ---


@api.route("GET /sites/{site_id}/give", who=_giver)
def give_info(req):
    return _give_info(req.site)


@api.route("POST /sites/{site_id}/give/checkout", who=_giver)
def give_checkout(req):
    return _give_checkout(req.site, req.email, req.body)


@api.route("GET /sites/{site_id}/give/checkout/{payment_id}", who=_giver)
def read_gift(req):
    return _show_payment(req.site, _gift_payment(req), [])


@api.route("POST /sites/{site_id}/give/checkout/{payment_id}/pay", who=_giver)
def pay_gift(req):
    return _mock_pay(req.site, req.email, [], _gift_payment(req), req.body)


handler = api
