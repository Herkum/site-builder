import os
import re
import time
import uuid
from datetime import date
from decimal import Decimal

import boto3

from common import club_for_role, json_body, json_response, refresh_site

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])

# Sponsors: name, kind (a category line), website, tier, logo. Tiers are the
# club's own (`sponsor_tiers`). Saves update the live site.
TEXT_LIMITS = {"name": 100, "kind": 100, "tier": 60}
URL_LIMIT = 500
DEFAULT_TIERS = ["Banner", "Court", "Friend of the Program"]
MAX_TIERS = 10
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
# When a sponsor shows on the website: from start_date through end_date
# (ISO YYYY-MM-DD, either may be empty).
DATE_FIELDS = ("start_date", "end_date")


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
            if value:
                try:
                    date.fromisoformat(value)
                except ValueError:
                    return "Dates look like 2026-09-01."
                if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
                    return "Dates look like 2026-09-01."
            sponsor[field] = value
    if sponsor.get("start_date") and sponsor.get("end_date") and sponsor["end_date"] < sponsor["start_date"]:
        return "The end date can't be before the start date."
    if not sponsor.get("name"):
        return "Give the sponsor a name."
    return None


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


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, sponsor_id = params.get("site_id"), params.get("sponsor_id")

    site, error = club_for_role(event, site_id, allowed=("content_editor",))
    if error:
        return error

    # PUT /sites/{site_id}/sponsor-tiers {"tiers": [...]}
    if method == "PUT" and event.get("routeKey", "").endswith("/sponsor-tiers"):
        tiers, error = _clean_tiers(json_body(event).get("tiers"))
        if error:
            return json_response(400, {"error": error})
        sites_table.update_item(
            Key={"site_id": site_id}, UpdateExpression="SET sponsor_tiers = :t", ExpressionAttributeValues={":t": tiers}
        )
        refresh_site(site_id)
        return json_response(200, {"sponsor_tiers": tiers})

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
        error = _apply_fields(sponsor, json_body(event))
        if error:
            return json_response(400, {"error": error})
        sponsors_table.put_item(Item=sponsor)
        refresh_site(site_id)
        return json_response(201, sponsor)

    sponsor = sponsors_table.get_item(Key={"site_id": site_id, "sponsor_id": sponsor_id}).get("Item") if sponsor_id else None
    if sponsor is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(sponsor, json_body(event))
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
