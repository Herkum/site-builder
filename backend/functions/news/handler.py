import json
import os
import uuid
from datetime import datetime
from decimal import Decimal

import boto3

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
news_table = dynamodb.Table(os.environ["NEWS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# News stories. Events live on the schedule (the schedule Lambda), and the
# News & Events block shows both. A story can link a photo album
# (album_id, the albums Lambda); the block shows a "Photos" link to it.
TEXT_LIMITS = {"title": 150, "image": 500, "body": 5000}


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


def _apply_fields(post, body):
    """Copies editable fields from body onto post; returns an error or None.

    `date` is when a story goes up (hidden before it); `end_date` is the
    optional last day it shows. Both renderers apply that window (see
    `_current_posts` in renderer.py)."""
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            value = str(body.get(field) or "")
            post[field] = value[:limit] if field == "body" else value.strip()[:limit]
    for field in ("date", "end_date"):
        if field in body:
            value = body.get(field) or ""
            if value and not _valid_date(value):
                return "Dates must be YYYY-MM-DD."
            post[field] = value
    if "album_id" in body:
        album_id = str(body.get("album_id") or "")
        if album_id and not albums_table.get_item(Key={"site_id": post["site_id"], "album_id": album_id}).get("Item"):
            return "That photo album doesn't exist."
        post["album_id"] = album_id
    if not post.get("title"):
        return "Give it a title."
    if not post.get("date"):
        return "Choose the date the story goes up."
    # ISO dates compare correctly as strings.
    if post.get("end_date") and post["end_date"] < post["date"]:
        return "The end date is before the start date."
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
    site_id, post_id = params.get("site_id"), params.get("post_id")

    site, error = _club_for_admin(event, site_id, allowed=("content_editor",))
    if error:
        return error

    if method == "POST" and not post_id:
        post = {"site_id": site_id, "post_id": str(uuid.uuid4()), "end_date": "", "album_id": ""}
        post.update({field: "" for field in TEXT_LIMITS})
        error = _apply_fields(post, _body(event))
        if error:
            return _response(400, {"error": error})
        news_table.put_item(Item=post)
        _refresh_site(site_id)
        return _response(201, post)

    post = news_table.get_item(Key={"site_id": site_id, "post_id": post_id}).get("Item") if post_id else None
    if post is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(post, _body(event))
        if error:
            return _response(400, {"error": error})
        news_table.put_item(Item=post)
        _refresh_site(site_id)
        return _response(200, post)

    if method == "DELETE":
        news_table.delete_item(Key={"site_id": site_id, "post_id": post_id})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
