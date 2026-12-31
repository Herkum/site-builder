import uuid

import common
import prices
from common import db

# Plans a club is bought on (Platform › Bundles, "preset bundles" on screen;
# docs/architecture.md, "Buying a club"): a name, a yearly price, and what the club gets (common.PLAN_LIMITS).
# A purchase copies the plan as it is then; paying puts that copy on the club
# (Sites `plan`), so changing a plan reaches its clubs when they renew, at the
# new price. A plan is on sale while `active` and between `starts` and `ends`
# (either may be empty; Pacific days, both included). One never bought can be
# deleted; one that was can only be disabled (`active` false). `max_sold`
# (0 = no limit) sells only so many: then it's sold out, and only clubs
# already on it renew on it.
#
# A pick-and-choose bundle has no row: its buyer picks the options, priced
# from Platform › Default prices (custom_plan; plan_id CUSTOM).

FIELDS = ("plan_id", "name", "description", "price_cents", "active", "approval", "order", "limits", "starts", "ends", "max_sold",
          "created_at", "created_by", "updated_at", "updated_by")
MAX_COUNT = 100_000
CUSTOM, CUSTOM_NAME = "custom", "Custom"
APPROVED_MS = 14 * 24 * 3600 * 1000  # an approved purchase waits this long to be paid


def _count(value, what, most=MAX_COUNT):
    """A whole number 0..most (0 = no limit)."""
    text = str(value if value is not None else "").strip() or "0"
    if not text.isdigit() or int(text) > most:
        raise common.Bad(f"{what}: a whole number from 0 (no limit) to {most:,}.")
    return int(text)


def _limits(body):
    sent = body.get("limits") if isinstance(body.get("limits"), dict) else {}
    integrations = sent.get("integrations") or []
    if not isinstance(integrations, list):
        raise common.Bad("Pick integrations from the list.")
    integrations = [i for i in integrations if i in common.INTEGRATIONS]  # one taken off the list is dropped
    albums = sent.get("albums") is True
    clubs = _clubs(sent.get("clubs"))
    return {
        "site_builder": sent.get("site_builder") is True,
        "families": _count(sent.get("families"), "Families"),
        "store": sent.get("store") is True,
        "albums": albums,
        "storage_gb": _count(sent.get("storage_gb"), "Album space (GB)", 10_000) if albums else 0,
        "integrations": sorted(set(integrations)),
        "clubs": clubs,
        "clubs_min": _clubs_min(sent.get("clubs_min"), clubs),
        "own_domain": _own_domain(sent.get("own_domain")),
    }


def _own_domain(value):
    """An OWN_DOMAIN key ("" = none; older plans' false)."""
    value = "" if value in (None, False) else value
    if value not in common.OWN_DOMAIN:
        raise common.Bad("Own domain: pick one of the choices.")
    return value


def _clubs(value):
    """Clubs in the bundle: 1 (one club) to MAX_BUNDLE_CLUBS."""
    text = str(value if value is not None else "").strip() or "1"
    if not text.isdigit() or not 1 <= int(text) <= common.MAX_BUNDLE_CLUBS:
        raise common.Bad(f"Clubs in the bundle: 1 to {common.MAX_BUNDLE_CLUBS}.")
    return int(text)


def _clubs_min(value, most):
    """The fewest clubs of a range (its price is per club): 1 to one under
    `most`. 0, empty or `most` itself: a fixed bundle of `most`."""
    text = str(value if value is not None else "").strip() or "0"
    if not text.isdigit() or int(text) > most:
        raise common.Bad(f"Fewest clubs: 1 to {most} (the most clubs), or empty for exactly {most}.")
    return int(text) if int(text) < most else 0


def per_club(plan):
    """A range of clubs (clubs_min to clubs): the price is per club."""
    limits = (plan or {}).get("limits") or {}
    return 1 <= int(limits.get("clubs_min") or 0) < int(limits.get("clubs") or 1)


def clubs_range(plan):
    """(fewest, most) clubs a purchase of this plan can be for."""
    most = int(((plan or {}).get("limits") or {}).get("clubs") or 1)
    return (int(plan["limits"]["clubs_min"]), most) if per_club(plan) else (most, most)


def price_for(plan, clubs):
    """A year of the plan for `clubs` clubs, in cents."""
    return int(plan["price_cents"]) * (int(clubs) if per_club(plan) else 1)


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


def _view(row):
    view = {k: row[k] for k in FIELDS if k in row}
    view["limits"] = common.current_limits(view.get("limits") or {})
    return view


def _rows():
    kwargs = {}
    while True:
        page = db.club_plans.scan(**kwargs)
        yield from (r for r in page.get("Items", []) if r["plan_id"] != prices.ROW)
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _all():
    return sorted((_view(r) for r in _rows()), key=lambda p: (int(p.get("order") or 0), int(p["price_cents"]), p["name"].lower()))


def on_sale(plan, today):
    """Enabled, and between its dates (either may be empty)."""
    return bool(plan.get("active")) and (plan.get("starts") or "") <= today and today <= (plan.get("ends") or "9999-12-31")


