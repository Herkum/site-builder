import json
import os
import re
import uuid
from datetime import datetime
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
news_table = dynamodb.Table(os.environ["NEWS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
mediaconvert = boto3.client("mediaconvert", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]
MEDIACONVERT_ROLE_ARN = os.environ["MEDIACONVERT_ROLE_ARN"]

# Photo albums (like basketball-website's albums): a title, a date, and
# photos and videos uploaded through the uploads Lambda. Each item is
# {src, caption, type ("image"/"video"), preview}: `preview` is the
# scaled-down JPEG the editor makes in the browser (a thumbnail, or a
# video's still frame); pages show it and open `src` in full. Each album
# with photos gets its own published page (<slug>/photos/<album_id>/), and
# news stories, games, and events can link to one by album_id. Managed by
# admins and content editors (Edit Content > Photos).
#
# Videos are converted to H.264 MP4 by AWS MediaConvert, since phones
# record HEVC (.mov) that most browsers can't play. Saving an album starts
# a job for each new uploaded video and marks it `status: "processing"`
# (pages skip it); the media Lambda swaps in the MP4 when the job finishes.
# `conversions` maps each original to its result ({src, still},
# "processing", or "failed"), and every save re-applies it, so a stale
# editor that still sends the original can't restart a job or bring the
# original back.
TEXT_LIMITS = {"title": 100, "description": 2000}
MAX_PHOTOS = 200
URL_RE = re.compile(r"https?://\S{1,490}")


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


def _query_all(table, site_id):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def _photos(value):
    """The photos in a request as [{src, caption, type, preview}], or None
    if invalid."""
    if not isinstance(value, list) or len(value) > MAX_PHOTOS:
        return None
    photos = []
    for item in value:
        if not isinstance(item, dict):
            return None
        src = str(item.get("src") or "").strip()
        preview = str(item.get("preview") or "").strip()
        if not URL_RE.fullmatch(src) or (preview and not URL_RE.fullmatch(preview)):
            return None
        photos.append({
            "src": src,
            "caption": str(item.get("caption") or "").strip()[:200],
            "type": "video" if item.get("type") == "video" else "image",
            "preview": preview,
        })
    return photos


def _upload_key(url):
    """The S3 key of one of our uploads, or None for any other URL."""
    prefix = f"{SITES_ORIGIN}/"
    key = url[len(prefix):] if url.startswith(prefix) else ""
    return key if key.startswith("uploads/") and "/" in key[len("uploads/"):] else None


def _job_settings(key):
    """H.264/AAC MP4 (web-optimized, phone rotation applied, quality-based
    bitrate capped at 5 Mbps) plus one still frame, written beside the
    original as <name>-web.mp4 and <name>-still.<n>.jpg."""
    folder = key.rsplit("/", 1)[0]
    return {
        "Inputs": [{
            "FileInput": f"s3://{SITES_BUCKET}/{key}",
            "AudioSelectors": {"Audio Selector 1": {"DefaultSelection": "DEFAULT"}},
            "VideoSelector": {"Rotate": "AUTO"},
            "TimecodeSource": "ZEROBASED",
        }],
        "OutputGroups": [
            {
                "Name": "MP4",
                "OutputGroupSettings": {
                    "Type": "FILE_GROUP_SETTINGS",
                    "FileGroupSettings": {"Destination": f"s3://{SITES_BUCKET}/{folder}/"},
                },
                "Outputs": [{
                    "NameModifier": "-web",
                    "ContainerSettings": {"Container": "MP4", "Mp4Settings": {"MoovPlacement": "PROGRESSIVE_DOWNLOAD"}},
                    "VideoDescription": {
                        "CodecSettings": {
                            "Codec": "H_264",
                            "H264Settings": {"RateControlMode": "QVBR", "MaxBitrate": 5000000, "QvbrSettings": {"QvbrQualityLevel": 7}},
                        },
                    },
                    "AudioDescriptions": [{
                        "AudioSourceName": "Audio Selector 1",
                        "CodecSettings": {
                            "Codec": "AAC",
                            "AacSettings": {"Bitrate": 128000, "CodingMode": "CODING_MODE_2_0", "SampleRate": 48000},
                        },
                    }],
                }],
            },
            {
                # Frames at 0s and 1s; the media Lambda uses the last one
                # written (1s in, past any black first frame).
                "Name": "Still",
                "OutputGroupSettings": {
                    "Type": "FILE_GROUP_SETTINGS",
                    "FileGroupSettings": {"Destination": f"s3://{SITES_BUCKET}/{folder}/"},
                },
                "Outputs": [{
                    "NameModifier": "-still",
                    "ContainerSettings": {"Container": "RAW"},
                    "VideoDescription": {
                        "Width": 800,
                        "ScalingBehavior": "DEFAULT",
                        "CodecSettings": {
                            "Codec": "FRAME_CAPTURE",
                            "FrameCaptureSettings": {"FramerateNumerator": 1, "FramerateDenominator": 1, "MaxCaptures": 2, "Quality": 80},
                        },
                    },
                }],
            },
        ],
    }


def _convert_videos(album):
    """Applies finished conversions to the album's videos and starts one for
    each new uploaded video. Items still converting (or failed) get a
    `status` and stay off the site."""
    conversions = album.get("conversions") or {}
    converted = {c["src"] for c in conversions.values() if isinstance(c, dict)}
    for item in album.get("photos", []):
        item.pop("status", None)
        if item["type"] != "video" or item["src"] in converted:
            continue
        done = conversions.get(item["src"])
        if isinstance(done, dict):
            item["src"] = done["src"]
            item["preview"] = item["preview"] or done.get("still", "")
            continue
        if done in ("processing", "failed"):
            item["status"] = done
            continue
        key = _upload_key(item["src"])
        if key is None or key.endswith("-web.mp4"):
            continue  # not ours, or already a conversion
        try:
            mediaconvert.create_job(
                Role=MEDIACONVERT_ROLE_ARN,
                Settings=_job_settings(key),
                UserMetadata={"app": "site-builder", "site_id": album["site_id"], "album_id": album["album_id"], "src": item["src"]},
            )
            conversions[item["src"]] = "processing"
        except Exception as e:  # noqa: BLE001
            print(f"conversion failed to start for {item['src']}: {e!r}")
            conversions[item["src"]] = "failed"
        item["status"] = conversions[item["src"]]
    # Forget conversions for videos no longer in the album.
    shown = {item["src"] for item in album.get("photos", [])}
    album["conversions"] = {
        original: result
        for original, result in conversions.items()
        if original in shown or (isinstance(result, dict) and result["src"] in shown)
    }


def _apply_fields(album, body):
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            value = str(body.get(field) or "")
            album[field] = value[:limit] if field == "description" else value.strip()[:limit]
    if "date" in body:
        value = body.get("date") or ""
        if value and not _valid_date(value):
            return "Dates must be YYYY-MM-DD."
        album["date"] = value
    if "photos" in body:
        photos = _photos(body.get("photos"))
        if photos is None:
            return f"An album holds up to {MAX_PHOTOS} uploaded photos and videos."
        album["photos"] = photos
    if not album.get("title"):
        return "Give the album a title."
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
    site_id, album_id = params.get("site_id"), params.get("album_id")

    site, error = _club_for_admin(event, site_id, allowed=("content_editor",))
    if error:
        return error

    if method == "POST" and not album_id:
        album = {"site_id": site_id, "album_id": str(uuid.uuid4()), "date": "", "description": "", "photos": [], "conversions": {}}
        error = _apply_fields(album, _body(event))
        if error:
            return _response(400, {"error": error})
        # Only once the save is valid, so a refused save starts no jobs.
        _convert_videos(album)
        albums_table.put_item(Item=album)
        _refresh_site(site_id)
        return _response(201, album)

    album = albums_table.get_item(Key={"site_id": site_id, "album_id": album_id}).get("Item") if album_id else None
    if album is None:
        return _response(404, {"error": "not found"})

    if method == "PUT":
        error = _apply_fields(album, _body(event))
        if error:
            return _response(400, {"error": error})
        _convert_videos(album)
        albums_table.put_item(Item=album)
        _refresh_site(site_id)
        return _response(200, album)

    if method == "DELETE":
        linked = sum(1 for row in _query_all(news_table, site_id) + _query_all(schedule_table, site_id) if row.get("album_id") == album_id)
        if linked:
            return _response(400, {"error": f"{linked} news or schedule item(s) link to “{album['title']}”. Unlink them first."})
        albums_table.delete_item(Key={"site_id": site_id, "album_id": album_id})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
