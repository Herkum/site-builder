"""Helpers every Lambda shares. infra/lambda.tf packs this file into each
function's zip beside handler.py (the tests put backend/common on the path
the same way). Tables and clients are made on first use, since not every
function has every table."""

import base64
import functools
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

PACIFIC = "America/Los_Angeles"
# Club Info's sport (Sport in Club Info; labels in frontend/src/clubSports.js).
CLUB_SPORTS = ("", "baseball", "basketball", "bowling", "cheer", "cross_country", "dance", "field_hockey", "flag_football", "football", "golf", "gymnastics", "ice_hockey", "lacrosse", "rugby", "skiing", "soccer", "softball", "swimming", "tennis", "track", "volleyball", "beach_volleyball", "water_polo", "wrestling", "multi", "other")

CLUB_TIME_ZONES = (
    "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
    PACIFIC, "America/Anchorage", "America/Adak", "Pacific/Honolulu",
    "America/Puerto_Rico", "Pacific/Pago_Pago", "Pacific/Guam",
)


def club_timezone(site):
    zone = (site.get("info") or {}).get("timezone")
    return zone if zone in CLUB_TIME_ZONES else PACIFIC


# Staff roles (several per person):
# - admin: everything
# - site_builder: pages, design, publishing
# - content_editor: schedule, events, news for every team
# - coach: their own teams (coach_emails)
# - scorekeeper: games and scores for every team (no practices, events, news)
# - club_manager: runs the club like an admin (runs_club), except what
#   stays admin-only: deleting the club, the Admin and Accounting roles and
#   anyone holding them (PROTECTED_ROLES), Club Info's payment methods, and
#   money (Billing, fees)
# - accounting: Registration (programs, fees, seasons; not accepting, which
#   puts a child on a roster) and Billing
ROLES = ("admin", "club_manager", "site_builder", "content_editor", "coach", "scorekeeper", "accounting")
RUNS_CLUB = frozenset({"admin", "club_manager"})
# Only admins grant or remove these, or change anyone who holds them.
PROTECTED_ROLES = frozenset({"admin", "accounting"})


def runs_club(member):
    """Admin or Club Manager: everything but the admin-only parts."""
    return bool(staff_roles(member) & RUNS_CLUB)


@functools.cache
def _table(env_name):
    return boto3.resource("dynamodb").Table(os.environ[env_name])


@functools.cache
def _lambda_client():
    return boto3.client("lambda", region_name=os.environ["AWS_REGION"])


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def json_response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def json_body(event):
    # parse_float=Decimal: DynamoDB rejects Python floats.
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def caller_claims(event):
    """The signed-in person's sub, email and email_verified: from our own
    authorizer (functions/authorizer) or API Gateway's Cognito one (api.tf)."""
    authorizer = (event.get("requestContext") or {}).get("authorizer") or {}
    return (authorizer.get("jwt") or {}).get("claims") or authorizer.get("lambda") or {}


def caller_email(event):
    # Access is granted by email, so only a verified one counts (claims arrive
    # as strings).
    claims = caller_claims(event)
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email


