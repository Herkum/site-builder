import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])
log_table = dynamodb.Table(os.environ["FILE_LOG_TABLE_NAME"])
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])
FILES_BUCKET = os.environ["FILES_BUCKET"]
# Presigned URLs need SigV4 and the bucket's region (see backend/CLAUDE.md, Gotchas).
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(signature_version="s3v4"))

# Private player files: contracts, forms. Only admins add, replace, and
# delete them. Admins, the coaches of the player's team, and the player's
# guardians (by verified email) can download the current version; only
# admins see old versions, deleted files, and the log. Every change and
# every download is logged in FileLog, which this Lambda can only append
# to.
#
# Uploading is two calls around the browser's presigned POST to S3: POST
# .../files (a new file, or file_id to replace one) returns the upload;
# PUT .../files/<id> with {"confirm": true} then reads the version S3
# stored and records it. The bucket is versioned, so a replace or delete
# keeps the old copy.
TYPES = {"application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG"}
MAX_BYTES = 10 * 1024 * 1024
NAME_LIMIT = 100
UPLOAD_SECONDS = 600
DOWNLOAD_SECONDS = 300
FILENAME_RE = re.compile(r"[^A-Za-z0-9._ -]")

ROLES = ("admin", "site_builder", "content_editor", "coach")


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
    # Access is granted by email, so only a verified email counts. HTTP API
    # passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email


