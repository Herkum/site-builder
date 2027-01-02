import json
import os
import uuid
from datetime import date, timedelta

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import addons
import codes
import common
import domain_buy
import entities
import plans
import prices
from common import db
from payments import StripeError
from payments import raw_body as payments_raw_body
from payments import club_provider as provider

# Clubs paying Team Manager: buying a club, and each club's yearly
# subscription (docs/architecture.md, "Buying a club"). On while a plan is on
# sale (Platform › Bundles, plans.py) and there's a payment provider: a mock
# until Stripe, so no money moves. Not the clubs' own money (the billing Lambda).
#
# A purchase: open -> paid, then `done` once the club has what was
# bought: a new club, or another year. On a plan that needs approval it starts
# `pending` (a new club's address held), and a Platform Admin approves it
# (open: the buyer pays by card, for APPROVED_DAYS), declines it, or marks it
# paid by check or cash; the club is made only once it's paid. Each step can be run again, so one that
# stopped halfway after the card was charged is finished on the next read.


STUCK_MS = 60 * 1000  # a payment that never came back can be tried again
RENEW_DAYS = 60  # a year can be paid this long before the last one ends
DUE_DAYS = 30
APPROVED_MS = plans.APPROVED_MS
OFFLINE_METHODS = {"check": "Check", "cash": "Cash"}
VIEW = ("purchase_id", "kind", "club", "slug", "site_id", "amount_cents", "status", "created_at", "paid_at", "last4", "starts", "through",
        "refund", "plan", "needs_approval", "approved_at", "decline", "method", "reference", "discount", "bundle_site_ids", "entity",
        "clubs", "add_clubs", "email", "from_plan", "provider", "addon", "quantity", "addons", "domain_name", "domain_error", "code_on")


def on_sale():
    """The plans a buyer can pick now. None (or no payment provider): clubs
    aren't sold, and are free to create."""
    return plans.offered() if provider() else []


def custom_offer(offered=()):
    """Always include Pick and choose when selling clubs. An empty catalog stays free."""
    if not provider():
        return None
    p = prices.load()
    return {"approval": True, "prices": p} if offered or prices.has_prices(p) else None


def selling():
    return bool(on_sale()) or bool(custom_offer())


def cheapest(offered, custom=None):
    """The least a club can be bought for (a range of clubs: its fewest):
    a preset bundle not sold out, else pick and choose, else a sold-out
    one's price (0 would say clubs are free). 0: nothing is sold."""
    def least(found):
        return min((plans.price_for(p, plans.clubs_range(p)[0]) for p in found), default=0)
    custom_price = prices.lowest(custom["prices"]) if custom and prices.has_prices(custom["prices"]) else 0
    return least([p for p in offered if not plans.sold_out(p)]) or custom_price or least(offered)


def public_offer():
    """GET /plans (no sign-in): what the sign-in page and My Clubs offer."""
    offered = on_sale()
    custom = custom_offer(offered)
    if custom:  # who set the prices, and when, isn't the buyer's
        custom = {**custom, "prices": {k: v for k, v in custom["prices"].items() if k not in ("updated_at", "updated_by", "custom")}}
    return {"plans": [_public_plan(p) for p in offered], "custom": custom, "from_cents": cheapest(offered, custom), "entity_kinds": common.ENTITY_KINDS}


def _plan_for(body, offered, site=None):
    """The plan a purchase is for: (plan, None), or (None, error)."""
    # Renewing: the club's own plan unless another is picked (at today's price).
    current = (site or {}).get("plan") or {}
    wanted = str(body.get("plan_id") or "") or str(current.get("plan_id") or "")
    if wanted == plans.CUSTOM:  # pick and choose: the options sent, or the club's own again
        sent = body.get("custom") or (current.get("limits") if current.get("plan_id") == plans.CUSTOM else None)
        return plans.custom_plan(sent), None  # or raises Bad
    plan = next((p for p in offered if p["plan_id"] == wanted), None)
    if not plan and not wanted and len(offered) == 1 and not custom_offer():
        plan = offered[0]
    if plan and plans.sold_out(plan) and current.get("plan_id") != plan["plan_id"]:
        return None, common.json_response(409, {"error": f"{plan['name']} is sold out. Pick another."})
    if plan:
        return plan, None
    return None, common.json_response(400, {"error": "That plan isn't sold any more. Pick another." if wanted else "Pick a plan."})


def _public_plan(plan):
    return {k: plan[k] for k in ("plan_id", "name", "description", "price_cents", "limits", "approval", "left") if k in plan}


def real_money():
    return selling() and not provider().test_mode


def _year_after(day):
    d = date.fromisoformat(day)
    try:
        return d.replace(year=d.year + 1).isoformat()
    except ValueError:  # February 29
        return d.replace(year=d.year + 1, day=28).isoformat()


def _days_left(site):
    """Days until the club's paid year ends (negative: ended), or None: never
    paid for."""
    through = site.get("paid_through")
    return (date.fromisoformat(through) - date.fromisoformat(common.club_today(site))).days if through else None


def _status(site):
    """unpaid (no plan, never bought), no_year (a plan, never paid for),
    paid, due (renew soon), grace (ended, still works), stopped."""
    state, days = common.subscription_state(site)
    if state is None:
        return "no_year" if site.get("plan") else "unpaid"
    if state == "paid":
        return "due" if -days <= DUE_DAYS else "paid"
    return "grace" if state == "grace" else "stopped"


def _payable(site):
    """Renewable now: from RENEW_DAYS before the year ends, and not canceled
    by Team Manager (Platform › Management)."""
    left = _days_left(site)
    return not site.get("subscription_canceled") and (left is None or left <= RENEW_DAYS)


def _manages(email, site):
    """Club Manager of this club (not disabled)."""
    member = db.staff.get_item(Key={"site_id": site["site_id"], "email": email}).get("Item") if site else None
    return bool(member) and member.get("disabled") is not True and "club_manager" in common.staff_roles(member)


def _for_club(site_id):
    """Every purchase of one club (the by_site index): its new club, years,
    more clubs, whoever bought them."""
    return db.club_purchases.query(IndexName="by_site", KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])


def _managed(email):
    """The clubs this person is Club Manager of."""
    rows = db.staff.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    sites = [db.sites.get_item(Key={"site_id": m["site_id"]}).get("Item") for m in rows
             if "club_manager" in common.staff_roles(m) and m.get("disabled") is not True]
    return sorted((s for s in sites if s), key=lambda s: str(s.get("name")).lower())


def _expires(row):
    return int(row["approved_at"]) + APPROVED_MS if row.get("approved_at") else int(row["created_at"]) + common.CHECKOUT_MS


def _view(row):
    out = {k: row[k] for k in VIEW if k in row}
    if out["status"] == "open" and _expires(row) < common.now_ms():
        out["status"] = "expired"
    return {**out, "online": provider().public() if provider() else None}


def _get(email, purchase_id):
    return db.club_purchases.get_item(Key={"email": email, "purchase_id": purchase_id}).get("Item")


def _set(row, **fields):
    row.update(fields)
    names = {f"#{k}": k for k in fields}
    db.club_purchases.update_item(
        Key={"email": row["email"], "purchase_id": row["purchase_id"]},
        UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in fields),
        ExpressionAttributeNames=names, ExpressionAttributeValues={f":{k}": v for k, v in fields.items()})


def _conflict(e):
    return e.response["Error"]["Code"] == "ConditionalCheckFailedException"


def _lock(row):
    """Takes the purchase for paying, so two clicks can't charge twice."""
    now = common.now_ms()
    try:
        db.club_purchases.update_item(
            Key={"email": row["email"], "purchase_id": row["purchase_id"]},
            UpdateExpression="SET tried_at = :now",
            ConditionExpression="#s = :open AND (attribute_not_exists(tried_at) OR tried_at < :stuck)",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":open": "open", ":now": now, ":stuck": now - STUCK_MS})
    except ClientError as e:
        if _conflict(e):
            return False
        raise
    return True


def _take_address(row):
    """Holds a new club's address before its buyer is charged."""
    try:
        db.slugs.put_item(Item={"slug": row["slug"], "site_id": row["site_id"]},
                             ConditionExpression="attribute_not_exists(slug) OR site_id = :mine",
                             ExpressionAttributeValues={":mine": row["site_id"]})
    except ClientError as e:
        if _conflict(e):
            return False
        raise
    return True


def _free_address(row):
    if row["kind"] == "club":
        try:
            db.slugs.delete_item(Key={"slug": row["slug"]}, ConditionExpression="site_id = :mine",
                                    ExpressionAttributeValues={":mine": row["site_id"]})
        except ClientError as e:
            if not _conflict(e):
                raise


def _unlock(row):
    """Not paid: it can be tried again, and a new club's address is free
    (kept for an approved purchase, until it's paid or declined)."""
    if not row.get("approved_at"):
        _free_address(row)
    _set(row, tried_at=0)


# Bundles: a plan whose `clubs` limit is over 1 covers that many clubs with
# one purchase a year. The purchase that started it (the bundle row: its
# buyer's) keeps `bundle_sites` (clubs set up from it), `bundle_clubs` (how
# many it covers now) and `bundle_rev`; each of its clubs has `bundle`
# {email, purchase_id} pointing there. The buyer sets up the rest from My
# Clubs (add_club); all of them share the paid year, renewed together by
# any of their Club Managers at the plan's price.
#
# A plan with a range of clubs (clubs_min to clubs; plans.per_club) is priced
# per club: the buyer picks how many (`clubs` on the purchase) and pays that
# many, at checkout and again at every renewal (never fewer than are set
# up). Its bundle can grow during the year (`add_clubs`, kind "more": the
# buyer pays for the rest of the year, `_start_more`), up to the plan's most.

def _plan_clubs(plan):
    return int(((plan or {}).get("limits") or {}).get("clubs") or 1)


def _bundle_of(site):
    ref = (site or {}).get("bundle")
    return _get(ref["email"], ref["purchase_id"]) if isinstance(ref, dict) and ref.get("purchase_id") else None


def _bundle_clubs(bundle):
    """The bundle's clubs that still exist (a deleted one frees its place)."""
    found = (db.sites.get_item(Key={"site_id": sid}).get("Item") for sid in bundle.get("bundle_sites") or [])
    return [s for s in found if s]


def _sold_out_since(row):
    """Why a new sale of a limited plan can't be paid for now, else "": the
    last one went to someone else. Clubs already on it renew."""
    if row["kind"] not in ("club", "year", "change"):
        return ""
    plan_id = (row.get("plan") or {}).get("plan_id")
    if row["kind"] == "year":
        site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item") or {}
        if (site.get("plan") or {}).get("plan_id") == plan_id:
            return ""
    return f"{row['plan']['name']} just sold out." if plans.left(plan_id, skip=row["purchase_id"]) == 0 else ""


def _bought_clubs(row):
    """How many clubs a purchase is for: picked (a range), else the plan's."""
    return int(row.get("clubs") or _plan_clubs(row.get("plan")))


