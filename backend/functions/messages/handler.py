import hashlib
import os
import re
import time
import uuid
from datetime import date, datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config

import outbox
from common import (RUNS_CLUB, activity, audited, caller_email, club_timezone, club_today, family_open, family_players, json_body, json_response, player_may_sign_in, players_group_allowed, query_all, staff_roles, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
access_blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])
messages_table = dynamodb.Table(os.environ["MESSAGES_TABLE_NAME"])
log_table = dynamodb.Table(os.environ["FILE_LOG_TABLE_NAME"])
outbox_table = dynamodb.Table(os.environ["OUTBOX_TABLE_NAME"])
ledger_table = dynamodb.Table(os.environ["LEDGER_TABLE_NAME"])
FILES_BUCKET = os.environ["FILES_BUCKET"]
# Presigned URLs need SigV4 and the bucket's region (backend/CLAUDE.md).
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(signature_version="s3v4"))

# Team messaging, in-app (docs/architecture.md, Messages). Membership comes
# from club data on every request, never from the message rows:
# - coach: Coach-role staff in the team's coach_emails
# - parent: sign-in emails of an open family with a child on the team
# - team_parent: a parent of the team in its team_parent_emails
# - player: a player on the team signing in with their own email (13+, or
#   approved by a parent)
# Admins read every team and remove messages; they post only through a
# membership of their own. Disabled people (Edit Access) are in no team.
#
# Channels per team: (label, who reads, who posts). Players read
# Announcements and, where an admin switched it on for the team
# (`players_group`, Edit Teams), talk in Players + Coaches: private to the
# team's players and coaches (no parents). Never for Under-14 divisions
# (`players_group_allowed`). There is no way to message a single player.
CHANNELS = {
    "announcements": ("Announcements", {"coach", "team_parent", "parent", "player"}, {"coach", "team_parent"}),
    "team": ("Parents & Coaches", {"coach", "parent"}, {"coach", "parent"}),
    "parents": ("Parents", {"parent"}, {"parent"}),
    "coaches": ("Coaches & Team Parents", {"coach", "team_parent"}, {"coach", "team_parent"}),
    "players": ("Players + Coaches", {"coach", "player"}, {"coach", "player"}),
}
# Coaches attach files in Players + Coaches (plays, strategies): private
# bucket, files/<site>/teams/<team>/messages/<attachment_id>; downloads are
# short-lived links, logged in FileLog (team_id).
ATTACH_CHANNELS = {"players"}
ATTACH_TYPES = {"application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG"}
ATTACH_MAX_BYTES = 10 * 1024 * 1024
MAX_ATTACHMENTS = 5
UPLOAD_SECONDS = 600
DOWNLOAD_SECONDS = 300
# Uploads never attached to a message are deleted by the cleanup after this.
STALE_UPLOAD_MS = 24 * 3600 * 1000
FILENAME_RE = re.compile(r"[^A-Za-z0-9._ -]")
# One-to-one conversations ("dm-<id>"), between two adults on the team.
ADULT_ROLES = {"coach", "parent"}
ROLE_LABELS = (("coach", "Coach"), ("team_parent", "Team Parent"), ("parent", "Parent"), ("player", "Player"))
MAX_BODY = 2000
PAGE = 50
# A team's messages are read-only after its season's end date, and deleted
# this many days later (the daily cleanup; readers hide them first).
RETENTION_DAYS = 90

# Rows (msg_key): messages m#<team>#<channel>#<message_id>, conversations
# t#<team>#<channel> (members, names), read markers r#<email>#<team>#<channel>
# (the last message_id seen), attachments a#<team>#<attachment_id> (status
# uploading/attached). message_id = <13-digit ms>-<8 hex>, so keys
# sort by time.


def _lower(value):
    return str(value or "").strip().lower()


def _person_id(site_id, email):
    """An opaque id for a member: sign-in emails stay private."""
    return hashlib.sha256(f"{site_id}|{email}".encode()).hexdigest()[:16]


def _direct_id(team_id, a, b):
    low, high = sorted((a, b))
    return "dm-" + hashlib.sha256(f"{team_id}|{low}|{high}".encode()).hexdigest()[:20]


def _role_label(roles):
    return next((label for role, label in ROLE_LABELS if role in roles), "Admin")


