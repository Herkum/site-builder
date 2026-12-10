import json
import os
import time
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

import renderer

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
pages_table = dynamodb.Table(os.environ["PAGES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]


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


def _site_pages(site_id):
    pages, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = pages_table.query(**kwargs)
        pages.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return pages
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _existing_keys(prefix):
    keys = set()
    for result in s3.get_paginator("list_objects_v2").paginate(Bucket=SITES_BUCKET, Prefix=prefix):
        keys.update(o["Key"] for o in result.get("Contents", []))
    return keys


def _delete_keys(keys):
    keys = sorted(keys)
    for i in range(0, len(keys), 1000):
        s3.delete_objects(
            Bucket=SITES_BUCKET,
            Delete={"Objects": [{"Key": k} for k in keys[i : i + 1000]], "Quiet": True},
        )


def _publish(site):
    slug = site["slug"]
    pages = _site_pages(site["site_id"])
    ctx = {
        "base_path": f"/{slug}/",
        "css_href": "/_assets/site.css",
        "preview": False,
        "year": datetime.now(timezone.utc).year,
    }

    written = set()
    for page in pages:
        path = page.get("path") or ""
        key = f"{slug}/{path}/index.html" if path else f"{slug}/index.html"
        s3.put_object(
            Bucket=SITES_BUCKET,
            Key=key,
            Body=renderer.render_page(site, pages, page, ctx).encode("utf-8"),
            ContentType="text/html; charset=utf-8",
            # Republishing overwrites the same keys, so viewers must
            # revalidate rather than keep a stale copy (cheap 304 via ETag).
            CacheControl="no-cache",
        )
        written.add(key)

    # Pages that were deleted or moved to a new path since the last publish.
    _delete_keys(_existing_keys(f"{slug}/") - written)

    now = int(time.time() * 1000)
    sites_table.update_item(
        Key={"site_id": site["site_id"]},
        UpdateExpression="SET published_at = :now",
        ExpressionAttributeValues={":now": now},
    )
    return _response(200, {"url": f"{SITES_ORIGIN}/{slug}/", "published_at": now})


def _unpublish(site):
    _delete_keys(_existing_keys(f"{site['slug']}/"))
    sites_table.update_item(
        Key={"site_id": site["site_id"]},
        UpdateExpression="REMOVE published_at",
    )
    return _response(204, {})


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    site_id = (event.get("pathParameters") or {}).get("site_id")
    site, error = _club_for_admin(event, site_id)
    if error:
        return error

    if method == "POST":
        return _publish(site)
    if method == "DELETE":
        return _unpublish(site)
    return _response(400, {"error": "unsupported request"})
