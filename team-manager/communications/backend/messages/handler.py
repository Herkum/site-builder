# COPY of backend/functions/messages/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import hashlib
import os
import uuid
from datetime import date, datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.client import Config

import outbox
import reminders
import team_albums
import common
from common import db

api = common.Api(__name__)

# Presigned URLs need SigV4 and the bucket's region (backend/CLAUDE.md).
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(signature_version="s3v4"))

# Team messaging, in-app (docs/architecture.md, Messages). Membership comes
# from club data on every request, never from the message rows:
# - coach: Coach-role staff in the team's coach_emails, and Team Managers
#   in its manager_emails (also "team_manager", for their label)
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
# team's players and coaches (no parents). Never for 13U and younger
# (`players_group_allowed`). There is no way to message a single player.
CHANNELS = {
    "announcements": ("Announcements", {"coach", "team_parent", "parent", "player"}, {"coach", "team_parent"}),
    "team": ("Parents & Coaches", {"coach", "parent"}, {"coach", "parent"}),
    "parents": ("Parents", {"parent"}, {"parent"}),
    "coaches": ("Coaches & Team Parents", {"coach", "team_parent"}, {"coach", "team_parent"}),
    # Coaches only (decided 2026-12-29): the team's coaches and Team
    # Managers (who take part as "coach"); no Team Parent, parents or players.
    "coaches_only": ("Coaches", {"coach"}, {"coach"}),
    "players": ("Players + Coaches", {"coach", "player"}, {"coach", "player"}),
}
# Coaches attach files in Players + Coaches (plays, strategies): private
# bucket, files/<site>/teams/<team>/messages/<attachment_id>; downloads are
# short-lived links, logged in FileLog (team_id).
ATTACH_CHANNELS = {"players"}
ATTACH_TYPES = {"application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG"}
ATTACH_MAX_BYTES = 10 * 1024 * 1024
MAX_ATTACHMENTS = 5
# Uploads never attached to a message are deleted by the cleanup after this.
STALE_UPLOAD_MS = 24 * 3600 * 1000
# Messages to chosen people ("dm-<id>"): two or more adults on the team.
MAX_RECIPIENTS = 50
ADULT_ROLES = {"coach", "parent"}
# A Team Manager takes part with a coach's channels (decided 2026-12-26):
# members get both "team_manager" (their label) and "coach" (the channels).
ROLE_LABELS = (("team_manager", "Team Manager"), ("coach", "Coach"), ("team_parent", "Team Parent"), ("parent", "Parent"), ("player", "Player"))
PAGE = 50
# A team's messages are read-only after its season's end date, and deleted
# this many days later (the daily cleanup; readers hide them first).
RETENTION_DAYS = 90

# Rows (msg_key): messages m#<team>#<channel>#<message_id>, conversations
# t#<team>#<channel> (members, names), read markers r#<email>#<team>#<channel>
# (the last message_id seen) and r#<email>#<team>#<channel>#<mail thread>,
# mail threads h#<team>#<channel>#<mail thread> (below), attachments a#<team>#<attachment_id> (status
# uploading/attached). message_id = <13-digit ms>-<8 hex>, so keys
# sort by time.


def _direct_id(team_id, emails):
    """The same people always share the same one, whoever writes first."""
    return "dm-" + hashlib.sha256("|".join((team_id, *sorted(emails))).encode()).hexdigest()[:20]


def _and(names):
    return " & ".join(filter(None, (", ".join(names[:-1]), names[-1] if names else "")))


def _role_label(roles):
    return next((label for role, label in ROLE_LABELS if role in roles), "Admin")


def _name(member):
    """A member's name, or their role when the club has none on file."""
    return member["name"] or _role_label(member["roles"])


def _club(site_id):
    """Teams, members per team, admins, and seasons, from club data."""
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return None
    today = common.club_today(site)
    blocked = {common.lower(b.get("email")) for b in common.query_all(db.access_blocks, site_id)}
    staff = {common.lower(m.get("email")): m for m in common.query_all(db.staff, site_id) if m.get("disabled") is not True}
    teams = {t["team_id"]: t for t in common.query_all(db.teams, site_id)}
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
    members, families = _members(site_id, today, staff, teams, players, blocked)
    # Admins and Club Managers read every team and remove messages.
    admins = {e for e, m in staff.items() if common.staff_roles(m) & common.RUNS_CLUB and e not in blocked}
    seasons = {s["season_id"]: s for s in common.query_all(db.seasons, site_id)}
    staff = {e: m for e, m in staff.items() if e not in blocked}
    club = {"site": site, "today": today, "teams": teams, "members": members, "admins": admins, "staff": staff, "seasons": seasons,
            "families": families, "players": players, "blocked": blocked,
            # Families who owe / are overdue (outbox.py), read only then.
            "load_ledger": lambda: common.query_all(db.ledger, site_id)}
    club["in_app"] = lambda row, emails: _in_app(club, row, emails)
    return club


def _members(site_id, today, staff, teams, players, blocked):
    """({team_id: {email: {roles, name}}}, open families): coaches and Team
    Managers, parents, players who sign in, and Team Parents, worked out
    from club data; disabled emails are in no team."""
    members = {team_id: {} for team_id in teams}

    def add(team_id, email, role, name):
        if team_id not in members or not email or email in blocked:
            return
        member = members[team_id].setdefault(email, {"roles": set(), "name": ""})
        member["roles"].add(role)
        member["name"] = member["name"] or str(name or "").strip()

    for team_id, team in teams.items():
        for email in map(common.lower, team.get("coach_emails") or []):
            if "coach" in common.staff_roles(staff.get(email)):
                add(team_id, email, "coach", staff[email].get("name"))
        for email in map(common.lower, team.get("manager_emails") or []):
            if "team_manager" in common.staff_roles(staff.get(email)):
                add(team_id, email, "coach", staff[email].get("name"))
                add(team_id, email, "team_manager", staff[email].get("name"))
    families = [f for f in common.query_all(db.families, site_id) if common.family_open(f, today)]
    for family in families:
        team_ids = {players[pid].get("team_id") for pid in common.family_players(family) if pid in players} - {"", None}
        people = [family.get("parent") or {}] + [c for c in family.get("contacts") or [] if c.get("can_sign_in") is True]
        for person in people:
            for team_id in team_ids:
                add(team_id, common.lower(person.get("email")), "parent", person.get("name"))
    utc_today = datetime.now(timezone.utc).date()
    for player in players.values():
        if player.get("team_id") and common.player_may_sign_in(player, utc_today):
            name = common.full_name(player)
            add(player["team_id"], common.lower(player.get("email")), "player", name)
    _flag_team_parents(members, teams)
    return members, families


