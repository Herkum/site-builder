# COPY of backend/functions/messages/outbox.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
"""Announcements to groups, now or at a set time (docs/architecture.md,
Announcements). Lives in the messages Lambda to share its club data
(`_club`: teams, members per team, staff, open families).

- Who sends: admins and Club Managers to the whole club or any team; a
  team's coaches and Team Parent to that team (the people who post its
  Announcements). Posting an Announcement can also send it this way.
- Who gets it is worked out **when it goes out**, so a family that joins
  or leaves in between is counted right: parents (each open family's
  parent and contacts who sign in or get club updates), coaches, players
  (signing in: 13+ or approved), and for the whole club, staff.
- The sender picks who and when; **each person picks how** (ContactPrefs):
  by email unless they turned announcements off, by text if they agreed to
  texts (never a STOP-ed phone). Emails have an unsubscribe link. Late or
  early texts go, with a warning for the sender. Rows scheduled before
  this carry `channels`, and stay limited to them.
- Everyone it's for who signs in also has it in Messages: to a whole team,
  in that team's Announcements; to anyone else, in their own Club messages
  (`club["in_app"]`, handler.py).
- Whole-club extras (admins and Club Managers): families who owe
  (`unpaid`), families with an overdue amount (`overdue`, from the ledger
  as it is when it goes out), and the club's saved **lists**
  (`list:<id>`: chosen families and staff; Sites `send_lists`).
- Scheduled rows carry `queue` = "due" (the sparse `due` index, sorted by
  `send_at`); a one-minute EventBridge sweep sends what's due. Claiming a
  row is conditional on its status, so two sweeps can't send it twice.
  Canceled and sent rows stay listed (who, when, how many).
"""
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import common

GROUPS = {"parents": "Parents", "coaches": "Coaches", "players": "Players", "staff": "All staff"}
BILLING_GROUPS = {"unpaid": "Families who owe", "overdue": "Families with an overdue amount"}
MAX_LISTS = 30
MAX_LIST_PEOPLE = 500
LIST_ID = re.compile(r"[a-f0-9]{12}")
TEAM_GROUPS = ("parents", "coaches", "players")  # a team's people; "staff" is club-wide only
MAX_TEXT = 480  # about three text segments
MAX_AHEAD_MS = 90 * 24 * 3600 * 1000
NOW_SLACK_MS = 60 * 1000  # a time within a minute counts as "now"
LIST_LIMIT = 100


def may_send(club, email, team_id):
    """Whether `email` may send to `team_id` ("" = the whole club)."""
    if email in club["admins"]:
        return True
    if not team_id:
        return False
    roles = club["members"].get(team_id, {}).get(email, {}).get("roles", set())
    return bool(roles & {"coach", "team_parent"})


def sendable_teams(club, email):
    if email in club["admins"]:
        return list(club["teams"])
    return [t for t in club["teams"] if may_send(club, email, t)]


def _lists(club):
    return {lst["list_id"]: lst for lst in club["site"].get("send_lists") or [] if isinstance(lst, dict) and lst.get("list_id")}


def group_label(club, group):
    if group.startswith("list:"):
        return (_lists(club).get(group[5:]) or {}).get("name") or "Deleted list"
    return GROUPS.get(group) or BILLING_GROUPS.get(group) or group


def _family_people(family):
    parent = family.get("parent") or {}
    people = [(parent, True)] + [(c, c.get("can_sign_in") is True) for c in family.get("contacts") or []
                                 if c.get("can_sign_in") is True or c.get("notify") is not False]
    return [(common.lower(p.get("contact_email") or p.get("email")), p.get("phone"), common.lower(p.get("email")) if signs_in else "")
            for p, signs_in in people]


def _staff_person(club, email):
    return email, (club["staff"].get(email) or {}).get("phone"), email


def contacts_of(club, wanted):
    """[(email, phone, sign-in email)] of the people signing in as `wanted`."""
    out = [p for f in club["families"] for p in _family_people(f)]
    out += [_staff_person(club, e) for e in club["staff"]]
    out += [(common.lower(p.get("contact_email") or p.get("email")), p.get("phone"), common.lower(p.get("email"))) for p in club["players"].values()]
    return [p for p in out if p[2] and p[2] in wanted]


