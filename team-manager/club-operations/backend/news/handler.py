# COPY of backend/functions/news/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import uuid

import common
from common import db

api = common.Api(__name__)

# News stories (events are schedule rows). A story can link an album
# (album_id). `tags`: its labels.
TEXT_LIMITS = {"title": 150, "image": 500, "image_preview": 500, "body": 5000}
EDITORS = ("content_editor",)  # and Admins


def _apply_fields(post, body):
    """Copies editable fields onto post, or raises Bad. `date` is when it
    goes up, `end_date` its optional last day."""
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            value = str(body.get(field) or "")
            post[field] = value[:limit] if field == "body" else value.strip()[:limit]
    common.keep_preview(post, "image")
    for field in ("date", "end_date"):
        if field in body:
            value = body.get(field) or ""
            if value and not common.valid_date(value):
                raise common.Bad("Dates must be YYYY-MM-DD.")
            post[field] = value
    if "tags" in body:
        post["tags"], error = common.clean_tags(body.get("tags"))
        if error:
            raise common.Bad(error)
    if "album_id" in body:
        album_id = str(body.get("album_id") or "")
        if album_id and not db.albums.get_item(Key={"site_id": post["site_id"], "album_id": album_id}).get("Item"):
            raise common.Bad("That photo album doesn't exist.")
        post["album_id"] = album_id
    if not post.get("title"):
        raise common.Bad("Give it a title.")
    if not post.get("date"):
        raise common.Bad("Choose the date the story goes up.")
    # ISO dates compare correctly as strings.
    if post.get("end_date") and post["end_date"] < post["date"]:
        raise common.Bad("The end date is before the start date.")


def _save(post):
    db.news.put_item(Item=post)
    common.refresh_site(post["site_id"])


@api.route("POST /sites/{site_id}/news", who=EDITORS)
def create(req):
    post = {"site_id": req.site_id, "post_id": str(uuid.uuid4()), "end_date": "", "album_id": "", "tags": [],
            **dict.fromkeys(TEXT_LIMITS, "")}
    _apply_fields(post, req.body)
    _save(post)
    return 201, post


@api.route("PUT /sites/{site_id}/news/{post_id}", who=EDITORS)
def update(req):
    post = req.get_or_404(db.news, post_id=req.params.get("post_id"))
    _apply_fields(post, req.body)
    _save(post)
    return 200, post


@api.route("DELETE /sites/{site_id}/news/{post_id}", who=EDITORS)
def delete(req):
    req.get_or_404(db.news, post_id=req.params.get("post_id"))
    db.news.delete_item(Key={"site_id": req.site_id, "post_id": req.params["post_id"]})
    common.refresh_site(req.site_id)
    return 204, {}


handler = api
