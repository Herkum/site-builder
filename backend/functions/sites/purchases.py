import json
import os
import uuid
from datetime import date, timedelta

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import common
from common import db
from payments import provider

# Clubs paying Site Builder: buying a club, and each club's yearly
# subscription (docs/architecture.md, "Buying a club"). On once there's a
# price (Terraform `club_yearly_price`) and a payment provider: a mock until
# Stripe, so no money moves. Not the clubs' own money (the billing Lambda).
#
# A purchase: open -> paid, then `done` once the club has what was
# bought: a new club, or another year. Each step can be run again, so one that
# stopped halfway after the card was charged is finished on the next read.


STUCK_MS = 60 * 1000  # a payment that never came back can be tried again
RENEW_DAYS = 60  # a year can be paid this long before the last one ends
DUE_DAYS = 30
VIEW = ("purchase_id", "kind", "club", "slug", "site_id", "amount_cents", "status", "created_at", "paid_at", "last4", "starts", "through",
        "refund")


def price_cents():
    """A club's yearly price, or 0: clubs are free to create, nobody pays."""
    return int(os.environ.get("CLUB_PRICE_CENTS") or 0) if provider() else 0


def real_money():
    return bool(price_cents()) and not provider().test_mode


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
    """unpaid, paid, due (renew soon), grace (ended, still works), stopped."""
    state, days = common.subscription_state(site)
    if state is None:
        return "unpaid"
    if state == "paid":
        return "due" if -days <= DUE_DAYS else "paid"
    return "grace" if state == "grace" else "stopped"


def _payable(site):
    """Renewable now: from RENEW_DAYS before the year ends, and not canceled
    by Site Builder (Platform › Clubs)."""
    left = _days_left(site)
    return not site.get("subscription_canceled") and (left is None or left <= RENEW_DAYS)


def _managed(email):
    """The clubs this person is Club Manager of."""
    rows = db.staff.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    sites = [db.sites.get_item(Key={"site_id": m["site_id"]}).get("Item") for m in rows
             if "club_manager" in common.staff_roles(m) and m.get("disabled") is not True]
    return sorted((s for s in sites if s), key=lambda s: str(s.get("name")).lower())


def _view(row):
    out = {k: row[k] for k in VIEW if k in row}
    if out["status"] == "open" and row["created_at"] + common.CHECKOUT_MS < common.now_ms():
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


def _unlock(row):
    """Not paid: it can be tried again, and a new club's address is free."""
    if row["kind"] == "club":
        try:
            db.slugs.delete_item(Key={"slug": row["slug"]}, ConditionExpression="site_id = :mine",
                                    ExpressionAttributeValues={":mine": row["site_id"]})
        except ClientError as e:
            if not _conflict(e):
                raise
    _set(row, tried_at=0)


def _finish(row, new_club):
    """Gives the club what was paid for, once."""
    if row["status"] != "paid" or row.get("done"):
        return
    site_id, bought = row["site_id"], row["kind"] == "club"
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    if bought and not site:
        site = new_club(site_id, row["email"], row["club"], row["slug"], row["timezone"], roles=["admin", "club_manager"])["site"]
    # `paid_purchase`: this purchase's year is already on the club.
    while site and site.get("paid_purchase") != row["purchase_id"]:
        today, last = common.club_today(site), site.get("paid_through") or ""
        starts = max(today, last)
        try:
            db.sites.update_item(
                Key={"site_id": site_id}, UpdateExpression="SET paid_through = :t, paid_purchase = :p REMOVE stopped_at, notices",
                ConditionExpression="paid_through = :last" if last else "attribute_not_exists(paid_through)",
                ExpressionAttributeValues={":t": _year_after(starts), ":p": row["purchase_id"], **({":last": last} if last else {})})
            _set(row, starts=starts, through=_year_after(starts))
            break
        except ClientError as e:  # someone else's payment landed first: this year goes after it
            if not _conflict(e):
                raise
            site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    _set(row, done=True)
    if site and site.get("stopped_at"):  # renewed after it stopped: on again, but the website needs a Publish
        common.send_email(common.club_staff_emails(site_id, {"admin"}), f"{row['club']} is back on",
                   f"{row['club']} was renewed: everyone can sign in again. Publish the website from the Web Builder to put it back online.\n\n"
                   f"{common.app_link('#/')}", site=site)
    paid = f"${int(row['amount_cents']) / 100:,.2f}"
    test = "\n\nTest mode: no money moved." if provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Receipt: {row['club']}",
               f"{paid} for a year of {row['club']}{', through ' + row['through'] if row.get('through') else ''} "
               f"(card ending {row['last4']}).{test}\n\nYour clubs and payments: {common.app_link('#/manager')}")


