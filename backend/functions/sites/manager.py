import os
from datetime import date, timedelta
from urllib.parse import urlsplit

import boto3
from boto3.dynamodb.conditions import Key

import addons
import common
import domains
import entities
import plans
import purchases
import visits
from common import db

# One club in My Clubs (#/manager/club/<site_id>; decided and built
# 2026-12-29): what its Club Managers need in one place. Its plan, add-ons
# and how much of each limit it uses; every purchase for it; when it renews
# and why; its web address and domain; who its Admins are and every change
# to that; and the website sent elsewhere or put on a maintenance page.
#
# Its Club Managers read it straight from the Staff row (as renewing does),
# so it works while the club is stopped.

ROLE_LOG_SHOWN = 200
MAX_URL = 500
MAX_MESSAGE = 500
OFFLINE_MODES = ("redirect", "maintenance")


def may_manage(email, site):
    """Its Club Managers (not disabled), and Platform Admins."""
    return bool(site) and (email in common.platform_admins() or purchases._manages(email, site))


def _days(day, n):
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def _usage(site):
    limits = common.plan_limits(site)
    s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"]) if common.needs_storage(limits) else None
    return common.usage_levels(limits, common.plan_usage(site, s3))


def _plan(site):
    stored = site.get("plan") or {}
    base = common.current_limits({**common.PLAN_LIMITS, **(stored.get("limits") or {})}) if stored else None
    return {"plan_id": stored.get("plan_id", ""), "name": stored.get("name", ""), "limits": base,
            "with_addons": common.plan_limits(site) if stored else None,
            "addons": [{k: a.get(k) for k in ("key", "addon_id", "name", "adds", "quantity", "through", "purchase_id")} for a in addons.on_club(site)]}


def _history(site, bundle):
    """Every purchase that paid for the club or waits (a bundle's clubs'
    too: their renewals cover it), newest first."""
    sid = site["site_id"]
    found = {}
    for other in {sid, *((bundle or {}).get("bundle_sites") or [])}:
        for row in purchases._for_club(other):
            found[row["purchase_id"]] = row
    if bundle:
        found[bundle["purchase_id"]] = bundle

    def covers(r):
        named = r.get("site_id") == sid or sid in (r.get("bundle_site_ids") or []) or sid in (r.get("bundle_sites") or [])
        return r.get("kind") != "grant" and named and (r.get("status") in ("paid", "pending", "declined")
                                                         or (r.get("status") == "open" and r.get("approved_at")))

    rows = sorted((r for r in found.values() if covers(r)), key=lambda r: -(r.get("paid_at") or r.get("created_at") or 0))
    return [{**purchases._view(r), **({"approved_by": "Team Manager"} if r.get("approved_at") else {})} for r in rows]


def _renewal(site, bundle, clubs, offered):
    """When the club comes up for renewal and what it would take; the
    screen words it (renewalText in manager.js)."""
    through, plan = site.get("paid_through") or "", site.get("plan") or {}
    sold = (plans.custom_now(plan.get("limits") or {}) if plan.get("plan_id") == plans.CUSTOM
            else next((p for p in offered if p["plan_id"] == plan.get("plan_id")), None))
    count = int(bundle.get("bundle_clubs") or 1) if bundle else 1
    lines = addons.renewal_lines(clubs, limits=sold["limits"] if sold else None)
    out = {"status": purchases._status(site), "paid_through": through, "plan": plan.get("name", ""), "plan_on_sale": bool(sold),
           "selling": bool(offered) or bool(purchases.custom_offer()), "payable": purchases._payable(site), "clubs": count,
           "bundle": [c["name"] for c in clubs] if bundle else [], "addons": lines,
           "plan_cents": plans.price_for(sold, count) if sold else None,
           "canceled": (site.get("subscription_canceled") or {}).get("reason", "") if site.get("subscription_canceled") else None,
           "cleanup": (site.get("plan_cleanup") or {}).get("name", ""), "renew_days": purchases.RENEW_DAYS}
    if out["plan_cents"] is not None:
        out["total_cents"] = out["plan_cents"] + sum(line["cents"] for line in lines)
    if through:
        out.update(opens=_days(through, -purchases.RENEW_DAYS), grace_until=_days(through, common.GRACE_DAYS),
                   deletes_on=_days(through, common.DELETE_DAYS), days_left=purchases._days_left(site))
    return out


