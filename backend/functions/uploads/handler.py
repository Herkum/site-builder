import json
import os
import time
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config

from common import (access_blocked, audited, caller_email, caller_families, json_response, player_may_sign_in, staff_member)

# Explicit region and SigV4: otherwise boto3 signs for S3's global endpoint,
# whose redirect to the regional one a browser can't follow on a signed
# upload.
s3 = boto3.client(
    "s3",
    region_name=os.environ["AWS_REGION"],
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]
dynamodb = boto3.resource("dynamodb")
uploads_table = dynamodb.Table(os.environ["UPLOADS_TABLE_NAME"])
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])

# Public uploads are stored per club and by what they're for
# (docs/architecture.md, File storage): uploads/<site_id>/<category>/<uuid>.<ext>
# (CATEGORIES; the editor sends the screen it was uploaded from), for staff of that club or someone with a
# family role there (parents and players upload photos). Each gets an
# Uploads catalog row (who, when, what), which the family Lambda checks for
# parents' and players' own photos. Nothing deletes old files yet (a
# separate cleanup task, TODO.md); deleting a club removes its prefix.

# No SVG: it can carry script, and uploads are served from the sites origin.
IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
# Videos go in photo albums. iPhone .mov files often only play in Safari.
VIDEO_TYPES = {"video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm"}
# What an upload is for, from the screen it came from: Club Info (logo,
# payment QR codes), Web Builder (blocks, Website Style), Edit Teams, Edit
# Access (staff photos), News, Albums, Players (player photos, also from
# the family portal), Sponsors. Anything else: "other".
CATEGORIES = ("info", "pages", "teams", "staff", "news", "albums", "players", "sponsors", "other")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
# Nothing over 30 MB: a minute or so of phone video. S3 enforces it.
MAX_VIDEO_BYTES = 30 * 1024 * 1024
# The scaled-down preview the editor makes in the browser (a JPEG thumbnail
# of an image, or a still frame of a video), stored beside the original.
MAX_PREVIEW_BYTES = 2 * 1024 * 1024
CACHE_CONTROL = "public, max-age=31536000, immutable"


def _may_upload(site_id, email):
    """Staff of the club, or anyone with a family role there."""
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return False
    if staff_member(site_id, email) is not None:
        return True
    if access_blocked(site_id, email):
        return False
    if caller_families(site, email, pending=True):
        return True
    family = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
    players = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
    for link in family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") == site_id and link.get("kind") == "player":
            player = players.get_item(Key={"site_id": site_id, "player_id": link.get("ref_id")}).get("Item") or {}
            if str(player.get("email") or "").strip().lower() == email and player_may_sign_in(player, datetime.now(timezone.utc).date()):
                return True
    return False


@audited
def handler(event, context):
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    body = json.loads(event.get("body") or "{}")
    site_id = str(body.get("site_id") or "")
    if not _may_upload(site_id, email):
        return json_response(403, {"error": "Uploads are for the club's staff and families."})
    if "preview_for" in body:
        return _preview_for(site_id, email, str(body.get("preview_for") or ""))
    content_type = body.get("content_type")
    if content_type in IMAGE_TYPES:
        extension, max_bytes = IMAGE_TYPES[content_type], MAX_IMAGE_BYTES
    elif content_type in VIDEO_TYPES and body.get("video") is True:
        extension, max_bytes = VIDEO_TYPES[content_type], MAX_VIDEO_BYTES
    else:
        allowed = "a JPEG, PNG, WebP, or GIF image, or an MP4, MOV, or WebM video" if body.get("video") is True else "a JPEG, PNG, WebP, or GIF image"
        return json_response(400, {"error": f"Upload {allowed}."})

    # Every key is a fresh uuid, so the object never changes and can be
    # cached forever.
    category = body.get("category") if body.get("category") in CATEGORIES else "other"
    name = f"uploads/{site_id}/{category}/{uuid.uuid4()}"
    key = f"{name}.{extension}"
    now = int(time.time() * 1000)
    row = {"site_id": site_id, "upload_key": key, "uploader": email, "uploader_sub": claims.get("sub", ""),
           "content_type": content_type, "category": category, "screen": str(body.get("screen") or "")[:30],
           "created_at": now}
    result = {"upload": _presign(key, content_type, max_bytes), "url": f"{SITES_ORIGIN}/{key}"}
    if body.get("preview") is True:
        preview_key = f"{name}.preview.jpg"
        result["preview_upload"] = _presign(preview_key, "image/jpeg", MAX_PREVIEW_BYTES)
        result["preview_url"] = f"{SITES_ORIGIN}/{preview_key}"
        row["preview_key"] = preview_key
    uploads_table.put_item(Item=row)
    return json_response(200, result)


def _preview_for(site_id, email, url):
    """A preview for a photo already uploaded (Albums' "Make previews"):
    staff only, for this club's uploads; stored beside it as
    <name>.preview.jpg."""
    if not staff_member(site_id, email):
        return json_response(403, {"error": "Only the club's staff make previews."})
    prefix = f"{SITES_ORIGIN}/uploads/{site_id}/"
    key = url[len(SITES_ORIGIN) + 1:] if url.startswith(prefix) else ""
    name, dot, extension = key.rpartition(".")
    if not dot or extension.lower() not in {"jpg", "jpeg", "png", "webp", "gif"} or ".preview" in name or "/../" in key:
        return json_response(400, {"error": "That isn't one of this club's photos."})
    preview_key = f"{name}.preview.jpg"
    row = uploads_table.get_item(Key={"site_id": site_id, "upload_key": key}).get("Item")
    if row:
        row["preview_key"] = preview_key
        uploads_table.put_item(Item=row)
    return json_response(200, {"preview_upload": _presign(preview_key, "image/jpeg", MAX_PREVIEW_BYTES),
                               "preview_url": f"{SITES_ORIGIN}/{preview_key}"})


def _presign(key, content_type, max_bytes):
    # A presigned POST (rather than PUT) is what lets S3 enforce a size cap.
    return s3.generate_presigned_post(
        Bucket=SITES_BUCKET,
        Key=key,
        Fields={"Content-Type": content_type, "Cache-Control": CACHE_CONTROL},
        Conditions=[
            {"Content-Type": content_type},
            {"Cache-Control": CACHE_CONTROL},
            ["content-length-range", 1, max_bytes],
        ],
        ExpiresIn=600,
    )