def staff_roles(member):
    """A staff row's roles, as a set. Rows written before people could hold
    several roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)


def staff_member(site_id, email):
    """The caller's Staff row in the club, or None: not on the staff, or
    their access is disabled (Edit Access), which counts as not on it."""
    member = _table("STAFF_TABLE_NAME").get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        return None
    return member


def access_blocked(site_id, email):
    """Whether an admin disabled this email's access to the club (Edit
    Access). Checked before granting any family role."""
    return bool(_table("ACCESS_BLOCKS_TABLE_NAME").get_item(Key={"site_id": site_id, "email": email}).get("Item"))


# Families: the parent and `can_sign_in` contacts sign in as Parents of the
# children (`player_ids`, one row per team) while `sign_in` isn't "off" and
# `access_until` hasn't passed in the club's time zone. The Family index
# finds them by email; the Families row is always re-checked.
def _lower(value):
    return str(value or "").strip().lower()


def club_today(site):
    """Today's date (ISO) in the club's time zone."""
    return datetime.now(timezone.utc).astimezone(ZoneInfo(club_timezone(site))).date().isoformat()


def store_for_sale(site, today):
    """The store's items on sale: switched on, and between their start and
    end dates (both days included; either may be empty). Mirrors `_store` in
    renderer.py and `forSale` in home.js."""
    return [i for i in (site.get("info") or {}).get("store") or []
            if i.get("on") == "on" and (i.get("start_date") or "") <= today <= (i.get("end_date") or "9999")]


def family_sign_in_emails(family):
    emails = {_lower((family.get("parent") or {}).get("email"))}
    emails |= {_lower(c.get("email")) for c in family.get("contacts") or [] if c.get("can_sign_in") is True}
    return emails - {""}


def family_signs_in(family, today):
    """Sign-in on and not past its end date (ISO `today`), approved or not."""
    until = family.get("access_until") or ""
    return family.get("sign_in") != "off" and (not until or until >= today)


def family_pending(family):
    """A family that joined online and the club hasn't approved yet: it may
    only register (and pay for it), nothing else (no messages, sign-ups,
    schedules, files, My Family, Team Parent)."""
    return family.get("approval") == "pending"


def family_open(family, today):
    """Whether the family has its parent roles today: signing in and
    approved. Every family-role check goes through this (or
    caller_families), so a pending family is shut out everywhere but
    Registration."""
    return family_signs_in(family, today) and not family_pending(family)


def family_players(family):
    """The player rows a family's children are. Families saved before
    children became player links have `children` [{player_ids}] instead
    (the next save converts them)."""
    if "player_ids" in family:
        return list(family.get("player_ids") or [])
    return [pid for c in family.get("children") or [] for pid in c.get("player_ids") or []]


def family_player_ids(families):
    return {pid for f in families for pid in family_players(f)}


def caller_families(site, email, pending=False):
    """The club's families this email may sign in for right now; none if an
    admin disabled their access (Edit Access). `pending`: also families
    waiting for approval (Registration and its checkout only)."""
    site_id = site["site_id"]
    if access_blocked(site_id, email):
        return []
    today = club_today(site)
    found = []
    for link in _table("FAMILY_TABLE_NAME").query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") != site_id or link.get("kind") != "family":
            continue
        family = _table("FAMILIES_TABLE_NAME").get_item(Key={"site_id": site_id, "family_id": link.get("ref_id")}).get("Item")
        if family and email in family_sign_in_emails(family) and (
                family_open(family, today) or (pending and family_pending(family) and family_signs_in(family, today))):
            found.append(family)
    return found


SIGN_IN_AGE = 13  # younger players need a parent's approval (COPPA)


def _age(birth_date, today):
    try:
        born = datetime.strptime(str(birth_date), "%Y-%m-%d").date()
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def player_may_sign_in(player, today):
    """A player signs in with their own email at 13 or older, or younger once
    a parent approves (`sign_in_allowed`). No birth date counts as younger.
    `today` is a date."""
    age = _age(player.get("birth_date") or "", today)
    return (age is not None and age >= SIGN_IN_AGE) or player.get("sign_in_allowed") is True


# Sponsor level names every club starts with (no details).
DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"]


def sponsor_levels(site):
    """The club's levels with details, each with its `level_id` (levels
    saved before ids go by their name). Two may share a name: the same level
    for different dates."""
    levels = site.get("sponsor_levels")
    rows = [lv for lv in levels if isinstance(lv, dict) and lv.get("name")] if isinstance(levels, list) else []
    return [dict(lv, level_id=lv.get("level_id") or lv["name"]) for lv in rows]


def sponsor_level(levels, sponsor):
    """A sponsor's level among sponsor_levels(), or None: by its `level_id`,
    or by name for sponsors saved before ids."""
    wanted = sponsor.get("level_id")
    if wanted:
        return next((lv for lv in levels if lv["level_id"] == wanted), None)
    tier = sponsor.get("tier")
    return next((lv for lv in levels if lv["level_id"] == tier), None) or next((lv for lv in levels if lv["name"] == tier), None)


def with_level_dates(site, sponsors):
    """Sponsors with the dates they show on the website: their level's.
    Dates of a sponsor's own, from before levels had them all, can only
    shorten that (the later start, the earlier end), so one that had ended
    stays ended."""
    levels = sponsor_levels(site)
    rows = []
    for s in sponsors:
        level = sponsor_level(levels, s) or {}
        starts = [d for d in (level.get("start_date"), s.get("start_date")) if d]
        ends = [d for d in (level.get("end_date"), s.get("end_date")) if d]
        rows.append(dict(s, start_date=max(starts, default=""), end_date=min(ends, default="")))
    return rows


MAX_TEAM_PARENTS = 6

# No Players + Coaches group (messages Lambda) for teams of 13U and
# younger: a division naming such an age ("13U", "U12", "U-10",
# "Under 13", "12 & Under") never has one. Divisions without an age
# ("Varsity", "") may. Same patterns in frontend/src/teams.js.
PLAYERS_GROUP_MIN_AGE = 14
_DIVISION_AGE_RES = [re.compile(p, re.IGNORECASE | re.ASCII) for p in (
    r"\b(\d{1,2})[ -]?u\b",
    r"\bu[ -]?(\d{1,2})\b",
    r"\bunder[ -]?(\d{1,2})\b",
    r"\b(\d{1,2}) ?(?:&|and) ?under\b",
)]


def division_age(division):
    """The age a division names ("14U" -> 14), or None."""
    text = str(division or "")
    for pattern in _DIVISION_AGE_RES:
        match = pattern.search(text)
        if match:
            return int(match.group(1))
    return None


def players_group_allowed(team):
    """Whether a team may have the Players + Coaches group at all."""
    age = division_age((team or {}).get("division"))
    return age is None or age >= PLAYERS_GROUP_MIN_AGE


def team_parent_ids(site_id, email, player_ids):
    """Resolve the optional team flag only for an active parent's linked children."""
    if not player_ids:
        return set()
    assigned = {t["team_id"] for t in query_all(_table("TEAMS_TABLE_NAME"), site_id)
                if email in (t.get("team_parent_emails") or [])}
    if not assigned:
        return set()
    players = _table("PLAYERS_TABLE_NAME")
    return assigned & {
        (players.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item") or {}).get("team_id")
        for pid in player_ids
    }


# Guardian extras on a family's parent and contacts: how they'd like to be
# reached, and whether they're an emergency contact.
PREFERS = ("email", "call", "text")


def guardian_extras(value, existing=None):
    """{prefers, emergency} from a body (keys it leaves out keep `existing`)."""
    out = {k: (existing or {}).get(k) for k in ("prefers", "emergency") if k in (existing or {})}
    if "prefers" in value:
        out["prefers"] = value["prefers"] if value["prefers"] in PREFERS else ""
    if "emergency" in value:
        out["emergency"] = value["emergency"] is True
    return out


def family_guardians(families, player_id, notify_only=False, visible_only=False):
    """A player's parents and contacts from the families linking them, in
    the shape players' `guardians` had: {name, relationship, phone, email}.
    `notify_only` leaves out contacts not marked to be notified."""
    out = []
    for f in families:
        if player_id not in family_players(f):
            continue
        people = [f.get("parent") or {}] + [c for c in f.get("contacts") or [] if not notify_only or c.get("notify") is True]
        for person in people:
            if visible_only and person.get("hide_contact"):
                continue
            entry = {k: str(person.get(k) or "") for k in ("name", "relationship", "phone", "email")}
            entry["email"] = person.get("contact_email") or entry["email"]
            if person.get("prefers") in PREFERS:
                entry["prefers"] = person["prefers"]
            if person.get("emergency") is True:
                entry["emergency"] = True
            if any(entry.values()):
                out.append(entry)
    return out


def club_for_role(event, site_id, allowed=()):
    """(site, error_response): the club if the caller holds one of `allowed`
    (admins and Club Managers always do). Not on the staff = 404."""
    email = caller_email(event)
    if not email:
        return None, json_response(401, {"error": "unauthorized"})
    member = staff_member(site_id, email)
    site = _table("SITES_TABLE_NAME").get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, json_response(404, {"error": "not found"})
    if not staff_roles(member) & (RUNS_CLUB | set(allowed)):
        return None, json_response(403, {"error": "Your role in this club can't do that."})
    return site, None


# Club Info `file_retention_days`: how long deleted player and family files
# are kept before a daily run erases them for good ("" = keep forever).
FILE_RETENTION_DAYS = ("30", "90", "365", "1095", "2555")


def keep_preview(row, field):
    """`<field>_preview` (the editor's 800px JPEG of an uploaded photo,
    `<name>.preview.jpg` beside `<name>.<ext>`) stays only while it belongs
    to the current photo: a new photo without one clears it."""
    photo, preview = str(row.get(field) or ""), str(row.get(f"{field}_preview") or "")
    stem = photo.rsplit(".", 1)[0] if "." in photo.rsplit("/", 1)[-1] else ""
    row[f"{field}_preview"] = preview if stem and preview == f"{stem}.preview.jpg" else ""


MAX_TAGS, TAG_LIMIT = 6, 30


def clean_tags(value):
    """The labels on a game, event, story or album, each once whatever its
    case: (tags, error)."""
    if not isinstance(value or [], list):
        return None, "Invalid labels."
    cleaned = []
    for tag in value or []:
        tag = str(tag).strip()[:TAG_LIMIT]
        if tag and tag.lower() not in {t.lower() for t in cleaned}:
            cleaned.append(tag)
    if len(cleaned) > MAX_TAGS:
        return None, f"Up to {MAX_TAGS} labels."
    return cleaned, None


def query_all(table, site_id, **extra):
    """Every row of one club in a table, through every page of results."""
    return _query_pages(table, KeyConditionExpression=Key("site_id").eq(site_id), **extra)


def player_files(table, player_id):
    return owner_files(table, "player_id", player_id)


def owner_files(table, field, owner_id):
    """A player's or family's files (or log rows): field is player_id or
    family_id, each with its own index (by_player, by_family)."""
    index = {"player_id": "by_player", "family_id": "by_family"}[field]
    return _query_pages(table, IndexName=index, KeyConditionExpression=Key(field).eq(owner_id))


def _query_pages(table, **kwargs):
    items = []
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def refresh_site(site_id):
    """Async invoke of the publish Lambda, which republishes only if the
    site's content changed. A failure doesn't fail the save (the hourly
    check catches up)."""
    try:
        _lambda_client().invoke(
            FunctionName=os.environ["PUBLISH_FUNCTION_NAME"], InvocationType="Event", Payload=json.dumps({"site_id": site_id})
        )
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


class ClubBusy(Exception):
    pass


@contextmanager
def club_lock(table, site_id, field):
    """Lease exceeds the longest writer's 60s Lambda timeout. A killed
    invocation can't block future edits forever or release a later lease."""
    key = {"site_id": site_id}
    owner = uuid.uuid4().hex
    token = field + "_owner"
    now = int(time.time())
    try:
        table.update_item(
            Key=key, UpdateExpression=f"SET {field} = :expiry, {token} = :owner",
            ConditionExpression=f"attribute_exists(site_id) AND (attribute_not_exists({field}) OR {field} < :now)",
            ExpressionAttributeValues={":expiry": now + 90, ":now": now, ":owner": owner},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise ClubBusy from exc
        raise
    try:
        yield
    finally:
        try:
            table.update_item(Key=key, UpdateExpression=f"REMOVE {field}, {token}",
                              ConditionExpression=f"{token} = :owner", ExpressionAttributeValues={":owner": owner})
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


ROSTER_FIELDS = ("number", "position", "grade", "height", "weight")


def apply_roster(player, body):
    """Shared validation for admin and parent edits. Preserve jersey zeroes."""
    for field, size, message in (
        ("number", 3, "Jersey numbers are up to three digits."),
        ("grade", 2, "Grade is a number (e.g. 8)."),
        ("weight", 3, "Weight is a number of pounds (e.g. 150)."),
    ):
        if field in body:
            value = str(body[field] if body[field] is not None else "").strip()
            if value and not re.fullmatch(r"[0-9]{1,%d}" % size, value):
                return message
            player[field] = value
    for field, limit in (("position", 30), ("height", 12)):
        if field in body:
            player[field] = str(body.get(field) or "").strip()[:limit]
    return None


def activity(site_id, field, owner, actor, action):
    now = datetime.now(timezone.utc)
    return {"site_id": site_id, field: owner, "log_id": f"{now.isoformat(timespec='microseconds')}#{uuid.uuid4()}",
            "at": int(now.timestamp() * 1000), "email": actor, "action": action}


def save_player(dynamodb, player, before, after, *, actor, original=None, delete=False):
    """Commit the player and all changed Family links in one transaction.
    The resource client serializes native DynamoDB values, including maps."""
    actions = _linked_actions("PLAYERS_TABLE_NAME", "player_id", player, before, after, delete, actor, original)
    return _commit_links(dynamodb, actions, "Could not save the player. Reload and try again.")


# One person across teams and seasons (docs/architecture.md, People): each
# Players row (one per team) points to a person (`person_id`; a row without
# one is its own person, id = its player_id). The **People** row holds the
# person's shared profile; every write to a row copies these fields to the
# person's other rows (with their sign-in links) and to People, so rosters,
# renderers and family links keep reading rows. Number and position stay
# per team.
PERSON_FIELDS = ("first_name", "last_name", "birth_date", "birth_date_public", "email", "contact_email", "phone", "photo",
                 "photo_preview", "bio", "grade", "height", "weight", "sign_in_allowed", "hide_contact")


def person_of(player):
    return str(player.get("person_id") or player.get("player_id") or "")


def person_rows(players_table, site_id, person_id):
    """Every Players row of one person."""
    return [p for p in query_all(players_table, site_id) if person_of(p) == person_id]


def _row_links(player):
    own = str(player.get("email") or "").strip().lower()
    return {"player": {own} if own else set()}


def sync_person(dynamodb, player, actor):
    """After `player` was saved: its person's other rows take its shared
    fields, and the People row is rewritten. Returns the rows changed."""
    site_id = player["site_id"]
    players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
    person_id = person_of(player)
    rows = person_rows(players_table, site_id, person_id)
    changed = []
    for row in rows:
        if row["player_id"] == player["player_id"]:
            continue
        patch = {k: player[k] for k in PERSON_FIELDS if k in player and row.get(k) != player[k]}
        if not patch:
            continue
        updated = {**row, **patch}
        if save_player(dynamodb, updated, _row_links(row), _row_links(updated), actor=actor, original=row) is None:
            changed.append(updated)
    if os.environ.get("PEOPLE_TABLE_NAME"):
        ids = sorted({r["player_id"] for r in rows} | {player["player_id"]})
        dynamodb.Table(os.environ["PEOPLE_TABLE_NAME"]).put_item(Item={
            "site_id": site_id, "person_id": person_id, "player_ids": ids,
            **{k: player[k] for k in PERSON_FIELDS if k in player},
            "updated_at": int(time.time() * 1000), "updated_by": actor})
    return changed


def save_family(dynamodb, family, before, after, *, actor, original=None, delete=False, children=(), team_actions=()):
    """Save all edits from one family form, including links and activity, together."""
    actions = _linked_actions("FAMILIES_TABLE_NAME", "family_id", family, before, after, delete, actor, original)
    for player, old, new, prior in children:
        actions.extend(_linked_actions("PLAYERS_TABLE_NAME", "player_id", player, old, new, False, actor, prior))
    actions.extend(team_actions)
    return _commit_links(dynamodb, actions, "Family or team assignments changed. Reload and try again.")


def _linked_actions(table_env, id_field, row, before, after, delete, actor, original):
    """Writes `row` (conditional on the revision it was read at) with the
    Family index rows for {kind: emails}: removed emails deleted, current
    ones re-put (so a failed write repairs itself)."""
    site_id, ref_id = row["site_id"], row[id_field]
    key = {"site_id": site_id, id_field: ref_id}
    write = {"TableName": os.environ[table_env]}
    if "family_revision" in row:
        write.update(ConditionExpression="family_revision = :old", ExpressionAttributeValues={":old": row["family_revision"]})
    else:
        write["ConditionExpression"] = (f"attribute_exists({id_field}) AND attribute_not_exists(family_revision)"
                                        if before else f"attribute_not_exists({id_field})")
    if delete:
        write["Key"] = key
    else:
        write["Item"] = {**row, "family_revision": uuid.uuid4().hex}
    actions = [{"Delete" if delete else "Put": write}]
    # Store names of changed fields, never their private values. No data
    # change can commit without its audit entry.
    operation = "deleted" if delete else "updated" if before else "created"
    event = activity(site_id, id_field, ref_id, actor, id_field[:-3] + "_" + operation)
    ignored = {"family_revision", "site_id", id_field, "created_at", "created_by", "updated_at", "updated_by"}
    original = original or {}
    event["fields"] = sorted(k for k in (row.keys() | original.keys()) - ignored if row.get(k) != original.get(k)) if not delete else []
    actions.append({"Put": {"TableName": os.environ["FILE_LOG_TABLE_NAME"], "Item": event}})
    table = os.environ["FAMILY_TABLE_NAME"]
    for kind in before.keys() | after.keys():
        link = f"{site_id}#{kind}#{ref_id}"
        for email in before.get(kind, set()) - after.get(kind, set()):
            actions.append({"Delete": {"TableName": table, "Key": {"email": email, "link": link}}})
        for email in after.get(kind, set()):
            item = {"email": email, "link": link, "site_id": site_id, "kind": kind, "ref_id": ref_id}
            actions.append({"Put": {"TableName": table, "Item": item}})
    if not delete:
        row.update(write["Item"])
    return actions


def _commit_links(dynamodb, actions, conflict):
    if len(actions) > 100:
        return json_response(400, {"error": "Too many changes for one save. Save the family and team assignments separately."})
    try:
        dynamodb.meta.client.transact_write_items(TransactItems=actions)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            return json_response(409, {"error": conflict})
        raise


# Programs as the public site shows them (Registration blocks; the sites
# Lambda for the editor's preview, the publish Lambda for pages): open or
# closed (never draft), registration dates resolved from the season, fees
# per division, nothing private (capacity, waivers, questions, donations).
def public_programs(programs, seasons):
    seasons = {s.get("season_id"): s for s in seasons or []}
    out = []
    for p in programs or []:
        if p.get("status") not in ("open", "closed") or p.get("invite_only"):
            continue
        season = seasons.get(p.get("season_id")) or {}
        fees = {k: int(p.get(k) or 0) for k in ("fee_cents", "monthly_cents", "months")}
        out.append({
            "program_id": str(p.get("program_id") or ""),
            "name": str(p.get("name") or ""),
            "summary": str(p.get("summary") or ""),
            "location": str(p.get("location") or ""),
            "schedule": str(p.get("schedule") or ""),
            "season": str(season.get("name") or ""),
            "status": p["status"],
            "opens": str(p.get("registration_opens") or season.get("registration_opens") or ""),
            "closes": str(p.get("registration_closes") or season.get("registration_closes") or ""),
            **fees,
            "divisions": [{"name": str(d.get("name") or ""), "schedule": str(d.get("schedule") or ""),
                           "fee_cents": int(d["fee_cents"]) if "fee_cents" in d else fees["fee_cents"],
                           "monthly_cents": int(d["monthly_cents"]) if "monthly_cents" in d else fees["monthly_cents"]}
                          for d in p.get("divisions") or []],
        })
    return sorted(out, key=lambda p: (p["opens"], p["name"].lower(), p["program_id"]))


# Billing (billing and tasks Lambdas).
def payment_terms(site):
    """The club's payment terms (Billing; site.billing_settings): monthly
    fees are due on `due_day` and must be received by `received_day` (0 = no
    date set, so never overdue); a registration fee is due when the child is
    accepted and must be received within `fee_days` (0 = no date set)."""
    s = (site or {}).get("billing_settings") or {}
    return {"due_day": int(s.get("due_day") or 1), "received_day": int(s.get("received_day") or 0), "fee_days": int(s.get("fee_days") or 0)}


def statement(entries, today):
    """Per-family figures from its live entries: balance, overdue amount,
    and each charge's paid amount and status (paid, partial, due,
    overdue), paying oldest due date first."""
    live = [e for e in entries if not e.get("voided_at")]
    charges = sorted((e for e in live if e.get("kind") == "charge"),
                     key=lambda e: (e.get("due_date") or e.get("date") or "", e.get("created_at", 0)))
    # A refund gives money back: it undoes part of a payment or credit.
    paid_in = sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") in ("payment", "credit")) \
        - sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") == "refund")
    billed = sum(int(e.get("amount_cents", 0)) for e in charges)
    left, status, overdue = paid_in, {}, 0
    for charge in charges:
        amount = int(charge.get("amount_cents", 0))
        applied = min(amount, left)
        left -= applied
        late = bool(charge.get("due_date")) and charge["due_date"] < today
        state = "paid" if applied == amount else "overdue" if late else "partial" if applied else "due"
        if state == "overdue":
            overdue += amount - applied
        status[charge["entry_id"]] = {"paid_cents": applied, "status": state}
    return {"billed_cents": billed, "received_cents": paid_in, "balance_cents": billed - paid_in, "overdue_cents": overdue,
            "charges": status}