def _website(site):
    return {
        "url": common.site_url(site["slug"], common.live_domain(site)), "subdomain": common.site_url(site["slug"]),
        "published_at": site.get("published_at"), "domain": domains.view(site), "options": domains.options(site),
        "registered": site.get("registered_domains") or [], "offline": site.get("offline"),
        "blocked": common.publish_blocked(site), "stopped": common.club_stopped(site),
    }


def _admins(site):
    sid = site["site_id"]
    people = [{"email": m["email"], "name": m.get("name") or "", "roles": sorted(common.staff_roles(m), key=common.ROLES.index),
               "disabled": m.get("disabled") is True, "added_at": m.get("added_at"), "added_by": m.get("added_by") or ""}
              for m in common.query_all(db.staff, sid) if common.staff_roles(m) & {"admin", "club_manager"}]
    log = db.audit.query(KeyConditionExpression=Key("site_id").eq(sid + common.ROLE_LOG), ScanIndexForward=False,
                         Limit=ROLE_LOG_SHOWN).get("Items", [])
    return {"people": sorted(people, key=lambda p: p["email"]),
            "log": [{k: r.get(k) for k in ("at", "actor", "email", "before", "after", "how", "access")} for r in log]}


def _buy(site, bundle, clubs, offered):
    """What can be bought for the club now (the screen's buttons)."""
    if site.get("subscription_canceled"):
        return {"addons": [], "changes": [], "more": None}
    paid = site.get("plan") and common.subscription_state(site)[0] == "paid" and (purchases._days_left(site) or 0) > 0
    left = purchases._days_left(site) or 0
    sold = [{**{k: a[k] for k in ("addon_id", "name", "description", "adds", "price_cents", "approval", "domain") if k in a},
             "each_cents": addons.rest_of_year(a, 1, left)} for a in addons.offered() if paid and addons.useful(a, site)]
    view = purchases._bundle_view(bundle, offered, clubs) if bundle and bundle.get("bundle_clubs") else {}
    return {"addons": sold, "changes": purchases._change_options(site, bundle, clubs, offered, {}),
            "more": {k: view[k] for k in ("purchase_id", "room", "add_each_cents", "clubs") if k in view} if view.get("room") else None}


def detail(site):
    bundle = purchases._bundle_of(site)
    clubs = purchases._bundle_clubs(bundle) if bundle else [site]
    offered = purchases.on_sale()
    entity = entities.get(site.get("entity_id"))
    return {
        "club": {"site_id": site["site_id"], "name": site.get("name", ""), "slug": site["slug"], "logo": site.get("logo", ""),
                 "entity": (entity or {}).get("name", ""), "entity_kind": (entity or {}).get("kind", ""), "created_at": site.get("created_at"),
                 # Club Info's contacts: a domain bought in Add-Ons names the club as its owner.
                 "contact": {k: (site.get("info") or {}).get(k, "") for k in ("email", "phone", "mailing_address", "street_address")}},
        "plan": _plan(site), "usage": _usage(site), "history": _history(site, bundle),
        "renewal": _renewal(site, bundle, clubs, offered), "website": _website(site), "admins": _admins(site),
        "buy": _buy(site, bundle, clubs, offered), "addon_adds": common.ADDON_ADDS, "addon_features": common.ADDON_FEATURES, "albums": _albums(site),
        "visits": visits.report(site["site_id"]),
    }


def _albums(site):
    """Album space album by album, while the plan has albums (common.album_catalog)."""
    if not common.plan_limits(site).get("albums", True):
        return None
    return common.album_catalog(site["site_id"], boto3.client("s3", region_name=os.environ["AWS_REGION"]))


# --- The website sent elsewhere, or a maintenance page ---


def _own_hosts(site):
    hosts = {urlsplit(common.site_url(site["slug"])).hostname, urlsplit(common.site_url(site["slug"], common.live_domain(site))).hostname}
    domain = site.get("domain") if isinstance(site.get("domain"), dict) else {}
    if domain.get("name"):
        hosts.add(domain["name"])
        hosts.add(domain["name"][4:] if domain["name"].startswith("www.") else f"www.{domain['name']}")
    return {h for h in hosts if h}


