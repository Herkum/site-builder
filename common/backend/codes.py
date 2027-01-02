# COPY of backend/functions/sites/codes.py, which the app still uses: change
# both until the switch-over (common/README.md); tests/test_drift.py compares them.
# Left out, Platform Admin only (platform-admin/architecture.md): _clean, _rows, _view, _whole, create, overview, state, update.
import re

from botocore.exceptions import ClientError

import common
from common import db

# Discount codes for buying a club (Platform › Discount codes; docs/architecture.md,
# "Buying a club"; decided 2026-12-28, for anyone and for add-ons since
# 2026-12-30). Each is for one email, or for anyone (no `email`: then its
# uses must be limited), works only between its start and end dates (both
# included, Pacific time), and is typed at checkout: a new club, a renewal,
# an add-on, or some of them (`applies`), on any plan or add-on or only some
# (`plan_ids`, `addon_ids`). Percent or amount off the price, never
# below MIN_CENTS, except 100% off (since 2026-12-30): then there's nothing
# to pay, no card is asked for (purchases._pay), and the club still gets a
# normal plan and a year that ends, unlike a Free set-up. A use is counted
# when the purchase is paid. Turned off, never deleted: purchases name them.

CODE_RE = re.compile(r"^[A-Z0-9-]{3,30}$")
APPLIES = {"both": ("club", "year"), "club": ("club",), "year": ("year",), "addon": ("addon",), "all": ("club", "year", "addon")}
ONLY_FOR = {"both": "bundles (new clubs and renewals)", "club": "new clubs", "year": "renewals", "addon": "add-ons"}
MIN_CENTS = 100
FIELDS = ("code", "email", "kind", "percent", "amount_cents", "starts", "ends", "plan_ids", "addon_ids", "applies", "max_uses", "uses", "active",
          "note", "created_at", "created_by", "updated_at", "updated_by")


def discount(text, email, item, kind, price=None):
    """A code typed at checkout: ({code, cents, list_cents}, None) or
    (None, why it doesn't work). Empty: (None, None). `item`: the plan, or
    the add-on when `kind` is "addon". `price`: the whole
    purchase (a range of clubs: per club x clubs); an amount comes off it."""
    code = str(text or "").strip().upper()
    if not code:
        return None, None
    row = db.club_codes.get_item(Key={"code": code}).get("Item") if CODE_RE.match(code) else None
    today = common.club_today({})
    # Someone else's code reads as unknown: codes aren't for guessing.
    if not row or (row.get("email") and row["email"] != email):
        return None, f"{code} isn't a code for you."
    if not row.get("active") or not row["starts"] <= today <= row["ends"]:
        return None, f"{code} can be used {row['starts']} to {row['ends']}." if row.get("active") else f"{code} is turned off."
    applies = row.get("applies") or "both"
    if kind not in APPLIES[applies]:
        return None, f"{code} is only for {ONLY_FOR[applies]}."
    if kind == "addon":
        if row.get("addon_ids") and item["addon_id"] not in row["addon_ids"]:
            return None, f"{code} doesn't work on {item['name']}."
    elif row.get("plan_ids") and item["plan_id"] not in row["plan_ids"]:
        return None, f"{code} doesn't work on the {item['name']} plan."
    if int(row.get("max_uses") or 0) and int(row.get("uses") or 0) >= int(row["max_uses"]):
        return None, f"{code} has been used up."
    price = int(item["price_cents"] if price is None else price)
    free = row["kind"] == "percent" and int(row["percent"]) == 100
    off = price * int(row["percent"]) // 100 if row["kind"] == "percent" else int(row["amount_cents"])
    off = price if free else max(0, min(off, price - MIN_CENTS))
    return {"code": code, "cents": off, "list_cents": price}, None


def used_up(code):
    """Its last use went to another purchase since this one was started."""
    row = db.club_codes.get_item(Key={"code": code}).get("Item") or {}
    return bool(int(row.get("max_uses") or 0)) and int(row.get("uses") or 0) >= int(row["max_uses"])


def used(code, only_if_left=False):
    """Counts a use (the purchase was paid). Conditional on the count read,
    so two at once both count. `only_if_left`: not past `max_uses` (a free
    purchase takes its use before it goes through, so a code can't be used
    twice at once). True once counted."""
    for _ in range(5):
        row = db.club_codes.get_item(Key={"code": code}).get("Item")
        if not row:
            return False
        if only_if_left and int(row.get("max_uses") or 0) and int(row.get("uses") or 0) >= int(row["max_uses"]):
            return False
        was = int(row.get("uses") or 0)
        try:
            db.club_codes.update_item(Key={"code": code}, UpdateExpression="SET uses = :n", ConditionExpression="uses = :was",
                                      ExpressionAttributeValues={":n": was + 1, ":was": was})
            return True
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return False