def _name(member):
    """A member's name, or their role when the club has none on file."""
    return member["name"] or _role_label(member["roles"])


def _club(site_id):
    """Teams, members per team, admins, and seasons, from club data."""
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return None
    today = club_today(site)
    blocked = {_lower(b.get("email")) for b in query_all(access_blocks_table, site_id)}
    staff = {_lower(m.get("email")): m for m in query_all(staff_table, site_id) if m.get("disabled") is not True}
    teams = {t["team_id"]: t for t in query_all(teams_table, site_id)}
    players = {p["player_id"]: p for p in query_all(players_table, site_id)}
    members = {team_id: {} for team_id in teams}

    def add(team_id, email, role, name):
        if team_id not in members or not email or email in blocked:
            return
        member = members[team_id].setdefault(email, {"roles": set(), "name": ""})
        member["roles"].add(role)
        member["name"] = member["name"] or str(name or "").strip()

    for team_id, team in teams.items():
        for email in map(_lower, team.get("coach_emails") or []):
            if "coach" in staff_roles(staff.get(email)):
                add(team_id, email, "coach", staff[email].get("name"))
    families = [f for f in query_all(families_table, site_id) if family_open(f, today)]
    for family in families:
        team_ids = {players[pid].get("team_id") for pid in family_players(family) if pid in players} - {"", None}
        people = [family.get("parent") or {}] + [c for c in family.get("contacts") or [] if c.get("can_sign_in") is True]
        for person in people:
            for team_id in team_ids:
                add(team_id, _lower(person.get("email")), "parent", person.get("name"))
    utc_today = datetime.now(timezone.utc).date()
    for player in players.values():
        if player.get("team_id") and player_may_sign_in(player, utc_today):
            name = " ".join(filter(None, (player.get("first_name"), player.get("last_name"))))
            add(player["team_id"], _lower(player.get("email")), "player", name)
    for team_id, team in teams.items():
        for email in map(_lower, team.get("team_parent_emails") or []):
            member = members[team_id].get(email)
            if member and "parent" in member["roles"]:
                member["roles"].add("team_parent")
    # Admins and Club Managers read every team and remove messages.
    admins = {e for e, m in staff.items() if staff_roles(m) & RUNS_CLUB and e not in blocked}
    seasons = {s["season_id"]: s for s in query_all(seasons_table, site_id)}
    staff = {e: m for e, m in staff.items() if e not in blocked}
    return {"site": site, "today": today, "teams": teams, "members": members, "admins": admins, "staff": staff, "seasons": seasons,
            "families": families, "players": players,
            # Families who owe / are overdue (Send email/text), read only then.
            "load_ledger": lambda: query_all(ledger_table, site_id)}


def _season_state(team, seasons, today):
    """("open" | "closed" | "expired", season end date or "")."""
    end = (seasons.get(team.get("season_id")) or {}).get("end_date") or ""
    if not valid_date(end) or today <= end:
        return "open", end if valid_date(end) else ""
    deleted_on = (date.fromisoformat(end) + timedelta(days=RETENTION_DAYS)).isoformat()
    return ("closed" if today <= deleted_on else "expired"), end


def _team_channels(team):
    """The team's group channels: Players + Coaches only where switched on,
    and never for an Under-14 division (a flag left on counts as off)."""
    players = team.get("players_group") is True and players_group_allowed(team)
    return {k: v for k, v in CHANNELS.items() if k != "players" or players}


def _thread(site_id, team_id, channel):
    return messages_table.get_item(Key={"site_id": site_id, "msg_key": f"t#{team_id}#{channel}"}).get("Item")


def _threads(site_id, team_id):
    condition = Key("site_id").eq(site_id) & Key("msg_key").begins_with(f"t#{team_id}#")
    return messages_table.query(KeyConditionExpression=condition).get("Items", [])


