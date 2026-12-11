import json
import os
import uuid

import boto3
from botocore.client import Config

# Explicit region_name + SigV4 are required: without them boto3 signs
# against S3's global endpoint, which redirects buckets outside us-east-1 to
# their regional endpoint - a redirect a browser can't follow on a signed
# upload (the signature doesn't match the new host).
s3 = boto3.client(
    "s3",
    region_name=os.environ["AWS_REGION"],
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]

# No SVG: it can carry script, and uploads are served from the sites origin.
IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
# Videos go in photo albums. iPhone .mov files often only play in Safari.
VIDEO_TYPES = {"video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm"}
MAX_IMAGE_BYTES = 10 * 1024 * 1024
# Nothing over 30 MB: a minute or so of phone video. S3 enforces it.
MAX_VIDEO_BYTES = 30 * 1024 * 1024
# The scaled-down preview the editor makes in the browser (a JPEG thumbnail
# of an image, or a still frame of a video), stored beside the original.
MAX_PREVIEW_BYTES = 2 * 1024 * 1024
CACHE_CONTROL = "public, max-age=31536000, immutable"


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body),
    }


def handler(event, context):
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    owner_id = claims.get("sub")
    if not owner_id or str(claims.get("email_verified")).lower() != "true":
        return _response(401, {"error": "unauthorized"})

    body = json.loads(event.get("body") or "{}")
    content_type = body.get("content_type")
    if content_type in IMAGE_TYPES:
        extension, max_bytes = IMAGE_TYPES[content_type], MAX_IMAGE_BYTES
    elif content_type in VIDEO_TYPES and body.get("video") is True:
        extension, max_bytes = VIDEO_TYPES[content_type], MAX_VIDEO_BYTES
    else:
        allowed = "a JPEG, PNG, WebP, or GIF image, or an MP4, MOV, or WebM video" if body.get("video") is True else "a JPEG, PNG, WebP, or GIF image"
        return _response(400, {"error": f"Upload {allowed}."})

    # Every key is a fresh uuid, so the object never changes and can be
    # cached forever.
    name = f"uploads/{owner_id}/{uuid.uuid4()}"
    key = f"{name}.{extension}"
    result = {"upload": _presign(key, content_type, max_bytes), "url": f"{SITES_ORIGIN}/{key}"}
    if body.get("preview") is True:
        preview_key = f"{name}.preview.jpg"
        result["preview_upload"] = _presign(preview_key, "image/jpeg", MAX_PREVIEW_BYTES)
        result["preview_url"] = f"{SITES_ORIGIN}/{preview_key}"
    return _response(200, result)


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