def offered():
    """Plans a buyer can pick now, in `order`. One with `max_sold` says how
    many are `left`; at 0 it's sold out: shown, and only clubs already on it
    renew on it (purchases._plan_for)."""
    today = common.club_today({})
    found = [p for p in _all() if on_sale(p, today)]
    if any(int(p.get("max_sold") or 0) for p in found):  # a scan: only when one is limited
        taken = _taken(_purchases())
        found = [{**p, "left": max(0, int(p["max_sold"]) - taken.get(p["plan_id"], 0))} if int(p.get("max_sold") or 0) else p for p in found]
    return found


def sold_out(plan):
    return plan.get("left") == 0


def _purchases():
    rows, kwargs = [], {"ConsistentRead": True}
    while True:
        page = db.club_purchases.scan(**kwargs)
        rows += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return rows
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _live(row):
    return row.get("status") in ("paid", "pending") or (row.get("status") == "open" and row.get("approved_at"))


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


def _taken(rows, skip=""):
    """plan_id -> how many were sold, for `max_sold`: each club (or group of
    clubs bought together) that took the plan, once however often it renews.
    One waiting for approval holds its place; a refunded one, or an approval
    that ran out, gives it back. `skip`: leave out this purchase."""
    groups, now = {}, common.now_ms()
    for row in sorted(rows, key=lambda r: r.get("created_at") or 0):
        plan_id = (row.get("plan") or {}).get("plan_id")
        lapsed = row.get("status") == "open" and int(row.get("approved_at") or 0) + APPROVED_MS < now
        if (not plan_id or not _live(row) or lapsed or row.get("refund") or row.get("purchase_id") == skip
                or row.get("kind") not in ("club", "year", "change")):
            continue
        clubs = {row.get("site_id"), *(row.get("bundle_site_ids") or []), *(row.get("bundle_sites") or [])}
        found = groups.setdefault(plan_id, [])
        same = next((g for g in found if g & clubs), None)
        if same is None:
            found.append(clubs)
        else:
            same |= clubs
    return {plan_id: len(found) for plan_id, found in groups.items()}


def left(plan_id, skip=""):
    """How many can still be sold, or None: no limit. Read again just before a
    card is charged (two paying in the same second can still both get the last one)."""
    most = int((get(plan_id) or {}).get("max_sold") or 0)
    return max(0, most - _taken(_purchases(), skip).get(plan_id, 0)) if most else None


# --- Pick and choose ---


def custom_plan(sent, on=None):
    """The plan a buyer put together from options with a default price
    (`sent`: PLAN_LIMITS keys), for one club, at today's prices; or Bad."""
    p = on or prices.load()
    if not p["custom"]["active"]:
        raise common.Bad("Pick-and-choose bundles aren't sold any more. Pick another bundle.")
    limits = {**_limits({"limits": {**(sent if isinstance(sent, dict) else {}), "integrations": []}}), "clubs": 1, "clubs_min": 0}
    for key in prices.COUNTS:
        if not prices.priced(p, key):
            limits[key] = 0  # not sold by amount: no limit
    found, missing = prices.parts(limits, p)
    missing = [k for k in missing if k not in prices.COUNTS or prices.priced(p, k)]
    if missing:
        key = missing[0]
        if key in prices.COUNTS:
            amount = "without a limit" if not limits[key] else "by amount"
            raise common.Bad(f"{prices.LABELS[key]} aren't sold {amount} now: pick another amount." if key == "families"
                             else f"{prices.LABELS[key]} isn't sold {amount} now: pick another amount.")
        raise common.Bad(f"{prices.LABELS.get(key, key)} isn't sold on its own now: leave it out or pick a preset bundle.")
    cents = sum(line["cents"] for line in found)
    if cents < 100:
        raise common.Bad("Pick something: the smallest bundle is $1.")
    if cents > common.MAX_CENTS:
        raise common.Bad("That's over $100,000 a year. Contact Team Manager.")
    return {"plan_id": CUSTOM, "name": CUSTOM_NAME, "description": "", "price_cents": cents, "approval": p["custom"]["approval"], "limits": limits}


def custom_now(limits):
    """A club's own pick-and-choose bundle at today's prices, or None: not
    sold like that any more."""
    try:
        return custom_plan(limits)
    except common.Bad:
        return None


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


def get(plan_id):
    if not plan_id or plan_id == prices.ROW:
        return None
    return db.club_plans.get_item(Key={"plan_id": str(plan_id)}).get("Item")


def overview():
    rows, today = _purchases(), common.club_today({})
    sold, taken = _sales(rows), _taken(rows)

    def shown(p):
        most, n = int(p.get("max_sold") or 0), taken.get(p["plan_id"], 0)
        full = bool(most) and n >= most
        return {**p, "sold": sold.get(p["plan_id"], 0), "taken": n, "sold_out": full, "on_sale": on_sale(p, today) and not full}

    return {"plans": [shown(p) for p in _all()], "prices": prices.load(), "custom_sold": taken.get(CUSTOM, 0), "integrations": common.INTEGRATIONS, "own_domain_choices": common.OWN_DOMAIN,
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


def snapshot(plan):
    """What a purchase (and then the club) keeps of its plan."""
    return {"plan_id": plan["plan_id"], "name": plan["name"], "limits": common.current_limits(plan["limits"])}