def _bundle_after(row, site):
    """After paying: a bundle plan makes the club a bundle's (this purchase
    starts it), and a bundle renewed takes the size it was renewed for."""
    clubs, bundle = _bought_clubs(row), _bundle_of(site)
    if bundle:
        if int(bundle.get("bundle_clubs") or 1) != clubs:
            _set(bundle, bundle_clubs=clubs)
    elif clubs > 1 or plans.per_club(row.get("plan")):  # a range can grow later
        _set(row, bundle_sites=[site["site_id"]], bundle_clubs=clubs, bundle_rev=0)
        db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET bundle = :b",
                             ExpressionAttributeValues={":b": {"email": row["email"], "purchase_id": row["purchase_id"]}})


def _extend(site_id, row, site):
    """Puts this purchase's year on one club, once. (starts, through)."""
    plan = {":plan": row["plan"]} if row.get("plan") else {}
    while site and site.get("paid_purchase") != row["purchase_id"]:
        today, last = common.club_today(site), site.get("paid_through") or ""
        starts = max(today, last)
        try:
            db.sites.update_item(
                Key={"site_id": site_id},
                UpdateExpression="SET paid_through = :t, paid_purchase = :p" + (", #plan = :plan" if plan else "") + " REMOVE stopped_at, notices, plan_cleanup",
                ConditionExpression="paid_through = :last" if last else "attribute_not_exists(paid_through)",
                **({"ExpressionAttributeNames": {"#plan": "plan"}} if plan else {}),
                ExpressionAttributeValues={":t": _year_after(starts), ":p": row["purchase_id"], **plan, **({":last": last} if last else {})})
            return starts, _year_after(starts)
        except ClientError as e:  # someone else's payment landed first: this year goes after it
            if not _conflict(e):
                raise
            site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    return None


def _approved(row):
    """The purchase id when a Platform Admin approved it (or marked it paid by
    check or cash): its club needs no approval of its own. A card payment
    nobody looked at still waits (decided 2026-12-29: a test card costs
    nothing)."""
    return row["purchase_id"] if row.get("approved_at") or row.get("paid_by") else None


def _claim_finish(row):
    """Only one caller finishes a paid purchase at a time (Stripe's webhook and
    the buyer's return land together). A claim that never finished (a crash)
    can be taken again after STUCK_MS, as _finish_stuck does."""
    now = common.now_ms()
    try:
        db.club_purchases.update_item(
            Key={"email": row["email"], "purchase_id": row["purchase_id"]},
            UpdateExpression="SET finishing_at = :now",
            ConditionExpression="#s = :paid AND attribute_not_exists(#d) AND (attribute_not_exists(finishing_at) OR finishing_at < :stuck)",
            ExpressionAttributeNames={"#s": "status", "#d": "done"},
            ExpressionAttributeValues={":paid": "paid", ":now": now, ":stuck": now - STUCK_MS})
    except ClientError as e:
        if _conflict(e):
            return False
        raise
    row["finishing_at"] = now
    return True


def _finish(row, new_club):
    """Gives the club (every club of a bundle) what was paid for, once."""
    if row["status"] != "paid" or row.get("done") or not _claim_finish(row):
        return
    during_year = {"more": _finish_more, "change": _finish_change, "addon": _finish_addon}.get(row["kind"])
    if during_year:
        during_year(row)
        return
    site_id, bought = row["site_id"], row["kind"] == "club"
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    if bought and not site:
        site = new_club(site_id, row["email"], row["club"], row["slug"], row["timezone"], roles=["admin", "club_manager"],
                        paid=_approved(row))["site"]
    # `paid_purchase`: this purchase's year is already on the club. The plan
    # bought goes on the club with the year (its limits from then on).
    year = _extend(site_id, row, site)
    if year:
        _set(row, starts=year[0], through=year[1])
    if row.get("addons") and row.get("through"):  # add-ons renewed with the year
        addons.renew(row, row["through"])
    for other in row.get("bundle_site_ids") or []:  # the bundle's other clubs, renewed with it
        if other != site_id:
            _extend(other, row, db.sites.get_item(Key={"site_id": other}).get("Item"))
    if site and bought and row.get("entity") and not site.get("entity_id"):
        # The buyer's entity (picked or named), the buyer its Club Manager;
        # its other Club Managers get the club too.
        entities.place(site, entities.resolve(row["email"], row["entity"]), row["email"])
    if site:
        _bundle_after(row, site)
    _count_code(row)
    _set(row, done=True)
    if site and site.get("stopped_at"):  # renewed after it stopped: on again, but the website needs a Publish
        domain_buy.set_renewing(site, True)  # its registered domains renew again
        common.send_email(common.club_staff_emails(site_id, {"admin"}), f"{row['club']} is back on",
                   f"{row['club']} was renewed: everyone can sign in again. Publish the website from the Web Builder to put it back online.\n\n"
                   f"{common.app_link('#/')}", site=site)
    paid = f"${int(row['amount_cents']) / 100:,.2f}"
    test = "\n\nTest mode: no money moved." if provider() and provider().test_mode else ""
    paid += _code_text(row)
    how = _how(row)
    if row.get("last4"):
        how += test
    bundle = f" (a bundle of up to {_bought_clubs(row)} clubs: set up the others in My Clubs)" if _bought_clubs(row) > 1 else ""
    common.send_email([row["email"]], f"Receipt: {row['club']}",
               f"{paid} for a year of {row['club']}{' on the ' + row['plan']['name'] + ' plan' if row.get('plan') else ''}{bundle}"
               f"{', through ' + row['through'] if row.get('through') else ''} "
               f"({how}).\n\nYour clubs and payments: {common.app_link('#/manager')}", about=_about(row))


def _how(row):
    """How it was paid, for a receipt."""
    if not int(row["amount_cents"]):
        return "nothing to pay"
    return f"card ending {row['last4']}" if row.get("last4") else f"paid by {OFFLINE_METHODS.get(row.get('method'), 'check').lower()}"


def _count_code(row):
    """A paid purchase's code counts a use, unless it did before paying (a
    free one: _pay)."""
    if row.get("discount") and not row.get("code_counted"):
        codes.used(row["discount"]["code"])


def _code_text(row):
    off = row.get("discount")
    return f" (code {off['code']}: ${int(off['cents']) / 100:,.2f} off)" if off else ""


def club_history(site, scan):
    """Platform › Management, one club: every purchase that paid for it (a
    bundle's included) or is waiting, its free set-up, the codes used on
    them, and its bundle."""
    sid = site["site_id"]

    def mine(r):
        if r.get("kind") == "grant":
            return r.get("used_site_id") == sid
        named = r.get("site_id") == sid or sid in (r.get("bundle_site_ids") or []) or sid in (r.get("bundle_sites") or [])
        return named and (r.get("status") in ("paid", "pending", "declined") or (r.get("status") == "open" and r.get("approved_at")))

    rows = sorted((r for r in scan(db.club_purchases) if mine(r)), key=lambda r: -(r.get("paid_at") or r.get("created_at") or 0))
    used = {}
    for r in rows:
        if r.get("discount") and r["discount"]["code"] not in used:
            used[r["discount"]["code"]] = {**codes.state(r["discount"]["code"]), "cents": int(r["discount"]["cents"]),
                                           "purchase_id": r["purchase_id"], "at": r.get("paid_at") or r.get("created_at")}
    bundle = _bundle_of(site)
    return {"purchases": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows], "codes": list(used.values()),
            "bundle": _bundle_view(bundle) if bundle else None}


def _bundle_view(row, offered=None, clubs=None):
    clubs = _bundle_clubs(row) if clubs is None else clubs
    view = {"purchase_id": row["purchase_id"], "plan": (row.get("plan") or {}).get("name", ""), "clubs": int(row["bundle_clubs"]),
            "used": [{"site_id": c["site_id"], "name": c["name"]} for c in clubs],
            "paid_through": clubs[0].get("paid_through", "") if clubs else ""}
    quote = _add_quote(clubs[0], row, _bundle_plan(row, offered)) if clubs and offered is not None else None
    if quote:  # more clubs this year: how many, at what each (My Clubs)
        view.update(room=quote[0], add_each_cents=quote[1], site_id=clubs[0]["site_id"])
    return view


def _bundle_for(email, purchase_id):
    """A bundle the person bought, or one whose clubs they're Club Manager of."""
    row = _get(email, purchase_id)
    if not row:
        row = next((b for b in (_bundle_of(s) for s in _managed(email)
                                if (s.get("bundle") or {}).get("purchase_id") == purchase_id) if b), None)
    if not row or row.get("status") != "paid" or not row.get("bundle_clubs"):
        return None, []
    clubs = _bundle_clubs(row)
    if row["email"] != email and not (clubs and _manages(email, clubs[0])):
        return None, []
    return row, clubs


def add_club(email, purchase_id, body, check_new, new_club):
    """Sets up another club of a bundle: by its buyer or any of its Club
    Managers. Its own address, the bundle's plan and paid year; the
    entity's Club Managers are its Club Managers and Admins."""
    row, clubs = _bundle_for(email, str(purchase_id or ""))
    if not row:
        return common.json_response(404, {"error": "not found"})
    first = clubs[0] if clubs else None
    if not first or common.subscription_state(first)[0] != "paid":
        return common.json_response(409, {"error": "Renew the bundle first."})
    if len(clubs) >= int(row["bundle_clubs"]):
        return common.json_response(409, {"error": f"All {int(row['bundle_clubs'])} clubs of this bundle are set up."})
    new, error = check_new(email, body, limit=False)  # paid for: not the free clubs' per-account limit
    if error:
        return error
    site_id = str(uuid.uuid4())
    if not _take_address({"slug": new["slug"], "site_id": site_id}):
        return common.json_response(409, {"error": f"The address '{new['slug']}' is already taken."})
    try:  # its place in the bundle, unless someone took the last one meanwhile
        db.club_purchases.update_item(
            Key={"email": row["email"], "purchase_id": row["purchase_id"]},
            UpdateExpression="SET bundle_sites = :s, bundle_rev = :next", ConditionExpression="bundle_rev = :rev",
            ExpressionAttributeValues={":s": [c["site_id"] for c in clubs] + [site_id], ":rev": row.get("bundle_rev", 0),
                                       ":next": int(row.get("bundle_rev", 0)) + 1})
    except ClientError as e:
        _free_address({"kind": "club", "slug": new["slug"], "site_id": site_id})
        if _conflict(e):
            return common.json_response(409, {"error": "The bundle just changed. Reload the page and try again."})
        raise
    made = new_club(site_id, email, new["name"], new["slug"], new["timezone"], roles=["admin", "club_manager"], paid=_approved(row))
    fields = {"paid_through": first["paid_through"], "bundle": {"email": row["email"], "purchase_id": row["purchase_id"]},
              **{k: first[k] for k in ("plan", "paid_purchase", "entity_id") if k in first}}
    db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in fields),
                         ExpressionAttributeNames={f"#{k}": k for k in fields}, ExpressionAttributeValues={f":{k}": v for k, v in fields.items()})
    made["site"].update(fields)
    entity = entities.ensure(entities.get(first.get("entity_id")))
    if entity:  # the entity's Club Managers, not just the buyer
        entities.sync_club(site_id, entity, email)
    return common.json_response(201, made)


