# COPY of backend/functions/sites/settings.py; the platform Lambda runs this one (since
# 2027-01-01). Change both until step 6 deletes the original; tests/test_drift.py compares them.
import os
from datetime import date, timedelta

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import addons
import common
import domain_buy
import plans
import purchases
from common import db

# A Platform Admin changing a club's settings by hand (Platform › Management,
# open a club; decided and built 2026-12-30): its name, what its plan
# includes, and what it's paid through. For putting something right, not for
# selling: no purchase is made and nothing is charged. So it's hard to do by
# mistake: a reason, the club's name typed out, and what the person saw
# (`seen`), refused if the club changed since. Every change is logged with its
# old and new values (common.log_platform) and its Club Managers are emailed.

LOG_SHOWN = 100
MAX_YEARS = 5
KEEPS = ("clubs", "clubs_min", "integrations")  # the purchase's, never set by hand
WORDS = {"site_builder": "Website", "store": "Store", "albums": "Photo albums", "families": "Families", "storage_gb": "Album space (GB)",
         "own_domain": "Own domain"}


def current(site):
    """What the form starts from, and `seen` sends back."""
    plan = site.get("plan") or {}
    limits = common.current_limits({**common.PLAN_LIMITS, **(plan.get("limits") or {})})
    return {"name": site.get("name", ""), "paid_through": site.get("paid_through", ""), "plan_id": plan.get("plan_id", ""),
            "plan_name": plan.get("name", ""), "limits": {**{k: limits[k] for k in WORDS}, "own_domain": limits["own_domain"] or ""}}


def _say(key, value):
    if key in ("families", "storage_gb"):
        return f"{int(value):,}" if int(value or 0) else "No limit"
    if key == "own_domain":
        return common.OWN_DOMAIN.get(value or "", str(value))
    return ("Yes" if value else "No") if isinstance(value, bool) else str(value)


def _wanted(site, now, sent):
    """The settings asked for, checked: {name?, paid_through?, plan?}."""
    out = {}
    if "name" in sent:
        name = " ".join(str(sent.get("name") or "").split())[:100]
        if not name:
            raise common.Bad("Give the club a name.")
        if name != now["name"]:
            out["name"] = name
    if "paid_through" in sent and str(sent["paid_through"] or "") != now["paid_through"]:
        day, today = str(sent["paid_through"] or ""), date.fromisoformat(common.club_today(site))
        # Never a past day: that would stop the club, and later delete it.
        if not common.valid_date(day) or not today <= date.fromisoformat(day) <= today + timedelta(days=366 * MAX_YEARS):
            raise common.Bad(f"Paid through: a day from today to {MAX_YEARS} years from now. To end a club, cancel its subscription.")
        out["paid_through"] = day
    if "limits" in sent or "plan_id" in sent:
        plan = _wanted_plan(site, now, sent)
        if plan:
            out["plan"] = plan
    return out


def _wanted_plan(site, now, sent):
    stored = site.get("plan") or {}
    had = {**common.PLAN_LIMITS, **(stored.get("limits") or {})}
    asked = sent.get("limits") if isinstance(sent.get("limits"), dict) else {}
    limits = plans._limits({"limits": {**had, **{k: v for k, v in asked.items() if k in WORDS}}})
    limits.update({k: had[k] for k in KEEPS})
    plan_id, name = str(sent.get("plan_id") or now["plan_id"]), now["plan_name"]
    if plan_id != now["plan_id"]:
        if plan_id == plans.CUSTOM:
            name = plans.CUSTOM_NAME
        else:
            preset = plans.get(plan_id)
            if not preset:
                raise common.Bad("Pick a bundle from the list.")
            name = preset["name"]
    same = plan_id == now["plan_id"] and all(limits[k] == now["limits"][k] for k in WORDS)
    if same:
        return None
    return {"plan_id": plan_id or plans.CUSTOM, "name": name or plans.CUSTOM_NAME, "limits": limits}


def _changes(now, want):
    lines = []
    if "name" in want:
        lines.append({"what": "Name", "before": now["name"], "after": want["name"]})
    if "paid_through" in want:
        lines.append({"what": "Paid through", "before": now["paid_through"] or "Never paid for", "after": want["paid_through"]})
    if "plan" in want:
        if want["plan"]["name"] != now["plan_name"]:
            lines.append({"what": "Bundle", "before": now["plan_name"] or "None (no limits)", "after": want["plan"]["name"]})
        lines += [{"what": label, "before": _say(k, now["limits"][k]), "after": _say(k, want["plan"]["limits"][k])}
                  for k, label in WORDS.items() if want["plan"]["limits"][k] != now["limits"][k]]
    return lines


