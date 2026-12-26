import os
import re
import time
import uuid

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config
from botocore.exceptions import ClientError

from common import (FILE_RETENTION_DAYS, RUNS_CLUB, activity, audited, caller_email, caller_families, family_player_ids, json_body, json_response, owner_files, person_rows, person_of, staff_member, staff_roles)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])
log_table = dynamodb.Table(os.environ["FILE_LOG_TABLE_NAME"])
FILES_BUCKET = os.environ["FILES_BUCKET"]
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
UPLOAD_SECONDS = 600
DOWNLOAD_SECONDS = 300
FILENAME_RE = re.compile(r"[^A-Za-z0-9._ -]")


def _now():
    return int(time.time() * 1000)


def _access(site, email, field, owner):
    """"admin", "parent", "viewer", or None. Viewers: a player's team coaches and the
    families linking the player; a family's own parent and sign-in contacts.
    Families count only while they may sign in (caller_families)."""
    site_id = site["site_id"]
    roles = staff_roles(staff_member(site_id, email))
    if roles & RUNS_CLUB:
        return "admin"
    if field == "player_id":
        # Files belong to the person: access through any of their rows.
        rows = owner.get("_rows") or [owner]
        if {r["player_id"] for r in rows} & set(family_player_ids(caller_families(site, email))):
            return "parent"
        if "coach" in roles:
            for team_id in {r.get("team_id") for r in rows} - {"", None}:
                team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") or {}
                if email in (team.get("coach_emails") or []):
                    return "viewer"
        return None
    return "parent" if any(f["family_id"] == owner["family_id"] for f in caller_families(site, email)) else None


def _owner_field(f):
    return "family_id" if f.get("family_id") else "player_id"


def _key(f):
    """Player files: files/<site>/<player>/<file>; family files under
    files/<site>/families/<family>/."""
    folder = f"families/{f['family_id']}" if f.get("family_id") else f["player_id"]
    return f"files/{f['site_id']}/{folder}/{f['file_id']}"


def _log(f, action, email, version_id="", *, commit=False):
    field = _owner_field(f)
    entry = activity(f["site_id"], field, f[field], email, action)
    entry.update(file_id=f["file_id"], name=f.get("name", ""), filename=f.get("filename", ""), version_id=version_id)
    if commit:
        write = {"TableName": files_table.name, "Item": f}
        if action == "created":
            # Concurrent confirmations must never overwrite a ready file.
            write.update(ConditionExpression="#status = :pending AND created_by = :creator",
                         ExpressionAttributeNames={"#status": "status"},
                         ExpressionAttributeValues={":pending": "uploading", ":creator": f["created_by"]})
        dynamodb.meta.client.transact_write_items(TransactItems=[
            {"Put": write},
            {"Put": {"TableName": log_table.name, "Item": entry}},
        ])
    else:
        log_table.put_item(Item=entry)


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
    files = [f for oid in owner_ids for f in owner_files(files_table, field, oid)]
    current = sorted((f for f in files if f.get("status") == "ready"), key=lambda f: f.get("name", "").lower())
    body = {"files": [_view(f, access) for f in current]}
    if access == "admin":
        deleted = [f for f in files if f.get("status") == "deleted"]
        log = [e for oid in owner_ids for e in owner_files(log_table, field, oid)]
        body["deleted"] = [_view(f, access) for f in sorted(deleted, key=lambda f: f.get("deleted_at") or 0, reverse=True)]
        body["log"] = sorted(log, key=lambda e: e["log_id"], reverse=True)
    return json_response(200, body)