def recipients(club, team_id, groups):
    """[(email, phone, sign-in email or "")] for an audience, from club data
    as it is now."""
    out = _family_audience(club, team_id, groups) + _list_audience(club, team_id, groups) + _team_audience(club, team_id, groups)
    unique, seen = [], set()
    for person in out:  # one copy each, however many groups name them
        if any(person) and person not in seen:
            seen.add(person)
            unique.append(person)
    return unique


def _family_audience(club, team_id, groups):
    """Parents (of the team), and families who owe or are overdue (whole club)."""
    out = []
    players = club["players"]
    if "parents" in groups:
        for family in club["families"]:
            kids = {players[p].get("team_id") for p in common.family_players(family) if p in players}
            if team_id and team_id not in kids:
                continue
            out += _family_people(family)
    if not team_id and {"unpaid", "overdue"} & set(groups):
        ledger = club["load_ledger"]()
        today = common.club_today(club["site"])
        for family in club["families"]:
            figures = common.statement([e for e in ledger if e.get("family_id") == family["family_id"]], today)
            if ("unpaid" in groups and figures["balance_cents"] > 0) or ("overdue" in groups and figures["overdue_cents"] > 0):
                out += _family_people(family)
    return out


def _list_audience(club, team_id, groups):
    """Saved lists (`list:<id>`, whole club only)."""
    out = []
    if team_id:
        return out
    lists = _lists(club)
    for group in groups:
        lst = lists.get(group[5:]) if group.startswith("list:") else None
        if not lst:
            continue
        wanted = set(lst.get("family_ids") or [])
        for family in club["families"]:
            if family["family_id"] in wanted:
                out += _family_people(family)
        out += [_staff_person(club, e) for e in lst.get("staff_emails") or [] if e in club["staff"]]
    return out


def _team_audience(club, team_id, groups):
    """Coaches, players who sign in, and all staff (whole club only)."""
    out = []
    members = club["members"]
    if "coaches" in groups:
        coaches = ({e for e, m in members.get(team_id, {}).items() if "coach" in m["roles"]} if team_id else
                   {e for e, m in club["staff"].items() if "coach" in common.staff_roles(m)})
        out += [_staff_person(club, e) for e in coaches]
    if "players" in groups:
        team_ids = [team_id] if team_id else list(members)
        signing_in = {e for t in team_ids for e, m in members.get(t, {}).items() if "player" in m["roles"]}
        for player in club["players"].values():
            if common.lower(player.get("email")) in signing_in and (not team_id or player.get("team_id") == team_id):
                out.append((common.lower(player.get("contact_email") or player.get("email")), player.get("phone"), common.lower(player.get("email"))))
    if "staff" in groups and not team_id:
        out += [_staff_person(club, e) for e in club["staff"]]
    return out


def _team_label(club, team_id):
    team = club["teams"].get(team_id) or {}
    name = team.get("name") or "Team"
    return f"{name} ({team['division']})" if team.get("division") else name


def short_text(body):
    """A message as a text: whole if it fits, else its start."""
    flat = " ".join(str(body).split())
    if len(flat) <= MAX_TEXT:
        return flat
    more = "... More in Messages."
    return flat[: MAX_TEXT - len(more)].rsplit(" ", 1)[0] + more


def deliver(club, row):
    """Sends a row now; returns its results."""
    site = club["site"]
    channels = row.get("channels") or ("email", "sms")
    people = recipients(club, row.get("team_id") or "", row.get("groups") or [])
    results = {"people": club["in_app"](row, sorted({p[2] for p in people if p[2]})), "emails": 0, "texts": 0, "skipped": {}}
    if "email" in channels:
        # Someone whose emails go to another address may have opted out by
        # the one they sign in with.
        off = {p[2] for p in people if p[2] and p[2] != p[0] and common.contact_pref(site["site_id"], p[2]).get("email_opt_out")}
        results["emails"] = common.send_email([e for e, _, me in people if e and me not in off], row["subject"], row["body"], site=site, optional=True)
    if "sms" in channels:
        sent, skipped = common.send_sms_bulk(site, [p for _, p, _ in people if common.normalize_phone(p)], row.get("text") or short_text(row["body"]))
        results["texts"], results["skipped"] = len(sent), skipped
    return results