def _flag_team_parents(members, teams):
    """A team's Team Parents: flagged emails that are its parents now."""
    for team_id, team in teams.items():
        for email in map(common.lower, team.get("team_parent_emails") or []):
            member = members[team_id].get(email)
            if member and "parent" in member["roles"]:
                member["roles"].add("team_parent")


def _keep_days(site):
    """How long after a season ends its messages are kept: RETENTION_DAYS for
    every club. Plans no longer set it, and team albums are never deleted for
    age: clubs delete their own (decided 2026-12-30)."""
    return RETENTION_DAYS


def _season_state(team, seasons, today, keep=RETENTION_DAYS):
    """("open" | "closed" | "expired", season end date or "")."""
    end = (seasons.get(team.get("season_id")) or {}).get("end_date") or ""
    if not common.valid_date(end) or today <= end:
        return "open", end if common.valid_date(end) else ""
    deleted_on = (date.fromisoformat(end) + timedelta(days=keep)).isoformat()
    return ("closed" if today <= deleted_on else "expired"), end


def _team_channels(team):
    """The team's group channels: Players + Coaches only where switched on,
    and never for 13U and younger (a flag left on counts as off)."""
    players = team.get("players_group") is True and common.players_group_allowed(team)
    return {k: v for k, v in CHANNELS.items() if k != "players" or players}


def _thread(site_id, team_id, channel):
    return db.messages.get_item(Key={"site_id": site_id, "msg_key": f"t#{team_id}#{channel}"}).get("Item")


def _threads(site_id, team_id):
    condition = Key("site_id").eq(site_id) & Key("msg_key").begins_with(f"t#{team_id}#")
    return db.messages.query(KeyConditionExpression=condition).get("Items", [])


def _access(club, email, team_id, channel):
    """(can_read, can_post, member roles) for one channel of one team."""
    team = club["teams"].get(team_id)
    if not team or _season_state(team, club["seasons"], club["today"], _keep_days(club["site"]))[0] == "expired":
        return False, False, set()
    member = club["members"][team_id].get(email)
    roles = member["roles"] if member else set()
    admin = email in club["admins"]
    open_ = _season_state(team, club["seasons"], club["today"], _keep_days(club["site"]))[0] == "open"
    if channel in CHANNELS:
        _label, readers, posters = CHANNELS[channel]
        if channel not in _team_channels(team):
            return admin, False, roles  # switched off: admins still read what's there
        return admin or bool(roles & readers), open_ and bool(roles & posters), roles
    if channel.startswith("dm-"):
        thread = _thread(club["site"]["site_id"], team_id, channel)
        mine = bool(thread) and email in thread.get("members", []) and bool(roles & ADULT_ROLES)
        others = [e for e in (thread or {}).get("members", []) if e != email]
        still = any(ADULT_ROLES & club["members"][team_id].get(e, {}).get("roles", set()) for e in others)
        return admin or mine, open_ and mine and still, roles
    return False, False, roles


def _prefix(team_id, channel):
    return f"m#{team_id}#{channel}#"


# Mail threads: a message with a subject starts one, replies carry its
# `thread_id` (the first message's id). Each Announcement, and each of a
# person's own club announcements, is a thread by itself (no replies).
# Messages without a subject (from before threads) make one per channel,
# EARLIER. The inbox reads a team's summary rows (`_mails`) instead of every
# message: subject, last message, who wrote, how many.
EARLIER = "earlier"
SNIPPET = 160
MAX_MAILS = 500