def _start_upload(site_id, field, owner_id, body, email):
    content_type = body.get("content_type")
    if content_type not in TYPES:
        return json_response(400, {"error": "Files can be PDF, JPEG, or PNG."})
    filename = FILENAME_RE.sub("_", str(body.get("filename") or "").strip())[:NAME_LIMIT] or "file"
    file_id = body.get("file_id")
    if file_id:
        f = files_table.get_item(Key={"site_id": site_id, "file_id": str(file_id)}).get("Item")
        if not f or f.get(field) != owner_id or f.get("status") != "ready":
            return json_response(404, {"error": "not found"})
    else:
        name = str(body.get("name") or "").strip()[:NAME_LIMIT]
        if not name:
            return json_response(400, {"error": "Give the file a name, e.g. “2026 player contract”."})
        f = {
            "site_id": site_id,
            "file_id": str(uuid.uuid4()),
            field: owner_id,
            "name": name,
            "status": "uploading",
            "versions": [],
            "created_at": _now(),
            "created_by": email,
        }
    f["pending"] = {"filename": filename, "content_type": content_type}
    files_table.put_item(Item=f)
    upload = s3.generate_presigned_post(
        Bucket=FILES_BUCKET,
        Key=_key(f),
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, MAX_BYTES]],
        ExpiresIn=UPLOAD_SECONDS,
    )
    return json_response(201, {"file_id": f["file_id"], "upload": upload})


def _confirm_upload(f, email, access):
    """Records the version the browser just uploaded as the current one."""
    pending = f.get("pending")
    if not pending:
        return json_response(400, {"error": "Upload the file first."})
    try:
        head = s3.head_object(Bucket=FILES_BUCKET, Key=_key(f))
    except Exception:  # noqa: BLE001 - not uploaded (404) or not readable
        return json_response(400, {"error": "Upload the file first."})
    version_id = head.get("VersionId") or ""
    if any(v.get("version_id") == version_id for v in f.get("versions") or []):
        return json_response(400, {"error": "Upload the file first."})
    now = _now()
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
            return json_response(409, {"error": "File changed. Reload and try again."})
        raise
    return json_response(200, _view(f, access))


def _download(f, access, body, email):
    """A short-lived link to the current version, or (admins) any version."""
    version_id = str(body.get("version_id") or "") if access == "admin" else ""
    if version_id:
        version = next((v for v in f.get("versions") or [] if v.get("version_id") == version_id), None)
        if version is None:
            return json_response(404, {"error": "not found"})
    elif f.get("status") == "ready":
        version = f["versions"][-1]
    else:
        return json_response(404, {"error": "not found"})
    filename = version.get("filename") or "file"
    params = {
        "Bucket": FILES_BUCKET,
        "Key": _key(f),
        "ResponseContentDisposition": f'attachment; filename="{filename}"',
        "ResponseContentType": version.get("content_type") or "application/octet-stream",
    }
    if version.get("version_id"):
        params["VersionId"] = version["version_id"]
    url = s3.generate_presigned_url("get_object", Params=params, ExpiresIn=DOWNLOAD_SECONDS)
    _log(f, "downloaded", email, version.get("version_id", ""))
    return json_response(200, {"url": url, "filename": filename})


def _purge(now=None):
    """Daily: erase deleted files (every S3 version) once they have been
    deleted longer than the club's Club Info `file_retention_days`. The row
    stays as `purged` and FileLog keeps the history."""
    now = now or _now()
    purged = 0
    kwargs = {}
    while True:
        page = sites_table.scan(**kwargs)
        for site in page.get("Items", []):
            days = str((site.get("info") or {}).get("file_retention_days") or "")
            if days not in FILE_RETENTION_DAYS:
                continue
            cutoff = now - int(days) * 86400 * 1000
            for f in _club_files(site["site_id"]):
                if f.get("status") != "deleted" or f.get("purged_at") or (f.get("deleted_at") or now) > cutoff:
                    continue
                try:
                    _erase(_key(f))
                except ClientError as error:
                    print(f"purge failed for {f['file_id']}: {error}")
                    continue
                f.update(purged_at=now, versions=[], pending=None)
                f.pop("pending", None)
                _log(f, "purged", "retention", commit=True)
                purged += 1
        if not page.get("LastEvaluatedKey"):
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    print(f"files: {purged} purged")
    return {"purged": purged}


