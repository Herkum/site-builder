# COPY of backend/functions/locations/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import uuid

from boto3.dynamodb.conditions import Key

import common
from common import db

api = common.Api(__name__)

# Saved venues: schedule rows point at one by location_id, resolved at render
# time, so a rename updates every row. `address` is the whole line (maps, the
# website); `street`, `city`, `state` and `zip` are its parts, and make it
# when they're sent. Locations from before the parts have the line only.
TEXT_LIMITS = {"name": 100, "address": 200}
PART_LIMITS = {"street": 100, "city": 60, "state": 20, "zip": 12}
EDITORS = ("content_editor",)  # and Admins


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
        raise common.Bad("Give the location a name.")


@api.route("POST /sites/{site_id}/locations", who=EDITORS)
def create(req):
    location = {"site_id": req.site_id, "location_id": str(uuid.uuid4()), "address": ""}
    _apply_fields(location, req.body)
    db.locations.put_item(Item=location)
    return 201, location


@api.route("PUT /sites/{site_id}/locations/{location_id}", who=EDITORS)
def update(req):
    location = req.get_or_404(db.locations, location_id=req.params.get("location_id"))
    _apply_fields(location, req.body)
    db.locations.put_item(Item=location)
    common.refresh_site(req.site_id)
    return 200, location


@api.route("DELETE /sites/{site_id}/locations/{location_id}", who=EDITORS)
def delete(req):
    location = req.get_or_404(db.locations, location_id=req.params.get("location_id"))
    games = db.schedule.query(KeyConditionExpression=Key("site_id").eq(req.site_id)).get("Items", [])
    in_use = sum(1 for g in games if g.get("location_id") == location["location_id"])
    if in_use:
        raise common.Bad(f"{in_use} scheduled item(s) use “{location['name']}”. Change them first.")
    db.locations.delete_item(Key={"site_id": req.site_id, "location_id": location["location_id"]})
    return 204, {}


handler = api