def _finish_stuck(row, new_club):
    """On reads: only one that stopped halfway, not one being paid now."""
    if row["status"] == "paid" and row["paid_at"] < common.now_ms() - STUCK_MS:
        _finish(row, new_club)


def overview(email, new_club):
    rows = db.club_purchases.query(KeyConditionExpression=Key("email").eq(email), ConsistentRead=True).get("Items", [])
    paid, offered = [r for r in rows if r["status"] == "paid"], on_sale()
    for row in paid:
        _finish_stuck(row, new_club)
    managed = _managed(email)
    found = {}  # each bundle and its clubs read once, however many clubs share it

    def bundle_of(site):
        ref = (site.get("bundle") or {}).get("purchase_id")
        if ref and ref not in found:
            row = _bundle_of(site)
            found[ref] = (row, _bundle_clubs(row) if row else [])
        return found.get(ref, (None, []))

    read = {}  # each plan's price today, read once
    sold = addons.offered()
    clubs = [{**{k: s.get(k) for k in ("site_id", "name", "slug", "paid_through", "plan", "entity_id", "published_at") if k in s},
              # The address visitors use (its own domain once live), and whether it's sent elsewhere.
              "url": common.site_url(s["slug"], common.live_domain(s)), "offline": (s.get("offline") or {}).get("mode", ""),
              "status": _status(s), "payable": _payable(s),
              # What it may have now: the plan's limits with its live add-ons
              # (`plan` stays the plan as bought, for renewing).
              **({"limits": common.plan_limits(s)} if s.get("plan") else {}),
              # What renewing adds for the clubs' add-ons (a bundle: all its clubs').
              **_addon_renewal(addons.renewal_lines(bundle_of(s)[1] or [s], sold)),
              **_bundle_size(*bundle_of(s)), "changes": _change_options(s, *bundle_of(s), offered, read)} for s in managed]
    # Their own purchases, and every one of the clubs they manage (another
    # Club Manager's of the same entity too).
    seen = {r["purchase_id"] for r in rows}
    for s in managed:
        for r in _for_club(s["site_id"]):
            if r["purchase_id"] not in seen and r.get("kind") != "grant":
                seen.add(r["purchase_id"])
                rows.append(r)
    paid = [r for r in rows if r["status"] == "paid"]
    # Bundles: theirs, and those of the clubs they manage.
    bundles = {r["purchase_id"]: r for r in paid if r.get("bundle_clubs")}
    for s in managed:
        b = bundle_of(s)[0]
        if b and b.get("status") == "paid":
            bundles.setdefault(b["purchase_id"], b)
    return common.json_response(200, {
        "online": provider().public() if provider() else None, "clubs": clubs, **public_offer(),
        "purchases": sorted((_view(r) for r in paid), key=lambda r: -r["paid_at"]),
        # Bundles: clubs set up and still to set up.
        "bundles": [_bundle_view(r, offered, found.get(r["purchase_id"], (None, None))[1]) for r in bundles.values()],
        # Entities they're Club Manager of: their clubs and Club Managers.
        "entities": entities.mine(email, managed),
        # Waiting for Team Manager, or approved and not paid yet.
        "waiting": sorted((v for v in (_view(r) for r in rows if r["status"] in ("pending", "open") and (r["status"] == "pending" or r.get("approved_at")))
                           if v["status"] != "expired"), key=lambda r: -r["created_at"]),
    })


def _addon_renewal(lines):
    """`addon_lines`: so Renew can leave out what the plan picked already covers."""
    return {"addons_cents": sum(line["cents"] for line in lines), "addon_lines": [{k: line[k] for k in ("name", "adds", "cents")} for line in lines]}


def _bundle_size(bundle, clubs):
    """A bundle's club, for Renew: clubs set up and paid for, and which bundle."""
    return {"set_up": len(clubs), "bundle_clubs": int(bundle.get("bundle_clubs") or 1),
            "bundle_id": bundle["purchase_id"]} if bundle else {}


def _renewal_checks(site, plan, what, email):
    """Another year of a club: a bundle renews together, on a plan covering
    all its clubs, and a club too big for the plan waits for a clean-up.
    The error, else None (`what` gets the bundle's clubs)."""
    # A bundle renews together, and the plan must cover all its clubs.
    bundle = _bundle_of(site)
    clubs = _bundle_clubs(bundle) if bundle else [site]
    if len(clubs) > what["clubs"]:
        if plans.per_club(plan):
            return common.json_response(409, {"error": f"{len(clubs)} clubs are set up in this bundle: renew for at least {len(clubs)}."})
        return common.json_response(409, {"error": f"{len(clubs)} clubs share this bundle, and the {plan['name']} plan covers "
                                                   f"{_plan_clubs(plan)}. Pick a plan for at least {len(clubs)} clubs."})
    if bundle:
        what["bundle_site_ids"] = [c["site_id"] for c in clubs]
    # Moving to a plan a club is too big for waits for a clean-up.
    for club in clubs:
        too_big = _too_big(club, plans.snapshot(plan))
        if too_big:
            _wants_smaller(club, plans.snapshot(plan), email)
            which = f" ({club['name']})" if bundle else ""
            return common.json_response(409, {"error": common.over_text(plan["name"], too_big)[:-1] + which + ". Its Admins see what to clean up "
                                                       "on Home; renew on that plan once they have, or keep the current one.", "over": too_big})
    for club in clubs:
        if club.get("plan_cleanup"):
            _drop_cleanup(club["site_id"])  # a plan that fits: no clean-up waiting
    return None


def start(email, body, check_new):
    """Opens a checkout for a new club, or another year of one they manage."""
    if body.get("addon_id"):  # also for a club whose plan isn't sold any more
        return _start_addon(email, body)
    offered = on_sale()
    if not offered and not custom_offer():
        return common.json_response(400, {"error": "Buying a club isn't turned on."})
    if body.get("add_clubs") is not None or body.get("change_plan"):
        return (_start_more if body.get("add_clubs") is not None else _start_change)(email, body, offered)
    site, what, error = _another_year(email, str(body["site_id"])) if body.get("site_id") else _new_club_what(email, body, check_new)
    if error:
        return error
    plan, error = _plan_for(body, offered, site)
    if error:
        return error
    what["clubs"], error = _clubs_wanted(body, plan)
    if error:
        return error
    error = _renewal_checks(site, plan, what, email) if site else None
    if error:
        return error
    # A discount code (Platform › Discount codes), typed at checkout: off the whole.
    price = plans.price_for(plan, what["clubs"])
    off, why = codes.discount(body.get("code"), email, plan, what["kind"], price)
    if why:
        return common.json_response(400, {"error": why})
    # Another year takes the clubs' add-ons along, at today's prices (no code on them).
    lines = []
    if site:
        site_ids = what.get("bundle_site_ids") or [site["site_id"]]
        renewing = [db.sites.get_item(Key={"site_id": i}).get("Item") or {} for i in site_ids]
        lines = addons.renewal_lines(renewing, limits=plan["limits"])
    row = {"email": email, "purchase_id": str(uuid.uuid4()), "status": "open", "created_at": common.now_ms(),
           "amount_cents": price - (off["cents"] if off else 0) + sum(line["cents"] for line in lines), "provider": provider().name, **what,
           "plan": plans.snapshot(plan), **({"discount": off} if off else {}), **({"addons": lines} if lines else {}),
           # What a code at checkout comes off (apply_code): the plan's price, never the add-ons taken along.
           "code_on": {"kind": what["kind"], "cents": price}}
    if plan.get("approval"):
        return _ask_approval(row)
    db.club_purchases.put_item(Item=row)
    return common.json_response(201, {"purchase_id": row["purchase_id"], "url": provider().club_checkout_url(row["purchase_id"])})


def _another_year(email, site_id):
    """Another year of a club they're Club Manager of: (site, what, None), or
    (None, None, error)."""
    # The Staff row itself, not staff_member(): a stopped club lets no one
    # in, but its Club Managers still renew it.
    member = db.staff.get_item(Key={"site_id": site_id, "email": email}).get("Item")
    ok = member and member.get("disabled") is not True and "club_manager" in common.staff_roles(member)
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if ok else None
    if not site:
        return None, None, common.json_response(404, {"error": "not found"})
    if site.get("subscription_canceled"):
        return None, None, common.json_response(409, {"error": f"Team Manager canceled {site['name']}'s subscription. Reply to its email to ask about it."})
    if not _payable(site):
        return None, None, common.json_response(409, {"error": f"{site['name']} is already paid through {site['paid_through']}."})
    return site, {"kind": "year", "club": site["name"], "slug": site["slug"], "site_id": site_id}, None


def _new_club_what(email, body, check_new):
    """A new club: (None, what, None), or (None, None, error)."""
    new, error = check_new(email, body)
    if error:
        return None, None, error
    if db.slugs.get_item(Key={"slug": new["slug"]}).get("Item"):
        return None, None, common.json_response(409, {"error": f"The address '{new['slug']}' is already taken."})
    return None, {"kind": "club", "club": new["name"], "slug": new["slug"], "timezone": new["timezone"], "site_id": str(uuid.uuid4()),
                  # Who it belongs to (an entity, made or found when it's paid).
                  "entity": entities.clean_named(body, email)}, None


def _clubs_wanted(body, plan):
    """How many clubs a purchase is for: the buyer's pick within a range,
    else the plan's number. (clubs, None) or (None, error)."""
    fewest, most = plans.clubs_range(plan)
    if fewest == most:
        return most, None
    sent = str(body.get("clubs") if body.get("clubs") is not None else "").strip()
    if not sent.isdigit() or not fewest <= int(sent) <= most:
        return None, common.json_response(400, {"error": f"The {plan['name']} plan is for {fewest} to {most} clubs: pick how many."})
    return int(sent), None


def _add_quote(site, bundle, plan):
    """Adding clubs to a bundle during its year: (room, cents for each), or
    None when it can't grow (not a range, its plan off sale, not paid now)."""
    if not plan or not plans.per_club(plan) or common.subscription_state(site)[0] != "paid":
        return None
    left = _days_left(site) or 0
    room = plans.clubs_range(plan)[1] - int(bundle.get("bundle_clubs") or 1)
    if room < 1 or left < 1:
        return None
    return room, max(codes.MIN_CENTS, round(int(plan["price_cents"]) * left / 365))


def _bundle_plan(bundle, offered=None):
    """The bundle's plan as sold today (its price), or None."""
    plan_id = (bundle.get("plan") or {}).get("plan_id")
    return next((p for p in (on_sale() if offered is None else offered) if p["plan_id"] == plan_id), None)