def _access(club, email, team_id, channel):
    """(can_read, can_post, member roles) for one channel of one team."""
    team = club["teams"].get(team_id)
    if not team or _season_state(team, club["seasons"], club["today"])[0] == "expired":
        return False, False, set()
    member = club["members"][team_id].get(email)
    roles = member["roles"] if member else set()
    admin = email in club["admins"]
    open_ = _season_state(team, club["seasons"], club["today"])[0] == "open"
    if channel in CHANNELS:
        _label, readers, posters = CHANNELS[channel]
        if channel not in _team_channels(team):
            return admin, False, roles  # switched off: admins still read what's there
        return admin or bool(roles & readers), open_ and bool(roles & posters), roles
    if channel.startswith("dm-"):
        thread = _thread(club["site"]["site_id"], team_id, channel)
        mine = bool(thread) and email in thread.get("members", []) and bool(roles & ADULT_ROLES)
        others = [e for e in (thread or {}).get("members", []) if e != email]
        still = all(ADULT_ROLES & club["members"][team_id].get(e, {}).get("roles", set()) for e in others)
        return admin or mine, open_ and mine and still, roles
    return False, False, roles


def _prefix(team_id, channel):
    return f"m#{team_id}#{channel}#"


def _latest(site_id, team_id, channel):
    items = messages_table.query(
        KeyConditionExpression=Key("site_id").eq(site_id) & Key("msg_key").begins_with(_prefix(team_id, channel)),
        ScanIndexForward=False, Limit=1,
    ).get("Items", [])
    return items[0] if items else None


def _unread(site_id, email, team_id, channel):
    marker = messages_table.get_item(Key={"site_id": site_id, "msg_key": f"r#{email}#{team_id}#{channel}"}).get("Item")
    prefix = _prefix(team_id, channel)
    # Ids are the same length, so any later one sorts after "<last>.".
    low = prefix + marker["last"] + "." if marker else prefix
    count, kwargs = 0, {}
    while True:
        result = messages_table.query(
            KeyConditionExpression=Key("site_id").eq(site_id) & Key("msg_key").between(low, prefix + "~"),
            Select="COUNT", **kwargs,
        )
        count += result.get("Count", 0)
        if "LastEvaluatedKey" not in result:
            return count
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _mark_read(site_id, email, team_id, channel, message_id):
    messages_table.put_item(Item={"site_id": site_id, "msg_key": f"r#{email}#{team_id}#{channel}", "last": message_id,
                                  "team_id": team_id})


def _view(site_id, item, email):
    removed = bool(item.get("removed_at"))
    return {
        "message_id": item["message_id"],
        "at": item["at"],
        "body": "" if removed else item.get("body", ""),
        "author_id": _person_id(site_id, item.get("author", "")),
        "author_name": item.get("author_name") or "Member",
        "author_role": item.get("author_role") or "",
        "mine": item.get("author") == email,
        "removed": removed,
        "removed_by": item.get("removed_by", "") if removed else "",
        "attachments": [] if removed else [
            {k: a.get(k) for k in ("id", "name", "content_type", "size")} for a in item.get("attachments") or []
        ],
    }