def billed_and_paid_into(entries, registration, today):
    """Whether an accepted registration's fee is on the family's statement
    and other payments have gone toward it (a check, say). The rest is paid
    from Billing: its whole fee again would be too much."""
    mine = [e for e in entries if e.get("family_id") == registration.get("family_id")]
    # Another registration paid ahead, not billed yet: that money is for it.
    billed = {e.get("registration_id") for e in mine if e.get("kind") == "charge" and not e.get("voided_at")}
    mine = [e for e in mine if e.get("kind") == "charge" or not e.get("registration_id") or e["registration_id"] in billed]
    charge = next((e for e in mine if e.get("kind") == "charge" and not e.get("voided_at")
                   and e.get("registration_id") == registration["registration_id"]), None)
    return bool(charge) and statement(mine, today)["charges"][charge["entry_id"]]["paid_cents"] > 0


# Email (test mode). No SES yet: every email goes to one SNS topic
# (EMAIL_TOPIC_ARN, Terraform `email_test_to`) whose only subscriber is the
# test inbox, whoever it was meant for; the body says who that was. Unset =
# logged only. Sending never fails the save that caused it. Moving to SES
# later changes only send_email.
def _sns_client():
    return boto3.client("sns", region_name=os.environ.get("AWS_REGION", "us-west-2"))


