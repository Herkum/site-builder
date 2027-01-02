"""Platform Admin only parts of codes (the rest: common/backend/codes.py)."""
# COPY of these definitions in backend/functions/sites/codes.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import common
from botocore.exceptions import ClientError
from common import db
from codes import APPLIES, CODE_RE, FIELDS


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