def _overview(club, email, summary=False):
    site_id = club["site"]["site_id"]
    admin = email in club["admins"]
    me_name = (club["staff"].get(email) or {}).get("name") or ""
    teams, unread_total = [], 0
    for team_id, team in sorted(club["teams"].items(), key=lambda kv: (kv[1].get("order", 0), kv[1].get("name", ""))):
        state, end = _season_state(team, club["seasons"], club["today"])
        member = club["members"][team_id].get(email)
        roles = member["roles"] if member else set()
        if state == "expired" or not (roles or admin):
            continue
        me_name = me_name or (member or {}).get("name", "")
        channels = []
        enabled = _team_channels(team)
        for channel, (label, readers, posters) in CHANNELS.items():
            on = channel in enabled
            if not (admin or (on and roles & readers)):
                continue
            latest = _latest(site_id, team_id, channel)
            if not on and not latest:
                continue  # switched off and empty: nothing for admins to read
            joined = on and bool(roles & readers)
            unread = _unread(site_id, email, team_id, channel) if joined and latest else 0
            unread_total += unread
            can_post = state == "open" and on and bool(roles & posters)
            channels.append({"id": channel, "label": label, "kind": "group", "joined": joined, "can_post": can_post,
                             "can_attach": can_post and channel in ATTACH_CHANNELS and "coach" in roles,
                             "unread": unread, "last_at": latest["at"] if latest else 0})
        for thread in _threads(site_id, team_id):
            channel = thread["msg_key"].split("#", 2)[2]
            mine = email in thread.get("members", []) and bool(roles & ADULT_ROLES)
            if not (mine or admin):
                continue
            names = thread.get("names") or {}
            others = [e for e in thread.get("members", []) if e != email] if mine else thread.get("members", [])
            still = all(ADULT_ROLES & club["members"][team_id].get(e, {}).get("roles", set()) for e in others)
            unread = _unread(site_id, email, team_id, channel) if mine else 0
            unread_total += unread
            channels.append({"id": channel, "label": " & ".join(names.get(e) or "Member" for e in others), "kind": "direct",
                             "joined": mine, "can_post": state == "open" and mine and still, "can_attach": False, "unread": unread,
                             "last_at": thread.get("last_at", 0),
                             "with": [{"id": _person_id(site_id, e), "name": names.get(e) or "Member"} for e in others]})
        people = []
        if roles & ADULT_ROLES:
            people = sorted(
                ({"id": _person_id(site_id, e), "name": _name(m), "role": _role_label(m["roles"])}
                 for e, m in club["members"][team_id].items() if e != email and m["roles"] & ADULT_ROLES),
                key=lambda p: (p["role"] != "Coach", p["name"].lower()),
            )
        teams.append({"team_id": team_id, "name": team.get("name", ""), "division": team.get("division", ""),
                      "state": state, "season_end": end, "roles": sorted(roles), "channels": channels, "people": people})
    if summary:
        return json_response(200, {"unread": unread_total})
    return json_response(200, {"me": {"id": _person_id(site_id, email), "name": me_name}, "admin": admin,
                               "timezone": club_timezone(club["site"]),
                               "retention_days": RETENTION_DAYS, "teams": teams,
                               "attachments": {"types": sorted(ATTACH_TYPES), "max_bytes": ATTACH_MAX_BYTES, "max": MAX_ATTACHMENTS}})


def _list(club, email, team_id, channel, before):
    site_id = club["site"]["site_id"]
    prefix = _prefix(team_id, channel)
    if before:
        condition = Key("site_id").eq(site_id) & Key("msg_key").between(prefix, prefix + str(before))
    else:
        condition = Key("site_id").eq(site_id) & Key("msg_key").begins_with(prefix)
    items = messages_table.query(KeyConditionExpression=condition, ScanIndexForward=False, Limit=PAGE + 1).get("Items", [])
    items = [i for i in items if i.get("message_id") != before]
    more = len(items) > PAGE
    items = list(reversed(items[:PAGE]))
    if items and not before:
        _mark_read(site_id, email, team_id, channel, items[-1]["message_id"])
    return json_response(200, {"messages": [_view(site_id, i, email) for i in items], "more": more})


