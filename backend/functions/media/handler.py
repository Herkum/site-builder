import json
import os

import boto3

from common import query_all, refresh_site

dynamodb = boto3.resource("dynamodb")
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
s3 = boto3.client("s3")
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]

# Finishes a conversion the albums Lambda started, on MediaConvert "Job State
# Change" events for our jobs (userMetadata.app = "site-builder"). COMPLETE
# records the MP4 and still in `conversions` and swaps them in; ERROR marks
# items failed. Then refreshes the site and deletes a converted original
# (failed ones are kept).


def _url(s3_path):
    """s3://bucket/key -> the key's URL on the sites distribution."""
    prefix = f"s3://{SITES_BUCKET}/"
    return f"{SITES_ORIGIN}/{s3_path[len(prefix):]}" if s3_path.startswith(prefix) else ""


def _key(url):
    """The S3 key of one of our uploads, or None for any other URL."""
    prefix = f"{SITES_ORIGIN}/"
    key = url[len(prefix):] if url.startswith(prefix) else ""
    return key if key.startswith("uploads/") and "/" in key[len("uploads/"):] else None


def _delete_original(site_id, original, video):
    """Deletes a converted original unless another of the club's albums shows
    it. Failures are logged, not raised (the album is already updated)."""
    key = _key(original)
    if key is None or original == video:
        return
    if any(item.get("src") == original for album in query_all(albums_table, site_id) for item in album.get("photos") or []):
        return
    try:
        s3.delete_object(Bucket=SITES_BUCKET, Key=key)
    except Exception as e:  # noqa: BLE001
        print(f"couldn't delete {key}: {e!r}")


def _outputs(detail):
    return [
        path
        for group in detail.get("outputGroupDetails") or []
        for output in group.get("outputDetails") or []
        for path in output.get("outputFilePaths") or []
    ]


def handler(event, context):
    detail = event.get("detail") or {}
    meta = detail.get("userMetadata") or {}
    status = detail.get("status")
    if meta.get("app") != "site-builder" or status not in ("COMPLETE", "ERROR"):
        return {"ignored": True}
    site_id, album_id, original = meta.get("site_id"), meta.get("album_id"), meta.get("src")
    album = albums_table.get_item(Key={"site_id": site_id, "album_id": album_id}).get("Item")
    if album is None:
        return {"result": "album deleted"}

    outputs = _outputs(detail)
    video = next((_url(p) for p in outputs if p.endswith(".mp4")), "")
    still = next((_url(p) for p in outputs if p.endswith(".jpg")), "")
    if status == "COMPLETE" and video:
        result = {"src": video, "still": still}
    else:
        print(json.dumps({"album_id": album_id, "src": original, "error": detail.get("errorMessage") or "no MP4 output"}))
        result = "failed"

    conversions = album.get("conversions") or {}
    conversions[original] = result
    album["conversions"] = conversions
    for item in album.get("photos") or []:
        if item.get("src") != original:
            continue
        item.pop("status", None)
        if result == "failed":
            item["status"] = "failed"
        else:
            item["src"] = result["src"]
            item["preview"] = item.get("preview") or result["still"]
    albums_table.put_item(Item=album)
    if result != "failed":
        _delete_original(site_id, original, result["src"])
    refresh_site(site_id)
    return {"result": "failed" if result == "failed" else "converted"}