def _start_more(email, body, offered):
    """More clubs for a bundle on a range plan, during its year: any of its
    Club Managers pays for the rest of the year, at today's price per club.
    Its clubs renew together, as before."""
    site = db.sites.get_item(Key={"site_id": str(body.get("site_id") or "")}).get("Item")
    bundle = _bundle_of(site)
    if not bundle or not _manages(email, site):
        return common.json_response(404, {"error": "not found"})
    plan = _bundle_plan(bundle, offered)
    if not plan and plans.per_club(bundle.get("plan")):
        return common.json_response(409, {"error": f"The {bundle['plan']['name']} plan isn't sold any more: add clubs when you renew."})
    quote = _add_quote(site, bundle, plan)
    if not quote:
        return common.json_response(409, {"error": "This bundle can't take more clubs now." if plan and plans.per_club(plan)
                                          else "Only plans with a range of clubs take more during the year."})
    room, each = quote
    sent = str(body.get("add_clubs")).strip()
    if not sent.isdigit() or not 1 <= int(sent) <= room:
        return common.json_response(400, {"error": f"Add 1 to {room} clubs."})
    more = int(sent)
    row = {"email": email, "purchase_id": str(uuid.uuid4()), "status": "open", "created_at": common.now_ms(), "kind": "more",
           "club": site["name"], "slug": site["slug"], "site_id": site["site_id"], "add_clubs": more, "through": site["paid_through"],
           "bundle_of": {"email": bundle["email"], "purchase_id": bundle["purchase_id"]},
           "amount_cents": each * more, "provider": provider().name, "plan": plans.snapshot(plan)}
    if plan.get("approval"):
        return _ask_approval(row)
    db.club_purchases.put_item(Item=row)
    return common.json_response(201, {"purchase_id": row["purchase_id"], "url": provider().club_checkout_url(row["purchase_id"])})


def _more_room(row):
    """Why more clubs can't be paid for now, else ""."""
    bundle = _get(row["bundle_of"]["email"], row["bundle_of"]["purchase_id"])
    most = plans.clubs_range(row["plan"])[1]
    if not bundle:
        return "This bundle is gone."
    if int(bundle.get("bundle_clubs") or 1) + int(row["add_clubs"]) > most:
        return f"The {row['plan']['name']} plan covers up to {most} clubs."
    return ""


def _finish_more(row):
    """The bundle takes the clubs paid for, once (`more_paid` on it)."""
    bundle = _get(row["bundle_of"]["email"], row["bundle_of"]["purchase_id"])
    if bundle and row["purchase_id"] not in (bundle.get("more_paid") or []):
        _set(bundle, bundle_clubs=int(bundle.get("bundle_clubs") or 1) + int(row["add_clubs"]),
             more_paid=[*(bundle.get("more_paid") or []), row["purchase_id"]])
    _set(row, done=True)
    how = _how(row)
    test = "\n\nTest mode: no money moved." if row.get("last4") and provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Receipt: {row['add_clubs']} more clubs for {row['club']}'s bundle",
                      f"${int(row['amount_cents']) / 100:,.2f} for {row['add_clubs']} more clubs through {row['through']} ({how}). "
                      f"Set them up in My Clubs:\n{common.app_link('#/manager')}{test}", about=_about(row))


# --- Changing plan during the year (decided 2026-12-29) ---
# A paid club (a bundle: all its clubs) moves to a plan that costs more, for
# the rest of its paid year: the difference between the two plans at today's
# prices x the days left / 365 (at least $1; no codes). The year doesn't
# move. A plan that costs the same or less waits for the renewal.

def _change_counts(new, set_up, count):
    """How many clubs the new plan is for: its own number, or the bundle's
    within its range. None when it can't hold the clubs set up."""
    fewest, most = plans.clubs_range(new)
    clubs = most if fewest == most else min(most, max(fewest, count))
    return clubs if clubs >= set_up else None


def _change_quote(site, bundle, clubs, new, read):
    """(cents, clubs) to move to `new` now, or None (not pricier, can't hold
    the clubs, not paid now)."""
    current = (site.get("plan") or {}).get("plan_id")
    left = _days_left(site) or 0
    if not current or current == new["plan_id"] or plans.sold_out(new) or common.subscription_state(site)[0] != "paid" or left < 1:
        return None
    if current == plans.CUSTOM:  # each club's own options, at today's prices
        old = plans.custom_now(site["plan"].get("limits") or {})
    else:
        if current not in read:
            read[current] = plans.get(current)
        old = read[current]
    if not old:
        return None
    count = int(bundle.get("bundle_clubs") or 1) if bundle else 1
    wanted = _change_counts(new, len(clubs) if bundle else 1, count)
    if wanted is None:
        return None
    diff = plans.price_for(new, wanted) - plans.price_for(old, count)
    return (max(codes.MIN_CENTS, round(diff * left / 365)), wanted) if diff > 0 else None


def _change_options(site, bundle, clubs, offered, read):
    """My Clubs: the plans on sale this club could move to now, at what."""
    if site.get("subscription_canceled"):
        return []
    out = []
    for plan in offered:
        quote = _change_quote(site, bundle, clubs, plan, read)
        if quote:
            out.append({"plan_id": plan["plan_id"], "cents": quote[0], "clubs": quote[1]})
    return out


def _start_change(email, body, offered):
    """Another plan for the rest of the paid year: the club's Club Managers."""
    site = db.sites.get_item(Key={"site_id": str(body.get("site_id") or "")}).get("Item")
    if not site or not _manages(email, site):
        return common.json_response(404, {"error": "not found"})
    if site.get("subscription_canceled"):
        return common.json_response(409, {"error": f"Team Manager canceled {site['name']}'s subscription. Reply to its email to ask about it."})
    new = next((p for p in offered if p["plan_id"] == str(body["change_plan"])), None)
    if not new:
        return common.json_response(400, {"error": "That plan isn't sold any more. Pick another."})
    if common.subscription_state(site)[0] != "paid":
        return common.json_response(409, {"error": f"{site['name']}'s year has ended: renew it on the plan you want."})
    if new["plan_id"] == (site.get("plan") or {}).get("plan_id"):
        return common.json_response(400, {"error": f"{site['name']} is already on the {new['name']} plan."})
    if plans.sold_out(new):
        return common.json_response(409, {"error": f"{new['name']} is sold out. Pick another."})
    bundle = _bundle_of(site)
    clubs = _bundle_clubs(bundle) if bundle else [site]
    quote = _change_quote(site, bundle, clubs, new, {})
    if not quote:
        if bundle and _change_counts(new, len(clubs), int(bundle.get("bundle_clubs") or 1)) is None:
            return common.json_response(409, {"error": f"{len(clubs)} clubs are set up in this bundle, more than the {new['name']} plan covers."})
        return common.json_response(409, {"error": f"The {new['name']} plan doesn't cost more than {site['name']}'s: move to it when you renew."})
    for club in clubs:  # a plan the club is too big for waits for a clean-up
        too_big = _too_big(club, plans.snapshot(new))
        if too_big:
            _wants_smaller(club, plans.snapshot(new), email)
            return common.json_response(409, {"error": common.over_text(new["name"], too_big)[:-1] + ". Its Admins see what to clean up on Home.",
                                              "over": too_big})
    cents, wanted = quote
    row = {"email": email, "purchase_id": str(uuid.uuid4()), "status": "open", "created_at": common.now_ms(), "kind": "change",
           "club": site["name"], "slug": site["slug"], "site_id": site["site_id"], "through": site["paid_through"], "clubs": wanted,
           "from_plan": site["plan"], "plan": plans.snapshot(new), "amount_cents": cents, "provider": provider().name,
           **({"bundle_site_ids": [c["site_id"] for c in clubs], "from_clubs": int(bundle.get("bundle_clubs") or 1)} if bundle else {})}
    if new.get("approval"):
        return _ask_approval(row)
    db.club_purchases.put_item(Item=row)
    return common.json_response(201, {"purchase_id": row["purchase_id"], "url": provider().club_checkout_url(row["purchase_id"])})


def _change_still_ok(row):
    """Why a plan change can't be paid for now, else "": the club's year or
    plan moved since it was opened, or it's too big for the new plan now."""
    site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
    if not site:
        return "This club was deleted."
    if site.get("paid_through") != row["through"] or (site.get("plan") or {}).get("plan_id") != row["from_plan"]["plan_id"]:
        return f"{row['club']}'s plan or year changed since this was started. Start again."
    too_big = _over_any(row)
    return common.over_text(row["plan"]["name"], too_big) if too_big else ""


def _finish_change(row):
    """Every club of it takes the new plan, once (only while still on the
    old one); a bundle takes the new plan's number of clubs."""
    for site_id in row.get("bundle_site_ids") or [row["site_id"]]:
        try:
            db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET #p = :new REMOVE plan_cleanup",
                                 ConditionExpression="#p.plan_id = :old", ExpressionAttributeNames={"#p": "plan"},
                                 ExpressionAttributeValues={":new": row["plan"], ":old": row["from_plan"]["plan_id"]})
        except ClientError as e:
            if not _conflict(e):
                raise
    site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
    if site:
        _bundle_after(row, site)
        bundle = _bundle_of(site)
        if bundle and bundle["purchase_id"] != row["purchase_id"]:
            _set(bundle, plan=row["plan"])  # what adding clubs prices from
    _set(row, done=True)
    how = _how(row)
    test = "\n\nTest mode: no money moved." if row.get("last4") and provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Receipt: {row['club']} is on the {row['plan']['name']} plan",
                      f"${int(row['amount_cents']) / 100:,.2f} to move {row['club']} from the {row['from_plan']['name']} plan to the "
                      f"{row['plan']['name']} plan through {row['through']} ({how}). It renews on the {row['plan']['name']} plan."
                      f"\n\nYour clubs: {common.app_link('#/manager')}{test}", about=_about(row))


