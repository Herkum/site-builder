import json
import os
import re
import time
import uuid
from datetime import date
from decimal import Decimal

import boto3

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Sponsors, as basketball-website does them: name, kind (a category line,
# e.g. "Orthodontics · Thousand Oaks"), website, tier, plus an optional
# logo. Each club names and orders its own tiers (the site's
# `sponsor_tiers`, starting with basketball-website's three). Sponsors
# blocks show them by tier, or one at random as a Spotlight. Managed by
# admins and content editors; saves update the live site.
TEXT_LIMITS = {"name": 100, "kind": 100, "tier": 60}
URL_LIMIT = 500
DEFAULT_TIERS = ["Banner", "Court", "Friend of the Program"]
MAX_TIERS = 10
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
# When a sponsor shows on the website: from start_date through end_date
# (ISO YYYY-MM-DD, either may be empty).
DATE_FIELDS = ("start_date", "end_date")


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def _caller_email(event):
    # Club access is granted by email (see the Staff table), so only a
    # verified email counts. HTTP API passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email

# Staff roles. A person can hold several in one club:
#   admin          - everything
#   site_builder   - pages, design (club settings), and publishing
#   content_editor - schedule, events, and news for every team
#   coach          - their own teams (coach_emails): roster, schedule, details
ROLES = ("admin", "site_builder", "content_editor", "coach")


def _roles(member):
    """A staff row's roles. Rows written before people could hold several
    roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)



def _club_for_admin(event, site_id, allowed=()):
    """(site, error_response): the club, if the caller holds one of the
    `allowed` roles there (admins always do)."""
    email = _caller_email(event)
    if not email:
        return None, _response(401, {"error": "unauthorized"})
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, _response(404, {"error": "not found"})
    if not _roles(member) & ({"admin"} | set(allowed)):
        return None, _response(403, {"error": "Your role in this club can't do that."})
    return site, None


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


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


def _refresh_site(site_id):
    """Asks the publish Lambda to bring the club's live site up to date. It
    runs async and republishes only if what the site shows has changed, so
    calling it after every save is cheap. A failure must not fail the save:
    the nightly check catches up."""
    try:
        lambda_client.invoke(FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, sponsor_id = params.get("site_id"), params.get("sponsor_id")

    site, error = _club_for_admin(event, site_id, allowed=("content_editor",))
    if error:
        return error

    # PUT /sites/{site_id}/sponsor-tiers {"tiers": [...]}
    if method == "PUT" and event.get("routeKey", "").endswith("/sponsor-tiers"):
        tiers, error = _clean_tiers(_body(event).get("tiers"))
        if error:
            return _response(400, {"error": error})
        sites_table.update_item(
            Key={"site_id": site_id}, UpdateExpression="SET sponsor_tiers = :t", ExpressionAttributeValues={":t": tiers}
        )
        _refresh_site(site_id)
        return _response(200, {"sponsor_tiers": tiers})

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
        error = _apply_fields(sponsor, _body(event))
        if error:
            return _response(400, {"error": error})
        sponsors_table.put_item(Item=sponsor)
        _refresh_site(site_id)
        return _response(201, sponsor)

    sponsor = sponsors_table.get_item(Key={"site_id": site_id, "sponsor_id": sponsor_id}).get("Item") if sponsor_id else None
    if sponsor is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(sponsor, _body(event))
        if error:
            return _response(400, {"error": error})
        sponsors_table.put_item(Item=sponsor)
        _refresh_site(site_id)
        return _response(200, sponsor)

    if method == "DELETE":
        sponsors_table.delete_item(Key={"site_id": site_id, "sponsor_id": sponsor_id})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