def _post(club, email, team_id, channel, body):
    site_id = club["site"]["site_id"]
    text = str(body.get("body") or "").strip()
    wanted = body.get("attachments") or []
    if not isinstance(wanted, list) or len(wanted) > MAX_ATTACHMENTS or not all(isinstance(a, str) for a in wanted):
        return json_response(400, {"error": f"Up to {MAX_ATTACHMENTS} files per message."})
    if not text and not wanted:
        return json_response(400, {"error": "Write a message first."})
    if len(text) > MAX_BODY:
        return json_response(400, {"error": f"Messages can be up to {MAX_BODY} characters."})
    members = club["members"].get(team_id, {})
    me = members.get(email)
    if channel == "direct":
        # Start (or continue) a conversation with another adult on the team.
        to = next((e for e, m in members.items() if _person_id(site_id, e) == body.get("to") and e != email), None)
        if not me or not me["roles"] & ADULT_ROLES or not to or not members[to]["roles"] & ADULT_ROLES:
            return json_response(403, {"error": "You can message coaches and parents on your own teams."})
        channel = _direct_id(team_id, email, to)
        if _season_state(club["teams"][team_id], club["seasons"], club["today"])[0] != "open":
            return json_response(403, {"error": "This team's season has ended: its messages are read-only."})
        thread = _thread(site_id, team_id, channel) or {
            "site_id": site_id, "msg_key": f"t#{team_id}#{channel}", "team_id": team_id, "members": sorted((email, to)),
        }
        thread["names"] = {email: _name(me), to: _name(members[to])}
    else:
        can_read, can_post, _roles = _access(club, email, team_id, channel)
        if not can_post:
            team = club["teams"].get(team_id)
            if team and can_read and _season_state(team, club["seasons"], club["today"])[0] == "closed":
                return json_response(403, {"error": "This team's season has ended: its messages are read-only."})
            return json_response(403, {"error": "You can't post here."})
        thread = _thread(site_id, team_id, channel) if channel.startswith("dm-") else None
    attachments, rows = [], []
    if wanted:
        if channel not in ATTACH_CHANNELS or "coach" not in (me or {}).get("roles", set()):
            return json_response(403, {"error": "Only coaches attach files, in Players + Coaches."})
        for attachment_id in dict.fromkeys(wanted):
            row = _attachment_row(site_id, team_id, attachment_id)
            if not row or row.get("uploader") != email or row.get("status") != "uploading" or row.get("channel") != channel:
                return json_response(400, {"error": "A file isn't ready. Attach it again."})
            try:
                head = s3.head_object(Bucket=FILES_BUCKET, Key=row["s3_key"])
            except Exception:  # noqa: BLE001 - not uploaded (yet)
                return json_response(400, {"error": f"{row.get('name') or 'A file'} didn't finish uploading. Attach it again."})
            rows.append((row, head))
            attachments.append({"id": attachment_id, "name": row.get("name") or "file", "content_type": row.get("content_type"),
                                "size": int(head.get("ContentLength") or 0), "version_id": head.get("VersionId", "")})
    now = int(time.time() * 1000)
    message_id = f"{now:013d}-{uuid.uuid4().hex[:8]}"
    item = {"site_id": site_id, "msg_key": _prefix(team_id, channel) + message_id, "team_id": team_id, "channel": channel,
            "message_id": message_id, "at": now, "body": text, "author": email, "author_name": _name(me) if me else "",
            "author_role": _role_label(me["roles"]) if me else ""}
    if attachments:
        item["attachments"] = attachments
    messages_table.put_item(Item=item)
    for row, _head in rows:
        row.update(status="attached", message_id=message_id)
        messages_table.put_item(Item=row)
    if thread:
        thread["last_at"] = now
        messages_table.put_item(Item=thread)
    _mark_read(site_id, email, team_id, channel, message_id)
    result = {"channel": channel, "message": _view(site_id, item, email)}
    also = body.get("also") if channel == "announcements" else None
    if isinstance(also, dict) and (also.get("email") or also.get("sms")):
        # Also email and/or text it to the team, now or at a set time.
        team = club["teams"][team_id]
        status, sent = outbox.create(outbox_table, club, email, _name(me) if me else "", {
            "channels": [c for c in ("email", "sms") if also.get(c)], "team_id": team_id,
            "groups": list(outbox.TEAM_GROUPS), "subject": f"{team.get('name') or 'Team'}: announcement",
            "body": text, "text": also.get("text") or "", "send_at": also.get("send_at")},
            source="announcement", message_id=message_id, skip_check=True)
        result["outbox"] = sent if status == 201 else {"error": sent["error"]}
    return json_response(201, result)


def _remove(club, email, team_id, channel, message_id):
    site_id = club["site"]["site_id"]
    key = {"site_id": site_id, "msg_key": _prefix(team_id, channel) + str(message_id)}
    item = messages_table.get_item(Key=key).get("Item")
    can_read = _access(club, email, team_id, channel)[0]
    if not item or not can_read:
        return json_response(404, {"error": "not found"})
    admin = email in club["admins"]
    if item.get("author") != email and not admin:
        return json_response(403, {"error": "Only the writer or a club admin can remove a message."})
    if not item.get("removed_at"):
        item.update(body="", removed_at=int(time.time() * 1000), removed_by="writer" if item.get("author") == email else "admin",
                    removed_by_email=email)
        # The files go with the text: every version, and their rows.
        for attachment in item.get("attachments") or []:
            _delete_versions(_attachment_key(site_id, team_id, attachment["id"]))
            messages_table.delete_item(Key={"site_id": site_id, "msg_key": f"a#{team_id}#{attachment['id']}"})
            log_table.put_item(Item={**activity(site_id, "team_id", team_id, email, "message_file_removed"),
                                     "attachment_id": attachment["id"], "name": attachment.get("name", "")})
        item["attachments"] = []
        messages_table.put_item(Item=item)
    return json_response(200, {"message": _view(site_id, item, email)})