def _undo_change(row):
    """A refunded plan change: its clubs go back to the plan they left (those
    still on the new one), and a bundle to its number of clubs (never fewer
    than are set up)."""
    for site_id in row.get("bundle_site_ids") or [row["site_id"]]:
        try:
            db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET #p = :old", ConditionExpression="#p.plan_id = :new",
                                 ExpressionAttributeNames={"#p": "plan"},
                                 ExpressionAttributeValues={":old": row["from_plan"], ":new": row["plan"]["plan_id"]})
        except ClientError as e:
            if not _conflict(e):
                raise
    bundle = _bundle_of(db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item"))
    if bundle:
        back = max(len(_bundle_clubs(bundle)), int(row.get("from_clubs") or bundle.get("bundle_clubs") or 1))
        _set(bundle, bundle_clubs=back, **({"plan": row["from_plan"]} if bundle["purchase_id"] != row["purchase_id"] else {}))


def _refund_took(row):
    """What a refund took back, for its email."""
    if row["kind"] == "change":
        return f"{row['club']} is back on the {row['from_plan']['name']} plan; its paid year stays."
    if row["kind"] == "more":
        return "The clubs it added were taken back (not those set up)."
    if row["kind"] == "addon":
        return f"{row['addon']['name']} was taken off {row['club']}."
    return "The year it paid for was taken back."


# --- Add-ons (addons.py): bought for one club, for the rest of its year ---

def _start_addon(email, body):
    """An add-on for a paid club: its Club Managers, at its yearly price x
    the days left / 365 (at least $1), less a discount code that works on add-ons."""
    if not provider():
        return common.json_response(400, {"error": "Buying isn't turned on."})
    site = db.sites.get_item(Key={"site_id": str(body.get("site_id") or "")}).get("Item")
    if not site or not _manages(email, site):
        return common.json_response(404, {"error": "not found"})
    addon = addons.get(body.get("addon_id"))
    if not addon or not addon.get("active"):
        return common.json_response(400, {"error": "That add-on isn't sold any more."})
    if site.get("subscription_canceled"):
        return common.json_response(409, {"error": f"Team Manager canceled {site['name']}'s subscription. Reply to its email to ask about it."})
    if not site.get("plan") or common.subscription_state(site)[0] != "paid" or (_days_left(site) or 0) < 1:
        return common.json_response(409, {"error": f"Add-ons go on a paid year: renew {site['name']} first."})
    if not addons.useful(addon, site):
        return common.json_response(409, {"error": f"{site['name']}'s plan already covers what {addon['name']} adds."})
    sent = str(body.get("quantity") if body.get("quantity") is not None else "1").strip()
    if not sent.isdigit() or not 1 <= int(sent) <= addons.MAX_QUANTITY:
        return common.json_response(400, {"error": f"Buy 1 to {addons.MAX_QUANTITY}."})
    quantity = int(sent)
    if quantity > 1 and addons.one_is_enough(addon):
        return common.json_response(400, {"error": f"One {addon['name']} is enough."})
    domain = _domain_for(site, body, email) if addon.get("domain") else None
    price = addons.rest_of_year(addon, quantity, _days_left(site))
    # A code works on the item's own price, never on a name's fee (Route 53's).
    off, why = codes.discount(body.get("code"), email, addon, "addon", price) if price or not str(body.get("code") or "").strip() else (
        None, "Codes don't work on a domain name's fee.")
    if why:
        return common.json_response(400, {"error": why})
    price += domain["cents"] if domain else 0
    row = {"email": email, "purchase_id": str(uuid.uuid4()), "status": "open", "created_at": common.now_ms(), "kind": "addon",
           "club": site["name"], "slug": site["slug"], "site_id": site["site_id"], "through": site["paid_through"],
           "addon": addons.snapshot(addon), "quantity": quantity, "plan": site["plan"],
           "amount_cents": price - (off["cents"] if off else 0), "provider": provider().name, **({"discount": off} if off else {}),
           **({"domain": domain, "domain_name": domain["name"]} if domain else {}),
           **({"code_on": {"kind": "addon", "cents": price - (domain["cents"] if domain else 0)}} if price - (domain["cents"] if domain else 0) else {})}
    if addon.get("approval"):
        return _ask_approval(row)
    db.club_purchases.put_item(Item=row)
    return common.json_response(201, {"purchase_id": row["purchase_id"], "url": provider().club_checkout_url(row["purchase_id"])})


def _domain_for(site, body, email):
    """Purchase domain name: the name picked (free, within the price cap),
    owned by the club's organization (decided 2026-12-30): its name and type,
    Club Info's email (the registrar's confirmation goes there) and phone, the
    address the buyer sent (Club Info's, in parts), and the buyer as contact
    person. Checked before the card is charged. Its fee is the name's yearly
    price at Route 53."""
    if isinstance(site.get("domain"), dict) and site["domain"].get("name"):
        raise common.Conflict(f"{site['name']} already has {site['domain']['name']}. Remove it in Club Info › Web address first.")
    if body.get("agree") is not True:
        raise common.Bad("Tick that the club agrees to the registration terms.")
    contact = domain_buy.owner(site, email, body.get("contact"))
    name, cents = domain_buy.for_sale(body.get("domain"))
    return {"name": name, "cents": cents, "contact": contact}


def _register_bought(row):
    """Paid: register the name for the club, the club as registrant. If that
    fails (taken meanwhile), the purchase says why and Platform Admins are
    emailed, to refund it or register another."""
    site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item") or {}
    try:
        domain_buy.register(site, {"domain": row["domain"]["name"], "contact": row["domain"]["contact"], "agree": True}, row["email"])
    except (common.HttpError, ClientError) as error:
        _set(row, domain_error=str(error))
        common.send_email(sorted(common.platform_admins()), f"Couldn't register {row['domain']['name']} for {row['club']}",
                          f"{row['email']} paid for it (purchase {row['purchase_id']}), but registering failed: {error}. "
                          f"Refund it in Platform › Management (the club's Purchases), or register another name for the club.", about=_about(row))


def _domain_warning(site):
    """A stopped club's email: its registered domains no longer renew."""
    names = domain_buy.registered_names(site)
    return (f"{', '.join(names)} will not renew at Route 53 while the club is stopped; renewing the club turns that back on "
            f"(a domain that expires meanwhile may be lost).\n\n") if names else ""


def _domain_text(row):
    """A receipt's words for a registered name."""
    if not row.get("domain_name"):
        return ""
    return (f": {row['domain_name']}, registered for the club (it owns it). Its owner email gets the registrar's message to confirm "
            f"within 15 days")


def _addon_still_ok(row):
    """Reject checkouts for retired benefits or a previous paid year."""
    if not addons.benefits(row["addon"]):
        return "This add-on is no longer available."
    site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
    if not site:
        return "This club was deleted."
    if site.get("paid_through") != row["through"]:
        return f"{row['club']}'s paid year changed since this was started. Start again."
    return ""


def _finish_addon(row):
    addons.add_to_club(row)
    _count_code(row)
    _set(row, done=True)
    if row.get("domain"):
        _register_bought(row)
    how = _how(row)
    test = "\n\nTest mode: no money moved." if row.get("last4") and provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Receipt: {row['addon']['name']} for {row['club']}",
                      f"${int(row['amount_cents']) / 100:,.2f}{_code_text(row)} for {addons.what_text(row)}{_domain_text(row)}"
                      f" through {row['through']} ({how}). It renews with the club's year.\n\nYour clubs: {common.app_link('#/manager')}{test}", about=_about(row))


def _custom_purchase(row):
    return row["kind"] in ("club", "year", "change") and (row.get("plan") or {}).get("plan_id") == plans.CUSTOM


def _ask_approval(row):
    """A plan that needs approval: nothing is charged until a Platform Admin
    says yes. A new club's address is held meanwhile."""
    row.update(status="pending", needs_approval=True)
    if row["kind"] == "club" and not _take_address(row):
        return common.json_response(409, {"error": f"The address '{row['slug']}' is already taken."})
    db.club_purchases.put_item(Item=row)
    what = {"club": f"a new club, {row['club']} (/{row['slug']}/)", "more": f"{row.get('add_clubs')} more clubs for {row['club']}'s bundle",
            "change": f"to move {row['club']} from the {(row.get('from_plan') or {}).get('name', 'its')} plan for the rest of its year",
            "addon": f"{addons.what_text(row) if row.get('addon') else 'an add-on'} for {row['club']} for the rest of its year"
            }.get(row["kind"], f"another year of {row['club']}")
    instructions = ("Approve it before taking payment, or decline it" if _custom_purchase(row)
                    else "Approve it, mark it paid by check or cash, or decline it")
    common.send_email(sorted(common.platform_admins()), f"Club purchase to approve: {row['club']}",
               f"{row['email']} wants {what} on the {row['plan']['name']} plan, ${int(row['amount_cents']) / 100:,.2f}.\n\n"
               f"{instructions}:\n{common.app_link('#/platform')}", about=_about(row))
    common.send_email([row["email"]], f"Waiting for approval: {row['club']}",
               f"Team Manager reviews {row['plan']['name']} plan purchases before anything is charged. We'll email you when it's approved, "
               f"or ask you to pay by check or cash.\n\nYour clubs: {common.app_link('#/manager')}", about=_about(row))
    return common.json_response(201, {"purchase_id": row["purchase_id"], "pending": True})


def _why_not(row, spent=False):
    """Why this purchase can't be paid for now, else "": checked before a card
    is charged, and again when Stripe says it was (`spent`: the money is
    already taken, so it goes back). Holds a new club's address."""
    end = " Your card payment is being refunded." if spent else " You weren't charged."
    why = ""
    if row["kind"] == "year":
        site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
        why = "" if site and _payable(site) else f"{row['club']} is already paid for." if site else "This club was deleted."
        if not why and addons.obsolete_renewal(row):
            why = "An add-on is no longer available. Start the renewal again."
        too_big = _over_any(row) if not why else []
        if too_big:  # grew since the checkout opened
            why = common.over_text(row["plan"]["name"], too_big) + end
        elif why and spent:
            why += end
    elif row["kind"] in ("more", "change", "addon"):
        why = {"more": _more_room, "change": _change_still_ok, "addon": _addon_still_ok}[row["kind"]](row)
        why = why and why + end
    elif not _take_address(row):
        why = (f"Someone just took the address '{row['slug']}'.{end} Start again with another one." if spent
               else f"Someone just took the address '{row['slug']}'. You weren't charged: start again with another one.")
    if not why:
        why = _sold_out_since(row)
        why = why and why + (end + " Pick another bundle." if spent else " You weren't charged: pick another bundle.")
    if not why and row.get("discount") and codes.used_up(row["discount"]["code"]):
        why = f"The code {row['discount']['code']} was used up on another purchase." + (end + " Start again." if spent else " You weren't charged: start again.")
    return why


def _pay(row, card, new_club):
    hosted = getattr(provider(), "hosted", False)
    if hosted and row["status"] == "open" and row.get("stripe_session"):
        reused = _stripe_reuse(row, new_club)
        if reused:
            return reused
    if row["status"] in ("pending", "declined"):
        return common.json_response(409, {"error": "Team Manager hasn't approved this yet." if row["status"] == "pending" else "Team Manager declined this purchase."})
    if row["status"] != "paid":
        # Older custom checkouts could open without review.
        if _custom_purchase(row) and not row.get("approved_at"):
            return common.json_response(409, {"error": "Start a new Pick and choose request for approval before paying."})
        status = _view(row)["status"]
        if status == "expired" or not provider():
            return common.json_response(409, {"error": "This checkout expired. Start again."})
        if not _lock(row):
            return common.json_response(409, {"error": "This is already being paid. Wait a minute, then reload the page."})
        why, ok, free, held = "", False, not int(row["amount_cents"]), False
        try:
            why = _why_not(row)
            if not why and free:  # 100% off: no card, but its use is taken now
                ok, last4 = codes.used(row["discount"]["code"], only_if_left=True), ""
                why = "" if ok else f"The code {row['discount']['code']} was used up on another purchase. Start again."
            elif not why and hosted:  # Stripe's page takes the card; the webhook says it's paid
                held = True
                return _stripe_checkout(row)
            elif not why:
                ok, why, last4 = provider().charge(card)
        finally:
            if not ok and not held:
                _unlock(row)
        if not ok:
            return common.json_response(400, {"error": why})
        _set(row, status="paid", paid_at=common.now_ms(), last4=last4, **({"code_counted": True} if free else {}))
        print(json.dumps({"club_purchase": row["purchase_id"], "kind": row["kind"], "site_id": row["site_id"]}))
    _finish(row, new_club)
    return common.json_response(200, _view(row))