def app_link(hash_route=""):
    """A link into the editor, e.g. app_link(f"#/club/{site_id}")."""
    return os.environ.get("APP_ORIGIN", "").rstrip("/") + "/" + hash_route


# Email and text rules (docs/architecture.md, Email and texts):
# - ContactPrefs (`site_id` + address) holds each address's choices: email
#   `email_opt_out` (announcements and other optional emails: on unless
#   turned off) and `email_chat` (team conversations: off unless turned on);
#   text `sms_opt_in` with its `sms_consent` record, then `sms_updates`
#   (announcements: on once agreed, unless turned off) and `sms_chat`.
#   Reminders: `remind_game`, `remind_practice`, `remind_event` ("" off,
#   day, hours or both), sent by `email_remind` and/or `sms_remind`. Rows under site_id "*" are platform-wide: an
#   email address that bounced or complained (`email_suppressed`), a phone
#   that texted STOP (`sms_stopped`; one shared number, so every club).
# - Account emails (invites, registrations, receipts) always send, except
#   to suppressed addresses. Optional emails (`optional=True`) skip opted-out
#   addresses and carry an unsubscribe link that works without signing in.
# - Texts need recorded consent, never go to a STOP-ed phone, and always
#   name the club and say how to stop. Late or early (before 8am, from 9pm
#   club time) they still go, with a warning (sms_quiet_warning) for the
#   sender, who can schedule them instead.
PLATFORM = "*"
SMS_CONSENT_TEXT = ("I agree to receive text messages from {club} about my family's teams, schedules and registrations "
                    "through Site Builder. Message frequency varies. Message and data rates may apply. "
                    "Reply STOP to opt out, HELP for help.")
