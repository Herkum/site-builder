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
ALLOWED_CONTENT_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
MAX_BYTES = 10 * 1024 * 1024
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
    if content_type not in ALLOWED_CONTENT_TYPES:
        return _response(400, {"error": "Upload a JPEG, PNG, WebP, or GIF image."})

    # Every key is a fresh uuid, so the object never changes and can be
    # cached forever.
    key = f"uploads/{owner_id}/{uuid.uuid4()}.{ALLOWED_CONTENT_TYPES[content_type]}"

    # A presigned POST (rather than PUT) is what lets S3 enforce a size cap.
    upload = s3.generate_presigned_post(
        Bucket=SITES_BUCKET,
        Key=key,
        Fields={"Content-Type": content_type, "Cache-Control": CACHE_CONTROL},
        Conditions=[
            {"Content-Type": content_type},
            {"Cache-Control": CACHE_CONTROL},
            ["content-length-range", 1, MAX_BYTES],
        ],
        ExpiresIn=300,
    )
    return _response(200, {"upload": upload, "url": f"{SITES_ORIGIN}/{key}"})