def _clean(club, email, body, existing=None, checked=False):
    """A validated row from a POST or PUT body, or an error string."""
    get = lambda key, default=None: body.get(key, (existing or {}).get(key, default))  # noqa: E731
    # None: each person's own choice. An editor from before that still names them.
    channels = get("channels")
    if channels is not None:
        channels = [c for c in ("email", "sms") if c in channels]
        if not channels:
            return "Pick email, text, or both."
    team_id = str(get("team_id") or "")
    if team_id and team_id not in club["teams"]:
        return "That team doesn't exist."
    if not checked and not may_send(club, email, team_id):
        return "You can send to your own teams." if not team_id else "You can't send to this team."
    allowed = TEAM_GROUPS if team_id else (*GROUPS, *BILLING_GROUPS, *(f"list:{i}" for i in _lists(club)))
    groups = [g for g in allowed if g in (get("groups") or [])]
    if not groups:
        return "Pick who gets it."
    subject = " ".join(str(get("subject") or "").split())[:common.MAX_SUBJECT]
    text_body = str(get("body") or "").strip()
    sms_text = " ".join(str(get("text") or "").split())
    if not text_body:
        return "Write a message first."
    if len(text_body) > common.MAX_BODY:
        return f"Messages can be up to {common.MAX_BODY} characters."
    if (channels is None or "email" in channels) and not subject:
        return "Add a subject."
    if len(sms_text) > MAX_TEXT or (channels and "sms" in channels and not sms_text and len(" ".join(text_body.split())) > MAX_TEXT):
        return f"Texts can be up to {MAX_TEXT} characters: shorten the message or write a shorter text version."
    send_at = get("send_at")
    now = common.now_ms()
    if send_at in (None, "", 0):
        send_at = now
    if isinstance(send_at, Decimal):
        send_at = int(send_at)  # the row's own, as DynamoDB returns it
    if not isinstance(send_at, int) or isinstance(send_at, bool):
        return "Pick a valid send time."
    if send_at < now - NOW_SLACK_MS:
        return "That time has passed. Pick a later time, or send now."
    if send_at > now + MAX_AHEAD_MS:
        return "Messages can be scheduled up to 90 days ahead."
    return {"channels": channels, "team_id": team_id, "groups": groups, "subject": subject, "body": text_body,
            "text": sms_text, "send_at": max(send_at, now)}


def view(club, row):
    out = {k: row.get(k) for k in ("outbox_id", "status", "channels", "team_id", "groups", "subject", "body", "text", "send_at",
                                   "created_by_name", "created_at", "sent_at", "results", "source", "canceled_at")}
    out["by_preference"] = not out["channels"]
    out["channels"] = out["channels"] or ["email", "sms"]
    out["audience"] = (_team_label(club, row["team_id"]) if row.get("team_id") else "Whole club") + ": " + ", ".join(
        group_label(club, g) for g in row.get("groups") or [])
    out["warning"] = common.sms_quiet_warning(club["site"], datetime.fromtimestamp(int(row["send_at"]) / 1000, timezone.utc)) \
        if "sms" in out["channels"] and row.get("status") == "scheduled" else ""
    return out


def create(table, club, email, name, body, source="compose", message_id=None, skip_check=False):
    """(status, response) for a new send: now (sent in this request) or
    scheduled. skip_check: an Announcement's poster, already allowed."""
    row = _clean(club, email, body, checked=skip_check)
    if isinstance(row, str):
        return 400, {"error": row}
    now = common.now_ms()
    row.update(site_id=club["site"]["site_id"], outbox_id=f"{now:013d}-{uuid.uuid4().hex[:8]}", created_by=email,
               created_by_name=name, created_at=now, updated_at=now, source=source)
    if message_id:
        row["message_id"] = message_id
    if row["send_at"] <= now + NOW_SLACK_MS:
        row.update(status="sent", sent_at=now, results=deliver(club, row))
    else:
        row.update(status="scheduled", queue="due")
    table.put_item(Item=row)
    out = view(club, row)
    if row["status"] == "sent" and row["results"]["texts"]:
        out["warning"] = common.sms_quiet_warning(club["site"])
    return 201, out


