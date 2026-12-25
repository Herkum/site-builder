import os
import re
import time
import uuid
from datetime import date
from decimal import Decimal

import boto3

from common import (DEFAULT_SPONSOR_TIERS, audited, club_for_role, json_body, json_response, refresh_site)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])

# Sponsors: name, kind (a category line), website, tier, logo, message. Tiers
# are the club's own: `sponsor_tiers` (names, in order, what renderers read)
# and `sponsor_levels` (the same names with what each level offers; written
# together). Saves update the live site.
TEXT_LIMITS = {"name": 100, "kind": 100, "tier": 60}
# A sponsor's message (plain text on its card): up to its level's
# `message_limit`, never past MESSAGE_MAX.
MESSAGE_MAX = 1000
URL_LIMIT = 500
DEFAULT_TIERS = DEFAULT_SPONSOR_TIERS
MAX_TIERS = 10
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
# When a sponsor shows on the website: from start_date through end_date
# (ISO YYYY-MM-DD, either may be empty).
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
            if field == "website" and value and not LINK_RE.fullmatch(value):
                return "The website must start with http:// or https://"
            sponsor[field] = value
    if "order" in body and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
        sponsor["order"] = body["order"]
    for field in DATE_FIELDS:
        if field in body:
            value = str(body.get(field) or "").strip()
            if value and not _iso_date(value):
                return "Dates look like 2026-09-01."
            sponsor[field] = value
    if sponsor.get("start_date") and sponsor.get("end_date") and sponsor["end_date"] < sponsor["start_date"]:
        return "The end date can't be before the start date."
    if "message" in body:
        sponsor["message"] = str(body.get("message") or "").strip()[:MESSAGE_MAX]
    if not sponsor.get("name"):
        return "Give the sponsor a name."
    return None


def level_details(site):
    """The club's levels with their details ({name: level}). Levels saved
    as names only (or the defaults) have no details: no limits."""
    levels = site.get("sponsor_levels")
    return {lv["name"]: lv for lv in levels if isinstance(lv, dict) and lv.get("name")} if isinstance(levels, list) else {}


def _message_error(sponsor, site):
    limit = level_details(site).get(sponsor.get("tier"), {}).get("message_limit")
    message = sponsor.get("message") or ""
    if isinstance(limit, (int, Decimal)) and len(message) > int(limit):
        return f"The {sponsor.get('tier')} level allows a message of up to {int(limit)} characters."
    return None


# What a level may record: a price (whole dollars as cents), a description,
# benefits (one line each), when it's offered (`start_date`/`end_date`, e.g. a
# season; the editor copies them onto sponsors at the level), and the limits
# the site enforces: sponsor events (`event_limit`) and message length
# (`message_limit`). An unset limit = none.
LEVEL_TEXT = {"description": 1000}
MAX_BENEFITS, BENEFIT_LIMIT = 12, 120
LEVEL_NUMBERS = {"price_cents": 100_000_000, "event_limit": 100, "message_limit": MESSAGE_MAX}


def _clean_level(raw):
    """One level from the editor: (level, error)."""
    if isinstance(raw, str):
        raw = {"name": raw}
    if not isinstance(raw, dict):
        return None, "Invalid level."
    level = {"name": str(raw.get("name") or "").strip()[: TEXT_LIMITS["tier"]]}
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


def _clean_levels(raw):
    """The club's levels, in order, unique by name: (levels, error)."""
    if not isinstance(raw, list) or len(raw) > MAX_TIERS:
        return None, f"Up to {MAX_TIERS} levels."
    levels = []
    for item in raw:
        level, error = _clean_level(item)
        if error:
            return None, error
        if level["name"] and level["name"] not in {lv["name"] for lv in levels}:
            levels.append(level)
    return levels, None


def _clean_tiers(tiers):
    """The club's tier names, in order: (tiers, error)."""
    if not isinstance(tiers, list) or len(tiers) > MAX_TIERS:
        return None, f"Up to {MAX_TIERS} tiers."
    cleaned = []
    for tier in tiers:
        name = str(tier or "").strip()[: TEXT_LIMITS["tier"]]
        if name and name not in cleaned:
            cleaned.append(name)
    return cleaned, None


@audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, sponsor_id = params.get("site_id"), params.get("sponsor_id")

    site, error = club_for_role(event, site_id, allowed=("content_editor",))
    if error:
        return error

    # PUT /sites/{site_id}/sponsor-tiers {"levels": [{name, ...}]} or the
    # older {"tiers": [names]} (keeps the details of levels it keeps).
    if method == "PUT" and event.get("routeKey", "").endswith("/sponsor-tiers"):
        body = json_body(event)
        if "levels" in body:
            levels, error = _clean_levels(body.get("levels"))
        else:
            tiers, error = _clean_tiers(body.get("tiers"))
            details = level_details(site)
            levels = [details.get(t, {"name": t}) for t in tiers or []]
        if error:
            return json_response(400, {"error": error})
        tiers = [lv["name"] for lv in levels]
        sites_table.update_item(
            Key={"site_id": site_id},
            UpdateExpression="SET sponsor_tiers = :t, sponsor_levels = :l",
            ExpressionAttributeValues={":t": tiers, ":l": levels},
        )
        refresh_site(site_id)
        return json_response(200, {"sponsor_tiers": tiers, "sponsor_levels": levels})

    if method == "POST" and not sponsor_id:
        tiers = site.get("sponsor_tiers") if isinstance(site.get("sponsor_tiers"), list) else DEFAULT_TIERS
        sponsor = {
            "site_id": site_id,
            "sponsor_id": str(uuid.uuid4()),
            "kind": "",
            "website": "",
            "logo": "",
            "tier": tiers[0] if tiers else "",
            # New sponsors go to the end of their tier.
            "order": int(time.time() * 1000),
        }
        error = _apply_fields(sponsor, json_body(event)) or _message_error(sponsor, site)
        if error:
            return json_response(400, {"error": error})
        sponsors_table.put_item(Item=sponsor)
        refresh_site(site_id)
        return json_response(201, sponsor)

    sponsor = sponsors_table.get_item(Key={"site_id": site_id, "sponsor_id": sponsor_id}).get("Item") if sponsor_id else None
    if sponsor is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(sponsor, json_body(event)) or _message_error(sponsor, site)
        if error:
            return json_response(400, {"error": error})
        sponsors_table.put_item(Item=sponsor)
        refresh_site(site_id)
        return json_response(200, sponsor)

    if method == "DELETE":
        sponsors_table.delete_item(Key={"site_id": site_id, "sponsor_id": sponsor_id})
        refresh_site(site_id)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