SMS_HOURS = (8, 21)  # outside 8:00-20:59 club time, senders get a warning


def normalize_phone(value):
    """A US phone in E.164 (+15551234567), else ""."""
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 10:
        digits = "1" + digits
    return "+" + digits if len(digits) == 11 and digits.startswith("1") else ""


def contact_pref(site_id, address):
    table = os.environ.get("CONTACT_PREFS_TABLE_NAME")
    if not table or not address:
        return {}
    return _table("CONTACT_PREFS_TABLE_NAME").get_item(Key={"site_id": site_id, "address": address}).get("Item") or {}


@functools.cache
def _token_secret():
    name = os.environ.get("EMAIL_TOKEN_SECRET_PARAM")
    if not name:
        return b""
    ssm = boto3.client("ssm", region_name=os.environ.get("AWS_REGION", "us-west-2"))
    return ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"].encode()


def email_token(site_id, email):
    """An unsubscribe token for one address at one club (no expiry: CAN-SPAM
    links must keep working)."""
    payload = f"{site_id}|{email.lower()}"
    sig = hmac.new(_token_secret(), payload.encode(), hashlib.sha256).hexdigest()[:32]
    return base64.urlsafe_b64encode(f"{payload}|{sig}".encode()).decode().rstrip("=")


def read_email_token(token):
    """(site_id, email) from a valid token, else None."""
    try:
        raw = base64.urlsafe_b64decode(str(token) + "=" * (-len(str(token)) % 4)).decode()
        site_id, email, sig = raw.rsplit("|", 2)
    except (ValueError, UnicodeDecodeError):
        return None
    good = hmac.new(_token_secret(), f"{site_id}|{email}".encode(), hashlib.sha256).hexdigest()[:32]
    return (site_id, email) if _token_secret() and hmac.compare_digest(sig, good) else None