def _mine(club, email, row):
    return row.get("created_by") == email or email in club["admins"]


def list_rows(table, club, email, query_all):
    rows = sorted(query_all(table, club["site"]["site_id"]), key=lambda r: r["outbox_id"], reverse=True)
    rows = [r for r in rows if _mine(club, email, r)][:LIST_LIMIT]
    teams = sendable_teams(club, email)
    admin = email in club["admins"]
    extra = {**BILLING_GROUPS, **{f"list:{i}": lst.get("name") or "List" for i, lst in _lists(club).items()}} if admin else {}
    out = {"rows": [view(club, r) for r in rows], "club": admin,
           "teams": [{"team_id": t, "name": _team_label(club, t)} for t in teams],
           "groups": {**GROUPS, **extra}, "team_groups": list(TEAM_GROUPS), "timezone": common.club_timezone(club["site"]),
           "max_text": MAX_TEXT, "by_preference": True}
    if admin:  # the list editor's choices
        out["lists"] = list(_lists(club).values())
        out["families"] = sorted(({"family_id": f["family_id"], "name": (f.get("parent") or {}).get("name") or
                                   (f.get("parent") or {}).get("email") or "Family"} for f in club["families"]),
                                 key=lambda f: f["name"].lower())
        out["staff"] = sorted(({"email": e, "name": m.get("name") or e} for e, m in club["staff"].items()),
                              key=lambda s: s["name"].lower())
    return out


def save_lists(sites_table, club, email, body):
    """Admins and Club Managers replace the club's saved lists."""
    if email not in club["admins"]:
        return 403, {"error": "Only Club Managers keep lists."}
    wanted = body.get("lists")
    if not isinstance(wanted, list) or len(wanted) > MAX_LISTS or not all(isinstance(x, dict) for x in wanted):
        return 400, {"error": f"Up to {MAX_LISTS} lists."}
    families = {f["family_id"] for f in club["families"]}
    lists = []
    for item in wanted:
        name = " ".join(str(item.get("name") or "").split())[:60]
        if not name:
            return 400, {"error": "Give each list a name."}
        family_ids = [str(i) for i in item.get("family_ids") or [] if str(i) in families]
        staff_emails = [common.lower(e) for e in item.get("staff_emails") or [] if common.lower(e) in club["staff"]]
        if not family_ids and not staff_emails:
            return 400, {"error": f"Add someone to {name}."}
        if len(family_ids) + len(staff_emails) > MAX_LIST_PEOPLE:
            return 400, {"error": f"{name}: up to {MAX_LIST_PEOPLE} families and staff."}
        list_id = str(item.get("list_id") or "")
        lists.append({"list_id": list_id if LIST_ID.fullmatch(list_id) else uuid.uuid4().hex[:12], "name": name,
                      "family_ids": family_ids, "staff_emails": staff_emails})
    sites_table.update_item(Key={"site_id": club["site"]["site_id"]}, UpdateExpression="SET send_lists = :l",
                            ExpressionAttributeValues={":l": lists})
    club["site"]["send_lists"] = lists
    return 200, {"lists": lists}


def _claim(table, row, now):
    """Moves a scheduled row to sending (conditional, so only one caller
    wins: this request or the sweep). Keeps `queue` and records `claimed_at`
    so the sweep can mark an interrupted send failed. False if lost."""
    claimed = dict(row, status="sending", claimed_at=now, updated_at=now)
    try:
        table.put_item(Item=claimed, ConditionExpression="#s = :s", ExpressionAttributeNames={"#s": "status"},
                       ExpressionAttributeValues={":s": "scheduled"})
    except Exception as error:  # noqa: BLE001
        if "ConditionalCheckFailed" not in str(error) and "ConditionalCheckFailed" not in type(error).__name__:
            raise
        return None
    return claimed


