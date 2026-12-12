import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])

DATE_FIELDS = ("start_date", "end_date", "registration_opens", "registration_closes")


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


def _valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def _earliest_today():
    """Today's date in the furthest-behind time zone (UTC-12). Clubs pick
    dates in their own local time, so "is this in the future" has to accept
    a date that's tomorrow for them even when UTC has already moved on to
    it (a Pacific evening is already the next day in UTC)."""
    return (datetime.now(timezone.utc) - timedelta(hours=12)).date().isoformat()


def _check_future(season):
    """New seasons must be planned ahead: they start and end after today,
    and registration can't open or close in the past (today is fine).
    Only checked on create, so a running season can still be corrected."""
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
            if value and not _valid_date(value):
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


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, season_id = params.get("site_id"), params.get("season_id")

    site, error = _club_for_admin(event, site_id)
    if error:
        return error

    if method == "POST" and not season_id:
        season = {"site_id": site_id, "season_id": str(uuid.uuid4())}
        error = _apply_fields(season, _body(event)) or _check_future(season)
        if error:
            return _response(400, {"error": error})
        seasons_table.put_item(Item=season)
        return _response(201, season)

    season = seasons_table.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item") if season_id else None
    if season is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(season, _body(event))
        if error:
            return _response(400, {"error": error})
        seasons_table.put_item(Item=season)
        return _response(200, season)

    if method == "DELETE":
        teams = teams_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        in_use = [t["name"] for t in teams if t.get("season_id") == season_id]
        if in_use:
            return _response(400, {"error": f"Move or delete this season's teams first ({', '.join(in_use)})."})
        seasons_table.delete_item(Key={"site_id": site_id, "season_id": season_id})
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