def _clean_offline(site, value):
    mode = str(value.get("mode") or "")
    if mode not in OFFLINE_MODES:
        raise common.Bad("Pick a redirect or a maintenance page.")
    if mode == "redirect":
        url = str(value.get("url") or "").strip()
        parts = urlsplit(url)
        if len(url) > MAX_URL or parts.scheme != "https" or not parts.hostname or any(c.isspace() for c in url) or '"' in url:
            raise common.Bad("Enter the full address to send visitors to, starting https://.")
        if parts.hostname.lower() in _own_hosts(site) or (common.SITES_ORIGIN and url.startswith(common.SITES_ORIGIN)):
            raise common.Bad("That's this club's own address: visitors would go round in circles. Enter another site.")
        return {"mode": mode, "url": url, "message": ""}
    lines = [" ".join(line.split()) for line in str(value.get("message") or "").splitlines()]
    message = "\n".join(lines).strip()[:MAX_MESSAGE]
    return {"mode": mode, "url": "", "message": message}


def set_offline(site, body, actor):
    """PUT /manager/clubs/{site_id}/website: `offline` {mode redirect + url,
    or maintenance + message}, or null to put the website back. The publish
    Lambda writes it on every page (a refresh); Admins are told."""
    if site.get("takedown"):
        raise common.Conflict("Team Manager took this website down: there's nothing to redirect.")
    if common.club_stopped(site):
        raise common.Conflict(f"{site['name']} is stopped: renew it first.")
    value, sid, name = body.get("offline"), site["site_id"], site.get("name") or "The club"
    if value:
        if not isinstance(value, dict):
            raise common.Bad("Pick a redirect or a maintenance page.")
        setting = {**_clean_offline(site, value), "at": common.now_ms(), "by": actor}
        db.sites.update_item(Key={"site_id": sid}, UpdateExpression="SET #o = :o", ExpressionAttributeNames={"#o": "offline"}, ExpressionAttributeValues={":o": setting})
        site["offline"] = setting
        what = f"sends visitors to {setting['url']}" if setting["mode"] == "redirect" else "shows a maintenance page"
        text = (f"{actor} changed {name}'s website: every page now {what}, instead of the club's pages. Publishing still works, "
                "and visitors see the club's pages again once a Club Manager turns it back on in My Clubs.")
    else:
        if not site.get("offline"):
            return 200, _website(site)
        db.sites.update_item(Key={"site_id": sid}, UpdateExpression="REMOVE #o", ExpressionAttributeNames={"#o": "offline"})
        site.pop("offline", None)
        text = f"{actor} put {name}'s website back on: visitors see the club's pages again."
    common.refresh_site(sid)
    tell = [e for e in common.club_staff_emails(sid, {"admin", "site_builder"}) if e != actor]
    common.send_email(tell, f"{name}'s website: {'offline' if value else 'back on'}", f"{text}\n\n{common.app_link('#/manager')}", site=site)
    return 200, _website(site)


# --- Near the plan's limits (the daily check) ---

LEVELS = ("", "near", "full")


def limits_daily(scan):
    """Emails a club's Club Managers once when it reaches USAGE_NEAR of a
    limit and once when it reaches all of it (`limit_notices` {what:
    level}); dropping back below lets it warn again."""
    told = 0
    s3 = None
    for site in scan(db.sites):
        if not site.get("plan") or common.club_stopped(site):
            continue
        limits = common.plan_limits(site)
        storage = common.needs_storage(limits)
        if not storage and not int(limits.get("families") or 0):
            continue
        if storage and s3 is None:
            s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
        levels = common.usage_levels(limits, common.plan_usage(site, s3 if storage else None))
        sent = dict(site.get("limit_notices") or {})
        before, tell = dict(sent), []
        for row in levels:
            was = sent.get(row["what"], "")
            if LEVELS.index(row["level"]) > LEVELS.index(was):
                tell.append(row)
            if row["level"]:
                sent[row["what"]] = row["level"]
            else:
                sent.pop(row["what"], None)
        if sent != before:
            db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET limit_notices = :n", ExpressionAttributeValues={":n": sent})
        if tell:
            name = site.get("name") or "Your club"
            lines = "\n".join(f"- {_amount(r)} of {r['limit']:,} {r['label']}{' (full: nothing new can be added)' if r['level'] == 'full' else ''}"
                              for r in tell)
            common.send_email(common.club_staff_emails(site["site_id"], {"club_manager"}), f"{name} is near its plan's limits",
                              f"{name} on the {site['plan'].get('name', '')} plan uses:\n{lines}\n\nMove to a bigger plan or buy an add-on "
                              f"in My Clubs:\n{common.app_link('#/manager/club/' + site['site_id'])}", site=site)
            told += 1
    return told


def _amount(row):
    return common.space_text(row["bytes"]) if "bytes" in row else f"{int(row['used']):,}"