# --- Stripe Checkout (payments.StripeProvider; decided 2027-01-01) ---------
# Paying opens a hosted Checkout Session for the purchase, after the same
# checks as a test card (the address is held while it's open). The buyer pays
# on Stripe's page and comes back to #/manager/pay/<id>. The purchase is paid
# when Stripe says so: the signed webhook (`stripe_webhook`), or reading the
# session when the buyer comes back (`read`), whichever is first, once
# (`_record_stripe`: open -> paid, conditional). Every POST to Stripe has an
# idempotency key, and the request is saved before it's sent, so a retry
# after a timeout gets the same session, not a second one.

STRIPE_MIN_S = 30 * 60  # Stripe refuses a session that ends sooner than this
SESSION_MIN_S = 35 * 60  # the shortest we ask for: a retry within a few minutes is the same request
SESSION_MAX_S = 23 * 3600  # and under its longest (24 hours)


def _stripe_checkout(row):
    """A Checkout Session for this purchase; the buyer's browser goes to its
    URL. Called with the purchase locked (_lock) and its checks passed."""
    now_s = common.now_ms() // 1000
    asked = row.get("stripe_request") or {}
    if (not asked or asked.get("done")
            or int(asked.get("expires_at") or 0) < now_s + STRIPE_MIN_S + 60
            or int(asked.get("amount_cents") or -1) != int(row["amount_cents"])):
        # A new request; otherwise the last one never came back: send it again, the same.
        # (Too late to resend, Stripe would refuse its end time: a new attempt. If the
        # old one did reach Stripe, its session is never shown; paid anyway, it's
        # recorded or refunded like any other, by its purchase id.)
        ends = max(now_s + SESSION_MIN_S, min(_expires(row) // 1000, now_s + SESSION_MAX_S))
        asked = {"attempt": int(asked.get("attempt") or 0) + 1, "expires_at": ends, "amount_cents": int(row["amount_cents"])}
        _set(row, stripe_request=asked)
    back = common.app_link(f"#/manager/pay/{row['purchase_id']}")
    try:
        session = provider().start_session(
            key=f"club-{row['purchase_id']}-{asked['attempt']}", purchase_id=row["purchase_id"], email=row["email"],
            name=f"Team Manager: {_what(row)}", amount_cents=asked["amount_cents"], expires_at=asked["expires_at"],
            success_url=back, cancel_url=back)
    except StripeError as e:
        _unlock(row)
        return common.json_response(502, {"error": e.message})
    _set(row, stripe_session={"id": session["id"], "attempt": asked["attempt"], "expires_at": asked["expires_at"]},
         stripe_request={**asked, "done": True}, tried_at=0)
    return common.json_response(200, {**_view(row), "checkout_url": session["url"]})


def _what(row):
    return {"club": f"{row['club']}, first year", "year": f"{row['club']}, another year", "more": f"{row.get('add_clubs')} more clubs for {row['club']}",
            "change": f"{row['club']}, plan change", "addon": f"{row['club']}, add-on"}.get(row["kind"], row["club"])


def _stripe_reuse(row, new_club):
    """Paying again while a session is open: the same one, so it can't be
    paid twice. Done or expired: recorded, or a new one."""
    try:
        session = provider().session(row["stripe_session"]["id"])
    except StripeError as e:
        return common.json_response(502, {"error": e.message})
    if _record_stripe(row, session, new_club):
        return common.json_response(200, _view(row))
    if session.get("status") == "open" and int(session.get("amount_total") or -1) == int(row["amount_cents"]):
        return common.json_response(200, {**_view(row), "checkout_url": session["url"]})
    if session.get("status") == "complete":
        if session.get("payment_status") == "unpaid":  # paid, not settled yet (a bank payment)
            return common.json_response(409, {"error": "Your payment is being processed. Reload this page in a minute."})
        if (row.get("stripe_session") or {}).get("id") == session.get("id"):  # refunded, or not this purchase's: a new one
            _set(row, stripe_session=None)
        return None
    if session.get("status") == "open":
        _close_stripe(row)
    return None


def _close_stripe(row):
    """Ends the purchase's open card page (the total changed, or it was paid
    another way). Refused if it was paid there already."""
    ref = row.get("stripe_session")
    if not ref or getattr(provider(), "name", "") != "stripe":
        return
    try:
        session = provider().session(ref["id"])
        if session.get("status") == "complete":
            raise common.Conflict("This was just paid by card. Reload the page.")
        if session.get("status") == "open":
            provider().expire(ref["id"])
    except StripeError as e:
        raise common.Conflict(f"Couldn't close the card page: {e.message}") from None
    _set(row, stripe_session=None)


def _record_stripe(row, session, new_club):
    """Paid, if this Stripe session for this purchase is paid in full: once,
    however many times Stripe or the buyer's browser says so. True if it's
    paid now (by this or before)."""
    if (session.get("metadata") or {}).get("purchase_id") != row["purchase_id"] or session.get("client_reference_id") != row["purchase_id"]:
        print(json.dumps({"club_purchase": row["purchase_id"], "stripe_mismatch": session.get("id")}))
        return False
    if session.get("payment_status") != "paid":
        return False
    intent = session.get("payment_intent") or {}
    intent_id = intent.get("id", "") if isinstance(intent, dict) else str(intent)
    if row["status"] == "paid":
        return _paid_already(row, session, intent_id, new_club)
    if row["status"] != "open":  # declined meanwhile
        _refuse_stripe(row, session, intent_id, f"This purchase was {row['status']}.")
        return False
    if int(session.get("amount_total") or -1) != int(row["amount_cents"]) or session.get("currency") != "usd":
        # Paid, but not this total (the code changed while the card page was open).
        _refuse_stripe(row, session, intent_id, f"The total changed to ${int(row['amount_cents']) / 100:,.2f} while the card page was open. "
                                                "Your card payment is being refunded. Pay the new total.")
        return False
    why = _why_not(row, spent=True)  # as before the card page opened: it may have been open for hours
    if why:
        _refuse_stripe(row, session, intent_id, why)
        return False
    charge = (intent.get("latest_charge") or {}) if isinstance(intent, dict) else {}
    last4 = ((charge.get("payment_method_details") or {}).get("card") or {}).get("last4", "") if isinstance(charge, dict) else ""
    now, paid = common.now_ms(), {"session": session["id"], "payment_intent": intent_id}
    try:  # open -> paid only: a duplicate or late webhook changes nothing
        db.club_purchases.update_item(
            Key={"email": row["email"], "purchase_id": row["purchase_id"]},
            UpdateExpression="SET #s = :paid, paid_at = :now, last4 = :l4, stripe_payment = :sp",
            ConditionExpression="#s = :open", ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":paid": "paid", ":open": "open", ":now": now, ":l4": last4, ":sp": paid})
    except ClientError as e:
        if not _conflict(e):
            raise
        row = _get(row["email"], row["purchase_id"])
        if row["status"] == "paid":  # the webhook and the buyer's return at once, or paid another way
            return _paid_already(row, session, intent_id, new_club)
        _refuse_stripe(row, session, intent_id, f"This purchase was {row['status']}.")
        return False
    row.update(status="paid", paid_at=now, last4=last4, stripe_payment=paid)
    print(json.dumps({"club_purchase": row["purchase_id"], "kind": row["kind"], "site_id": row["site_id"], "stripe": session["id"]}))
    _finish(row, new_club)  # claimed: only one caller gives it
    return True


def _paid_already(row, session, intent_id, new_club):
    """The purchase is paid. By this session: finish it (claimed, so once).
    By another (a second session, a check): this money goes back."""
    if (row.get("stripe_payment") or {}).get("session") == session["id"]:
        _finish(row, new_club)
    else:
        _refuse_stripe(row, session, intent_id, "This purchase was already paid for. This second payment is being refunded.")
    return True


def _refuse_stripe(row, session, intent_id, why):
    """Stripe took money this purchase can't take: refunded in full, once per
    session (`stripe_refused`, claimed), so nobody gets what wasn't paid for
    and nobody pays for nothing. The buyer is told why; Platform Admins only if
    the refund failed. A new club's address is let go, unless approved."""
    sid, key, now = session["id"], {"email": row["email"], "purchase_id": row["purchase_id"]}, common.now_ms()
    amount = int(session.get("amount_total") or 0)
    db.club_purchases.update_item(Key=key, UpdateExpression="SET stripe_refused = if_not_exists(stripe_refused, :none)",
                                  ExpressionAttributeValues={":none": {}})
    entry = {"at": now, "why": why, "payment_intent": intent_id, "amount_cents": amount}
    try:
        db.club_purchases.update_item(Key=key, UpdateExpression="SET stripe_refused.#sid = :r",
                                      ConditionExpression="attribute_not_exists(stripe_refused.#sid)",
                                      ExpressionAttributeNames={"#sid": sid}, ExpressionAttributeValues={":r": entry})
    except ClientError as e:
        if _conflict(e):
            return  # refunded already (a duplicate webhook, or the buyer's return)
        raise
    print(json.dumps({"club_purchase": row["purchase_id"], "stripe_refused": sid, "why": why}))
    try:
        back = provider().refund(intent_id, amount, f"club-refused-{sid}", {"purchase_id": row["purchase_id"], "email": row["email"]})
        entry.update(refund=back.get("id", ""), refund_status=back.get("status", ""))
    except StripeError as e:
        entry.update(refund="", refund_status="error", refund_error=e.message)
    db.club_purchases.update_item(Key=key, UpdateExpression="SET stripe_refused.#sid = :r",
                                  ExpressionAttributeNames={"#sid": sid}, ExpressionAttributeValues={":r": entry})
    if (row.get("stripe_session") or {}).get("id") == sid:
        _set(row, stripe_session=None)
    if row["status"] == "open" and not row.get("approved_at"):
        _free_address(row)
    _log(row, "Stripe", "card_refused", why)
    money = f"${amount / 100:,.2f}"
    if entry["refund_status"] in ("succeeded", "pending"):
        common.send_email([row["email"]], f"Card payment refunded: {row['club']}",
                          f"Your card payment of {money} for {row['club']} couldn't be accepted. {why}\n\n"
                          f"The full {money} is refunded to your card; it can take 5 to 10 days to show.\n\n"
                          f"Your clubs: {common.app_link('#/manager')}", about=_about(row))
        return
    common.send_email([row["email"]], f"Card payment to be refunded: {row['club']}",
                      f"Your card payment of {money} for {row['club']} couldn't be accepted. {why}\n\n"
                      f"Team Manager will refund it and email you when it's done.\n\nYour clubs: {common.app_link('#/manager')}", about=_about(row))
    common.send_email(sorted(common.platform_admins()), f"Refund by hand: {row['club']}",
                      f"Stripe took {money} for {row['club']} (purchase {row['purchase_id']}, {row['email']}) that couldn't be accepted: {why}\n\n"
                      f"The automatic refund failed ({entry.get('refund_error') or entry['refund_status']}). Nothing was given for it. "
                      f"Refund payment {intent_id} in the Stripe Dashboard.", about=_about(row))


def _session_ended(row, session_id):
    """A session expired unpaid: a new club's address goes back (kept while
    it's approved), as a declined test card does."""
    if row["status"] == "open" and (row.get("stripe_session") or {}).get("id") == session_id:
        if not row.get("approved_at"):
            _free_address(row)
        _set(row, stripe_session=None)


REFUND_EVENTS = ("charge.refund.updated", "refund.updated", "refund.failed")


def _refund_update(row, refund):
    """A refund Stripe accepted, then couldn't pay out (a closed card): the
    purchase says so, and Platform Admins are told once. The purchase stays
    refunded (its year taken back); a person settles it with the buyer."""
    status, rid = refund.get("status", ""), refund.get("id", "")
    if status not in ("failed", "canceled"):
        return
    money = f"${int(refund.get('amount') or 0) / 100:,.2f}"
    done = row.get("refund") or {}
    if done.get("stripe_refund") == rid:
        if done.get("stripe_status") == status:
            return
        _set(row, refund={**done, "stripe_status": status, "stripe_failure": refund.get("failure_reason", "")})
        what = "The purchase is recorded as refunded and its year was taken back."
    else:
        sid = next((s for s, r in (row.get("stripe_refused") or {}).items() if r.get("refund") == rid), "")
        if not sid or row["stripe_refused"][sid].get("refund_status") == status:
            return
        db.club_purchases.update_item(Key={"email": row["email"], "purchase_id": row["purchase_id"]},
                                      UpdateExpression="SET stripe_refused.#sid.refund_status = :s", ExpressionAttributeNames={"#sid": sid},
                                      ExpressionAttributeValues={":s": status})
        what = "It was a card payment the purchase couldn't accept; nothing was given for it."
    print(json.dumps({"club_purchase": row["purchase_id"], "stripe_refund": rid, "status": status}))
    common.send_email(sorted(common.platform_admins()), f"Refund failed: {row['club']}",
                      f"Stripe couldn't refund {money} for {row['club']} (purchase {row['purchase_id']}, {row['email']}): "
                      f"{refund.get('failure_reason') or status}. {what} Pay the buyer back another way.", about=_about(row))


def stripe_webhook(event, new_club):
    """POST /stripe/webhook: Stripe's signed events. Only the ones about a
    club purchase's session; each is re-read from Stripe, never trusted as
    sent. An error makes Stripe send it again."""
    prov = provider()
    if getattr(prov, "name", "") != "stripe":
        return common.json_response(404, {"error": "not found"})
    sent = prov.verify(payments_raw_body(event), (event.get("headers") or {}).get("stripe-signature"))
    if sent is None:
        return common.json_response(400, {"error": "bad signature"})
    kind, obj = sent.get("type", ""), (sent.get("data") or {}).get("object") or {}
    meta = obj.get("metadata") or {}
    if not kind.startswith(("checkout.session.", *REFUND_EVENTS)) or not meta.get("purchase_id"):
        return common.json_response(200, {"ignored": kind})
    row = _get(common.lower(meta.get("email")), str(meta["purchase_id"]))
    if not row:
        print(json.dumps({"stripe_event": sent.get("id"), "no_purchase": meta.get("purchase_id")}))
        return common.json_response(200, {"ignored": "no such purchase"})
    if kind in REFUND_EVENTS:
        _refund_update(row, prov.get_refund(obj["id"]))
        return common.json_response(200, {"received": sent.get("id")})
    session = prov.session(obj["id"])  # as it is now
    if kind in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        _record_stripe(row, session, new_club)
    elif (kind == "checkout.session.expired" and session.get("status") == "expired") or kind == "checkout.session.async_payment_failed":
        _session_ended(row, session["id"])
    return common.json_response(200, {"received": sent.get("id")})


def _own(email, purchase_id):
    row = _get(email, purchase_id)
    if not row:
        raise common.NotFound()
    return row


def read(email, purchase_id, new_club):
    row = _own(email, purchase_id)
    _finish_stuck(row, new_club)
    if row["status"] == "open" and row.get("stripe_session") and getattr(provider(), "hosted", False):
        # Back from Stripe's page: the webhook may not have come yet.
        try:
            _record_stripe(row, provider().session(row["stripe_session"]["id"]), new_club)
        except StripeError as e:
            print(json.dumps({"club_purchase": row["purchase_id"], "stripe_read": e.status}))
    return 200, _view(row)


def apply_code(email, purchase_id, body):
    """A discount code typed on the checkout page (decided 2026-12-30: once,
    on the final bill, not in each buy window); "" takes it off. Only on an
    open checkout, off its `code_on` part (the plan's or the item's price,
    never add-ons taken along or a domain name's fee)."""
    row = _own(email, purchase_id)
    if row["status"] != "open" or _expires(row) < common.now_ms():
        raise common.Conflict("This checkout isn't open any more. Start again.")
    base = row.get("code_on")
    if not base:
        raise common.Bad("Codes don't work on this purchase.")
    _close_stripe(row)  # its card page has the old total
    item = row.get("addon") if base["kind"] == "addon" else row.get("plan")
    off, why = codes.discount(body.get("code"), email, item or {}, base["kind"], int(base["cents"]))
    if why:
        raise common.Bad(why)
    before = int((row.get("discount") or {}).get("cents") or 0)
    _set(row, amount_cents=int(row["amount_cents"]) + before - (off["cents"] if off else 0), discount=off)
    return 200, _view(row)


def pay(email, purchase_id, body, new_club):
    return _pay(_own(email, purchase_id), body.get("card_number"), new_club)


# --- The daily subscription check (EventBridge {"subscriptions_daily": true}) --

DELETE_WARNINGS = (30, 7)  # days before deletion the Club Managers are emailed


def _notice(site, key):
    """Each email once per paid year: `notices` holds the ones sent."""
    sent = site.get("notices") or []
    if key in sent:
        return False
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET notices = :n",
                            ExpressionAttributeValues={":n": [*sent, key]})
    site["notices"] = [*sent, key]
    return True


