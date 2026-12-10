import json
import os
import time
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])

# Fields a coach may edit on a team they coach. Name, season, and who
# coaches it stay with admins.
COACH_FIELDS = {"description", "photo"}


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


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _apply_fields(team, body, site_id, fields):
    """Copies the allowed fields from body onto team; returns an error or None."""
    if "name" in fields and "name" in body:
        team["name"] = str(body.get("name") or "").strip()[:100]
    if "season_id" in fields and "season_id" in body:
        season_id = body.get("season_id") or ""
        if season_id and not seasons_table.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item"):
            return "That season doesn't exist."
        team["season_id"] = season_id
    if "division" in fields and "division" in body:
        team["division"] = str(body.get("division") or "").strip()[:60]
    if "description" in fields and "description" in body:
        team["description"] = str(body.get("description") or "")[:2000]
    if "photo" in fields and "photo" in body:
        team["photo"] = str(body.get("photo") or "")[:500]
    if "coach_emails" in fields and "coach_emails" in body:
        emails = body.get("coach_emails") or []
        if not isinstance(emails, list):
            return "Invalid coaches."
        emails = sorted({str(e).strip().lower() for e in emails})
        staff = {
            m["email"]
            for m in staff_table.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        }
        if any(e not in staff for e in emails):
            return "Coaches must be on the club staff."
        team["coach_emails"] = emails
    if not team.get("name"):
        return "Give the team a name."
    return None


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, team_id = params.get("site_id"), params.get("team_id")

    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return _response(404, {"error": "not found"})
    is_admin = member["role"] == "admin"
    all_fields = {"name", "season_id", "division", "description", "photo", "coach_emails"}

    if method == "POST" and not team_id:
        if not is_admin:
            return _response(403, {"error": "Only club admins can add teams."})
        team = {
            "site_id": site_id,
            "team_id": str(uuid.uuid4()),
            "coach_emails": [],
            # New teams go to the end; order is only ever set here.
            "order": int(time.time() * 1000),
        }
        error = _apply_fields(team, _body(event), site_id, all_fields)
        if error:
            return _response(400, {"error": error})
        teams_table.put_item(Item=team)
        return _response(201, team)

    team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id else None
    if team is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        if is_admin:
            fields = all_fields | {"order"}
        elif email in (team.get("coach_emails") or []):
            fields = COACH_FIELDS
        else:
            return _response(403, {"error": "You can only edit teams you coach."})
        body = _body(event)
        error = _apply_fields(team, body, site_id, fields)
        if error:
            return _response(400, {"error": error})
        if "order" in fields and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
            team["order"] = body["order"]
        teams_table.put_item(Item=team)
        return _response(200, team)

    if method == "DELETE":
        if not is_admin:
            return _response(403, {"error": "Only club admins can delete teams."})
        teams_table.delete_item(Key={"site_id": site_id, "team_id": team_id})
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
