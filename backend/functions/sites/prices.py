import common
from common import db

# Default prices (Platform › Default prices; decided and built 2026-12-30):
# what each option costs for one club for a year, on its own. Two uses:
# - the baseline every bundle is compared with (a bundle of only the Website,
#   at $20 here, is worth $20 at default prices); the screen works it out
#   (priceParts in buying.js, the same sums as `parts` below);
# - what a pick-and-choose bundle costs (plans.custom_plan). An option with no
#   price (None) isn't offered there; 0 is offered free.
# One row in ClubPlans under ROW, which plans.py never lists as a plan.

ROW = "_prices"
# Photo albums have no price of their own: only their space is charged
# (storage_gb, per 100 GB; decided 2026-12-30).
FEATURES = ("site_builder", "store")
# Families and album space: one price for this fixed amount, rounded up;
# never unlimited (decided 2026-12-30). "per" and "unlimited" stay in the row
# so the screens' sums read them as before.
COUNTS = {"families": 25, "storage_gb": 100}
LABELS = {
    "base": "Club communications (teams, registration, billing, messages)", "site_builder": "Website", "store": "Store",
    "storage_gb": "Photo albums space", "families": "Families", "own_domain": "Migrate domain name",
    "register_domain": "Purchase domain name",
}
# A club's own domain, two yearly prices (decided 2026-12-30): "Migrate domain
# name" (own_domain: connect one the club owns; covers a Route 53 zone and a
# CloudFront tenant) and "Purchase domain name" (register_domain: one we
# register through Route 53 Domains; also covers its registration fee, up to
# $30 a year, domain_buy.py). A plan's own_domain "either" takes both.
DOMAINS = ("own_domain", "register_domain")
DOMAIN_WAYS = {"own_domain": ("connect", "either"), "register_domain": ("register", "either")}


def empty():
    """Nothing priced, pick and choose off."""
    return {
        "base": None, **{k: None for k in FEATURES},
        **{k: {"per": per, "cents": None, "unlimited": None} for k, per in COUNTS.items()},
        "own_domain": None,
        "register_domain": None,
        "integrations": {k: None for k in common.INTEGRATIONS},
        "custom": {"active": False, "approval": False},
    }


def load():
    row = db.club_plans.get_item(Key={"plan_id": ROW}).get("Item") or {}
    out = empty()
    for key, blank in out.items():
        saved = row.get(key)
        old = row.get("own_domain")
        if key in DOMAINS and isinstance(old, dict):  # saved per way before one price
            saved = old.get("connect" if key == "own_domain" else "register")
            saved = saved if saved is not None else old.get("either")
        if isinstance(blank, dict):
            out[key] = {k: (saved or {}).get(k, v) for k, v in blank.items()}
        elif saved is not None:
            out[key] = saved
    for key, per in COUNTS.items():  # a fixed amount, never unlimited, whatever was saved before
        out[key] = {**out[key], "per": per, "unlimited": None}
    return {**out, "updated_at": row.get("updated_at"), "updated_by": row.get("updated_by", "")}


def _cents(value, what):
    """Cents, or None: not sold on its own."""
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= common.MAX_CENTS:
        raise common.Bad(f"{what}: a price from $0 to $100,000, or empty.")
    return value


def _part(body, key):
    return body.get(key) if isinstance(body.get(key), dict) else {}


def save(body, actor):
    clean = {key: _cents(body.get(key), LABELS[key]) for key in ("base", *FEATURES, *DOMAINS)}
    for key in COUNTS:
        sent = _part(body, key)
        clean[key] = {"per": COUNTS[key], "cents": _cents(sent.get("cents"), LABELS[key]), "unlimited": None}
    blank = empty()
    for key in ("integrations",):
        sent = _part(body, key)
        clean[key] = {k: _cents(sent.get(k), LABELS.get(key) or "Integrations") for k in blank[key]}
    custom = _part(body, "custom")
    clean["custom"] = {"active": custom.get("active") is True, "approval": custom.get("approval") is True}
    if clean["custom"]["active"] and not any(_sold(clean)):
        raise common.Bad("Price at least one option before turning on pick and choose.")
    db.club_plans.put_item(Item={"plan_id": ROW, **clean, "updated_at": common.now_ms(), "updated_by": actor})
    return load()


def _sold(p):
    """Each price that's set, over $0 (what a pick-and-choose bundle can add)."""
    yield from (p[k] for k in (*FEATURES, *DOMAINS) if p[k])
    for key in COUNTS:
        yield from (p[key][k] for k in ("cents", "unlimited") if p[key][k])


def lowest(p):
    """The least a pick-and-choose bundle can cost (GET /plans' from_cents
    when no bundle is on sale; never 0, which means clubs are free)."""
    return max(100, int(p["base"] or 0) + int(min(_sold(p), default=0)))


def priced(p, key):
    """Whether a count (families, album space) is sold by amount at all. When
    it isn't, a pick-and-choose bundle has no limit on it."""
    return p[key]["cents"] is not None or p[key]["unlimited"] is not None


def parts(limits, p):
    """What `limits` (a plan's) cost one club for a year at default prices:
    ([{key, cents}], [keys with no default price])."""
    found, missing = [], []

    def add(key, cents):
        if cents is None:
            missing.append(key)
        else:
            found.append({"key": key, "cents": int(cents)})

    if p["base"] is not None:
        add("base", p["base"])
    for key in FEATURES:
        if limits.get(key):
            add(key, p[key])
    for key in COUNTS:
        if key == "storage_gb" and not limits.get("albums"):
            continue
        n = int(limits.get(key) or 0)
        price = p[key]
        add(key, price["unlimited"] if not n else None if price["cents"] is None else -(-n // int(price["per"])) * int(price["cents"]))
    # Data retention isn't priced (taken off 2026-12-30): clubs manage their albums.
    for key in DOMAINS:
        if limits.get("own_domain") in DOMAIN_WAYS[key]:
            add(key, p[key])
    for key in limits.get("integrations") or []:
        add(f"integrations.{key}", p["integrations"].get(key))
    return found, missing
