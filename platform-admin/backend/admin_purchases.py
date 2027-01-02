"""Platform Admin only parts of purchases (the rest: common/backend/purchases.py)."""
# COPY of these definitions in backend/functions/sites/purchases.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import addons
import common
import json
import uuid
from botocore.exceptions import ClientError
from common import db
from payments import club_provider as provider
from purchases import APPROVED_MS, OFFLINE_METHODS, PLATFORM_VIEW, STUCK_MS, _about, _addon_still_ok, _bundle_of, _bundle_view, _change_still_ok, _close_stripe, _conflict, _custom_purchase, _finish, _free_address, _get, _log, _over_any, _payable, _set, _sold_out_since, _take_address, custom_offer, on_sale
import admin_codes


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
            used[r["discount"]["code"]] = {**admin_codes.state(r["discount"]["code"]), "cents": int(r["discount"]["cents"]),
                                           "purchase_id": r["purchase_id"], "at": r.get("paid_at") or r.get("created_at")}
    bundle = _bundle_of(site)
    return {"purchases": [{k: r[k] for k in PLATFORM_VIEW if k in r} for r in rows], "codes": list(used.values()),
            "bundle": _bundle_view(bundle) if bundle else None}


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