def _all(condition):
    items, kwargs = [], {}
    while True:
        page = db.messages.query(KeyConditionExpression=condition, **kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _begins(site_id, prefix):
    return Key("site_id").eq(site_id) & Key("msg_key").begins_with(prefix)


def _alone(channel):
    return channel == "announcements" or channel.startswith("in-")


def _mail_of(channel, item):
    return item["message_id"] if _alone(channel) else item.get("thread_id") or EARLIER


def _summary(site_id, team_id, channel, mail, items):
    """A thread's summary row, from its messages (oldest first)."""
    last = items[-1]
    subject = next((i["subject"] for i in items if i.get("subject")), "")
    return {"site_id": site_id, "msg_key": f"h#{team_id}#{channel}#{mail}", "team_id": team_id, "channel": channel, "thread": mail,
            "subject": subject, "last_id": last["message_id"], "at": last["at"], "count": len(items),
            "snippet": " ".join(str(last.get("body") or "").split())[:SNIPPET], "removed": bool(last.get("removed_at")),
            "files": any(i.get("attachments") for i in items),
            "authors": {i.get("author") or "": i.get("author_name") or "Member" for i in items}}


def _mails(site_id, team_id, posting=False):
    """A team's threads. The first time, made from its messages so far (a
    team without any is left alone until someone posts)."""
    rows = _all(_begins(site_id, f"h#{team_id}#"))
    if any(r.get("built") for r in rows):
        return [r for r in rows if not r.get("built")]
    threads = {}
    for item in _all(_begins(site_id, f"m#{team_id}#")):
        threads.setdefault((item["channel"], _mail_of(item["channel"], item)), []).append(item)
    built = [_summary(site_id, team_id, channel, mail, items) for (channel, mail), items in threads.items()]
    if not built and not posting:
        return []
    with db.messages.batch_writer() as batch:
        for row in built:
            batch.put_item(Item=row)
        batch.put_item(Item={"site_id": site_id, "msg_key": f"h#{team_id}#", "team_id": team_id, "built": True})
    return built


def _add_to_mail(site_id, team_id, channel, mail, item):
    """Puts a new message on its thread's summary. Two at once: the second
    tries again on the first's."""
    key = {"site_id": site_id, "msg_key": f"h#{team_id}#{channel}#{mail}"}
    new = _summary(site_id, team_id, channel, mail, [item])
    for _try in range(8):
        old = db.messages.get_item(Key=key, ConsistentRead=True).get("Item")
        if not old:
            row, check = new, {"ConditionExpression": "attribute_not_exists(msg_key)"}
        else:
            newest = new if new["last_id"] > old["last_id"] else old
            row = {**newest, "subject": old["subject"] or new["subject"], "count": int(old["count"]) + 1, "files": old["files"] or new["files"],
                   "authors": {**old["authors"], **new["authors"]}}
            check = {"ConditionExpression": "#c = :c", "ExpressionAttributeNames": {"#c": "count"},
                     "ExpressionAttributeValues": {":c": old["count"]}}
        try:
            db.messages.put_item(Item=row, **check)
            return
        except Exception as error:  # noqa: BLE001
            if "ConditionalCheckFailed" not in str(error) and "ConditionalCheckFailed" not in type(error).__name__:
                raise


def _mail_items(site_id, team_id, channel, mail):
    prefix = _prefix(team_id, channel)
    if _alone(channel):
        item = db.messages.get_item(Key={"site_id": site_id, "msg_key": prefix + mail}).get("Item")
        return [item] if item else []
    # Nothing in a thread is older than its first message.
    start = prefix if mail == EARLIER else prefix + mail
    return [i for i in _all(Key("site_id").eq(site_id) & Key("msg_key").between(start, prefix + "~")) if _mail_of(channel, i) == mail]


def _marker_key(email, team_id, channel, mail=""):
    return f"r#{email}#{team_id}#{channel}" + (f"#{mail}" if mail else "")


_last_message_ms = 0


def _new_message_id(at_least=0):
    """(ms, id): 13-digit ms + "-" + 8 hex. Each id this process makes sorts
    after the one before, even in the same millisecond (the random part
    alone would order those by chance), so read markers and "notified"
    compare as written."""
    global _last_message_ms
    now = max(common.now_ms(), _last_message_ms + 1, at_least)
    _last_message_ms = now
    return now, f"{now:013d}-{uuid.uuid4().hex[:8]}"


def _read_to(markers, email, team_id, channel, mail):
    """The last message of a thread they've seen: opened there, or with the
    whole channel."""
    return max((markers.get(_marker_key(email, team_id, channel, m)) or {}).get("last") or "" for m in (mail, ""))


def _mark_read(site_id, email, team_id, channel, message_id, mail=""):
    db.messages.put_item(Item={"site_id": site_id, "msg_key": _marker_key(email, team_id, channel, mail), "last": message_id,
                                  "team_id": team_id})


def _view(site_id, item, email):
    removed = bool(item.get("removed_at"))
    return {
        "message_id": item["message_id"],
        "at": item["at"],
        "subject": "" if removed else item.get("subject", ""),
        "body": "" if removed else item.get("body", ""),
        "author_id": common.person_id(site_id, item.get("author", "")),
        "author_name": item.get("author_name") or "Member",
        "author_role": item.get("author_role") or "",
        "mine": item.get("author") == email,
        "removed": removed,
        "removed_by": item.get("removed_by", "") if removed else "",
        "attachments": [] if removed else [
            {k: a.get(k) for k in ("id", "name", "content_type", "size")} for a in item.get("attachments") or []
        ],
    }


# A person's own announcements that aren't for a whole team (the club, a
# group, a list): one row each, as a channel only they read. Kept as long as
# a team's messages are after its season.
CLUB, INBOX = "club", "inbox"


def _inbox(site_id, email):
    return f"in-{common.person_id(site_id, email)}"


def _in_club(club, email):
    """Whether they have Messages at all: staff, a parent or contact who
    signs in, anyone on a team."""
    if email in club["blocked"]:
        return False
    return (email in club["staff"] or any(email in m for m in club["members"].values())
            or bool(outbox.contacts_of(dict(club, staff={}, players={}), {email})))


def _in_app(club, row, emails):
    """An announcement going out (outbox.deliver), in Messages: to a whole
    team, in its Announcements; else in each person's Club messages. Returns
    how many people have it there."""
    site_id, team_id = club["site"]["site_id"], row.get("team_id") or ""
    if row.get("message_id"):
        return len(emails)  # posted in Announcements already
    now, message_id = _new_message_id()
    author = row.get("created_by") or ""
    item = {"site_id": site_id, "message_id": message_id, "at": now, "subject": row.get("subject") or "", "body": row["body"],
            "author": author, "author_name": row.get("created_by_name") or club["site"].get("name") or ""}
    team = club["teams"].get(team_id)
    if team and set(outbox.TEAM_GROUPS) <= set(row.get("groups") or []) and _season_state(team, club["seasons"], club["today"], _keep_days(club["site"]))[0] == "open":
        me = club["members"][team_id].get(author)
        db.messages.put_item(Item={**item, "msg_key": _prefix(team_id, "announcements") + message_id, "team_id": team_id,
                                      "channel": "announcements", "author_role": _role_label(me["roles"]) if me else "Club"})
        _mails(site_id, team_id, posting=True)  # made before this one, so it's counted once
        _add_to_mail(site_id, team_id, "announcements", message_id, item)
        if me:
            _mark_read(site_id, author, team_id, "announcements", message_id, message_id)
        row["message_id"] = message_id
        return len(emails)
    with db.messages.batch_writer() as batch:
        for email in emails:
            channel = _inbox(site_id, email)
            batch.put_item(Item={**item, "msg_key": _prefix(CLUB, channel) + message_id, "team_id": CLUB, "channel": channel,
                                 "author_role": team.get("name", "") if team else "Club"})
    return len(emails)


def _notify_chat(club, email, team_id, channel, thread, mail, message_id, author_name):
    """Emails or texts the others in a conversation who asked for that: that
    there's something new, never what it says. Once, until they open it."""
    site, members = club["site"], club["members"].get(team_id, {})
    site_id = site["site_id"]
    if channel in CHANNELS:
        label, readers, _posters = CHANNELS[channel]
        others = {e for e, m in members.items() if e != email and m["roles"] & readers}
    else:
        label, others = "", {e for e in thread["members"] if e != email and members.get(e, {}).get("roles", set()) & ADULT_ROLES}
    emails, phones = [], []
    for address, phone, me in outbox.contacts_of(club, others):
        by_email = bool(address) and common.contact_pref(site_id, address).get("email_chat") is True
        by_text = not common.sms_allowed(site, phone) and common.sms_wanted(site, phone, "chat")
        if not (by_email or by_text):
            continue
        markers = {k: db.messages.get_item(Key={"site_id": site_id, "msg_key": k}).get("Item") or {}
                   for k in (_marker_key(me, team_id, channel, m) for m in (mail, ""))}
        key = _marker_key(me, team_id, channel, mail)
        if str(markers[key].get("notified") or "") > _read_to(markers, me, team_id, channel, mail):
            continue
        db.messages.put_item(Item={"last": "", **markers[key], "site_id": site_id, "msg_key": key, "team_id": team_id, "notified": message_id})
        emails += [address] if by_email else []
        phones += [phone] if by_text else []
    who = author_name or "Someone"
    team = club["teams"][team_id].get("name") or "your team"
    said = f"{who} wrote in {label} ({team})." if label else f"{who} sent you a message ({team})."
    link = common.app_link(f"#/club/{site_id}")
    if emails:
        common.send_email(emails, f"New message: {team}" + (f" {label}" if label else ""),
                   f"{said}\n\nRead it and reply in Messages: {link}\n\nYou won't get another email about this message's replies until you open it.",
                   site=site, optional=True, kind="chat")
    if phones:
        common.send_sms_bulk(site, phones, f"{said} Read it: {link}", kind="chat")


def _overview(club, email, summary=False):
    site_id = club["site"]["site_id"]
    admin = email in club["admins"]
    me_name = (club["staff"].get(email) or {}).get("name") or ""
    teams, mails = [], []
    markers = {m["msg_key"]: m for m in _all(_begins(site_id, f"r#{email}#"))}

    def add_mails(rows, joined):
        """Adds threads to the inbox; (how many are unread, the newest's time)."""
        unread = 0
        for row in rows:
            new = joined and row["last_id"] > _read_to(markers, email, row["team_id"], row["channel"], row["thread"])
            unread += new
            authors = row.get("authors") or {}
            mails.append({"team_id": row["team_id"], "channel": INBOX if row["team_id"] == CLUB else row["channel"],
                          **{k: row.get(k) for k in ("thread", "subject", "snippet", "count", "at", "removed", "files")}, "unread": new,
                          "names": [n for e, n in authors.items() if e != email] + (["You"] if email in authors else [])})
        return unread, max((row["at"] for row in rows), default=0)

    for team_id, team in sorted(club["teams"].items(), key=lambda kv: (kv[1].get("order", 0), kv[1].get("name", ""))):
        state, end = _season_state(team, club["seasons"], club["today"], _keep_days(club["site"]))
        member = club["members"][team_id].get(email)
        roles = member["roles"] if member else set()
        if state == "expired" or not (roles or admin):
            continue
        me_name = me_name or (member or {}).get("name", "")
        channels = []
        enabled = _team_channels(team)
        by_channel = {}
        for row in _mails(site_id, team_id):
            by_channel.setdefault(row["channel"], []).append(row)
        for channel, (label, readers, posters) in CHANNELS.items():
            on = channel in enabled
            if not (admin or (on and roles & readers)):
                continue
            rows = by_channel.get(channel, [])
            if not on and not rows:
                continue  # switched off and empty: nothing for admins to read
            joined = on and bool(roles & readers)
            unread, last_at = add_mails(rows, joined)
            can_post = state == "open" and on and bool(roles & posters)
            channels.append({"id": channel, "label": label, "kind": "group", "joined": joined, "can_post": can_post,
                             "can_attach": can_post and channel in ATTACH_CHANNELS and "coach" in roles,
                             "unread": unread, "last_at": last_at})
        for thread in _threads(site_id, team_id):
            channel = thread["msg_key"].split("#", 2)[2]
            mine = email in thread.get("members", []) and bool(roles & ADULT_ROLES)
            if not (mine or admin):
                continue
            names = thread.get("names") or {}
            others = [e for e in thread.get("members", []) if e != email] if mine else thread.get("members", [])
            still = any(ADULT_ROLES & club["members"][team_id].get(e, {}).get("roles", set()) for e in others)
            unread, _at = add_mails(by_channel.get(channel, []), mine)
            channels.append({"id": channel, "label": _and([names.get(e) or "Member" for e in others]), "kind": "direct",
                             "joined": mine, "can_post": state == "open" and mine and still, "can_attach": False, "unread": unread,
                             "last_at": thread.get("last_at", 0),
                             "with": [{"id": common.person_id(site_id, e), "name": names.get(e) or "Member"} for e in others]})
        people = []
        if roles & ADULT_ROLES:
            people = sorted(
                ({"id": common.person_id(site_id, e), "name": _name(m), "role": _role_label(m["roles"])}
                 for e, m in club["members"][team_id].items() if e != email and m["roles"] & ADULT_ROLES),
                key=lambda p: (p["role"] != "Coach", p["name"].lower()),
            )
        teams.append({"team_id": team_id, "name": team.get("name", ""), "division": team.get("division", ""),
                      "state": state, "season_end": end, "roles": sorted(roles), "channels": channels, "people": people})
    inbox = _inbox(site_id, email)
    items = db.messages.query(KeyConditionExpression=_begins(site_id, _prefix(CLUB, inbox)), ScanIndexForward=False,
                                 Limit=MAX_MAILS).get("Items", [])
    inbox_unread, inbox_at = add_mails([_summary(site_id, CLUB, inbox, i["message_id"], [i]) for i in items], True)
    if summary:
        return common.json_response(200, {"unread": sum(m["unread"] for m in mails)})
    return common.json_response(200, {"me": {"id": common.person_id(site_id, email), "name": me_name}, "admin": admin,
                               "timezone": common.club_timezone(club["site"]),
                               "retention_days": _keep_days(club["site"]), "max_recipients": MAX_RECIPIENTS, "teams": teams,
                               "inbox": {"unread": inbox_unread, "last_at": inbox_at},
                               # The inbox: threads, newest first.
                               "threads": sorted(mails, key=lambda m: m["at"], reverse=True)[:MAX_MAILS],
                               # Announcements go the way each person chose, and who may send them.
                               "by_preference": True, "can_send": admin or bool(outbox.sendable_teams(club, email)),
                               "attachments": {"types": sorted(ATTACH_TYPES), "max_bytes": ATTACH_MAX_BYTES, "max": MAX_ATTACHMENTS}})


def _open_mail(club, email, team_id, channel, mail):
    """One thread, whole and oldest first; opening it reads it. `read_to`:
    the last message they'd seen before."""
    site_id = club["site"]["site_id"]
    items = _mail_items(site_id, team_id, channel, mail)
    if not items:
        return common.json_response(404, {"error": "not found"})
    markers = {k: db.messages.get_item(Key={"site_id": site_id, "msg_key": k}).get("Item") or {}
               for k in (_marker_key(email, team_id, channel, m) for m in (mail, ""))}
    read_to = _read_to(markers, email, team_id, channel, mail)
    if items[-1]["message_id"] > read_to:
        _mark_read(site_id, email, team_id, channel, items[-1]["message_id"], mail)
    return common.json_response(200, {"messages": [_view(site_id, i, email) for i in items], "more": False, "read_to": read_to})


def _list(club, email, team_id, channel, before):
    """A channel's messages in a row, a page at a time (an editor from
    before mail threads)."""
    site_id = club["site"]["site_id"]
    prefix = _prefix(team_id, channel)
    if before:
        condition = Key("site_id").eq(site_id) & Key("msg_key").between(prefix, prefix + str(before))
    else:
        condition = Key("site_id").eq(site_id) & Key("msg_key").begins_with(prefix)
    items = db.messages.query(KeyConditionExpression=condition, ScanIndexForward=False, Limit=PAGE + 1).get("Items", [])
    items = [i for i in items if i.get("message_id") != before]
    more = len(items) > PAGE
    items = list(reversed(items[:PAGE]))
    if items and not before:
        _mark_read(site_id, email, team_id, channel, items[-1]["message_id"])
    return common.json_response(200, {"messages": [_view(site_id, i, email) for i in items], "more": more})


def _post(club, email, team_id, channel, body):
    site_id = club["site"]["site_id"]
    text, wanted = _message_text(body)
    subject = " ".join(str(body.get("subject") or "").split())[:common.MAX_SUBJECT]
    mail = str(body.get("thread") or "")  # the thread it answers
    me = club["members"].get(team_id, {}).get(email)
    channel, thread = _post_where(club, email, team_id, channel, body)
    answered = db.messages.get_item(Key={"site_id": site_id, "msg_key": f"h#{team_id}#{channel}#{mail}"},
                                       ConsistentRead=True).get("Item") if mail and not _alone(channel) else None
    if mail and not answered:
        raise common.NotFound("That message isn't there to answer.")
    attachments, rows = _post_attachments(site_id, email, me, team_id, channel, wanted)
    # Ids sort by time: a reply always comes after what it answers.
    now, message_id = _new_message_id(int(answered["at"]) + 1 if answered else 0)
    item = {"site_id": site_id, "msg_key": _prefix(team_id, channel) + message_id, "team_id": team_id, "channel": channel,
            "message_id": message_id, "at": now, "body": text, "author": email, "author_name": _name(me) if me else "",
            "author_role": _role_label(me["roles"]) if me else ""}
    if attachments:
        item["attachments"] = attachments
    if mail and mail != EARLIER:
        item["thread_id"] = mail
    elif subject and not mail:
        item["subject"] = subject
        if not _alone(channel):
            item["thread_id"] = message_id
    mail = _mail_of(channel, item)
    _mails(site_id, team_id, posting=True)  # made before this one, so it's counted once
    db.messages.put_item(Item=item)
    _add_to_mail(site_id, team_id, channel, mail, item)
    for row, _head in rows:
        row.update(status="attached", message_id=message_id)
        db.messages.put_item(Item=row)
    if thread:
        thread["last_at"] = now
        db.messages.put_item(Item=thread)
    _mark_read(site_id, email, team_id, channel, message_id, mail)
    if channel != "announcements":
        _notify_chat(club, email, team_id, channel, thread, mail, message_id, item["author_name"])
    result = {"channel": channel, "thread": mail, "message": _view(site_id, item, email)}
    if channel == "announcements":
        sent = _announce_too(club, email, me, team_id, body, subject, text, message_id)
        if sent is not None:
            result["outbox"] = sent
    return common.json_response(201, result)


def _message_text(body):
    """(text, attachment ids), or Bad."""
    text = str(body.get("body") or "").strip()
    wanted = body.get("attachments") or []
    if not isinstance(wanted, list) or len(wanted) > MAX_ATTACHMENTS or not all(isinstance(a, str) for a in wanted):
        raise common.Bad(f"Up to {MAX_ATTACHMENTS} files per message.")
    if not text and not wanted:
        raise common.Bad("Write a message first.")
    if len(text) > common.MAX_BODY:
        raise common.Bad(f"Messages can be up to {common.MAX_BODY} characters.")
    return text, wanted


ENDED = "This team's season has ended: its messages are read-only."


def _post_where(club, email, team_id, channel, body):
    """(channel, conversation row or None) the caller may post in, or
    Forbidden. "direct" starts or continues a conversation with the people
    in body["to"]."""
    site_id = club["site"]["site_id"]
    if channel != "direct":
        can_read, can_post, _roles = _access(club, email, team_id, channel)
        if not can_post:
            team = club["teams"].get(team_id)
            if team and can_read and _season_state(team, club["seasons"], club["today"], _keep_days(club["site"]))[0] == "closed":
                raise common.Forbidden(ENDED)
            raise common.Forbidden("You can't post here.")
        return channel, _thread(site_id, team_id, channel) if channel.startswith("dm-") else None
    # To one or more other adults on the team, who then share the thread.
    members = club["members"].get(team_id, {})
    me = members.get(email)
    wanted_ids = body.get("to") if isinstance(body.get("to"), list) else [body.get("to")]
    if len(wanted_ids) > MAX_RECIPIENTS:
        raise common.Bad(f"Up to {MAX_RECIPIENTS} people. Write to the group instead.")
    by_id = {common.person_id(site_id, e): e for e, m in members.items() if e != email and m["roles"] & ADULT_ROLES}
    to = {by_id.get(i) if isinstance(i, str) else None for i in wanted_ids}
    if not me or not me["roles"] & ADULT_ROLES or not to or None in to:
        raise common.Forbidden("You can message coaches and parents on your own teams.")
    channel = _direct_id(team_id, {email, *to})
    if _season_state(club["teams"][team_id], club["seasons"], club["today"], _keep_days(club["site"]))[0] != "open":
        raise common.Forbidden(ENDED)
    thread = _thread(site_id, team_id, channel) or {
        "site_id": site_id, "msg_key": f"t#{team_id}#{channel}", "team_id": team_id, "members": sorted({email, *to}),
    }
    thread["names"] = {e: _name(members[e]) for e in (email, *to)}
    return channel, thread


def _post_attachments(site_id, email, me, team_id, channel, wanted):
    """(attachments for the message, [(upload row, S3 head)]): a coach's own
    finished uploads for this channel."""
    attachments, rows = [], []
    if not wanted:
        return attachments, rows
    if channel not in ATTACH_CHANNELS or "coach" not in (me or {}).get("roles", set()):
        raise common.Forbidden("Only coaches attach files, in Players + Coaches.")
    for attachment_id in dict.fromkeys(wanted):
        row = _attachment_row(site_id, team_id, attachment_id)
        if not row or row.get("uploader") != email or row.get("status") != "uploading" or row.get("channel") != channel:
            raise common.Bad("A file isn't ready. Attach it again.")
        try:
            head = s3.head_object(Bucket=common.FILES_BUCKET, Key=row["s3_key"])
        except Exception:  # noqa: BLE001 - not uploaded (yet)
            raise common.Bad(f"{row.get('name') or 'A file'} didn't finish uploading. Attach it again.") from None
        rows.append((row, head))
        attachments.append({"id": attachment_id, "name": row.get("name") or "file", "content_type": row.get("content_type"),
                            "size": int(head.get("ContentLength") or 0), "version_id": head.get("VersionId", "")})
    return attachments, rows


def _announce_too(club, email, me, team_id, body, subject, text, message_id):
    """An Announcement also goes to the team's email or phones, the way each
    person chose (an editor from before that names the ways, and maybe a
    time): what the outbox did, or None when not asked."""
    also = body.get("also")
    also = also if isinstance(also, dict) and (also.get("email") or also.get("sms")) else None
    if not also and body.get("notify") is not True:
        return None
    team = club["teams"][team_id]
    also = also or {}
    status, sent = outbox.create(db.outbox, club, email, _name(me) if me else "", {
        "channels": [c for c in ("email", "sms") if also.get(c)] or None, "team_id": team_id,
        "groups": list(outbox.TEAM_GROUPS), "subject": subject or f"{team.get('name') or 'Team'}: announcement",
        "body": text, "text": also.get("text") or "", "send_at": also.get("send_at")},
        source="announcement", message_id=message_id, skip_check=True)
    return sent if status == 201 else {"error": sent["error"]}


def _remove(club, email, team_id, channel, message_id):
    site_id = club["site"]["site_id"]
    key = {"site_id": site_id, "msg_key": _prefix(team_id, channel) + str(message_id)}
    item = db.messages.get_item(Key=key).get("Item")
    can_read = _access(club, email, team_id, channel)[0]
    if not item or not can_read:
        return common.json_response(404, {"error": "not found"})
    admin = email in club["admins"]
    if item.get("author") != email and not admin:
        return common.json_response(403, {"error": "Only the writer or a Club Manager can remove a message."})
    if not item.get("removed_at"):
        item.pop("subject", None)
        item.update(body="", removed_at=common.now_ms(), removed_by="writer" if item.get("author") == email else "admin",
                    removed_by_email=email)
        # The files go with the text: every version, and their rows.
        for attachment in item.get("attachments") or []:
            _delete_versions(_attachment_key(site_id, team_id, attachment["id"]))
            db.messages.delete_item(Key={"site_id": site_id, "msg_key": f"a#{team_id}#{attachment['id']}"})
            db.file_log.put_item(Item={**common.activity(site_id, "team_id", team_id, email, "message_file_removed"),
                                     "attachment_id": attachment["id"], "name": attachment.get("name", "")})
        item["attachments"] = []
        db.messages.put_item(Item=item)
        mail = _mail_of(channel, item)
        items = _mail_items(site_id, team_id, channel, mail)
        if items:
            row = _summary(site_id, team_id, channel, mail, items)
            old = db.messages.get_item(Key={"site_id": site_id, "msg_key": row["msg_key"]}).get("Item") or {}
            # The thread keeps its subject while anything in it is left.
            row["subject"] = row["subject"] or ("" if all(i.get("removed_at") for i in items) else old.get("subject", ""))
            db.messages.put_item(Item=row)
    return common.json_response(200, {"message": _view(site_id, item, email)})


def _attachment_key(site_id, team_id, attachment_id):
    return f"files/{site_id}/teams/{team_id}/messages/{attachment_id}"


def _attachment_row(site_id, team_id, attachment_id):
    return db.messages.get_item(Key={"site_id": site_id, "msg_key": f"a#{team_id}#{attachment_id}"}).get("Item")


def _delete_versions(prefix):
    """Every version and delete marker under a key prefix (private bucket)."""
    for result in s3.get_paginator("list_object_versions").paginate(Bucket=common.FILES_BUCKET, Prefix=prefix):
        objects = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in result.get("Versions", []) + result.get("DeleteMarkers", [])]
        if objects:
            s3.delete_objects(Bucket=common.FILES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _start_upload(club, email, team_id, channel, body):
    """A coach's file for a Players + Coaches message: a presigned POST to
    the private bucket; the message that names it attaches it."""
    site_id = club["site"]["site_id"]
    _can_read, can_post, roles = _access(club, email, team_id, channel)
    if channel not in ATTACH_CHANNELS or not can_post or "coach" not in roles:
        return common.json_response(403, {"error": "Only coaches attach files, in Players + Coaches."})
    content_type = body.get("content_type")
    if content_type not in ATTACH_TYPES:
        return common.json_response(400, {"error": "Files can be PDF, JPEG, or PNG."})
    name = common.FILENAME_RE.sub("", str(body.get("filename") or "")).strip()[:100] or f"file.{ATTACH_TYPES[content_type].lower()}"
    attachment_id = uuid.uuid4().hex
    row = {"site_id": site_id, "msg_key": f"a#{team_id}#{attachment_id}", "team_id": team_id, "channel": channel,
           "attachment_id": attachment_id, "status": "uploading", "uploader": email, "name": name,
           "content_type": content_type, "created_at": common.now_ms(),
           "s3_key": _attachment_key(site_id, team_id, attachment_id)}
    db.messages.put_item(Item=row)
    upload = s3.generate_presigned_post(
        Bucket=common.FILES_BUCKET,
        Key=row["s3_key"],
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, ATTACH_MAX_BYTES]],
        ExpiresIn=common.UPLOAD_SECONDS,
    )
    return common.json_response(201, {"attachment_id": attachment_id, "upload": upload})


