import re
import uuid
from datetime import date
from decimal import Decimal

import common
from common import db
import sponsorship

# The Sponsor's own screen (sponsorship.py).
SPONSOR_CTX = {"sponsors": db.sponsors, "family": db.family,
               "schedule": db.schedule}

# Sponsors: name, kind (a category line), website, tier, logo, message. Tiers
# are the club's own: `sponsor_tiers` (names, in order, once each, what
# renderers group by) and `sponsor_levels` (what each level offers, written
# together). A name can be there more than once for different dates ("Banner"
# this season and next), so a sponsor has its level's `level_id` beside
# `tier`, the name. Saves update the live site.
TEXT_LIMITS = {"name": 100, "kind": 100}
TIER_LIMIT = 60
# A sponsor's message (plain text on its card): up to its level's
# `message_limit`, never past MESSAGE_MAX.
MESSAGE_MAX = 1000
URL_LIMIT = 500
DEFAULT_TIERS = common.DEFAULT_SPONSOR_TIERS
MAX_TIERS = 30
# When a level's sponsors show on the website: from start_date through
# end_date (ISO YYYY-MM-DD, either may be empty). Sponsors have no dates of
# their own; ones from before can only be cleared (common.with_level_dates).
DATE_FIELDS = ("start_date", "end_date")


def _iso_date(value):
    """A real YYYY-MM-DD date."""
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _apply_fields(sponsor, body):
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            sponsor[field] = str(body.get(field) or "").strip()[:limit]
    for field in ("website", "logo"):
        if field in body:
            value = str(body.get(field) or "").strip()[:URL_LIMIT]
            if field == "website" and value and not common.LINK_RE.fullmatch(value):
                return "The website must start with http:// or https://"
            sponsor[field] = value
    if "order" in body and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
        sponsor["order"] = body["order"]
    for field in DATE_FIELDS:
        if field in body and not body.get(field):
            sponsor.pop(field, None)
    if "message" in body:
        sponsor["message"] = str(body.get("message") or "").strip()[:MESSAGE_MAX]
    if not sponsor.get("name"):
        return "Give the sponsor a name."
    return None


def club_levels(site):
    """sponsor_levels(), with the names saved without details (or the
    defaults) as levels too: no limits."""
    levels = common.sponsor_levels(site)
    names = site.get("sponsor_tiers") if isinstance(site.get("sponsor_tiers"), list) else DEFAULT_TIERS
    known = {lv["name"] for lv in levels}
    return levels + [{"level_id": name, "name": name} for name in names if name not in known]


def _apply_level(sponsor, body, site):
    """The level in `body`: its `level_id`, or its name alone (`tier`). At
    another level, dates of the sponsor's own from before are gone."""
    levels = club_levels(site)
    before = common.sponsor_level(levels, sponsor)
    if "level_id" in body:
        level_id = str(body.get("level_id") or "").strip()
        level = next((lv for lv in levels if lv["level_id"] == level_id), None)
        if level:
            sponsor.update(level_id=level_id, tier=level["name"])
        elif level_id and level_id != sponsor.get("level_id"):
            return "That level isn't there anymore. Pick another."
    elif "tier" in body:
        sponsor.pop("level_id", None)
        sponsor["tier"] = str(body.get("tier") or "").strip()[:TIER_LIMIT]
    if common.sponsor_level(levels, sponsor) != before:
        for field in DATE_FIELDS:
            sponsor.pop(field, None)
    return None


def _message_error(sponsor, site):
    limit = (common.sponsor_level(common.sponsor_levels(site), sponsor) or {}).get("message_limit")
    message = sponsor.get("message") or ""
    if isinstance(limit, (int, Decimal)) and len(message) > int(limit):
        return f"The {sponsor.get('tier')} level allows a message of up to {int(limit)} characters."
    return None


# What a level may record: its timeframe's name (`period`, e.g. "2026-27
# season", so customers know which dates they're buying), a price (whole dollars as cents), a description,
# benefits (one line each), the dates it covers (`start_date`/`end_date`;
# sponsors at the level get them and stop showing after the end), and the limits
# the site enforces: sponsor events (`event_limit`) and message length
# (`message_limit`). An unset limit = none.
LEVEL_TEXT = {"period": 60, "description": 1000}
LEVEL_ID_LIMIT = 60
MAX_BENEFITS, BENEFIT_LIMIT = 12, 120
LEVEL_NUMBERS = {"price_cents": 100_000_000, "event_limit": 100, "message_limit": MESSAGE_MAX}


