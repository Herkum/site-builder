import uuid

from botocore.exceptions import ClientError

import codes
import common
from common import db

# Add-ons (Platform › Add-ons; decided and built 2026-12-29): fixed extras a
# club buys on top of its plan, such as more album space. Each has a yearly
# price and what it adds (common.ADDON_ADDS: GB of album space, families,
# teams). A club's Club Managers buy one for the rest of its paid year
# (purchases.py, kind "addon": the price x the days left / 365, at least $1);
# it renews with the club's year at the price then, while it's still sold.
# The club keeps each on its Sites row (`addons`, keyed by the purchase that
# bought it: {addon_id, name, adds, quantity, through}); common.plan_limits
# adds the live ones to the plan's limits. Turned off, never deleted.

FIELDS = ("addon_id", "name", "description", "price_cents", "active", "approval", "adds",
          "created_at", "created_by", "updated_at", "updated_by")
MAX_ADDONS = 50
MAX_QUANTITY = 20
MAX_ADD = {"storage_gb": 10_000, "families": 100_000, "teams": 1000}


def _count(value, what, most):
    text = str(value if value is not None else "").strip() or "0"
    if not text.isdigit() or int(text) > most:
        raise common.Bad(f"{what}: a whole number from 0 to {most:,}.")
    return int(text)


def _clean(body):
    name = " ".join(str(body.get("name") or "").split())[:60]
    if not name:
        raise common.Bad("Give the add-on a name.")
    price = body.get("price_cents")
    if not isinstance(price, int) or isinstance(price, bool) or not 100 <= price <= common.MAX_CENTS:
        raise common.Bad("Price: $1 to $100,000 a year.")
    sent = body.get("adds") if isinstance(body.get("adds"), dict) else {}
    adds = {k: n for k, n in ((k, _count(sent.get(k), label[:1].upper() + label[1:], MAX_ADD[k])) for k, label in common.ADDON_ADDS.items()) if n}
    if not adds:
        raise common.Bad("Say what it adds: album space, families or teams.")
    return {"name": name, "description": str(body.get("description") or "").strip()[:500], "price_cents": price,
            "active": body.get("active") is True, "approval": body.get("approval") is True, "adds": adds}


def _view(row):
    return {k: row[k] for k in FIELDS if k in row}


def _rows():
    kwargs = {}
    while True:
        page = db.club_addons.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def all_addons():
    return sorted((_view(r) for r in _rows()), key=lambda a: (int(a["price_cents"]), a["name"].lower()))


def offered():
    return [a for a in all_addons() if a.get("active")]


def get(addon_id):
    return db.club_addons.get_item(Key={"addon_id": str(addon_id or "")}).get("Item") if addon_id else None


def overview():
    return {"addons": all_addons(), "adds": common.ADDON_ADDS}


def create(body, actor):
    if len(list(_rows())) >= MAX_ADDONS:
        raise common.Bad(f"Up to {MAX_ADDONS} add-ons. Turn off one you don't sell instead of adding another.")
    now = common.now_ms()
    row = {"addon_id": uuid.uuid4().hex[:12], **_clean(body), "created_at": now, "created_by": actor, "updated_at": now, "updated_by": actor}
    db.club_addons.put_item(Item=row)
    return _view(row)


def update(addon_id, body, actor):
    row = get(addon_id)
    if not row:
        raise common.NotFound()
    row.update(_clean(body), updated_at=common.now_ms(), updated_by=actor)
    db.club_addons.put_item(Item=row)
    return _view(row)


def snapshot(addon):
    return {"addon_id": addon["addon_id"], "name": addon["name"], "adds": addon["adds"]}


# --- On a club ---


def useful(addon, site):
    """Whether it adds to something the club's plan limits (a count of 0 is
    already no limit; album space needs albums)."""
    limits = common.plan_limits(site)
    return any(int(limits.get(k) or 0) and (k != "storage_gb" or limits.get("albums", True)) for k in addon["adds"])


def rest_of_year(addon, quantity, days_left):
    """Cents for `quantity` of it for the rest of the paid year."""
    return max(codes.MIN_CENTS, round(int(addon["price_cents"]) * int(quantity) * max(days_left, 0) / 365))


def on_club(site):
    """The club's live add-ons, with their keys: [{key, ...}]."""
    found, through = site.get("addons"), str(site.get("paid_through") or "")
    if not isinstance(found, dict) or not through:
        return []
    return [{"key": k, **a} for k, a in sorted(found.items(), key=lambda kv: str(kv[1].get("name")))
            if isinstance(a, dict) and str(a.get("through") or "") >= through]


def renewal_lines(clubs, sold=None):
    """What renewing these clubs takes along: each live add-on still sold, at
    today's yearly price. [{site_id, key, addon_id, name, quantity, cents}]"""
    sold = {a["addon_id"]: a for a in (offered() if sold is None else sold)}
    lines = []
    for club in clubs:
        for addon in on_club(club):
            now = sold.get(addon.get("addon_id"))
            if now:
                quantity = int(addon.get("quantity") or 1)
                lines.append({"site_id": club["site_id"], "key": addon["key"], "addon_id": now["addon_id"], "name": now["name"],
                              "quantity": quantity, "cents": int(now["price_cents"]) * quantity})
    return lines


def _ensure_map(site_id):
    db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET addons = if_not_exists(addons, :empty)",
                         ExpressionAttributeValues={":empty": {}})


def add_to_club(row):
    """A paid add-on goes on the club, once (keyed by its purchase)."""
    _ensure_map(row["site_id"])
    item = {**row["addon"], "quantity": int(row.get("quantity") or 1), "through": row["through"], "purchase_id": row["purchase_id"]}
    db.sites.update_item(Key={"site_id": row["site_id"]}, UpdateExpression="SET addons.#k = :a",
                         ExpressionAttributeNames={"#k": row["purchase_id"]}, ExpressionAttributeValues={":a": item})


def renew(row, through):
    """A renewal paid: each add-on it took along covers the new year too."""
    for line in row.get("addons") or []:
        try:
            db.sites.update_item(Key={"site_id": line["site_id"]}, UpdateExpression="SET addons.#k.#t = :t",
                                 ConditionExpression="attribute_exists(addons.#k)",
                                 ExpressionAttributeNames={"#k": line["key"], "#t": "through"}, ExpressionAttributeValues={":t": through})
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


def remove_from_club(row):
    """A refunded add-on comes off the club."""
    try:
        db.sites.update_item(Key={"site_id": row["site_id"]}, UpdateExpression="REMOVE addons.#k",
                             ConditionExpression="attribute_exists(addons.#k)", ExpressionAttributeNames={"#k": row["purchase_id"]})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def what_text(row):
    """"2 × More album space (+10 GB of album space)"."""
    adds = ", ".join(f"+{int(n) * int(row.get('quantity') or 1):,} {common.ADDON_ADDS[k]}" for k, n in row["addon"]["adds"].items())
    return f"{int(row.get('quantity') or 1)} × {row['addon']['name']} ({adds})"
