# COPY of backend/functions/files/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import os
import uuid

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config
from botocore.exceptions import ClientError

import common
from common import db

api = common.Api(__name__)

# Presigned URLs need SigV4 and the bucket's region (see backend/CLAUDE.md, Gotchas).
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(signature_version="s3v4"))

# Private files of a player (.../players/<id>/files) or a family
# (.../families/<id>/files: contracts, release forms). Admins add, replace,
# delete, and see old versions, deleted files, and the log. A player's files
# download for the team's coaches and the families linking the player; a
# family's for that family (its parent and sign-in contacts, while it may
# sign in). FileLog (append-only) records every change and download.
#
# Upload: POST .../files (file_id to replace) returns a presigned POST; PUT
# .../files/<id> {"confirm": true} records the version S3 stored. The bucket
# is versioned. A file row and its log rows carry player_id or family_id
# (the owner), each with its own index.
TYPES = {"application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG"}
MAX_BYTES = 10 * 1024 * 1024
NAME_LIMIT = 100


def _access(site, email, field, owner):
    """"admin", "parent", "viewer" or None: the original parent of a family linking
    the player, or of the family itself (not its other contacts). Families
    count only while they may sign in (caller_families). Coaches don't get
    player files; a Team Manager reads and downloads their teams' players'
    ("viewer": no adding; decided 2026-12-26)."""
    site_id = site["site_id"]
    roles = common.staff_roles(common.staff_member(site_id, email))
    if roles & common.RUNS_CLUB:
        return "admin"
    if field == "player_id" and "team_manager" in roles:
        rows = owner.get("_rows") or [owner]
        for team_id in {r.get("team_id") for r in rows} - {"", None}:
            team = db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") or {}
            if common.manages_team(team, email, roles):
                return "viewer"
    # Only a family's original parent: alternate contacts get no files.
    families = [f for f in common.caller_families(site, email) if common.sees_files(f, email)]
    if field == "player_id":
        # Files belong to the person: access through any of their rows.
        rows = owner.get("_rows") or [owner]
        if {r["player_id"] for r in rows} & set(common.family_player_ids(families)):
            return "parent"
        return None
    return "parent" if any(f["family_id"] == owner["family_id"] for f in families) else None


def _owner_field(f):
    return "family_id" if f.get("family_id") else "player_id"


def _key(f):
    """Player files: files/<site>/<player>/<file>; family files under
    files/<site>/families/<family>/."""
    folder = f"families/{f['family_id']}" if f.get("family_id") else f["player_id"]
    return f"files/{f['site_id']}/{folder}/{f['file_id']}"


def _log(f, action, email, version_id="", *, commit=False):
    field = _owner_field(f)
    entry = common.activity(f["site_id"], field, f[field], email, action)
    entry.update(file_id=f["file_id"], name=f.get("name", ""), filename=f.get("filename", ""), version_id=version_id)
    if commit:
        write = {"TableName": db.player_files.name, "Item": f}
        if action == "created":
            # Concurrent confirmations must never overwrite a ready file.
            write.update(ConditionExpression="#status = :pending AND created_by = :creator",
                         ExpressionAttributeNames={"#status": "status"},
                         ExpressionAttributeValues={":pending": "uploading", ":creator": f["created_by"]})
        db.client.transact_write_items(TransactItems=[
            {"Put": write},
            {"Put": {"TableName": db.file_log.name, "Item": entry}},
        ])
    else:
        db.file_log.put_item(Item=entry)


def _view(f, access):
    """What a viewer sees of a file; admins also get its history."""
    shown = {k: f.get(k) for k in ("file_id", _owner_field(f), "name", "filename", "content_type", "size", "updated_at")}
    if access == "admin":
        shown.update({k: f.get(k) for k in ("status", "created_at", "created_by", "updated_by", "deleted_at", "deleted_by")})
        shown["versions"] = f.get("versions") or []
    return shown


