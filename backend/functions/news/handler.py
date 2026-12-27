import os
import uuid

import boto3

from common import (keep_preview, audited, clean_tags, club_for_role, json_body, json_response, refresh_site, valid_date)

dynamodb = boto3.resource("dynamodb")
news_table = dynamodb.Table(os.environ["NEWS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])

# News stories (events are schedule rows). A story can link an album
# (album_id). `tags`: its labels.
TEXT_LIMITS = {"title": 150, "image": 500, "image_preview": 500, "body": 5000}


def _apply_fields(post, body):
    """Copies editable fields onto post; returns an error or None. `date` is
    when it goes up, `end_date` its optional last day."""
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            value = str(body.get(field) or "")
            post[field] = value[:limit] if field == "body" else value.strip()[:limit]
    keep_preview(post, "image")
    for field in ("date", "end_date"):
        if field in body:
            value = body.get(field) or ""
            if value and not valid_date(value):
                return "Dates must be YYYY-MM-DD."
            post[field] = value
    if "tags" in body:
        post["tags"], error = clean_tags(body.get("tags"))
        if error:
            return error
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


@audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, post_id = params.get("site_id"), params.get("post_id")

    site, error = club_for_role(event, site_id, allowed=("content_editor",))
    if error:
        return error

    if method == "POST" and not post_id:
        post = {"site_id": site_id, "post_id": str(uuid.uuid4()), "end_date": "", "album_id": "", "tags": []}
        post.update({field: "" for field in TEXT_LIMITS})
        error = _apply_fields(post, json_body(event))
        if error:
            return json_response(400, {"error": error})
        news_table.put_item(Item=post)
        refresh_site(site_id)
        return json_response(201, post)

    post = news_table.get_item(Key={"site_id": site_id, "post_id": post_id}).get("Item") if post_id else None
    if post is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(post, json_body(event))
        if error:
            return json_response(400, {"error": error})
        news_table.put_item(Item=post)
        refresh_site(site_id)
        return json_response(200, post)

    if method == "DELETE":
        news_table.delete_item(Key={"site_id": site_id, "post_id": post_id})
        refresh_site(site_id)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
