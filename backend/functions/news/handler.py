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
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

KINDS = ("news", "event")
TEXT_LIMITS = {"title": 150, "time": 60, "location": 150, "image": 500, "body": 5000}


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


def _valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def _apply_fields(post, body):
    """Copies editable fields from body onto post; returns an error or None.

    `date` is when a news story goes up (hidden before it) or the day of an
    event. `end_date` is optional: the day a story comes down, or an
    event's last day. Both renderers apply these windows (see
    `_active_news` in renderer.py)."""
    if "kind" in body:
        if body.get("kind") not in KINDS:
            return "Choose News or Event."
        post["kind"] = body["kind"]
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
    if not post.get("title"):
        return "Give it a title."
    if not post.get("date"):
        return "Events need a date." if post.get("kind") == "event" else "Choose the date the story goes up."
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

    site, error = _club_for_admin(event, site_id)
    if error:
        return error

    if method == "POST" and not post_id:
        post = {"site_id": site_id, "post_id": str(uuid.uuid4()), "kind": "news", "end_date": ""}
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
