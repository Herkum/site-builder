import json
import os
import re
import time
from decimal import Decimal
from urllib.parse import unquote

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
ROLES = ("admin", "coach")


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


def _club_for_admin(event, site_id):
    """(site, error_response): the club, if the caller is one of its admins."""
    email = _caller_email(event)
    if not email:
        return None, _response(401, {"error": "unauthorized"})
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, _response(404, {"error": "not found"})
    if member["role"] != "admin":
        return None, _response(403, {"error": "Only club admins can do that."})
    return site, None


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _query_all(table, site_id):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _admin_count(site_id):
    return sum(1 for m in _query_all(staff_table, site_id) if m.get("role") == "admin")


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id = params.get("site_id")
    target = unquote(params.get("email") or "").strip().lower()

    site, error = _club_for_admin(event, site_id)
    if error:
        return error

    # Adding someone is just writing their row: there's no separate invite
    # to accept. They see the club the next time they sign in with this
    # email, or as soon as they create an account with it.
    if method == "POST" and not target:
        body = _body(event)
        email = str(body.get("email") or "").strip().lower()
        role = body.get("role")
        if not EMAIL_RE.match(email) or len(email) > 254:
            return _response(400, {"error": "Enter a valid email address."})
        if role not in ROLES:
            return _response(400, {"error": "Choose a role."})
        if staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
            return _response(409, {"error": f"{email} is already on the staff."})
        member = {
            "site_id": site_id,
            "email": email,
            "role": role,
            "name": str(body.get("name") or "").strip()[:100],
            "added_at": int(time.time() * 1000),
            "added_by": _caller_email(event),
        }
        staff_table.put_item(Item=member)
        return _response(201, member)

    member = staff_table.get_item(Key={"site_id": site_id, "email": target}).get("Item") if target else None
    if member is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        body = _body(event)
        if "role" in body:
            if body["role"] not in ROLES:
                return _response(400, {"error": "Choose a role."})
            if member["role"] == "admin" and body["role"] != "admin" and _admin_count(site_id) <= 1:
                return _response(400, {"error": "A club needs at least one admin."})
            member["role"] = body["role"]
        if "name" in body:
            member["name"] = str(body.get("name") or "").strip()[:100]
        staff_table.put_item(Item=member)
        return _response(200, member)

    if method == "DELETE":
        if member["role"] == "admin" and _admin_count(site_id) <= 1:
            return _response(400, {"error": "A club needs at least one admin."})
        staff_table.delete_item(Key={"site_id": site_id, "email": target})
        # Unassign them from any teams they coached.
        for team in _query_all(teams_table, site_id):
            if target in (team.get("coach_emails") or []):
                team["coach_emails"] = [e for e in team["coach_emails"] if e != target]
                teams_table.put_item(Item=team)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
