import os
import uuid
from datetime import datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key

from common import (audited, club_for_role, json_body, json_response, valid_date)

dynamodb = boto3.resource("dynamodb")
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])

DATE_FIELDS = ("start_date", "end_date", "registration_opens", "registration_closes")


def _earliest_today():
    """Today in UTC-12, so a date that's still tomorrow for any club passes
    even after UTC moved on."""
    return (datetime.now(timezone.utc) - timedelta(hours=12)).date().isoformat()


def _check_future(season):
    """New seasons start and end after today, and registration can't open or
    close in the past. Create only, so running seasons can be corrected."""
    today = _earliest_today()
    # ISO dates compare correctly as strings.
    if season["start_date"] <= today:
        return "A new season has to start in the future."
    if season["end_date"] <= today:
        return "A new season has to end in the future."
    for field, label in (("registration_opens", "open"), ("registration_closes", "close")):
        if season.get(field) and season[field] < today:
            return f"Registration can't {label} in the past."
    return None


def _apply_fields(season, body):
    """Copies editable fields from body onto season; returns an error or None."""
    if "name" in body:
        season["name"] = str(body.get("name") or "").strip()[:100]
    for field in DATE_FIELDS:
        if field in body:
            value = body.get(field) or ""
            if value and not valid_date(value):
                return "Dates must be YYYY-MM-DD."
            season[field] = value
    if not season.get("name"):
        return "Give the season a name."
    if not season.get("start_date") or not season.get("end_date"):
        return "A season needs a start and end date."
    # ISO dates compare correctly as strings.
    if season["end_date"] < season["start_date"]:
        return "The season ends before it starts."
    opens, closes = season.get("registration_opens"), season.get("registration_closes")
    if opens and closes and closes < opens:
        return "Registration closes before it opens."
    return None


@audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, season_id = params.get("site_id"), params.get("season_id")

    # Admins and Club Managers (club_for_role's default); not Accounting.
    site, error = club_for_role(event, site_id)
    if error:
        return error

    if method == "POST" and not season_id:
        season = {"site_id": site_id, "season_id": str(uuid.uuid4())}
        error = _apply_fields(season, json_body(event)) or _check_future(season)
        if error:
            return json_response(400, {"error": error})
        seasons_table.put_item(Item=season)
        return json_response(201, season)

    season = seasons_table.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item") if season_id else None
    if season is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(season, json_body(event))
        if error:
            return json_response(400, {"error": error})
        seasons_table.put_item(Item=season)
        return json_response(200, season)

    if method == "DELETE":
        teams = teams_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        in_use = [t["name"] for t in teams if t.get("season_id") == season_id]
        if in_use:
            return json_response(400, {"error": f"Move or delete this season's teams first ({', '.join(in_use)})."})
        seasons_table.delete_item(Key={"site_id": site_id, "season_id": season_id})
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
