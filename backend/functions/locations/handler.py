import os
import uuid

import boto3
from boto3.dynamodb.conditions import Key

from common import (audited, club_for_role, json_body, json_response, refresh_site)

dynamodb = boto3.resource("dynamodb")
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])

# Saved venues: schedule rows point at one by location_id, resolved at render
# time, so a rename updates every row. `address` is the whole line (maps, the
# website); `street`, `city`, `state` and `zip` are its parts, and make it
# when they're sent. Locations from before the parts have the line only.
TEXT_LIMITS = {"name": 100, "address": 200}
PART_LIMITS = {"street": 100, "city": 60, "state": 20, "zip": 12}


def _apply_fields(location, body):
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            location[field] = str(body.get(field) or "").strip()[:limit]
    if any(part in body for part in PART_LIMITS):
        for part, limit in PART_LIMITS.items():
            location[part] = str(body.get(part, location.get(part)) or "").strip()[:limit]
        state_zip = " ".join(filter(None, (location["state"], location["zip"])))
        location["address"] = ", ".join(filter(None, (location["street"], location["city"], state_zip)))
    elif "address" in body:
        for part in PART_LIMITS:  # typed as one line: its old parts are wrong now
            location.pop(part, None)
    if not location.get("name"):
        return "Give the location a name."
    return None


@audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, location_id = params.get("site_id"), params.get("location_id")

    site, error = club_for_role(event, site_id, allowed=("content_editor",))
    if error:
        return error

    if method == "POST" and not location_id:
        location = {"site_id": site_id, "location_id": str(uuid.uuid4()), "address": ""}
        error = _apply_fields(location, json_body(event))
        if error:
            return json_response(400, {"error": error})
        locations_table.put_item(Item=location)
        return json_response(201, location)

    location = locations_table.get_item(Key={"site_id": site_id, "location_id": location_id}).get("Item") if location_id else None
    if location is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(location, json_body(event))
        if error:
            return json_response(400, {"error": error})
        locations_table.put_item(Item=location)
        refresh_site(site_id)
        return json_response(200, location)

    if method == "DELETE":
        games = schedule_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        in_use = sum(1 for g in games if g.get("location_id") == location_id)
        if in_use:
            return json_response(400, {"error": f"{in_use} scheduled item(s) use “{location['name']}”. Change them first."})
        locations_table.delete_item(Key={"site_id": site_id, "location_id": location_id})
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
