"""Team photo albums (docs/architecture.md, "Team albums"; decided
2026-12-26): Team Parents create albums for their team and upload photos and
videos; everyone on the team (and the club's admins) sees them. **Team-only,
never on the public website**: rows live in the Messages table
(`g#<team_id>#<album_id>`) and files in the private files bucket
(`files/<site>/teams/<team>/albums/<album>/<item>`), shown through
short-lived links, so they share team messaging's retention (the daily
cleanup deletes them RETENTION_DAYS after the team's season ends).

- Create: an active Team Parent of the team (`team_parent` member role).
- Manage (title, captions, order, remove items, delete): the Team Parent who
  created it, while still the team's Team Parent; admins remove anything.
- Limits: MAX_ALBUMS a team a season, MAX_ITEMS an album, images 10 MB,
  videos 30 MB (played as uploaded: MP4 or MOV, no conversion).
"""
import re
import uuid

import common

MAX_ALBUMS = 10
MAX_ITEMS = 100
IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
VIDEO_TYPES = {"video/mp4": "mp4", "video/quicktime": "mov"}
IMAGE_MAX_BYTES = 10 * 1024 * 1024
VIDEO_MAX_BYTES = 30 * 1024 * 1024
VIEW_SECONDS = 3600  # long enough to watch a video
MAX_TITLE = 100
MAX_CAPTION = 300
ID_RE = re.compile(r"[0-9a-f]{32}")


def _key(site_id, team_id, album_id):
    return {"site_id": site_id, "msg_key": f"g#{team_id}#{album_id}"}


def _item_key(site_id, team_id, album_id, item_id):
    return f"files/{site_id}/teams/{team_id}/albums/{album_id}/{item_id}"


def _member(club, email, team_id):
    return (club["members"].get(team_id) or {}).get(email)


def _roles(club, email, team_id):
    return (_member(club, email, team_id) or {}).get("roles", set())