def _finish_stuck(row, new_club):
    """On reads: only one that stopped halfway, not one being paid now."""
    if row["status"] == "paid" and row["paid_at"] < common.now_ms() - STUCK_MS:
        _finish(row, new_club)


def _overview(email, new_club):
    rows = db.club_purchases.query(KeyConditionExpression=Key("email").eq(email), ConsistentRead=True).get("Items", [])
    paid = [r for r in rows if r["status"] == "paid"]
    for row in paid:
        _finish_stuck(row, new_club)
    clubs = [{**{k: s.get(k) for k in ("site_id", "name", "slug", "paid_through") if k in s}, "status": _status(s), "payable": _payable(s)}
             for s in _managed(email)]
    return common.json_response(200, {
        "price_cents": price_cents(), "online": provider().public() if provider() else None, "clubs": clubs,
        "purchases": sorted((_view(r) for r in paid), key=lambda r: -r["paid_at"]),
    })


def _start(email, body, check_new):
    """Opens a checkout for a new club, or another year of one they manage."""
    if not price_cents():
        return common.json_response(400, {"error": "Buying a club isn't turned on."})
    if body.get("site_id"):
        site_id = str(body["site_id"])
        # The Staff row itself, not staff_member(): a stopped club lets no one
        # in, but its Club Managers still renew it.
        member = db.staff.get_item(Key={"site_id": site_id, "email": email}).get("Item")
        ok = member and member.get("disabled") is not True and "club_manager" in common.staff_roles(member)
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if ok else None
        if not site:
            return common.json_response(404, {"error": "not found"})
        if site.get("subscription_canceled"):
            return common.json_response(409, {"error": f"Site Builder canceled {site['name']}'s subscription. Reply to its email to ask about it."})
        if not _payable(site):
            return common.json_response(409, {"error": f"{site['name']} is already paid through {site['paid_through']}."})
        what = {"kind": "year", "club": site["name"], "slug": site["slug"], "site_id": site_id}
    else:
        new, error = check_new(email, body)
        if error:
            return error
        if db.slugs.get_item(Key={"slug": new["slug"]}).get("Item"):
            return common.json_response(409, {"error": f"The address '{new['slug']}' is already taken."})
        what = {"kind": "club", "club": new["name"], "slug": new["slug"], "timezone": new["timezone"], "site_id": str(uuid.uuid4())}
    row = {"email": email, "purchase_id": str(uuid.uuid4()), "status": "open", "created_at": common.now_ms(), "amount_cents": price_cents(),
           "provider": provider().name, **what}
    db.club_purchases.put_item(Item=row)
    return common.json_response(201, {"purchase_id": row["purchase_id"], "url": provider().club_checkout_url(row["purchase_id"])})


def _pay(row, card, new_club):
    if row["status"] != "paid":
        status = _view(row)["status"]
        if status == "expired" or not provider():
            return common.json_response(409, {"error": "This checkout expired. Start again."})
        if not _lock(row):
            return common.json_response(409, {"error": "This is already being paid. Wait a minute, then reload the page."})
        why, ok = "", False
        try:
            if row["kind"] == "year":
                site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
                why = "" if site and _payable(site) else f"{row['club']} is already paid for." if site else "This club was deleted."
            elif not _take_address(row):
                why = f"Someone just took the address '{row['slug']}'. You weren't charged: start again with another one."
            if not why:
                ok, why, last4 = provider().charge(card)
        finally:
            if not ok:
                _unlock(row)
        if not ok:
            return common.json_response(400, {"error": why})
        _set(row, status="paid", paid_at=common.now_ms(), last4=last4)
        print(json.dumps({"club_purchase": row["purchase_id"], "kind": row["kind"], "site_id": row["site_id"]}))
    _finish(row, new_club)
    return common.json_response(200, _view(row))


