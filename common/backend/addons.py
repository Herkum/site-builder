# COPY of backend/functions/sites/addons.py, which the app still uses: change
# both until the switch-over (common/README.md); tests/test_drift.py compares them.
# Left out, Platform Admin only (platform-admin/architecture.md): ids, overview.
from botocore.exceptions import ClientError

import codes
import common
import prices
from common import db

# Extra items (decided 2026-12-30; they replace Platform › Add-ons): what a
# paid club's Club Managers buy on top of their plan, priced from Platform ›
# Default prices (prices.py), so there's nothing to set up by hand. Each is a
# feature the plan leaves out (common.ADDON_FEATURES: kept as 1 in `adds`) or
# one more block of a count (common.ADDON_ADDS: 25 families, 100 GB of photo
# album space); an option with no default price, or a free one, isn't sold.
# Bought for the rest of the club's paid year (purchases.py, kind "addon":
# the price x the days left / 365, at least $1); renewing takes it along at
# the default price then. The club keeps each on its Sites row (`addons`,
# keyed by the purchase that bought it: {addon_id, name, adds, quantity,
# through}); common.plan_limits adds the live ones to the plan's limits.
# Add-ons bought before (ClubAddons rows) stay on their clubs until their
# year ends; they aren't sold or renewed any more.

MAX_QUANTITY = 20
ITEM = "item-"  # an item's addon_id: "item-<option>"
# Purchase domain name: always listed (decided 2026-12-30). The buyer searches
# for a name; it costs Route 53's yearly fee for that name (domain_buy.for_sale)
# plus the default price, if any, for the rest of the year; paying registers it.
DOMAIN = ITEM + "register_domain"


def _items_from(p):
    """[(option, name, description, cents, adds)] for every option sold on its own."""
    families, space = prices.COUNTS["families"], prices.COUNTS["storage_gb"]
    return [
        ("site_builder", "Website", "A public website, built with Web Builder.", p["site_builder"], {"site_builder": 1}),
        ("store", "Store", "Sell items on the website.", p["store"], {"store": 1}),
        ("families", f"{families} more families", f"Room for {families} more families.", p["families"]["cents"], {"families": families}),
        ("storage_gb", f"{space} GB more photo album space", f"{space} GB more for website and team photo albums.", p["storage_gb"]["cents"],
         {"storage_gb": space, "albums": 1}),
        ("own_domain", "Migrate domain name", "The website on a domain the club already owns.", p["own_domain"], {"own_domain": 1}),
        ("register_domain", "Purchase domain name", "A new domain we register for the club through Route 53, its yearly fee included.",
         p["register_domain"] or 0, {"register_domain": 1}),
    ]


def offered(p=None):
    """The items on sale now, at their default prices."""
    p = prices.load() if p is None else p
    return [{"addon_id": ITEM + key, "name": name, "description": text, "price_cents": int(cents), "active": True, "approval": False, "adds": adds,
             **({"domain": True} if ITEM + key == DOMAIN else {})}
            for key, name, text, cents, adds in _items_from(p) if cents or ITEM + key == DOMAIN]


def get(addon_id):
    return next((a for a in offered() if a["addon_id"] == str(addon_id or "")), None)


def benefits(addon):
    """Ignore retired benefits without changing receipts or stored purchases."""
    return {k: n for k, n in (addon.get("adds") or {}).items() if (k in common.ADDON_ADDS or k in common.ADDON_FEATURES) and n}


def snapshot(addon):
    return {"addon_id": addon["addon_id"], "name": addon["name"], "adds": addon["adds"]}


# --- On a club ---


