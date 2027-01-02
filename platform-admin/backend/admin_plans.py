"""Platform Admin only parts of plans (the rest: common/backend/plans.py)."""
# COPY of these definitions in backend/functions/sites/plans.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import common
import prices
import uuid
from common import db
from plans import CUSTOM, _all, _count, _limits, _live, _purchases, _rows, _taken, _view, get, on_sale


def _clean(body, row):
    name = " ".join(str(body.get("name") or "").split())[:60]
    if not name:
        raise common.Bad("Give the plan a name.")
    price = body.get("price_cents")
    if not isinstance(price, int) or isinstance(price, bool) or not 100 <= price <= common.MAX_CENTS:
        raise common.Bad("Price: $1 to $100,000 a year (per club, for a range of clubs).")
    order = row.get("order", 0)  # set only by dragging (reorder)
    starts, ends = str(body.get("starts") or ""), str(body.get("ends") or "")
    for day, what in ((starts, "Start date"), (ends, "End date")):
        if day and not common.valid_date(day):
            raise common.Bad(f"{what}: pick a date.")
    if starts and ends and ends < starts:
        raise common.Bad("The end date comes after the start date.")
    return {
        "starts": starts,
        "ends": ends,
        "name": name,
        "description": str(body.get("description") or "").strip()[:500],
        "price_cents": price,
        "active": body.get("active") is True,
        "approval": body.get("approval") is True,
        "order": order if isinstance(order, int) and not isinstance(order, bool) else 0,
        "max_sold": _count(body.get("max_sold"), "How many to sell"),
        "limits": _limits(body),
    }


def _sales(rows=None):
    """plan_id -> how many purchases name it: paid, or waiting (approval, or
    an approved one not paid yet). Checkouts that ran out or were declined
    don't count."""
    counts = {}
    for row in _purchases() if rows is None else rows:
        plan_id = (row.get("plan") or {}).get("plan_id")
        if plan_id and _live(row):
            counts[plan_id] = counts.get(plan_id, 0) + 1
    return counts


def delete(plan_id):
    """Only a plan never bought: one that was is disabled instead."""
    if not get(plan_id):
        raise common.NotFound()
    if _sales().get(plan_id):
        raise common.Conflict("This plan has been bought, so it can't be deleted. Disable it instead: clubs on it keep it.")
    db.club_plans.delete_item(Key={"plan_id": plan_id})


def ids():
    """What a discount code can be limited to."""
    return {CUSTOM, *(r["plan_id"] for r in _rows())}


def overview():
    rows, today = _purchases(), common.club_today({})
    sold, taken = _sales(rows), _taken(rows)

    def shown(p):
        most, n = int(p.get("max_sold") or 0), taken.get(p["plan_id"], 0)
        full = bool(most) and n >= most
        return {**p, "sold": sold.get(p["plan_id"], 0), "taken": n, "sold_out": full, "on_sale": on_sale(p, today) and not full}

    defaults = prices.load()
    return {"plans": [shown(p) for p in _all()], "prices": defaults, "has_prices": prices.has_prices(defaults),
            "custom_sold": taken.get(CUSTOM, 0), "integrations": common.INTEGRATIONS, "own_domain_choices": common.OWN_DOMAIN,
            "defaults": common.PLAN_LIMITS}


def create(body, actor):
    if len(list(_rows())) >= common.MAX_PLANS:
        raise common.Bad(f"Up to {common.MAX_PLANS} plans. Turn off one you don't sell instead of adding another.")
    now = common.now_ms()
    # A new plan goes last (Platform › Bundles orders them by dragging).
    last = max((int(p.get("order") or 0) for p in _rows()), default=0)
    row = {"plan_id": uuid.uuid4().hex[:12], **_clean(body, {"order": last + 1}), "created_at": now, "created_by": actor, "updated_at": now, "updated_by": actor}
    db.club_plans.put_item(Item=row)
    return _view(row)


def update(plan_id, body, actor):
    row = get(plan_id)
    if not row:
        raise common.NotFound()
    if set(body) == {"active"}:  # the Disable / Enable button: nothing else changes
        if not isinstance(body["active"], bool):
            raise common.Bad("Enable or disable it.")
        row["active"] = body["active"]
    else:
        row.update(_clean(body, row))
    row.update(updated_at=common.now_ms(), updated_by=actor)
    db.club_plans.put_item(Item=row)
    return _view(row)


def reorder(body, actor):
    """Platform › Bundles, dragged: `plan_ids` in the order buyers see them
    (every plan; order = place, from 1)."""
    ids = body.get("plan_ids")
    rows = {p["plan_id"]: p for p in _rows()}
    if not isinstance(ids, list) or sorted(map(str, ids)) != sorted(rows):
        raise common.Conflict("The plans changed: reload the page and drag again.")
    now = common.now_ms()
    for place, plan_id in enumerate(ids, 1):
        row = rows[plan_id]
        if row.get("order") != place:
            row.update(order=place, updated_at=now, updated_by=actor)
            db.club_plans.put_item(Item=row)
    return overview()
