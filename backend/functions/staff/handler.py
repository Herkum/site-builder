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
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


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
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, _response(404, {"error": "not found"})
    if not _roles(member) & ({"admin"} | set(allowed)):
        return None, _response(403, {"error": "Your role in this club can't do that."})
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


# Public profile shown by the Contact block when show_on_site is true. The
# sign-in email is only shown with show_email; nothing else here is private.
PROFILE_TEXT = {"name": 100, "title": 100, "photo": 500, "bio": 2000, "phone": 40}
PROFILE_FLAGS = ("show_on_site", "show_email")


def _apply_profile(member, body):
    """Copies profile fields from body onto member; returns an error or None."""
    for field, limit in PROFILE_TEXT.items():
        if field in body:
            value = str(body.get(field) or "")
            member[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    for flag in PROFILE_FLAGS:
        if flag in body:
            member[flag] = body.get(flag) is True
    if member.get("show_on_site") and not member.get("name"):
        return "Add their name to show them on the website."
    return None


def _admin_count(site_id):
    return sum(1 for m in _query_all(staff_table, site_id) if "admin" in _roles(m))


def _parse_roles(body):
    """The roles in a request: `roles` (a list), or a single legacy `role`.
    Returns (roles, error)."""
    roles = body.get("roles") if "roles" in body else [body.get("role")]
    if not isinstance(roles, list) or not roles or any(r not in ROLES for r in roles):
        return None, "Choose at least one role."
    return sorted(set(roles), key=ROLES.index), None


def _unassign_from_teams(site_id, email):
    """Someone who's no longer a coach stops coaching their teams."""
    for team in _query_all(teams_table, site_id):
        if email in (team.get("coach_emails") or []):
            team["coach_emails"] = [e for e in team["coach_emails"] if e != email]
            teams_table.put_item(Item=team)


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
        roles, error = _parse_roles(body)
        if not EMAIL_RE.match(email) or len(email) > 254:
            return _response(400, {"error": "Enter a valid email address."})
        if error:
            return _response(400, {"error": error})
        if staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
            return _response(409, {"error": f"{email} is already on the staff."})
        member = {
            "site_id": site_id,
            "email": email,
            "roles": roles,
            **{field: "" for field in PROFILE_TEXT},
            **{flag: False for flag in PROFILE_FLAGS},
            "added_at": int(time.time() * 1000),
            "added_by": _caller_email(event),
        }
        error = _apply_profile(member, body)
        if error:
            return _response(400, {"error": error})
        staff_table.put_item(Item=member)
        _refresh_site(site_id)
        return _response(201, member)

    member = staff_table.get_item(Key={"site_id": site_id, "email": target}).get("Item") if target else None
    if member is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        body = _body(event)
        was_coach = "coach" in _roles(member)
        if "roles" in body or "role" in body:
            roles, error = _parse_roles(body)
            if error:
                return _response(400, {"error": error})
            if "admin" in _roles(member) and "admin" not in roles and _admin_count(site_id) <= 1:
                return _response(400, {"error": "A club needs at least one admin."})
            member["roles"] = roles
            member.pop("role", None)
        error = _apply_profile(member, body)
        if error:
            return _response(400, {"error": error})
        staff_table.put_item(Item=member)
        if was_coach and "coach" not in _roles(member):
            _unassign_from_teams(site_id, target)
        _refresh_site(site_id)
        return _response(200, member)

    if method == "DELETE":
        if "admin" in _roles(member) and _admin_count(site_id) <= 1:
            return _response(400, {"error": "A club needs at least one admin."})
        staff_table.delete_item(Key={"site_id": site_id, "email": target})
        _unassign_from_teams(site_id, target)
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