def change(site, body, actor):
    """`changes` {name, paid_through, plan_id, limits}, `seen` (current()),
    `reason`, `confirm` (the club's name). A bundle's clubs share their plan
    and paid year, so those change on all of them. The clubs' names changed."""
    now = current(site)
    reason = " ".join(str(body.get("reason") or "").split())[:500]
    if not reason:
        raise common.Bad("Say why (it's logged, and the Club Managers are told).")
    if not common.same_name(body.get("confirm"), now["name"]):
        raise common.Bad(f"Type the club's name, {now['name']}, to confirm.")
    seen = body.get("seen") if isinstance(body.get("seen"), dict) else {}
    if any(seen.get(k) != now[k] for k in ("name", "paid_through", "plan_id", "limits")):
        raise common.Conflict(f"{now['name']} changed since you opened it. Reload the page and look again.")
    want = _wanted(site, now, body.get("changes") if isinstance(body.get("changes"), dict) else {})
    if not want:
        raise common.Bad("Nothing changed.")
    bundle = purchases._bundle_of(site)
    together = [c for c in (purchases._bundle_clubs(bundle) if bundle else []) if c["site_id"] != site["site_id"]]
    shared = {k: want[k] for k in ("plan", "paid_through") if k in want}
    saves = [(site, want, now, reason)] + [(club, shared, current(club), f"{reason} (changed with {now['name']}: one bundle)")
                                           for club in (together if shared else [])]
    # One transaction: a bundle's clubs all change, or none do (one paid for
    # meanwhile refuses the lot), and the bundle row with them.
    actions = [{"Update": {"TableName": os.environ["SITES_TABLE_NAME"], **_update(club, changes, actor)}} for club, changes, _, _ in saves]
    if bundle and "plan" in shared:  # what adding clubs prices from
        actions.append({"Update": {"TableName": os.environ["CLUB_PURCHASES_TABLE_NAME"],
                                   "Key": {"email": bundle["email"], "purchase_id": bundle["purchase_id"]},
                                   "UpdateExpression": "SET #plan = :plan", "ExpressionAttributeNames": {"#plan": "plan"},
                                   "ExpressionAttributeValues": {":plan": shared["plan"]}}})
    try:
        db.client.transact_write_items(TransactItems=actions)
    except ClientError as e:
        if e.response["Error"]["Code"] not in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            raise
        names = site.get("name") if len(saves) == 1 else f"A club of {now['name']}'s bundle"
        raise common.Conflict(f"{names} was just paid for. Reload the page and look again.") from None
    for club, changes, before, why in saves:
        lines = _changes(before, changes)
        common.log_platform(club["site_id"], actor, "settings", why, lines, club=club.get("name", ""))
        _after(club, changes)
        _tell(club, lines, reason)


def _update(site, want, actor):
    """The club's update, only over the paid year it had when opened (not over
    a payment that landed meanwhile)."""
    sets, removes, at = dict(want), [], common.now_ms()
    if "name" in want:  # Club Info open in an editor sees it changed
        sets.update(info_updated_at=at, info_updated_by=actor)
    if "plan" in want:
        removes.append("plan_cleanup")
    if "paid_through" in want:
        removes += ["stopped_at", "notices"]
    sets["updated_at"] = at
    was = site.get("paid_through")
    return {"Key": {"site_id": site["site_id"]},
            "UpdateExpression": "SET " + ", ".join(f"#{k} = :{k}" for k in sets) + (f" REMOVE {', '.join(removes)}" if removes else ""),
            "ConditionExpression": "paid_through = :was" if was else "attribute_not_exists(paid_through)",
            "ExpressionAttributeNames": {f"#{k}": k for k in sets},
            "ExpressionAttributeValues": {**{f":{k}": v for k, v in sets.items()}, **({":was": was} if was else {})}}


def _after(site, want):
    """What follows a saved change: add-ons, a stopped club back on, the pages."""
    if "paid_through" in want:  # its add-ons run to the end of the same year
        addons.renew({"addons": [{"site_id": site["site_id"], "key": a["key"]} for a in addons.on_club(site)]}, want["paid_through"])
        if site.get("stopped_at"):  # was stopped: on again, as a renewal does (purchases._finish)
            domain_buy.set_renewing(site, True)  # its registered domains renew again
            name = site.get("name") or "Your club"
            common.send_email(common.club_staff_emails(site["site_id"], {"admin"}), f"{name} is back on",
                              f"{name} is back on: everyone can sign in again. Publish the website from the Web Builder to put it back online.\n\n"
                              f"{common.app_link('#/')}", site=site)
    if "name" in want or "plan" in want:
        common.refresh_site(site["site_id"])


def _tell(site, lines, reason):
    text = "\n".join(f"- {line['what']}: {line['before']} -> {line['after']}" for line in lines)
    name = site.get("name") or "Your club"
    common.send_email(common.club_staff_emails(site["site_id"], {"club_manager"}), f"Team Manager changed {name}'s settings",
                      f"Team Manager changed {name}'s settings:\n{text}\n\nReason: {reason}\n\nReply to this email if that's a surprise.\n\n"
                      f"{common.app_link('#/manager')}", site=site)


def log(site_id):
    """Everything Platform Admins did to the club, newest first."""
    rows = db.audit.query(KeyConditionExpression=Key("site_id").eq(site_id + common.PLATFORM_LOG), ScanIndexForward=False,
                          Limit=LOG_SHOWN).get("Items", [])
    return [{k: r.get(k) for k in ("at", "actor", "action", "reason", "changes")} for r in rows]