def _roles(member):
    """A staff row's roles. Rows written before people could hold several
    roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _now():
    return int(time.time() * 1000)


def _access(site_id, email, player):
    """"admin", "viewer" (the team's coaches, the player's guardians), or None."""
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item")
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    roles = _roles(member)
    if "admin" in roles:
        return "admin"
    if "coach" in roles:
        team = teams_table.get_item(Key={"site_id": site_id, "team_id": player.get("team_id")}).get("Item") or {}
        if email in (team.get("coach_emails") or []):
            return "viewer"
    guardians = {str(g.get("email") or "").strip().lower() for g in player.get("guardians") or []}
    if email not in guardians or blocks_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
        return None  # not a guardian, or their access is disabled (Edit Access)
    return "viewer"


def _key(site_id, player_id, file_id):
    return f"files/{site_id}/{player_id}/{file_id}"


def _log(f, action, email, version_id=""):
    now = datetime.now(timezone.utc)
    log_table.put_item(Item={
        "site_id": f["site_id"],
        "log_id": f"{now.isoformat(timespec='microseconds')}#{uuid.uuid4()}",
        "player_id": f["player_id"],
        "file_id": f["file_id"],
        "action": action,
        "email": email,
        "at": int(now.timestamp() * 1000),
        "name": f.get("name", ""),
        "filename": f.get("filename", ""),
        "version_id": version_id,
    })


def _view(f, access):
    """What a viewer sees of a file; admins also get its history."""
    shown = {k: f.get(k) for k in ("file_id", "player_id", "name", "filename", "content_type", "size", "updated_at")}
    if access == "admin":
        shown.update({k: f.get(k) for k in ("status", "created_at", "created_by", "updated_by", "deleted_at", "deleted_by")})
        shown["versions"] = f.get("versions") or []
    return shown


def _list(player_id, access):
    files = files_table.query(IndexName="by_player", KeyConditionExpression=Key("player_id").eq(player_id)).get("Items", [])
    current = sorted((f for f in files if f.get("status") == "ready"), key=lambda f: f.get("name", "").lower())
    body = {"files": [_view(f, access) for f in current]}
    if access == "admin":
        deleted = [f for f in files if f.get("status") == "deleted"]
        log = log_table.query(IndexName="by_player", KeyConditionExpression=Key("player_id").eq(player_id)).get("Items", [])
        body["deleted"] = [_view(f, access) for f in sorted(deleted, key=lambda f: f.get("deleted_at") or 0, reverse=True)]
        body["log"] = sorted(log, key=lambda e: e["log_id"], reverse=True)
    return _response(200, body)


def _start_upload(site_id, player, body, email):
    content_type = body.get("content_type")
    if content_type not in TYPES:
        return _response(400, {"error": "Files can be PDF, JPEG, or PNG."})
    filename = FILENAME_RE.sub("_", str(body.get("filename") or "").strip())[:NAME_LIMIT] or "file"
    file_id = body.get("file_id")
    if file_id:
        f = files_table.get_item(Key={"site_id": site_id, "file_id": str(file_id)}).get("Item")
        if not f or f.get("player_id") != player["player_id"] or f.get("status") != "ready":
            return _response(404, {"error": "not found"})
    else:
        name = str(body.get("name") or "").strip()[:NAME_LIMIT]
        if not name:
            return _response(400, {"error": "Give the file a name, e.g. “2026 player contract”."})
        f = {
            "site_id": site_id,
            "file_id": str(uuid.uuid4()),
            "player_id": player["player_id"],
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
        Key=_key(site_id, player["player_id"], f["file_id"]),
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, MAX_BYTES]],
        ExpiresIn=UPLOAD_SECONDS,
    )
    return _response(201, {"file_id": f["file_id"], "upload": upload})


def _confirm_upload(f, email):
    """Records the version the browser just uploaded as the current one."""
    pending = f.get("pending")
    if not pending:
        return _response(400, {"error": "Upload the file first."})
    try:
        head = s3.head_object(Bucket=FILES_BUCKET, Key=_key(f["site_id"], f["player_id"], f["file_id"]))
    except Exception:  # noqa: BLE001 - not uploaded (404) or not readable
        return _response(400, {"error": "Upload the file first."})
    version_id = head.get("VersionId") or ""
    if any(v.get("version_id") == version_id for v in f.get("versions") or []):
        return _response(400, {"error": "Upload the file first."})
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
    files_table.put_item(Item=f)
    _log(f, action, email, version_id)
    return _response(200, _view(f, "admin"))


def _download(f, access, body, email):
    """A short-lived link to the current version, or (admins) any version."""
    version_id = str(body.get("version_id") or "") if access == "admin" else ""
    if version_id:
        version = next((v for v in f.get("versions") or [] if v.get("version_id") == version_id), None)
        if version is None:
            return _response(404, {"error": "not found"})
    elif f.get("status") == "ready":
        version = f["versions"][-1]
    else:
        return _response(404, {"error": "not found"})
    filename = version.get("filename") or "file"
    params = {
        "Bucket": FILES_BUCKET,
        "Key": _key(f["site_id"], f["player_id"], f["file_id"]),
        "ResponseContentDisposition": f'attachment; filename="{filename}"',
        "ResponseContentType": version.get("content_type") or "application/octet-stream",
    }
    if version.get("version_id"):
        params["VersionId"] = version["version_id"]
    url = s3.generate_presigned_url("get_object", Params=params, ExpiresIn=DOWNLOAD_SECONDS)
    _log(f, "downloaded", email, version.get("version_id", ""))
    return _response(200, {"url": url, "filename": filename})


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id, file_id = params.get("site_id"), params.get("player_id"), params.get("file_id")
    is_download = event.get("routeKey", "").endswith("/download")

    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    player = players_table.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item") if site and player_id else None
    access = _access(site_id, email, player) if player else None
    # No access looks the same as no such player.
    if access is None:
        return _response(404, {"error": "not found"})

    if not file_id:
        if method == "GET":
            return _list(player_id, access)
        if method == "POST":
            if access != "admin":
                return _response(403, {"error": "Only club admins can add files."})
            return _start_upload(site_id, player, _body(event), email)
        return _response(400, {"error": "unsupported request"})

    f = files_table.get_item(Key={"site_id": site_id, "file_id": file_id}).get("Item")
    if not f or f.get("player_id") != player_id or (access != "admin" and f.get("status") != "ready"):
        return _response(404, {"error": "not found"})

    if method == "POST" and is_download:
        return _download(f, access, _body(event), email)
    if access != "admin":
        return _response(403, {"error": "Only club admins can change files."})

    if method == "PUT":
        body = _body(event)
        if body.get("confirm") is True:
            return _confirm_upload(f, email)
        if "name" in body and f.get("status") == "ready":
            name = str(body.get("name") or "").strip()[:NAME_LIMIT]
            if not name:
                return _response(400, {"error": "Give the file a name."})
            f["name"] = name
            files_table.put_item(Item=f)
            return _response(200, _view(f, "admin"))
        return _response(400, {"error": "unsupported request"})

    if method == "DELETE":
        if f.get("status") != "ready":
            return _response(404, {"error": "not found"})
        # A delete marker: the versions stay, for admins and the log.
        s3.delete_object(Bucket=FILES_BUCKET, Key=_key(site_id, player_id, file_id))
        f.update({"status": "deleted", "deleted_at": _now(), "deleted_by": email})
        files_table.put_item(Item=f)
        _log(f, "deleted", email, f.get("version_id", ""))
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