def _club_files(site_id):
    rows, kwargs = [], {}
    while True:
        page = files_table.query(KeyConditionExpression=Key("site_id").eq(site_id), **kwargs)
        rows += page.get("Items", [])
        if not page.get("LastEvaluatedKey"):
            return rows
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _erase(key):
    """Deletes every version and delete marker of one object."""
    kwargs = {}
    while True:
        page = s3.list_object_versions(Bucket=FILES_BUCKET, Prefix=key, **kwargs)
        doomed = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in page.get("Versions", []) + page.get("DeleteMarkers", [])
                  if v["Key"] == key]
        if doomed:
            s3.delete_objects(Bucket=FILES_BUCKET, Delete={"Objects": doomed, "Quiet": True})
        if not page.get("IsTruncated"):
            return
        kwargs = {"KeyMarker": page.get("NextKeyMarker"), "VersionIdMarker": page.get("NextVersionIdMarker")}


@audited
def handler(event, context):
    if event.get("purge_files") is True and "requestContext" not in event:
        return _purge()
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, file_id = params.get("site_id"), params.get("file_id")
    # The owner: a player or a family (by route).
    field, table = ("family_id", families_table) if params.get("family_id") else ("player_id", players_table)
    owner_id = params.get(field)
    is_download = event.get("routeKey", "").endswith("/download")

    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    owner = table.get_item(Key={"site_id": site_id, field: owner_id}).get("Item") if site and owner_id else None
    if owner and field == "player_id":
        owner["_rows"] = person_rows(players_table, site_id, person_of(owner)) or [owner]
    owner_ids = [r["player_id"] for r in owner["_rows"]] if owner and field == "player_id" else [owner_id]
    access = _access(site, email, field, owner) if owner else None
    # No access looks the same as no such player or family.
    if access is None:
        return json_response(404, {"error": "not found"})

    if not file_id:
        if method == "GET":
            return _list(field, owner_ids, access)
        if method == "POST":
            body = json_body(event)
            if access == "viewer" or (access == "parent" and body.get("file_id")):
                return json_response(403, {"error": "Only admins can replace files. Parents may add new files."})
            return _start_upload(site_id, field, owner_id, body, email)
        return json_response(400, {"error": "unsupported request"})

    f = files_table.get_item(Key={"site_id": site_id, "file_id": file_id}).get("Item")
    if not f or f.get(field) not in owner_ids:
        return json_response(404, {"error": "not found"})
    if access == "parent" and f.get("status") == "uploading" and f.get("created_by") == email:
        if method == "PUT" and json_body(event).get("confirm") is True:
            return _confirm_upload(f, email, access)
    if access != "admin" and f.get("status") != "ready":
        return json_response(404, {"error": "not found"})

    if method == "POST" and is_download:
        return _download(f, access, json_body(event), email)
    if access != "admin":
        return json_response(403, {"error": "Only Club Managers can change files."})

    if method == "PUT":
        body = json_body(event)
        if body.get("confirm") is True:
            return _confirm_upload(f, email, access)
        if "name" in body and f.get("status") == "ready":
            name = str(body.get("name") or "").strip()[:NAME_LIMIT]
            if not name:
                return json_response(400, {"error": "Give the file a name."})
            f["name"] = name
            f.update(updated_at=_now(), updated_by=email)
            _log(f, "renamed", email, f.get("version_id", ""), commit=True)
            return json_response(200, _view(f, "admin"))
        return json_response(400, {"error": "unsupported request"})

    if method == "DELETE":
        if f.get("status") != "ready":
            return json_response(404, {"error": "not found"})
        # A delete marker: the versions stay, for admins and the log.
        s3.delete_object(Bucket=FILES_BUCKET, Key=_key(f))
        f.update({"status": "deleted", "deleted_at": _now(), "deleted_by": email})
        _log(f, "deleted", email, f.get("version_id", ""), commit=True)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
