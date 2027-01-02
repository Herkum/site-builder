# COPY of backend/functions/sponsors/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import re
import uuid
from datetime import date
from decimal import Decimal

import common
from common import db
import sponsorship

api = common.Api(__name__)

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
                raise common.Bad("The website must start with http:// or https://")
            sponsor[field] = value
    if "order" in body and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
        sponsor["order"] = body["order"]
    for field in DATE_FIELDS:
        if field in body and not body.get(field):
            sponsor.pop(field, None)
    if "message" in body:
        sponsor["message"] = str(body.get("message") or "").strip()[:MESSAGE_MAX]
    if not sponsor.get("name"):
        raise common.Bad("Give the sponsor a name.")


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
            raise common.Bad("That level isn't there anymore. Pick another.")
    elif "tier" in body:
        sponsor.pop("level_id", None)
        sponsor["tier"] = str(body.get("tier") or "").strip()[:TIER_LIMIT]
    if common.sponsor_level(levels, sponsor) != before:
        for field in DATE_FIELDS:
            sponsor.pop(field, None)


def _check_message(sponsor, site):
    limit = (common.sponsor_level(common.sponsor_levels(site), sponsor) or {}).get("message_limit")
    message = sponsor.get("message") or ""
    if isinstance(limit, (int, Decimal)) and len(message) > int(limit):
        raise common.Bad(f"The {sponsor.get('tier')} level allows a message of up to {int(limit)} characters.")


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
    error = _level_numbers(level, raw)
    return (None, error) if error else (level, None)


def _level_numbers(level, raw):
    """A level's limits, price and dates onto `level`; returns an error or None."""
    name = level["name"] or "A level"
    for field, top in LEVEL_NUMBERS.items():
        value = raw.get(field)
        if value is None or value == "":
            continue
        if isinstance(value, bool) or not isinstance(value, (int, Decimal)) or not 0 <= value <= top:
            return f"{name}: {field.replace('_', ' ')} must be a whole number from 0 to {top}."
        level[field] = int(value)
    for field in DATE_FIELDS:
        value = str(raw.get(field) or "").strip()
        if value:
            if not _iso_date(value):
                return f"{name}: dates look like 2026-09-01."
            level[field] = value
    if level.get("start_date") and level.get("end_date") and level["end_date"] < level["start_date"]:
        return f"{name}: the end date can't be before the start date."
    return None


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
    _apply_level(sponsor, body, site)
    _apply_fields(sponsor, body)
    _check_message(sponsor, site)


# Sponsors and levels are the Admin's and Club Manager's (decided
# 2026-12-26: no longer Content Editors, who still link events).


# {"levels": [{name, ...}]} or the older {"tiers": [names]} (keeps the
# details of levels it keeps).
@api.route("PUT /sites/{site_id}/sponsor-tiers", who=())
def save_levels(req):
    body, before = req.body, club_levels(req.site)
    if "levels" in body:
        levels, error = _clean_levels(body.get("levels"), before)
    else:
        tiers, error = _clean_tiers(body.get("tiers"))
        levels = [lv for t in tiers or [] for lv in [b for b in before if b["name"] == t] or [{"level_id": str(uuid.uuid4()), "name": t}]]
    if error:
        raise common.Bad(error)
    moved = _move_sponsors(req.site_id, before, levels)
    tiers = list(dict.fromkeys(lv["name"] for lv in levels))
    db.sites.update_item(
        Key={"site_id": req.site_id},
        UpdateExpression="SET sponsor_tiers = :t, sponsor_levels = :l",
        ExpressionAttributeValues={":t": tiers, ":l": levels},
    )
    common.refresh_site(req.site_id)
    return 200, {"sponsor_tiers": tiers, "sponsor_levels": levels, "sponsors": moved}


@api.route("POST /sites/{site_id}/sponsors", who=())
def create(req):
    first = next(iter(club_levels(req.site)), {})
    sponsor = {
        "site_id": req.site_id,
        "sponsor_id": str(uuid.uuid4()),
        "kind": "",
        "website": "",
        "logo": "",
        "tier": first.get("name", ""),
        "level_id": first.get("level_id", ""),
        # New sponsors go to the end of their tier.
        "order": common.now_ms(),
    }
    _apply(sponsor, req.body, req.site)
    db.sponsors.put_item(Item=sponsor)
    common.refresh_site(req.site_id)
    return 201, sponsor


@api.route("PUT /sites/{site_id}/sponsors/{sponsor_id}", who=())
def update(req):
    sponsor = req.get_or_404(db.sponsors, sponsor_id=req.params.get("sponsor_id"))
    if "review" in req.body:
        return sponsorship.review(SPONSOR_CTX, req.site, sponsor, req.body, req.email)
    _apply(sponsor, req.body, req.site)
    db.sponsors.put_item(Item=sponsor)
    common.refresh_site(req.site_id)
    return 200, sponsor


@api.route("DELETE /sites/{site_id}/sponsors/{sponsor_id}", who=())
def delete(req):
    sponsor = req.get_or_404(db.sponsors, sponsor_id=req.params.get("sponsor_id"))
    db.sponsors.delete_item(Key={"site_id": req.site_id, "sponsor_id": sponsor["sponsor_id"]})
    common.refresh_site(req.site_id)
    return 204, {}


# A Sponsor's own sponsorships (not staff): sponsorship.py.


def _sponsor(req):
    """`who`: anyone the club hasn't blocked; `req.owned` = the sponsorships
    that are theirs (maybe none)."""
    site = common.club_exists(req)
    if common.access_blocked(req.site_id, req.email):
        raise common.NotFound()
    req.owned = sponsorship.owned(SPONSOR_CTX, req.site_id, req.email)
    return site


def _own(req):
    sponsor = next((s for s in req.owned if s["sponsor_id"] == req.params.get("sponsor_id")), None)
    if sponsor is None:
        raise common.NotFound()
    return sponsor


@api.route("GET /sites/{site_id}/sponsorship", who=_sponsor)
def my_sponsorships(req):
    return sponsorship.mine(req.site, req.owned)


@api.route("PUT /sites/{site_id}/sponsorship/{sponsor_id}", who=_sponsor)
def update_mine(req):
    return sponsorship.update(SPONSOR_CTX, req, _own(req))


@api.route("POST /sites/{site_id}/sponsorship/{sponsor_id}/events", who=_sponsor)
def add_event(req):
    return sponsorship.add_event(SPONSOR_CTX, req.site, _own(req), req.body)


handler = api
