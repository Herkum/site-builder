import json
import os

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
s3 = boto3.client("s3")
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]

# Finishes a video conversion the albums Lambda started (see its comment):
# invoked by an EventBridge rule on MediaConvert's "Job State Change"
# events for our jobs (userMetadata.app = "site-builder"), never by the API.
# On COMPLETE it records the MP4 (and still frame) in the album's
# `conversions` and swaps it into the items still showing the original; on
# ERROR it marks them failed. Then it asks for a site refresh, since the
# video can now show. A converted original is deleted from S3 (phone videos
# are large, and nothing shows them); a failed one is kept.


def _url(s3_path):
    """s3://bucket/key -> the key's URL on the sites distribution."""
    prefix = f"s3://{SITES_BUCKET}/"
    return f"{SITES_ORIGIN}/{s3_path[len(prefix):]}" if s3_path.startswith(prefix) else ""


def _key(url):
    """The S3 key of one of our uploads, or None for any other URL."""
    prefix = f"{SITES_ORIGIN}/"
    key = url[len(prefix):] if url.startswith(prefix) else ""
    return key if key.startswith("uploads/") and "/" in key[len("uploads/"):] else None


def _query_all(table, site_id):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _delete_original(site_id, original, video):
    """Deletes a converted original, unless another of the club's albums
    still shows it (only possible through the API; that album's own job
    deletes it later). The albums Lambda maps a stale editor's copy of the
    original to the MP4, so nothing needs the file afterwards. A failure is
    logged, not raised: the album is already updated."""
    key = _key(original)
    if key is None or original == video:
        return
    if any(item.get("src") == original for album in _query_all(albums_table, site_id) for item in album.get("photos") or []):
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
    _refresh_site(site_id)
    return {"result": "failed" if result == "failed" else "converted"}