def daily(scan, unpublish, delete_club):
    """Every club with a subscription: its year ended (email; GRACE_DAYS
    still working), stopped (unpublished, nobody in, nothing sent), warned
    30 and 7 days before deletion, deleted DELETE_DAYS after the year ended
    (as deleting a club does: the audit log archived first)."""
    counts = {"grace": 0, "stopped": 0, "warned": 0, "deleted": 0}
    for site in scan(db.sites):
        state, days = common.subscription_state(site)
        if state in (None, "paid"):
            continue
        site_id, name, through = site["site_id"], site.get("name") or "Your club", site["paid_through"]
        managers = common.club_staff_emails(site_id, {"club_manager"})
        renew = common.app_link("#/manager")
        delete_on = (date.fromisoformat(through) + timedelta(days=common.DELETE_DAYS)).isoformat()
        if state == "delete":
            # Deleted first: if it fails (the audit archive), nothing was,
            # so no email; the next daily run tries again.
            done = delete_club(site, "subscription")
            if (done or {}).get("statusCode") != 204:
                print(f"subscriptions: couldn't delete {site_id}: {(done or {}).get('body')}")
                counts["failed"] = counts.get("failed", 0) + 1
                continue
            common.send_email(managers, f"{name} was deleted", f"{name}'s subscription ended {through} and wasn't renewed for a year, "
                       "so the club and its data were deleted.", site=site)
            counts["deleted"] += 1
        elif state == "stopped":
            if not site.get("stopped_at"):
                db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET stopped_at = :t",
                                        ExpressionAttributeValues={":t": common.now_ms()})
                unpublish(site_id)
                domain_buy.set_renewing(site, False)  # not renewed: neither are its domains
                common.send_email(managers, f"{name} is stopped", f"{name}'s subscription ended {through} and its {common.GRACE_DAYS}-day grace "
                           f"period is over. The website is offline and no one in the club can use it until you renew:\n{renew}\n\n"
                           f"{_domain_warning(site)}"
                           f"Not renewed by {delete_on}, the club is deleted.", site=site)
                counts["stopped"] += 1
            left = common.DELETE_DAYS - days
            if left in DELETE_WARNINGS and _notice(site, f"delete-{left}"):
                common.send_email(managers, f"{name} will be deleted in {left} days", f"{name} is stopped, and on {delete_on} the club and "
                           f"all its data will be deleted. Renew to keep it:\n{renew}", site=site)
                counts["warned"] += 1
        elif _notice(site, "grace"):
            stops = (date.fromisoformat(through) + timedelta(days=common.GRACE_DAYS)).isoformat()
            common.send_email(managers, f"Renew {name}", f"{name}'s yearly subscription ended {through}. Everything keeps working until "
                       f"{stops}; then the website goes offline and the club stops until you renew:\n{renew}", site=site)
            counts["grace"] += 1
    return counts


# --- Purchases for platform admins (Platform › Management) -------------------

PLATFORM_VIEW = (*VIEW, "email", "refund", "granted_by", "used_site_id", "approved_by", "paid_by")


def _scan_purchases(scan):
    return sorted(scan(db.club_purchases), key=lambda r: -(r.get("paid_at") or r.get("created_at") or 0))


def platform_overview(scan):
    """Every purchase and free set-up (open checkouts left out, unless
    approved: those wait to be paid)."""
    rows = [r for r in _scan_purchases(scan) if r.get("status") != "open" or r.get("approved_at")]
    offered = on_sale()
    return {"purchases": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows if r.get("kind") != "grant"],
            "grants": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows if r.get("kind") == "grant"],
            "plans_on_sale": len(offered) + bool(custom_offer(offered))}


def _reason(body, who):
    reason = " ".join(str(body.get("reason") or "").split())[:500]
    if not reason:
        raise common.Bad(f"Say why ({who} is told).")
    return reason


def _waiting(email, purchase_id):
    """A purchase waiting for a Platform Admin, or approved and not paid."""
    row = _get(common.lower(email), str(purchase_id or ""))
    if not row or row.get("kind") == "grant":
        raise common.NotFound()
    if not (row["status"] == "pending" or (row["status"] == "open" and row.get("approved_at"))):
        raise common.Conflict("It isn't waiting any more. Reload the page.")
    return row


def _year_still_payable(row):
    if row["kind"] == "addon":
        why = _addon_still_ok(row)
        if why:
            raise common.Conflict(why)
        return
    if row["kind"] == "change":
        why = _change_still_ok(row)
        if why:
            raise common.Conflict(why)
        return
    if row["kind"] == "year":
        site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
        if not site or not _payable(site):
            raise common.Conflict(f"{row['club']} is already paid for." if site else "This club was deleted.")
        if addons.obsolete_renewal(row):
            raise common.Conflict("An add-on is no longer available. Start the renewal again.")
        too_big = _over_any(row)
        if too_big:
            raise common.Conflict(common.over_text(row["plan"]["name"], too_big) + " Its Admins must clean up first (Home shows them what).")


