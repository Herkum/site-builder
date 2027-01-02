# COPY of backend/functions/uploads/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import os
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config

import common
from common import db

api = common.Api(__name__)

# Explicit region and SigV4: otherwise boto3 signs for S3's global endpoint,
# whose redirect to the regional one a browser can't follow on a signed
# upload.
s3 = boto3.client(
    "s3",
    region_name=os.environ["AWS_REGION"],
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)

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
    """Staff of the club, anyone with a family role there, or one of its
    Sponsors (their logo)."""
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return False
    if common.staff_member(site_id, email) is not None:
        return True
    if common.access_blocked(site_id, email):
        return False
    if common.caller_families(site, email, pending=True):
        return True
    family = db.family
    players = db.players
    for link in family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") == site_id and link.get("kind") == "player":
            player = players.get_item(Key={"site_id": site_id, "player_id": link.get("ref_id")}).get("Item") or {}
            if common.lower(player.get("email")) == email and common.player_may_sign_in(player, datetime.now(timezone.utc).date()):
                return True
        if link.get("site_id") == site_id and link.get("kind") == "sponsor":
            sponsors = db.sponsors
            sponsor = sponsors.get_item(Key={"site_id": site_id, "sponsor_id": link.get("ref_id")}).get("Item") or {}
            if str(sponsor.get("owner_email") or "").lower() == email:
                return True
    return False


@api.route("POST /uploads", who=common.SIGNED_IN)
def upload(req):
    email, body = req.email, req.body
    site_id = str(body.get("site_id") or "")
    if not _may_upload(site_id, email):
        raise common.Forbidden("Uploads are for the club's staff, families and sponsors.")
    if "preview_for" in body:
        return _preview_for(site_id, email, str(body.get("preview_for") or ""))
    content_type = body.get("content_type")
    if content_type in IMAGE_TYPES:
        extension, max_bytes = IMAGE_TYPES[content_type], MAX_IMAGE_BYTES
    elif content_type in VIDEO_TYPES and body.get("video") is True:
        extension, max_bytes = VIDEO_TYPES[content_type], MAX_VIDEO_BYTES
    else:
        allowed = "a JPEG, PNG, WebP, or GIF image, or an MP4, MOV, or WebM video" if body.get("video") is True else "a JPEG, PNG, WebP, or GIF image"
        raise common.Bad(f"Upload {allowed}.")

    # Every key is a fresh uuid, so the object never changes and can be
    # cached forever.
    category = body.get("category") if body.get("category") in CATEGORIES else "other"
    if category == "albums":  # the plan's album space
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item") or {"site_id": site_id}
        full = common.album_space_full(site, s3)
        if full:
            raise common.Forbidden(full)
    name = f"uploads/{site_id}/{category}/{uuid.uuid4()}"
    key = f"{name}.{extension}"
    now = common.now_ms()
    row = {"site_id": site_id, "upload_key": key, "uploader": email, "uploader_sub": common.caller_claims(req.event).get("sub", ""),
           "content_type": content_type, "category": category, "screen": str(body.get("screen") or "")[:30],
           "created_at": now}
    result = {"upload": _presign(key, content_type, max_bytes), "url": f"{common.SITES_ORIGIN}/{key}"}
    if body.get("preview") is True:
        preview_key = f"{name}.preview.jpg"
        result["preview_upload"] = _presign(preview_key, "image/jpeg", MAX_PREVIEW_BYTES)
        result["preview_url"] = f"{common.SITES_ORIGIN}/{preview_key}"
        row["preview_key"] = preview_key
    db.uploads.put_item(Item=row)
    return 200, result


@api.route("GET /sites/{site_id}/storage", who=common.staff("content_editor"))
def storage(req):
    """How much of the plan's album space the club uses, and each album's
    (Content › Photos)."""
    catalog = common.album_catalog(req.site_id, s3)
    limit = int(common.plan_limits(req.site)["storage_gb"] or 0) * common.GB
    return 200, {"used_bytes": catalog["total"], "limit_bytes": limit, "albums": catalog["albums"], "loose": catalog["loose"]}


def _preview_for(site_id, email, url):
    """A preview for a photo already uploaded (Albums' "Make previews"):
    staff only, for this club's uploads; stored beside it as
    <name>.preview.jpg."""
    if not common.staff_member(site_id, email):
        raise common.Forbidden("Only the club's staff make previews.")
    prefix = f"{common.SITES_ORIGIN}/uploads/{site_id}/"
    key = url[len(common.SITES_ORIGIN) + 1:] if url.startswith(prefix) else ""
    name, dot, extension = key.rpartition(".")
    if not dot or extension.lower() not in {"jpg", "jpeg", "png", "webp", "gif"} or ".preview" in name or "/../" in key:
        raise common.Bad("That isn't one of this club's photos.")
    preview_key = f"{name}.preview.jpg"
    row = db.uploads.get_item(Key={"site_id": site_id, "upload_key": key}).get("Item")
    if row:
        row["preview_key"] = preview_key
        db.uploads.put_item(Item=row)
    return 200, {"preview_upload": _presign(preview_key, "image/jpeg", MAX_PREVIEW_BYTES),
                 "preview_url": f"{common.SITES_ORIGIN}/{preview_key}"}


def _presign(key, content_type, max_bytes):
    # A presigned POST (rather than PUT) is what lets S3 enforce a size cap.
    return s3.generate_presigned_post(
        Bucket=common.SITES_BUCKET,
        Key=key,
        Fields={"Content-Type": content_type, "Cache-Control": CACHE_CONTROL},
        Conditions=[
            {"Content-Type": content_type},
            {"Cache-Control": CACHE_CONTROL},
            ["content-length-range", 1, max_bytes],
        ],
        ExpiresIn=600,
    )


handler = api