def _download(club, email, team_id, channel, message_id, attachment_id):
    """A 5-minute link to a message's file, for anyone who reads the channel
    (admins too); every download goes to FileLog."""
    site_id = club["site"]["site_id"]
    item = db.messages.get_item(Key={"site_id": site_id, "msg_key": _prefix(team_id, channel) + str(message_id)}).get("Item")
    attachment = next((a for a in (item or {}).get("attachments") or [] if a.get("id") == attachment_id), None)
    if not item or item.get("removed_at") or not attachment:
        return common.json_response(404, {"error": "not found"})
    name = attachment.get("name") or "file"
    params = {
        "Bucket": common.FILES_BUCKET,
        "Key": _attachment_key(site_id, team_id, attachment_id),
        "ResponseContentDisposition": f'attachment; filename="{name}"',
        "ResponseContentType": attachment.get("content_type") or "application/octet-stream",
    }
    if attachment.get("version_id"):
        params["VersionId"] = attachment["version_id"]
    url = s3.generate_presigned_url("get_object", Params=params, ExpiresIn=common.DOWNLOAD_SECONDS)
    db.file_log.put_item(Item={**common.activity(site_id, "team_id", team_id, email, "message_file_downloaded"),
                             "attachment_id": attachment_id, "name": name, "message_id": message_id})
    return common.json_response(200, {"url": url, "filename": name})


