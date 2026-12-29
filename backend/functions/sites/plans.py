import uuid

import common
from common import db

# Plans a club is bought on (Platform › Plans; docs/architecture.md, "Buying a
# club"): a name, a yearly price, and what the club gets (common.PLAN_LIMITS).
# A purchase copies the plan as it is then; paying puts that copy on the club
# (Sites `plan`), so changing a plan reaches its clubs when they renew, at the
# new price. A plan is on sale while `active` and between `starts` and `ends`
# (either may be empty; Pacific days, both included). One never bought can be
# deleted; one that was can only be disabled (`active` false).

FIELDS = ("plan_id", "name", "description", "price_cents", "active", "approval", "order", "limits", "starts", "ends",
          "created_at", "created_by", "updated_at", "updated_by")
MAX_COUNT = 100_000


def _count(value, what, most=MAX_COUNT):
    """A whole number 0..most (0 = no limit)."""
    text = str(value if value is not None else "").strip() or "0"
    if not text.isdigit() or int(text) > most:
        raise common.Bad(f"{what}: a whole number from 0 (no limit) to {most:,}.")
    return int(text)


def _limits(body):
    sent = body.get("limits") if isinstance(body.get("limits"), dict) else {}
    retention = _count(sent.get("retention_days", common.PLAN_LIMITS["retention_days"]), "Keep albums and messages")
    if retention not in common.RETENTION_CHOICES:
        raise common.Bad("Keep albums and messages: pick one of the choices.")
    integrations = sent.get("integrations") or []
    if not isinstance(integrations, list) or any(i not in common.INTEGRATIONS for i in integrations):
        raise common.Bad("Pick integrations from the list.")
    albums = sent.get("albums") is True
    return {
        "site_builder": sent.get("site_builder") is True,
        "families": _count(sent.get("families"), "Families"),
        "teams": _count(sent.get("teams"), "Teams", 1000),
        "store": sent.get("store") is True,
        "albums": albums,
        "storage_gb": _count(sent.get("storage_gb"), "Album space (GB)", 10_000) if albums else 0,
        "retention_days": retention,
        "integrations": sorted(set(integrations)),
        "clubs": _clubs(sent.get("clubs")),
        "clubs_min": _clubs_min(sent.get("clubs_min"), _clubs(sent.get("clubs"))),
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
        "limits": _limits(body),
    }


def _view(row):
    return {k: row[k] for k in FIELDS if k in row}


def _rows():
    kwargs = {}
    while True:
        page = db.club_plans.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _all():
    return sorted((_view(r) for r in _rows()), key=lambda p: (int(p.get("order") or 0), int(p["price_cents"]), p["name"].lower()))


def on_sale(plan, today):
    """Enabled, and between its dates (either may be empty)."""
    return bool(plan.get("active")) and (plan.get("starts") or "") <= today and today <= (plan.get("ends") or "9999-12-31")


def offered():
    """Plans a buyer can pick now, in `order`."""
    today = common.club_today({})
    return [p for p in _all() if on_sale(p, today)]


def _sales():
    """plan_id -> how many purchases name it: paid, or waiting (approval, or
    an approved one not paid yet). Checkouts that ran out or were declined
    don't count."""
    counts = {}
    kwargs = {}
    while True:
        page = db.club_purchases.scan(**kwargs)
        for row in page.get("Items", []):
            plan_id = (row.get("plan") or {}).get("plan_id")
            live = row.get("status") in ("paid", "pending") or (row.get("status") == "open" and row.get("approved_at"))
            if plan_id and live:
                counts[plan_id] = counts.get(plan_id, 0) + 1
        if "LastEvaluatedKey" not in page:
            return counts
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def delete(plan_id):
    """Only a plan never bought: one that was is disabled instead."""
    if not get(plan_id):
        raise common.NotFound()
    if _sales().get(plan_id):
        raise common.Conflict("This plan has been bought, so it can't be deleted. Disable it instead: clubs on it keep it.")
    db.club_plans.delete_item(Key={"plan_id": plan_id})


def ids():
    return {r["plan_id"] for r in _rows()}


def get(plan_id):
    return db.club_plans.get_item(Key={"plan_id": str(plan_id or "")}).get("Item") if plan_id else None


def overview():
    sold, today = _sales(), common.club_today({})
    return {"plans": [{**p, "sold": sold.get(p["plan_id"], 0), "on_sale": on_sale(p, today)} for p in _all()], "integrations": common.INTEGRATIONS, "own_domain_choices": common.OWN_DOMAIN, "retention_choices": list(common.RETENTION_CHOICES),
            "defaults": common.PLAN_LIMITS}


def create(body, actor):
    if len(list(_rows())) >= common.MAX_PLANS:
        raise common.Bad(f"Up to {common.MAX_PLANS} plans. Turn off one you don't sell instead of adding another.")
    now = common.now_ms()
    # A new plan goes last (Platform › Plans orders them by dragging).
    last = max((int(p.get("order") or 0) for p in _rows()), default=0)
    row = {"plan_id": uuid.uuid4().hex[:12], **_clean(body, {"order": last + 1}), "created_at": now, "created_by": actor, "updated_at": now, "updated_by": actor}
    db.club_plans.put_item(Item=row)
    return _view(row)


def update(plan_id, body, actor):
    row = get(plan_id)
    if not row:
        raise common.NotFound()
    row.update(_clean(body, row), updated_at=common.now_ms(), updated_by=actor)
    db.club_plans.put_item(Item=row)
    return _view(row)


def reorder(body, actor):
    """Platform › Plans, dragged: `plan_ids` in the order buyers see them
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
    return {"plan_id": plan["plan_id"], "name": plan["name"], "limits": plan["limits"]}