def _list(field, owner_ids, access):
    """Files (and, for admins, deleted files and the log) of every owner id:
    a family, or all of one person's player rows."""
    files = [f for oid in owner_ids for f in common.owner_files(db.player_files, field, oid)]
    current = sorted((f for f in files if f.get("status") == "ready"), key=lambda f: f.get("name", "").lower())
    body = {"files": [_view(f, access) for f in current]}
    if access == "admin":
        deleted = [f for f in files if f.get("status") == "deleted"]
        log = [e for oid in owner_ids for e in common.owner_files(db.file_log, field, oid)]
        body["deleted"] = [_view(f, access) for f in sorted(deleted, key=lambda f: f.get("deleted_at") or 0, reverse=True)]
        body["log"] = sorted(log, key=lambda e: e["log_id"], reverse=True)
    return common.json_response(200, body)


def _start_upload(site_id, field, owner_id, body, email):
    content_type = body.get("content_type")
    if content_type not in TYPES:
        return common.json_response(400, {"error": "Files can be PDF, JPEG, or PNG."})
    filename = common.FILENAME_RE.sub("_", str(body.get("filename") or "").strip())[:NAME_LIMIT] or "file"
    file_id = body.get("file_id")
    if file_id:
        f = db.player_files.get_item(Key={"site_id": site_id, "file_id": str(file_id)}).get("Item")
        if not f or f.get(field) != owner_id or f.get("status") != "ready":
            return common.json_response(404, {"error": "not found"})
    else:
        name = str(body.get("name") or "").strip()[:NAME_LIMIT]
        if not name:
            return common.json_response(400, {"error": "Give the file a name, e.g. “2026 player contract”."})
        f = {
            "site_id": site_id,
            "file_id": str(uuid.uuid4()),
            field: owner_id,
            "name": name,
            "status": "uploading",
            "versions": [],
            "created_at": common.now_ms(),
            "created_by": email,
        }
    f["pending"] = {"filename": filename, "content_type": content_type}
    db.player_files.put_item(Item=f)
    upload = s3.generate_presigned_post(
        Bucket=common.FILES_BUCKET,
        Key=_key(f),
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, MAX_BYTES]],
        ExpiresIn=common.UPLOAD_SECONDS,
    )
    return common.json_response(201, {"file_id": f["file_id"], "upload": upload})


def _confirm_upload(f, email, access):
    """Records the version the browser just uploaded as the current one."""
    pending = f.get("pending")
    if not pending:
        return common.json_response(400, {"error": "Upload the file first."})
    try:
        head = s3.head_object(Bucket=common.FILES_BUCKET, Key=_key(f))
    except Exception:  # noqa: BLE001 - not uploaded (404) or not readable
        return common.json_response(400, {"error": "Upload the file first."})
    version_id = head.get("VersionId") or ""
    if any(v.get("version_id") == version_id for v in f.get("versions") or []):
        return common.json_response(400, {"error": "Upload the file first."})
    now = common.now_ms()
    action = "created" if f.get("status") == "uploading" else "replaced"
    f["versions"] = (f.get("versions") or []) + [{
        "version_id": version_id,
        "filename": pending["filename"],
        "content_type": head.get("ContentType") or pending["content_type"],
        "size": head.get("ContentLength") or 0,
        "at": now,
        "by": email,
    }]
    f.update({
        "status": "ready",
        "filename": pending["filename"],
        "content_type": f["versions"][-1]["content_type"],
        "size": f["versions"][-1]["size"],
        "version_id": version_id,
        "updated_at": now,
        "updated_by": email,
    })
    f.pop("pending", None)
    try:
        _log(f, action, email, version_id, commit=True)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            return common.json_response(409, {"error": "File changed. Reload and try again."})
        raise
    return common.json_response(200, _view(f, access))