@api.job("cleanup")
def cleanup(event):
    """Daily: delete messages, conversations and read markers of teams whose
    season ended more than RETENTION_DAYS ago; everything of teams that no
    longer exist, their team albums (team_albums.py) included; and uploads
    never attached. A team's albums outlive its season: clubs delete them."""
    deleted = 0
    kwargs = {}
    while True:
        page = db.sites.scan(ProjectionExpression="site_id, info, #plan", ExpressionAttributeNames={"#plan": "plan"}, **kwargs)
        for site in page.get("Items", []):
            site_id = site["site_id"]
            rows = common.query_all(db.messages, site_id)
            if not rows:
                continue
            today = common.club_today(site)
            teams = {t["team_id"]: t for t in common.query_all(db.teams, site_id)}
            seasons = {s["season_id"]: s for s in common.query_all(db.seasons, site_id)}
            listed = {r.get("team_id") for r in rows} - {CLUB}
            gone = {tid for tid in listed if tid not in teams}
            expired = {tid for tid in listed - gone if _season_state(teams[tid], seasons, today, _keep_days(site))[0] == "expired"}
            stale_before = common.now_ms() - STALE_UPLOAD_MS
            old_before = common.now_ms() - _keep_days(site) * 24 * 3600 * 1000
            with db.messages.batch_writer() as batch:
                for row in rows:
                    stale = row["msg_key"].startswith("a#") and row.get("status") == "uploading" and row.get("created_at", 0) < stale_before
                    old = row.get("team_id") == CLUB and row.get("at", old_before) < old_before
                    album = row["msg_key"].startswith("g#") or bool(row.get("album_id"))
                    ended = row.get("team_id") in expired and not album
                    if row.get("team_id") in gone or ended or stale or old:
                        batch.delete_item(Key={"site_id": site_id, "msg_key": row["msg_key"]})
                        deleted += 1
                    if stale and row.get("team_id") not in gone:
                        _delete_versions(row["s3_key"])
            # Every version of every file: all of a gone team's, only the
            # message files of a team whose season ended.
            for team_id in gone:
                _delete_versions(f"files/{site_id}/teams/{team_id}/")
            for team_id in expired:
                _delete_versions(f"files/{site_id}/teams/{team_id}/messages/")
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    print(f"messages cleanup: {deleted} row(s) deleted")
    return {"deleted": deleted}