def _finish(table, club, row):
    """Sends a claimed row and records the result (or the failure)."""
    try:
        row.update(status="sent", sent_at=common.now_ms(), results=deliver(club, row))
    except Exception as error:  # noqa: BLE001 - recorded, not retried
        row.update(status="failed", error=str(error)[:200])
    row.pop("queue", None)
    row.pop("claimed_at", None)
    table.put_item(Item=row)
    return row


def update(table, club, email, outbox_id, body, cancel=False):
    row = table.get_item(Key={"site_id": club["site"]["site_id"], "outbox_id": outbox_id}, ConsistentRead=True).get("Item")
    if not row or not _mine(club, email, row):
        return 404, {"error": "not found"}
    if row.get("status") != "scheduled":
        return 409, {"error": "This message already went out or was canceled."}
    now = common.now_ms()
    if cancel:
        row.update(status="canceled", canceled_at=now, canceled_by=email, updated_at=now)
        row.pop("queue", None)
    else:
        clean = _clean(club, email, body, existing=row)
        if isinstance(clean, str):
            return 400, {"error": clean}
        row.update(clean, updated_at=now, updated_by=email)
        if row["send_at"] <= now + NOW_SLACK_MS:  # "send now" on a scheduled one: claim, then send
            claimed = _claim(table, row, now)
            if not claimed:
                return 409, {"error": "This message just went out."}
            return 200, view(club, _finish(table, club, claimed))
    try:
        table.put_item(Item=row, ConditionExpression="#s = :s", ExpressionAttributeNames={"#s": "status"},
                       ExpressionAttributeValues={":s": "scheduled"})
    except Exception as error:  # noqa: BLE001 - the sweep took it meanwhile
        if "ConditionalCheckFailed" not in str(error) and "ConditionalCheckFailed" not in type(error).__name__:
            raise
        return 409, {"error": "This message just went out."}
    return 200, view(club, row)


STUCK_MS = 15 * 60 * 1000  # longer than the Lambda can run


def send_due(table, load_club, key_cls):
    """The one-minute sweep: claim and send every scheduled row now due.
    The index can lag, so each row is re-read before it's claimed (the
    latest edit is what goes out). A row left `sending` by a crash is marked
    failed, never re-sent (some people may already have it)."""
    now = common.now_ms()
    rows = table.query(IndexName="due", KeyConditionExpression=key_cls("queue").eq("due")).get("Items", [])
    clubs, sent = {}, 0
    for listed in sorted(rows, key=lambda r: r.get("send_at", 0)):
        if listed.get("send_at", 0) > now:
            continue
        row = table.get_item(Key={"site_id": listed["site_id"], "outbox_id": listed["outbox_id"]}, ConsistentRead=True).get("Item")
        if not row or row.get("send_at", 0) > now:
            continue
        if row.get("status") == "sending":
            if now - int(row.get("claimed_at") or 0) > STUCK_MS:
                row.update(status="failed", error="Interrupted while sending: some people may have received it.", updated_at=now)
                row.pop("queue", None)
                table.put_item(Item=row)
            continue
        if row.get("status") != "scheduled":
            continue
        claimed = _claim(table, row, now)
        if not claimed:
            continue
        site_id = row["site_id"]
        if site_id not in clubs:
            clubs[site_id] = load_club(site_id)
        club = clubs[site_id]
        if club and common.club_stopped(club.get("site") or {}):
            claimed.update(status="failed", error="The club is stopped until its Club Manager renews it.")
            claimed.pop("queue", None)
            table.put_item(Item=claimed)
            continue
        if not club:
            claimed.update(status="failed", error="The club no longer exists.")
            claimed.pop("queue", None)
            table.put_item(Item=claimed)
            continue
        sent += _finish(table, club, claimed)["status"] == "sent"
    if sent:
        print(f"outbox: {sent} sent")
    return {"sent": sent}