def _attachment_key(site_id, team_id, attachment_id):
    return f"files/{site_id}/teams/{team_id}/messages/{attachment_id}"


def _attachment_row(site_id, team_id, attachment_id):
    return messages_table.get_item(Key={"site_id": site_id, "msg_key": f"a#{team_id}#{attachment_id}"}).get("Item")


def _delete_versions(prefix):
    """Every version and delete marker under a key prefix (private bucket)."""
    for result in s3.get_paginator("list_object_versions").paginate(Bucket=FILES_BUCKET, Prefix=prefix):
        objects = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in result.get("Versions", []) + result.get("DeleteMarkers", [])]
        if objects:
            s3.delete_objects(Bucket=FILES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _start_upload(club, email, team_id, channel, body):
    """A coach's file for a Players + Coaches message: a presigned POST to
    the private bucket; the message that names it attaches it."""
    site_id = club["site"]["site_id"]
    _can_read, can_post, roles = _access(club, email, team_id, channel)
    if channel not in ATTACH_CHANNELS or not can_post or "coach" not in roles:
        return json_response(403, {"error": "Only coaches attach files, in Players + Coaches."})
    content_type = body.get("content_type")
    if content_type not in ATTACH_TYPES:
        return json_response(400, {"error": "Files can be PDF, JPEG, or PNG."})
    name = FILENAME_RE.sub("", str(body.get("filename") or "")).strip()[:100] or f"file.{ATTACH_TYPES[content_type].lower()}"
    attachment_id = uuid.uuid4().hex
    row = {"site_id": site_id, "msg_key": f"a#{team_id}#{attachment_id}", "team_id": team_id, "channel": channel,
           "attachment_id": attachment_id, "status": "uploading", "uploader": email, "name": name,
           "content_type": content_type, "created_at": int(time.time() * 1000),
           "s3_key": _attachment_key(site_id, team_id, attachment_id)}
    messages_table.put_item(Item=row)
    upload = s3.generate_presigned_post(
        Bucket=FILES_BUCKET,
        Key=row["s3_key"],
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, ATTACH_MAX_BYTES]],
        ExpiresIn=UPLOAD_SECONDS,
    )
    return json_response(201, {"attachment_id": attachment_id, "upload": upload})


def _download(club, email, team_id, channel, message_id, attachment_id):
    """A 5-minute link to a message's file, for anyone who reads the channel
    (admins too); every download goes to FileLog."""
    site_id = club["site"]["site_id"]
    item = messages_table.get_item(Key={"site_id": site_id, "msg_key": _prefix(team_id, channel) + str(message_id)}).get("Item")
    attachment = next((a for a in (item or {}).get("attachments") or [] if a.get("id") == attachment_id), None)
    if not item or item.get("removed_at") or not attachment:
        return json_response(404, {"error": "not found"})
    name = attachment.get("name") or "file"
    params = {
        "Bucket": FILES_BUCKET,
        "Key": _attachment_key(site_id, team_id, attachment_id),
        "ResponseContentDisposition": f'attachment; filename="{name}"',
        "ResponseContentType": attachment.get("content_type") or "application/octet-stream",
    }
    if attachment.get("version_id"):
        params["VersionId"] = attachment["version_id"]
    url = s3.generate_presigned_url("get_object", Params=params, ExpiresIn=DOWNLOAD_SECONDS)
    log_table.put_item(Item={**activity(site_id, "team_id", team_id, email, "message_file_downloaded"),
                             "attachment_id": attachment_id, "name": name, "message_id": message_id})
    return json_response(200, {"url": url, "filename": name})