def _footer(site):
    if not site:
        return ""
    info = site.get("info") or {}
    address = str(info.get("mailing_address") or info.get("street_address") or "").strip()
    lines = [f"Sent by {site.get('name') or 'your club'} through Site Builder."]
    if address:
        lines.append(" ".join(address.split()))
    return "\n\n--\n" + "\n".join(lines)


def _publish(subject, message):
    topic = os.environ.get("EMAIL_TOPIC_ARN", "")
    if not topic:
        print(json.dumps({"email": subject}))
        return False
    try:
        _sns_client().publish(TopicArn=topic, Subject=subject, Message=message)
        return True
    except Exception as e:  # noqa: BLE001 - an email never fails the save
        print(json.dumps({"email_failed": subject, "error": repr(e)}))
        return False


def send_email(to, subject, body, *, site=None, optional=False, kind="updates"):
    """Sends an email to the addresses in `to` (in test mode: the test
    inbox). `optional`: not about the person's own account, so opted-out
    addresses are skipped and each copy carries an unsubscribe link; `kind`
    "chat" (conversations) and "remind" (reminders) go only to
    addresses that asked for them.
    Returns how many addresses it went to."""
    recipients = sorted({str(e).strip().lower() for e in (to or []) if str(e or "").strip()})
    site_id = (site or {}).get("site_id")
    recipients = [r for r in recipients if not contact_pref(PLATFORM, r).get("email_suppressed")]
    if optional:
        wants = (lambda p: not p.get("email_opt_out")) if kind == "updates" else (lambda p: p.get(f"email_{kind}") is True)
        recipients = [r for r in recipients if site_id and wants(contact_pref(site_id, r))]
    if not recipients:
        return 0
    # SNS subjects: printable ASCII, no newlines, up to 100 characters.
    clean = re.sub(r"[^\x20-\x7e]", "", " ".join(str(subject).split()))[:100] or "Site Builder"
    text = body.strip() + _footer(site)
    if not optional:
        _publish(clean, f"[Test mode] Meant for: {', '.join(recipients)}\n\n{text}\n")
        return len(recipients)
    # Each recipient's copy carries their own unsubscribe link. Test mode
    # sends one email listing them all (a club-wide send stays one email).
    links = "\n".join(f"  {r}: {app_link(f'#/unsubscribe/{email_token(site_id, r)}')}" for r in recipients[:50])
    more = f"\n  …and {len(recipients) - 50} more" if len(recipients) > 50 else ""
    _publish(clean, f"[Test mode] Meant for {len(recipients)}: {', '.join(recipients[:50])}{more.strip() and ' …'}\n\n{text}\n\n"
                    f"Don't want these emails? Unsubscribe (each recipient's copy has their own link):\n{links}{more}\n")
    return len(recipients)


