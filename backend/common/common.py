"""Helpers every Lambda shares. infra/lambda.tf packs this file into each
function's zip beside handler.py (the tests put backend/common on the path
the same way). Tables and clients are made on first use, since not every
function has every table."""

import functools
import json
import os
import time
import uuid
from contextlib import contextmanager
from datetime import datetime
from decimal import Decimal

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
    return _query_pages(table, IndexName="by_player", KeyConditionExpression=Key("player_id").eq(player_id))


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


def save_player(dynamodb, player, before, after, *, delete=False):
    """Commit the player and all changed Family links in one transaction.
    The resource client serializes native DynamoDB values, including maps."""
    site_id, player_id = player["site_id"], player["player_id"]
    key = {"site_id": site_id, "player_id": player_id}
    write = {"TableName": os.environ["PLAYERS_TABLE_NAME"]}
    if "family_revision" in player:
        write.update(ConditionExpression="family_revision = :old", ExpressionAttributeValues={":old": player["family_revision"]})
    else:
        write["ConditionExpression"] = ("attribute_exists(player_id) AND attribute_not_exists(family_revision)"
                                        if before else "attribute_not_exists(player_id)")
    if delete:
        write["Key"] = key
    else:
        write["Item"] = {**player, "family_revision": uuid.uuid4().hex}
    actions = [{"Delete" if delete else "Put": write}]
    table = os.environ["FAMILY_TABLE_NAME"]
    for kind in before.keys() | after.keys():
        link = f"{site_id}#{kind}#{player_id}"
        for email in before.get(kind, set()) - after.get(kind, set()):
            actions.append({"Delete": {"TableName": table, "Key": {"email": email, "link": link}}})
        for email in after.get(kind, set()):
            item = {"email": email, "link": link, "site_id": site_id, "kind": kind, "ref_id": player_id}
            actions.append({"Put": {"TableName": table, "Item": item}})
    try:
        dynamodb.meta.client.transact_write_items(TransactItems=actions)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            return json_response(409, {"error": "Could not save the player. Reload and try again."})
        raise
    if not delete:
        player.update(write["Item"])
