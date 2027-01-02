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


def _rows():
    kwargs = {}
    while True:
        page = db.club_codes.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _view(row):
    return {k: row[k] for k in FIELDS if k in row}


def overview():
    return {"codes": sorted((_view(r) for r in _rows()), key=lambda c: -int(c.get("created_at") or 0)), "applies": list(APPLIES)}


def _whole(value, what, low, high):
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise common.Bad(f"{what}: {low:,} to {high:,}.")
    return value


def _clean(body, plan_ids, addon_ids):
    email = common.lower(body.get("email"))
    if email and (not common.EMAIL_RE.match(email) or len(email) > 254):
        raise common.Bad("Enter the email of the person who may use it, or leave it empty for anyone.")
    kind = body.get("kind")
    if kind not in ("percent", "amount"):
        raise common.Bad("Pick percent or amount off.")
    starts, ends = str(body.get("starts") or ""), str(body.get("ends") or "")
    if not (common.valid_date(starts) and common.valid_date(ends)):
        raise common.Bad("Give the first and last day it can be used.")
    if ends < starts:
        raise common.Bad("The last day is before the first.")
    picked = body.get("plan_ids") or []
    if not isinstance(picked, list) or any(p not in plan_ids for p in picked):
        raise common.Bad("Pick bundles from the list.")
    extras = body.get("addon_ids") or []
    if not isinstance(extras, list) or any(a not in addon_ids for a in extras):
        raise common.Bad("Pick add-ons from the list.")
    applies = body.get("applies") or "both"
    if applies not in APPLIES:
        raise common.Bad("Pick what it works on.")
    max_uses = _whole(body.get("max_uses", 1), "Uses (0: no limit)", 0, 1000)
    if not email and not max_uses:
        raise common.Bad("A code anyone can use needs a number of uses (1 to 1,000).")
    return {
        "email": email,
        "kind": kind,
        **({"percent": _whole(body.get("percent"), "Percent off", 1, 100)} if kind == "percent"
           else {"amount_cents": _whole(body.get("amount_cents"), "Amount off (cents)", 100, common.MAX_CENTS)}),
        "starts": starts,
        "ends": ends,
        "plan_ids": sorted(set(picked)),
        "addon_ids": sorted(set(extras)),
        "applies": applies,
        "max_uses": max_uses,
        "active": body.get("active") is True,
        "note": " ".join(str(body.get("note") or "").split())[:200],
    }


def create(body, actor, plan_ids, addon_ids=()):
    code = str(body.get("code") or "").strip().upper()
    if not CODE_RE.match(code):
        raise common.Bad("Codes are 3-30 letters, numbers and dashes.")
    now = common.now_ms()
    row = {"code": code, **_clean(body, plan_ids, addon_ids), "uses": 0, "created_at": now, "created_by": actor, "updated_at": now, "updated_by": actor}
    try:
        db.club_codes.put_item(Item=row, ConditionExpression="attribute_not_exists(code)")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise common.Conflict(f"There's already a code {code}.") from None
        raise
    return _view(row)


def update(code, body, actor, plan_ids, addon_ids=()):
    row = db.club_codes.get_item(Key={"code": str(code or "").upper()}).get("Item")
    if not row:
        raise common.NotFound()
    if set(body) == {"active"}:  # the Disable / Enable button: nothing else changes
        if not isinstance(body["active"], bool):
            raise common.Bad("Enable or disable it.")
        row["active"] = body["active"]
    else:
        clean = _clean(body, plan_ids, addon_ids)
        for key in ("percent", "amount_cents"):
            row.pop(key, None)
        row.update(clean)
    row.update(updated_at=common.now_ms(), updated_by=actor)
    db.club_codes.put_item(Item=row)
    return _view(row)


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


def state(code):
    """A code as Platform › Management shows it beside a club's purchase: still
    usable today, or why not."""
    row = db.club_codes.get_item(Key={"code": code}).get("Item")
    if not row:
        return {"code": code, "state": "gone"}
    today = common.club_today({})
    full = bool(int(row.get("max_uses") or 0)) and int(row.get("uses") or 0) >= int(row["max_uses"])
    word = ("off" if not row.get("active") else "used up" if full else "not started" if today < row["starts"]
            else "ended" if today > row["ends"] else "active")
    return {"code": code, "state": word, "email": row.get("email", ""), "starts": row.get("starts", ""), "ends": row.get("ends", ""),
            "uses": int(row.get("uses") or 0), "max_uses": int(row.get("max_uses") or 0)}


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