def _albums(ctx, site_id, team_id):
    table, Key = ctx["table"], ctx["Key"]
    condition = Key("site_id").eq(site_id) & Key("msg_key").begins_with(f"g#{team_id}#")
    items, kwargs = [], {}
    while True:
        page = table.query(KeyConditionExpression=condition, **kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _view(ctx, album, email, club):
    """An album as a member sees it: each item with a link that works for
    VIEW_SECONDS (the bucket is private)."""
    s3, bucket = ctx["s3"], ctx["bucket"]
    items = []
    for item in album.get("items") or []:
        params = {"Bucket": bucket, "Key": item["s3_key"], "ResponseContentType": item.get("content_type", "")}
        if item.get("version_id"):
            params["VersionId"] = item["version_id"]
        items.append({"item_id": item["item_id"], "type": item.get("type", "image"), "caption": item.get("caption", ""),
                      "url": s3.generate_presigned_url("get_object", Params=params, ExpiresIn=VIEW_SECONDS)})
    return {"album_id": album["album_id"], "team_id": album["team_id"], "title": album.get("title", ""),
            "season_id": album.get("season_id", ""), "created_at": album.get("created_at", 0),
            "mine": album.get("created_by") == email, "may_manage": _may_manage(club, email, album),
            "created_by_name": album.get("created_by_name", ""), "items": items}


def _may_manage(club, email, album):
    if email in club["admins"]:
        return True
    return album.get("created_by") == email and "team_parent" in _roles(club, email, album["team_id"])


def _list(ctx, club, email, team_id):
    site_id = club["site"]["site_id"]
    albums = sorted(_albums(ctx, site_id, team_id), key=lambda a: a.get("created_at", 0), reverse=True)
    roles = _roles(club, email, team_id)
    return common.json_response(200, {"albums": [_view(ctx, a, email, club) for a in albums],
                               "can_create": "team_parent" in roles,
                               "limits": {"albums": MAX_ALBUMS, "items": MAX_ITEMS,
                                          "image_mb": IMAGE_MAX_BYTES // 2**20, "video_mb": VIDEO_MAX_BYTES // 2**20}})


def _create(ctx, club, email, team_id, body):
    site_id = club["site"]["site_id"]
    if "team_parent" not in _roles(club, email, team_id):
        return common.json_response(403, {"error": "Only the team's Team Parents create albums."})
    team = club["teams"][team_id]
    season_id = team.get("season_id", "")
    same_season = [a for a in _albums(ctx, site_id, team_id) if a.get("season_id", "") == season_id]
    if len(same_season) >= MAX_ALBUMS:
        return common.json_response(400, {"error": f"A team has up to {MAX_ALBUMS} albums a season."})
    title = str(body.get("title") or "").strip()[:MAX_TITLE]
    if not title:
        return common.json_response(400, {"error": "Give the album a title."})
    album_id = uuid.uuid4().hex
    member = _member(club, email, team_id) or {}
    album = {**_key(site_id, team_id, album_id), "album_id": album_id, "team_id": team_id, "season_id": season_id,
             "title": title, "items": [], "created_by": email, "created_by_name": member.get("name", ""),
             "created_at": common.now_ms()}
    ctx["table"].put_item(Item=album)
    return common.json_response(201, _view(ctx, album, email, club))


def _update(ctx, club, email, album, body):
    """Title, and the items' order and captions; items left out are removed
    (every version of their file)."""
    if "title" in body:
        title = str(body.get("title") or "").strip()[:MAX_TITLE]
        if not title:
            return common.json_response(400, {"error": "Give the album a title."})
        album["title"] = title
    if "items" in body:
        wanted = body.get("items")
        if not isinstance(wanted, list):
            return common.json_response(400, {"error": "Invalid items."})
        current = {i["item_id"]: i for i in album.get("items") or []}
        kept = []
        for entry in wanted:
            item = current.get(str((entry or {}).get("item_id") or "")) if isinstance(entry, dict) else None
            if item and item not in kept:
                kept.append({**item, "caption": str(entry.get("caption") or "").strip()[:MAX_CAPTION]})
        for item_id in set(current) - {i["item_id"] for i in kept}:
            ctx["delete_versions"](current[item_id]["s3_key"])
        album["items"] = kept
    album["updated_at"] = common.now_ms()
    album["updated_by"] = email
    ctx["table"].put_item(Item=album)
    return common.json_response(200, _view(ctx, album, email, club))


def _start_upload(ctx, club, email, album, body):
    content_type = str(body.get("content_type") or "")
    if content_type in IMAGE_TYPES:
        kind, limit = "image", IMAGE_MAX_BYTES
    elif content_type in VIDEO_TYPES:
        kind, limit = "video", VIDEO_MAX_BYTES
    else:
        return common.json_response(400, {"error": "Photos can be JPEG, PNG or WebP; videos MP4 or MOV."})
    if len(album.get("items") or []) >= MAX_ITEMS:
        return common.json_response(400, {"error": f"An album holds up to {MAX_ITEMS} photos and videos."})
    site_id, team_id, album_id = club["site"]["site_id"], album["team_id"], album["album_id"]
    item_id = uuid.uuid4().hex
    s3_key = _item_key(site_id, team_id, album_id, item_id)
    # Waits as an `a#` upload row, like a message file: the daily cleanup
    # deletes ones never confirmed.
    ctx["table"].put_item(Item={"site_id": site_id, "msg_key": f"a#{team_id}#{item_id}", "team_id": team_id,
                                "album_id": album_id, "attachment_id": item_id, "status": "uploading",
                                "uploader": email, "type": kind, "content_type": content_type,
                                "created_at": common.now_ms(), "s3_key": s3_key})
    upload = ctx["s3"].generate_presigned_post(
        Bucket=ctx["bucket"], Key=s3_key, Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, limit]], ExpiresIn=common.UPLOAD_SECONDS)
    return common.json_response(201, {"item_id": item_id, "upload": upload})


def _confirm(ctx, club, email, album, item_id, body):
    """Adds an uploaded file to the album, once (the upload must be there)."""
    site_id, team_id = club["site"]["site_id"], album["team_id"]
    table = ctx["table"]
    row = table.get_item(Key={"site_id": site_id, "msg_key": f"a#{team_id}#{item_id}"}).get("Item")
    if not row or row.get("album_id") != album["album_id"] or row.get("uploader") != email or row.get("status") != "uploading":
        return common.json_response(404, {"error": "not found"})
    try:
        head = ctx["s3"].head_object(Bucket=ctx["bucket"], Key=row["s3_key"])
    except Exception:  # noqa: BLE001 - not uploaded (yet)
        return common.json_response(400, {"error": "The upload didn't finish. Try again."})
    if len(album.get("items") or []) >= MAX_ITEMS:
        ctx["delete_versions"](row["s3_key"])
        table.delete_item(Key={"site_id": site_id, "msg_key": row["msg_key"]})
        return common.json_response(400, {"error": f"An album holds up to {MAX_ITEMS} photos and videos."})
    album.setdefault("items", []).append({
        "item_id": item_id, "type": row["type"], "content_type": row["content_type"], "s3_key": row["s3_key"],
        "version_id": head.get("VersionId") or "", "size": head.get("ContentLength", 0),
        "caption": str(body.get("caption") or "").strip()[:MAX_CAPTION], "by": email, "at": common.now_ms()})
    album["updated_at"] = common.now_ms()
    table.put_item(Item=album)
    table.delete_item(Key={"site_id": site_id, "msg_key": row["msg_key"]})
    return common.json_response(200, _view(ctx, album, email, club))


def route(ctx, club, email, method, path, body):
    """`.../team-albums/{team_id}[/{album_id}[/uploads | /items/{item_id}]]`."""
    team_id, album_id, item_id = path.get("team_id"), path.get("album_id"), path.get("item_id")
    route_key = ctx["route"]
    site_id = club["site"]["site_id"]
    if team_id not in club["teams"] or not (email in club["admins"] or _member(club, email, team_id)):
        return common.json_response(404, {"error": "not found"})
    if not album_id:
        if method == "GET":
            return _list(ctx, club, email, team_id)
        if method == "POST":
            return _create(ctx, club, email, team_id, body)
        return common.json_response(405, {"error": "method not allowed"})
    if not ID_RE.fullmatch(str(album_id)):
        return common.json_response(404, {"error": "not found"})
    album = ctx["table"].get_item(Key=_key(site_id, team_id, album_id)).get("Item")
    if not album:
        return common.json_response(404, {"error": "not found"})
    if not _may_manage(club, email, album):
        return common.json_response(403, {"error": "Only the Team Parent who made this album changes it."})
    if method == "POST" and route_key.endswith("/uploads"):
        return _start_upload(ctx, club, email, album, body)
    if method == "POST" and item_id:
        return _confirm(ctx, club, email, album, str(item_id), body)
    if method == "PUT":
        return _update(ctx, club, email, album, body)
    if method == "DELETE":
        ctx["delete_versions"](f"files/{site_id}/teams/{team_id}/albums/{album_id}/")
        ctx["table"].delete_item(Key=_key(site_id, team_id, album_id))
        return common.json_response(204, {})
    return common.json_response(405, {"error": "method not allowed"})