def _clean_level(raw):
    """One level from the editor: (level, error)."""
    if isinstance(raw, str):
        raw = {"name": raw}
    if not isinstance(raw, dict):
        return None, "Invalid level."
    level = {"name": str(raw.get("name") or "").strip()[: TIER_LIMIT]}
    level_id = str(raw.get("level_id") or "").strip()[:LEVEL_ID_LIMIT]
    if level_id:
        level["level_id"] = level_id
    for field, limit in LEVEL_TEXT.items():
        value = str(raw.get(field) or "").strip()[:limit]
        if value:
            level[field] = value
    benefits = raw.get("benefits") or []
    if not isinstance(benefits, list):
        return None, "Invalid benefits."
    benefits = [b for b in (str(b or "").strip()[:BENEFIT_LIMIT] for b in benefits) if b]
    if len(benefits) > MAX_BENEFITS:
        return None, f"Up to {MAX_BENEFITS} benefits per level."
    if benefits:
        level["benefits"] = benefits
    for field, top in LEVEL_NUMBERS.items():
        value = raw.get(field)
        if value is None or value == "":
            continue
        if isinstance(value, bool) or not isinstance(value, (int, Decimal)) or not 0 <= value <= top:
            return None, f"{level['name'] or 'A level'}: {field.replace('_', ' ')} must be a whole number from 0 to {top}."
        level[field] = int(value)
    for field in DATE_FIELDS:
        value = str(raw.get(field) or "").strip()
        if value:
            if not _iso_date(value):
                return None, f"{level['name'] or 'A level'}: dates look like 2026-09-01."
            level[field] = value
    if level.get("start_date") and level.get("end_date") and level["end_date"] < level["start_date"]:
        return None, f"{level['name'] or 'A level'}: the end date can't be before the start date."
    return level, None


def _clean_levels(raw, before):
    """The club's levels, in order: (levels, error). Each gets a `level_id`;
    one sent without takes the level it's named after in `before`, the
    club's levels now. The same name twice needs another timeframe."""
    if not isinstance(raw, list) or len(raw) > MAX_TIERS:
        return None, f"Up to {MAX_TIERS} levels."
    levels = []
    for item in raw:
        level, error = _clean_level(item)
        if error:
            return None, error
        if level["name"]:
            levels.append(level)
    shown = set()
    for level in levels:
        key = (level["name"].lower(), level.get("period", "").lower(), level.get("start_date"), level.get("end_date"))
        if key in shown:
            return None, f"There are two {level['name']} levels for the same timeframe. Give one other dates or another timeframe name."
        shown.add(key)
    taken = {level["level_id"] for level in levels if "level_id" in level}
    if len(taken) != sum("level_id" in level for level in levels):
        return None, "Invalid levels."
    for level in levels:
        if "level_id" not in level:
            same = next((lv["level_id"] for lv in before if lv["name"] == level["name"] and lv["level_id"] not in taken), None)
            level["level_id"] = same or str(uuid.uuid4())
            taken.add(level["level_id"])
    return levels, None


def _move_sponsors(site_id, before, levels):
    """Sponsors follow their level to its new name. Dates of their own from
    before that were copies of the level's go, so its new ones count. When
    their level is removed they keep its dates, so none that had ended comes
    back. Returns the sponsors changed. Runs before
    the levels are saved, so a save that fails halfway can be tried again."""
    old, new = {lv["level_id"]: lv for lv in before}, {lv["level_id"]: lv for lv in levels}
    dates = lambda row: tuple(row.get(f) or "" for f in DATE_FIELDS)
    changed_ids = {i for i in old.keys() & new.keys() if old[i]["name"] != new[i]["name"] or dates(old[i]) != dates(new[i])}
    # Names that will be on more than one level: their sponsors need the id.
    names = [lv["name"] for lv in levels]
    changed_ids |= {i for i in old.keys() & new.keys() if names.count(new[i]["name"]) > 1}
    removed_ids = old.keys() - new.keys()
    if not changed_ids and not removed_ids:
        return []
    moved = []
    for sponsor in common.query_all(db.sponsors, site_id):
        level_id = (common.sponsor_level(before, sponsor) or {}).get("level_id")
        if level_id in removed_ids:
            dated = common.with_level_dates({"sponsor_levels": before}, [sponsor])[0]
            after = dict(sponsor, level_id=level_id, **{f: dated[f] for f in DATE_FIELDS if dated[f]})
            if after != sponsor:
                db.sponsors.put_item(Item=after)
                moved.append(after)
        if level_id not in changed_ids:
            continue
        after = dict(sponsor, level_id=level_id, tier=new[level_id]["name"])
        for field in DATE_FIELDS:
            if field in after and (after[field] or "") == (old[level_id].get(field) or ""):
                del after[field]
        if after != sponsor:
            db.sponsors.put_item(Item=after)
            moved.append(after)
    return moved


