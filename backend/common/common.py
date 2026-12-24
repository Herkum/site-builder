"""Helpers every Lambda shares. infra/lambda.tf packs this file into each
function's zip beside handler.py (the tests put backend/common on the path
the same way). Tables and clients are made on first use, since not every
function has every table."""

import functools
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
ROLES = ("admin", "site_builder", "content_editor", "coach")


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


def caller_email(event):
    # Access is granted by email, so only a verified one counts (claims arrive
    # as strings).
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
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


def family_sign_in_emails(family):
    emails = {_lower((family.get("parent") or {}).get("email"))}
    emails |= {_lower(c.get("email")) for c in family.get("contacts") or [] if c.get("can_sign_in") is True}
    return emails - {""}


def family_open(family, today):
    """Whether the family may sign in today (ISO date)."""
    until = family.get("access_until") or ""
    return family.get("sign_in") != "off" and (not until or until >= today)


def family_players(family):
    """The player rows a family's children are. Families saved before
    children became player links have `children` [{player_ids}] instead
    (the next save converts them)."""
    if "player_ids" in family:
        return list(family.get("player_ids") or [])
    return [pid for c in family.get("children") or [] for pid in c.get("player_ids") or []]


def family_player_ids(families):
    return {pid for f in families for pid in family_players(f)}


def caller_families(site, email):
    """The club's families this email may sign in for right now; none if an
    admin disabled their access (Edit Access)."""
    site_id = site["site_id"]
    if access_blocked(site_id, email):
        return []
    today = club_today(site)
    found = []
    for link in _table("FAMILY_TABLE_NAME").query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") != site_id or link.get("kind") != "family":
            continue
        family = _table("FAMILIES_TABLE_NAME").get_item(Key={"site_id": site_id, "family_id": link.get("ref_id")}).get("Item")
        if family and email in family_sign_in_emails(family) and family_open(family, today):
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


MAX_TEAM_PARENTS = 6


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
            if any(entry.values()):
                out.append(entry)
    return out


def club_for_role(event, site_id, allowed=()):
    """(site, error_response): the club if the caller holds one of `allowed`
    (admins always do). Not on the staff = 404."""
    email = caller_email(event)
    if not email:
        return None, json_response(401, {"error": "unauthorized"})
    member = staff_member(site_id, email)
    site = _table("SITES_TABLE_NAME").get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, json_response(404, {"error": "not found"})
    if not staff_roles(member) & ({"admin"} | set(allowed)):
        return None, json_response(403, {"error": "Your role in this club can't do that."})
    return site, None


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