@api.job("send_due")
def send_due(event):
    return outbox.send_due(db.outbox, _club, Key)


@api.job("event_reminders")
def event_reminders(event):
    return reminders.run(db.sites, db.schedule, db.locations, db.messages, _club)


# --- who may call: each sets `req.club` (_club) ---


def _any(req):
    """`who`: anyone signed in; the route checks the team and channel."""
    req.club = _club(req.site_id)
    if not req.club:
        raise common.NotFound()
    return req.club["site"]


def _team_channel(req):
    """`who`: as _any, for a team's channel. A person's own Club messages
    (team CLUB) are read only, so they have no other routes."""
    site = _any(req)
    if req.params.get("team_id") == CLUB:
        raise common.NotFound()
    return site


def _reader(req):
    """`who`: someone who reads this team's channel."""
    site = _team_channel(req)
    if not _access(req.club, req.email, req.params["team_id"], req.params["channel"])[0]:
        raise common.NotFound()
    return site


def _sender(req):
    """`who`, for announcements: admins and Club Managers to anyone; a team's
    coaches and Team Parent to that team (outbox.py)."""
    site = _any(req)
    if req.email not in req.club["admins"] and not outbox.sendable_teams(req.club, req.email):
        raise common.NotFound()
    return site


def _album_team(req):
    """`who`, for team albums: the team's people and the club's admins."""
    site = _any(req)
    if not team_albums.may_see(req.club, req.email, req.params.get("team_id")):
        raise common.NotFound()
    return site