def helps(adds, limits, given=()):
    """Whether `adds` gives a club on `limits` anything: a feature they leave
    out, or more of a count they limit (0 is already no limit; album space
    needs albums, theirs or `given` by another add-on). Same as addonHelps in
    buying.js."""
    if any(adds.get(k) and not limits.get(k, True) for k in ("site_builder", "store", "albums")):
        return True
    if common.domain_with(limits.get("own_domain"), adds) != common.domain_with(limits.get("own_domain"), {}):
        return True
    if adds.get("families") and int(limits.get("families") or 0):
        return True
    if not adds.get("storage_gb"):
        return False
    return bool(int(limits.get("storage_gb") or 0)) if limits.get("albums", True) else "albums" in given


def useful(addon, site):
    """Whether it adds anything to what the club has now."""
    return helps(addon["adds"], common.plan_limits(site))


def one_is_enough(addon):
    """Only features: a second one adds nothing."""
    return not any(k in common.ADDON_ADDS for k in addon["adds"])


def rest_of_year(addon, quantity, days_left):
    """Cents for `quantity` of it for the rest of the paid year."""
    if not int(addon["price_cents"]):  # Purchase domain name with no default price: only the name's fee
        return 0
    return max(codes.MIN_CENTS, round(int(addon["price_cents"]) * int(quantity) * max(days_left, 0) / 365))


def on_club(site):
    """The club's live add-ons, with their keys: [{key, ...}]."""
    found, through = site.get("addons"), str(site.get("paid_through") or "")
    if not isinstance(found, dict) or not through:
        return []
    live = [{"key": k, **a, "adds": benefits(a)} for k, a in found.items()
            if isinstance(a, dict) and str(a.get("through") or "") >= through]
    return sorted((a for a in live if a["adds"]), key=lambda a: str(a.get("name")))


def renewal_lines(clubs, sold=None, limits=None):
    """What renewing these clubs takes along: each live add-on still sold, at
    today's yearly price. `limits` (the plan renewed on): leaves out those
    that plan already covers, so nobody pays twice.
    [{site_id, key, addon_id, name, adds, quantity, cents}]"""
    sold = {a["addon_id"]: a for a in (offered() if sold is None else sold)}
    lines = []
    for club in clubs:
        live = on_club(club)
        given = {k for a in live if a.get("addon_id") in sold for k in a["adds"]}
        for addon in live:
            now = sold.get(addon.get("addon_id"))
            if now and (limits is None or helps(addon["adds"], limits, given)):
                quantity = int(addon.get("quantity") or 1)
                lines.append({"site_id": club["site_id"], "key": addon["key"], "addon_id": now["addon_id"], "name": now["name"], "adds": addon["adds"],
                              # a registered name: its yearly fee too (Route 53 renews it)
                              "quantity": quantity, "cents": int(now["price_cents"]) * quantity + int(addon.get("domain_cents") or 0)})
    return lines


def obsolete_renewal(row):
    """Older checkout totals may still include a retired add-on."""
    sites = {}
    for line in row.get("addons") or []:
        sid = line["site_id"]
        if sid not in sites:
            sites[sid] = db.sites.get_item(Key={"site_id": sid}).get("Item") or {}
        original = (sites[sid].get("addons") or {}).get(line["key"])
        if not original or not benefits(original):
            return True
    return False


def _ensure_map(site_id):
    db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET addons = if_not_exists(addons, :empty)",
                         ExpressionAttributeValues={":empty": {}})


def add_to_club(row):
    """A paid add-on goes on the club, once (keyed by its purchase)."""
    _ensure_map(row["site_id"])
    item = {**row["addon"], "quantity": int(row.get("quantity") or 1), "through": row["through"], "purchase_id": row["purchase_id"],
            **({"domain_name": row["domain_name"], "domain_cents": int(row["domain"]["cents"])} if row.get("domain_name") else {})}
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
    adds = ", ".join(common.ADDON_FEATURES.get(k) or f"+{int(n) * int(row.get('quantity') or 1):,} {common.ADDON_ADDS.get(k, k)}"
                     for k, n in row["addon"]["adds"].items())
    return f"{int(row.get('quantity') or 1)} × {row['addon']['name']} ({adds})"
