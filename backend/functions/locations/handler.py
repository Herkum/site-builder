import json
import os
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Saved venues (like basketball-website's Locations): schedule rows point
# at one by location_id, and the renderers resolve it at publish time, so
# renaming a venue updates every game that uses it. Managed by admins and
# content editors.
TEXT_LIMITS = {"name": 100, "address": 200}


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


def _apply_fields(location, body):
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            location[field] = str(body.get(field) or "").strip()[:limit]
    if not location.get("name"):
        return "Give the location a name."
    return None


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
    site_id, location_id = params.get("site_id"), params.get("location_id")

    site, error = _club_for_admin(event, site_id, allowed=("content_editor",))
    if error:
        return error

    if method == "POST" and not location_id:
        location = {"site_id": site_id, "location_id": str(uuid.uuid4()), "address": ""}
        error = _apply_fields(location, _body(event))
        if error:
            return _response(400, {"error": error})
        locations_table.put_item(Item=location)
        return _response(201, location)

    location = locations_table.get_item(Key={"site_id": site_id, "location_id": location_id}).get("Item") if location_id else None
    if location is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(location, _body(event))
        if error:
            return _response(400, {"error": error})
        locations_table.put_item(Item=location)
        _refresh_site(site_id)
        return _response(200, location)

    if method == "DELETE":
        games = schedule_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        in_use = sum(1 for g in games if g.get("location_id") == location_id)
        if in_use:
            return _response(400, {"error": f"{in_use} scheduled item(s) use “{location['name']}”. Change them first."})
        locations_table.delete_item(Key={"site_id": site_id, "location_id": location_id})
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