def _outbox(club, email, method, outbox_id, event):
    """Send email/text: admins and Club Managers to anyone; a team's
    coaches and Team Parent to that team (outbox.py)."""
    if email not in club["admins"] and not outbox.sendable_teams(club, email):
        return json_response(404, {"error": "not found"})
    if str(event.get("routeKey", "")).endswith("/outbox-lists") and method == "PUT":
        status, body = outbox.save_lists(sites_table, club, email, json_body(event))
        return json_response(status, body)
    if method == "GET" and not outbox_id:
        return json_response(200, outbox.list_rows(outbox_table, club, email, query_all))
    if method == "POST" and not outbox_id:
        member = club["staff"].get(email) or next((m for t in club["members"].values() for e, m in t.items() if e == email), {})
        status, body = outbox.create(outbox_table, club, email, member.get("name") or "", json_body(event))
        return json_response(status, body)
    if method in ("PUT", "DELETE") and outbox_id:
        status, body = outbox.update(outbox_table, club, email, outbox_id, json_body(event) if method == "PUT" else {},
                                     cancel=method == "DELETE")
        return json_response(status, body)
    return json_response(405, {"error": "method not allowed"})


def _cleanup():
    """Daily: delete messages, conversations and read markers of teams whose
    season ended more than RETENTION_DAYS ago, or that no longer exist."""
    deleted = 0
    kwargs = {}
    while True:
        page = sites_table.scan(ProjectionExpression="site_id, info", **kwargs)
        for site in page.get("Items", []):
            site_id = site["site_id"]
            rows = query_all(messages_table, site_id)
            if not rows:
                continue
            today = club_today(site)
            teams = {t["team_id"]: t for t in query_all(teams_table, site_id)}
            seasons = {s["season_id"]: s for s in query_all(seasons_table, site_id)}
            gone = {tid for tid in {r.get("team_id") for r in rows}
                    if tid not in teams or _season_state(teams[tid], seasons, today)[0] == "expired"}
            stale_before = int(time.time() * 1000) - STALE_UPLOAD_MS
            with messages_table.batch_writer() as batch:
                for row in rows:
                    stale = row["msg_key"].startswith("a#") and row.get("status") == "uploading" and row.get("created_at", 0) < stale_before
                    if row.get("team_id") in gone or stale:
                        batch.delete_item(Key={"site_id": site_id, "msg_key": row["msg_key"]})
                        deleted += 1
                    if stale and row.get("team_id") not in gone:
                        _delete_versions(row["s3_key"])
            # Every file of the gone teams' messages, every version.
            for team_id in gone:
                _delete_versions(f"files/{site_id}/teams/{team_id}/")
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    print(f"messages cleanup: {deleted} row(s) deleted")
    return {"deleted": deleted}


@audited
def handler(event, context):
    if event.get("cleanup") is True and "requestContext" not in event:
        return _cleanup()
    if event.get("send_due") is True and "requestContext" not in event:
        return outbox.send_due(outbox_table, _club, Key)
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    method = event.get("requestContext", {}).get("http", {}).get("method")
    path = event.get("pathParameters") or {}
    query = event.get("queryStringParameters") or {}
    club = _club(path.get("site_id"))
    if not club:
        return json_response(404, {"error": "not found"})
    team_id, channel = path.get("team_id"), path.get("channel")
    if str(event.get("routeKey", "")).split(" ")[-1].startswith("/sites/{site_id}/outbox"):
        return _outbox(club, email, method, path.get("outbox_id"), event)
    if method == "GET" and not team_id:
        # Someone with no team and no admin role isn't in the club's messaging.
        if email not in club["admins"] and not any(email in m for m in club["members"].values()):
            return json_response(404, {"error": "not found"})
        return _overview(club, email, summary=query.get("summary") == "1")
    if method == "POST" and team_id and channel and path.get("attachment_id"):
        if not _access(club, email, team_id, channel)[0]:
            return json_response(404, {"error": "not found"})
        return _download(club, email, team_id, channel, path.get("message_id"), path["attachment_id"])
    if method == "POST" and team_id and channel and str(event.get("routeKey", "")).endswith("/attachments"):
        return _start_upload(club, email, team_id, channel, json_body(event))
    if method == "POST" and team_id and channel:
        return _post(club, email, team_id, channel, json_body(event))
    if not team_id or not channel or not _access(club, email, team_id, channel)[0]:
        return json_response(404, {"error": "not found"})
    if method == "GET":
        return _list(club, email, team_id, channel, query.get("before") or "")
    if method == "DELETE" and path.get("message_id"):
        return _remove(club, email, team_id, channel, path["message_id"])
    return json_response(405, {"error": "method not allowed"})