def sms_allowed(site, phone, now=None):
    """Why a text to `phone` can't go now, or "" if it can."""
    phone = normalize_phone(phone)
    if not phone:
        return "no valid US mobile number"
    if contact_pref(PLATFORM, phone).get("sms_stopped"):
        return "replied STOP"
    if not contact_pref(site["site_id"], phone).get("sms_opt_in"):
        return "hasn't agreed to texts"
    return ""


def sms_quiet_warning(site, when=None):
    """A warning if a text sent at `when` (default now) lands before 8am or
    from 9pm in the club's time zone, else "". Never blocks sending."""
    local = (when or datetime.now(timezone.utc)).astimezone(ZoneInfo(club_timezone(site)))
    if SMS_HOURS[0] <= local.hour < SMS_HOURS[1]:
        return ""
    return (f"It's {local.strftime('%-I:%M %p')} in the club's time zone. Texts now may wake people up; "
            "consider scheduling it for the morning.")


def sms_wanted(site, phone, kind):
    """Whether a phone that agreed to texts wants this kind of them."""
    pref = contact_pref(site["site_id"], normalize_phone(phone))
    return pref.get("sms_updates") is not False if kind == "updates" else pref.get(f"sms_{kind}") is True


def send_sms_bulk(site, phones, body, kind="updates"):
    """Texts every allowed phone that wants this `kind` (test mode: one
    email to the test inbox listing them). Returns (sent phones,
    {reason: count} skipped)."""
    sent, skipped = [], {}
    for phone in sorted({normalize_phone(p) or str(p) for p in phones if p}):
        why = sms_allowed(site, phone) or ("" if sms_wanted(site, phone, kind) else "chose not to get these by text")
        if why:
            skipped[why] = skipped.get(why, 0) + 1
        else:
            sent.append(phone)
    if sent:
        club = site.get("name") or "Your club"
        text = f"{club}: {' '.join(str(body).split())} Reply STOP to opt out, HELP for help."
        _publish(f"[SMS test] {len(sent)} phone(s)", f"[Test mode text] Meant for {len(sent)}: {', '.join(sent)}\n\n{text}\n")
    return sent, skipped


