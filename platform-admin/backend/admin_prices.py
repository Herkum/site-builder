"""Platform Admin only parts of prices (the rest: common/backend/prices.py)."""
# COPY of these definitions in backend/functions/sites/prices.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import common
from common import db
from prices import COUNTS, DOMAINS, FEATURES, LABELS, ROW, empty, load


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
    db.club_plans.put_item(Item={"plan_id": ROW, **clean, "updated_at": common.now_ms(), "updated_by": actor})
    return load()