# --- messages ---


@api.route("GET /sites/{site_id}/messages", who=_any)
def overview(req):
    # Someone who isn't staff or in a family isn't in the club's messaging.
    if not _in_club(req.club, req.email):
        raise common.NotFound()
    return _overview(req.club, req.email, summary=req.query.get("summary") == "1")


@api.route("GET /sites/{site_id}/messages/{team_id}/{channel}", who=_any)
def read(req):
    club, team_id, channel = req.club, req.params["team_id"], req.params["channel"]
    if team_id == CLUB:  # their own Club messages
        if channel != INBOX or not _in_club(club, req.email):
            raise common.NotFound()
        channel = _inbox(req.site_id, req.email)
    elif not _access(club, req.email, team_id, channel)[0]:
        raise common.NotFound()
    if req.query.get("thread"):
        return _open_mail(club, req.email, team_id, channel, req.query["thread"])
    return _list(club, req.email, team_id, channel, req.query.get("before") or "")


@api.route("POST /sites/{site_id}/messages/{team_id}/{channel}", who=_team_channel)
def post(req):
    return _post(req.club, req.email, req.params["team_id"], req.params["channel"], req.body)


@api.route("DELETE /sites/{site_id}/messages/{team_id}/{channel}/{message_id}", who=_reader)
def remove(req):
    return _remove(req.club, req.email, req.params["team_id"], req.params["channel"], req.params["message_id"])


