# COPY of backend/functions/albums/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import os
import re
import uuid

import boto3

import common
from common import db

api = common.Api(__name__)

mediaconvert = boto3.client("mediaconvert", region_name=os.environ["AWS_REGION"])
MEDIACONVERT_ROLE_ARN = os.environ["MEDIACONVERT_ROLE_ARN"]

# Photo albums: items {src, caption, type, preview} (preview: the editor's
# thumbnail or still). Each album with photos gets a page; stories, games, and
# events link one by album_id.
#
# Videos are converted to H.264 MP4 by MediaConvert (phones record HEVC):
# saving starts a job per new video and sets `status: "processing"` (pages
# skip it); the media Lambda swaps the MP4 in. `conversions` (original ->
# {src, still} / "processing" / "failed") is re-applied on every save, so a
# stale editor can't restart a job or restore the original.
TEXT_LIMITS = {"title": 100, "description": 2000}
MAX_PHOTOS = 200
EDITORS = ("content_editor",)  # and Admins
URL_RE = re.compile(r"https?://\S{1,490}")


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


def _job_settings(key):
    """H.264/AAC MP4 (rotation applied, quality-based, max 5 Mbps) and one
    still, as <name>-web.mp4 and <name>-still.<n>.jpg."""
    folder = key.rsplit("/", 1)[0]
    return {
        "Inputs": [{
            "FileInput": f"s3://{common.SITES_BUCKET}/{key}",
            "AudioSelectors": {"Audio Selector 1": {"DefaultSelection": "DEFAULT"}},
            "VideoSelector": {"Rotate": "AUTO"},
            "TimecodeSource": "ZEROBASED",
        }],
        "OutputGroups": [
            {
                "Name": "MP4",
                "OutputGroupSettings": {
                    "Type": "FILE_GROUP_SETTINGS",
                    "FileGroupSettings": {"Destination": f"s3://{common.SITES_BUCKET}/{folder}/"},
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
                    "FileGroupSettings": {"Destination": f"s3://{common.SITES_BUCKET}/{folder}/"},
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
    """Applies finished conversions and starts one per new video; items
    converting or failed get a `status` and stay off the site."""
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
        key = common.upload_key(item["src"])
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
        if value and not common.valid_date(value):
            raise common.Bad("Dates must be YYYY-MM-DD.")
        album["date"] = value
    if "tags" in body:
        album["tags"], error = common.clean_tags(body.get("tags"))
        if error:
            raise common.Bad(error)
    if "photos" in body:
        photos = _photos(body.get("photos"))
        if photos is None:
            raise common.Bad(f"An album holds up to {MAX_PHOTOS} uploaded photos and videos.")
        album["photos"] = photos
    if not album.get("title"):
        raise common.Bad("Give the album a title.")


def _save(album, body):
    _apply_fields(album, body)
    # Only once the save is valid, so a refused save starts no jobs.
    _convert_videos(album)
    db.albums.put_item(Item=album)
    common.refresh_site(album["site_id"])


@api.route("POST /sites/{site_id}/albums", who=EDITORS)
def create(req):
    common.plan_has(req.site, "albums")
    album = {"site_id": req.site_id, "album_id": str(uuid.uuid4()), "date": "", "description": "", "tags": [], "photos": [], "conversions": {}}
    _save(album, req.body)
    return 201, album


@api.route("PUT /sites/{site_id}/albums/{album_id}", who=EDITORS)
def update(req):
    common.plan_has(req.site, "albums")
    album = req.get_or_404(db.albums, album_id=req.params.get("album_id"))
    _save(album, req.body)
    return 200, album


@api.route("DELETE /sites/{site_id}/albums/{album_id}", who=EDITORS)
def delete(req):
    album = req.get_or_404(db.albums, album_id=req.params.get("album_id"))
    rows = common.query_all(db.news, req.site_id) + common.query_all(db.schedule, req.site_id)
    linked = sum(1 for row in rows if row.get("album_id") == album["album_id"])
    if linked:
        raise common.Bad(f"{linked} news or schedule item(s) link to “{album['title']}”. Unlink them first.")
    db.albums.delete_item(Key={"site_id": req.site_id, "album_id": album["album_id"]})
    common.refresh_site(req.site_id)
    return 204, {}


handler = api