def _download(f, access, body, email):
    """A short-lived link to the current version, or (admins) any version."""
    version_id = str(body.get("version_id") or "") if access == "admin" else ""
    if version_id:
        version = next((v for v in f.get("versions") or [] if v.get("version_id") == version_id), None)
        if version is None:
            return common.json_response(404, {"error": "not found"})
    elif f.get("status") == "ready":
        version = f["versions"][-1]
    else:
        return common.json_response(404, {"error": "not found"})
    filename = version.get("filename") or "file"
    params = {
        "Bucket": common.FILES_BUCKET,
        "Key": _key(f),
        "ResponseContentDisposition": f'attachment; filename="{filename}"',
        "ResponseContentType": version.get("content_type") or "application/octet-stream",
    }
    if version.get("version_id"):
        params["VersionId"] = version["version_id"]
    url = s3.generate_presigned_url("get_object", Params=params, ExpiresIn=common.DOWNLOAD_SECONDS)
    _log(f, "downloaded", email, version.get("version_id", ""))
    return common.json_response(200, {"url": url, "filename": filename})


@api.job("purge_files")
def purge(event):
    """Daily: erase deleted files (every S3 version) FILE_KEEP_DAYS after
    they were deleted, and old versions of the rest FILE_KEEP_DAYS after a
    newer one replaced them. The row stays (`purged`, or without those
    versions) and FileLog keeps the history."""
    now = common.now_ms()
    cutoff = now - common.FILE_KEEP_DAYS * 86400 * 1000
    done = {"purged": 0, "old_versions": 0}
    kwargs = {}
    while True:
        page = db.sites.scan(**kwargs)
        for site in page.get("Items", []):
            for f in _club_files(site["site_id"]):
                if f.get("status") == "deleted":
                    done["purged"] += _purge_deleted(f, now, cutoff)
                elif f.get("status") == "ready":
                    done["old_versions"] += _purge_old_versions(f, cutoff)
        if not page.get("LastEvaluatedKey"):
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    print(f"files: {done}")
    return done


def _purge_deleted(f, now, cutoff):
    if f.get("purged_at") or (f.get("deleted_at") or now) > cutoff:
        return 0
    try:
        _erase(_key(f))
    except ClientError as error:
        print(f"purge failed for {f['file_id']}: {error}")
        return 0
    f.update(purged_at=now, versions=[])
    f.pop("pending", None)
    _log(f, "purged", "retention", commit=True)
    return 1


def _purge_old_versions(f, cutoff):
    """Versions replaced more than FILE_KEEP_DAYS ago (a version's
    successor's `at` is when it stopped being current)."""
    versions = f.get("versions") or []
    old = [v for v, newer in zip(versions, versions[1:]) if int(newer.get("at") or 0) < cutoff and v.get("version_id")]
    if not old:
        return 0
    try:
        s3.delete_objects(Bucket=common.FILES_BUCKET, Delete={"Objects": [{"Key": _key(f), "VersionId": v["version_id"]} for v in old],
                                                              "Quiet": True})
    except ClientError as error:
        print(f"old versions purge failed for {f['file_id']}: {error}")
        return 0
    gone = {v["version_id"] for v in old}
    f["versions"] = [v for v in versions if v.get("version_id") not in gone]
    for v in old:
        _log(f, "old version purged", "retention", v["version_id"], commit=v is old[-1])
    return len(old)


def _club_files(site_id):
    rows, kwargs = [], {}
    while True:
        page = db.player_files.query(KeyConditionExpression=Key("site_id").eq(site_id), **kwargs)
        rows += page.get("Items", [])
        if not page.get("LastEvaluatedKey"):
            return rows
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _erase(key):
    """Deletes every version and delete marker of one object."""
    kwargs = {}
    while True:
        page = s3.list_object_versions(Bucket=common.FILES_BUCKET, Prefix=key, **kwargs)
        doomed = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in page.get("Versions", []) + page.get("DeleteMarkers", [])
                  if v["Key"] == key]
        if doomed:
            s3.delete_objects(Bucket=common.FILES_BUCKET, Delete={"Objects": doomed, "Quiet": True})
        if not page.get("IsTruncated"):
            return
        kwargs = {"KeyMarker": page.get("NextKeyMarker"), "VersionIdMarker": page.get("NextVersionIdMarker")}