@api.route("POST /sites/{site_id}/messages/{team_id}/{channel}/attachments", who=_team_channel)
def start_upload(req):
    return _start_upload(req.club, req.email, req.params["team_id"], req.params["channel"], req.body)


@api.route("POST /sites/{site_id}/messages/{team_id}/{channel}/{message_id}/attachments/{attachment_id}", who=_reader)
def download(req):
    p = req.params
    return _download(req.club, req.email, p["team_id"], p["channel"], p["message_id"], p["attachment_id"])


# --- announcements (outbox.py) ---


@api.route("GET /sites/{site_id}/outbox", who=_sender)
def announcements(req):
    return 200, outbox.list_rows(db.outbox, req.club, req.email, common.query_all)


@api.route("POST /sites/{site_id}/outbox", who=_sender)
def announce(req):
    club, email = req.club, req.email
    member = club["staff"].get(email) or next((m for t in club["members"].values() for e, m in t.items() if e == email), {})
    return outbox.create(db.outbox, club, email, member.get("name") or "", req.body)


@api.route("PUT /sites/{site_id}/outbox-lists", who=_sender)
def save_lists(req):
    return outbox.save_lists(db.sites, req.club, req.email, req.body)


@api.route("PUT /sites/{site_id}/outbox/{outbox_id}", who=_sender)
def edit_announcement(req):
    return outbox.update(db.outbox, req.club, req.email, req.params["outbox_id"], req.body, cancel=False)


@api.route("DELETE /sites/{site_id}/outbox/{outbox_id}", who=_sender)
def cancel_announcement(req):
    return outbox.update(db.outbox, req.club, req.email, req.params["outbox_id"], {}, cancel=True)


# --- team albums (team_albums.py) ---


ALBUM_CTX = {"table": db.messages, "Key": Key, "s3": s3, "bucket": common.FILES_BUCKET, "delete_versions": _delete_versions}


def _album(req):
    return team_albums.managed_album(ALBUM_CTX, req.club, req.email, req.params["team_id"], req.params["album_id"])


@api.route("GET /sites/{site_id}/team-albums/{team_id}", who=_album_team)
def albums(req):
    return team_albums.list_albums(ALBUM_CTX, req.club, req.email, req.params["team_id"])


@api.route("POST /sites/{site_id}/team-albums/{team_id}", who=_album_team)
def create_album(req):
    common.plan_has(req.club["site"], "albums")
    return team_albums.create(ALBUM_CTX, req.club, req.email, req.params["team_id"], req.body)


@api.route("PUT /sites/{site_id}/team-albums/{team_id}/{album_id}", who=_album_team)
def update_album(req):
    return team_albums.update(ALBUM_CTX, req.club, req.email, _album(req), req.body)


@api.route("DELETE /sites/{site_id}/team-albums/{team_id}/{album_id}", who=_album_team)
def delete_album(req):
    _album(req)
    return team_albums.delete(ALBUM_CTX, req.club, req.params["team_id"], req.params["album_id"])


@api.route("POST /sites/{site_id}/team-albums/{team_id}/{album_id}/uploads", who=_album_team)
def upload_to_album(req):
    common.plan_has(req.club["site"], "albums")
    return team_albums.start_upload(ALBUM_CTX, req.club, req.email, _album(req), req.body)


@api.route("POST /sites/{site_id}/team-albums/{team_id}/{album_id}/items/{item_id}", who=_album_team)
def confirm_album_item(req):
    return team_albums.confirm(ALBUM_CTX, req.club, req.email, _album(req), req.params["item_id"], req.body)


handler = api