def send_sms(site, phone, body, now=None):
    """Sends a text if the rules allow (no provider yet: test mode sends it
    to the test email inbox). Returns "" if sent, else why not."""
    why = sms_allowed(site, phone, now)
    if why:
        print(json.dumps({"sms_skipped": why}))
        return why
    club = site.get("name") or "Your club"
    text = f"{club}: {' '.join(str(body).split())} Reply STOP to opt out, HELP for help."
    _publish(f"[SMS test] {normalize_phone(phone)}", f"[Test mode text] Meant for: {normalize_phone(phone)}\n\n{text}\n")
    return ""


def platform_admins():
    """Platform operators (Terraform `platform_admins`, env
    PLATFORM_ADMINS): approve new clubs and take sites down. None = new
    clubs need no approval."""
    return {e.strip().lower() for e in os.environ.get("PLATFORM_ADMINS", "").split(",") if e.strip()}


def publish_blocked(site):
    """Why a club can't publish now, or "": waiting for platform approval
    or taken down."""
    if site.get("takedown"):
        return "This site was taken down by Site Builder. Contact support."
    if site.get("approval") == "pending":
        return "Your club is waiting for approval. You can build it now and publish once it's approved."
    return ""


def club_staff_emails(site_id, roles):
    """Enabled staff of the club holding any of `roles`."""
    return [m["email"] for m in query_all(_table("STAFF_TABLE_NAME"), site_id)
            if not m.get("disabled") and staff_roles(m) & set(roles)]


# Audit log (docs/architecture.md, Audit log): every successful change
# through the API (POST/PUT/DELETE with a club in the path) gets a row: who,
# when, which Lambda and route, the ids in the path, and the names of the
# fields sent, never their values. One decorator on each handler, so a new
# route is covered without remembering to log it. Written after the change
# (best effort: a failed log write is printed, not raised).
#
# Something that didn't go through but matters (a declined card, a second try
# at paying the same thing) is logged when the handler's response has `audit`:
# {outcome, reason, ...}, kept on the row. It never reaches the caller.
AUDIT_METHODS = ("POST", "PUT", "DELETE")


def audited(handler):
    @functools.wraps(handler)
    def wrapper(event, context):
        response = handler(event, context)
        note = response.pop("audit", None) if isinstance(response, dict) else None
        try:
            _audit(event, response, handler.__module__, note)
        except Exception as e:  # noqa: BLE001 - logging never fails the request
            print(json.dumps({"audit_failed": repr(e)}))
        return response
    return wrapper


def _audit(event, response, module, note=None):
    http = ((event or {}).get("requestContext") or {}).get("http") or {}
    params = dict((event or {}).get("pathParameters") or {})
    site_id = params.pop("site_id", None)
    status = (response or {}).get("statusCode", 0)
    if http.get("method") not in AUDIT_METHODS or not site_id or not (note or 200 <= status < 300) or not os.environ.get("AUDIT_TABLE_NAME"):
        return
    if str(event.get("routeKey") or "").endswith("/family/billing/cart"):
        return  # saved with every change to it: only paying is worth a line
    if http.get("method") == "DELETE" and not params and (event.get("routeKey") == "DELETE /sites/{site_id}"
                                                          or module.startswith("sites")):
        return  # club deletion: its log was archived to S3 and deleted with it
    try:
        body = json.loads(event.get("body") or "{}")
    except (TypeError, ValueError):
        body = {}
    now = datetime.now(timezone.utc)
    _table("AUDIT_TABLE_NAME").put_item(Item={
        "site_id": site_id,
        "log_id": f"{now.isoformat(timespec='milliseconds')}#{uuid.uuid4().hex[:8]}",
        "at": int(now.timestamp() * 1000),
        "actor": caller_email(event) or "",
        # site-builder-<name> in Lambda; <name>_handler in the tests.
        "function": os.environ.get("AWS_LAMBDA_FUNCTION_NAME", "").rsplit("-", 1)[-1] or module.replace("_handler", ""),
        "route": str(event.get("routeKey") or f"{http.get('method')} {http.get('path', '')}"),
        "method": http.get("method"),
        "targets": {k: str(v) for k, v in params.items() if v},
        "fields": sorted(str(k) for k in body)[:50] if isinstance(body, dict) else [],
        "status": status,
        **(note or {}),
    })