# Both owners have the same routes: .../players/{player_id}/files and
# .../families/{family_id}/files.
def _route(method, rest=""):
    def add(fn):
        for owner in ("players/{player_id}", "families/{family_id}"):
            api.route(f"{method} /sites/{{site_id}}/{owner}/files{rest}", who=_viewer)(fn)
        return fn
    return add


def _viewer(req):
    """`who`: someone who may see this player's or family's files, and as
    what (`req.access`, _access). No access looks the same as no such player
    or family. Sets `req.field` (the owner's id field) and `req.owner_ids`
    (all of a person's player rows)."""
    site = common.club_exists(req)
    req.field, table = ("family_id", db.families) if req.params.get("family_id") else ("player_id", db.players)
    owner = req.get_or_404(table, **{req.field: req.params.get(req.field)})
    req.owner_ids = [owner[req.field]]
    if req.field == "player_id":
        owner["_rows"] = common.person_rows(db.players, req.site_id, common.person_of(owner)) or [owner]
        req.owner_ids = [r["player_id"] for r in owner["_rows"]]
    req.access = _access(site, req.email, req.field, owner)
    if req.access is None:
        raise common.NotFound()
    return site


def _file(req):
    """The file; anyone but admins sees only ready ones, and a parent the one
    they're still uploading."""
    f = req.get_or_404(db.player_files, file_id=req.params.get("file_id"))
    own_upload = req.access == "parent" and f.get("status") == "uploading" and f.get("created_by") == req.email
    confirming = req.method == "PUT" and own_upload and req.body.get("confirm") is True
    if f.get(req.field) not in req.owner_ids or (req.access != "admin" and f.get("status") != "ready" and not confirming):
        raise common.NotFound()
    if req.access != "admin" and req.method in ("PUT", "DELETE") and not confirming:
        raise common.Forbidden("Only Club Managers can change files.")
    return f


@_route("GET")
def list_files(req):
    return _list(req.field, req.owner_ids, req.access)


@_route("POST")
def start_upload(req):
    if req.access == "viewer" or (req.access == "parent" and req.body.get("file_id")):
        raise common.Forbidden("Only admins can replace files. Parents may add new files.")
    return _start_upload(req.site_id, req.field, req.params[req.field], req.body, req.email)


@_route("PUT", "/{file_id}")
def update(req):
    f, body = _file(req), req.body
    if body.get("confirm") is True:
        return _confirm_upload(f, req.email, req.access)
    if "name" not in body or f.get("status") != "ready":
        raise common.Bad("unsupported request")
    name = str(body.get("name") or "").strip()[:NAME_LIMIT]
    if not name:
        raise common.Bad("Give the file a name.")
    f.update(name=name, updated_at=common.now_ms(), updated_by=req.email)
    _log(f, "renamed", req.email, f.get("version_id", ""), commit=True)
    return 200, _view(f, "admin")


@_route("DELETE", "/{file_id}")
def delete(req):
    f = _file(req)
    if f.get("status") != "ready":
        raise common.NotFound()
    # A delete marker: the versions stay, for admins and the log.
    s3.delete_object(Bucket=common.FILES_BUCKET, Key=_key(f))
    f.update({"status": "deleted", "deleted_at": common.now_ms(), "deleted_by": req.email})
    _log(f, "deleted", req.email, f.get("version_id", ""), commit=True)
    return 204, {}


@_route("POST", "/{file_id}/download")
def download(req):
    return _download(_file(req), req.access, req.body, req.email)


handler = api