def _clean_tiers(tiers):
    """The club's tier names, in order: (tiers, error)."""
    if not isinstance(tiers, list) or len(tiers) > MAX_TIERS:
        return None, f"Up to {MAX_TIERS} tiers."
    cleaned = []
    for tier in tiers:
        name = str(tier or "").strip()[: TIER_LIMIT]
        if name and name not in cleaned:
            cleaned.append(name)
    return cleaned, None


def _apply(sponsor, body, site):
    return _apply_level(sponsor, body, site) or _apply_fields(sponsor, body) or _message_error(sponsor, site)


@common.audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, sponsor_id = params.get("site_id"), params.get("sponsor_id")

    # A Sponsor's own sponsorships (not staff): sponsorship.py.
    if "/sponsorship" in (event.get("routeKey") or ""):
        email = common.caller_email(event)
        if not email:
            return common.json_response(401, {"error": "unauthorized"})
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
        if not site:
            return common.json_response(404, {"error": "not found"})
        return sponsorship.own_route(SPONSOR_CTX, event, site, email, method, params, common.json_body(event))

    # Sponsors and levels are the Admin's and Club Manager's (decided
    # 2026-12-26: no longer Content Editors, who still link events).
    site, error = common.club_for_role(event, site_id)
    if error:
        return error

    # PUT /sites/{site_id}/sponsor-tiers {"levels": [{name, ...}]} or the
    # older {"tiers": [names]} (keeps the details of levels it keeps).
    if method == "PUT" and event.get("routeKey", "").endswith("/sponsor-tiers"):
        body = common.json_body(event)
        if "levels" in body:
            levels, error = _clean_levels(body.get("levels"), club_levels(site))
        else:
            tiers, error = _clean_tiers(body.get("tiers"))
            before = club_levels(site)
            levels = [lv for t in tiers or [] for lv in [b for b in before if b["name"] == t] or [{"level_id": str(uuid.uuid4()), "name": t}]]
        if error:
            return common.json_response(400, {"error": error})
        moved = _move_sponsors(site_id, club_levels(site), levels)
        tiers = list(dict.fromkeys(lv["name"] for lv in levels))
        db.sites.update_item(
            Key={"site_id": site_id},
            UpdateExpression="SET sponsor_tiers = :t, sponsor_levels = :l",
            ExpressionAttributeValues={":t": tiers, ":l": levels},
        )
        common.refresh_site(site_id)
        return common.json_response(200, {"sponsor_tiers": tiers, "sponsor_levels": levels, "sponsors": moved})

    if method == "POST" and not sponsor_id:
        first = next(iter(club_levels(site)), {})
        sponsor = {
            "site_id": site_id,
            "sponsor_id": str(uuid.uuid4()),
            "kind": "",
            "website": "",
            "logo": "",
            "tier": first.get("name", ""),
            "level_id": first.get("level_id", ""),
            # New sponsors go to the end of their tier.
            "order": common.now_ms(),
        }
        error = _apply(sponsor, common.json_body(event), site)
        if error:
            return common.json_response(400, {"error": error})
        db.sponsors.put_item(Item=sponsor)
        common.refresh_site(site_id)
        return common.json_response(201, sponsor)

    sponsor = db.sponsors.get_item(Key={"site_id": site_id, "sponsor_id": sponsor_id}).get("Item") if sponsor_id else None
    if sponsor is None:
        return common.json_response(404, {"error": "not found"})

    if method == "PUT" and "review" in common.json_body(event):
        return sponsorship.review(SPONSOR_CTX, site, sponsor, common.json_body(event), common.caller_email(event))

    if method == "PUT":
        error = _apply(sponsor, common.json_body(event), site)
        if error:
            return common.json_response(400, {"error": error})
        db.sponsors.put_item(Item=sponsor)
        common.refresh_site(site_id)
        return common.json_response(200, sponsor)

    if method == "DELETE":
        db.sponsors.delete_item(Key={"site_id": site_id, "sponsor_id": sponsor_id})
        common.refresh_site(site_id)
        return common.json_response(204, {})

    return common.json_response(400, {"error": "unsupported request"})
