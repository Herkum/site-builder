"""Platform Admin only parts of addons (the rest: common/backend/addons.py)."""
# COPY of these definitions in backend/functions/sites/addons.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import common
from addons import offered


def ids():
    return {a["addon_id"] for a in offered()}


def overview():
    """What discount codes can be for (Platform › Discount codes)."""
    return {"addons": offered(), "adds": common.ADDON_ADDS, "features": common.ADDON_FEATURES}