def _too_big(site, plan):
    """Where the club is over `plan` (a snapshot) when moving to it from
    another plan, else []. Staying on the same plan is never refused, even
    if the plan's limits shrank: no new families past the limit."""
    now = site.get("plan") or {}
    # A pick-and-choose bundle is the same one only with the same options.
    if plan["plan_id"] == now.get("plan_id") and (plan["plan_id"] != plans.CUSTOM or plan.get("limits") == common.current_limits(now.get("limits") or {})):
        return []
    limits = common.with_addons({**common.PLAN_LIMITS, **plan.get("limits", {})}, site)
    s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"]) if common.needs_storage(limits) else None
    return common.over_plan(limits, common.plan_usage(site, s3))


def _over_any(row):
    """Where a renewal's clubs (all of a bundle's) are over its plan, else []."""
    if not row.get("plan"):
        return []
    for site_id in row.get("bundle_site_ids") or [row["site_id"]]:
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
        too_big = _too_big(site, row["plan"]) if site else []
        if too_big:
            return too_big
    return []


def _wants_smaller(site, plan, email):
    """A Club Manager picked a plan the club is too big for: Home's clean-up
    card shows its Admins what's over (`plan_cleanup`), and they're emailed
    the first time."""
    if (site.get("plan_cleanup") or {}).get("plan_id") == plan["plan_id"]:
        return
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET plan_cleanup = :c",
                         ExpressionAttributeValues={":c": {**plan, "by": email, "at": common.now_ms()}})
    common.send_email(common.club_staff_emails(site["site_id"], {"admin"}), f"Clean up {site['name']} to move to the {plan['name']} plan",
                      f"{email} wants to move {site['name']} to the {plan['name']} plan, which allows less than the club has now. "
                      f"Home shows what to clean up:\n{common.app_link('#/')}", site=site)


def _about(row):
    """What a purchase's email is about, for Platform › Log."""
    return {"site_id": row.get("site_id", ""), "club": row.get("club", ""), "purchase_id": row.get("purchase_id", "")}


def _log(row, actor, action, reason=""):
    """A Platform Admin's decision on a purchase: Platform › Log, and the
    club's History (the club a new club's purchase would make, too)."""
    about = {"purchase_id": row["purchase_id"], "buyer": row["email"], "kind": row.get("kind", ""), "amount_cents": int(row.get("amount_cents") or 0),
             "plan": (row.get("plan") or {}).get("name", "")}
    if row.get("site_id"):
        common.log_platform(row["site_id"], actor, f"purchase_{action}", reason, club=row.get("club", ""), **about)
    else:
        common.log_platform_wide(f"purchase_{action}", actor, reason, club=row.get("club", ""), **about)


def _drop_cleanup(site_id):
    db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="REMOVE plan_cleanup")


def approve(email, purchase_id, actor):
    """Yes: the buyer pays by card within APPROVED_DAYS."""
    row = _waiting(email, purchase_id)
    if row["status"] != "pending":
        raise common.Conflict("Already approved.")
    _year_still_payable(row)
    _set(row, status="open", approved_at=common.now_ms(), approved_by=actor)
    _log(row, actor, "approve")
    common.send_email([row["email"]], f"Approved: {row['club']}",
               f"Team Manager approved your purchase of {row['club']} ({row['plan']['name']} plan, ${int(row['amount_cents']) / 100:,.2f}). "
               f"Pay within {APPROVED_MS // (24 * 3600 * 1000)} days:\n{common.app_link(provider().club_checkout_url(row['purchase_id']))}", about=_about(row))
    return common.json_response(200, {k: row[k] for k in PLATFORM_VIEW if k in row})


def decline(email, purchase_id, body, actor):
    """No: nothing was charged; a new club's address is let go."""
    row = _waiting(email, purchase_id)
    reason = _reason(body, "the buyer")
    _set(row, status="declined", decline={"at": common.now_ms(), "by": actor, "reason": reason})
    _free_address(row)
    _log(row, actor, "decline", reason)
    common.send_email([row["email"]], f"Not approved: {row['club']}", f"Team Manager didn't approve your purchase of {row['club']}. "
               f"Reason: {reason}\n\nNothing was charged. Reply to this email to ask about it.", about=_about(row))
    return common.json_response(200, {k: row[k] for k in PLATFORM_VIEW if k in row})


def paid_offline(email, purchase_id, body, actor, new_club):
    """Paid by check or cash: recorded, then the club gets what was bought
    (a new club is made now, never before)."""
    row = _waiting(email, purchase_id)
    if _custom_purchase(row) and not row.get("approved_at"):
        raise common.Conflict("Approve this purchase before recording payment.")
    method = str(body.get("method") or "")
    if method not in OFFLINE_METHODS:
        raise common.Bad("Pick check or cash.")
    reference = " ".join(str(body.get("reference") or "").split())[:100]
    _year_still_payable(row)
    gone = _sold_out_since(row)
    if gone:
        raise common.Conflict(f"{gone} Decline this one, or raise how many are sold (Bundles).")
    if row["kind"] == "club" and not _take_address(row):
        raise common.Conflict(f"Someone else has the address '{row['slug']}' now: decline this one.")
    if row["status"] == "open":
        _close_stripe(row)  # so the buyer can't pay by card as well
    now, was = common.now_ms(), row["status"]
    try:  # not while the buyer's card is being charged (_lock)
        db.club_purchases.update_item(
            Key={"email": row["email"], "purchase_id": row["purchase_id"]},
            UpdateExpression="SET #s = :paid, paid_at = :now, #m = :m, #r = :r, paid_by = :by",
            ConditionExpression="#s = :was AND (attribute_not_exists(tried_at) OR tried_at < :stuck)",
            ExpressionAttributeNames={"#s": "status", "#m": "method", "#r": "reference"},
            ExpressionAttributeValues={":paid": "paid", ":now": now, ":m": method, ":r": reference, ":by": actor, ":was": was,
                                       ":stuck": now - STUCK_MS})
    except ClientError as e:
        if _conflict(e):
            raise common.Conflict("The buyer is paying by card right now. Reload the page in a minute.") from None
        raise
    row.update(status="paid", paid_at=now, method=method, reference=reference, paid_by=actor)
    print(json.dumps({"club_purchase": row["purchase_id"], "kind": row["kind"], "site_id": row["site_id"], "method": method}))
    _log(row, actor, "paid", f"{OFFLINE_METHODS[method]}{f' ({reference})' if reference else ''}")
    _finish(row, new_club)
    return common.json_response(200, {k: row[k] for k in PLATFORM_VIEW if k in row})


def refund(email, purchase_id, body, actor):
    """Refunds a paid purchase (recorded; with the mock provider no money
    moves) and takes back the year it bought, when it's the club's latest.
    Needs a reason and the club's name typed out (`confirm`): it can't be
    undone, so it's never one click (decided 2026-12-30)."""
    row = _get(common.lower(email), str(purchase_id or ""))
    if not row or row.get("status") != "paid" or row.get("kind") == "grant":
        return common.json_response(404, {"error": "not found"})
    if row.get("refund"):
        return common.json_response(409, {"error": "Already refunded."})
    reason = " ".join(str(body.get("reason") or "").split())[:500]
    if not reason:
        return common.json_response(400, {"error": "Say why it's refunded (the buyer is told)."})
    if not common.same_name(body.get("confirm"), row.get("club")):
        return common.json_response(400, {"error": f"Type the club's name, {row.get('club')}, to confirm the refund."})
    paid_by_stripe = (row.get("stripe_payment") or {}).get("payment_intent")
    back = {}
    if paid_by_stripe:  # the money goes back first; nothing is recorded if it doesn't
        prov = provider()
        if getattr(prov, "name", "") != "stripe":
            return common.json_response(409, {"error": "Card payments are off, so this card payment can't be refunded here. Refund it in Stripe."})
        tries = int(row.get("refund_tries") or 0)  # a refund Stripe turned down needs a new key to try again
        try:
            done = prov.refund(paid_by_stripe, int(row["amount_cents"]), f"club-refund-{row['purchase_id']}-{tries}",
                               {"purchase_id": row["purchase_id"], "email": row["email"]})
        except StripeError as e:  # no answer: the same key next time, so it's never refunded twice
            return common.json_response(502, {"error": f"Stripe didn't refund it: {e.message}"})
        if done.get("status") not in ("succeeded", "pending"):
            _set(row, refund_tries=tries + 1)
            return common.json_response(502, {"error": f"Stripe didn't refund it ({done.get('status') or 'no status'}"
                                                       f"{': ' + done['failure_reason'] if done.get('failure_reason') else ''}). Nothing was recorded."})
        back = {"stripe_refund": done.get("id", ""), "stripe_status": done.get("status", "")}
    _set(row, refund={"at": common.now_ms(), "by": actor, "reason": reason, "amount_cents": int(row["amount_cents"]), **back})
    _log(row, actor, "refund", reason)
    if row["kind"] == "change":  # back on the plan it left; the year stays
        _undo_change(row)
    if row["kind"] == "addon":
        addons.remove_from_club(row)
    if row["kind"] == "more":  # the places it added go, not those already set up
        bundle = _get(row["bundle_of"]["email"], row["bundle_of"]["purchase_id"])
        if bundle:
            _set(bundle, bundle_clubs=max(len(_bundle_clubs(bundle)), int(bundle.get("bundle_clubs") or 1) - int(row["add_clubs"])))
    # Every club the year went on: a bundle's renewal, or one it started.
    for site_id in dict.fromkeys([row["site_id"], *(row.get("bundle_site_ids") or row.get("bundle_sites") or [])]):
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
        if site and row.get("through") and site.get("paid_through") == row["through"] and row.get("starts"):
            back = (date.fromisoformat(row["starts"]) - timedelta(days=1)).isoformat()
            db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET paid_through = :b", ExpressionAttributeValues={":b": back})
    paid = f"${int(row['amount_cents']) / 100:,.2f}"
    test = "\n\nTest mode: no money moved." if provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Refund: {row['club']}", f"Team Manager refunded {paid} for {row['club']}. Reason: {reason}\n\n"
               f"{_refund_took(row)}{test}\n\nYour clubs: {common.app_link('#/manager')}", about=_about(row))
    return common.json_response(200, {k: row[k] for k in PLATFORM_VIEW if k in row})


def grant(email, actor):
    """Lets someone set up one club without paying (decided 2026-12-26)."""
    email = common.lower(email)
    if "@" not in email or len(email) > 254:
        return common.json_response(400, {"error": "Enter a valid email address."})
    row = {"email": email, "purchase_id": f"grant-{uuid.uuid4()}", "kind": "grant", "status": "granted",
           "created_at": common.now_ms(), "granted_by": actor, "amount_cents": 0, "club": ""}
    db.club_purchases.put_item(Item=row)
    common.send_email([email], "Set up your club on Team Manager", "Team Manager lets you set up a club without paying. Sign in (or create "
               f"an account) with this email address, then New club:\n{common.app_link('#/')}")
    return common.json_response(201, {k: row[k] for k in PLATFORM_VIEW if k in row})


def unused_grant(email):
    rows = db.club_purchases.query(KeyConditionExpression=Key("email").eq(email), ConsistentRead=True).get("Items", [])
    return next((r for r in rows if r.get("kind") == "grant" and r.get("status") == "granted"), None)


def use_grant(row, site_id):
    _set(row, status="used", used_site_id=site_id, used_at=common.now_ms())