def handle(email, method, purchase_id, body, check_new, new_club):
    """/purchases routes: everyone sees and pays only their own."""
    if not purchase_id:
        return _overview(email, new_club) if method == "GET" else _start(email, body, check_new)
    row = _get(email, purchase_id)
    if not row:
        return common.json_response(404, {"error": "not found"})
    if method == "GET":
        _finish_stuck(row, new_club)
        return common.json_response(200, _view(row))
    return _pay(row, body.get("card_number"), new_club)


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
                common.send_email(managers, f"{name} is stopped", f"{name}'s subscription ended {through} and its {common.GRACE_DAYS}-day grace "
                           f"period is over. The website is offline and no one in the club can use it until you renew:\n{renew}\n\n"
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


# --- Platform › Purchases (platform admins) ----------------------------------

PLATFORM_VIEW = (*VIEW, "email", "refund", "granted_by", "used_site_id")


def _scan_purchases(scan):
    return sorted(scan(db.club_purchases), key=lambda r: -(r.get("paid_at") or r.get("created_at") or 0))


def platform_overview(scan):
    """Every purchase and free set-up (open checkouts left out)."""
    rows = [r for r in _scan_purchases(scan) if r.get("status") != "open"]
    return {"purchases": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows if r.get("kind") != "grant"],
            "grants": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows if r.get("kind") == "grant"],
            "price_cents": price_cents()}


def refund(email, purchase_id, body, actor):
    """Refunds a paid purchase (recorded; with the mock provider no money
    moves) and takes back the year it bought, when it's the club's latest."""
    row = _get(common.lower(email), str(purchase_id or ""))
    if not row or row.get("status") != "paid" or row.get("kind") == "grant":
        return common.json_response(404, {"error": "not found"})
    if row.get("refund"):
        return common.json_response(409, {"error": "Already refunded."})
    reason = " ".join(str(body.get("reason") or "").split())[:500]
    if not reason:
        return common.json_response(400, {"error": "Say why it's refunded (the buyer is told)."})
    _set(row, refund={"at": common.now_ms(), "by": actor, "reason": reason, "amount_cents": int(row["amount_cents"])})
    site = db.sites.get_item(Key={"site_id": row["site_id"]}).get("Item")
    if site and row.get("through") and site.get("paid_through") == row["through"] and row.get("starts"):
        back = (date.fromisoformat(row["starts"]) - timedelta(days=1)).isoformat()
        db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET paid_through = :b",
                                ExpressionAttributeValues={":b": back})
    paid = f"${int(row['amount_cents']) / 100:,.2f}"
    test = "\n\nTest mode: no money moved." if provider() and provider().test_mode else ""
    common.send_email([row["email"]], f"Refund: {row['club']}", f"Site Builder refunded {paid} for {row['club']}. Reason: {reason}\n\n"
               f"The year it paid for was taken back.{test}\n\nYour clubs: {common.app_link('#/manager')}")
    return common.json_response(200, {k: row[k] for k in PLATFORM_VIEW if k in row})


def grant(email, actor):
    """Lets someone set up one club without paying (decided 2026-12-26)."""
    email = common.lower(email)
    if "@" not in email or len(email) > 254:
        return common.json_response(400, {"error": "Enter a valid email address."})
    row = {"email": email, "purchase_id": f"grant-{uuid.uuid4()}", "kind": "grant", "status": "granted",
           "created_at": common.now_ms(), "granted_by": actor, "amount_cents": 0, "club": ""}
    db.club_purchases.put_item(Item=row)
    common.send_email([email], "Set up your club on Site Builder", "Site Builder lets you set up a club without paying. Sign in (or create "
               f"an account) with this email address, then New club:\n{common.app_link('#/')}")
    return common.json_response(201, {k: row[k] for k in PLATFORM_VIEW if k in row})


def unused_grant(email):
    rows = db.club_purchases.query(KeyConditionExpression=Key("email").eq(email), ConsistentRead=True).get("Items", [])
    return next((r for r in rows if r.get("kind") == "grant" and r.get("status") == "granted"), None)


def use_grant(row, site_id):
    _set(row, status="used", used_site_id=site_id, used_at=common.now_ms())
