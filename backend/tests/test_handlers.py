"""Handler tests against in-memory fakes of the DynamoDB/S3 calls (no AWS or
boto3). Run from the repo root: python3 -m unittest discover backend/tests"""

import copy
import gzip
from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo
import importlib.util
import json
import time
import os
import re
import sys
import types
import unittest
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FUNCTIONS = os.path.join(ROOT, "backend", "functions")
# Shared helpers, packed into every function's zip beside its handler.py
# (infra/lambda.tf).
COMMON = os.path.join(ROOT, "backend", "common")


# --- fakes --------------------------------------------------------------------


class ClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class Cond(tuple):
    """A key condition: unpacks to (name, value) for an equality, as the
    older tests expect; `&` joins conditions; test(item) checks one."""

    def __new__(cls, op, name, *values):
        self = super().__new__(cls, (name, values[0]) if op == "eq" else (op, name))
        self.op, self.attr, self.values = op, name, values
        return self

    def __and__(self, other):
        return Cond("and", None, self, other)

    def test(self, item):
        if self.op == "and":
            return all(c.test(item) for c in self.values)
        value = item.get(self.attr)
        if self.op == "eq":
            return value == self.values[0]
        if self.op == "begins_with":
            return isinstance(value, str) and value.startswith(self.values[0])
        if self.op == "between":
            return value is not None and self.values[0] <= value <= self.values[1]
        if self.op == "gte":
            return value is not None and value >= self.values[0]
        return self.attr in item


class Key:
    def __init__(self, name):
        self.name = name

    def eq(self, value):
        return Cond("eq", self.name, value)

    def begins_with(self, value):
        return Cond("begins_with", self.name, value)

    def between(self, low, high):
        return Cond("between", self.name, low, high)

    def gte(self, value):
        return Cond("gte", self.name, value)

    def exists(self):
        return ("exists", self.name)


def stored(value):
    """How DynamoDB keeps a value: it takes Decimals (kept as text here), but
    not dates or anything else."""
    if isinstance(value, Decimal):
        return str(value)
    raise TypeError(f"Unsupported type {type(value)} for value {value!r}")


# Some of DynamoDB's reserved words (the whole list is ~570): an
# UpdateExpression naming one bare fails in AWS, so the fake fails too.
RESERVED = {"OFFLINE", "STATUS", "NAME", "DATE", "TIME", "COUNT", "DATA", "VALUE", "VALUES", "KEY",
            "SIZE", "ORDER", "COMMENT", "SOURCE", "USER", "LEVEL", "LIMIT", "ROLE", "ROLES", "TTL",
            "ACTION", "TYPE", "YEAR", "MONTH", "DAY", "HOUR", "STATE", "TIMESTAMP", "URL", "OWNER",
            "GROUP", "BY", "AT", "TO", "FROM", "TOTAL", "PERCENT",
            "SECTION", "TEXT", "TITLE", "KIND", "REFERENCE", "METHOD", "PLAN", "LOCATION", "MODE"}


class FakeTable:
    def __init__(self, name, keys):
        self.name, self.keys, self.items = name, keys, {}

    def _key(self, item):
        return tuple(item[k] for k in self.keys)

    def get_item(self, Key, **kwargs):
        item = self.items.get(self._key(Key))
        return {"Item": json.loads(json.dumps(item))} if item else {}

    @staticmethod
    def _check(item, condition, names, values):
        """The condition forms the Lambdas use: AND/OR of attribute_exists(f),
        attribute_not_exists(f), f = :v (f may be #name, or a path #a.b). Raises as
        DynamoDB does."""
        if not condition:
            return
        item = item or {}
        values = json.loads(json.dumps(values or {}, default=stored))

        def holds(term):
            term = term.strip()
            if term.startswith("(") and term.endswith(")"):
                term = term[1:-1]
            if " OR " in term:
                return any(holds(t) for t in term.split(" OR "))
            if term.startswith(("attribute_exists(", "attribute_not_exists(")):
                here, found = item, True  # a path (addons.#k) too
                for part in term[term.index("(") + 1:-1].split("."):
                    part = (names or {}).get(part, part)
                    if not isinstance(here, dict) or part not in here:
                        found = False
                        break
                    here = here[part]
                return found == term.startswith("attribute_exists(")
            if " < " in term:
                field, placeholder = term.split(" < ")
                return field in item and item[field] < values[placeholder]
            field, placeholder = term.split(" = ")
            here = item  # a nested path (#plan.plan_id) reads into maps
            for part in field.split("."):
                part = (names or {}).get(part, part)
                if not isinstance(here, dict) or part not in here:
                    return False
                here = here[part]
            return here == values[placeholder]

        if not all(holds(t) for t in condition.split(" AND ")):
            raise ClientError("ConditionalCheckFailedException")

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeNames=None, ExpressionAttributeValues=None):
        self._check(self.items.get(self._key(Item)), ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues)
        self.items[self._key(Item)] = json.loads(json.dumps(Item, default=stored))

    def delete_item(self, Key, ConditionExpression=None, ExpressionAttributeValues=None):
        self._check(self.items.get(self._key(Key)), ConditionExpression, None, ExpressionAttributeValues)
        self.items.pop(self._key(Key), None)

    def update_item(self, Key, UpdateExpression, ExpressionAttributeValues=None, ExpressionAttributeNames=None,
                    ConditionExpression=None):
        # Handles "SET a = :x, b = :y" and "REMOVE a, b" (a may be a #name).
        bare = set(re.findall(r"(?<![#:\w])([A-Za-z_]\w*)", re.sub(r"\w+\(", "(", UpdateExpression)))
        if bad := {w for w in bare if w.upper() in RESERVED}:
            raise AssertionError(f"DynamoDB reserved word in UpdateExpression: {sorted(bad)}")
        self._check(self.items.get(self._key(Key)), ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues)
        item = self.items[self._key(Key)]
        names = ExpressionAttributeNames or {}
        values = json.loads(json.dumps(ExpressionAttributeValues or {}, default=stored))
        # Clauses in either order: "SET a = :x REMOVE b".
        for verb, body in re.findall(r"(SET|REMOVE) (.*?)(?= (?:SET|REMOVE) |$)", UpdateExpression):
            if verb == "SET":
                for assignment in re.split(r", (?![^(]*\))", body):  # not the commas in a function's arguments
                    field, placeholder = assignment.split(" = ")
                    *parents, leaf = [names.get(part, part) for part in field.split(".")]
                    target = item
                    for part in parents:  # a nested map path, which must exist
                        target = target[part]
                    append = re.fullmatch(r"list_append\(if_not_exists\((\w+), (:\w+)\), (:\w+)\)", placeholder)
                    missing = re.fullmatch(r"if_not_exists\((\w+), (:\w+)\)", placeholder)
                    if append:
                        target[leaf] = item.get(append[1], values[append[2]]) + values[append[3]]
                    elif missing:
                        target[leaf] = item.get(missing[1], values[missing[2]])
                    else:
                        target[leaf] = values[placeholder]
            else:
                for field in body.split(", "):
                    *parents, leaf = [names.get(part, part) for part in field.split(".")]
                    target = item
                    for part in parents:
                        target = target.get(part, {})
                    target.pop(leaf, None)

    def scan(self, **kwargs):
        # FilterExpression is ignored; callers re-check what they need.
        return {"Items": [json.loads(json.dumps(i)) for i in self.items.values()]}

    def query(self, KeyConditionExpression, IndexName=None, ScanIndexForward=True, Limit=None, Select=None,
              ExclusiveStartKey=None, **kwargs):
        # Index queries filter on the index's key attribute, same as a
        # table query in this fake. Range-key conditions, Limit and reverse
        # order sort by the range key (plain queries keep insertion order,
        # which older tests read).
        cond = KeyConditionExpression
        items = [i for i in self.items.values() if cond.test(i)]
        if len(self.keys) > 1 and (cond.op != "eq" or not ScanIndexForward or Limit is not None):
            items.sort(key=lambda i: str(i.get(self.keys[1], "")), reverse=not ScanIndexForward)
        if ExclusiveStartKey:
            at = next(n for n, i in enumerate(items) if self._key(i) == self._key(ExclusiveStartKey))
            items = items[at + 1:]
        result = {}
        if Limit is not None and len(items) > Limit:
            items = items[:Limit]
            result["LastEvaluatedKey"] = {k: items[-1][k] for k in self.keys}
        if Select == "COUNT":
            return dict(result, Count=len(items))
        return dict(result, Items=[json.loads(json.dumps(i)) for i in items])

    def batch_writer(self):
        table = self

        class Writer:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def delete_item(self, Key):
                table.delete_item(Key)

            def put_item(self, Item):
                table.put_item(Item)

        return Writer()


class FakePaginator:
    def __init__(self, s3, name):
        self.s3, self.name = s3, name

    def paginate(self, Bucket, Prefix):
        if self.name == "list_object_versions":
            versions = [(k, v) for k, vs in sorted(self.s3.versions.items()) if k.startswith(Prefix) for v in vs]
            yield {"Versions": [{"Key": k, "VersionId": v["VersionId"]} for k, v in versions if not v.get("marker")],
                   "DeleteMarkers": [{"Key": k, "VersionId": v["VersionId"]} for k, v in versions if v.get("marker")]}
            return
        if Bucket == "files-bucket":  # the versioned bucket: current versions only, as S3 lists them
            current = {k: vs[-1] for k, vs in sorted(self.s3.versions.items()) if k.startswith(Prefix) and vs and not vs[-1].get("marker")}
            yield {"Contents": [{"Key": k, "Size": v.get("ContentLength", 0)} for k, v in current.items()]}
            return
        sizes = getattr(self.s3, "sizes", {})
        yield {"Contents": [{"Key": k, "LastModified": getattr(self.s3, "modified", {}).get(k, 0), "Size": sizes.get(k, 0)}
                            for k in sorted(self.s3.objects) if k.startswith(Prefix)]}


class FakeLambda:
    def __init__(self):
        self.invocations = []

    def invoke(self, FunctionName, InvocationType, Payload):
        self.invocations.append((FunctionName, InvocationType, json.loads(Payload)))


class FakeSSM:
    def __init__(self):
        self.reads = 0

    def get_parameter(self, Name, WithDecryption):
        self.reads += 1
        return {"Parameter": {"Name": Name, "Value": "s3cret-value"}}


class FakeMediaConvert:
    def __init__(self):
        self.jobs = []
        self.fail = False

    def create_job(self, Role, Settings, UserMetadata):
        if self.fail:
            raise RuntimeError("AccessDenied")
        self.jobs.append({"Role": Role, "Settings": Settings, "UserMetadata": UserMetadata})
        return {"Job": {"Id": f"job-{len(self.jobs)}"}}


class FakeS3:
    """The sites bucket (objects) and the versioned player-files bucket
    (versions: key -> [{VersionId, ContentLength, ContentType} or a delete
    marker])."""

    def __init__(self):
        self.objects = {}
        self.versions = {}

    def put_object(self, Bucket, Key, Body, **kwargs):
        self.objects[Key] = Body

    def get_object(self, Bucket, Key, **kwargs):
        return {"Body": types.SimpleNamespace(read=lambda: self.objects[Key])}

    def upload_version(self, Key, size=100, content_type="application/pdf"):
        """What a browser's presigned POST to the files bucket does."""
        versions = self.versions.setdefault(Key, [])
        versions.append({"VersionId": f"v{len(versions) + 1}", "ContentLength": size, "ContentType": content_type})

    def head_object(self, Bucket, Key):
        latest = (self.versions.get(Key) or [None])[-1]
        if latest is None or latest.get("marker"):
            raise ClientError("404")
        return dict(latest)

    def delete_object(self, Bucket, Key):
        if Bucket == "files-bucket":
            versions = self.versions.setdefault(Key, [])
            versions.append({"VersionId": f"v{len(versions) + 1}", "marker": True})
        else:
            self.objects.pop(Key, None)

    def delete_objects(self, Bucket, Delete):
        for o in Delete["Objects"]:
            if "VersionId" in o:
                remaining = [v for v in self.versions.get(o["Key"], []) if v["VersionId"] != o["VersionId"]]
                self.versions[o["Key"]] = remaining
                if not remaining:
                    self.versions.pop(o["Key"])
            else:
                self.objects.pop(o["Key"], None)

    def list_object_versions(self, Bucket, Prefix, **kwargs):
        found = {"Versions": [], "DeleteMarkers": [], "IsTruncated": False}
        for key, versions in self.versions.items():
            if key.startswith(Prefix):
                for v in versions:
                    found["DeleteMarkers" if v.get("marker") else "Versions"].append({"Key": key, "VersionId": v["VersionId"]})
        return found

    def generate_presigned_url(self, method, Params, ExpiresIn):
        self.signed = dict(Params, ExpiresIn=ExpiresIn)
        return f"https://signed.example/{Params['Key']}?version={Params.get('VersionId', '')}"

    def get_paginator(self, name):
        return FakePaginator(self, name)

    def generate_presigned_post(self, Bucket, Key, Fields, Conditions, ExpiresIn):
        self.presigned = getattr(self, "presigned", {})
        self.presigned[Key] = Conditions
        return {"url": f"https://{Bucket}.s3.amazonaws.com/", "fields": dict(Fields, key=Key)}


TABLE_KEYS = {
    "Sites": ("site_id",),
    "Pages": ("site_id", "page_id"),
    "Slugs": ("slug",),
    "Staff": ("site_id", "email"),
    "Seasons": ("site_id", "season_id"),
    "Teams": ("site_id", "team_id"),
    "News": ("site_id", "post_id"),
    "Schedule": ("site_id", "game_id"),
    "PublishedPages": ("site_id", "page_id"),
    "Players": ("site_id", "player_id"),
    "Families": ("site_id", "family_id"),
    "Locations": ("site_id", "location_id"),
    "Albums": ("site_id", "album_id"),
    "Sponsors": ("site_id", "sponsor_id"),
    "Family": ("email", "link"),
    "PlayerFiles": ("site_id", "file_id"),
    "FileLog": ("site_id", "log_id"),
    "AccessBlocks": ("site_id", "email"),
    "Programs": ("site_id", "program_id"),
    "Registrations": ("site_id", "registration_id"),
    "Messages": ("site_id", "msg_key"),
    "Outbox": ("site_id", "outbox_id"),
    "People": ("site_id", "person_id"),
    "BillSchedules": ("site_id", "schedule_id"),
    "Carts": ("site_id", "email"),
    "ClubPurchases": ("email", "purchase_id"),
    "ClubPlans": ("plan_id",),
    "ClubAddons": ("addon_id",),
    "SiteVisits": ("site_id", "day"),
    "ClubCodes": ("code",),
    "ClubEntities": ("entity_id",),
    "Signups": ("site_id", "sheet_id"),
    "Ledger": ("site_id", "entry_id"),
    "Payments": ("site_id", "payment_id"),
    "Discounts": ("site_id", "code"),
    "AuditLog": ("site_id", "log_id"),
    "ContactPrefs": ("site_id", "address"),
    "Uploads": ("site_id", "upload_key"),
}


class FakeSNS:
    """Emails (common.send_email publishes to the test topic)."""

    def __init__(self):
        self.sent = []

    def publish(self, TopicArn, Subject, Message):
        self.sent.append({"subject": Subject, "message": Message})


SNS = FakeSNS()


def install_fakes():
    SNS.sent.clear()
    tables = {name: FakeTable(name, keys) for name, keys in TABLE_KEYS.items()}
    s3 = FakeS3()
    lambda_client = FakeLambda()
    mediaconvert = FakeMediaConvert()
    ssm = FakeSSM()

    boto3 = types.ModuleType("boto3")
    def transact_write_items(TransactItems):
        saved = {name: copy.deepcopy(table.items) for name, table in tables.items()}
        try:
            for action in TransactItems:
                kind, params = next(iter(action.items()))
                table = tables[params["TableName"]]
                op = {"Put": table.put_item, "Delete": table.delete_item, "Update": table.update_item}[kind]
                op(**{k: v for k, v in params.items() if k != "TableName"})
        except ClientError:
            for name, items in saved.items():
                tables[name].items = items
            raise ClientError("TransactionCanceledException") from None

    client = types.SimpleNamespace(transact_write_items=transact_write_items)
    boto3.resource = lambda service: types.SimpleNamespace(Table=lambda name: tables[name], meta=types.SimpleNamespace(client=client))
    boto3.client = lambda service, **kwargs: {"lambda": lambda_client, "mediaconvert": mediaconvert, "ssm": ssm, "sns": SNS}.get(service, s3)
    conditions = types.ModuleType("boto3.dynamodb.conditions")
    conditions.Key = Key
    conditions.Attr = Key
    botocore_exceptions = types.ModuleType("botocore.exceptions")
    botocore_exceptions.ClientError = ClientError
    botocore_client = types.ModuleType("botocore.client")
    botocore_client.Config = lambda **kwargs: None

    sys.modules.update(
        {
            "boto3": boto3,
            "boto3.dynamodb": types.ModuleType("boto3.dynamodb"),
            "boto3.dynamodb.conditions": conditions,
            "botocore": types.ModuleType("botocore"),
            "botocore.exceptions": botocore_exceptions,
            "botocore.client": botocore_client,
        }
    )
    os.environ.update(
        {
            "AWS_REGION": "us-west-2",
            "SITES_TABLE_NAME": "Sites",
            "PAGES_TABLE_NAME": "Pages",
            "SLUGS_TABLE_NAME": "Slugs",
            "STAFF_TABLE_NAME": "Staff",
            "SEASONS_TABLE_NAME": "Seasons",
            "TEAMS_TABLE_NAME": "Teams",
            "NEWS_TABLE_NAME": "News",
            "SCHEDULE_TABLE_NAME": "Schedule",
            "PUBLISHED_PAGES_TABLE_NAME": "PublishedPages",
            "PLAYERS_TABLE_NAME": "Players",
            "FAMILIES_TABLE_NAME": "Families",
            "LOCATIONS_TABLE_NAME": "Locations",
            "ALBUMS_TABLE_NAME": "Albums",
            "SPONSORS_TABLE_NAME": "Sponsors",
            "FAMILY_TABLE_NAME": "Family",
            "PLAYER_FILES_TABLE_NAME": "PlayerFiles",
            "FILE_LOG_TABLE_NAME": "FileLog",
            "ACCESS_BLOCKS_TABLE_NAME": "AccessBlocks",
            "PROGRAMS_TABLE_NAME": "Programs",
            "REGISTRATIONS_TABLE_NAME": "Registrations",
            "MESSAGES_TABLE_NAME": "Messages",
            "OUTBOX_TABLE_NAME": "Outbox",
            "PEOPLE_TABLE_NAME": "People",
            "BILL_SCHEDULES_TABLE_NAME": "BillSchedules",
            "CARTS_TABLE_NAME": "Carts",
            "CLUB_PURCHASES_TABLE_NAME": "ClubPurchases",
            "CLUB_PLANS_TABLE_NAME": "ClubPlans",
            "CLUB_ADDONS_TABLE_NAME": "ClubAddons",
            "SITE_VISITS_TABLE_NAME": "SiteVisits",
            "CLUB_CODES_TABLE_NAME": "ClubCodes",
            "CLUB_ENTITIES_TABLE_NAME": "ClubEntities",
            "SIGNUPS_TABLE_NAME": "Signups",
            "LEDGER_TABLE_NAME": "Ledger",
            "PAYMENTS_TABLE_NAME": "Payments",
            "DISCOUNTS_TABLE_NAME": "Discounts",
            "AUDIT_TABLE_NAME": "AuditLog",
            "CONTACT_PREFS_TABLE_NAME": "ContactPrefs",
            "UPLOADS_TABLE_NAME": "Uploads",
            "EMAIL_TOKEN_SECRET_PARAM": "/site-builder/email-token-secret",
            "PAYMENT_PROVIDER": "mock",
            "FILES_BUCKET": "files-bucket",
            "IMPERSONATION_SECRET_PARAM": "/site-builder/impersonation-secret",
            "MEDIACONVERT_ROLE_ARN": "arn:aws:iam::1:role/mediaconvert",
            "PUBLISH_FUNCTION_NAME": "publish-fn",
            "SITES_BUCKET": "bucket",
            "SITES_ORIGIN": "https://sites.example",
            "APP_ORIGIN": "https://app.example",
            "EMAIL_TOPIC_ARN": "arn:aws:sns:us-west-2:1:emails",
        }
    )
    return tables, s3, lambda_client, mediaconvert


# Lambdas packed from the refactor's component folders (infra/lambda.tf
# `function_sources`): their own folder, then the shared ones beside it.
COMPONENTS = {
    "platform": (os.path.join(ROOT, "platform-admin", "backend"), [os.path.join(ROOT, "common", "backend")]),
    "club_manager": (os.path.join(ROOT, "club-manager", "backend"), [os.path.join(ROOT, "common", "backend")]),
}
# Team Manager: each Lambda of a part team-manager/copies.json marks
# "switched", whole from its sub-part's folder (team-manager/architecture.md).
with open(os.path.join(ROOT, "team-manager", "copies.json")) as _f:
    for _part, _spec in json.load(_f)["parts"].items():
        for _name in _spec["backend"] if _spec["switched"] else ():
            COMPONENTS[_name] = (os.path.join(ROOT, "team-manager", _part, "backend", _name), [])


def load_handler(name, folder=None, shared=(), reuse=None):
    """A Lambda's handler, from backend/functions/<name> (or its component
    folder, COMPONENTS), or from `folder` with the `shared` folders beside
    it, as its zip would hold them. `reuse` ({name: module}): modules it
    shares with another handler instead of fresh ones (a component's copy
    with the handler it stands in for: the same `common`, so the same errors
    and patches)."""
    if folder is None and name in COMPONENTS:
        folder, shared = COMPONENTS[name]
    folder = folder or os.path.join(FUNCTIONS, name)
    paths = [folder, *shared, COMMON]
    sys.path[:0] = paths
    # A fresh `common` for each handler, made against this test's fakes (it
    # keeps its tables once made), as each Lambda has its own.
    sys.modules.pop("common", None)
    sys.modules.pop("constants", None)
    sys.modules.update(reuse or {})
    for where in (folder, *shared):  # its other modules too (they import common)
        for extra in os.listdir(where):
            if extra.endswith(".py") and extra != "handler.py":
                sys.modules.pop(extra[:-3], None)
    try:
        spec = importlib.util.spec_from_file_location(f"{name}_handler", os.path.join(folder, "handler.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        del sys.path[:len(paths)]


ALICE, BOB, CAROL = "alice@example.com", "bob@example.com", "carol@example.com"
# Family: DAN and FRAN are guardians, ERIN a team parent, KID a player.
DAN, ERIN, FRAN, KID = "dan@example.com", "erin@example.com", "fran@example.com", "kid@example.com"


def sell_clubs(test, price_cents=50000, plan_id="standard0001", **limits):
    """Puts a plan on sale (Platform › Plans), so clubs are bought."""
    from constants import PLAN_LIMITS
    plan = {"plan_id": plan_id, "name": "Standard", "price_cents": price_cents, "active": True, "order": 0, "approval": False,
            "limits": {**PLAN_LIMITS, **limits}}
    test.tables["ClubPlans"].put_item(Item=plan)
    return plan


def event(method, user=ALICE, body=None, verified="true", **path):
    claims = {"sub": f"sub-{user}", "email": user, "email_verified": verified} if user else {}
    return {
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "pathParameters": path or None,
        "body": json.dumps(body) if body is not None else None,
    }


def with_route(handler, e):
    """A handler with routes (common.Api) is called as API Gateway does,
    with the routeKey: the route of this method whose path ids are the ones
    given. Several fit: the handler's own (`/sites` for sites, not
    `/purchases`), the shortest. None: left out, so the call fails."""
    routes = getattr(getattr(handler, "api", None), "routes", None)
    if routes and "routeKey" not in e:
        method, given = e["requestContext"]["http"]["method"], {k for k, v in (e["pathParameters"] or {}).items() if v}
        fits = [key for key in routes if key.split(" ")[0] == method and set(re.findall(r"{(\w+)}", key)) == given]
        own = "/" + handler.__name__.removesuffix("_handler")
        if fits:
            e["routeKey"] = min(fits, key=lambda key: (own not in key, len(key)))
    return e


def call(handler, *args, **kwargs):
    result = handler.handler(with_route(handler, event(*args, **kwargs)), None)
    return result["statusCode"], json.loads(result["body"])


# --- tests --------------------------------------------------------------------


class HandlerTest(unittest.TestCase):
    def setUp(self):
        self.tables, self.s3, self.lambda_client, self.mediaconvert = install_fakes()
        self.sites = load_handler("sites")
        self.pages = load_handler("pages")
        self.publish = load_handler("publish")
        self.uploads = load_handler("uploads")
        self.staff = load_handler("staff")
        self.seasons = load_handler("seasons")
        # Season dates are checked against today; pin it so the tests'
        # 2027 dates stay "in the future".
        self.seasons._earliest_today = lambda: "2026-12-10"
        self.teams = load_handler("teams")
        self.news = load_handler("news")
        self.schedule = load_handler("schedule")
        self.players = load_handler("players")
        self.locations = load_handler("locations")
        self.albums = load_handler("albums")
        self.media = load_handler("media")
        self.family = load_handler("family")
        self.families = load_handler("families")
        self.sponsors = load_handler("sponsors")
        self.files = load_handler("files")
        self.messages = load_handler("messages")
        self.contacts = load_handler("contacts")
        self.signups = load_handler("signups")
        self.billing = load_handler("billing")

    def create_club(self, slug="my-club", user=ALICE):
        status, body = call(self.sites, "POST", user=user, body={"name": "My Club", "slug": slug, "entity": {"name": f"{user} org", "kind": "business"}})
        self.assertEqual(status, 201, body)
        return body["site"]["site_id"], body

    def accountant(self, sid, email=ALICE):
        """The club's Admin also takes Accounting (either role changes Billing)."""
        status, body = call(self.staff, "PUT", site_id=sid, email=email, body={"roles": ["admin", "accounting"]})
        self.assertEqual(status, 200, body)

    def add_staff(self, sid, email, role):
        if role == "club_manager":  # granted by buying a club or by Team Manager, not Edit Access
            self.tables["Staff"].put_item(Item={"site_id": sid, "email": email, "roles": ["club_manager"], "name": ""})
            return
        status, body = call(self.staff, "POST", body={"email": email, "role": role}, site_id=sid)
        self.assertEqual(status, 201, body)

    def add_file(self, sid, pid, name="Contract", file_id=None, user=ALICE, size=100):
        """Uploads a file (or a new version of file_id) the way the editor does."""
        body = {"name": name, "filename": "contract.pdf", "content_type": "application/pdf"}
        if file_id:
            body["file_id"] = file_id
        status, started = call(self.files, "POST", user=user, body=body, site_id=sid, player_id=pid)
        self.assertEqual(status, 201, started)
        self.s3.upload_version(started["upload"]["fields"]["key"], size=size)
        status, f = call(self.files, "PUT", user=user, body={"confirm": True}, site_id=sid, player_id=pid, file_id=started["file_id"])
        self.assertEqual(status, 200, f)
        return f

    def set_access(self, sid, email, disabled, user=ALICE):
        e = event("PUT", user=user, body={"disabled": disabled}, site_id=sid, email=email)
        e["routeKey"] = "PUT /sites/{site_id}/access/{email}"
        result = self.staff.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def download(self, sid, pid, file_id, user=ALICE, body=None):
        e = event("POST", user=user, body=body or {}, site_id=sid, player_id=pid, file_id=file_id)
        e["routeKey"] = "POST /sites/{site_id}/players/{player_id}/files/{file_id}/download"
        result = self.files.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def add_family(self, sid, parent, contacts=(), player_ids=(), user=ALICE, **extra):
        """A family (Parents section); its children are `player_ids`."""
        body = {"parent": parent, "contacts": list(contacts),
                "player_ids": list(player_ids), **extra}
        status, family = call(self.families, "POST", user=user, body=body, site_id=sid)
        self.assertEqual(status, 201, family)
        return family

    def family_club(self):
        """A club with a team (coach BOB, team parent ERIN, also Jo's parent)
        and Sam, whose family is DAN's with FRAN as a sign-in contact (and a
        grandparent who only gets notified), and whose own email is KID's."""
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        team = call(self.teams, "POST", body={"name": "U12", "coach_emails": [BOB]}, site_id=sid)[1]
        other = call(self.teams, "POST", body={"name": "U14"}, site_id=sid)[1]
        player = call(self.players, "POST", site_id=sid, body={
            "team_id": team["team_id"], "first_name": "Sam", "last_name": "Lee", "email": KID, "phone": "555-1000",
            "birth_date": "2016-05-01"})[1]
        other_player = call(self.players, "POST", site_id=sid, body={"team_id": other["team_id"], "first_name": "Other"})[1]
        jo = call(self.players, "POST", site_id=sid, body={"team_id": team["team_id"], "first_name": "Jo"})[1]
        self.add_family(sid, {"name": "Dan Lee", "relationship": "Father", "phone": "555-2000", "email": "Dan@Example.com"},
                        contacts=[{"name": "Fran Lee", "relationship": "Mother", "phone": "555-3000", "email": FRAN,
                                   "notify": True, "can_sign_in": True},
                                  {"name": "Gran Lee", "relationship": "Grandparent", "phone": "555-4000", "email": "gran@example.com"}],
                        player_ids=[player["player_id"]])
        self.add_family(sid, {"email": "x@y.com"}, player_ids=[other_player["player_id"]])
        self.add_family(sid, {"name": "Erin", "email": ERIN}, player_ids=[jo["player_id"]])
        team = call(self.teams, "PUT", body={"team_parent_emails": [ERIN]}, site_id=sid, team_id=team["team_id"])[1]
        self.assertEqual(team["team_parent_emails"], [ERIN])
        return sid, team, other, player

    def home_page(self, sid):
        return next(p for p in call(self.sites, "GET", site_id=sid)[1]["pages"] if p["path"] == "")

    # Access

    def test_requires_signed_in_verified_user(self):
        for module in (self.sites, self.pages, self.publish, self.uploads, self.staff, self.seasons, self.teams, self.news, self.schedule,
                       self.players, self.locations, self.albums, self.family, self.files, self.sponsors):
            self.assertEqual(call(module, "GET", user=None, site_id="x")[0], 401)
            self.assertEqual(call(module, "GET", verified="false", site_id="x")[0], 401)

    def test_outsiders_cannot_see_or_touch_a_club(self):
        sid, body = self.create_club()
        home = body["pages"][0]["page_id"]
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[0], 404)
        self.assertEqual(call(self.sites, "DELETE", user=BOB, site_id=sid)[0], 404)
        self.assertEqual(call(self.pages, "PUT", user=BOB, body={"title": "x"}, site_id=sid, page_id=home)[0], 404)
        self.assertEqual(call(self.publish, "POST", user=BOB, site_id=sid)[0], 404)
        self.assertEqual(call(self.staff, "POST", user=BOB, body={"email": BOB, "role": "admin"}, site_id=sid)[0], 404)
        self.assertEqual(call(self.teams, "POST", user=BOB, body={"name": "x"}, site_id=sid)[0], 404)
        self.assertEqual(call(self.sites, "GET", user=BOB)[1], [])

    def test_added_staff_see_the_club_on_next_sign_in(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "admin")
        clubs = call(self.sites, "GET", user=BOB)[1]
        self.assertEqual([(c["site_id"], c["roles"]) for c in clubs], [(sid, ["admin"])])
        status, body = call(self.sites, "GET", user=BOB, site_id=sid)
        self.assertEqual((status, body["roles"]), (200, ["admin"]))
        # Emails match case-insensitively.
        self.assertEqual(call(self.sites, "GET", user="BOB@Example.com", site_id=sid)[0], 200)

    def test_coaches_can_view_but_not_change_the_club(self):
        sid, body = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        home = body["pages"][0]["page_id"]
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=sid)[1]["roles"], ["coach"])
        for module, method, extra in (
            (self.sites, "PUT", {}),
            (self.sites, "DELETE", {}),
            (self.pages, "PUT", {"page_id": home}),
            (self.publish, "POST", {}),
            (self.staff, "POST", {}),
            (self.seasons, "POST", {}),
            (self.teams, "POST", {}),
            (self.news, "POST", {}),
        ):
            status, _ = call(module, method, user=CAROL, body={"name": "x"}, site_id=sid, **extra)
            self.assertEqual(status, 403, (module.__name__, method))

    # Clubs

    def test_new_club_gets_the_template_and_its_creator_as_club_manager_and_admin(self):
        sid, body = self.create_club()
        self.assertEqual(body["roles"], ["admin", "club_manager"])
        self.assertEqual([(m["email"], m["roles"]) for m in body["staff"]], [(ALICE, ["admin", "club_manager"])])
        paths = [p["path"] for p in sorted(body["pages"], key=lambda p: p["order"])]
        self.assertEqual(paths, ["", "about", "schedule", "news", "sponsors", "store", "donate", "register"])
        home = body["pages"][0]
        self.assertEqual(home["blocks"][0]["props"]["buttonUrl"], "/my-club/register/")

    def test_slug_rules(self):
        for bad in ("", "a/b", "-dash", "dash-", "has space", "uploads", "_assets", "x" * 41):
            self.assertEqual(call(self.sites, "POST", body={"name": "n", "slug": bad})[0], 400, bad)

    def test_slug_is_globally_unique(self):
        self.create_club(slug="taken")
        status, body = call(self.sites, "POST", user=BOB, body={"name": "Mine", "slug": "taken", "entity": {"name": "Bob org", "kind": "business"}})
        self.assertEqual(status, 409)

    def test_update_club_ignores_slug_and_cleans_theme(self):
        sid, _ = self.create_club()
        status, body = call(self.sites, "PUT", site_id=sid,
                            body={"name": "Renamed", "slug": "hijack", "logo": " /uploads/u/x.png ",
                                  "theme": {"primary": "#000000", "nav": "side", "evil": "x"}})
        self.assertEqual((status, body["name"], body["slug"], body["logo"]), (200, "Renamed", "my-club", "/uploads/u/x.png"))
        self.assertEqual(body["theme"], {"primary": "#000000", "nav": "side"})

    def test_delete_club_removes_everything(self):
        sid, _ = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        _, season = call(self.seasons, "POST", body={"name": "2027", "start_date": "2027-01-01", "end_date": "2027-03-01"}, site_id=sid)
        call(self.teams, "POST", body={"name": "Varsity", "season_id": season["season_id"]}, site_id=sid)
        call(self.news, "POST", body={"title": "Hello", "date": "2026-01-01"}, site_id=sid)
        team_id = call(self.teams, "POST", body={"name": "JV"}, site_id=sid)[1]["team_id"]
        call(self.schedule, "POST", body={"team_id": team_id, "date": "2026-01-01", "opponent": "X"}, site_id=sid)
        kid = call(self.players, "POST", body={"team_id": team_id, "first_name": "Kid", "guardians": [{"name": "P", "email": DAN}]},
                   site_id=sid)[1]
        call(self.players, "POST", body={"team_id": team_id, "first_name": "Kid2", "guardians": [{"name": "E", "email": ERIN}]}, site_id=sid)
        call(self.teams, "PUT", body={"team_parent_emails": [ERIN]}, site_id=sid, team_id=team_id)
        self.add_file(sid, kid["player_id"])
        self.set_access(sid, DAN, True)
        call(self.locations, "POST", body={"name": "Gym"}, site_id=sid)
        self.tables["Messages"].put_item(Item={"site_id": sid, "msg_key": f"m#{team_id}#team#1", "team_id": team_id})
        call(self.publish, "POST", site_id=sid)
        # If the audit log can't be archived, nothing is deleted.
        put = self.s3.put_object
        self.s3.put_object = lambda **kw: (_ for _ in ()).throw(RuntimeError("S3 down"))
        self.assertEqual(call(self.sites, "DELETE", site_id=sid)[0], 500)
        self.assertIn((sid,), self.tables["Sites"].items)
        self.s3.put_object = put
        logged = len([k for k in self.tables["AuditLog"].items if k[0] == sid])
        self.assertGreater(logged, 5)
        roles_logged = len([k for k in self.tables["AuditLog"].items if k[0] == sid + "#roles"])
        self.assertGreater(roles_logged, 0)  # the club's creator, the staff added
        self.assertEqual(call(self.sites, "DELETE", site_id=sid)[0], 204)
        # The audit log is archived (gzipped JSON Lines) with who deleted the club.
        [key] = [k for k in self.s3.objects if k.startswith(f"archives/{sid}/audit-")]
        rows = [json.loads(line) for line in gzip.decompress(self.s3.objects.pop(key)).decode().splitlines()]
        self.assertEqual(len(rows), logged + roles_logged + 1)
        self.assertEqual((rows[-1]["actor"], rows[-1]["club"]["slug"]), (ALICE, "my-club"))
        self.assertEqual(self.s3.objects, {})
        self.assertEqual(self.s3.versions, {})  # every version of every player file
        for table in self.tables.values():
            if table.name != "ClubEntities":  # platform-wide: the club's entity stays
                self.assertEqual(table.items, {}, table.name)

    # Pages and publishing

    def test_delete_needs_current_version_and_no_inbound_links(self):
        sid, _ = self.create_club()
        page = call(self.pages, "POST", site_id=sid, body={"title": "Camps", "path": "camps"})[1]
        ids = {"site_id": sid, "page_id": page["page_id"]}
        updated = call(self.pages, "PUT", body={"title": "Updated"}, **ids)[1]
        self.assertEqual(call(self.pages, "DELETE", **ids)[0], 400)
        self.assertEqual(call(self.pages, "DELETE", body={"base_updated_at": page["updated_at"]}, **ids)[0], 409)
        home = self.home_page(sid)
        link = {"id": "a", "type": "hero", "props": {"buttonUrl": "/my-club/camps/"}}
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [link]})
        code, result = call(self.pages, "DELETE", body={"base_updated_at": updated["updated_at"]}, **ids)
        self.assertEqual(code, 409)
        self.assertTrue(result["links"])

    def test_concurrent_page_creation(self):
        sid, _ = self.create_club()
        args = {"site_id": sid, "body": {"title": "Camps", "path": "camps"}}
        put = self.pages.db.pages.put_item

        def overlap(**kwargs):
            self.assertEqual(call(self.pages, "POST", **args)[0], 409)
            put(**kwargs)

        self.pages.db.pages.put_item = overlap
        self.assertEqual(call(self.pages, "POST", **args)[0], 201)
        self.assertEqual(call(self.pages, "POST", **args)[0], 400)

    def test_refresh_cannot_overlap_unpublish(self):
        sid = self.published_club()
        delete = self.s3.delete_objects

        def overlap(**kwargs):
            with self.assertRaises(self.publish.common.ClubBusy):
                self.refresh(sid)
            return delete(**kwargs)

        self.s3.delete_objects = overlap
        self.assertEqual(call(self.publish, "DELETE", site_id=sid)[0], 204)
        self.assertEqual(self.refresh(sid), "not published")
        self.assertFalse(self.s3.objects)

    def test_interrupted_publish_restores_committed_pages(self):
        sid = self.published_club()
        original = self.s3.objects.copy()
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"title": "New draft"})
        put = self.s3.put_object

        def fail(**kwargs):
            put(**kwargs)
            if kwargs["Key"] == "my-club/index.html":
                self.s3.put_object = put
                raise RuntimeError("interrupted")

        self.s3.put_object = fail
        with self.assertRaises(RuntimeError):
            call(self.publish, "POST", site_id=sid)
        self.assertEqual(self.s3.objects, original)
        self.assertGreater(call(self.publish, "GET", site_id=sid)[1]["count"], 0)
        # Simulate a Lambda killed before it could run the exception handler.
        self.publish._mark(sid, "restore")
        self.s3.objects["my-club/index.html"] = b"partial"
        self.assertEqual(self.refresh(sid), "republished")
        self.assertEqual(self.s3.objects, original)

    def test_interrupted_legacy_publication_resumes_from_staged_snapshot(self):
        sid, _ = self.create_club()
        self.tables["Sites"].items[(sid,)]["published_at"] = 1
        put = self.s3.put_object

        def fail(**kwargs):
            self.s3.put_object = put
            raise RuntimeError("interrupted")

        self.s3.put_object = fail
        with self.assertRaises(RuntimeError):
            call(self.publish, "POST", site_id=sid)
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"title": "Unpublished edit"})
        self.assertEqual(self.refresh(sid), "republished")
        self.assertNotIn(b"Unpublished edit", self.s3.objects["my-club/index.html"])
        self.assertGreater(call(self.publish, "GET", site_id=sid)[1]["count"], 0)

    def test_unpublish_retries_partial_delete(self):
        sid = self.published_club()
        delete = self.s3.delete_objects
        self.s3.delete_objects = lambda **kwargs: {"Errors": [{"Key": "my-club/index.html"}]}
        with self.assertRaises(RuntimeError):
            call(self.publish, "DELETE", site_id=sid)
        self.s3.delete_objects = delete
        self.assertEqual(self.refresh(sid), "not published")
        self.assertFalse(self.s3.objects)

    def test_failed_first_publication_removes_partial_output(self):
        sid, _ = self.create_club()
        put = self.s3.put_object

        def fail(**kwargs):
            put(**kwargs)
            raise RuntimeError("interrupted")

        self.s3.put_object = fail
        with self.assertRaises(RuntimeError):
            call(self.publish, "POST", site_id=sid)
        self.assertFalse(self.s3.objects)
        self.assertEqual(self.refresh(sid), "not published")

    def test_club_time_zones_are_us_only(self):
        sid, data = self.create_club()
        self.assertEqual(data["site"]["info"]["timezone"], "America/Los_Angeles")
        for zone in ("Europe/London", "UTC", "America/Toronto"):
            body = {"name": "Test", "slug": "rejected", "timezone": zone}
            self.assertEqual(call(self.sites, "POST", body=body)[0], 400)
            self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"timezone": zone}})[0], 400)
        for zone in self.sites.common.CLUB_TIME_ZONES:
            code, saved = call(self.sites, "PUT", site_id=sid, body={"info": {"timezone": zone}})
            self.assertEqual(code, 200)
            self.assertEqual(self.publish._now(saved).tzinfo.key, zone)
        saved = call(self.sites, "PUT", site_id=sid, body={"info": {"phone": "555-0111"}})[1]
        self.assertEqual(saved["info"]["timezone"], zone)

    def test_legacy_clubs_use_pacific_standard_and_daylight_time(self):
        sid, _ = self.create_club()
        stored = self.tables["Sites"].items[(sid,)]
        for legacy in ({}, {"timezone": "UTC"}, {"timezone": "Europe/London"}):
            stored["info"] = legacy
            site = call(self.sites, "GET", site_id=sid)[1]["site"]
            self.assertEqual(site["info"]["timezone"], "America/Los_Angeles")
            self.at("2027-01-01", hour=7)
            self.assertEqual(self.publish._now(stored).date().isoformat(), "2026-12-31")
            self.at("2027-07-01", hour=7)
            self.assertEqual(self.publish._now(stored).date().isoformat(), "2027-07-01")

    def test_club_timezone_and_year_rollover(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"timezone": "Bad/Zone"}})[0], 400)
        zone = "America/Los_Angeles"
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"timezone": zone}})[0], 200)
        self.at("2026-12-31")
        call(self.publish, "POST", site_id=sid)
        self.at("2027-01-01", hour=7)
        self.assertEqual(self.refresh(sid), "unchanged")
        self.at("2027-01-01", hour=8)
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn(b"&copy; 2027", self.s3.objects["my-club/index.html"])

    def test_family_link_failure_rolls_back_player(self):
        sid, _, _, player = self.family_club()
        pid = player["player_id"]
        original = self.tables["Family"].items.copy()

        def fail(**kwargs):
            raise ClientError("ProvisionedThroughputExceededException")

        self.tables["Family"].put_item = fail
        code, _ = call(self.players, "PUT", site_id=sid, player_id=pid, body={"email": "different@example.com"})
        self.assertEqual(code, 409)
        self.assertEqual(self.tables["Players"].items[(sid, pid)]["email"], KID)
        self.assertEqual(self.tables["Family"].items, original)

    def test_files_and_log_read_past_empty_first_page(self):
        sid, _, _, player = self.family_club()
        pid = player["player_id"]

        def paged(**kwargs):
            if "ExclusiveStartKey" not in kwargs:
                return {"Items": [], "LastEvaluatedKey": {"file_id": "first"}}
            return {"Items": [{"file_id": "last", "log_id": "last", "status": "ready"}]}

        self.files.db.player_files.query = paged
        self.files.db.file_log.query = paged
        result = json.loads(self.files._list("player_id", pid, "admin")["body"])
        self.assertEqual(result["files"][0]["file_id"], "last")
        self.assertEqual(result["log"][0]["log_id"], "last")
        self.assertEqual(call(self.players, "DELETE", site_id=sid, player_id=pid)[0], 400)

    def test_page_paths(self):
        sid, _ = self.create_club()
        home = self.home_page(sid)
        status, page = call(self.pages, "POST", body={"title": "Camps", "path": "camps"}, site_id=sid)
        self.assertEqual((status, page["order"]), (201, 8))
        self.assertEqual(call(self.pages, "POST", body={"title": "Dup", "path": "about"}, site_id=sid)[0], 400)
        self.assertEqual(call(self.pages, "POST", body={"title": "Bad", "path": "Not OK"}, site_id=sid)[0], 400)
        status, body = call(self.pages, "PUT", body={"path": "home"}, site_id=sid, page_id=home["page_id"])
        self.assertEqual((status, body["path"]), (200, ""))
        self.assertEqual(call(self.pages, "DELETE", site_id=sid, page_id=home["page_id"])[0], 400)
        self.assertEqual(call(self.pages, "DELETE", site_id=sid, page_id=page["page_id"], body={"base_updated_at": page.get("updated_at")})[0], 204)

    def test_address_in_use_cannot_change(self):
        sid, _ = self.create_club()
        pages = call(self.sites, "GET", site_id=sid)[1]["pages"]
        home = next(p for p in pages if p["path"] == "")
        camps = call(self.pages, "POST", body={"title": "Camps", "path": "camps"}, site_id=sid)[1]
        linking = [{"id": "a", "type": "content", "props": {"heading": "Summer", "buttonUrl": "/my-club/camps/"}},
                   {"id": "b", "type": "html", "props": {"html": '<a href="https://sites.example/my-club/camps?x=1">x</a>'}}]
        call(self.pages, "PUT", body={"blocks": linking}, site_id=sid, page_id=home["page_id"])
        status, body = call(self.pages, "PUT", body={"path": "summer-camps"}, site_id=sid, page_id=camps["page_id"])
        self.assertEqual(status, 409)
        self.assertEqual(body["links"], ["“Summer” on Home", "a html block on Home"])
        self.assertIn("/my-club/camps/", body["error"])
        self.assertEqual(self.home_page(sid)["blocks"], linking)  # nothing saved
        camps_now = next(p for p in call(self.sites, "GET", site_id=sid)[1]["pages"] if p["page_id"] == camps["page_id"])
        self.assertEqual(camps_now["path"], "camps")
        # A link to a longer address isn't this page's ("/camps-2/").
        call(self.pages, "PUT", body={"blocks": [{"id": "c", "type": "content", "props": {"buttonUrl": "/my-club/camps-2/"}}]},
             site_id=sid, page_id=home["page_id"])
        self.assertEqual(call(self.pages, "PUT", body={"path": "summer-camps"}, site_id=sid, page_id=camps["page_id"])[0], 200)
        # Its own blocks count too, as they're being saved.
        status, _ = call(self.pages, "PUT", body={"path": "camps", "blocks": [{"id": "d", "type": "content", "props": {"text": "/my-club/summer-camps"}}]},
                         site_id=sid, page_id=camps["page_id"])
        self.assertEqual(status, 409)

    def test_two_editors_conflict_instead_of_overwriting(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "site_builder")
        home = self.home_page(sid)
        ids = {"site_id": sid, "page_id": home["page_id"]}
        seen = home.get("updated_at")
        # Alice saves on top of the version she saw: fine.
        status, mine = call(self.pages, "PUT", body={"title": "One", "base_updated_at": seen}, **ids)
        self.assertEqual((status, mine["updated_by"]), (200, ALICE))
        # Bob still has the old version: refused, naming who changed it.
        status, body = call(self.pages, "PUT", user=BOB, body={"title": "Two", "base_updated_at": seen}, **ids)
        self.assertEqual((status, body["conflict"], body["updated_by"]), (409, True, ALICE))
        self.assertEqual(self.home_page(sid)["title"], "One")
        # Saving over it on purpose (no base), or from the new version, works.
        self.assertEqual(call(self.pages, "PUT", user=BOB, body={"title": "Two"}, **ids)[0], 200)
        latest = self.home_page(sid)
        self.assertEqual(call(self.pages, "PUT", body={"title": "Three", "base_updated_at": latest["updated_at"]}, **ids)[0], 200)

        # The Website Style, the same way.
        site = call(self.sites, "GET", site_id=sid)[1]["site"]
        base = site.get("theme_updated_at")
        status, saved = call(self.sites, "PUT", body={"theme": {"primary": "#111111"}, "base_theme_updated_at": base}, site_id=sid)
        self.assertEqual(status, 200)
        status, body = call(self.sites, "PUT", user=BOB, body={"theme": {"primary": "#222222"}, "base_theme_updated_at": base}, site_id=sid)
        self.assertEqual((status, body["conflict"], body["updated_by"]), (409, True, ALICE))
        status, saved = call(self.sites, "PUT", user=BOB,
                             body={"theme": {"primary": "#222222"}, "base_theme_updated_at": saved["theme_updated_at"]}, site_id=sid)
        self.assertEqual((status, saved["theme"]["primary"]), (200, "#222222"))

    def test_saves_landing_together_cannot_both_win(self):
        """The version check is part of the write: a save that read just
        before another landed is refused, and a club save writes only its
        own fields."""
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "admin")
        home = self.home_page(sid)
        ids = {"site_id": sid, "page_id": home["page_id"]}
        pages = self.tables["Pages"]
        real_put = pages.put_item

        def bob_sneaks_in(Item, **kwargs):
            # Bob's save lands after this request read the page, before it writes.
            pages.put_item = real_put
            stored = pages.items[(sid, home["page_id"])]
            stored.update(title="Bob's", updated_at=123, updated_by=BOB)
            return real_put(Item, **kwargs)

        pages.put_item = bob_sneaks_in
        status, body = call(self.pages, "PUT", body={"title": "Alice's", "base_updated_at": home.get("updated_at")}, **ids)
        self.assertEqual((status, body["conflict"], body["updated_by"]), (409, True, BOB))
        self.assertEqual(self.home_page(sid)["title"], "Bob's")

        # A page deleted somewhere else: its saves say so, rather than failing.
        status, about = call(self.pages, "POST", body={"title": "Camps", "path": "camps"}, site_id=sid)
        self.assertEqual(call(self.pages, "DELETE", user=BOB, site_id=sid, page_id=about["page_id"], body={"base_updated_at": about.get("updated_at")})[0], 204)
        status, body = call(self.pages, "PUT", body={"title": "Camps 2"}, site_id=sid, page_id=about["page_id"])
        self.assertEqual((status, body.get("deleted")), (404, True))

        # Club Info gets a version too.
        site = call(self.sites, "GET", site_id=sid)[1]["site"]
        base = site.get("info_updated_at")
        status, saved = call(self.sites, "PUT", body={"info": {"phone": "555-0100"}, "base_info_updated_at": base}, site_id=sid)
        self.assertEqual((status, saved["info_updated_by"]), (200, ALICE))
        status, body = call(self.sites, "PUT", user=BOB, body={"name": "Bob's Club", "base_info_updated_at": base}, site_id=sid)
        self.assertEqual((status, body["conflict"], body["updated_by"]), (409, True, ALICE))
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["site"]["name"], "My Club")

        # A Website Style save writes only the style: Club Info saved after
        # it read the club (here, between its read and its write) survives.
        sites = self.tables["Sites"]
        real_update = sites.update_item

        def info_lands_first(**kwargs):
            sites.update_item = real_update
            sites.items[(sid,)]["info"] = {"phone": "555-0199"}
            return real_update(**kwargs)

        sites.update_item = info_lands_first
        status, saved = call(self.sites, "PUT", body={"theme": {"primary": "#123456"}}, site_id=sid)
        self.assertEqual(status, 200)
        stored = call(self.sites, "GET", site_id=sid)[1]["site"]
        self.assertEqual((stored["theme"]["primary"], stored["info"]["phone"]), ("#123456", "555-0199"))

    def test_club_info_legal_pages(self):
        sid, _ = self.create_club()
        put = lambda info: call(self.sites, "PUT", body={"info": info}, site_id=sid)
        # A club's own privacy text isn't kept: every site gets Team Manager's.
        status, site = put({"privacy": "# Ours", "terms": "x" * 40000, "email": "hello@club.org", "mailing_address": " PO Box 1 \n\n Town, ST "})
        self.assertEqual((status, "privacy" in site["info"], len(site["info"]["terms"])), (200, False, 30000))
        call(self.publish, "POST", site_id=sid)
        privacy = self.s3.objects["my-club/legal/privacy/index.html"].decode()
        self.assertIn("<h1>Privacy policy</h1><p>Last updated:", privacy)
        self.assertNotIn("Ours", privacy)
        self.assertIn("<li><strong>Email:</strong> hello@club.org</li>", privacy)
        self.assertIn("<li><strong>Mail:</strong> PO Box 1, Town, ST</li>", privacy)
        self.assertIn("my-club/legal/terms/index.html", self.s3.objects)
        self.assertIn(b'<a href="/my-club/legal/privacy/">Privacy policy</a>', self.s3.objects["my-club/index.html"])
        # Terms cleared: the page goes, and so does its footer link (live data,
        # so on a refresh). The privacy policy stays.
        put({"terms": ""})
        self.assertEqual(self.refresh(sid), "republished")
        self.assertNotIn("my-club/legal/terms/index.html", self.s3.objects)
        self.assertNotIn(b"legal/terms", self.s3.objects["my-club/index.html"])
        self.assertIn("my-club/legal/privacy/index.html", self.s3.objects)

    def test_page_can_link_to_another_website(self):
        sid, _ = self.create_club()
        pages = call(self.sites, "GET", site_id=sid)[1]["pages"]
        store = next(p for p in pages if p["path"] == "store")
        home = next(p for p in pages if p["path"] == "")
        put = lambda page, body: call(self.pages, "PUT", site_id=sid, page_id=page["page_id"], body=body)
        for bad in ("http://shop.example", "shop.example", "javascript:alert(1)", "https://a b.example", 'https://x"y'):
            self.assertEqual(put(store, {"link": bad})[0], 400, bad)
        self.assertEqual(put(home, {"link": "https://shop.example"})[0], 400)  # not the home page
        # It's only a menu item: no blocks, so the template's must go first.
        status, body = put(store, {"link": "https://rowdy.myshopify.com"})
        self.assertEqual(status, 400)
        self.assertIn("can't have blocks", body["error"])
        status, saved = put(store, {"link": " https://rowdy.myshopify.com ", "blocks": []})
        self.assertEqual((status, saved["link"]), (200, "https://rowdy.myshopify.com"))
        call(self.publish, "POST", site_id=sid)
        index = self.s3.objects["my-club/index.html"].decode()
        self.assertIn('<a href="https://rowdy.myshopify.com" target="_blank" rel="noopener" data-page-id="' + store["page_id"], index)
        # Only a menu item: no page of its own is published.
        self.assertNotIn("my-club/store/index.html", self.s3.objects)
        self.assertEqual(put(store, {"blocks": [{"id": "a", "type": "text", "props": {}}]})[0], 400)
        self.assertEqual(put(store, {"link": ""})[1]["link"], "")
        self.assertEqual(put(store, {"blocks": [{"id": "a", "type": "text", "props": {}}]})[0], 200)

    def test_menu_dividers_and_child_pages(self):
        sid, _ = self.create_club()
        pages = call(self.sites, "GET", site_id=sid)[1]["pages"]
        home = next(p for p in pages if p["path"] == "")
        about = next(p for p in pages if p["path"] == "about")
        put = lambda page, body: call(self.pages, "PUT", site_id=sid, page_id=page["page_id"], body=body)
        # A divider: a line (an empty label) or a label; it gets its own address, never blocks.
        status, line = call(self.pages, "POST", site_id=sid, body={"divider": True, "title": "", "blocks": [{"id": "a", "type": "text"}]})
        self.assertEqual((status, line["divider"], line["title"], line["blocks"]), (201, True, "", []))
        self.assertTrue(line["path"].startswith("divider-"))
        self.assertEqual(put(line, {"title": " Teams "})[1]["title"], "Teams")
        self.assertEqual(put(line, {"blocks": [{"id": "a", "type": "text", "props": {}}]})[0], 400)
        self.assertEqual(put(line, {"child": True})[1].get("child"), False)  # dividers aren't children
        # A child page; the home page can't be one.
        self.assertEqual(put(about, {"child": True})[1]["child"], True)
        self.assertEqual(put(home, {"child": True})[1]["child"], False)
        call(self.publish, "POST", site_id=sid)
        index = self.s3.objects["my-club/index.html"].decode()
        # About is a child of Home (the page above it): a sub-menu under Home.
        self.assertIn('<div class="sb-nav-group sb-has-active"><a href="/my-club/" data-page-id="' + home["page_id"], index)
        self.assertIn('<div class="sb-nav-sub"><a href="/my-club/about/" data-page-id="' + about["page_id"], index)
        self.assertIn('<span class="sb-nav-divider sb-nav-label">Teams</span>', index)
        # Only a menu item: no page of its own is published.
        self.assertNotIn(f"my-club/{line['path']}/index.html", self.s3.objects)

    def test_blocks_are_validated(self):
        sid, _ = self.create_club()
        ids = {"site_id": sid, "page_id": self.home_page(sid)["page_id"]}
        for bad in ("nope", [{"type": "text"}], [{"id": "a", "type": "text", "props": []}], [{"id": "a", "type": "x"}] * 201):
            self.assertEqual(call(self.pages, "PUT", body={"blocks": bad}, **ids)[0], 400)
        status, body = call(self.pages, "PUT", body={"blocks": [{"id": "a", "type": "text", "props": {"body": "hi"}}]}, **ids)
        self.assertEqual((status, body["blocks"][0]["props"]), (200, {"body": "hi"}))

    def test_publish_writes_pages_and_removes_stale_ones(self):
        sid, _ = self.create_club()
        status, body = call(self.publish, "POST", site_id=sid)
        self.assertEqual((status, body["url"]), (200, "https://sites.example/my-club/"))
        self.assertEqual(len(self.s3.objects), 10)  # 8 before, plus the privacy and cookie policies
        self.assertIn(b'href="/my-club/about/"', self.s3.objects["my-club/index.html"])

        # A page nothing links to (the template's pages link to each other).
        camps = call(self.pages, "POST", body={"title": "Camps", "path": "camps"}, site_id=sid)[1]
        call(self.publish, "POST", site_id=sid)
        self.assertIn("my-club/camps/index.html", self.s3.objects)
        call(self.pages, "PUT", body={"path": "summer-camps"}, site_id=sid, page_id=camps["page_id"])
        call(self.publish, "POST", site_id=sid)
        self.assertIn("my-club/summer-camps/index.html", self.s3.objects)
        self.assertNotIn("my-club/camps/index.html", self.s3.objects)

        self.assertEqual(call(self.publish, "DELETE", site_id=sid)[0], 204)
        self.assertEqual(self.s3.objects, {})
        self.assertNotIn("published_at", call(self.sites, "GET", site_id=sid)[1]["site"])

    def test_publish_on_the_clubs_own_subdomain(self):
        # With a sites domain, links start at "/" and the answer names the
        # subdomain; the pages stay in the club's folder in the bucket.
        sid, _ = self.create_club()
        call(self.publish, "POST", site_id=sid)
        folder_hash = self.tables["Sites"].items[(sid,)]["published_fingerprint"]
        with mock.patch.object(self.publish.common, "SITES_DOMAIN", "clubs.example"):
            status, body = call(self.publish, "POST", site_id=sid)
            self.assertEqual((status, body["url"]), (200, "https://my-club.clubs.example/"))
            index = self.s3.objects["my-club/index.html"]
            self.assertIn(b'href="/about/"', index)
            self.assertIn(b'<a class="sb-brand" href="/">', index)
            self.assertIn(b'<a href="/legal/privacy/">', index)
            # Links saved in blocks as /my-club/... start at "/" too (they'd
            # break on the club's own domain).
            self.assertIn(b'href="/register/"', index)
            self.assertNotIn(b'href="/my-club/', index)
            self.assertIn("my-club/about/index.html", self.s3.objects)
            # Moving to subdomains changes every fingerprint, so live sites re-render.
            self.assertNotEqual(folder_hash, self.tables["Sites"].items[(sid,)]["published_fingerprint"])

    def test_site_addresses(self):
        common = self.publish.common
        with mock.patch.object(common, "SITES_DOMAIN", ""), mock.patch.object(common, "SITES_ORIGIN", "https://d1.example"):
            self.assertEqual((common.site_url("lincoln"), common.site_base_path("lincoln")), ("https://d1.example/lincoln/", "/lincoln/"))
        with mock.patch.object(common, "SITES_DOMAIN", "clubs.example"):
            self.assertEqual((common.site_url("lincoln"), common.site_base_path("lincoln")), ("https://lincoln.clubs.example/", "/"))

    def test_publish_does_not_touch_other_clubs_with_a_shared_prefix(self):
        sid, _ = self.create_club(slug="shop")
        self.s3.objects["shop-two/index.html"] = b"other club"
        call(self.publish, "POST", site_id=sid)
        self.assertIn("shop-two/index.html", self.s3.objects)

    def test_changes_since_publish(self):
        sid, _ = self.create_club()
        changes = lambda: call(self.publish, "GET", site_id=sid)[1]
        self.assertEqual(changes(), {"published": False, "page_count": 8, "pages": [], "style": [], "count": 0})
        home = self.home_page(sid)
        ids = {"site_id": sid, "page_id": home["page_id"]}
        a = {"id": "a", "type": "text", "props": {"heading": "Hi", "body": "one"}}
        b = {"id": "b", "type": "text", "props": {"body": "two"}}
        call(self.pages, "PUT", body={"blocks": [a, b]}, **ids)
        call(self.publish, "POST", site_id=sid)
        self.assertEqual(changes()["count"], 0)

        # Block edits, moves, and page settings.
        call(self.pages, "PUT", body={"title": "Welcome", "blocks": [b, dict(a, props={"heading": "Hey"})]}, **ids)
        page = changes()["pages"][0]
        self.assertEqual((page["status"], page["fields"], page["blocks_moved"]), ("edited", ["title"], True))
        self.assertEqual(page["blocks_edited"], [{"id": "a", "type": "text", "name": "Hey"}])
        self.assertEqual((page["blocks_added"], page["blocks_removed"]), ([], []))
        self.assertEqual(changes()["count"], 3)

        # New and deleted pages, and Website Style (grouped as the editor shows it).
        store = next(p for p in call(self.sites, "GET", site_id=sid)[1]["pages"] if p["path"] == "store")
        call(self.pages, "DELETE", site_id=sid, page_id=store["page_id"], body={"base_updated_at": store.get("updated_at")})
        call(self.pages, "POST", body={"title": "Camps", "path": "camps"}, site_id=sid)
        call(self.sites, "PUT", body={"theme": {"primary": "#000000", "h1_size": "l", "h1_color": "accent"}}, site_id=sid)
        result = changes()
        status = {p["title"]: p["status"] for p in result["pages"]}
        self.assertEqual((status["Camps"], status[store["title"]]), ("added", "removed"))
        self.assertEqual(result["style"], ["h1", "primary"])
        self.assertEqual(result["count"], 3 + 2 + 2)

        # After Publish nothing is pending. A theme saved in full with the
        # default values, and Club Info (live already), don't count.
        call(self.publish, "POST", site_id=sid)
        call(self.sites, "PUT", body={"theme": {"primary": "#000000", "h1_size": "l", "h1_color": "accent", "h2_size": "m", "nav": "top"}}, site_id=sid)
        call(self.sites, "PUT", body={"name": "Renamed Club"}, site_id=sid)
        self.assertEqual(changes()["count"], 0)

        # Header & footer settings count as one Website Style change each.
        call(self.sites, "PUT", body={"theme": {"primary": "#000000", "h1_size": "l", "h1_color": "accent",
                                                "header_style": "banner", "header_tagline": "  " + "x" * 200, "footer_socials": "on"}}, site_id=sid)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["site"]["theme"]["header_tagline"], "x" * 120)
        self.assertEqual(changes()["style"], ["footer", "header"])
        call(self.publish, "POST", site_id=sid)

        # Same roles as Publish.
        self.add_staff(sid, BOB, "content_editor")
        self.assertEqual(call(self.publish, "GET", user=BOB, site_id=sid)[0], 403)

    # Staff

    def test_staff_rules(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.staff, "POST", body={"email": "nope", "role": "coach"}, site_id=sid)[0], 400)
        self.assertEqual(call(self.staff, "POST", body={"email": BOB, "role": "owner"}, site_id=sid)[0], 400)
        self.add_staff(sid, "Bob@Example.com", "coach")
        self.assertEqual(call(self.staff, "POST", body={"email": BOB, "role": "coach"}, site_id=sid)[0], 409)
        # Emails arrive URL-encoded in the path.
        status, body = call(self.staff, "PUT", body={"role": "admin"}, site_id=sid, email="bob%40example.com")
        self.assertEqual((status, body["roles"]), (200, ["admin"]))
        self.assertNotIn("role", body)  # rewritten as a list
        for bad in ([], ["owner"], "admin", ["admin", "owner"]):
            self.assertEqual(call(self.staff, "PUT", body={"roles": bad}, site_id=sid, email=BOB)[0], 400, bad)
        status, body = call(self.staff, "PUT", body={"roles": ["coach", "content_editor", "coach"]}, site_id=sid, email=BOB)
        self.assertEqual((status, body["roles"]), (200, ["content_editor", "coach"]))

    def test_site_builders_do_design_and_publishing_only(self):
        sid, body = self.create_club()
        self.add_staff(sid, BOB, "site_builder")
        home = body["pages"][0]["page_id"]
        self.assertEqual(call(self.pages, "PUT", user=BOB, body={"title": "Welcome"}, site_id=sid, page_id=home)[0], 200)
        self.assertEqual(call(self.pages, "POST", user=BOB, body={"title": "Camps", "path": "camps"}, site_id=sid)[0], 201)
        self.assertEqual(call(self.sites, "PUT", user=BOB, body={"theme": {"primary": "#000000"}}, site_id=sid)[0], 200)
        self.assertEqual(call(self.publish, "POST", user=BOB, site_id=sid)[0], 200)
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        for module, method, body_, extra in (
            (self.sites, "DELETE", None, {}),
            (self.staff, "POST", {"email": CAROL, "role": "coach"}, {}),
            (self.teams, "POST", {"name": "x"}, {}),
            (self.seasons, "POST", {"name": "x"}, {}),
            (self.news, "POST", {"title": "x", "date": "2026-12-01"}, {}),
            (self.schedule, "POST", {"kind": "event", "title": "x", "date": "2026-12-12"}, {}),
            (self.players, "POST", {"team_id": team, "first_name": "x"}, {}),
        ):
            status, _ = call(module, method, user=BOB, body=body_, site_id=sid, **extra)
            self.assertEqual(status, 403, (module.__name__, method))

    def test_routes(self):
        """common.Api (news is the first Lambda on it): API Gateway's route
        keys only; sign-in first; who may call is on every route; errors
        raised are answered; jobs only on a direct invoke; audit logged."""
        sid, _ = self.create_club()
        self.assertEqual(sorted(self.news.api.routes), ["DELETE /sites/{site_id}/news/{post_id}", "POST /sites/{site_id}/news",
                                                        "PUT /sites/{site_id}/news/{post_id}"])
        e = event("POST", body={"title": "Hi", "date": "2026-12-01"}, site_id=sid)
        self.assertEqual(self.news.handler(e, None)["statusCode"], 400)  # no routeKey: not one of its routes
        e["routeKey"] = "POST /sites/{site_id}/news"
        self.assertEqual(self.news.handler(e, None)["statusCode"], 201)
        self.assertEqual(call(self.news, "PUT", user=None, site_id=sid, post_id="x")[0], 401)  # signed in, before anything
        self.assertEqual(call(self.news, "PUT", site_id=sid, post_id="nope", body={})[0], 404)
        self.assertEqual(call(self.news, "POST", site_id=sid, body={"date": "2026-12-01"}), (400, {"error": "Give it a title."}))
        self.assertEqual(call(self.news, "POST", user=BOB, site_id=sid, body={})[0], 404)  # not on the staff
        self.assertEqual(self.news.handler({"monthly_fees": True}, None)["statusCode"], 400)  # no such job
        logged = [r for r in self.tables["AuditLog"].items.values() if r.get("route") == "POST /sites/{site_id}/news"]
        self.assertEqual(len(logged), 1)
        self.assertEqual(logged[0]["fields"], ["date", "title"])
        with self.assertRaises(TypeError):  # who is required
            self.news.api.route("GET /x")(lambda req: None)

    def test_content_editors_manage_schedule_and_news_for_every_team(self):
        sid, body = self.create_club()
        self.add_staff(sid, BOB, "content_editor")
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        self.assertEqual(call(self.news, "POST", user=BOB, body={"title": "x", "date": "2026-12-01"}, site_id=sid)[0], 201)
        self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=sid,
                              body={"team_id": team, "date": "2026-12-12", "opponent": "X"})[0], 201)
        self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=sid,  # club-wide
                              body={"kind": "event", "title": "Picnic", "date": "2026-12-12"})[0], 201)
        home = body["pages"][0]["page_id"]
        for module, method, body_, extra in (
            (self.pages, "PUT", {"title": "x"}, {"page_id": home}),
            (self.publish, "POST", None, {}),
            (self.sites, "PUT", {"name": "x"}, {}),
            (self.players, "POST", {"team_id": team, "first_name": "x"}, {}),
            (self.teams, "PUT", {"description": "x"}, {"team_id": team}),
        ):
            status, _ = call(module, method, user=BOB, body=body_, site_id=sid, **extra)
            self.assertEqual(status, 403, (module.__name__, method))

    def test_roles_combine(self):
        sid, _ = self.create_club()
        call(self.staff, "POST", body={"email": BOB, "roles": ["coach", "content_editor"]}, site_id=sid)
        mine = call(self.teams, "POST", body={"name": "Mine", "coach_emails": [BOB]}, site_id=sid)[1]["team_id"]
        self.assertEqual(call(self.players, "POST", user=BOB, body={"team_id": mine, "first_name": "Kid"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.news, "POST", user=BOB, body={"title": "x", "date": "2026-12-01"}, site_id=sid)[0], 201)
        self.assertEqual(call(self.sites, "GET", user=BOB)[1][0]["roles"], ["content_editor", "coach"])
        # Only Coach-role staff can be assigned to teams, and losing the role unassigns them.
        call(self.staff, "POST", body={"email": CAROL, "roles": ["content_editor"]}, site_id=sid)
        self.assertEqual(call(self.teams, "PUT", body={"coach_emails": [CAROL]}, site_id=sid, team_id=mine)[0], 400)
        call(self.staff, "PUT", body={"roles": ["content_editor"]}, site_id=sid, email=BOB)
        team = next(t for t in call(self.sites, "GET", site_id=sid)[1]["teams"] if t["team_id"] == mine)
        self.assertEqual(team["coach_emails"], [])

    def test_staff_rows_from_before_roles_lists_still_work(self):
        sid, _ = self.create_club()
        self.tables["Staff"].put_item(Item={"site_id": sid, "email": BOB, "role": "admin"})
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[1]["roles"], ["admin"])
        self.assertEqual(call(self.publish, "POST", user=BOB, site_id=sid)[0], 200)
        # Counted as an admin, so ALICE can step down (not as a Club Manager).
        self.tables["Staff"].items[(sid, ALICE)]["roles"] = ["admin"]
        self.assertEqual(call(self.staff, "PUT", body={"roles": ["coach"]}, site_id=sid, email=ALICE)[0], 200)

    def test_a_club_always_keeps_one_admin(self):
        sid, _ = self.create_club()
        self.tables["Staff"].items[(sid, ALICE)]["roles"] = ["admin"]  # not its Club Manager, who can't be deleted
        self.assertEqual(call(self.staff, "PUT", body={"role": "coach"}, site_id=sid, email=ALICE)[0], 400)
        self.assertEqual(call(self.staff, "DELETE", site_id=sid, email=ALICE)[0], 400)
        self.add_staff(sid, BOB, "admin")
        self.assertEqual(call(self.staff, "DELETE", site_id=sid, email=ALICE)[0], 204)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[0], 404)

    def test_removing_staff_unassigns_their_teams(self):
        sid, _ = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        _, team = call(self.teams, "POST", body={"name": "JV", "coach_emails": [CAROL]}, site_id=sid)
        call(self.staff, "DELETE", site_id=sid, email=CAROL)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["teams"][0]["coach_emails"], [])

    # Seasons and teams

    def test_season_validation(self):
        sid, _ = self.create_club()
        bad = [
            {"name": "", "start_date": "2027-01-01", "end_date": "2027-02-01"},
            {"name": "S", "start_date": "2027-01-01"},
            {"name": "S", "start_date": "01/01/2027", "end_date": "2027-02-01"},
            {"name": "S", "start_date": "2027-03-01", "end_date": "2027-02-01"},
            {"name": "S", "start_date": "2027-01-01", "end_date": "2027-02-01",
             "registration_opens": "2026-12-01", "registration_closes": "2026-11-01"},
        ]
        for body in bad:
            self.assertEqual(call(self.seasons, "POST", body=body, site_id=sid)[0], 400, body)
        status, season = call(self.seasons, "POST", site_id=sid, body={
            "name": "Winter 2027", "start_date": "2027-01-01", "end_date": "2027-03-01",
            "registration_opens": "2026-12-10", "registration_closes": "2026-12-15"})
        self.assertEqual(status, 201)
        status, season = call(self.seasons, "PUT", body={"name": "Winter 27"}, site_id=sid, season_id=season["season_id"])
        self.assertEqual((status, season["name"], season["start_date"]), (200, "Winter 27", "2027-01-01"))

    def test_staff_profile(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.staff, "POST", site_id=sid, body={"email": BOB, "role": "coach", "show_on_site": True})[0], 400)
        status, member = call(self.staff, "POST", site_id=sid, body={
            "email": BOB, "role": "coach", "name": "Bob", "show_on_site": True, "title": " Head Coach ",
            "bio": "Hi", "phone": "555", "show_email": "yes", "evil": "x"})
        self.assertEqual(status, 201)
        self.assertEqual((member["title"], member["show_on_site"], member["show_email"]), ("Head Coach", True, False))
        self.assertNotIn("evil", member)
        status, member = call(self.staff, "PUT", site_id=sid, email=BOB, body={"show_email": True, "photo": "/x.png"})
        self.assertEqual((status, member["show_email"], member["bio"], member["roles"]), (200, True, "Hi", ["coach"]))
        self.assertEqual(call(self.staff, "PUT", site_id=sid, email=BOB, body={"name": ""})[0], 400)
        call(self.publish, "POST", site_id=sid)
        about = self.s3.objects["my-club/about/index.html"].decode()
        self.assertIn("Head Coach", about)
        self.assertIn(f"mailto:{BOB}", about)
        self.assertNotIn(ALICE, about)

    # Schedule

    def test_schedule_validation(self):
        sid, _ = self.create_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]
        ok = {"team_id": team["team_id"], "date": "2026-12-12", "opponent": "Rivals"}
        bad = [
            dict(ok, team_id="nope"),
            dict(ok, date="12/12/2026"),
            dict(ok, date="2026-02-30"),
            dict(ok, opponent=""),
            dict(ok, kind="scrimmage"),
            dict(ok, home_away="space"),
            dict(ok, our_score="1.5"),
            dict(ok, kind="event", title=""),
        ]
        for body in bad:
            self.assertEqual(call(self.schedule, "POST", body=body, site_id=sid)[0], 400, body)
        status, game = call(self.schedule, "POST", site_id=sid, body=dict(ok, time=" 18:00 ", evil="x"))
        self.assertEqual((status, game["time"], game["kind"], game["home_away"]), (201, "18:00", "game", "home"))
        self.assertNotIn("evil", game)
        status, game = call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"], body={"our_score": 50, "opponent_score": "48"})
        self.assertEqual((status, game["our_score"], game["opponent"]), (200, "50", "Rivals"))
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["schedule"], [game])
        # A team with games can't be deleted.
        status, body = call(self.teams, "DELETE", site_id=sid, team_id=team["team_id"])
        self.assertEqual(status, 400)
        self.assertIn("Varsity", body["error"])
        self.assertEqual(call(self.schedule, "DELETE", site_id=sid, game_id=game["game_id"])[0], 204)
        self.assertEqual(call(self.teams, "DELETE", site_id=sid, team_id=team["team_id"])[0], 204)

    def test_events(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        mine = call(self.teams, "POST", body={"name": "Mine", "coach_emails": [BOB]}, site_id=sid)[1]["team_id"]
        event = {"kind": "event", "title": "Picture day", "date": "2026-12-12"}
        bad = [
            dict(event, title=""),
            dict(event, end_date="2026-12-11"),
            dict(event, end_date="soon"),
            dict(event, link="javascript:alert(1)"),
            dict(event, link="www.example.com"),
        ]
        for body in bad:
            self.assertEqual(call(self.schedule, "POST", body=body, site_id=sid)[0], 400, body)
        # Club-wide (no team): admins only.
        status, club_wide = call(self.schedule, "POST", site_id=sid, body=dict(
            event, end_date="2026-12-13", details="Wear uniforms", link="https://x.com/form",
            opponent="ignored", our_score="9"))
        self.assertEqual((status, club_wide["team_id"], club_wide["end_date"]), (201, "", "2026-12-13"))
        self.assertEqual((club_wide["opponent"], club_wide["our_score"]), ("", ""))  # not event fields
        self.assertEqual(call(self.schedule, "POST", user=BOB, body=event, site_id=sid)[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"title": "x"}, site_id=sid, game_id=club_wide["game_id"])[0], 403)
        # Coaches can add events for their own teams.
        status, theirs = call(self.schedule, "POST", user=BOB, body=dict(event, team_id=mine), site_id=sid)
        self.assertEqual(status, 201)
        # A game needs a team, so a club-wide event can't just become one...
        status, body = call(self.schedule, "PUT", site_id=sid, game_id=club_wide["game_id"], body={"kind": "game", "opponent": "X"})
        self.assertEqual(status, 400)
        # ...and turning an event into a game drops the event-only fields.
        status, game = call(self.schedule, "PUT", site_id=sid, game_id=club_wide["game_id"],
                            body={"kind": "game", "opponent": "X", "team_id": mine})
        self.assertEqual((status, game["details"], game["link"], game["end_date"]), (200, "", "", ""))
        self.assertEqual(call(self.schedule, "POST", body={"kind": "practice", "date": "2026-12-12"}, site_id=sid)[0], 400)
        # Practices have a start and an end; other kinds drop end_time.
        status, practice = call(self.schedule, "POST", site_id=sid, body={
            "kind": "practice", "team_id": mine, "date": "2026-12-12", "time": "17:30", "end_time": " 19:00 "})
        self.assertEqual((status, practice["time"], practice["end_time"]), (201, "17:30", "19:00"))
        status, game = call(self.schedule, "PUT", site_id=sid, game_id=practice["game_id"], body={"kind": "game", "opponent": "X"})
        self.assertEqual((status, game["end_time"], game["time"]), (200, "", "17:30"))
        status, game = call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"],
                            body={"tags": [" League ", "league", "", "Playoffs"]})
        self.assertEqual((status, game["tags"], game["title"]), (200, ["League", "Playoffs"], ""))
        self.assertEqual(call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"], body={"tags": "League"})[0], 400)
        self.assertEqual(call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"], body={"tags": list("abcdefg")})[0], 400)
        for bad in ("5:30 PM", "24:00", "7:5", "TBA"):
            self.assertEqual(call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"], body={"time": bad})[0], 400, bad)
        self.assertEqual(call(self.schedule, "PUT", site_id=sid, game_id=game["game_id"], body={"time": ""})[0], 200)

    def test_locations(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        self.add_staff(sid, CAROL, "content_editor")
        self.assertEqual(call(self.locations, "POST", user=BOB, body={"name": "Gym"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.locations, "POST", body={"name": " "}, site_id=sid)[0], 400)
        status, gym = call(self.locations, "POST", user=CAROL, site_id=sid,
                           body={"name": " Main Gym ", "address": "1 Main St", "evil": "x"})
        self.assertEqual((status, gym["name"], gym["address"]), (201, "Main Gym", "1 Main St"))
        self.assertNotIn("evil", gym)
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        game = {"team_id": team, "date": "2026-12-12", "opponent": "X"}
        self.assertEqual(call(self.schedule, "POST", body=dict(game, location_id="nope"), site_id=sid)[0], 400)
        status, row = call(self.schedule, "POST", site_id=sid,
                           body=dict(game, location_id=gym["location_id"], location="Old text", address="Old"))
        self.assertEqual((status, row["location_id"], row["location"], row["address"]), (201, gym["location_id"], "", ""))
        # Renaming the venue changes what every game shows.
        call(self.locations, "PUT", body={"name": "Bulldog Arena"}, site_id=sid, location_id=gym["location_id"])
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"],
             body={"blocks": [{"id": "s", "type": "schedule", "props": {"show": "all", "layout": "table"}}]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        self.assertIn(">Bulldog Arena</a>", live)
        self.assertIn("query=1%20Main%20St", live)
        # In use: can't delete until no game points at it.
        self.assertEqual(call(self.locations, "DELETE", site_id=sid, location_id=gym["location_id"])[0], 400)
        call(self.schedule, "PUT", body={"location_id": ""}, site_id=sid, game_id=row["game_id"])
        self.assertEqual(call(self.locations, "DELETE", site_id=sid, location_id=gym["location_id"])[0], 204)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["locations"], [])

    def test_albums(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        self.add_staff(sid, CAROL, "content_editor")
        photo = {"src": "https://sites.example/uploads/a.jpg", "caption": " Tip-off "}
        self.assertEqual(call(self.albums, "POST", user=BOB, body={"title": "x"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.albums, "POST", body={"title": " "}, site_id=sid)[0], 400)
        self.assertEqual(call(self.albums, "POST", body={"title": "x", "date": "12/1"}, site_id=sid)[0], 400)
        for bad in ([{"src": "javascript:alert(1)"}], [{"src": ""}], ["https://x/a.jpg"], [photo] * 201, "x"):
            self.assertEqual(call(self.albums, "POST", body={"title": "x", "photos": bad}, site_id=sid)[0], 400)
        status, album = call(self.albums, "POST", user=CAROL, site_id=sid,
                             body={"title": " Opening Night ", "date": "2026-12-05", "photos": [photo, {"src": "https://x/b.jpg"}]})
        self.assertEqual((status, album["title"], album["photos"][0]["caption"]), (201, "Opening Night", "Tip-off"))
        self.assertEqual(album["photos"][1], {"src": "https://x/b.jpg", "caption": "", "type": "image", "preview": ""})
        self.assertEqual(call(self.albums, "POST", site_id=sid,
                              body={"title": "x", "photos": [{"src": "https://x/v.mp4", "preview": "javascript:x"}]})[0], 400)
        video = call(self.albums, "POST", site_id=sid, body={"title": "Video", "photos": [
            {"src": "https://x/v.mp4", "type": "video", "preview": "https://x/v.preview.jpg"}, {"src": "https://x/c.jpg", "type": "gif"}]})[1]
        self.assertEqual([(p["type"], p["preview"]) for p in video["photos"]], [("video", "https://x/v.preview.jpg"), ("image", "")])
        call(self.albums, "DELETE", site_id=sid, album_id=video["album_id"])
        aid = album["album_id"]
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["albums"], [album])

        # Stories, games, and events link to an album that exists.
        self.assertEqual(call(self.news, "POST", body={"title": "Recap", "date": "2026-12-06", "album_id": "nope"}, site_id=sid)[0], 400)
        post = call(self.news, "POST", body={"title": "Recap", "date": "2026-12-06", "album_id": aid}, site_id=sid)[1]
        self.assertEqual(post["album_id"], aid)
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        game = call(self.schedule, "POST", site_id=sid, body={"team_id": team, "date": "2026-12-05", "opponent": "X", "album_id": aid})[1]
        self.assertEqual(game["album_id"], aid)
        practice = call(self.schedule, "POST", site_id=sid, body={"kind": "practice", "team_id": team, "date": "2026-12-05", "album_id": aid})[1]
        self.assertEqual(practice["album_id"], "")  # practices don't carry albums

        self.at("2026-12-10")
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [
            {"id": "n", "type": "news", "props": {"layout": "cards", "moreUrl": "/news/"}},
            {"id": "s", "type": "schedule", "props": {"show": "all"}},
            {"id": "a", "type": "albums", "props": {"heading": "Photos"}},
        ]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        link = f'href="/my-club/photos/{aid}/">Photos (2)</a>'
        self.assertIn(f'<a class="sb-post-photos" {link}', live)
        self.assertIn(f'<a class="sb-game-link" {link}', live)
        self.assertIn(f'<a class="sb-album-card" href="/my-club/photos/{aid}/">', live)
        self.assertIn("Dec 5, 2026 · 2 photos", live)
        page = self.s3.objects[f"my-club/photos/{aid}/index.html"].decode()
        self.assertIn("<title>Opening Night | My Club</title>", page)
        self.assertIn('alt="Tip-off"', page)
        self.assertIn("<figcaption>Tip-off</figcaption>", page)

        # Linked albums can't be deleted; unlinked, the page goes too.
        self.assertEqual(call(self.albums, "DELETE", site_id=sid, album_id=aid)[0], 400)
        call(self.news, "PUT", body={"album_id": ""}, site_id=sid, post_id=post["post_id"])
        call(self.schedule, "PUT", body={"album_id": ""}, site_id=sid, game_id=game["game_id"])
        self.assertEqual(call(self.albums, "DELETE", user=CAROL, site_id=sid, album_id=aid)[0], 204)
        call(self.publish, "POST", site_id=sid)
        self.assertNotIn(f"my-club/photos/{aid}/index.html", self.s3.objects)
        self.assertIn("No photo albums yet.", self.s3.objects["my-club/index.html"].decode())

    def job_done(self, job, status="COMPLETE", app="site-builder"):
        """The EventBridge event MediaConvert sends when a job ends."""
        key = job["Settings"]["Inputs"][0]["FileInput"].rsplit("/", 1)[0] + "/" + job["UserMetadata"]["src"].rsplit("/", 1)[1].split(".")[0]
        detail = {"status": status, "userMetadata": dict(job["UserMetadata"], app=app)}
        if status == "COMPLETE":
            detail["outputGroupDetails"] = [
                {"outputDetails": [{"outputFilePaths": [f"{key}-web.mp4"]}]},
                {"outputDetails": [{"outputFilePaths": [f"{key}-still.0000001.jpg"]}]},
            ]
        else:
            detail["errorMessage"] = "Unsupported codec"
        return self.media.handler({"source": "aws.mediaconvert", "detail": detail}, None)

    def test_videos_are_converted_to_mp4(self):
        sid, _ = self.create_club()
        original = "https://sites.example/uploads/u/v1.mov"
        album_photos = [{"src": original, "type": "video"}, {"src": "https://elsewhere.example/v.mp4", "type": "video"},
                        {"src": "https://sites.example/uploads/u/p.jpg"}]
        # A refused save starts nothing.
        self.assertEqual(call(self.albums, "POST", site_id=sid, body={"title": "", "photos": album_photos})[0], 400)
        self.assertEqual(self.mediaconvert.jobs, [])

        album = call(self.albums, "POST", site_id=sid, body={"title": "Game", "photos": album_photos})[1]
        aid = album["album_id"]
        self.assertEqual(len(self.mediaconvert.jobs), 1)  # only our upload, only the video
        job = self.mediaconvert.jobs[0]
        self.assertEqual(job["Role"], "arn:aws:iam::1:role/mediaconvert")
        self.assertEqual(job["Settings"]["Inputs"][0]["FileInput"], "s3://bucket/uploads/u/v1.mov")
        self.assertEqual(job["UserMetadata"], {"app": "site-builder", "site_id": sid, "album_id": aid, "src": original})
        self.s3.objects["uploads/u/v1.mov"] = b"original"
        self.assertEqual([p.get("status") for p in album["photos"]], ["processing", None, None])

        # Converting videos stay off the site.
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [{"id": "a", "type": "album", "props": {"album": aid}}]})
        call(self.publish, "POST", site_id=sid)
        self.assertNotIn("v1.mov", self.s3.objects["my-club/index.html"].decode())

        # A stale editor resending the original doesn't start another job.
        resend = [{"src": original, "type": "video", "caption": "Dunk"}]
        album = call(self.albums, "PUT", site_id=sid, album_id=aid, body={"photos": resend})[1]
        self.assertEqual((len(self.mediaconvert.jobs), album["photos"][0]["status"]), (1, "processing"))

        self.assertEqual(self.job_done(job, app="someone-else"), {"ignored": True})
        self.lambda_client.invocations.clear()
        self.assertEqual(self.job_done(job), {"result": "converted"})
        album = call(self.sites, "GET", site_id=sid)[1]["albums"][0]
        video = {"src": "https://sites.example/uploads/u/v1-web.mp4", "caption": "Dunk", "type": "video",
                 "preview": "https://sites.example/uploads/u/v1-still.0000001.jpg"}
        self.assertEqual(album["photos"], [video])
        self.assertEqual(self.lambda_client.invocations[0][2], {"site_id": sid})  # refresh the live site
        self.assertNotIn("uploads/u/v1.mov", self.s3.objects)  # the original is deleted

        # The original sent again (stale tab) comes back as the MP4, and a
        # browser-made preview is kept over MediaConvert's still.
        album = call(self.albums, "PUT", site_id=sid, album_id=aid,
                     body={"photos": [dict(resend[0], preview="https://sites.example/uploads/u/v1.preview.jpg")]})[1]
        self.assertEqual((album["photos"][0]["src"], album["photos"][0]["preview"]),
                         (video["src"], "https://sites.example/uploads/u/v1.preview.jpg"))
        album = call(self.albums, "PUT", site_id=sid, album_id=aid, body={"photos": [video]})[1]
        self.assertEqual((len(self.mediaconvert.jobs), "status" in album["photos"][0]), (1, False))
        call(self.publish, "POST", site_id=sid)
        self.assertIn('<video src="https://sites.example/uploads/u/v1-web.mp4"', self.s3.objects["my-club/index.html"].decode())

        # Failures: the job errors, or can't start.
        bad = "https://sites.example/uploads/u/v2.mov"
        call(self.albums, "PUT", site_id=sid, album_id=aid, body={"photos": [video, {"src": bad, "type": "video"}]})
        self.s3.objects["uploads/u/v2.mov"] = b"original"
        self.assertEqual(self.job_done(self.mediaconvert.jobs[-1], status="ERROR"), {"result": "failed"})
        self.assertIn("uploads/u/v2.mov", self.s3.objects)  # kept when conversion fails
        album = call(self.albums, "PUT", site_id=sid, album_id=aid, body={"photos": [video, {"src": bad, "type": "video"}]})[1]
        self.assertEqual([p.get("status") for p in album["photos"]], [None, "failed"])
        self.mediaconvert.fail = True
        album = call(self.albums, "PUT", site_id=sid, album_id=aid,
                     body={"photos": [{"src": "https://sites.example/uploads/u/v3.mp4", "type": "video"}]})[1]
        self.assertEqual(album["photos"][0]["status"], "failed")
        # Conversions for videos no longer in the album are forgotten.
        self.assertEqual(list(album["conversions"]), ["https://sites.example/uploads/u/v3.mp4"])
        # A job finishing for a deleted album is harmless.
        call(self.albums, "DELETE", site_id=sid, album_id=aid)
        self.assertEqual(self.job_done(job), {"result": "album deleted"})

    def test_original_shown_by_another_album_is_kept(self):
        sid, _ = self.create_club()
        original = "https://sites.example/uploads/u/v1.mov"
        self.s3.objects["uploads/u/v1.mov"] = b"original"
        for title in ("One", "Two"):
            call(self.albums, "POST", site_id=sid, body={"title": title, "photos": [{"src": original, "type": "video"}]})
        first, second = self.mediaconvert.jobs
        self.assertEqual(self.job_done(first), {"result": "converted"})
        self.assertIn("uploads/u/v1.mov", self.s3.objects)  # the other album's job still needs it
        self.assertEqual(self.job_done(second), {"result": "converted"})
        self.assertNotIn("uploads/u/v1.mov", self.s3.objects)

    # Local-dev impersonation (Cognito custom auth triggers)

    def test_impersonation_needs_the_secret(self):
        trigger = load_handler("impersonate")

        def run(source, **request):
            return trigger.handler({"triggerSource": source, "request": request, "response": {}}, None)["response"]

        define = "DefineAuthChallenge_Authentication"
        self.assertEqual(run(define, session=[])["challengeName"], "CUSTOM_CHALLENGE")
        self.assertFalse(run(define, session=[])["issueTokens"])
        self.assertTrue(run(define, session=[], userNotFound=True)["failAuthentication"])
        passed = {"challengeName": "CUSTOM_CHALLENGE", "challengeResult": True}
        failed = {"challengeName": "CUSTOM_CHALLENGE", "challengeResult": False}
        self.assertTrue(run(define, session=[passed])["issueTokens"])
        # One wrong answer ends it; no second try, and no other route to tokens.
        for session in ([failed], [failed, passed], [{"challengeName": "SRP_A", "challengeResult": True}]):
            response = run(define, session=session)
            self.assertEqual((response["issueTokens"], response["failAuthentication"]), (False, True), session)
        created = run("CreateAuthChallenge_Authentication")
        self.assertTrue(created["publicChallengeParameters"])  # Cognito refuses an empty challenge
        self.assertNotIn("s3cret-value", json.dumps(created))  # the secret is never sent
        verify = "VerifyAuthChallengeResponse_Authentication"
        self.assertTrue(run(verify, challengeAnswer="s3cret-value")["answerCorrect"])
        for answer in ("", None, "s3cret", "S3CRET-VALUE"):
            self.assertFalse(run(verify, challengeAnswer=answer)["answerCorrect"], answer)

    # Families: Parents, Players, Team Parents

    def test_family_roles_come_from_club_data(self):
        sid, team, _, player = self.family_club()
        clubs = {u: call(self.sites, "GET", user=u)[1] for u in (DAN, FRAN, ERIN, KID, CAROL, "gran@example.com")}
        self.assertEqual([(c["site_id"], c["roles"], c["family_roles"]) for c in clubs[DAN]], [(sid, [], ["parent"])])
        self.assertNotIn("created_by", clubs[DAN][0])  # family get the club's public face only
        self.assertEqual(clubs[FRAN][0]["family_roles"], ["parent"])  # a contact who may sign in
        self.assertEqual(clubs["gran@example.com"], [])  # notified, but no sign-in
        self.assertEqual(clubs[ERIN][0]["family_roles"], ["parent"])
        self.assertTrue(clubs[ERIN][0]["team_parent"])
        self.assertFalse(clubs[DAN][0]["team_parent"])
        self.assertEqual(clubs[KID], [])  # 10 years old: needs a parent's approval
        self.assertEqual(clubs[CAROL], [])
        dan = next(f for f in call(self.sites, "GET", site_id=sid)[1]["families"] if f["parent"]["email"] == "Dan@Example.com")
        # Staff who are also family get both.
        contacts = dan["contacts"] + [{"name": "Al", "email": ALICE, "can_sign_in": True}]
        self.assertEqual(call(self.families, "PUT", body={"contacts": contacts}, site_id=sid, family_id=dan["family_id"])[0], 200)
        mine = call(self.sites, "GET")[1][0]
        self.assertEqual((mine["roles"], mine["family_roles"]), (["admin", "club_manager"], ["parent"]))
        # Taking away a contact's sign-in removes their access; a stale index row grants nothing.
        contacts[0]["can_sign_in"] = False
        call(self.families, "PUT", body={"contacts": contacts}, site_id=sid, family_id=dan["family_id"])
        self.assertEqual(call(self.sites, "GET", user=FRAN)[1], [])
        self.tables["Family"].put_item({"email": FRAN, "link": f"{sid}#family#{dan['family_id']}", "site_id": sid,
                                        "kind": "family", "ref_id": dan["family_id"]})
        self.assertEqual(call(self.sites, "GET", user=FRAN)[1], [])
        self.assertEqual(call(self.family, "GET", user=FRAN, site_id=sid)[0], 404)
        # Rows from before Families grant nothing.
        self.tables["Family"].put_item({"email": CAROL, "link": f"{sid}#parent#{player['player_id']}", "site_id": sid,
                                        "kind": "parent", "ref_id": player["player_id"]})
        self.assertEqual(call(self.sites, "GET", user=CAROL)[1], [])
        call(self.teams, "PUT", body={"team_parent_emails": []}, site_id=sid, team_id=team["team_id"])
        self.assertEqual(call(self.sites, "GET", user=ERIN)[1][0]["family_roles"], ["parent"])
        # Deleting the family removes its index rows (the stale one stays, granting nothing).
        self.assertEqual(call(self.families, "DELETE", site_id=sid, family_id=dan["family_id"])[0], 204)
        self.assertEqual(sorted(k[0] for k in self.tables["Family"].items if k[1].endswith(dan["family_id"])), [FRAN])
        self.assertEqual(call(self.sites, "GET", user=DAN)[1], [])

    def test_family_sign_in_switch_and_end_date(self):
        sid, _, _, player = self.family_club()
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        put = lambda body: call(self.families, "PUT", body=body, site_id=sid, family_id=dan["family_id"])
        self.assertEqual(put({"sign_in": "off"})[0], 200)
        for user in (DAN, FRAN):
            self.assertEqual(call(self.sites, "GET", user=user)[1], [])
            self.assertEqual(call(self.family, "GET", user=user, site_id=sid)[0], 404)
        put({"sign_in": "on", "access_until": "2000-01-01"})  # ended
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[0], 404)
        put({"access_until": "2999-12-31"})
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[0], 200)
        self.assertEqual(put({"access_until": "12/31/2999"})[0], 400)
        self.assertEqual(self.tables["Families"].items[(sid, dan["family_id"])]["access_until"], "2999-12-31")

    def test_a_parent_heads_one_family_contacts_may_be_in_several(self):
        sid, _, _, _ = self.family_club()
        status, out = call(self.families, "POST", site_id=sid, body={"parent": {"email": "DAN@example.com"}})
        self.assertEqual(status, 400, out)
        self.assertIn("already the parent of another family", out["error"])
        # Fran (Dan's contact) is also another family's contact, and Dan a
        # contact there too; she then signs in to both.
        cousins = self.add_family(sid, {"name": "Cousin", "email": "cousin@example.com"},
                                  contacts=[{"name": "Fran", "email": FRAN, "can_sign_in": True},
                                            {"name": "Dan", "email": "dan@example.com"}])
        status, mine = call(self.family, "GET", user=FRAN, site_id=sid)
        self.assertEqual(status, 200, mine)
        self.assertIn(cousins["family_id"], {f["family_id"] for f in mine["families"]})
        self.assertEqual(len(mine["families"]), 2)
        # Re-saving a family keeps its own parent.
        status, out = call(self.families, "PUT", site_id=sid, family_id=cousins["family_id"],
                           body={"parent": {"name": "Cousin B", "email": "cousin@example.com"}})
        self.assertEqual(status, 200, out)

    def test_families_saved_with_children_still_link_and_convert_on_save(self):
        sid, team, _, player = self.family_club()
        pid = player["player_id"]
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        del dan["player_ids"]
        dan["children"] = [{"child_id": "c1", "first_name": "Sam", "player_ids": [pid]}, {"child_id": "c2", "first_name": "Baby", "player_ids": []}]
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[1]["families"][0]["player_ids"], [pid])
        self.assertEqual([g["name"] for g in call(self.sites, "GET", site_id=sid)[1]["players"][0]["guardians"]][:1], ["Dan Lee"])
        status, fam = call(self.families, "PUT", body={"sign_in": "on"}, site_id=sid, family_id=dan["family_id"])
        self.assertEqual((status, fam["player_ids"], "children" in fam), (200, [pid], False))

    def test_children_are_edited_as_player_rows(self):
        sid, team, other, player = self.family_club()
        pid = player["player_id"]
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        sam = {"player_id": pid, "first_name": "Sam", "last_name": "Lee", "birth_date": "2016-05-01", "email": KID,
               "phone": "555-1000", "team_id": team["team_id"]}
        # Edit Sam (new email, which drops a parent's approval), add him on a
        # second team, add a new child, and pick up Jo by name on U12.
        self.tables["Players"].items[(sid, pid)]["sign_in_allowed"] = True
        status, fam = call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": [
            dict(sam, email="sam@example.com"),
            dict(sam, player_id="", email="sam@example.com", team_id=other["team_id"]),
            {"first_name": "Ava", "last_name": "Lee", "team_id": other["team_id"]},
            {"first_name": "jo", "team_id": team["team_id"]},
        ]})
        self.assertEqual(status, 200, fam)
        rows = [self.tables["Players"].items[(sid, i)] for i in fam["player_ids"]]
        self.assertEqual([(r["first_name"], r["team_id"]) for r in rows],
                         [("Sam", team["team_id"]), ("Sam", other["team_id"]), ("Ava", other["team_id"]), ("jo", team["team_id"])])
        self.assertEqual((rows[0]["player_id"], rows[0]["email"], rows[0]["sign_in_allowed"]), (pid, "sam@example.com", False))
        jo = next(p for p in self.tables["Players"].items.values() if p["first_name"] == "jo")
        self.assertEqual(len([p for p in self.tables["Players"].items.values() if p["first_name"].lower() == "jo"]), 1)
        self.assertEqual(rows[3]["player_id"], jo["player_id"])
        self.assertEqual(len(fam["players"]), 4)
        self.assertEqual(rows[1]["number"], "")  # a full player row
        self.assertEqual((rows[0]["birth_date_public"], rows[2]["birth_date_public"]), (False, False))
        status, fam = call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": [
            dict(sam, email="sam@example.com", birth_date_public=True, hide_contact="yes")]})
        self.assertTrue(self.tables["Players"].items[(sid, pid)]["birth_date_public"])
        self.assertFalse(self.tables["Players"].items[(sid, pid)]["hide_contact"])
        call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": [
            dict(sam, email="sam@example.com", birth_date_public=True, hide_contact=True)]})
        self.assertTrue(self.tables["Players"].items[(sid, pid)]["hide_contact"])
        # The new email signs in as the player; the old one doesn't.
        links = {(k[0], v.get("kind")) for k, v in self.tables["Family"].items.items()}
        self.assertIn(("sam@example.com", "player"), links)
        self.assertNotIn((KID, "player"), links)
        # No team: a player row on no roster, not matched to a same-named
        # player; admins edit it in Players too, coaches can't.
        status, fam = call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": [
            dict(sam, email="sam@example.com"), {"first_name": "Jo", "team_id": ""}]})
        self.assertEqual(status, 200, fam)
        baby = self.tables["Players"].items[(sid, fam["player_ids"][1])]
        self.assertEqual((baby["team_id"], baby["player_id"] != jo["player_id"]), ("", True))
        self.assertEqual(call(self.players, "PUT", site_id=sid, player_id=baby["player_id"], body={"first_name": "Jo B"})[0], 200)
        self.assertEqual(call(self.players, "PUT", user=BOB, site_id=sid, player_id=baby["player_id"], body={"first_name": "X"})[0], 403)
        self.assertEqual(call(self.players, "POST", site_id=sid, body={"first_name": "Z", "team_id": ""})[0], 400)
        # Unchanged children aren't rewritten; taking one out keeps the player.
        status, fam = call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": [dict(sam, email="sam@example.com")]})
        self.assertEqual((status, fam["player_ids"], fam["players"]), (200, [pid], []))
        self.assertIn((sid, jo["player_id"]), self.tables["Players"].items)
        bad = [
            [{"first_name": "", "team_id": team["team_id"]}],
            [{"first_name": "X", "team_id": "nope"}],
            [{"first_name": "X", "team_id": team["team_id"], "birth_date": "1/2/2015"}],
            [{"first_name": "X", "team_id": team["team_id"], "email": "bad"}],
            [sam, sam],
            [{"first_name": str(i), "team_id": team["team_id"]} for i in range(21)],
            "Sam",
        ]
        for children in bad:
            status, out = call(self.families, "PUT", site_id=sid, family_id=dan["family_id"], body={"children": children})
            self.assertEqual(status, 400, (children, out))

    def test_family_validation(self):
        sid, team, _, player = self.family_club()
        base = {"parent": {"name": "P", "email": "p@x.com"}}
        bad = [
            {"parent": {"name": ""}},
            {"parent": "Mom"},
            dict(base, parent={"name": "P", "email": "bad"}),
            dict(base, contacts=[{"name": "C", "can_sign_in": True}]),  # signing in needs an email
            dict(base, contacts=[{"name": "C", "email": "P@X.com"}]),  # same email twice
            dict(base, contacts=[{"name": str(i)} for i in range(7)]),
            dict(base, player_ids=[str(i) for i in range(21)]),
            dict(base, player_ids="p1"),
            dict(base, access_until="soon"),
        ]
        for body in bad:
            self.assertEqual(call(self.families, "POST", body=body, site_id=sid)[0], 400, body)
        status, fam = call(self.families, "POST", site_id=sid, body=dict(
            base, sign_in="maybe", evil=1,
            parent=dict(base["parent"], hide_contact=True),
            contacts=[{"name": " Gran ", "notify": "yes", "can_sign_in": False, "hide_contact": "yes", "evil": 1}, {}],
            player_ids=[player["player_id"], "not-a-player", player["player_id"]]))
        self.assertEqual(status, 201, fam)
        self.assertEqual(fam["sign_in"], "on")
        self.assertNotIn("evil", fam)
        self.assertEqual(fam["contacts"], [{"name": "Gran", "relationship": "", "email": "", "phone": "", "notify": False,
                                            "can_sign_in": False, "hide_contact": False}])
        self.assertTrue(fam["parent"]["hide_contact"])
        self.assertEqual(fam["player_ids"], [player["player_id"]])  # this club's players, once each
        # Admins only; staff in other roles can't, and outsiders get 404.
        self.assertEqual(call(self.families, "PUT", user=BOB, body={"sign_in": "off"}, site_id=sid, family_id=fam["family_id"])[0], 403)
        self.assertEqual(call(self.families, "PUT", user=CAROL, body={"sign_in": "off"}, site_id=sid, family_id=fam["family_id"])[0], 404)
        self.assertEqual(call(self.families, "PUT", body={}, site_id=sid, family_id="nope")[0], 404)
        # Team parents must be in one of the team's families.
        self.assertEqual(call(self.teams, "PUT", body={"team_parent_emails": [ERIN, "p@x.com"]}, site_id=sid, team_id=team["team_id"])[0], 200)

    def test_parents_see_and_edit_their_own_children(self):
        sid, team, other, player = self.family_club()
        pid = player["player_id"]
        call(self.schedule, "POST", body={"team_id": team["team_id"], "date": "2027-01-01", "opponent": "Hawks"}, site_id=sid)
        call(self.schedule, "POST", body={"team_id": other["team_id"], "date": "2027-01-02", "opponent": "Owls"}, site_id=sid)
        call(self.schedule, "POST", body={"kind": "event", "title": "Picnic", "team_id": "", "date": "2027-01-03"}, site_id=sid)
        for user in (DAN, FRAN):
            status, view = call(self.family, "GET", user=user, site_id=sid)
            self.assertEqual((status, view["roles"]), (200, ["parent"]))
            self.assertEqual([c["first_name"] for c in view["children"]], ["Sam"])
            # The family record: its children (player rows) and contacts.
            fam = view["families"][0]
            self.assertEqual(fam["player_ids"], [pid])
            self.assertEqual([c["phone"] for c in fam["contacts"]], ["555-3000", "555-4000"])
            self.assertNotIn("updated_by", fam)
        self.assertTrue(view["children"][0]["needs_approval"])
        self.assertNotIn("guardians", view["children"][0])
        self.assertEqual([t["name"] for t in view["teams"]], ["U12"])
        self.assertEqual(sorted(g.get("opponent") or g.get("title") for g in view["schedule"]), ["Hawks", "Picnic"])
        self.assertEqual((view["me"], view["rosters"]), ([], {}))
        self.assertEqual(call(self.family, "GET", user=CAROL, site_id=sid)[0], 404)

        # The child: phone, the player's email, and the sign-in approval.
        status, child = call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={
            "phone": "555-9999", "first_name": "Hacked", "birth_date": "2000-01-01", "sign_in_allowed": True})
        self.assertEqual(status, 200, child)
        saved = self.tables["Players"].items[(sid, pid)]
        self.assertEqual((saved["phone"], saved["first_name"], saved["birth_date"]), ("555-9999", "Sam", "2016-05-01"))
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"email": "nope"})[0], 400)
        # Each person edits their own entry (the original parent also those who
        # don't sign in); edits preserve sign-in rights and family membership.
        fid = fam["family_id"]
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=sid, family_id=fid, body={"parent": {"phone": "1"}})[0], 403)
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid,
                              body={"contacts": [{"phone": "1"}, {}]})[0], 403)  # Fran signs in: hers to change
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=sid, player_id=pid, body={"phone": "1"})[0], 403)  # kids: Dan's
        status, fam = call(self.family, "PUT", user=FRAN, site_id=sid, family_id=fid, body={
            "contacts": [{"phone": "555-0002", "can_sign_in": False}, {}], "player_ids": [], "sign_in": "off"})
        self.assertEqual(status, 200, fam)
        status, fam = call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid, body={
            "parent": {"phone": "555-0001", "email": "evil@x.com"}, "family_revision": fam["family_revision"]})
        self.assertEqual(status, 200, fam)
        saved = self.tables["Families"].items[(sid, fid)]
        self.assertEqual((saved["parent"]["phone"], saved["parent"]["email"]), ("555-0001", "Dan@Example.com"))
        self.assertEqual([(c["phone"], c["can_sign_in"]) for c in saved["contacts"]], [("555-0002", True), ("555-4000", False)])
        self.assertEqual((saved["player_ids"], saved["sign_in"]), ([pid], "on"))
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid, body={"contacts": [{}]})[0], 400)
        # Not their child, not their family.
        others = [p for p in self.tables["Players"].items.values() if p["first_name"] == "Other"]
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, player_id=others[0]["player_id"], body={"phone": "1"})[0], 404)
        self.assertEqual(call(self.family, "PUT", user=ERIN, site_id=sid, player_id=pid, body={"phone": "1"})[0], 404)
        self.assertEqual(call(self.family, "PUT", user=ERIN, site_id=sid, family_id=fid, body={"parent": {"phone": "1"}})[0], 404)

    def test_parent_directory_scope_and_edits(self):
        sid, team, other, child = self.family_club()
        pid = child["player_id"]
        fields = {"number": "00", "position": "Guard", "grade": "6", "height": "60 in", "weight": "90"}
        status, saved = call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body=dict(fields, team_id=other["team_id"]))
        self.assertEqual(status, 200)
        self.assertEqual({k: saved[k] for k in fields}, fields)
        self.assertEqual(saved["team_id"], team["team_id"])
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"grade": "abc"})[0], 400)
        fam = call(self.family, "GET", user=DAN, site_id=sid)[1]["families"][0]
        status, saved = call(self.family, "PUT", user=DAN, site_id=sid, family_id=fam["family_id"], body={
            "parent": {"name": "Danny", "contact_email": "contact@example.org"},
            "contacts": [{}, {"relationship": "Grandparent"}]})
        self.assertEqual(status, 200)
        call(self.family, "PUT", user=FRAN, site_id=sid, family_id=fam["family_id"], body={"contacts": [{"hide_contact": True}, {}]})
        self.assertEqual(saved["parent"]["email"], "Dan@Example.com")
        stale = {"family_revision": fam["family_revision"], "contacts": fam["contacts"]}
        for module, user in ((self.family, DAN), (self.families, ALICE)):
            self.assertEqual(call(module, "PUT", user=user, site_id=sid, family_id=fam["family_id"], body=stale)[0], 409)
        self.assertEqual(call(self.family, "GET", user="contact@example.org", site_id=sid)[0], 404)
        self.assertEqual(call(self.teams, "PUT", site_id=sid, team_id=team["team_id"],
                              body={"team_parent_emails": ["contact@example.org"]})[0], 400)
        view = call(self.family, "GET", user=ERIN, site_id=sid)[1]
        self.assertEqual([p["player_id"] for p in view["teammates"]], [pid])
        sam = view["teammates"][0]
        self.assertFalse({"birth_date", "phone", "email", "sign_in_allowed"} & sam.keys())
        self.assertEqual([g["email"] for g in sam["guardians"]], ["contact@example.org", "gran@example.com"])
        coach = call(self.sites, "GET", user=BOB, site_id=sid)[1]
        profile = next(p for p in coach["players"] if p["player_id"] == pid)
        self.assertEqual(profile["email"], KID)
        self.assertIn(FRAN, [g["email"] for g in profile["guardians"]])
        self.assertEqual([g["email"] for g in next(p for p in view["rosters"][team["team_id"]] if p["player_id"] == pid)["guardians"]],
                         ["contact@example.org"])
        self.assertEqual(call(self.files, "GET", user=ERIN, site_id=sid, player_id=pid)[0], 404)
        self.assertEqual(call(self.family, "PUT", user=ERIN, site_id=sid, player_id=pid, body=fields)[0], 404)

    def test_parents_add_and_remove_contacts_and_children(self):
        sid, team, _, child = self.family_club()
        fam = call(self.family, "GET", user=DAN, site_id=sid)[1]["families"][0]
        fid = fam["family_id"]

        def put(body, user=DAN):
            return call(self.family, "PUT", user=user, site_id=sid, family_id=fid, body=body)

        bad = [
            {"add_contacts": [{}]},
            {"add_contacts": [{"name": "Al", "email": "not-an-email"}]},
            {"add_contacts": [{"name": "Al", "email": FRAN}]},  # already in the family
            {"add_contacts": [{"name": str(i)} for i in range(5)]},  # 2 + 5 > 6
            {"remove_contacts": [2]},
            {"remove_contacts": ["0"]},
            {"add_children": [{"first_name": "Ava"}]},  # birth date needed
            {"add_children": [{"first_name": "Sam", "last_name": "Lee", "birth_date": "2016-05-01"}]},  # already theirs
        ]
        for body in bad:
            self.assertEqual(put(body)[0], 400, body)
        # Only the original parent adds and removes people (FRAN, a sign-in
        # contact, can't); DAN removes Gran and adds an uncle, who can sign in.
        self.assertEqual(put({"remove_contacts": [1]}, user=FRAN)[0], 403)
        self.assertEqual(put({"add_contacts": [{"name": "X"}]}, user=FRAN)[0], 403)
        status, saved = put({"remove_contacts": [1], "add_children": [
            {"first_name": "Ava", "last_name": "Lee", "birth_date": "2018-03-02"}],
            "add_contacts": [{"name": "Uncle Al", "relationship": "Other", "email": "al@example.com", "phone": "555"}]})
        self.assertEqual(status, 200, saved)
        self.assertEqual([c["name"] for c in saved["contacts"]], ["Fran Lee", "Uncle Al"])
        self.assertEqual((saved["contacts"][1]["can_sign_in"], saved["contacts"][1]["notify"]), (True, True))
        ava = saved["added_children"][0]
        row = self.tables["Players"].items[(sid, ava["player_id"])]
        self.assertEqual((row["team_id"], row["birth_date"], ava["needs_approval"]), ("", "2018-03-02", True))
        self.assertEqual(saved["player_ids"], [child["player_id"], ava["player_id"]])
        self.assertEqual(call(self.family, "GET", user="al@example.com", site_id=sid)[0], 200)
        self.assertEqual(len(call(self.family, "GET", user=DAN, site_id=sid)[1]["children"]), 2)
        # Removing a sign-in contact ends their access to this family only.
        self.assertEqual(put({"remove_contacts": [1]})[0], 200)
        self.assertEqual(call(self.family, "GET", user="al@example.com", site_id=sid)[0], 404)
        # Sign-in emails on file and the family's sign-in settings stay admins'.
        status, saved = put({"parent": {"email": "new@example.com"}, "sign_in": "off"})
        status, saved = put({"contacts": [{"email": "x@example.com", "can_sign_in": False}],
                             "family_revision": saved["family_revision"]}, user=FRAN)
        self.assertEqual(status, 200, saved)
        self.assertEqual((saved["parent"]["email"], saved["contacts"][0]["email"], saved["contacts"][0]["can_sign_in"]),
                         ("Dan@Example.com", FRAN, True))
        self.assertEqual(call(self.family, "GET", user=FRAN, site_id=sid)[0], 200)
        log = call(self.files, "GET", site_id=sid, family_id=fid)[1]["log"]
        self.assertTrue(any(e["action"] == "family_updated" and e["email"] == DAN and "contacts" in e["fields"] for e in log))
        # A contact can remove themselves.
        self.assertEqual(put({"remove_contacts": [0]}, user=FRAN)[0], 200)
        self.assertEqual(call(self.family, "GET", user=FRAN, site_id=sid)[0], 404)

    def test_player_activity_and_audit_failure(self):
        sid, _, _, child = self.family_club()
        pid = child["player_id"]
        self.assertEqual(call(self.players, "PUT", site_id=sid, player_id=pid, body={"phone": "555-4567"})[0], 200)
        doc = self.add_file(sid, pid)
        self.assertEqual(call(self.files, "PUT", site_id=sid, player_id=pid, file_id=doc["file_id"], body={"name": "Form"})[0], 200)
        log = call(self.files, "GET", site_id=sid, player_id=pid)[1]["log"]
        update = next(e for e in log if e["action"] == "player_updated")
        self.assertEqual((update["email"], update["fields"]), (ALICE, ["phone"]))
        self.assertNotIn("555-4567", str(update))
        self.assertTrue(any(e["action"] == "renamed" and e["email"] == ALICE for e in log))

        def fail(**kwargs):
            raise ClientError("ProvisionedThroughputExceededException")

        self.tables["FileLog"].put_item = fail
        self.assertEqual(call(self.players, "PUT", site_id=sid, player_id=pid, body={"phone": "changed"})[0], 409)
        self.assertEqual(self.tables["Players"].items[(sid, pid)]["phone"], "555-4567")

    def test_young_players_sign_in_once_a_parent_approves(self):
        sid, team, _, player = self.family_club()
        pid = player["player_id"]
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 404)
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=sid, player_id=pid, body={"sign_in_allowed": True})[0], 403)
        call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"sign_in_allowed": True})
        status, view = call(self.family, "GET", user=KID, site_id=sid)
        self.assertEqual((status, view["roles"], view["me"][0]["first_name"]), (200, ["player"], "Sam"))
        self.assertNotIn("guardians", view["me"][0])
        self.assertEqual(call(self.sites, "GET", user=KID)[1][0]["family_roles"], ["player"])
        # Self-service contact edits leave sign-in and approval untouched.
        photo = call(self.uploads, "POST", user=KID, body={"content_type": "image/jpeg", "site_id": sid})[1]["url"]
        fields = {"phone": "1", "number": "00", "contact_email": "player@example.org", "photo": photo}
        status, saved = call(self.family, "PUT", user=KID, site_id=sid, player_id=pid, body=fields)
        self.assertEqual(status, 200, saved)
        self.assertEqual({k: saved[k] for k in fields}, fields)
        self.assertNotIn("sign_in_allowed", saved)
        self.assertEqual(saved["email"], KID)
        for body in ({"sign_in_allowed": False}, {"email": CAROL}, {"team_id": ""}, {"birth_date_public": True}):
            self.assertEqual(call(self.family, "PUT", user=KID, site_id=sid, player_id=pid, body=body)[0], 403)
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 200)
        self.assertEqual(call(self.family, "GET", user="player@example.org", site_id=sid)[0], 404)
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"photo": photo})[0], 400)
        parent_photo = call(self.uploads, "POST", user=DAN, body={"content_type": "image/png", "site_id": sid})[1]["url"]
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"photo": parent_photo})[0], 200)
        self.assertEqual(call(self.family, "PUT", user=KID, site_id=sid, player_id=pid, body={"photo": ""})[0], 200)
        # Changing the sign-in address requires new approval.
        call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"email": "sam2@example.com"})
        self.assertEqual(call(self.family, "GET", user="sam2@example.com", site_id=sid)[0], 404)
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 404)
        # An admin changing the email resets it too; 13 and older need no approval.
        call(self.family, "PUT", user=DAN, site_id=sid, player_id=pid, body={"sign_in_allowed": True})
        call(self.players, "PUT", site_id=sid, player_id=pid, body={"email": KID})
        self.assertFalse(self.tables["Players"].items[(sid, pid)]["sign_in_allowed"])
        call(self.players, "PUT", site_id=sid, player_id=pid, body={"birth_date": "2010-01-01"})
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 200)
        # No birth date counts as under 13.
        call(self.players, "PUT", site_id=sid, player_id=pid, body={"birth_date": ""})
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 404)

    def test_team_parents_see_contacts_and_manage_only_their_events(self):
        sid, team, other, _ = self.family_club()
        status, view = call(self.family, "GET", user=ERIN, site_id=sid)
        self.assertEqual((status, view["roles"], [c["first_name"] for c in view["children"]]), (200, ["parent"], ["Jo"]))
        self.assertTrue(view["teams"][0]["team_parent"])
        roster = view["rosters"][team["team_id"]]
        sam = next(p for p in roster if p["first_name"] == "Sam")
        self.assertEqual(sorted(p["first_name"] for p in roster), ["Jo", "Sam"])
        self.assertEqual([g["phone"] for g in sam["guardians"]], ["555-2000", "555-3000"])
        self.assertNotIn("birth_date", sam)
        self.assertNotIn(other["team_id"], view["rosters"])

        event_body = {"kind": "event", "title": "Team dinner", "date": "2027-02-01", "team_id": team["team_id"]}
        status, dinner = call(self.schedule, "POST", user=ERIN, body=event_body, site_id=sid)
        self.assertEqual(status, 201, dinner)
        self.assertEqual(call(self.schedule, "PUT", user=ERIN, body={"title": "Team BBQ"}, site_id=sid, game_id=dinner["game_id"])[0], 200)
        # Not games, not other teams, not club-wide, not turning it into a game.
        game = {"team_id": team["team_id"], "date": "2027-02-02", "opponent": "Hawks"}
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=game, site_id=sid)[0], 403)
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=dict(event_body, team_id=other["team_id"]), site_id=sid)[0], 403)
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=dict(event_body, team_id=""), site_id=sid)[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=ERIN, body={"kind": "game", "opponent": "X"}, site_id=sid,
                              game_id=dinner["game_id"])[0], 403)
        real_game = call(self.schedule, "POST", body=game, site_id=sid)[1]
        self.assertEqual(call(self.schedule, "DELETE", user=ERIN, site_id=sid, game_id=real_game["game_id"])[0], 403)
        self.assertEqual(call(self.schedule, "DELETE", user=ERIN, site_id=sid, game_id=dinner["game_id"])[0], 204)
        # Parents aren't team parents.
        self.assertEqual(call(self.schedule, "POST", user=DAN, body=event_body, site_id=sid)[0], 404)

    def test_parents_screen_can_assign_multiple_teams_and_remove_one(self):
        sid, team, other, player = self.family_club()
        first, second = team["team_id"], other["team_id"]
        family = call(self.family, "GET", site_id=sid, user=DAN)[1]["families"][0]
        fid = family["family_id"]

        def assign(changes, email=DAN, user=ALICE):
            return call(self.families, "PUT", site_id=sid, family_id=fid, user=user,
                        body={"team_parent": {"email": email, "changes": changes}})

        both = {first: True, second: True}
        self.assertEqual(assign(both)[0], 400)  # Only one linked team so far.
        self.assertEqual(assign({first: True}, user=BOB)[0], 403)
        self.assertEqual(assign({first: True}, email="gran@example.com")[0], 400)
        sibling = call(self.players, "POST", site_id=sid, body={"team_id": second, "first_name": "Sibling"})[1]
        call(self.families, "PUT", site_id=sid, family_id=fid, body={"player_ids": [player["player_id"], sibling["player_id"]]})
        status, result = assign(both)
        self.assertEqual(status, 200, result)
        self.assertEqual([t["team_parent_emails"] for t in result["teams"]], [[DAN, ERIN], [DAN]])
        self.assertEqual(assign(both)[0], 409)
        self.assertEqual(set(call(self.family, "GET", site_id=sid, user=DAN)[1]["rosters"]), {first, second})
        self.assertEqual(assign({first: False})[0], 200)
        self.assertEqual(self.tables["Teams"].items[(sid, first)]["team_parent_emails"], [ERIN])
        self.assertNotIn((DAN, f"{sid}#team_parent#{first}"), self.tables["Family"].items)
        self.assertIn((DAN, f"{sid}#team_parent#{second}"), self.tables["Family"].items)
        self.assertEqual(set(call(self.family, "GET", site_id=sid, user=DAN)[1]["rosters"]), {second})
        log = call(self.files, "GET", site_id=sid, family_id=fid)[1]["log"]
        self.assertEqual([e["email"] for e in log if e["action"] == "team_parent_updated"], [ALICE, ALICE])
        self.assertEqual(assign({first: True}, email=FRAN)[0], 200)
        self.assertTrue(call(self.sites, "GET", user=FRAN)[1][0]["team_parent"])
        self.set_access(sid, DAN, True)
        self.assertEqual(assign({first: True})[0], 400)
        self.assertEqual(assign({second: False})[0], 200)

    def test_save_family_and_team_assignment_together(self):
        sid, team, other, player = self.family_club()
        fam = call(self.family, "GET", site_id=sid, user=DAN)[1]["families"][0]
        fid = fam["family_id"]
        parent = dict(fam["parent"], phone="555-8080")
        body = {"parent": parent, "family_revision": fam["family_revision"],
                "children": [player, {"first_name": "Sam", "team_id": other["team_id"]}],
                "team_parent": {"email": DAN, "changes": {team["team_id"]: True, other["team_id"]: True}}}
        status, saved = call(self.families, "PUT", site_id=sid, family_id=fid, body=body)
        self.assertEqual(status, 200, saved)
        self.assertEqual(len(saved["player_ids"]), 2)
        self.assertEqual(saved["parent"]["phone"], parent["phone"])
        self.assertEqual(len(saved["teams"]), 2)
        self.assertEqual(len(call(self.family, "GET", site_id=sid, user=DAN)[1]["rosters"]), 2)
        self.assertEqual(call(self.families, "PUT", site_id=sid, family_id=fid, body=body)[0], 409)

    def test_parent_assignment_rolls_back_if_log_fails(self):
        sid, team, _, _ = self.family_club()
        tid = team["team_id"]
        fid = call(self.family, "GET", site_id=sid, user=DAN)[1]["families"][0]["family_id"]

        original = self.tables["Families"].items[(sid, fid)]
        put = self.tables["FileLog"].put_item

        def fail(**kwargs):
            if kwargs["Item"]["action"] == "team_parent_updated":
                raise ClientError("ProvisionedThroughputExceededException")
            put(**kwargs)

        self.tables["FileLog"].put_item = fail
        status, _ = call(self.families, "PUT", site_id=sid, family_id=fid,
                         body={"parent": dict(original["parent"], phone="555-9876"),
                               "team_parent": {"email": DAN, "changes": {tid: True}}})
        self.assertEqual(self.tables["Families"].items[(sid, fid)], original)
        self.assertEqual(status, 409)
        self.assertEqual(self.tables["Teams"].items[(sid, tid)]["team_parent_emails"], [ERIN])
        self.assertNotIn((DAN, f"{sid}#team_parent#{tid}"), self.tables["Family"].items)

    def test_team_parent_emails_are_admin_only(self):
        sid, team, _, _ = self.family_club()
        tid = team["team_id"]
        self.assertEqual(call(self.teams, "PUT", body={"team_parent_emails": ["bad"]}, site_id=sid, team_id=tid)[0], 400)
        self.assertEqual(call(self.teams, "PUT", body={"team_parent_emails": [f"p{i}@x.com" for i in range(7)]}, site_id=sid, team_id=tid)[0], 400)
        # Only parents of the team's own players; DAN is one, x@y.com is on another team.
        self.assertEqual(call(self.teams, "PUT", body={"team_parent_emails": [ERIN, "x@y.com"]}, site_id=sid, team_id=tid)[0], 400)
        self.assertEqual(call(self.teams, "PUT", body={"team_parent_emails": [ERIN, DAN]}, site_id=sid, team_id=tid)[1]["team_parent_emails"],
                         [DAN, ERIN])
        self.assertEqual(call(self.teams, "POST", body={"name": "New", "team_parent_emails": [DAN]}, site_id=sid)[0], 400)
        # The stored flag stops granting access as soon as the child leaves.
        jo = next(p for p in self.tables["Players"].items.values() if p["first_name"] == "Jo")
        call(self.players, "DELETE", site_id=sid, player_id=jo["player_id"])
        self.assertEqual(call(self.teams, "PUT", body={"name": "U12 Elite"}, site_id=sid, team_id=tid)[0], 200)
        self.assertEqual(self.tables["Teams"].items[(sid, tid)]["team_parent_emails"], [DAN, ERIN])
        call(self.teams, "PUT", user=BOB, body={"team_parent_emails": [DAN]}, site_id=sid, team_id=tid)
        self.assertEqual(self.tables["Teams"].items[(sid, tid)]["team_parent_emails"], [DAN, ERIN])  # coaches can't change them

        self.assertFalse(call(self.sites, "GET", user=ERIN)[1][0]["team_parent"])
        self.assertEqual(call(self.family, "GET", user=ERIN, site_id=sid)[1]["rosters"], {})
        self.assertEqual(call(self.schedule, "POST", user=ERIN, site_id=sid, body={})[0], 404)

    def test_team_flag_requires_active_parent_and_ignores_legacy_index(self):
        sid, team, _, _ = self.family_club()
        tid = team["team_id"]
        self.tables["Family"].put_item({"email": ERIN, "link": f"{sid}#team_parent#{tid}",
                                      "site_id": sid, "kind": "team_parent", "ref_id": tid})
        for address in ("gran@example.com", FRAN):
            status = call(self.teams, "PUT", site_id=sid, team_id=tid, body={"team_parent_emails": [ERIN, address]})[0]
            self.assertEqual(status, 200 if address == FRAN else 400)
        self.assertTrue(call(self.sites, "GET", user=FRAN)[1][0]["team_parent"])
        family = call(self.family, "GET", user=ERIN, site_id=sid)[1]["families"][0]
        for change in ({"sign_in": "off"}, {"sign_in": "on", "access_until": "2000-01-01"}):
            self.assertEqual(call(self.families, "PUT", site_id=sid, family_id=family["family_id"], body=change)[0], 200)
            self.assertEqual(call(self.sites, "GET", user=ERIN)[1], [])
            self.assertEqual(call(self.family, "GET", site_id=sid, user=ERIN)[0], 404)
            self.assertEqual(call(self.schedule, "POST", site_id=sid, user=ERIN, body={})[0], 404)
            self.assertEqual(call(self.teams, "PUT", site_id=sid, team_id=tid, body={"team_parent_emails": [ERIN]})[0], 400)
        self.assertEqual(call(self.teams, "PUT", site_id=sid, team_id=tid, body={"team_parent_emails": []})[0], 200)
        self.assertEqual(call(self.sites, "GET", user=FRAN)[1][0]["family_roles"], ["parent"])
        self.assertFalse(call(self.sites, "GET", user=FRAN)[1][0]["team_parent"])

    # Sponsors

    def test_sponsor_dates(self):
        sid = self.published_club()  # today: 2026-12-10
        post = lambda body: call(self.sponsors, "POST", site_id=sid, body=body)
        self.set_levels(sid, [{"name": "Banner", "start_date": "2027-01-01", "end_date": "2027-06-30"}, {"name": "Court"}])
        # A sponsor shows for its level's dates; it has none of its own.
        status, later = post({"name": "Starts in January", "tier": "Banner", "start_date": "2026-01-01", "end_date": "2029-06-30"})
        self.assertEqual((status, "start_date" in later, "end_date" in later), (201, False, False))
        # Ones from before still shorten it: ended stays ended, until cleared
        # or put at another level.
        ended = post({"name": "Ended before", "tier": "Court"})[1]
        key = (sid, ended["sponsor_id"])
        self.tables["Sponsors"].items[key]["end_date"] = "2026-03-01"
        put = lambda body: call(self.sponsors, "PUT", site_id=sid, sponsor_id=ended["sponsor_id"], body=body)[1]
        self.assertEqual(put({"kind": "Cafe", "end_date": "2030-01-01"})["end_date"], "2026-03-01")
        call(self.pages, "PUT", site_id=sid, page_id=self.home_page(sid)["page_id"],
             body={"blocks": [{"id": "s", "type": "sponsors", "props": {"layout": "cards"}}]})
        call(self.publish, "POST", site_id=sid)
        self.assertNotIn("Starts in January", self.s3.objects["my-club/index.html"].decode())
        # The nightly check republishes when its start date comes.
        self.at("2027-01-01")
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("Starts in January", self.s3.objects["my-club/index.html"].decode())
        self.assertNotIn("Ended before", self.s3.objects["my-club/index.html"].decode())
        self.at("2027-07-01")
        self.assertEqual(self.refresh(sid), "republished")
        self.assertNotIn("Starts in January", self.s3.objects["my-club/index.html"].decode())
        # Removing an ended level doesn't bring its sponsors back.
        moved = self.set_levels(sid, [{"name": "Court"}])[1]["sponsors"]
        self.assertEqual([(s["name"], s["end_date"]) for s in moved], [("Starts in January", "2027-06-30")])
        self.refresh(sid)
        self.assertNotIn("Starts in January", self.s3.objects["my-club/index.html"].decode())
        self.assertNotIn("end_date", put({"end_date": ""}))
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("Ended before", self.s3.objects["my-club/index.html"].decode())
        self.tables["Sponsors"].items[key]["end_date"] = "2026-03-01"
        self.assertNotIn("end_date", put({"tier": "Elsewhere"}))

    def test_sponsors(self):
        sid = self.published_club()
        self.add_staff(sid, BOB, "content_editor")
        self.add_staff(sid, CAROL, "coach")
        # Admins (decided 2026-12-26); content editors and coaches can't.
        self.assertEqual(call(self.sponsors, "POST", user=CAROL, body={"name": "X"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.sponsors, "POST", user=BOB, body={"name": "X"}, site_id=sid)[0], 403)
        call(self.staff, "PUT", site_id=sid, email=BOB, body={"roles": ["admin"]})
        for bad in ({"name": ""}, {"name": "X", "website": "smiles.example"}):
            self.assertEqual(call(self.sponsors, "POST", body=bad, site_id=sid)[0], 400, bad)
        self.lambda_client.invocations.clear()
        status, s1 = call(self.sponsors, "POST", user=BOB, body={"name": "Bright Smiles", "kind": "Orthodontics", "website": "https://smiles.example"},
                          site_id=sid)
        self.assertEqual((status, s1["tier"]), (201, "Banner"))  # the first of the default tiers
        self.assertEqual(self.lambda_client.invocations[0][2], {"site_id": sid})  # live data: refresh
        e = event("PUT", body={"tiers": [" Gold ", "Silver", "Gold", ""]}, site_id=sid)
        e["routeKey"] = "PUT /sites/{site_id}/sponsor-tiers"
        result = self.sponsors.handler(e, None)
        saved = json.loads(result["body"])
        self.assertEqual((saved["sponsor_tiers"], [lv["name"] for lv in saved["sponsor_levels"]], saved["sponsors"]), (["Gold", "Silver"], ["Gold", "Silver"], []))
        self.assertEqual(len({lv["level_id"] for lv in saved["sponsor_levels"]}), 2)
        self.assertEqual(call(self.sponsors, "POST", body={"name": "Cafe"}, site_id=sid)[1]["tier"], "Gold")
        call(self.sponsors, "PUT", body={"tier": "Silver"}, site_id=sid, sponsor_id=s1["sponsor_id"])
        club = call(self.sites, "GET", site_id=sid)[1]
        self.assertEqual((club["site"]["sponsor_tiers"], len(club["sponsors"])), (["Gold", "Silver"], 2))
        # On the live site without a Publish.
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [{"id": "s", "type": "sponsors", "props": {"layout": "tiers"}}]})
        call(self.publish, "POST", site_id=sid)
        call(self.sponsors, "POST", body={"name": "New Friend"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("New Friend", self.s3.objects["my-club/index.html"].decode())
        self.assertEqual(call(self.sponsors, "DELETE", site_id=sid, sponsor_id=s1["sponsor_id"])[0], 204)

    def set_levels(self, sid, levels):
        e = event("PUT", body={"levels": levels}, site_id=sid)
        e["routeKey"] = "PUT /sites/{site_id}/sponsor-tiers"
        result = self.sponsors.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_new_clubs_start_without_sponsor_level_details(self):
        sid, body = self.create_club()
        self.assertNotIn("sponsor_levels", body["site"])
        # The script's samples pass the sponsors Lambda's checks unchanged.
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
        try:
            import sample_sponsor_levels as sample
        finally:
            sys.path.pop(0)
        status, saved = self.set_levels(sid, sample.SAMPLE_SPONSOR_LEVELS)
        self.assertEqual(status, 200, saved)
        self.assertEqual([{k: v for k, v in lv.items() if k != "level_id"} for lv in saved["sponsor_levels"]], sample.SAMPLE_SPONSOR_LEVELS)

    def msg(self, method, user, sid, team_id=None, channel=None, message_id=None, body=None, query=None):
        path = {k: v for k, v in (("site_id", sid), ("team_id", team_id), ("channel", channel), ("message_id", message_id)) if v}
        e = event(method, user=user, body=body, **path)
        e["queryStringParameters"] = query
        result = self.messages.handler(with_route(self.messages, e), None)
        return result["statusCode"], json.loads(result["body"])

    def outbox(self, method, user, sid, outbox_id=None, body=None):
        e = event(method, user=user, body=body, **{k: v for k, v in (("site_id", sid), ("outbox_id", outbox_id)) if v})
        e["routeKey"] = f"{method} /sites/{{site_id}}/outbox" + ("/{outbox_id}" if outbox_id else "")
        result = self.messages.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_guardian_extras_preferred_contact_and_emergency(self):
        sid, team, _other, sam = self.family_club()
        fam = call(self.family, "GET", user=DAN, site_id=sid)[1]["families"][0]
        status, saved = call(self.family, "PUT", user=DAN, site_id=sid, family_id=fam["family_id"], body={
            "parent": {"prefers": "text", "emergency": True}, "contacts": [{}, {"prefers": "bogus", "emergency": True}]})
        self.assertEqual(status, 200, saved)
        self.assertEqual((saved["parent"]["prefers"], saved["parent"]["emergency"]), ("text", True))
        self.assertEqual((saved["contacts"][1]["prefers"], saved["contacts"][1]["emergency"]), ("", True))  # Gran: Dan's to manage
        coach = call(self.sites, "GET", user=BOB, site_id=sid)[1]
        guardians = next(p for p in coach["players"] if p["player_id"] == sam["player_id"])["guardians"]
        self.assertTrue(any(g.get("prefers") == "text" and g.get("emergency") for g in guardians))
        # Admins set them in Parents, and leaving them out keeps them.
        status, saved = call(self.families, "PUT", site_id=sid, family_id=fam["family_id"],
                             body={"parent": dict(saved["parent"], name="Dan L"), "family_revision": saved["family_revision"]})
        self.assertEqual((status, saved["parent"]["prefers"]), (200, "text"))

    def test_staff_edit_their_own_profile(self):
        sid, team, _other, _sam = self.family_club()
        put = lambda user, target, body: call(self.staff, "PUT", user=user, site_id=sid, email=target, body=body)  # noqa: E731
        status, me = put(BOB, BOB, {"name": "Coach Bob", "title": "Head Coach", "bio": "20 years", "show_on_site": True})
        self.assertEqual((status, me["title"], me["show_on_site"], me["roles"]), (200, "Head Coach", True, ["coach"]))
        self.assertEqual(put(BOB, BOB, {"roles": ["admin"]})[0], 403)  # never their roles
        self.assertEqual(put(BOB, ALICE, {"name": "x"})[0], 403)  # nor anyone else's
        self.assertEqual(put(BOB, BOB, {"name": "", "show_on_site": True})[0], 400)
        self.assertEqual(put(DAN, DAN, {"name": "x"})[0], 404)  # not staff

    def test_send_to_families_who_owe_and_saved_lists(self):
        sid, _team, _other, _sam = self.family_club()
        self.accountant(sid)
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"].lower() == DAN.lower())
        self.bill("POST", ALICE, sid, body={"kind": "charge", "family_id": dan["family_id"], "amount_cents": 1000, "description": "Fee"})
        groups = self.outbox("GET", ALICE, sid)[1]["groups"]
        self.assertIn("unpaid", groups)
        SNS.sent.clear()
        status, row = self.outbox("POST", ALICE, sid, body={"channels": ["email"], "groups": ["unpaid"], "subject": "Dues",
                                                            "body": "Please pay"})
        self.assertEqual(status, 201, row)
        self.assertGreaterEqual(row["results"]["emails"], 1)  # Dan's family (its notified contacts too)
        self.assertIn(DAN.lower(), SNS.sent[-1]["message"].lower())
        self.assertNotIn(ERIN.lower(), SNS.sent[-1]["message"].lower())  # owes nothing
        # A saved list: families and staff, admins only.
        e = event("PUT", user=ALICE, site_id=sid, body={"lists": [{"name": "Board", "family_ids": [dan["family_id"]],
                                                                   "staff_emails": [BOB]}]})
        e["routeKey"] = "PUT /sites/{site_id}/outbox-lists"
        saved = json.loads(self.messages.handler(e, None)["body"])
        list_id = saved["lists"][0]["list_id"]
        e["requestContext"]["authorizer"]["jwt"]["claims"]["email"] = BOB
        self.assertEqual(self.messages.handler(e, None)["statusCode"], 403)
        status, row = self.outbox("POST", ALICE, sid, body={"channels": ["email"], "groups": [f"list:{list_id}"], "subject": "Board",
                                                            "body": "Meeting"})
        self.assertEqual((status, row["audience"]), (201, "Whole club: Board"), row)
        self.assertIn(BOB.lower(), SNS.sent[-1]["message"].lower())

    def prefs(self, method, user, sid, body=None):
        e = event(method, user=user, body=body, site_id=sid)
        e["routeKey"] = f"{method} /sites/{{site_id}}/family/preferences"
        result = self.contacts.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_announcements_go_the_way_each_person_chose(self):
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        base = {"groups": ["parents"], "subject": "Picture day", "body": "Wear the home jersey."}
        me = next(p for p in self.prefs("GET", DAN, sid)[1]["people"] if p["me"])
        # Starting settings: announcements by email, nothing else.
        self.assertEqual([me[k] for k in ("email_opt_out", "email_chat", "sms_updates", "sms_chat")], [False] * 4)
        SNS.sent.clear()
        status, sent = self.outbox("POST", ALICE, sid, body=base)
        self.assertEqual((status, sent["by_preference"], sent["results"]["texts"]), (201, True, 0), sent)
        self.assertGreaterEqual(sent["results"]["people"], 2)
        self.assertIn(DAN.lower(), SNS.sent[-1]["message"].lower())
        # Whatever they pick it's in the app, for the people it was for only.
        inbox = lambda user: self.msg("GET", user, sid, "club", "inbox")  # noqa: E731
        self.assertEqual(self.msg("GET", DAN, sid)[1]["inbox"]["unread"], 1)
        self.assertEqual([(m["subject"], m["body"]) for m in inbox(DAN)[1]["messages"]], [("Picture day", "Wear the home jersey.")])
        self.assertEqual(self.msg("GET", DAN, sid)[1]["inbox"]["unread"], 0)
        self.assertEqual(inbox(BOB)[1]["messages"], [])
        self.assertEqual(inbox(CAROL)[0], 404)
        self.assertEqual(self.msg("POST", DAN, sid, "club", "inbox", body={"body": "x"})[0], 404)
        # Dan turns announcement emails off and agrees to texts.
        for f in self.tables["Families"].items.values():
            if f["parent"]["email"].lower() == DAN.lower():
                f["parent"]["phone"] = "(555) 123-4567"
        self.assertEqual(self.prefs("PUT", DAN, sid, {"key": me["key"], "sms_chat": True})[0], 400)  # hasn't agreed
        self.assertEqual(self.prefs("PUT", DAN, sid, {"key": me["key"], "sms_opt_in": True})[0], 400)
        status, saved = self.prefs("PUT", DAN, sid, {"key": me["key"], "sms_opt_in": True, "agree": True})
        self.assertEqual((status, saved["sms_updates"], saved["sms_chat"]), (200, True, False), saved)
        self.assertTrue(self.prefs("PUT", DAN, sid, {"key": me["key"], "email_opt_out": True})[1]["email_opt_out"])
        SNS.sent.clear()
        long_one = dict(base, body="word " * 200)  # too long for a text, no short version
        sent = self.outbox("POST", ALICE, sid, body=long_one)[1]
        self.assertEqual(sent["results"]["texts"], 1, sent)
        text = next(m["message"] for m in SNS.sent if "[Test mode text]" in m["message"])
        self.assertIn("... More in Messages.", text)
        self.assertNotIn(DAN.lower(), next(m["message"] for m in SNS.sent if "[Test mode text]" not in m["message"]).lower())
        # Texts off for announcements only; STOP beats every choice.
        self.assertFalse(self.prefs("PUT", DAN, sid, {"key": me["key"], "sms_updates": False})[1]["sms_updates"])
        self.assertEqual(self.outbox("POST", ALICE, sid, body=base)[1]["results"]["texts"], 0)
        self.prefs("PUT", DAN, sid, {"key": me["key"], "sms_updates": True})
        self.contacts.handler({"inbound_sms": {"from": "5551234567", "text": "Stop."}}, None)
        self.assertEqual(self.outbox("POST", ALICE, sid, body=base)[1]["results"]["texts"], 0)
        # A whole team's shows once, in its Announcements; a post there goes out too.
        before = self.msg("GET", DAN, sid)[1]["inbox"]["last_at"]
        self.outbox("POST", ALICE, sid, body=dict(base, team_id=tid, groups=["parents", "coaches", "players"]))
        self.assertEqual(self.msg("GET", DAN, sid, tid, "announcements")[1]["messages"][-1]["subject"], "Picture day")
        self.assertEqual(self.msg("GET", DAN, sid)[1]["inbox"]["last_at"], before)
        status, posted = self.msg("POST", BOB, sid, tid, "announcements", body={"body": "Game moved", "notify": True})
        self.assertEqual((status, posted["outbox"]["status"]), (201, "sent"), posted)
        self.assertEqual(len(self.msg("GET", DAN, sid, tid, "announcements")[1]["messages"]), 2)

    def test_staff_choose_too_and_old_choices_are_kept(self):
        sid, _team, _other, _sam = self.family_club()
        people = self.prefs("GET", BOB, sid)[1]["people"]
        self.assertEqual([(p["key"], p["me"], p["may_agree"]) for p in people], [("staff", True, True)])
        self.assertEqual(self.prefs("GET", CAROL, sid)[0], 404)
        self.assertTrue(self.prefs("PUT", BOB, sid, {"key": "staff", "email_opt_out": True})[1]["email_opt_out"])
        SNS.sent.clear()
        self.outbox("POST", ALICE, sid, body={"groups": ["staff"], "subject": "Hi", "body": "Staff meeting"})
        self.assertNotIn(BOB.lower(), SNS.sent[-1]["message"].lower())
        # Agreed to texts, or turned emails off, before there were two kinds.
        prefs = self.tables["ContactPrefs"].items
        prefs[(sid, "+15550001111")] = {"site_id": sid, "address": "+15550001111", "sms_opt_in": True}
        prefs[(sid, "off@x.com")] = {"site_id": sid, "address": "off@x.com", "email_opt_out": True}
        import common
        site = {"site_id": sid, "name": "Club"}
        self.assertEqual(common.send_sms_bulk(site, ["5550001111"], "Hi")[0], ["+15550001111"])
        self.assertEqual(common.send_sms_bulk(site, ["5550001111"], "Hi", kind="chat")[0], [])
        self.assertEqual(common.send_email(["off@x.com"], "Hi", "Hi", site=site, optional=True), 0)
        self.assertEqual(common.send_email(["off@x.com"], "Receipt", "Paid", site=site), 1)  # account emails always go

    def test_conversations_notify_only_those_who_asked_once_until_read(self):
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        post = lambda user, body: self.msg("POST", user, sid, tid, "team", body={"body": body})  # noqa: E731
        SNS.sent.clear()
        self.assertEqual(post(BOB, "Secret plan")[0], 201)
        self.assertEqual(SNS.sent, [])  # off unless turned on
        for user in (DAN, BOB):
            key = next(p["key"] for p in self.prefs("GET", user, sid)[1]["people"] if p["me"])
            self.assertTrue(self.prefs("PUT", user, sid, {"key": key, "email_chat": True})[1]["email_chat"])
        self.assertEqual(self.msg("GET", DAN, sid, tid, "team")[0], 200)
        post(BOB, "Secret plan")
        self.assertEqual(len(SNS.sent), 1)
        self.assertIn(DAN.lower(), SNS.sent[0]["message"].lower())
        self.assertNotIn("Secret plan", SNS.sent[0]["message"])
        self.assertNotIn(f"{BOB.lower()}:", SNS.sent[0]["message"].lower())  # not the writer
        post(BOB, "Again")
        self.assertEqual(len(SNS.sent), 1)  # Dan hasn't opened it
        self.msg("GET", DAN, sid, tid, "team")
        post(BOB, "Later")
        self.assertEqual(len(SNS.sent), 2)
        # One-to-one: the other person only.
        bob = next(p["id"] for p in self.team_view(DAN, sid, tid)["people"] if p["role"] == "Coach")
        self.msg("POST", DAN, sid, tid, "direct", body={"body": "Hi coach", "to": bob})
        self.assertEqual(len(SNS.sent), 3)
        self.assertIn(BOB.lower(), SNS.sent[-1]["message"].lower())
        self.assertNotIn("Hi coach", SNS.sent[-1]["message"])

    def test_reminders_of_games_practices_and_events(self):
        sid, team, other, _sam = self.family_club()
        tid = team["team_id"]
        reminders = self.messages.reminders
        zone = ZoneInfo("America/Los_Angeles")
        self.tables["Sites"].items[(sid,)]["info"]["timezone"] = "America/Los_Angeles"
        add = lambda **g: self.tables["Schedule"].put_item(Item={"site_id": sid, "team_id": tid, "kind": "game", "date": "2027-01-09",  # noqa: E731
                                                                 "time": "14:00", "opponent": "Rockets", **g})
        add(game_id="g1", location="Main Gym", notes="Wear white")
        add(game_id="g2", team_id=other["team_id"], opponent="Others")
        add(game_id="p1", kind="practice")
        add(game_id="e1", kind="event", team_id="", title="Picture day", time="")
        at = lambda *when: reminders.run(self.messages.db.sites, self.messages.db.schedule, self.messages.db.locations,  # noqa: E731
                                         self.messages.db.messages, self.messages._club, datetime(2027, 1, *when, tzinfo=zone))
        def choose(user, **change):
            key = next(p["key"] for p in self.prefs("GET", user, sid)[1]["people"] if p["me"])
            status, saved = self.prefs("PUT", user, sid, {"key": key, **change})
            self.assertEqual(status, 200, saved)
            return saved
        for f in self.tables["Families"].items.values():
            if f["parent"]["email"].lower() == DAN.lower():
                f["parent"]["phone"] = "(555) 123-4567"
        self.assertEqual(self.prefs("PUT", DAN, sid, {"key": next(p["key"] for p in self.prefs("GET", DAN, sid)[1]["people"] if p["me"]), "remind_game": "never"})[0], 400)
        SNS.sent.clear()
        self.assertEqual(choose(DAN, remind_game="day", remind_event="day")["remind_by"], "email")  # by email unless they say
        self.assertEqual(at(8, 16, 59), {"emails": 0, "texts": 0})
        self.assertEqual(at(8, 17, 0), {"emails": 1, "texts": 0})  # Dan alone: off for everyone else
        self.assertEqual(at(8, 17, 15), {"emails": 0, "texts": 0})  # once
        said = SNS.sent[-1]["message"]
        self.assertEqual(len(SNS.sent), 1)  # one email for both
        for part in (f"{team['name']} vs Rockets", "Saturday, January 9, 2:00 PM", "Main Gym", "Wear white", "Picture day"):
            self.assertIn(part, said)
        self.assertNotIn("Others", said)
        self.assertNotIn("practice", said)  # didn't ask for those
        self.assertEqual(at(9, 12, 0), {"emails": 0, "texts": 0})  # not 2 hours before too
        # Moved to another day: a new reminder. By text, 2 hours before; an event without a time still goes the day before.
        me = next(p["key"] for p in self.prefs("GET", DAN, sid)[1]["people"] if p["me"])
        self.assertEqual(self.prefs("PUT", DAN, sid, {"key": me, "remind_by": "sms"})[0], 400)  # hasn't agreed to texts
        saved = choose(DAN, sms_opt_in=True, agree=True, sms_updates=False, remind_by="sms", remind_game="hours", remind_event="hours")
        self.assertEqual([saved[k] for k in ("remind_by", "remind_game", "remind_practice", "sms_updates")], ["sms", "hours", "", False])
        add(game_id="g1", date="2027-01-16")
        add(game_id="e1", date="2027-01-16", kind="event", team_id="", title="Picture day", time="")
        self.assertEqual(at(15, 18, 0), {"emails": 0, "texts": 1})
        self.assertIn("Tomorrow: Picture day.", SNS.sent[-1]["message"])
        self.assertEqual(at(16, 11, 45), {"emails": 0, "texts": 0})
        self.assertEqual(at(16, 12, 0), {"emails": 0, "texts": 1})
        self.assertIn(f"Today: {team['name']} vs Rockets, 2:00 PM.", SNS.sent[-1]["message"])
        self.assertEqual(at(16, 12, 15), {"emails": 0, "texts": 0})
        # Staff get the club's events, not other teams' games; disabled people get nothing.
        choose(BOB, remind_event="day", remind_practice="both")
        add(game_id="p2", kind="practice", date="2027-01-18", time="17:30")
        self.assertEqual(at(17, 17, 0), {"emails": 1, "texts": 0})
        self.assertIn(f"{team['name']} practice", SNS.sent[-1]["message"])
        self.assertEqual(at(18, 15, 30), {"emails": 1, "texts": 0})
        self.assertEqual([choose(BOB, remind_practice="")[k] for k in ("remind_practice", "remind_event")], ["", "day"])
        off = choose(DAN, remind_game="", remind_event="")
        self.assertEqual(off["remind_by"], "")  # nothing to send
        choose(DAN, remind_by="sms", remind_event="day")
        self.assertEqual(self.set_access(sid, DAN, True)[0], 200)
        add(game_id="e2", date="2027-01-20", kind="event", team_id="", title="Banquet")
        self.assertEqual(at(19, 17, 30), {"emails": 1, "texts": 0})
        self.assertEqual(self.messages.handler({"event_reminders": True}, None), {"emails": 0, "texts": 0})

    def test_send_email_and_text_now_or_later(self):
        sid, team, other, sam = self.family_club()
        tid = team["team_id"]
        SNS.sent.clear()
        # Who may send: admins anywhere; the team's coach and Team Parent to it.
        self.assertEqual(self.outbox("GET", DAN, sid)[0], 404)  # a plain parent
        status, page = self.outbox("GET", BOB, sid)
        self.assertEqual((status, page["club"], [t["team_id"] for t in page["teams"]]), (200, False, [tid]))
        base = {"channels": ["email"], "groups": ["parents"], "subject": "Picture day", "body": "Wear the home jersey."}
        self.assertEqual(self.outbox("POST", BOB, sid, body=base)[0], 400)  # the whole club: admins only
        self.assertEqual(self.outbox("POST", BOB, sid, body=dict(base, team_id=other["team_id"]))[0], 400)
        for bad in ({"channels": []}, {"groups": ["staff"]}, {"subject": ""}, {"body": " "},
                    {"send_at": 1}, {"send_at": "tomorrow"}, {"send_at": int(time.time() * 1000) + 100 * 86400000},
                    {"channels": ["sms"], "body": "x" * 481}):
            self.assertEqual(self.outbox("POST", BOB, sid, body=dict(base, team_id=tid, **bad))[0], 400, bad)
        # Now: goes out in the request, to the team's parents (club updates on).
        status, sent = self.outbox("POST", BOB, sid, body=dict(base, team_id=tid))
        self.assertEqual((status, sent["status"], sent["audience"]), (201, "sent", f"{team['name']}: Parents"), sent)
        self.assertGreaterEqual(sent["results"]["emails"], 2)
        self.assertIn("Wear the home jersey.", SNS.sent[-1]["message"])
        self.assertIn("#/unsubscribe/", SNS.sent[-1]["message"])
        # Later: queued, editable and cancelable until it goes.
        later = int(time.time() * 1000) + 3600 * 1000
        status, queued = self.outbox("POST", ALICE, sid, body=dict(base, groups=["parents", "staff"], channels=["email", "sms"],
                                                                     body="Fields closed", send_at=later))
        self.assertEqual((status, queued["status"], queued["audience"]), (201, "scheduled", "Whole club: Parents, All staff"), queued)
        row = self.tables["Outbox"].items[(sid, queued["outbox_id"])]
        self.assertEqual(row["queue"], "due")
        self.assertEqual(self.outbox("PUT", BOB, sid, queued["outbox_id"], body={"body": "x"})[0], 404)  # not Bob's
        status, edited = self.outbox("PUT", ALICE, sid, queued["outbox_id"], body={"body": "Fields closed today"})
        self.assertEqual((status, edited["body"]), (200, "Fields closed today"))
        # DynamoDB returns numbers as Decimals: a scheduled text still lists and edits.
        row["send_at"] = Decimal(row["send_at"])
        self.assertEqual(self.outbox("GET", ALICE, sid)[0], 200)
        self.assertEqual(self.outbox("PUT", ALICE, sid, queued["outbox_id"], body={"body": "Fields closed today"})[0], 200)
        count = len(SNS.sent)
        self.assertEqual(self.messages.handler({"send_due": True}, None), {"sent": 0})  # not due yet
        self.tables["Outbox"].items[(sid, queued["outbox_id"])]["send_at"] = int(time.time() * 1000) - 1000
        self.assertEqual(self.messages.handler({"send_due": True}, None), {"sent": 1})
        self.assertEqual(self.messages.handler({"send_due": True}, None), {"sent": 0})  # never twice
        row = self.tables["Outbox"].items[(sid, queued["outbox_id"])]
        self.assertEqual((row["status"], "queue" in row), ("sent", False))
        self.assertTrue(any("Fields closed today" in m["message"] for m in SNS.sent[count:]))
        self.assertEqual(self.outbox("DELETE", ALICE, sid, queued["outbox_id"])[0], 409)  # already went
        status, queued = self.outbox("POST", ALICE, sid, body=dict(base, team_id=tid, send_at=later))
        status, canceled = self.outbox("DELETE", ALICE, sid, queued["outbox_id"])
        self.assertEqual((status, canceled["status"]), (200, "canceled"))
        # Newest first; rows made in the same millisecond may tie.
        self.assertEqual(sorted(r["status"] for r in self.outbox("GET", ALICE, sid)[1]["rows"]), ["canceled", "sent", "sent"])
        self.assertEqual(len(self.outbox("GET", BOB, sid)[1]["rows"]), 1)  # their own
        # An Announcement can also go by email, now or later.
        status, posted = self.msg("POST", BOB, sid, tid, "announcements",
                                  body={"body": "Game moved", "also": {"email": True, "send_at": later}})
        self.assertEqual((status, posted["outbox"]["status"], posted["outbox"]["source"]), (201, "scheduled", "announcement"), posted)

    def team_view(self, user, sid, team_id):
        status, body = self.msg("GET", user, sid)
        self.assertEqual(status, 200, body)
        return next((t for t in body["teams"] if t["team_id"] == team_id), None)

    def test_messages_channels_by_role(self):
        sid, team, other, sam = self.family_club()
        tid = team["team_id"]
        chans = lambda user: {c["id"]: c["can_post"] for c in self.team_view(user, sid, tid)["channels"]}  # noqa: E731
        self.assertEqual(chans(BOB), {"announcements": True, "team": True, "coaches": True, "coaches_only": True})
        self.assertEqual(chans(DAN), {"announcements": False, "team": True, "parents": True})
        self.assertEqual(chans(ERIN), {"announcements": True, "team": True, "parents": True, "coaches": True})
        # Admins read every team's groups but post only through a membership.
        admin = self.team_view(ALICE, sid, tid)
        self.assertEqual({c["id"]: (c["joined"], c["can_post"]) for c in admin["channels"]},
                         dict.fromkeys(("announcements", "team", "parents", "coaches", "coaches_only"), (False, False)))
        self.assertIsNotNone(self.team_view(ALICE, sid, other["team_id"]))
        self.assertIsNone(self.team_view(DAN, sid, other["team_id"]))
        self.assertEqual([t["name"] for t in self.msg("GET", "x@y.com", sid)[1]["teams"]], ["U14"])
        self.assertEqual(self.msg("GET", CAROL, sid)[0], 404)  # not in the club
        # Sam is 10: in no team until a parent approves their sign-in; then
        # Announcements only, read-only.
        self.assertEqual(self.msg("GET", KID, sid)[0], 404)
        self.tables["Players"].items[(sid, sam["player_id"])]["sign_in_allowed"] = True
        self.assertEqual(chans(KID), {"announcements": False})
        self.assertEqual(self.team_view(KID, sid, tid)["people"], [])  # players can't start conversations
        # The people list for conversations: other adults, without emails.
        people = self.team_view(DAN, sid, tid)["people"]
        self.assertEqual([(p["name"], p["role"]) for p in people], [("Coach", "Coach"), ("Erin", "Team Parent"), ("Fran Lee", "Parent")])
        self.assertNotIn("@", json.dumps(self.msg("GET", DAN, sid)[1]))
        # Disabled access (Edit Access): out of every team.
        self.assertEqual(self.set_access(sid, DAN, True)[0], 200)
        self.assertEqual(self.msg("GET", DAN, sid)[0], 404)

    def test_mail_threads(self):
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        def post(user, ch, **body):
            time.sleep(0.002)  # so threads don't tie for newest
            return self.msg("POST", user, sid, tid, ch, body=body)
        inbox = lambda user: self.msg("GET", user, sid)[1]["threads"]  # noqa: E731
        opened = lambda user, t: self.msg("GET", user, sid, t["team_id"], t["channel"], query={"thread": t["thread"]})  # noqa: E731
        # Messages from before threads (no summary rows): one thread a channel, announcements one each.
        table = self.tables["Messages"]
        for n, (ch, author, text) in enumerate((("team", BOB, "Old one"), ("team", DAN, "Old two"), ("announcements", BOB, "A"), ("announcements", BOB, "B"))):
            mid = f"{1000 + n:013d}-aaaaaaaa"
            table.put_item(Item={"site_id": sid, "msg_key": f"m#{tid}#{ch}#{mid}", "team_id": tid, "channel": ch, "message_id": mid,
                                 "at": 1000 + n, "body": text, "author": author, "author_name": author[:3]})
        old = inbox(ERIN)
        self.assertEqual([(t["channel"], t["snippet"], t["count"]) for t in old], [("announcements", "B", 1), ("announcements", "A", 1), ("team", "Old two", 2)])
        self.assertEqual(old[2]["thread"], "earlier")
        # A subject starts a thread; a reply stays under it; another subject is another thread.
        first = post(BOB, "team", subject=" Snack  duty ", body="Who can bring oranges?")[1]
        self.assertEqual(post(DAN, "team", thread=first["thread"], body="I can")[0], 201)
        post(BOB, "team", subject="Carpool", body="Two seats")
        self.assertEqual(post(ERIN, "team", thread="earlier", body="Late answer")[1]["thread"], "earlier")
        rows = {t["subject"]: t for t in inbox(ERIN) if t["channel"] == "team"}
        self.assertEqual({k: (v["count"], v["unread"], v["snippet"]) for k, v in rows.items()},
                         {"Snack duty": (2, True, "I can"), "Carpool": (1, True, "Two seats"), "": (3, False, "Late answer")})
        self.assertEqual(rows["Snack duty"]["names"], ["Coach", "Dan Lee"])
        self.assertEqual(next(t for t in inbox(DAN) if t["subject"] == "Snack duty")["names"], ["Coach", "You"])
        self.assertNotIn("@", json.dumps(self.msg("GET", ERIN, sid)[1]))
        status, page = opened(ERIN, rows["Snack duty"])
        self.assertEqual((status, [m["body"] for m in page["messages"]], page["read_to"]), (200, ["Who can bring oranges?", "I can"], ""))
        self.assertEqual({t["subject"]: t["unread"] for t in inbox(ERIN) if t["channel"] == "team"}, {"Snack duty": False, "Carpool": True, "": False})
        self.assertEqual(self.msg("GET", ERIN, sid, query={"summary": "1"})[1], {"unread": 3})  # Carpool, A and B
        post(DAN, "team", thread=first["thread"], body="And water")
        self.assertEqual(inbox(ERIN)[0]["subject"], "Snack duty")  # back on top, unread
        self.assertTrue(inbox(ERIN)[0]["unread"])
        # Nobody answers an announcement, a thread that isn't there, or one they can't read.
        self.assertEqual(post(BOB, "announcements", thread=old[0]["thread"], body="x")[0], 404)
        self.assertEqual(post(BOB, "team", thread="nope", body="x")[0], 404)
        private = post(DAN, "parents", subject="Gift for coach", body="Chip in?")[1]
        self.assertEqual(self.msg("GET", BOB, sid, tid, "parents", query={"thread": private["thread"]})[0], 404)
        self.assertEqual(self.msg("GET", BOB, sid, tid, "team", query={"thread": private["thread"]})[0], 404)
        self.assertNotIn("Gift for coach", json.dumps(inbox(BOB)))
        self.assertFalse(next(t for t in inbox(ALICE) if t["subject"] == "Gift for coach")["unread"])  # an admin reading along
        # Removing: the inbox stops showing the words; the subject goes with the last one.
        self.msg("DELETE", BOB, sid, tid, "team", first["message"]["message_id"])
        self.assertEqual(next(t for t in inbox(ERIN) if t["thread"] == first["thread"])["subject"], "Snack duty")
        self.msg("DELETE", DAN, sid, tid, "parents", private["message"]["message_id"])
        gone = next(t for t in inbox(DAN) if t["thread"] == private["thread"])
        self.assertEqual((gone["subject"], gone["snippet"], gone["removed"]), ("", "", True))
        # One person: a subject is a thread there too.
        coach = next(p["id"] for p in self.team_view(DAN, sid, tid)["people"] if p["role"] == "Coach")
        for subject in ("Sam's knee", "Uniform size"):
            post(DAN, "direct", to=coach, subject=subject, body="Hi")
        self.assertEqual({t["subject"] for t in inbox(BOB) if t["channel"].startswith("dm-")}, {"Sam's knee", "Uniform size"})
        self.assertNotIn("Sam's knee", json.dumps(inbox(ERIN)))

    def test_a_message_to_several_people(self):
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        ids = {p["name"]: p["id"] for p in self.team_view(DAN, sid, tid)["people"]}
        post = lambda user, ch, **body: self.msg("POST", user, sid, tid, ch, body=body)  # noqa: E731
        inbox = lambda user: [t for t in self.msg("GET", user, sid)[1]["threads"] if t["channel"].startswith("dm-")]  # noqa: E731
        both = [ids["Coach"], ids["Erin"]]
        status, sent = post(DAN, "direct", to=both, subject="Carpool", body="Room for two")
        self.assertEqual(status, 201, sent)
        dm = sent["channel"]
        # One thread they all share; nobody else (but an admin) has it.
        self.assertEqual(post(BOB, dm, thread=sent["thread"], body="Me please")[0], 201)
        self.assertEqual(post(ERIN, dm, thread=sent["thread"], body="Me too")[0], 201)
        for user in (DAN, BOB, ERIN):
            self.assertEqual([(t["subject"], t["count"]) for t in inbox(user)], [("Carpool", 3)])
        self.assertEqual(inbox(FRAN), [])
        self.assertEqual(self.msg("GET", FRAN, sid, tid, dm, query={"thread": sent["thread"]})[0], 404)
        label = lambda user: next(c["label"] for c in self.team_view(user, sid, tid)["channels"] if c["id"] == dm)  # noqa: E731
        self.assertEqual((label(DAN), label(BOB), label(ALICE)), ("Coach & Erin", "Dan Lee & Erin", "Coach, Dan Lee & Erin"))
        # The same people are the same thread list, whoever writes and in any order; a pair is another.
        me = {p["name"]: p["id"] for p in self.team_view(BOB, sid, tid)["people"]}
        self.assertEqual(post(BOB, "direct", to=[me["Erin"], me["Dan Lee"], me["Erin"]], subject="Again", body="x")[1]["channel"], dm)
        self.assertNotEqual(post(DAN, "direct", to=[ids["Coach"]], subject="Just us", body="x")[1]["channel"], dm)
        # Everyone named must be another adult on the team.
        for to in ([], [ids["Coach"], "nobody"], [ids["Coach"], None], [ids["Coach"], ["x"]]):
            self.assertEqual(post(DAN, "direct", to=to, body="x")[0], 403, to)
        self.assertEqual(post(DAN, "direct", to=["x"] * 51, body="x")[0], 400)
        # One of them leaves: out of it; the others go on.
        self.assertEqual(self.set_access(sid, ERIN, True)[0], 200)
        self.assertEqual(self.msg("GET", ERIN, sid, tid, dm)[0], 404)
        self.assertEqual(post(DAN, dm, thread=sent["thread"], body="Still on")[0], 201)

    def test_messages_posting_reading_and_unread(self):
        sid, team, _other, sam = self.family_club()
        tid = team["team_id"]
        self.assertEqual(self.msg("POST", DAN, sid, tid, "announcements", body={"body": "Hi"})[0], 403)
        self.assertEqual(self.msg("POST", BOB, sid, tid, "announcements", body={"body": "  "})[0], 400)
        self.assertEqual(self.msg("POST", BOB, sid, tid, "announcements", body={"body": "x" * 2001})[0], 400)
        status, posted = self.msg("POST", BOB, sid, tid, "announcements", body={"body": " Practice moved to 6pm "})
        self.assertEqual(status, 201, posted)
        self.assertEqual((posted["message"]["body"], posted["message"]["author_role"], posted["message"]["mine"]),
                         ("Practice moved to 6pm", "Coach", True))
        unread = lambda user, ch: next(c["unread"] for c in self.team_view(user, sid, tid)["channels"] if c["id"] == ch)  # noqa: E731
        self.assertEqual(unread(BOB, "announcements"), 0)  # your own messages are read
        self.assertEqual(unread(DAN, "announcements"), 1)
        self.assertEqual(self.msg("GET", DAN, sid, query={"summary": "1"})[1], {"unread": 1})
        status, page = self.msg("GET", DAN, sid, tid, "announcements")
        self.assertEqual((status, [m["body"] for m in page["messages"]], page["messages"][0]["mine"]), (200, ["Practice moved to 6pm"], False))
        self.assertEqual(unread(DAN, "announcements"), 0)
        # Who reads what.
        self.assertEqual(self.msg("GET", BOB, sid, tid, "parents")[0], 404)
        self.assertEqual(self.msg("POST", BOB, sid, tid, "parents", body={"body": "x"})[0], 403)
        self.assertEqual(self.msg("GET", DAN, sid, tid, "coaches")[0], 404)
        self.assertEqual(self.msg("POST", DAN, sid, tid, "parents", body={"body": "Carpool?"})[0], 201)
        self.assertEqual(self.msg("GET", ALICE, sid, tid, "parents")[0], 200)
        self.assertEqual(self.msg("POST", ALICE, sid, tid, "parents", body={"body": "x"})[0], 403)
        self.tables["Players"].items[(sid, sam["player_id"])]["sign_in_allowed"] = True
        self.assertEqual(self.msg("GET", KID, sid, tid, "announcements")[0], 200)
        self.assertEqual(self.msg("GET", KID, sid, tid, "team")[0], 404)
        self.assertEqual(self.msg("GET", DAN, sid, "nope", "team")[0], 404)
        self.assertEqual(self.msg("GET", DAN, sid, tid, "bogus")[0], 404)
        # Paging: 50 newest, oldest first, then older ones.
        for n in range(55):
            self.tables["Messages"].put_item(Item={"site_id": sid, "msg_key": f"m#{tid}#team#{n:013d}-aaaaaaaa", "team_id": tid,
                                                   "channel": "team", "message_id": f"{n:013d}-aaaaaaaa", "at": n, "body": str(n),
                                                   "author": BOB, "author_name": "Bob", "author_role": "Coach"})
        page = self.msg("GET", DAN, sid, tid, "team")[1]
        self.assertEqual((len(page["messages"]), page["messages"][0]["body"], page["messages"][-1]["body"], page["more"]), (50, "5", "54", True))
        older = self.msg("GET", DAN, sid, tid, "team", query={"before": page["messages"][0]["message_id"]})[1]
        self.assertEqual(([m["body"] for m in older["messages"]], older["more"]), (["0", "1", "2", "3", "4"], False))

    def test_messages_conversations_and_removal(self):
        sid, team, other, sam = self.family_club()
        tid = team["team_id"]
        people = {p["role"]: p["id"] for p in self.team_view(DAN, sid, tid)["people"]}
        status, sent = self.msg("POST", DAN, sid, tid, "direct", body={"to": people["Coach"], "body": "Can Sam leave early?"})
        self.assertEqual(status, 201, sent)
        dm = sent["channel"]
        self.assertTrue(dm.startswith("dm-"))
        # The same pair always lands in the same conversation.
        self.assertEqual(self.msg("POST", DAN, sid, tid, "direct", body={"to": people["Coach"], "body": "Thanks"})[1]["channel"], dm)
        bob_dm = next(c for c in self.team_view(BOB, sid, tid)["channels"] if c["id"] == dm)
        self.assertEqual((bob_dm["kind"], bob_dm["label"], bob_dm["unread"], bob_dm["can_post"]), ("direct", "Dan Lee", 1, True))
        self.assertEqual(self.msg("POST", BOB, sid, tid, dm, body={"body": "Sure"})[0], 201)
        self.assertEqual(self.msg("GET", FRAN, sid, tid, dm)[0], 404)
        self.assertNotIn(dm, [c["id"] for c in self.team_view(FRAN, sid, tid)["channels"]])
        self.assertEqual(len(self.msg("GET", ALICE, sid, tid, dm)[1]["messages"]), 3)  # admins read conversations
        self.assertEqual(self.msg("POST", ALICE, sid, tid, dm, body={"body": "x"})[0], 403)
        # Never to or from a player; only adults on the same team.
        self.tables["Players"].items[(sid, sam["player_id"])]["sign_in_allowed"] = True
        self.assertEqual(self.msg("POST", KID, sid, tid, "direct", body={"to": people["Coach"], "body": "hi"})[0], 403)
        kid_id = self.messages.common.person_id(sid, KID)
        self.assertEqual(self.msg("POST", BOB, sid, tid, "direct", body={"to": kid_id, "body": "hi"})[0], 403)
        outsider = self.messages.common.person_id(sid, "x@y.com")
        self.assertEqual(self.msg("POST", DAN, sid, tid, "direct", body={"to": outsider, "body": "hi"})[0], 403)
        # Removing: the writer or an admin; the text is gone for everyone.
        msgs = {m["body"]: m["message_id"] for m in self.msg("GET", BOB, sid, tid, dm)[1]["messages"]}
        self.assertEqual(self.msg("DELETE", FRAN, sid, tid, dm, msgs["Thanks"])[0], 404)
        self.assertEqual(self.msg("DELETE", BOB, sid, tid, dm, msgs["Thanks"])[0], 403)
        status, removed = self.msg("DELETE", DAN, sid, tid, dm, msgs["Thanks"])
        self.assertEqual((status, removed["message"]["removed"], removed["message"]["removed_by"], removed["message"]["body"]), (200, True, "writer", ""))
        status, removed = self.msg("DELETE", ALICE, sid, tid, dm, msgs["Sure"])
        self.assertEqual((status, removed["message"]["removed_by"]), (200, "admin"))
        # (Messages written in the same millisecond may come in either order.)
        self.assertEqual(sorted(m["body"] for m in self.msg("GET", DAN, sid, tid, dm)[1]["messages"]), ["", "", "Can Sam leave early?"])
        # A parent whose family loses access leaves the conversation open to
        # read for the coach, but closed to new messages.
        self.assertEqual(self.set_access(sid, DAN, True)[0], 200)
        bob_dm = next(c for c in self.team_view(BOB, sid, tid)["channels"] if c["id"] == dm)
        self.assertFalse(bob_dm["can_post"])
        self.assertEqual(self.msg("POST", BOB, sid, tid, dm, body={"body": "x"})[0], 403)

    def attach(self, user, sid, tid, channel="players", content_type="application/pdf", filename="Zone press.pdf", upload=True):
        e = event("POST", user=user, body={"filename": filename, "content_type": content_type}, site_id=sid, team_id=tid, channel=channel)
        e["routeKey"] = "POST /sites/{site_id}/messages/{team_id}/{channel}/attachments"
        result = self.messages.handler(e, None)
        status, body = result["statusCode"], json.loads(result["body"])
        if status == 201 and upload:
            self.s3.upload_version(body["upload"]["fields"]["key"], size=1234, content_type=content_type)
        return status, body

    def download_attachment(self, user, sid, tid, channel, message_id, attachment_id):
        e = event("POST", user=user, site_id=sid, team_id=tid, channel=channel, message_id=message_id, attachment_id=attachment_id)
        e["routeKey"] = "POST /sites/{site_id}/messages/{team_id}/{channel}/{message_id}/attachments/{attachment_id}"
        result = self.messages.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_messages_players_group_and_files(self):
        sid, team, _other, sam = self.family_club()
        tid = team["team_id"]
        self.tables["Players"].items[(sid, sam["player_id"])]["sign_in_allowed"] = True
        chans = lambda user: {c["id"]: c["can_post"] for c in self.team_view(user, sid, tid)["channels"]}  # noqa: E731
        # Off by default: players read Announcements only.
        self.assertEqual(chans(KID), {"announcements": False})
        self.assertNotIn("players", chans(BOB))
        self.assertEqual(self.msg("GET", KID, sid, tid, "players")[0], 404)
        # Only admins switch it on (a coach's save ignores it).
        call(self.teams, "PUT", user=BOB, body={"players_group": True}, site_id=sid, team_id=tid)
        self.assertNotIn("players_group", self.tables["Teams"].items[(sid, tid)])
        self.assertEqual(call(self.teams, "PUT", body={"players_group": True}, site_id=sid, team_id=tid)[1]["players_group"], True)
        self.assertEqual(chans(KID), {"announcements": False, "players": True})
        bob = {c["id"]: c for c in self.team_view(BOB, sid, tid)["channels"]}
        self.assertEqual((bob["players"]["can_post"], bob["players"]["can_attach"], bob["team"]["can_attach"]), (True, True, False))
        self.assertNotIn("players", chans(DAN))  # no parents, Team Parent included
        self.assertNotIn("players", chans(ERIN))
        self.assertEqual(self.msg("GET", DAN, sid, tid, "players")[0], 404)
        admin = {c["id"]: c for c in self.team_view(ALICE, sid, tid)["channels"]}
        self.assertEqual((admin["players"]["joined"], admin["players"]["can_post"]), (False, False))
        # Players post text; only coaches attach.
        self.assertEqual(self.msg("POST", KID, sid, tid, "players", body={"body": "What time is the bus?"})[0], 201)
        self.assertEqual(self.attach(KID, sid, tid)[0], 403)
        self.assertEqual(self.attach(BOB, sid, tid, channel="team")[0], 403)
        self.assertEqual(self.attach(BOB, sid, tid, content_type="video/mp4")[0], 400)
        status, pending = self.attach(BOB, sid, tid, upload=False)
        self.assertEqual(status, 201, pending)
        key = pending["upload"]["fields"]["key"]
        self.assertEqual(key, f"files/{sid}/teams/{tid}/messages/{pending['attachment_id']}")
        self.assertIn(["content-length-range", 1, 10 * 1024 * 1024], self.s3.presigned[key])
        status, body = self.msg("POST", BOB, sid, tid, "players", body={"body": "Plays", "attachments": [pending["attachment_id"]]})
        self.assertEqual((status, "didn't finish" in body["error"]), (400, True))
        self.s3.upload_version(key, size=1234)
        self.assertEqual(self.msg("POST", KID, sid, tid, "players", body={"body": "x", "attachments": [pending["attachment_id"]]})[0], 403)
        status, posted = self.msg("POST", BOB, sid, tid, "players", body={"body": "", "attachments": [pending["attachment_id"]]})
        self.assertEqual(status, 201, posted)
        self.assertEqual(posted["message"]["attachments"], [{"id": pending["attachment_id"], "name": "Zone press.pdf",
                                                             "content_type": "application/pdf", "size": 1234}])
        # One message per file.
        self.assertEqual(self.msg("POST", BOB, sid, tid, "players", body={"body": "again", "attachments": [pending["attachment_id"]]})[0], 400)
        mid = posted["message"]["message_id"]
        # Anyone who reads the group downloads (logged); nobody else.
        status, link = self.download_attachment(KID, sid, tid, "players", mid, pending["attachment_id"])
        self.assertEqual((status, link["filename"]), (200, "Zone press.pdf"))
        self.assertEqual(self.s3.signed["Key"], key)
        self.assertEqual(self.s3.signed["ExpiresIn"], 300)
        logs = [r for r in self.tables["FileLog"].items.values() if r.get("team_id") == tid]
        self.assertEqual([(r["action"], r["email"]) for r in logs], [("message_file_downloaded", KID)])
        self.assertEqual(self.download_attachment(DAN, sid, tid, "players", mid, pending["attachment_id"])[0], 404)
        self.assertEqual(self.download_attachment(KID, sid, tid, "players", mid, "nope")[0], 404)
        self.assertEqual(self.download_attachment(ALICE, sid, tid, "players", mid, pending["attachment_id"])[0], 200)
        # Removing the message deletes its files, every version.
        status, removed = self.msg("DELETE", ALICE, sid, tid, "players", mid)
        self.assertEqual((status, removed["message"]["attachments"]), (200, []))
        self.assertNotIn(key, self.s3.versions)
        self.assertEqual(self.download_attachment(KID, sid, tid, "players", mid, pending["attachment_id"])[0], 404)
        # Switched off: gone for members; admins still read what's there.
        call(self.teams, "PUT", body={"players_group": False}, site_id=sid, team_id=tid)
        self.assertEqual(chans(KID), {"announcements": False})
        self.assertEqual(self.msg("POST", BOB, sid, tid, "players", body={"body": "x"})[0], 403)
        self.assertIn("players", {c["id"] for c in self.team_view(ALICE, sid, tid)["channels"]})
        self.assertEqual(self.msg("GET", ALICE, sid, tid, "players")[0], 200)

    def test_messages_no_players_group_for_13u_and_younger(self):
        from common import division_age
        for division, age in (("14U", 14), ("u12", 12), ("U-10", 10), ("Under 14", 14), ("12 & Under", 12),
                              ("10 and under", 10), ("Girls 16U", 16), ("Varsity", None), ("", None), ("2014", None)):
            self.assertEqual(division_age(division), age, division)
        sid, team, _other, sam = self.family_club()
        tid = team["team_id"]
        self.tables["Players"].items[(sid, sam["player_id"])]["sign_in_allowed"] = True
        chans = lambda user: {c["id"] for c in self.team_view(user, sid, tid)["channels"]}  # noqa: E731
        # A 13U division can't turn it on, in one save or two.
        status, body = call(self.teams, "PUT", body={"division": "13U", "players_group": True}, site_id=sid, team_id=tid)
        self.assertEqual((status, "13U and younger" in body["error"]), (400, True))
        self.assertEqual(call(self.teams, "PUT", body={"division": "12U"}, site_id=sid, team_id=tid)[0], 200)
        self.assertEqual(call(self.teams, "PUT", body={"players_group": True}, site_id=sid, team_id=tid)[0], 400)
        # 14U and up may.
        self.assertEqual(call(self.teams, "PUT", body={"division": "14U", "players_group": True}, site_id=sid, team_id=tid)[0], 200)
        self.assertIn("players", chans(KID))
        self.assertEqual(self.msg("POST", BOB, sid, tid, "players", body={"body": "Bus at 7"})[0], 201)
        # Moving to 13U with the group on is refused...
        self.assertEqual(call(self.teams, "PUT", body={"division": "U13"}, site_id=sid, team_id=tid)[0], 400)
        # ...and a flag left on from before counts as off: members lose it,
        # admins still read what's there.
        self.tables["Teams"].items[(sid, tid)]["division"] = "U13"
        self.assertNotIn("players", chans(KID))
        self.assertNotIn("players", chans(BOB))
        self.assertEqual(self.msg("POST", BOB, sid, tid, "players", body={"body": "x"})[0], 403)
        self.assertEqual(self.msg("GET", ALICE, sid, tid, "players")[0], 200)
        # Turning it off works on a 13U team.
        self.assertEqual(call(self.teams, "PUT", body={"players_group": False}, site_id=sid, team_id=tid)[0], 200)

    def signup(self, method, user, sid, sheet_id=None, slot_id=None, body=None, query=None):
        path = {k: v for k, v in (("site_id", sid), ("sheet_id", sheet_id), ("slot_id", slot_id)) if v}
        e = event(method, user=user, body=body, **path)
        e["queryStringParameters"] = query
        result = self.signups.handler(with_route(self.signups, e), None)
        return result["statusCode"], json.loads(result["body"]) if result["body"] else {}

    def test_signups_club_wide_games_reminders_and_messages(self):
        sid, team, other, _sam = self.family_club()
        tid = team["team_id"]
        game = call(self.schedule, "POST", site_id=sid, body={"kind": "game", "team_id": tid, "date": "2099-02-01", "time": "18:30",
                                                              "opponent": "Eagles"})[1]
        other_game = call(self.schedule, "POST", site_id=sid, body={"kind": "game", "team_id": other["team_id"], "date": "2099-02-01",
                                                                    "opponent": "Hawks"})[1]
        # A sheet for a game takes its date, time and a title.
        self.assertEqual(self.signup("POST", ERIN, sid, body={"team_id": tid, "game_id": other_game["game_id"],
                                                              "slots": [{"task": "Snacks", "needed": 1}]})[0], 400)
        status, made = self.signup("POST", ERIN, sid, body={"team_id": tid, "game_id": game["game_id"],
                                                            "slots": [{"task": "Snacks", "needed": 1}]})
        self.assertEqual((status, made["title"], made["date"], made["start_time"], made["game"]["label"]),
                         (201, "Game vs Eagles", "2099-02-01", "18:30", "Game vs Eagles"), made)
        self.assertIn(game["game_id"], [g["game_id"] for g in self.signup("GET", ERIN, sid)[1]["games"]])
        # Club-wide: admins post; any parent volunteers; Team Parents can't post one.
        club = {"team_id": "", "title": "Field cleanup", "date": "2099-03-01", "slots": [{"task": "Rakes", "needed": 5}]}
        self.assertEqual(self.signup("POST", ERIN, sid, body=club)[0], 403)
        status, wide = self.signup("POST", ALICE, sid, body=club)
        self.assertEqual((status, wide["team_id"]), (201, ""), wide)
        SNS.sent.clear()
        status, after = self.signup("POST", DAN, sid, wide["sheet_id"], wide["slots"][0]["slot_id"])
        self.assertEqual((status, after["slots"][0]["filled"]), (200, 1), after)
        self.assertTrue(any("You're signed up: Rakes" in m["subject"] for m in SNS.sent))  # a confirmation
        # Managers message the volunteers; others can't.
        self.assertEqual(self.signup_message(DAN, sid, wide["sheet_id"], {"body": "Bring gloves"})[0], 403)
        status, sent = self.signup_message(ALICE, sid, wide["sheet_id"], {"body": "Bring gloves"})
        self.assertEqual((status, sent["volunteers"]), (200, 1), sent)
        # The day before, each volunteer gets a reminder, once.
        self.signups.common.club_today = lambda site: "2099-02-28"
        SNS.sent.clear()
        self.assertEqual(self.signups.handler({"reminders": True}, None)["reminders"], 1)
        self.assertIn("Reminder: Rakes tomorrow", SNS.sent[-1]["subject"])
        self.assertEqual(self.signups.handler({"reminders": True}, None)["reminders"], 0)

    def test_signups_skip_people_without_access_and_keep_their_team(self):
        sid, team, other, _sam = self.family_club()
        tid = team["team_id"]
        status, sheet = self.signup("POST", ALICE, sid, body={"team_id": tid, "title": "Snacks", "date": "2099-03-01",
                                                              "slots": [{"task": "Snacks", "needed": 3}]})
        self.assertEqual(status, 201, sheet)
        self.assertEqual(self.signup("POST", DAN, sid, sheet["sheet_id"], sheet["slots"][0]["slot_id"])[0], 200)
        # The team can't change once people signed up.
        status, body = self.signup("PUT", ALICE, sid, sheet["sheet_id"], body={"team_id": other["team_id"]})
        self.assertEqual((status, "can't change" in body["error"]), (400, True))
        # Disabled access: no reminder, no message.
        self.assertEqual(self.set_access(sid, DAN, True)[0], 200)
        self.signups.common.club_today = lambda site: "2099-02-28"
        self.assertEqual(self.signups.handler({"reminders": True}, None)["reminders"], 0)
        self.assertEqual(self.signup_message(ALICE, sid, sheet["sheet_id"], {"body": "Hi"})[0], 400)
        # A child's row naming a team that's gone doesn't break the screen.
        self.set_access(sid, DAN, False)
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"].lower() == DAN.lower())
        self.tables["Players"].items[(sid, dan["player_ids"][0])]["team_id"] = "gone"
        self.assertEqual(self.signup("GET", DAN, sid)[0], 200)

    def test_outbox_send_now_and_interrupted_sends(self):
        sid, team, _other, _sam = self.family_club()
        later = int(time.time() * 1000) + 3600 * 1000
        base = {"channels": ["email"], "groups": ["parents"], "subject": "Hi", "body": "Hello", "send_at": later}
        queued = self.outbox("POST", ALICE, sid, body=base)[1]
        key = (sid, queued["outbox_id"])
        # The sweep claimed it first: "send now" doesn't send a second copy.
        self.tables["Outbox"].items[key]["status"] = "sending"
        count = len(SNS.sent)
        status, _ = self.outbox("PUT", ALICE, sid, queued["outbox_id"], body={"send_at": 0})
        self.assertEqual((status, len(SNS.sent)), (409, count))
        # A send interrupted long ago is marked failed, never re-sent.
        row = self.tables["Outbox"].items[key]
        row.update(claimed_at=int(time.time() * 1000) - 3600 * 1000, send_at=int(time.time() * 1000) - 3600 * 1000, queue="due")
        self.assertEqual(self.messages.handler({"send_due": True}, None), {"sent": 0})
        self.assertEqual((self.tables["Outbox"].items[key]["status"], len(SNS.sent)), ("failed", count))
        # "Send now" on a scheduled one claims it, sends once, and clears the queue.
        queued = self.outbox("POST", ALICE, sid, body=base)[1]
        status, sent = self.outbox("PUT", ALICE, sid, queued["outbox_id"], body={"send_at": 0})
        self.assertEqual((status, sent["status"]), (200, "sent"), sent)
        row = self.tables["Outbox"].items[(sid, queued["outbox_id"])]
        self.assertEqual(("queue" in row, "claimed_at" in row), (False, False))

    def signup_message(self, user, sid, sheet_id, body):
        e = event("POST", user=user, body=body, site_id=sid, sheet_id=sheet_id)
        e["routeKey"] = "POST /sites/{site_id}/signups/{sheet_id}/message"
        result = self.signups.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_signups_team_parents_manage_parents_volunteer(self):
        sid, team, other, _sam = self.family_club()
        tid = team["team_id"]
        gym = call(self.locations, "POST", body={"name": "Main Gym", "address": "1 Court St"}, site_id=sid)[1]["location_id"]
        sheet = {"team_id": tid, "title": "Home game vs Eagles", "date": "2099-01-10", "start_time": "18:00", "end_time": "20:00",
                 "location_id": gym, "notes": "Thanks!", "slots": [{"task": "Snacks", "needed": 2}, {"task": "Clock", "needed": 1}]}
        # Who sees it: the team's parents, Team Parent and coaches, admins;
        # not players or other teams' parents.
        for user in (KID, "gran@example.com"):
            self.assertEqual(self.signup("GET", user, sid)[0], 404, user)
        self.assertEqual(self.signup("GET", "x@y.com", sid)[1]["sheets"], [])
        # Only the Team Parent (their team) and admins create sheets.
        self.assertEqual(self.signup("POST", DAN, sid, body=sheet)[0], 403)
        self.assertEqual(self.signup("POST", ERIN, sid, body=dict(sheet, team_id=other["team_id"]))[0], 403)
        self.assertEqual(self.signup("POST", ERIN, sid, body=dict(sheet, slots=[]))[0], 400)
        self.assertEqual(self.signup("POST", ERIN, sid, body=dict(sheet, slots=[{"task": "Snacks", "needed": 0}]))[0], 400)
        self.assertEqual(self.signup("POST", ERIN, sid, body=dict(sheet, end_time="17:00"))[0], 400)
        self.assertEqual(self.signup("POST", ERIN, sid, body=dict(sheet, location_id="nope"))[0], 400)
        status, made = self.signup("POST", ERIN, sid, body=sheet)
        self.assertEqual((status, made["can_manage"], [s["needed"] for s in made["slots"]]), (201, True, [2, 1]), made)
        self.assertEqual(self.signup("POST", ALICE, sid, body=dict(sheet, title="Admin's"))[0], 201)
        snacks, clock = (s["slot_id"] for s in made["slots"])
        view = self.signup("GET", DAN, sid)[1]
        self.assertEqual([(s["title"], s["can_manage"]) for s in view["sheets"]], [("Admin's", False), ("Home game vs Eagles", False)])
        self.assertEqual(view["locations"][0]["name"], "Main Gym")
        # Parents take spots (once each), names only; full slots close.
        sheet_id = made["sheet_id"]
        status, after = self.signup("POST", DAN, sid, sheet_id, snacks)
        slot = after["slots"][0]
        self.assertEqual((status, slot["filled"], slot["mine"], slot["volunteers"][0]["name"]), (200, 1, True, "Dan Lee"))
        self.assertNotIn("email", slot["volunteers"][0])
        self.assertEqual(self.signup("POST", DAN, sid, sheet_id, snacks)[1]["slots"][0]["filled"], 1)
        self.assertEqual(self.signup("POST", FRAN, sid, sheet_id, snacks)[0], 200)
        status, body = self.signup("POST", ERIN, sid, sheet_id, snacks)
        self.assertEqual((status, "full" in body["error"]), (409, True))
        self.assertEqual(self.signup("POST", ERIN, sid, sheet_id, clock)[0], 200)
        self.assertEqual(self.signup("POST", "x@y.com", sid, sheet_id, clock)[0], 404)
        self.assertEqual(self.signup("POST", ALICE, sid, sheet_id, clock)[0], 403)  # admins aren't parents here
        # Coaches read their teams' sign-ups and who's in; nothing more.
        coach = self.signup("GET", BOB, sid)[1]
        mine = next(s for s in coach["sheets"] if s["sheet_id"] == sheet_id)
        self.assertEqual((mine["can_manage"], mine["slots"][0]["can_sign_up"], mine["slots"][0]["filled"]), (False, False, 2))
        self.assertEqual([t["team_id"] for t in coach["teams"]], ["", tid])  # club-wide sheets too
        self.assertEqual(self.signup("POST", BOB, sid, sheet_id, clock)[0], 403)
        self.assertEqual(self.signup("PUT", BOB, sid, sheet_id, body={"title": "x"})[0], 403)
        self.assertEqual(self.signup("POST", BOB, sid, body=sheet)[0], 403)
        call(self.teams, "PUT", body={"coach_emails": []}, site_id=sid, team_id=tid)
        self.assertNotIn(sheet_id, [s["sheet_id"] for s in self.signup("GET", BOB, sid)[1]["sheets"]])
        # Can't lower below or remove a slot with volunteers; can add slots.
        status, body = self.signup("PUT", ERIN, sid, sheet_id, body={"slots": [{"slot_id": snacks, "task": "Snacks", "needed": 1},
                                                                             {"slot_id": clock, "task": "Clock", "needed": 1}]})
        self.assertEqual((status, "already has 2" in body["error"]), (400, True))
        self.assertEqual(self.signup("PUT", ERIN, sid, sheet_id, body={"slots": [{"slot_id": snacks, "task": "Snacks", "needed": 2}]})[0], 400)
        status, edited = self.signup("PUT", ERIN, sid, sheet_id, body={"title": "Home game", "slots": [
            {"slot_id": snacks, "task": "Snacks", "needed": 3}, {"slot_id": clock, "task": "Clock", "needed": 1},
            {"task": "Book", "needed": 1}]})
        self.assertEqual((status, [s["filled"] for s in edited["slots"]]), (200, [2, 1, 0]), edited)
        self.assertEqual(self.signup("PUT", DAN, sid, sheet_id, body={"title": "x"})[0], 403)
        self.assertEqual(self.signup("PUT", ERIN, sid, sheet_id, body={"title": "x", "revision": 1})[0], 409)
        # Volunteers drop out; Team Parents remove anyone (by opaque id).
        self.assertEqual(self.signup("DELETE", FRAN, sid, sheet_id, snacks)[1]["slots"][0]["filled"], 1)
        dan_id = edited["slots"][0]["volunteers"][0]["id"]
        self.assertEqual(self.signup("DELETE", FRAN, sid, sheet_id, snacks, query={"person": dan_id})[0], 403)
        self.assertEqual(self.signup("DELETE", ERIN, sid, sheet_id, snacks, query={"person": dan_id})[1]["slots"][0]["filled"], 0)
        # A disabled parent loses it; past sign-ups are closed.
        self.set_access(sid, FRAN, True)
        self.assertEqual(self.signup("GET", FRAN, sid)[0], 404)
        self.tables["Signups"].items[(sid, sheet_id)]["date"] = "2020-01-01"
        status, body = self.signup("POST", DAN, sid, sheet_id, snacks)
        self.assertEqual((status, "passed" in body["error"]), (403, True))
        self.assertTrue(next(s for s in self.signup("GET", DAN, sid)[1]["sheets"] if s["sheet_id"] == sheet_id)["past"])
        # A Team Parent flag only works while they're a parent of the team.
        self.assertEqual(self.signup("DELETE", DAN, sid, sheet_id)[0], 403)
        self.assertEqual(self.signup("DELETE", ERIN, sid, sheet_id)[0], 204)
        self.assertNotIn((sid, sheet_id), self.tables["Signups"].items)

    def bill(self, method, user, sid, entry_id=None, body=None, family=False):
        path = {k: v for k, v in (("site_id", sid), ("entry_id", entry_id)) if v}
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} /sites/{{site_id}}/{'family/billing' if family else 'billing'}{'/{entry_id}' if entry_id else ''}"
        result = self.billing.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def pay(self, method, user, sid, payment_id=None, body=None, suffix=""):
        """Online payment routes (family/billing/checkout...)."""
        path = {k: v for k, v in (("site_id", sid), ("payment_id", payment_id)) if v}
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} /sites/{{site_id}}/family/billing/checkout" + ("/{payment_id}" if payment_id else "") + suffix
        result = self.billing.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_credits_and_refunds_never_give_money_away(self):
        sid, _team, _other, _sam = self.family_club()
        self.accountant(sid)
        fid = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")["family_id"]

        def post(**body):
            return self.bill("POST", ALICE, sid, body=body)

        def balance():
            return next(f for f in self.bill("GET", ALICE, sid)[1]["families"] if f["family_id"] == fid)["balance_cents"]

        status, made = post(kind="charge", family_id=fid, amount_cents=5000, description="Dues")
        self.assertEqual(status, 201, made)
        # A credit is at most what the family owes: never a negative balance.
        self.assertEqual(post(kind="credit", family_id=fid, amount_cents=5001, description="Scholarship")[0], 400)
        self.assertEqual(post(kind="credit", family_id=fid, amount_cents=5000, description="Scholarship")[0], 201)
        self.assertEqual(post(kind="credit", family_id=fid, amount_cents=1, description="More")[0], 400)  # nothing owed
        # The charge voided leaves the credit, but a refund only returns money paid in.
        charge = made["entries"][0]["entry_id"]
        self.assertEqual(self.bill("PUT", ALICE, sid, entry_id=charge, body={"void": True, "reason": "Billed twice"})[0], 200)
        self.assertEqual(balance(), -5000)
        self.assertEqual(post(kind="refund", family_id=fid, amount_cents=1000, method="check")[0], 400)
        self.assertEqual(post(kind="payment", family_id=fid, amount_cents=3000, method="check")[0], 201)
        self.assertEqual(post(kind="refund", family_id=fid, amount_cents=3001, method="check")[0], 400)
        self.assertEqual(post(kind="refund", family_id=fid, amount_cents=3000, method="check")[0], 201)
        self.assertEqual(post(kind="refund", family_id=fid, amount_cents=1, method="check")[0], 400)
        # Two at once on the same balance: the second is refused, not written.
        self.tables["Ledger"].put_item(Item={"site_id": sid, "entry_id": f"adj-{fid}-3", "family_id": fid, "kind": "charge",
                                             "amount_cents": 6000, "date": "2026-12-01", "description": "Camp"})
        self.assertEqual(post(kind="credit", family_id=fid, amount_cents=500, description="Sibling discount")[0], 409)
        self.assertEqual(balance(), 1000)

    def test_refunds_recurring_bills_reminders_and_bill_codes(self):
        sid, team, _other, _sam = self.family_club()
        self.accountant(sid)
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        fid = dan["family_id"]
        # Refunds: at most the family's credit; they raise the balance.
        self.bill("POST", ALICE, sid, body={"kind": "payment", "family_id": fid, "amount_cents": 5000, "method": "check"})
        self.assertEqual(self.bill("POST", ALICE, sid, body={"kind": "refund", "family_id": fid, "amount_cents": 6000})[0], 400)
        status, made = self.bill("POST", ALICE, sid, body={"kind": "refund", "family_id": fid, "amount_cents": 5000,
                                                           "method": "check", "reference": "1042"})
        self.assertEqual(status, 201, made)
        family = next(f for f in self.bill("GET", ALICE, sid)[1]["families"] if f["family_id"] == fid)
        self.assertEqual(family["balance_cents"], 0)
        # A recurring bill for the team posts each month once, on its day.
        self.assertEqual(self.bill_route("POST", sid, "schedules", {"description": "", "amount_cents": 100, "team_id": team["team_id"]})[0], 400)
        status, sched = self.bill_route("POST", sid, "schedules", {"description": "Dues", "amount_cents": 2000, "team_id": team["team_id"],
                                                                    "day": 5, "due_days": 10, "start_month": "2027-01"})
        self.assertEqual(status, 201, sched)
        self.billing.common.club_today = lambda site: "2027-01-04"
        self.assertEqual(self.billing.handler({"billing_daily": True}, None)["posted"], 0)  # not its day yet
        self.billing.common.club_today = lambda site: "2027-01-06"
        first = self.billing.handler({"billing_daily": True}, None)["posted"]
        self.assertGreater(first, 0)
        self.assertEqual(self.billing.handler({"billing_daily": True}, None)["posted"], 0)  # once a month
        charge = next(e for e in self.tables["Ledger"].items.values() if e.get("schedule_id") == sched["schedule_id"])
        self.assertEqual((charge["description"], charge["date"], charge["due_date"]), ("Dues (January 2027)", "2027-01-05", "2027-01-15"))
        # Overdue reminders: only when on, then at most every N days.
        self.billing.common.club_today = lambda site: "2027-01-20"
        self.assertEqual(self.billing.handler({"billing_daily": True}, None)["reminded"], 0)
        self.assertEqual(self.bill_route("PUT", sid, "settings", {"overdue_reminders": "on", "every_days": 7})[0], 200)
        SNS.sent.clear()
        self.assertGreater(self.billing.handler({"billing_daily": True}, None)["reminded"], 0)
        self.assertIn("payment overdue", SNS.sent[-1]["subject"])
        self.assertEqual(self.billing.handler({"billing_daily": True}, None)["reminded"], 0)
        # A discount code for bills: a credit, counted once per family.
        e = event("POST", user=ALICE, site_id=sid, body={"code": "HALF", "kind": "percent", "percent": 50, "applies": ["bills"], "per_family": 1})
        e["routeKey"] = "POST /sites/{site_id}/discounts"
        self.assertEqual(self.registrations_handler().handler(e, None)["statusCode"], 201)
        owed = next(f for f in self.bill("GET", ALICE, sid)[1]["families"] if f["family_id"] == fid)["balance_cents"]
        status, credit = self.bill_code(sid, {"family_id": fid, "code": "half"})
        self.assertEqual((status, credit["amount_cents"], credit["kind"]), (201, owed // 2, "credit"), credit)
        self.assertEqual(self.bill_code(sid, {"family_id": fid, "code": "HALF"})[0], 400)
        # One for another family is refused.
        table = self.tables["Discounts"].items
        table[(sid, "THEIRS")] = {**table[(sid, "HALF")], "code": "THEIRS", "family_id": "other", "uses": 0}
        self.assertIn("another family", self.bill_code(sid, {"family_id": fid, "code": "THEIRS"})[1]["error"])

    def registrations_handler(self):
        return load_handler("registrations")

    def bill_route(self, method, sid, what, body):
        e = event(method, user=ALICE, body=body, site_id=sid)
        e["routeKey"] = f"{method} /sites/{{site_id}}/billing/{what}"
        result = self.billing.handler(e, None)
        return result["statusCode"], json.loads(result["body"]) if result["body"] else {}

    def bill_code(self, sid, body):
        e = event("POST", user=DAN, body=body, site_id=sid)
        e["routeKey"] = "POST /sites/{site_id}/family/billing/code"
        result = self.billing.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def give(self, method, user, sid, payment_id=None, body=None, suffix=""):
        path = {k: v for k, v in (("site_id", sid), ("payment_id", payment_id)) if v}
        e = event(method, user=user, body=body, **path)
        route = "/sites/{site_id}/give" + ("/checkout" if payment_id or (method == "POST") else "")
        e["routeKey"] = f"{method} {route}{'/{payment_id}' if payment_id else ''}{suffix}"
        result = self.billing.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_giving_and_the_store_from_the_public_site(self):
        sid, _team, _other, _sam = self.family_club()
        stranger = "fan@example.com"  # signed in, not on the club
        shirt = {"name": "Team shirt", "price_cents": 2500, "description": "Cotton", "on": "on"}
        hidden = {"name": "Old hat", "price_cents": 1000, "on": ""}
        # Only admins set up the store (money); Club Managers can't.
        self.tables["Staff"].put_item(Item={"site_id": sid, "email": CAROL, "roles": ["club_manager"]})
        self.assertEqual(call(self.sites, "PUT", user=CAROL, body={"info": {"store": [shirt]}}, site_id=sid)[0], 403)
        self.assertEqual(call(self.sites, "PUT", body={"info": {"store": [shirt, hidden], "nonprofit": "on", "ein": "12-3456789"}},
                              site_id=sid)[0], 200)
        info = self.give("GET", stranger, sid)[1]
        self.assertEqual((info["gifts"], [i["name"] for i in info["store"]]), (["donation", "support"], ["Team shirt"]), info)
        shirt_id = info["store"][0]["item_id"]
        # A donation: $1 up; checkout on the give screen; only the giver opens it.
        self.assertEqual(self.give("POST", stranger, sid, body={"gift": "donation", "amount_cents": 50})[0], 400)
        status, gift = self.give("POST", stranger, sid, body={"gift": "donation", "amount_cents": 5000, "name": "A Fan"})
        self.assertEqual((status, gift["checkout_url"]), (201, f"#/club/{sid}/give/pay/{gift['payment_id']}"), gift)
        self.assertEqual(self.give("GET", DAN, sid, gift["payment_id"])[0], 404)
        SNS.sent.clear()
        status, paid = self.give("POST", stranger, sid, gift["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        self.assertEqual((status, paid["status"]), (200, "paid"), paid)
        [entry] = [e for e in self.tables["Ledger"].items.values() if e.get("payment_id") == gift["payment_id"]]
        self.assertEqual((entry["kind"], entry["purpose"], entry["family_id"], entry["donor_name"], entry["amount_cents"]),
                         ("donation", "donation", "", "A Fan", 5000))
        self.assertIn("EIN 12-3456789", SNS.sent[-1]["message"])
        # A store order: prices from Club Info, never the request; hidden items refused.
        self.assertEqual(self.give("POST", stranger, sid, body={"gift": "store", "items": [
            {"item_id": [i for i in self.tables["Sites"].items[(sid,)]["info"]["store"] if i["name"] == "Old hat"][0]["item_id"],
             "quantity": 1}]})[0], 400)
        status, order = self.give("POST", stranger, sid, body={"gift": "store", "note": "Size M",
                                                               "items": [{"item_id": shirt_id, "quantity": 2, "price_cents": 1}]})
        self.assertEqual((status, order["amount_cents"]), (201, 5000), order)
        self.give("POST", stranger, sid, order["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        [sale] = [e for e in self.tables["Ledger"].items.values() if e.get("payment_id") == order["payment_id"]]
        self.assertEqual((sale["kind"], sale["description"], sale["note"]), ("sale", "Store: 2 × Team shirt", "Size M"))
        # Sizes and colors: kept once each, picked per line, on the sale and the receipt.
        kit = {"name": "Jersey", "price_cents": 4000, "on": "on", "sizes": ["YM", " ym ", "AL", "", 3], "colors": ["Navy", "White"]}
        call(self.sites, "PUT", body={"info": {"store": [{**shirt, "item_id": shirt_id}, kit], "nonprofit": "on"}}, site_id=sid)
        jersey = self.give("GET", stranger, sid)[1]["store"][1]
        self.assertEqual((jersey["sizes"], jersey["colors"]), (["YM", "AL"], ["Navy", "White"]))
        line = {"item_id": jersey["item_id"], "quantity": 1}
        for bad in ({}, {"size": "YM"}, {"size": "XXL", "color": "Navy"}, {"color": "Navy"}):
            status, refused = self.give("POST", stranger, sid, body={"gift": "store", "items": [{**line, **bad}]})
            self.assertEqual(status, 400, bad)
            self.assertIn("Jersey: pick a", refused["error"])
        status, order = self.give("POST", stranger, sid, body={"gift": "store", "items": [
            {**line, "size": "YM", "color": "Navy"}, {**line, "quantity": 2, "size": "AL", "color": "White"}, {"item_id": shirt_id, "quantity": 1, "size": "x"}]})
        self.assertEqual((status, order["amount_cents"]), (201, 14500), order)
        self.give("POST", stranger, sid, order["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        [sale] = [e for e in self.tables["Ledger"].items.values() if e.get("payment_id") == order["payment_id"]]
        self.assertEqual(sale["description"], "Store: 1 × Jersey (YM, Navy), 2 × Jersey (AL, White), 1 × Team shirt")
        self.assertIn("Jersey (AL, White)", SNS.sent[-1]["message"])
        # Dates: on sale from the first day through the last, refused outside them.
        day = lambda n: (datetime.now(ZoneInfo("America/Los_Angeles")).date() + timedelta(days=n)).isoformat()  # noqa: E731
        for start, end, there in ((day(0), day(0), True), (day(1), "", False), ("", day(-1), False), (day(-3), day(3), True), ("", "", True)):
            dated = {**shirt, "item_id": shirt_id, "start_date": start, "end_date": end}
            self.assertEqual(call(self.sites, "PUT", body={"info": {"store": [dated, {**kit, "item_id": jersey["item_id"]}], "nonprofit": "on"}}, site_id=sid)[0], 200)
            self.assertEqual("Team shirt" in [i["name"] for i in self.give("GET", stranger, sid)[1]["store"]], there, (start, end))
            status = self.give("POST", stranger, sid, body={"gift": "store", "items": [{"item_id": shirt_id, "quantity": 1}]})[0]
            self.assertEqual(status, 201 if there else 400, (start, end))
        for start, end in ((day(2), day(1)), ("soon", ""), ("", "2026-02-30"), ("2026-1-5", "")):
            self.assertEqual(call(self.sites, "PUT", body={"info": {"store": [{**shirt, "start_date": start, "end_date": end}]}}, site_id=sid)[0], 400)
        many = {**kit, "sizes": [str(n) for n in range(25)]}
        self.assertEqual(call(self.sites, "PUT", body={"info": {"store": [many]}}, site_id=sid)[0], 400)
        # Staff see both; no family's balance changes.
        view = self.bill("GET", ALICE, sid)[1]
        self.assertEqual({e["kind"] for e in view["entries"] if e.get("donor_email")}, {"donation", "sale"})
        self.assertEqual(view["totals"]["outstanding_cents"], 0)
        # Not a non-profit: support payments only.
        call(self.sites, "PUT", body={"info": {"store": [], "nonprofit": ""}}, site_id=sid)
        self.assertEqual(self.give("POST", stranger, sid, body={"gift": "donation", "amount_cents": 500})[0], 400)
        self.assertEqual(self.give("POST", stranger, sid, body={"gift": "support", "amount_cents": 500})[0], 201)

    def test_online_payments_with_the_mock_provider(self):
        sid, team, other, sam = self.family_club()
        self.accountant(sid)
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        fid = dan["family_id"]
        self.bill("POST", ALICE, sid, body={"kind": "charge", "family_id": fid, "amount_cents": 12000, "description": "Uniform"})
        ledger = lambda: [e for e in self.tables["Ledger"].items.values() if e["kind"] == "payment"]  # noqa: E731
        # The statement says online payments are on, in test mode.
        online = self.bill("GET", DAN, sid, family=True)[1]["online"]
        self.assertEqual((online["provider"], online["test_mode"]), ("mock", True))
        # Checkout: own family, $1 up to the balance.
        self.assertEqual(self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 50})[0], 400)
        self.assertEqual(self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 12001})[0], 400)
        self.assertEqual(self.pay("POST", BOB, sid, body={"family_id": fid, "amount_cents": 5000})[0], 404)
        status, checkout = self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 5000})
        self.assertEqual((status, checkout["status"], checkout["amount_cents"]), (201, "open", 5000), checkout)
        pid = checkout["payment_id"]
        self.assertEqual(checkout["checkout_url"], f"#/sites/{sid}/parent/billing/pay/{pid}")
        self.assertEqual(self.pay("GET", BOB, sid, pid)[0], 404)  # not their family
        # A real (non-test) card is refused and nothing is stored; a decline keeps it open.
        status, body = self.pay("POST", DAN, sid, pid, {"card_number": "5555 5555 5555 4444"}, "/pay")
        self.assertEqual((status, "test card" in body["error"]), (400, True))
        self.assertNotIn("5555", json.dumps(list(self.tables["Payments"].items.values()), default=str))
        status, body = self.pay("POST", DAN, sid, pid, {"card_number": "4000 0000 0000 0002"}, "/pay")
        self.assertEqual((status, body["payment"]["status"], ledger()), (402, "open", []))
        # Success: one ledger payment, once.
        status, paid = self.pay("POST", DAN, sid, pid, {"card_number": "4242 4242 4242 4242"}, "/pay")
        self.assertEqual((status, paid["status"], paid["last4"]), (200, "paid", "4242"), paid)
        self.assertEqual(self.pay("POST", DAN, sid, pid, {"card_number": "4242424242424242"}, "/pay")[1]["status"], "paid")
        [entry] = ledger()
        self.assertEqual((entry["amount_cents"], entry["method"], entry["payment_id"], entry["family_id"]), (5000, "card", pid, fid))
        # The Activity log has the decline and the second try, without card numbers.
        failed = lambda: sorted((r["outcome"], r["last4"], r["amount_cents"], r["actor"]) for r in self.tables["AuditLog"].items.values()  # noqa: E731
                                 if r.get("outcome"))
        self.assertEqual(failed(), [("declined", "0002", 5000, DAN), ("stopped", "", 5000, DAN)])
        self.assertNotIn("4242424242424242", json.dumps(list(self.tables["AuditLog"].items.values()), default=str))
        self.assertNotIn("audit", body)
        # Billing lists them for staff, outside every total; families don't get them.
        books = self.bill("GET", ALICE, sid)[1]
        self.assertEqual([(f["kind"], f["outcome"], f["last4"], f["amount_cents"], f["family_id"]) for f in books["failed"]],
                         [("failed", "declined", "0002", 5000, fid), ("failed", "stopped", "", 5000, fid)])
        self.assertEqual(books["totals"]["received_month_cents"], 5000)
        self.assertFalse([e for e in books["entries"] if e["kind"] == "failed"])
        self.assertNotIn("failed", self.bill("GET", DAN, sid, family=True)[1])
        self.assertNotIn("tries", json.dumps([paid, self.pay("GET", DAN, sid, pid)[1]]))
        self.assertIn("Test mode", entry["reference"])
        statement = self.bill("GET", DAN, sid, family=True)[1]["families"][0]
        self.assertEqual(statement["balance_cents"], 7000)
        # Staff see it in Billing.
        self.assertEqual(self.bill("GET", ALICE, sid)[1]["totals"]["outstanding_cents"], 7000)
        # The balance changing under an open checkout closes it; old ones expire.
        status, second = self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 7000})
        self.bill("POST", ALICE, sid, body={"kind": "payment", "family_id": fid, "amount_cents": 7000, "method": "check"})
        status, body = self.pay("POST", DAN, sid, second["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        self.assertEqual((status, self.pay("GET", DAN, sid, second["payment_id"])[1]["status"]), (400, "canceled"))
        self.assertEqual(failed()[-1], ("stopped", "", 7000, DAN))  # the family had paid by check
        self.bill("POST", ALICE, sid, body={"kind": "charge", "family_id": fid, "amount_cents": 3000, "description": "Fee"})
        third = self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 3000})[1]
        self.tables["Payments"].items[(sid, third["payment_id"])]["expires_at"] = 1
        self.assertEqual(self.pay("POST", DAN, sid, third["payment_id"], {"card_number": "4242424242424242"}, "/pay")[0], 400)
        self.assertEqual(self.pay("GET", DAN, sid, third["payment_id"])[1]["status"], "expired")
        self.assertEqual(len(ledger()), 2)  # the online one and the check
        # Off: no provider, no checkout.
        self.billing.payment_provider = lambda: None
        self.assertIsNone(self.bill("GET", DAN, sid, family=True)[1]["online"])
        self.assertEqual(self.pay("POST", DAN, sid, body={"family_id": fid, "amount_cents": 3000})[0], 400)

    def test_billing_ledger_balances_and_statements(self):
        sid, team, other, sam = self.family_club()
        self.accountant(sid)
        self.add_staff(sid, CAROL, "accounting")
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        fid = dan["family_id"]
        # Admins and Accounting only.
        for user in (BOB, DAN, KID):
            self.assertIn(self.bill("GET", user, sid)[0], (403, 404), user)
        # Bills: a team (one per child in a family), one family; validation.
        self.assertEqual(self.bill("POST", CAROL, sid, body={"kind": "charge", "amount_cents": 0, "description": "x", "family_id": fid})[0], 400)
        self.assertEqual(self.bill("POST", CAROL, sid, body={"kind": "charge", "amount_cents": 100, "family_id": fid})[0], 400)
        status, made = self.bill("POST", CAROL, sid, body={"kind": "charge", "team_id": team["team_id"], "amount_cents": 12000,
                                                         "description": "Uniform", "date": "2026-11-01", "due_date": "2026-12-01"})
        self.assertEqual((status, len(made["entries"]), made["skipped"]), (201, 2, []), made)  # Sam (Dan's) and Jo (Erin's)
        self.assertEqual(len({e["batch_id"] for e in made["entries"]}), 1)
        self.assertEqual(self.bill("POST", ALICE, sid, body={"kind": "charge", "family_id": fid, "amount_cents": 5000,
                                                           "description": "Tournament", "date": "2026-12-01", "due_date": "2099-01-01"})[0], 201)
        status, everyone = self.bill("POST", ALICE, sid, body={"kind": "charge", "all": True, "amount_cents": 1000, "description": "Fundraiser",
                                                              "date": "2026-12-02"})
        self.assertEqual((status, len(everyone["entries"])), (201, 3))
        # Payments and credits: one family only, pay oldest due first.
        self.assertEqual(self.bill("POST", CAROL, sid, body={"kind": "payment", "team_id": team["team_id"], "amount_cents": 1})[0], 400)
        self.assertEqual(self.bill("POST", CAROL, sid, body={"kind": "payment", "family_id": fid, "amount_cents": 100, "method": "gold"})[0], 400)
        status, paid = self.bill("POST", CAROL, sid, body={"kind": "payment", "family_id": fid, "amount_cents": 10000, "method": "check",
                                                         "reference": "#1021", "note": "Dropped at practice",
                                                         "date": datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()})  # this month
        self.assertEqual(status, 201, paid)
        self.assertEqual(self.bill("POST", CAROL, sid, body={"kind": "credit", "family_id": fid, "amount_cents": 2000,
                                                           "description": "Sibling discount"})[0], 201)
        view = self.bill("GET", CAROL, sid)[1]
        row = next(f for f in view["families"] if f["family_id"] == fid)
        # 120 + 50 + 10 billed, 100 + 20 in: 60 left; the uniform (due Dec 1, past) is paid off first.
        self.assertEqual((row["billed_cents"], row["received_cents"], row["balance_cents"], row["overdue_cents"]), (18000, 12000, 6000, 0))
        charges = {e["description"]: e for e in view["entries"] if e["family_id"] == fid and e["kind"] == "charge"}
        self.assertEqual([charges[d]["status"] for d in ("Uniform", "Fundraiser", "Tournament")], ["paid", "due", "due"])
        self.assertEqual(charges["Uniform"]["player_name"], "Sam Lee")
        self.assertEqual(view["totals"]["received_month_cents"], 10000)
        erin = next(f for f in view["families"] if f["name"] == "Erin")
        self.assertEqual(erin["overdue_cents"], 12000)  # unpaid uniform, past due
        # Amounts never change: void and re-enter; voided entries don't count.
        self.assertEqual(self.bill("PUT", CAROL, sid, paid["entries"][0]["entry_id"], body={"amount_cents": 1})[0], 400)
        self.assertEqual(self.bill("PUT", CAROL, sid, paid["entries"][0]["entry_id"], body={"void": True})[0], 400)
        status, voided = self.bill("PUT", CAROL, sid, paid["entries"][0]["entry_id"], body={"void": True, "reason": "Bounced"})
        self.assertEqual((status, voided["voided_by"]), (200, CAROL))
        self.assertEqual(self.bill("PUT", CAROL, sid, paid["entries"][0]["entry_id"], body={"note": "x"})[0], 400)
        row = next(f for f in self.bill("GET", ALICE, sid)[1]["families"] if f["family_id"] == fid)
        self.assertEqual((row["balance_cents"], row["overdue_cents"]), (16000, 10000))
        # Parents: their own statement, no internal notes or voided entries,
        # the club's payment methods; Accounting edits words.
        status, mine = self.bill("GET", FRAN, sid, family=True)
        self.assertEqual(status, 200, mine)
        self.assertEqual([f["family_id"] for f in mine["families"]], [fid])
        entries = mine["families"][0]["entries"]
        self.assertFalse(any("note" in e or "created_by" in e or e.get("voided_at") for e in entries))
        self.assertEqual(mine["families"][0]["balance_cents"], 16000)
        self.assertEqual(self.bill("GET", KID, sid, family=True)[0], 404)
        self.set_access(sid, FRAN, True)
        self.assertEqual(self.bill("GET", FRAN, sid, family=True)[0], 404)
        self.assertEqual(self.bill("POST", DAN, sid, body={"kind": "payment", "family_id": fid, "amount_cents": 1})[0], 404)

    def test_messages_cleanup_removes_files(self):
        from datetime import datetime as dt, timedelta, timezone as tz
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        call(self.teams, "PUT", body={"players_group": True}, site_id=sid, team_id=tid)
        # An upload never attached, from two days ago: deleted with its file.
        stale = self.attach(BOB, sid, tid)[1]
        row = self.tables["Messages"].items[(sid, f"a#{tid}#{stale['attachment_id']}")]
        row["created_at"] -= 2 * 24 * 3600 * 1000
        fresh = self.attach(BOB, sid, tid)[1]
        attached = self.attach(BOB, sid, tid)[1]
        self.assertEqual(self.msg("POST", BOB, sid, tid, "players", body={"body": "x", "attachments": [attached["attachment_id"]]})[0], 201)
        self.messages.handler({"cleanup": True}, None)
        self.assertNotIn(stale["upload"]["fields"]["key"], self.s3.versions)
        self.assertNotIn((sid, f"a#{tid}#{stale['attachment_id']}"), self.tables["Messages"].items)
        self.assertIn(fresh["upload"]["fields"]["key"], self.s3.versions)
        self.assertIn(attached["upload"]["fields"]["key"], self.s3.versions)
        # A team album: kept after the season, until the club deletes it or the team is gone.
        album_key = f"files/{sid}/teams/{tid}/albums/al1/it1"
        self.s3.upload_version(album_key, content_type="image/jpeg")
        self.tables["Messages"].put_item(Item={"site_id": sid, "msg_key": f"g#{tid}#al1", "team_id": tid, "title": "Tournament"})
        # Past the season's retention: the messages and their files go, the album stays.
        today = dt.now(tz.utc).date()
        self.tables["Seasons"].put_item(Item={"site_id": sid, "season_id": "s1", "name": "Old", "start_date": "2020-01-01",
                                              "end_date": (today - timedelta(days=200)).isoformat()})
        self.tables["Teams"].items[(sid, tid)]["season_id"] = "s1"
        self.messages.handler({"cleanup": True}, None)
        self.assertEqual([k for k in self.s3.versions if k.startswith(f"files/{sid}/teams/")], [album_key])
        self.assertEqual([k[1] for k in self.tables["Messages"].items if k[0] == sid], [f"g#{tid}#al1"])
        # The team deleted: its album goes too.
        del self.tables["Teams"].items[(sid, tid)]
        self.messages.handler({"cleanup": True}, None)
        self.assertFalse(any(k.startswith(f"files/{sid}/teams/") for k in self.s3.versions))
        self.assertFalse(any(k[0] == sid for k in self.tables["Messages"].items))

    def test_messages_after_the_season(self):
        from datetime import datetime as dt, timedelta, timezone as tz
        sid, team, _other, _sam = self.family_club()
        tid = team["team_id"]
        self.assertEqual(self.msg("POST", BOB, sid, tid, "announcements", body={"body": "Last game Saturday"})[0], 201)
        today = dt.now(tz.utc).date()
        season = {"site_id": sid, "season_id": "s1", "name": "Fall", "start_date": "2020-01-01", "end_date": (today - timedelta(days=10)).isoformat()}
        self.tables["Seasons"].put_item(Item=season)
        self.tables["Teams"].items[(sid, tid)]["season_id"] = "s1"
        view = self.team_view(DAN, sid, tid)
        self.assertEqual((view["state"], view["season_end"]), ("closed", season["end_date"]))
        self.assertFalse(any(c["can_post"] for c in self.team_view(BOB, sid, tid)["channels"]))
        status, body = self.msg("POST", BOB, sid, tid, "announcements", body={"body": "x"})
        self.assertEqual((status, "read-only" in body["error"]), (403, True))
        self.assertEqual(len(self.msg("GET", DAN, sid, tid, "announcements")[1]["messages"]), 1)
        # Past the retention window: hidden, then deleted by the daily cleanup.
        self.tables["Seasons"].items[(sid, "s1")]["end_date"] = (today - timedelta(days=self.messages.RETENTION_DAYS + 5)).isoformat()
        self.assertIsNone(self.team_view(ALICE, sid, tid))
        self.assertEqual(self.msg("GET", DAN, sid, tid, "announcements")[0], 404)
        self.assertTrue(any(k[0] == sid for k in self.tables["Messages"].items))
        self.assertEqual(self.messages.handler({"cleanup": True}, None)["deleted"], 5)  # message, two read markers, its thread and the team's list of them
        self.assertFalse(any(k[0] == sid for k in self.tables["Messages"].items))
        # A cleanup call can't come through the API.
        e = event("GET", user=ALICE, site_id=sid)
        e["cleanup"] = True
        self.assertEqual(self.messages.handler(with_route(self.messages, e), None)["statusCode"], 200)

    def test_sponsor_levels_and_messages(self):
        sid = self.published_club()
        gold = {"name": " Gold ", "price_cents": 100000, "start_date": "2026-12-01", "end_date": " 2027-06-30 ", "description": "Our top level", "benefits": ["Large logo", " ", "3 events"],
                "event_limit": 2, "message_limit": 20, "junk": "x"}
        for bad in ([{"name": "A", "price_cents": -1}], [{"name": "A", "event_limit": "3"}], [{"name": "A", "message_limit": True}],
                    [{"name": "A", "benefits": "x"}], [{"name": "A", "benefits": ["b"] * 13}], [{"name": str(i)} for i in range(31)],
                    [{"name": "A", "start_date": "2027-02-30"}], [{"name": "A", "end_date": "1/1/2027"}],
                    [{"name": "A", "start_date": "2027-06-01", "end_date": "2027-01-01"}]):
            self.assertEqual(self.set_levels(sid, bad)[0], 400, bad)
        status, saved = self.set_levels(sid, [gold, "Friend", {"name": ""}])
        self.assertEqual(status, 200)
        self.assertEqual(saved["sponsor_tiers"], ["Gold", "Friend"])
        self.assertTrue(saved["sponsor_levels"][0].pop("level_id"))
        self.assertEqual(saved["sponsor_levels"][0], {"name": "Gold", "price_cents": 100000, "description": "Our top level",
                                                       "benefits": ["Large logo", "3 events"], "event_limit": 2, "message_limit": 20,
                                                       "start_date": "2026-12-01", "end_date": "2027-06-30"})
        # The older names-only save keeps the details of levels it keeps.
        e = event("PUT", body={"tiers": ["Friend", "Gold"]}, site_id=sid)
        e["routeKey"] = "PUT /sites/{site_id}/sponsor-tiers"
        levels = json.loads(self.sponsors.handler(e, None)["body"])["sponsor_levels"]
        self.assertEqual((levels[0]["name"], levels[1]["event_limit"]), ("Friend", 2))
        # Messages: up to the level's limit (none for Friend).
        post = lambda body: call(self.sponsors, "POST", site_id=sid, body=body)
        self.assertEqual(post({"name": "Long", "tier": "Gold", "message": "x" * 21})[0], 400)
        status, smiles = post({"name": "Smiles", "tier": "Gold", "message": "  Free checkups  ", "website": "https://smiles.example"})
        self.assertEqual((status, smiles["message"]), (201, "Free checkups"))
        status, friend = post({"name": "Friend Co", "tier": "Friend", "message": "y" * 300})
        self.assertEqual(status, 201)
        # Moving to a level with a shorter limit needs a shorter message.
        self.assertEqual(call(self.sponsors, "PUT", site_id=sid, sponsor_id=friend["sponsor_id"], body={"tier": "Gold"})[0], 400)

        # Sponsor events: admins and content editors link them; the level caps them.
        self.add_staff(sid, BOB, "content_editor")
        team_id = call(self.teams, "POST", site_id=sid, body={"name": "Black"})[1]["team_id"]
        self.add_staff(sid, CAROL, "coach")
        call(self.teams, "PUT", site_id=sid, team_id=team_id, body={"coach_emails": [CAROL]})
        ev = lambda user=ALICE, **extra: call(self.schedule, "POST", user=user, site_id=sid,
                                              body=dict({"kind": "event", "title": "Smile Day", "date": "2027-01-05", "sponsor_id": smiles["sponsor_id"]}, **extra))
        self.assertEqual(ev(sponsor_id="nope")[0], 400)
        status, first = ev(user=BOB)
        self.assertEqual((status, first["sponsor_id"]), (201, smiles["sponsor_id"]))
        status, coach_event = ev(user=CAROL, team_id=team_id)  # coaches can't link a sponsor
        self.assertEqual((status, coach_event["sponsor_id"]), (201, ""))
        self.assertEqual(ev()[0], 201)
        status, body = ev()
        self.assertEqual(status, 400)
        self.assertIn("includes 2 events", body["error"])
        # Editing a counted event is fine; a game drops the link.
        self.assertEqual(call(self.schedule, "PUT", site_id=sid, game_id=first["game_id"], body={"title": "Smile Day!"})[0], 200)
        status, game = call(self.schedule, "PUT", site_id=sid, game_id=first["game_id"], body={"kind": "game", "opponent": "X", "team_id": team_id})
        self.assertEqual((status, game["sponsor_id"]), (200, ""))
        self.assertEqual(ev()[0], 201)  # a slot opened
        # Outside its level's dates: not counted.
        self.assertEqual(ev(date="2027-07-01")[0], 201)
        # Friend has no limit set.
        for _ in range(3):
            self.assertEqual(ev(sponsor_id=friend["sponsor_id"])[0], 201)

        # Live: the message on cards, "Sponsored by" in the event's popup.
        call(self.pages, "PUT", site_id=sid, page_id=self.home_page(sid)["page_id"],
             body={"blocks": [{"id": "s", "type": "sponsors", "props": {"layout": "cards"}},
                              {"id": "f", "type": "feed", "props": {"types": ["events"]}}]})
        call(self.publish, "POST", site_id=sid)
        html = self.s3.objects["my-club/index.html"].decode()
        self.assertIn('<div class="sb-sponsor-message"><p>Free checkups</p></div>', html)
        self.assertIn("Sponsored by <a", html)
        call(self.sponsors, "PUT", site_id=sid, sponsor_id=smiles["sponsor_id"], body={"message": "New"})
        self.assertEqual(self.refresh(sid), "republished")

        # Sponsor packages: levels that haven't ended, live like the sponsors.
        call(self.pages, "PUT", site_id=sid, page_id=self.home_page(sid)["page_id"],
             body={"blocks": [{"id": "k", "type": "packages", "props": {"buttonText": "Join", "buttonUrl": "mailto:{{club.email}}"}}]})
        call(self.publish, "POST", site_id=sid)
        html = self.s3.objects["my-club/index.html"].decode()
        self.assertIn('<h3>Friend</h3>', html)
        self.assertIn('<h3>Gold</h3><p class="sb-package-when">Dec 1, 2026 – Jun 30, 2027</p>', html)
        self.set_levels(sid, [{"name": "Friend", "price_cents": 15000}])
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("$150", self.s3.objects["my-club/index.html"].decode())
        self.set_levels(sid, [{"name": "Friend", "price_cents": 15000}, {"name": "Spring", "end_date": "2026-12-31"}])
        self.refresh(sid)
        self.assertIn("<h3>Spring</h3>", self.s3.objects["my-club/index.html"].decode())
        self.assertEqual(self.refresh(sid), "unchanged")
        self.at("2027-01-01")
        self.assertEqual(self.refresh(sid), "republished")
        self.assertNotIn("<h3>Spring</h3>", self.s3.objects["my-club/index.html"].decode())  # ended

    def test_sponsor_levels_with_timeframes(self):
        sid = self.published_club()  # today: 2026-12-10
        post = lambda **body: call(self.sponsors, "POST", site_id=sid, body=body)[1]
        rows = lambda: {s["name"]: s for s in call(self.sites, "GET", site_id=sid)[1]["sponsors"]}
        # A club from before level ids: names only on the sponsors and levels.
        self.tables["Sites"].items[(sid,)].update(sponsor_tiers=["Banner", "Court"], sponsor_levels=[{"name": "Banner", "event_limit": 1}, {"name": "Court"}])
        for name, extra in (("Old", {}), ("Older", {}), ("Courtside", {"tier": "Court"})):
            row = post(name=name, **dict({"tier": "Banner"}, **extra))
            self.assertNotIn("level_id", row)
        # New dates and a new name: its sponsors follow. One whose own dates,
        # from before, end sooner keeps them.
        self.tables["Sponsors"].items[(sid, rows()["Older"]["sponsor_id"])].update(start_date="", end_date="2026-10-01")
        now = {"level_id": "Banner", "name": "Gym Banner", "period": "2026-27 season", "start_date": "2026-09-01", "end_date": "2027-06-30", "event_limit": 1}
        status, saved = self.set_levels(sid, [now, {"level_id": "Court", "name": "Court"}])
        self.assertEqual((status, {s["name"] for s in saved["sponsors"]}), (200, {"Old", "Older"}))
        self.assertEqual((rows()["Old"]["tier"], rows()["Old"]["level_id"], "end_date" in rows()["Old"]), ("Gym Banner", "Banner", False))
        self.assertEqual((rows()["Older"]["tier"], rows()["Older"]["end_date"]), ("Gym Banner", "2026-10-01"))
        self.assertEqual(rows()["Courtside"]["tier"], "Court")
        # The same name again needs another timeframe.
        self.assertIn("same timeframe", self.set_levels(sid, [now, dict(now, level_id="x", name="gym banner")])[1]["error"])
        self.assertEqual(self.set_levels(sid, [now, dict(now, name="Other")])[0], 400)  # one id twice
        later = {"name": "Gym Banner", "period": "2027-28 season", "start_date": "2027-09-01", "end_date": "2028-06-30", "event_limit": 5, "message_limit": 3}
        saved = self.set_levels(sid, [now, later, {"level_id": "Court", "name": "Court"}])[1]
        self.assertEqual(saved["sponsor_tiers"], ["Gym Banner", "Court"])
        later_id = saved["sponsor_levels"][1]["level_id"]
        self.assertNotIn(later_id, ("Banner", "Gym Banner"))
        # Bought ahead: that level's limits, not its namesake's.
        self.assertEqual(call(self.sponsors, "POST", site_id=sid, body={"name": "X", "level_id": later_id, "message": "Hello"})[0], 400)
        self.assertEqual(call(self.sponsors, "POST", site_id=sid, body={"name": "X", "level_id": "gone"})[0], 400)
        ahead = post(name="Ahead", level_id=later_id)
        self.assertEqual((ahead["tier"], ahead["level_id"]), ("Gym Banner", later_id))
        ev = lambda sponsor, date: call(self.schedule, "POST", site_id=sid, body={"kind": "event", "title": "E", "date": date, "sponsor_id": sponsor["sponsor_id"]})[0]
        self.assertEqual([ev(ahead, "2027-10-01"), ev(ahead, "2027-10-02")], [201, 201])
        self.assertEqual([ev(rows()["Old"], "2027-01-05"), ev(rows()["Old"], "2027-01-06")], [201, 400])
        self.set_levels(sid, [now, dict(later, level_id=later_id, end_date="2028-05-31"), {"level_id": "Court", "name": "Court"}])
        # On the website: both to buy, the sponsor bought ahead not shown yet.
        call(self.pages, "PUT", site_id=sid, page_id=self.home_page(sid)["page_id"],
             body={"blocks": [{"id": "s", "type": "sponsors", "props": {}}, {"id": "k", "type": "packages", "props": {"show": ["price"]}}]})
        call(self.publish, "POST", site_id=sid)
        page = lambda: self.s3.objects["my-club/index.html"].decode()
        self.assertIn("2026-27 season · Sep 1, 2026 – Jun 30, 2027", page())
        self.assertIn("2027-28 season · Sep 1, 2027 – May 31, 2028", page())
        self.assertIn(">Old<", page())
        self.assertNotIn(">Ahead<", page())
        self.at("2027-09-01")
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn(">Ahead<", page())
        self.assertNotIn(">Old<", page())  # expired
        self.assertNotIn("2026-27 season", page())
        self.assertEqual(page().count('<h3 class="sb-sponsor-group">Gym Banner</h3>'), 1)

    # Club Info

    def test_payment_methods(self):
        sid, *_ = self.family_club()
        both = ["support", "donation"]
        methods = [
            {"kind": "venmo", "account": "@Rowdy-Bulldogs", "label": "dropped", "url": "https://evil.example", "purposes": both,
             "note": "Player's name in the memo"},
            {"kind": "cashapp", "account": "$RowdyBulldogs", "purposes": ["donation"]},
            {"kind": "paypal", "account": "https://paypal.me/RowdyBB", "purposes": ["support", "bogus"]},
            {"kind": "paypal", "account": "RowdyBB2", "purposes": both},
            {"kind": "zelle", "account": "(555) 010-2000", "purposes": ["support"], "url": "https://enroll.zellepay.com/qr-codes?data=eyJ9",
             "qr": "https://sites.example/uploads/u/zelle.png"},
            {"kind": "check", "account": "Rowdy Bulldogs Inc.", "purposes": both, "qr": "https://sites.example/uploads/u/x.png"},
            {"kind": "link", "label": "Donate by card", "url": "https://donate.stripe.com/abc", "purposes": ["donation"]},
        ]
        info = {"mailing_address": "PO Box 1\nTown", "payments": methods}
        status, site = call(self.sites, "PUT", body={"info": info}, site_id=sid)
        self.assertEqual(status, 200, site)
        saved = site["info"]["payments"]
        # Just the name for services with standard links; a URL and name only for a payment link.
        self.assertEqual([m["account"] for m in saved], ["Rowdy-Bulldogs", "RowdyBulldogs", "RowdyBB", "RowdyBB2", "(555) 010-2000",
                                                         "Rowdy Bulldogs Inc.", ""])
        self.assertEqual(saved[0], {"kind": "venmo", "account": "Rowdy-Bulldogs", "purposes": both, "note": "Player's name in the memo"})
        self.assertEqual((saved[6]["label"], saved[6]["url"]), ("Donate by card", "https://donate.stripe.com/abc"))
        self.assertEqual(saved[2]["purposes"], ["support"])
        self.assertEqual((saved[4]["url"], saved[4]["qr"]), ("https://enroll.zellepay.com/qr-codes?data=eyJ9", "https://sites.example/uploads/u/zelle.png"))
        self.assertNotIn("qr", saved[5])  # checks have no QR code
        bad = [
            {"kind": "venmo", "account": "@no", "purposes": both},  # too short
            {"kind": "venmo", "account": "https://evil.example", "purposes": both},
            {"kind": "paypal", "account": "https://evil.example/paypal.me", "purposes": both},
            {"kind": "paypal", "account": "https://www.paypal.com/donate/?id=1", "purposes": both},
            {"kind": "zelle", "account": "not a phone", "purposes": both},
            {"kind": "zelle", "account": "a@b.co", "url": "https://evil.example/zellepay.com", "purposes": both},
            {"kind": "zelle", "account": "a@b.co", "url": "http://enroll.zellepay.com/x", "purposes": both},
            {"kind": "venmo", "account": "RowdyBulldogs", "qr": "javascript:alert(1)", "purposes": both},
            {"kind": "check", "account": "", "purposes": both},
            {"kind": "link", "label": "Pay", "url": "javascript:alert(1)", "purposes": both},
            {"kind": "link", "label": "Pay", "url": "http://x.example", "purposes": both},
            {"kind": "link", "label": "", "url": "https://x.example", "purposes": both},
            {"kind": "venmo", "account": "@RowdyBulldogs", "purposes": []},
            {"kind": "bitcoin", "account": "x", "purposes": both},
            "junk",
        ]
        for method in bad:
            self.assertEqual(call(self.sites, "PUT", body={"info": {"payments": [method]}}, site_id=sid)[0], 400, method)
        self.assertEqual(call(self.sites, "PUT", body={"info": {"payments": methods * 2}}, site_id=sid)[0], 400)  # over 10

        # A Payments block shows them; changing them republishes on its own.
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [
            {"id": "p", "type": "payments", "props": {"heading": "Give", "purpose": "donation"}}]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        self.assertIn('<a href="https://cash.app/$RowdyBulldogs" target="_blank" rel="noopener">$RowdyBulldogs</a>', live)
        self.assertIn("Mail to:<br>PO Box 1<br>Town", live)
        self.assertNotIn("(555) 010-2000", live)  # Zelle is for support payments only
        self.assertEqual(self.refresh(sid), "unchanged")
        call(self.sites, "PUT", body={"info": dict(info, payments=methods[:1])}, site_id=sid)
        self.assertEqual(self.refresh(sid), "republished")
        self.assertNotIn("cash.app", self.s3.objects["my-club/index.html"].decode())

    def test_club_info(self):
        sid, team, _, _ = self.family_club()
        self.add_staff(sid, CAROL, "site_builder")
        info = {"email": "hello@club.example", "phone": "555-0100", "address": "1 Court St", "website": "https://club.example",
                "instagram": "https://www.instagram.com/rowdy", "x": "https://twitter.com/rowdy", "evil": "x"}
        bad = [dict(info, email="nope"), dict(info, instagram="https://evil.example/rowdy"), dict(info, website="javascript:alert(1)"),
               dict(info, youtube="https://notyoutube.com/x"), dict(info, sport="quidditch"), dict(info, sport=["soccer"]), "junk"]
        for body in bad:
            self.assertEqual(call(self.sites, "PUT", body={"info": body}, site_id=sid)[0], 400, body)
        self.assertEqual(call(self.sites, "PUT", user=CAROL, body={"info": info}, site_id=sid)[0], 403)  # admins only
        self.lambda_client.invocations.clear()
        status, site = call(self.sites, "PUT", body={"info": info}, site_id=sid)
        self.assertEqual(status, 200)
        self.assertEqual(site["info"]["sport"], "")  # not set
        self.assertEqual(call(self.sites, "PUT", body={"info": dict(info, sport="volleyball")}, site_id=sid)[1]["info"]["sport"], "volleyball")
        self.assertNotIn("evil", site["info"])
        self.assertEqual(site["info"]["instagram"], "https://www.instagram.com/rowdy")
        self.assertEqual(self.lambda_client.invocations[0][2], {"site_id": sid})  # live data: refresh the site
        # Members see it on the club list, family included.
        self.assertEqual(call(self.sites, "GET", user=DAN)[1][0]["info"]["email"], "hello@club.example")

        # Tags on published pages, and edits to Club Info republish on their own.
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [
            {"id": "c", "type": "cta", "props": {"heading": "Questions? {{club.email}}", "buttonText": "Instagram", "buttonUrl": "{{club.instagram}}"}}]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        self.assertIn("Questions? hello@club.example", live)
        self.assertIn('href="https://www.instagram.com/rowdy"', live)
        self.assertEqual(self.refresh(sid), "unchanged")
        call(self.sites, "PUT", body={"info": dict(info, email="team@club.example")}, site_id=sid)
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("Questions? team@club.example", self.s3.objects["my-club/index.html"].decode())

    # Disabling access (Edit Access)

    def test_disabled_staff_lose_everything_until_re_enabled(self):
        sid, team, _, player = self.family_club()
        home = self.home_page(sid)
        call(self.staff, "PUT", body={"show_on_site": True, "name": "Bob B", "title": "Coach"}, site_id=sid, email=BOB)
        self.assertEqual(self.set_access(sid, BOB, True)[0], 200)
        # As if not on the staff, in every Lambda.
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[0], 404)
        self.assertEqual(call(self.sites, "GET", user=BOB)[1], [])
        self.assertEqual(call(self.players, "PUT", user=BOB, body={"first_name": "x"}, site_id=sid, player_id=player["player_id"])[0], 404)
        self.assertEqual(call(self.schedule, "POST", user=BOB, body={"team_id": team["team_id"], "date": "2027-01-01", "opponent": "X"}, site_id=sid)[0], 404)
        self.assertEqual(call(self.files, "GET", user=BOB, site_id=sid, player_id=player["player_id"])[0], 404)
        # Kept: roles, profile, and team assignments, but off the website.
        member = next(m for m in call(self.sites, "GET", site_id=sid)[1]["staff"] if m["email"] == BOB)
        self.assertEqual((member["roles"], member["disabled"], member["disabled_by"]), (["coach"], True, ALICE))
        self.assertIn(BOB, self.tables["Teams"].items[(sid, team["team_id"])]["coach_emails"])
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [{"id": "c", "type": "contact", "props": {"staff": "show"}}]})
        call(self.publish, "POST", site_id=sid)
        self.assertNotIn("Bob B", self.s3.objects["my-club/index.html"].decode())
        # Re-enabling restores it all.
        self.assertEqual(self.set_access(sid, BOB, False)[0], 200)
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[1]["roles"], ["coach"])
        self.assertNotIn("disabled", next(m for m in call(self.sites, "GET", site_id=sid)[1]["staff"] if m["email"] == BOB))

    def test_disabled_family_lose_the_portal_files_and_events(self):
        sid, team, _, player = self.family_club()
        f = self.add_file(sid, player["player_id"])
        for user in (DAN, ERIN):
            self.assertEqual(self.set_access(sid, user, True)[0], 200)
        self.assertEqual(call(self.sites, "GET", user=DAN)[1], [])
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[0], 404)
        self.assertEqual(self.download(sid, player["player_id"], f["file_id"], user=DAN)[0], 404)
        self.assertEqual(self.download(sid, player["player_id"], f["file_id"])[0], 200)  # the admin still can
        self.assertEqual(call(self.family, "GET", user=ERIN, site_id=sid)[0], 404)
        event_body = {"kind": "event", "title": "Dinner", "date": "2027-02-01", "team_id": team["team_id"]}
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=event_body, site_id=sid)[0], 404)
        # Admins see who's disabled; the family itself is untouched.
        self.assertEqual(sorted(b["email"] for b in call(self.sites, "GET", site_id=sid)[1]["blocks"]), [DAN, ERIN])
        self.assertTrue(any(f["parent"]["email"] == "Dan@Example.com" for f in self.tables["Families"].items.values()))
        self.set_access(sid, DAN, False)
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[0], 200)
        # Adding a disabled person as staff doesn't undo it.
        self.add_staff(sid, ERIN, "coach")
        self.assertEqual(call(self.sites, "GET", user=ERIN, site_id=sid)[0], 404)

    def test_disabling_access_is_per_club(self):
        one, _ = self.create_club()
        two, _ = self.create_club(slug="second-club")
        for sid in (one, two):
            self.add_staff(sid, BOB, "coach")
        self.set_access(one, BOB, True)
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=one)[0], 404)
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=two)[1]["roles"], ["coach"])
        self.assertEqual([c["site_id"] for c in call(self.sites, "GET", user=BOB)[1]], [two])

    def test_disabling_access_rules(self):
        sid, _ = self.create_club()
        self.assertEqual(self.set_access(sid, ALICE, True)[0], 400)  # not yourself
        self.add_staff(sid, BOB, "admin")
        self.assertEqual(self.set_access(sid, BOB, True)[0], 200)
        # ALICE is now the only admin with access: BOB can't disable her (he can't
        # get in), and her Admin role can't be removed.
        self.assertEqual(self.set_access(sid, ALICE, True, user=BOB)[0], 404)
        self.tables["Staff"].items[(sid, ALICE)]["roles"] = ["admin"]  # a Club Manager keeps Admin anyway
        self.assertEqual(call(self.staff, "PUT", body={"roles": ["coach"]}, site_id=sid, email=ALICE)[0], 400)
        self.add_staff(sid, CAROL, "admin")
        self.assertEqual(self.set_access(sid, CAROL, True)[0], 200)
        self.assertEqual(self.set_access(sid, "not-an-email", True)[0], 400)
        self.assertEqual(self.set_access(sid, DAN, True, user=CAROL)[0], 404)  # disabled admins can't act
        self.assertEqual(self.set_access(sid, DAN, True)[0], 200)  # anyone, even before they're linked
        self.add_staff(sid, KID, "coach")
        self.assertEqual(self.set_access(sid, DAN, True, user=KID)[0], 403)  # admins only

    # Player files

    def test_parent_document_uploads_are_add_only(self):
        sid, _, _, child = self.family_club()
        family = call(self.family, "GET", user=DAN, site_id=sid)[1]["families"][0]
        for owner in ({"player_id": child["player_id"]}, {"family_id": family["family_id"]}):
            body = {"name": "Contract", "filename": "contract.pdf", "content_type": "application/pdf"}
            status, pending = call(self.files, "POST", user=DAN, site_id=sid, body=body, **owner)
            self.assertEqual(status, 201)
            fid = pending["file_id"]
            self.s3.upload_version(pending["upload"]["fields"]["key"])
            confirm = {"confirm": True}
            self.assertEqual(call(self.files, "PUT", user=FRAN, site_id=sid, file_id=fid, body=confirm, **owner)[0], 404)
            status, saved = call(self.files, "PUT", user=DAN, site_id=sid, file_id=fid, body=confirm, **owner)
            self.assertEqual(status, 200)
            self.assertNotIn("versions", saved)
            self.assertEqual(call(self.files, "POST", user=DAN, site_id=sid, body=dict(body, file_id=fid), **owner)[0], 403)
            for method, change in (("PUT", confirm), ("PUT", {"name": "Another"}), ("DELETE", {})):
                self.assertEqual(call(self.files, method, user=DAN, site_id=sid, file_id=fid, body=change, **owner)[0], 403)
            listing = call(self.files, "GET", site_id=sid, **owner)[1]
            self.assertEqual(len(listing["files"][0]["versions"]), 1)
            self.assertEqual([(e["action"], e["email"]) for e in listing["log"] if e.get("file_id") == fid], [("created", DAN)])

    def test_admins_see_which_family_emails_signed_in(self):
        sid, _team, _other, _sam = self.family_club()
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["seen"], {})
        self.assertEqual(call(self.family, "GET", user=DAN, site_id=sid)[0], 200)
        seen = call(self.sites, "GET", site_id=sid)[1]["seen"]
        self.assertEqual(list(seen), [DAN.lower()])
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[1]["seen"], {})  # coaches don't get it

    def test_deleted_files_and_old_versions_erased_after_a_month(self):
        sid, _team, _other, sam = self.family_club()
        pid = sam["player_id"]
        month = 31 * 86400 * 1000
        fid = self.add_file(sid, pid)["file_id"]
        key = f"files/{sid}/{pid}/{fid}"
        self.assertEqual(call(self.files, "DELETE", site_id=sid, player_id=pid, file_id=fid)[0], 204)
        self.assertEqual(self.files.handler({"purge_files": True}, None), {"purged": 0, "old_versions": 0})  # not a month yet
        self.tables["PlayerFiles"].items[(sid, fid)]["deleted_at"] -= month
        self.assertEqual(self.files.handler({"purge_files": True}, None), {"purged": 1, "old_versions": 0})
        self.assertNotIn(key, self.s3.versions)
        row = self.tables["PlayerFiles"].items[(sid, fid)]
        self.assertTrue(row["purged_at"])
        self.assertEqual(self.files.handler({"purge_files": True}, None), {"purged": 0, "old_versions": 0})  # once
        self.assertIn("purged", [r["action"] for r in self.tables["FileLog"].items.values()])
        self.assertEqual(call(self.players, "DELETE", site_id=sid, player_id=pid)[0], 204)  # no live files left
        # A file replaced twice: the first version goes a month after the second replaced it.
        pid2 = next(p["player_id"] for p in self.tables["Players"].items.values() if p["site_id"] == sid and p.get("first_name") == "Jo")
        fid2 = self.add_file(sid, pid2)["file_id"]
        key2 = f"files/{sid}/{pid2}/{fid2}"
        for _ in range(2):
            self.add_file(sid, pid2, file_id=fid2)
        row = self.tables["PlayerFiles"].items[(sid, fid2)]
        self.assertEqual(len(row["versions"]), 3)
        row["versions"][1]["at"] -= month  # the second replaced the first a month ago
        self.assertEqual(self.files.handler({"purge_files": True}, None), {"purged": 0, "old_versions": 1})
        row = self.tables["PlayerFiles"].items[(sid, fid2)]
        self.assertEqual([v["version_id"] for v in row["versions"]], ["v2", "v3"])
        self.assertEqual([v["VersionId"] for v in self.s3.versions[key2]], ["v2", "v3"])
        self.assertIn("old version purged", [r["action"] for r in self.tables["FileLog"].items.values()])
        # Club Info no longer keeps a choice: an old one is dropped on save.
        status, saved = call(self.sites, "PUT", body={"info": {"file_retention_days": "365"}}, site_id=sid)
        self.assertEqual(status, 200, saved)
        self.assertNotIn("file_retention_days", self.tables["Sites"].items[(sid,)].get("info", {}))

    def test_platform_approval_limit_and_takedown(self):
        def platform(method, user=BOB, site_id=None, body=None):
            e = event(method, user=user, body=body, **({"site_id": site_id} if site_id else {}))
            e["routeKey"] = f"{method} /platform/clubs" + ("/{site_id}" if site_id else "")
            result = self.sites.handler(e, None)
            return result["statusCode"], json.loads(result["body"])

        os.environ["PLATFORM_ADMINS"] = BOB
        self.addCleanup(os.environ.pop, "PLATFORM_ADMINS", None)
        SNS.sent.clear()
        sid, body = self.create_club()
        self.assertEqual(body["site"]["approval"], "pending")
        self.assertTrue(any("New club to approve" in m["subject"] for m in SNS.sent))
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 403)  # builds, can't publish yet
        self.assertEqual(platform("GET", user=ALICE)[0], 404)  # not a platform admin
        # Home asks GET /sites?me=1 whether to link Platform, never /platform/clubs.
        def me(user):
            e = event("GET", user=user)
            e["routeKey"], e["queryStringParameters"] = "GET /sites", {"me": "1"}
            return json.loads(self.sites.handler(e, None)["body"])
        self.assertEqual((me(BOB)["platform_admin"], me(ALICE)["platform_admin"]), (True, False))
        self.assertEqual(me(ALICE)["clubs"][0]["site_id"], sid)
        self.assertEqual(platform("GET")[1]["clubs"][0]["site_id"], sid)
        status, club = platform("PUT", site_id=sid, body={"action": "approve"})
        self.assertEqual((status, "approval" in club, club["approved_by"]), (200, False, BOB.lower()))
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        # Takedown: needs a reason, unpublishes, blocks publishing until restored.
        self.assertEqual(platform("PUT", site_id=sid, body={"action": "takedown"})[0], 400)
        self.assertEqual(platform("PUT", site_id=sid, body={"action": "takedown", "reason": "Phishing"})[0], 200)
        self.assertIn({"unpublish": sid}, [i[2] for i in self.lambda_client.invocations])
        self.assertEqual(self.publish.handler({"unpublish": sid}, None), {"unpublish": 204})
        self.assertNotIn("published_at", self.tables["Sites"].items[(sid,)])
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 403)
        platform("PUT", site_id=sid, body={"action": "restore"})
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        # Up to 3 clubs per account (platform admins: no limit).
        self.create_club(slug="two")
        self.create_club(slug="three")
        self.assertEqual(call(self.sites, "POST", body={"name": "Four", "slug": "four"})[0], 429)
        self.create_club(slug="bobs", user=BOB)

    def test_one_person_across_teams(self):
        sid, team, other, sam = self.family_club()
        pid = sam["player_id"]
        f = self.add_file(sid, pid, name="Physical")
        # Admins add the same person to another team: profile copied, own number.
        status, row = call(self.players, "POST", site_id=sid, body={"team_id": other["team_id"], "same_as": pid, "number": "7"})
        self.assertEqual((status, row["person_id"], row["first_name"], row["number"]), (201, pid, sam["first_name"], "7"), row)
        self.assertEqual(call(self.players, "POST", site_id=sid, body={"team_id": other["team_id"], "same_as": pid})[0], 400)
        self.assertEqual(call(self.players, "POST", site_id=sid, body={"team_id": team["team_id"], "same_as": "nope"})[0], 400)
        # The People record lists both rows.
        person = self.tables["People"].items[(sid, pid)]
        self.assertEqual(sorted(person["player_ids"]), sorted([pid, row["player_id"]]))
        # Editing the profile on one row updates the other (not the number).
        status, saved = call(self.players, "PUT", site_id=sid, player_id=row["player_id"],
                             body={"bio": "Loves defense", "birth_date": "2014-05-01", "number": "9"})
        self.assertEqual((status, saved["also_changed"]), (200, [pid]), saved)
        first = self.tables["Players"].items[(sid, pid)]
        self.assertEqual((first["bio"], first["birth_date"], first.get("number")), ("Loves defense", "2014-05-01", sam.get("number")))
        self.assertEqual(self.tables["People"].items[(sid, pid)]["bio"], "Loves defense")
        # Files belong to the person: listed and downloadable through either row.
        listing = call(self.files, "GET", site_id=sid, player_id=row["player_id"])[1]
        self.assertEqual([x["name"] for x in listing["files"]], ["Physical"])
        self.assertEqual(self.download(sid, row["player_id"], f["file_id"])[0], 200)
        # Coaches don't get player files, not even of their own team.
        call(self.teams, "PUT", body={"coach_emails": [BOB]}, site_id=sid, team_id=other["team_id"])
        self.assertEqual(self.download(sid, row["player_id"], f["file_id"], user=BOB)[0], 404)

    def test_player_files(self):
        sid, team, _, player = self.family_club()
        pid = player["player_id"]
        f = self.add_file(sid, pid, name="2027 contract")
        fid = f["file_id"]
        self.assertEqual((f["name"], f["filename"], f["size"], f["status"]), ("2027 contract", "contract.pdf", 100, "ready"))
        self.assertEqual(self.s3.presigned[f"files/{sid}/{pid}/{fid}"][1], ["content-length-range", 1, 10 * 1024 * 1024])

        # Unlinked users and coaches cannot add documents.
        for user in (BOB, ERIN, KID):
            self.assertIn(call(self.files, "POST", user=user, site_id=sid, player_id=pid,
                               body={"name": "x", "filename": "x.pdf", "content_type": "application/pdf"})[0], (403, 404))
            self.assertIn(call(self.files, "DELETE", user=user, site_id=sid, player_id=pid, file_id=fid)[0], (403, 404))
        bad = {"name": "x", "filename": "x.exe", "content_type": "application/x-msdownload"}
        self.assertEqual(call(self.files, "POST", site_id=sid, player_id=pid, body=bad)[0], 400)
        self.assertEqual(call(self.files, "POST", site_id=sid, player_id=pid, body=dict(bad, content_type="application/pdf", name=""))[0], 400)
        # Confirming without uploading a new version does nothing.
        self.assertEqual(call(self.files, "PUT", body={"confirm": True}, site_id=sid, player_id=pid, file_id=fid)[0], 400)

        # Admins and the original parent download; nobody else (not the
        # family's other contacts, not coaches).
        for user in (ALICE, DAN):
            status, link = self.download(sid, pid, fid, user=user)
            self.assertEqual(status, 200, user)
            self.assertEqual(self.s3.signed["ResponseContentDisposition"], 'attachment; filename="contract.pdf"')
            self.assertEqual(self.s3.signed["ExpiresIn"], 300)
        for user in (FRAN, BOB, ERIN, KID, CAROL):
            self.assertEqual(self.download(sid, pid, fid, user=user)[0], 404, user)
            self.assertEqual(call(self.files, "GET", user=user, site_id=sid, player_id=pid)[0], 404, user)
        listing = call(self.files, "GET", user=DAN, site_id=sid, player_id=pid)[1]
        self.assertEqual([x["name"] for x in listing["files"]], ["2027 contract"])
        self.assertNotIn("versions", listing["files"][0])
        self.assertNotIn("log", listing)

        # Replacing keeps the old version, for admins only.
        f = self.add_file(sid, pid, file_id=fid, size=200)
        self.assertEqual(([v["version_id"] for v in f["versions"]], f["size"]), (["v1", "v2"], 200))
        self.assertEqual(self.download(sid, pid, fid, user=DAN, body={"version_id": "v1"})[0], 200)
        self.assertEqual(self.s3.signed["VersionId"], "v2")  # parents always get the current one
        self.assertEqual(self.download(sid, pid, fid, body={"version_id": "v1"})[0], 200)
        self.assertEqual(self.s3.signed["VersionId"], "v1")
        self.assertEqual(self.download(sid, pid, fid, body={"version_id": "v9"})[0], 404)

        # A player with files can't be deleted.
        self.assertEqual(call(self.players, "DELETE", site_id=sid, player_id=pid)[0], 400)
        # Deleting hides it from everyone but admins, who keep its versions.
        self.assertEqual(call(self.files, "DELETE", site_id=sid, player_id=pid, file_id=fid)[0], 204)
        self.assertEqual(self.s3.versions[f"files/{sid}/{pid}/{fid}"][-1].get("marker"), True)
        self.assertEqual(call(self.files, "GET", user=DAN, site_id=sid, player_id=pid)[1]["files"], [])
        self.assertEqual(self.download(sid, pid, fid, user=DAN)[0], 404)
        listing = call(self.files, "GET", site_id=sid, player_id=pid)[1]
        self.assertEqual((listing["files"], [x["file_id"] for x in listing["deleted"]]), ([], [fid]))
        self.assertEqual(self.download(sid, pid, fid, body={"version_id": "v2"})[0], 200)

        # The log: every change and download, newest first, who and when.
        log = call(self.files, "GET", site_id=sid, player_id=pid)[1]["log"]
        self.assertEqual(call(self.files, "GET", user=BOB, site_id=sid, player_id=pid)[1].get("log"), None)  # admins only
        actions = [(e["action"], e["email"], e["version_id"]) for e in reversed(log) if "file_id" in e]
        self.assertEqual(actions[0], ("created", ALICE, "v1"))
        self.assertIn(("downloaded", DAN, "v1"), actions)
        self.assertIn(("replaced", ALICE, "v2"), actions)
        self.assertEqual(actions[-2:], [("deleted", ALICE, "v2"), ("downloaded", ALICE, "v2")])
        self.assertEqual(call(self.players, "DELETE", site_id=sid, player_id=pid)[0], 204)

    def test_family_files(self):
        sid, _, _, player = self.family_club()
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        fid = dan["family_id"]

        def files_call(method, user=ALICE, body=None, file_id=None, download=False):
            e = event(method, user=user, body=body or {}, site_id=sid, family_id=fid, file_id=file_id)
            if download:
                e["routeKey"] = "POST /sites/{site_id}/families/{family_id}/files/{file_id}/download"
            result = self.files.handler(with_route(self.files, e), None)
            return result["statusCode"], json.loads(result["body"])

        status, started = files_call("POST", body={"name": "Release form", "filename": "release.pdf", "content_type": "application/pdf"})
        self.assertEqual(status, 201, started)
        key = started["upload"]["fields"]["key"]
        self.assertEqual(key, f"files/{sid}/families/{fid}/{started['file_id']}")
        self.s3.upload_version(key)
        status, f = files_call("PUT", body={"confirm": True}, file_id=started["file_id"])
        self.assertEqual((status, f["family_id"], f["name"]), (200, fid, "Release form"))
        self.assertNotIn("player_id", f)
        # The family's original parent downloads; not its other contacts
        # (sign-in or not), coaches, other families, or the player.
        for user in (ALICE, DAN):
            self.assertEqual(files_call("POST", user=user, file_id=f["file_id"], download=True)[0], 200, user)
        for user in (FRAN, "gran@example.com", BOB, ERIN, KID, CAROL):
            self.assertEqual(files_call("POST", user=user, file_id=f["file_id"], download=True)[0], 404, user)
            self.assertEqual(files_call("GET", user=user)[0], 404, user)
        self.assertEqual(files_call("POST", user=DAN, body={"file_id": f["file_id"], "content_type": "application/pdf"})[0], 403)
        listing = files_call("GET")[1]
        self.assertEqual([x["name"] for x in listing["files"]], ["Release form"])
        self.assertEqual([e["action"] for e in reversed(listing["log"]) if "file_id" in e], ["created", "downloaded", "downloaded"])
        self.assertTrue(all(e["family_id"] == fid for e in listing["log"]))
        # Not reachable as the child's player file, and the player's list doesn't show it.
        self.assertEqual(self.download(sid, player["player_id"], f["file_id"])[0], 404)
        self.assertEqual(call(self.files, "GET", site_id=sid, player_id=player["player_id"])[1]["files"], [])
        # Sign-in off: the family can't download.
        call(self.families, "PUT", body={"sign_in": "off"}, site_id=sid, family_id=fid)
        self.assertEqual(files_call("POST", user=DAN, file_id=f["file_id"], download=True)[0], 404)
        # A family with files can't be deleted.
        self.assertEqual(call(self.families, "DELETE", site_id=sid, family_id=fid)[0], 400)
        self.assertEqual(files_call("DELETE", file_id=f["file_id"])[0], 204)
        self.assertEqual(call(self.families, "DELETE", site_id=sid, family_id=fid)[0], 204)

    def test_player_files_reach_the_families_linking_the_player(self):
        sid, _, _, player = self.family_club()
        f = self.add_file(sid, player["player_id"])
        self.assertEqual(self.download(sid, player["player_id"], f["file_id"], user="gran@example.com")[0], 404)
        dan = next(fam for fam in self.tables["Families"].items.values() if fam["parent"]["email"] == "Dan@Example.com")
        # Unlinking the child takes the family's access away.
        call(self.families, "PUT", body={"player_ids": []}, site_id=sid, family_id=dan["family_id"])
        self.assertEqual(self.download(sid, player["player_id"], f["file_id"], user=DAN)[0], 404)

    def test_files_belong_to_their_player(self):
        sid, _, _, player = self.family_club()
        other = next(p for p in self.tables["Players"].items.values() if p["first_name"] == "Other")
        f = self.add_file(sid, player["player_id"])
        # The other player's guardian can't reach it through their own child.
        status, _ = self.download(sid, other["player_id"], f["file_id"], user="x@y.com")
        self.assertEqual(status, 404)
        self.assertEqual(call(self.files, "DELETE", site_id=sid, player_id=other["player_id"], file_id=f["file_id"])[0], 404)
        # Or through another club.
        # (Its admin is someone new: only Club Managers or newcomers create clubs.)
        sid2, _ = self.create_club(slug="other-club", user="owner@example.com")
        self.assertEqual(self.download(sid2, player["player_id"], f["file_id"], user="owner@example.com")[0], 404)

    def test_refresh_when_an_album_changes(self):
        sid = self.published_club()
        album = call(self.albums, "POST", body={"title": "Empty"}, site_id=sid)[1]
        self.assertEqual(self.refresh(sid), "unchanged")  # no photos, no page
        call(self.albums, "PUT", body={"photos": [{"src": "https://x/a.jpg"}]}, site_id=sid, album_id=album["album_id"])
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn(f"my-club/photos/{album['album_id']}/index.html", self.s3.objects)
        call(self.albums, "PUT", body={"title": "Opening Night"}, site_id=sid, album_id=album["album_id"])
        self.assertEqual(self.refresh(sid), "republished")

    def test_refresh_when_a_used_location_is_renamed(self):
        sid = self.published_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        used = call(self.locations, "POST", body={"name": "Gym"}, site_id=sid)[1]
        spare = call(self.locations, "POST", body={"name": "Park"}, site_id=sid)[1]
        call(self.schedule, "POST", site_id=sid, body={"team_id": team, "date": "2026-12-12", "opponent": "X",
                                                       "location_id": used["location_id"]})
        self.assertEqual(self.refresh(sid), "republished")
        call(self.locations, "PUT", body={"name": "Big Park"}, site_id=sid, location_id=spare["location_id"])
        self.assertEqual(self.refresh(sid), "unchanged")  # nothing uses it
        call(self.locations, "PUT", body={"address": "2 Main St"}, site_id=sid, location_id=used["location_id"])
        self.assertEqual(self.refresh(sid), "republished")

    def test_coaches_schedule_only_their_teams(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        mine = call(self.teams, "POST", body={"name": "Mine", "coach_emails": [BOB]}, site_id=sid)[1]["team_id"]
        other = call(self.teams, "POST", body={"name": "Other"}, site_id=sid)[1]["team_id"]
        game = {"date": "2026-12-12", "opponent": "X"}
        self.assertEqual(call(self.schedule, "POST", user=BOB, body=dict(game, team_id=other), site_id=sid)[0], 403)
        status, mine_game = call(self.schedule, "POST", user=BOB, body=dict(game, team_id=mine), site_id=sid)
        self.assertEqual(status, 201)
        other_game = call(self.schedule, "POST", body=dict(game, team_id=other), site_id=sid)[1]
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"our_score": "1"}, site_id=sid, game_id=other_game["game_id"])[0], 403)
        self.assertEqual(call(self.schedule, "DELETE", user=BOB, site_id=sid, game_id=other_game["game_id"])[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"team_id": other}, site_id=sid, game_id=mine_game["game_id"])[0], 403)
        status, scored = call(self.schedule, "PUT", user=BOB, body={"our_score": "3", "opponent_score": "1"},
                              site_id=sid, game_id=mine_game["game_id"])
        self.assertEqual((status, scored["our_score"]), (200, "3"))
        self.assertEqual(call(self.schedule, "POST", user=CAROL, body=dict(game, team_id=mine), site_id=sid)[0], 404)

    def test_scorekeepers_enter_their_teams_scores_only(self):
        sid, _ = self.create_club()
        # Not staff (decided 2026-12-26): a tag on the team, any email.
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        other = call(self.teams, "POST", body={"name": "JV", "scorekeeper_emails": [BOB]}, site_id=sid)[1]["team_id"]
        game = {"date": "2026-12-12", "opponent": "X"}
        # Only the teams that tag them (decided 2026-12-26).
        untagged = call(self.schedule, "POST", body=dict(game, team_id=team), site_id=sid)[1]
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"our_score": "1"}, site_id=sid,
                              game_id=untagged["game_id"])[0], 403)
        # Scores of their teams' games; the rest of a game sent unchanged is fine.
        admins = call(self.schedule, "POST", body=dict(game, team_id=other), site_id=sid)[1]
        status, scored = call(self.schedule, "PUT", user=BOB, site_id=sid, game_id=admins["game_id"],
                              body={**game, "team_id": other, "our_score": "52", "opponent_score": "48"})
        self.assertEqual((status, scored["our_score"], scored["opponent_score"]), (200, "52", "48"), scored)
        # Never add, move, edit or delete a game (decided 2026-12-26).
        status, body = call(self.schedule, "POST", user=BOB, body=dict(game, team_id=other), site_id=sid)
        self.assertEqual((status, "scores" in body["error"]), (403, True))
        for change in ({"date": "2026-12-13"}, {"time": "18:30"}, {"team_id": team}, {"opponent": "Y"}):
            self.assertEqual(call(self.schedule, "PUT", user=BOB, body=change, site_id=sid, game_id=admins["game_id"])[0], 403, change)
        self.assertEqual(call(self.schedule, "DELETE", user=BOB, site_id=sid, game_id=admins["game_id"])[0], 403)
        # Not practices or events, and a game can't become one.
        status, body = call(self.schedule, "POST", user=BOB, site_id=sid,
                            body={"kind": "practice", "team_id": other, "date": "2026-12-12"})
        self.assertEqual((status, "scores" in body["error"]), (403, True))
        self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=sid,
                              body={"kind": "event", "team_id": team, "title": "x", "date": "2026-12-12"})[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"kind": "practice"}, site_id=sid, game_id=admins["game_id"])[0], 403)
        practice = call(self.schedule, "POST", body={"kind": "practice", "team_id": other, "date": "2026-12-12"}, site_id=sid)[1]
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"notes": "x"}, site_id=sid, game_id=practice["game_id"])[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"kind": "game"}, site_id=sid, game_id=practice["game_id"])[0], 403)
        self.assertEqual(call(self.schedule, "DELETE", user=BOB, site_id=sid, game_id=practice["game_id"])[0], 403)
        # Nothing else in the club.
        self.assertEqual(call(self.news, "POST", user=BOB, body={"title": "x", "date": "2026-12-01"}, site_id=sid)[0], 404)
        self.assertEqual(call(self.teams, "PUT", user=BOB, body={"description": "x"}, site_id=sid, team_id=team)[0], 404)
        club = call(self.sites, "GET", user=BOB)[1][0]
        self.assertEqual((club["roles"], club["family_roles"]), ([], ["scorekeeper"]))
        # A disabled Scorekeeper can't.
        self.set_access(sid, BOB, True)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, body={"our_score": "1"}, site_id=sid, game_id=admins["game_id"])[0], 404)

    def test_published_schedule_page(self):
        sid, _ = self.create_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]
        call(self.schedule, "POST", site_id=sid, body={"team_id": team["team_id"], "date": "2999-01-02", "opponent": "Future U"})
        call(self.publish, "POST", site_id=sid)
        self.assertIn("vs Future U", self.s3.objects["my-club/schedule/index.html"].decode())
        self.assertIn("vs Future U", self.s3.objects["my-club/index.html"].decode())

    # Players

    def test_player_validation(self):
        sid, _ = self.create_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        ok = {"team_id": team, "first_name": "Sam", "last_name": "Lee"}
        bad = [
            dict(ok, team_id="nope"),
            dict(ok, first_name="", last_name=""),
            dict(ok, number="12a"),
            dict(ok, number="1234"),
            dict(ok, birth_date="1/2/2012"),
            dict(ok, grade="8th"),
            dict(ok, grade="123"),
            dict(ok, weight="150 lb"),
            dict(ok, weight="1500"),
            dict(ok, email="not-an-email"),
        ]
        for body in bad:
            self.assertEqual(call(self.players, "POST", body=body, site_id=sid)[0], 400, body)
        status, player = call(self.players, "POST", site_id=sid, body=dict(
            ok, number=23, height=" 5'10\" ", grade="", weight=None, guardians=[{"name": "Pat Lee", "relationship": "Mother", "phone": "555", "email": "pat@x.com", "evil": 1}, {}],
            evil="x"))
        self.assertEqual(status, 201)
        self.assertEqual((player["number"], player["height"], player["grade"], player["weight"], player["birth_date_public"]),
                         ("23", "5'10\"", "", "", False))
        self.assertNotIn("guardians", player)  # parents are in Families now
        self.assertNotIn("evil", player)
        status, player = call(self.players, "PUT", site_id=sid, player_id=player["player_id"],
                              body={"position": "Guard", "grade": " 8 ", "weight": 150, "birth_date_public": "yes"})
        self.assertEqual((status, player["position"], player["first_name"]), (200, "Guard", "Sam"))
        self.assertEqual((player["grade"], player["weight"], player["birth_date_public"]), ("8", "150", False))
        # A team with players can't be deleted.
        status, body = call(self.teams, "DELETE", site_id=sid, team_id=team)
        self.assertEqual(status, 400)
        self.assertIn("roster", body["error"])

    def test_coaches_read_only_their_teams_private_details(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        mine = call(self.teams, "POST", body={"name": "Mine", "coach_emails": [BOB]}, site_id=sid)[1]["team_id"]
        other = call(self.teams, "POST", body={"name": "Other"}, site_id=sid)[1]["team_id"]
        private = {"birth_date": "2012-01-01", "email": "kid@x.com", "phone": "555"}
        self.assertEqual(call(self.players, "POST", user=BOB, body={"team_id": other, "first_name": "A"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.players, "POST", user=BOB, body={"team_id": mine, "first_name": "Mine"}, site_id=sid)[0], 403)
        status, my_player = call(self.players, "POST", body=dict(private, team_id=mine, first_name="Mine"), site_id=sid)
        for method in ("PUT", "DELETE"):
            self.assertEqual(call(self.players, method, user=BOB, site_id=sid, player_id=my_player["player_id"], body={"number": "5"})[0], 403)
        self.assertEqual(status, 201)
        other_player = call(self.players, "POST", body=dict(private, team_id=other, first_name="Theirs"), site_id=sid)[1]
        self.assertEqual(call(self.players, "PUT", user=BOB, body={"first_name": "x"}, site_id=sid, player_id=other_player["player_id"])[0], 403)
        self.assertEqual(call(self.players, "PUT", user=BOB, body={"team_id": other}, site_id=sid, player_id=my_player["player_id"])[0], 403)
        self.assertEqual(call(self.players, "DELETE", user=BOB, site_id=sid, player_id=other_player["player_id"])[0], 403)
        for p in (my_player, other_player):
            self.add_family(sid, {"name": "Parent"}, player_ids=[p["player_id"]])
        players = {p["first_name"]: p for p in call(self.sites, "GET", user=BOB, site_id=sid)[1]["players"]}
        self.assertEqual(players["Mine"]["guardians"], [{"name": "Parent", "relationship": "", "phone": "", "email": ""}])
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=sid)[1]["families"], [])  # families are admins'
        self.assertEqual(call(self.families, "POST", user=BOB, body={"parent": {"name": "P"}}, site_id=sid)[0], 403)
        self.assertNotIn("Theirs", players)
        # Admins see everything.
        admin_view = {p["first_name"]: p for p in call(self.sites, "GET", site_id=sid)[1]["players"]}
        self.assertEqual(admin_view["Theirs"]["email"], "kid@x.com")

    def test_published_roster_is_public_fields_only(self):
        sid, _ = self.create_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        call(self.players, "POST", site_id=sid, body={
            "team_id": team, "first_name": "Sam", "last_name": "Lee", "number": "5", "email": "kid@private.example",
            "guardians": [{"name": "Private Parent", "email": "p@private.example"}]})
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"],
             body={"blocks": [{"id": "r", "type": "roster", "props": {"team": team, "layout": "cards"}}]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        self.assertIn("Sam Lee", live)
        self.assertNotIn("private.example", live)
        self.assertNotIn("Private Parent", live)

    def test_birth_date_shows_only_when_public(self):
        sid, _ = self.create_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        player = call(self.players, "POST", site_id=sid, body={
            "team_id": team, "first_name": "Sam", "birth_date": "2012-03-04", "grade": "8", "weight": "150"})[1]
        home = self.home_page(sid)
        call(self.pages, "PUT", site_id=sid, page_id=home["page_id"], body={"blocks": [
            {"id": "r", "type": "roster", "props": {"team": team, "layout": "cards", "size": "show"}}]})
        call(self.publish, "POST", site_id=sid)
        live = self.s3.objects["my-club/index.html"].decode()
        self.assertNotIn("2012", live)
        self.assertIn("Grade 8 · 150 lb", live)
        call(self.players, "PUT", site_id=sid, player_id=player["player_id"], body={"birth_date_public": True})
        call(self.publish, "POST", site_id=sid)
        self.assertIn("Grade 8 · Born Mar 4, 2012 · 150 lb", self.s3.objects["my-club/index.html"].decode())

    # Automatic updates

    def at(self, day, hour=12):
        """Makes the publish Lambda think it's `day` (YYYY-MM-DD, UTC)."""
        real = self.publish.datetime

        class FrozenDatetime(real):
            @classmethod
            def now(cls, tz=None):
                return real.fromisoformat(f"{day}T{hour:02d}:00:00+00:00")

        self.publish.datetime = FrozenDatetime

    def refresh(self, sid):
        """Runs the refresh a save would have requested, as Lambda would."""
        return self.publish.handler({"site_id": sid}, None)["refresh"]

    def published_club(self):
        self.at("2026-12-10")
        sid, _ = self.create_club()
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        return sid

    def test_saves_request_a_refresh(self):
        sid, _ = self.create_club()
        call(self.news, "POST", body={"title": "Hi", "date": "2026-12-01"}, site_id=sid)
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]
        call(self.schedule, "POST", body={"team_id": team["team_id"], "date": "2026-12-12", "opponent": "X"}, site_id=sid)
        call(self.staff, "POST", body={"email": BOB, "role": "coach"}, site_id=sid)
        self.assertEqual(self.lambda_client.invocations, [("publish-fn", "Event", {"site_id": sid})] * 4)
        # Failed saves don't.
        call(self.news, "POST", body={"title": ""}, site_id=sid)
        self.assertEqual(len(self.lambda_client.invocations), 4)

    def test_refresh_skips_unpublished_clubs(self):
        sid, _ = self.create_club()
        call(self.news, "POST", body={"title": "Hi", "date": "2026-12-01"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "not published")
        self.assertEqual(self.s3.objects, {})

    def test_refresh_republishes_only_when_shown_data_changes(self):
        sid = self.published_club()
        self.assertEqual(self.refresh(sid), "unchanged")
        # A story scheduled for later isn't on the site yet...
        call(self.news, "POST", body={"title": "Coming soon", "date": "2026-12-15"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "unchanged")
        # ...until its day comes (the nightly check).
        self.at("2026-12-15")
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("Coming soon", self.s3.objects["my-club/news/index.html"].decode())
        self.assertEqual(self.refresh(sid), "unchanged")

    def test_refresh_when_a_game_becomes_a_result(self):
        sid = self.published_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]
        self.assertEqual(self.refresh(sid), "unchanged")  # a team shows only through its games
        call(self.schedule, "POST", body={"team_id": team["team_id"], "date": "2026-12-12", "opponent": "Rivals"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "republished")
        self.at("2026-12-11")
        self.assertEqual(self.refresh(sid), "unchanged")
        self.at("2026-12-13")  # the game moves from upcoming to results
        self.assertEqual(self.refresh(sid), "republished")
        call(self.teams, "PUT", body={"name": "Varsity Boys"}, site_id=sid, team_id=team["team_id"])
        self.assertEqual(self.refresh(sid), "republished")

    def test_refresh_ignores_private_player_details(self):
        sid = self.published_club()
        team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=sid)[1]["team_id"]
        player = call(self.players, "POST", body={"team_id": team, "first_name": "Sam"}, site_id=sid)[1]
        self.assertEqual(self.refresh(sid), "republished")
        call(self.players, "PUT", body={"guardians": [{"name": "Pat"}], "phone": "555"}, site_id=sid, player_id=player["player_id"])
        self.assertEqual(self.refresh(sid), "unchanged")
        call(self.players, "PUT", body={"number": "12"}, site_id=sid, player_id=player["player_id"])
        self.assertEqual(self.refresh(sid), "republished")

    def test_refresh_ignores_hidden_staff(self):
        sid = self.published_club()
        call(self.staff, "POST", body={"email": BOB, "role": "coach", "name": "Bob"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "unchanged")
        call(self.staff, "PUT", body={"show_on_site": True}, site_id=sid, email=BOB)
        self.assertEqual(self.refresh(sid), "republished")
        self.assertIn("Bob", self.s3.objects["my-club/about/index.html"].decode())
        call(self.staff, "PUT", body={"phone": "555-0100"}, site_id=sid, email=BOB)
        self.assertEqual(self.refresh(sid), "republished")
        call(self.staff, "PUT", body={"show_email": False}, site_id=sid, email=BOB)
        self.assertEqual(self.refresh(sid), "unchanged")

    def test_refresh_never_publishes_draft_page_edits(self):
        sid = self.published_club()
        home = self.home_page(sid)
        call(self.pages, "PUT", body={"blocks": [{"id": "x", "type": "text", "props": {"body": "DRAFT TEXT"}}]},
             site_id=sid, page_id=home["page_id"])
        call(self.sites, "PUT", body={"theme": {"primary": "#123456"}}, site_id=sid)
        call(self.news, "POST", body={"title": "Real news", "date": "2026-12-01"}, site_id=sid)
        self.assertEqual(self.refresh(sid), "republished")
        live_home = self.s3.objects["my-club/index.html"].decode()
        self.assertNotIn("DRAFT TEXT", live_home)
        self.assertNotIn("#123456", live_home)  # the look waits for Publish
        self.assertIn("Real news", self.s3.objects["my-club/news/index.html"].decode())
        # Publishing puts the drafts live.
        call(self.publish, "POST", site_id=sid)
        self.assertIn("DRAFT TEXT", self.s3.objects["my-club/index.html"].decode())
        self.assertIn("#123456", self.s3.objects["my-club/index.html"].decode())

    def test_website_style_keys_are_saved(self):
        sid, _ = self.create_club()
        theme = {"h1_size": "xl", "button_shape": "square", "block_align": "center", "h2_color": "#123456", "evil": "x", "h1_case": 5}
        saved = call(self.sites, "PUT", body={"theme": theme}, site_id=sid)[1]["theme"]
        self.assertEqual(saved, {"h1_size": "xl", "button_shape": "square", "block_align": "center", "h2_color": "#123456"})
        call(self.publish, "POST", site_id=sid)
        home = self.s3.objects["my-club/index.html"].decode()
        self.assertIn("--sb-h1-size:clamp(3rem, 8.5vw, 5.5rem)", home)
        self.assertIn("sb-lay-center", home)

    def test_club_identity_is_live_and_admins_only(self):
        sid = self.published_club()
        self.add_staff(sid, BOB, "site_builder")
        for body in ({"name": "x"}, {"description": "x"}, {"logo": "https://x/l.png"}, {"name": "x", "theme": {}}):
            self.assertEqual(call(self.sites, "PUT", user=BOB, body=body, site_id=sid)[0], 403, body)
        self.assertEqual(call(self.sites, "PUT", user=BOB, body={"theme": {"primary": "#000000"}}, site_id=sid)[0], 200)
        self.lambda_client.invocations.clear()
        call(self.sites, "PUT", body={"name": "Renamed Club"}, site_id=sid)
        self.assertEqual(self.lambda_client.invocations[0][2], {"site_id": sid})
        self.assertEqual(self.refresh(sid), "republished")  # no Publish needed
        self.assertIn("Renamed Club", self.s3.objects["my-club/index.html"].decode())
        self.assertNotIn("#000000", self.s3.objects["my-club/index.html"].decode())  # the look still waits

    def test_nightly_checks_each_published_club(self):
        published = self.published_club()
        self.create_club(slug="draft-club")
        self.lambda_client.invocations.clear()
        self.assertEqual(self.publish.handler({"nightly": True}, None), {"checked": 1})
        self.assertEqual(self.lambda_client.invocations, [("publish-fn", "Event", {"site_id": published})])

    def test_unpublish_clears_the_snapshot(self):
        sid = self.published_club()
        self.assertTrue(self.tables["PublishedPages"].items)
        call(self.publish, "DELETE", site_id=sid)
        self.assertEqual(self.tables["PublishedPages"].items, {})
        self.assertEqual(self.refresh(sid), "not published")

    # News

    def test_location_address_parts(self):
        sid = self.published_club()
        status, gym = call(self.locations, "POST", site_id=sid, body={"name": "Gym", "street": " 200 Arena Dr ", "city": "Springfield", "state": "IL", "zip": "62701", "address": "ignored"})
        self.assertEqual((status, gym["address"], gym["street"]), (201, "200 Arena Dr, Springfield, IL 62701", "200 Arena Dr"))
        put = lambda body: call(self.locations, "PUT", site_id=sid, location_id=gym["location_id"], body=body)[1]
        self.assertEqual(put({"zip": ""})["address"], "200 Arena Dr, Springfield, IL")
        self.assertEqual(put({"name": "Big Gym"})["city"], "Springfield")
        # An editor from before the parts sends one line: they go.
        old = put({"name": "Big Gym", "address": "5 Main St, Waco, TX"})
        self.assertEqual((old["address"], "city" in old), ("5 Main St, Waco, TX", False))
        self.assertEqual(put({"street": "", "city": "", "state": "", "zip": ""})["address"], "")

    def test_labels_on_events_stories_and_albums(self):
        sid = self.published_club()
        rows = (
            (self.schedule, "game_id", {"kind": "event", "title": "Car wash", "date": "2026-12-20"}),
            (self.news, "post_id", {"title": "Big win", "date": "2026-12-01"}),
            (self.albums, "album_id", {"title": "Opening night", "photos": [{"src": "https://sites.example/uploads/u/a.jpg"}]}),
        )
        for lam, key, body in rows:
            status, row = call(lam, "POST", site_id=sid, body=dict(body, tags=[" Fundraiser ", "fundraiser", ""]))
            self.assertEqual((status, row["tags"], row["title"]), (201, ["Fundraiser"], body["title"]))  # its name stays
            at = {"site_id": sid, key: row[key]}
            for bad in ("Fundraiser", list("abcdefg")):
                self.assertEqual(call(lam, "PUT", body={"tags": bad}, **at)[0], 400)
            self.assertEqual(call(lam, "PUT", body={"title": "New name"}, **at)[1]["tags"], ["Fundraiser"])
            self.assertEqual(call(lam, "PUT", body={"tags": []}, **at)[1]["tags"], [])
            self.assertEqual(call(lam, "POST", site_id=sid, body=body)[1]["tags"], [])
            call(lam, "PUT", body={"tags": ["Zebra label"]}, **at)
        # On the website: the event, the story and the album.
        call(self.pages, "PUT", site_id=sid, page_id=self.home_page(sid)["page_id"], body={"blocks": [{"id": "f", "type": "feed", "props": {}}, {"id": "a", "type": "albums", "props": {}}]})
        call(self.publish, "POST", site_id=sid)
        html = self.s3.objects["my-club/index.html"].decode()
        self.assertIn("New name", html)
        self.assertEqual(html.count('<span class="sb-game-label">Zebra label</span>'), 5)  # the event's and story's popups too
        album = [a for a in call(self.sites, "GET", site_id=sid)[1]["albums"] if a["tags"]][0]
        call(self.albums, "PUT", site_id=sid, album_id=album["album_id"], body={"tags": ["Other"]})
        self.assertEqual(self.refresh(sid), "republished")

    def test_news_validation_and_access(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        self.assertEqual(call(self.news, "POST", user=BOB, body={"title": "x", "date": "2026-12-01"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.news, "POST", user=CAROL, body={"title": "x", "date": "2026-12-01"}, site_id=sid)[0], 404)
        bad = [
            {"title": "", "date": "2026-12-01"},
            {"title": "x"},
            {"title": "x", "date": "12/01/2026"},
            {"title": "x", "date": "2026-12-05", "end_date": "2026-12-01"},
        ]
        for body in bad:
            self.assertEqual(call(self.news, "POST", body=body, site_id=sid)[0], 400, body)
        status, post = call(self.news, "POST", site_id=sid, body={
            "title": " We won! ", "date": "2026-12-20", "end_date": "2026-12-22", "body": "Great game",
            "kind": "event", "location": "Gym", "evil": "x"})
        self.assertEqual(status, 201)
        self.assertEqual((post["title"], post["image"], post["body"]), ("We won!", "", "Great game"))
        for ignored in ("evil", "kind", "location"):
            self.assertNotIn(ignored, post)
        status, post = call(self.news, "PUT", body={"title": "We won again"}, site_id=sid, post_id=post["post_id"])
        self.assertEqual((status, post["title"], post["end_date"]), (200, "We won again", "2026-12-22"))
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["news"], [post])
        self.assertEqual(call(self.news, "DELETE", site_id=sid, post_id=post["post_id"])[0], 204)
        self.assertEqual(call(self.news, "DELETE", site_id=sid, post_id=post["post_id"])[0], 404)

    def test_published_news_page_lists_current_posts(self):
        sid, _ = self.create_club()
        call(self.news, "POST", site_id=sid, body={"title": "Old news", "date": "2000-01-01", "end_date": "2000-01-02"})
        call(self.news, "POST", site_id=sid, body={"title": "Season kicks off", "date": "2000-01-01"})
        # Events come from the schedule.
        call(self.schedule, "POST", site_id=sid, body={"kind": "event", "title": "Banquet", "date": "2999-06-01"})
        call(self.publish, "POST", site_id=sid)
        news_page = self.s3.objects["my-club/news/index.html"].decode()
        self.assertIn("Season kicks off", news_page)
        self.assertIn("Banquet", news_page)
        self.assertNotIn("Old news", news_page)
        self.assertIn("Season kicks off", self.s3.objects["my-club/index.html"].decode())

    def test_new_seasons_are_in_the_future(self):
        sid, _ = self.create_club()
        ok = {"name": "S", "start_date": "2026-12-11", "end_date": "2027-02-01"}
        past = [
            dict(ok, start_date="2026-12-10"),  # today isn't the future
            dict(ok, start_date="2026-01-01", end_date="2026-06-01"),
            dict(ok, registration_opens="2026-12-09"),
            dict(ok, registration_closes="2026-12-01"),
        ]
        for body in past:
            status, error = call(self.seasons, "POST", body=body, site_id=sid)
            self.assertEqual(status, 400, body)
            self.assertIn("future" if "registration_opens" not in body and "registration_closes" not in body else "past",
                          error["error"])
        status, season = call(self.seasons, "POST", site_id=sid, body=dict(ok, registration_opens="2026-12-10"))
        self.assertEqual(status, 201)
        # Editing a season that's already under way isn't blocked.
        self.seasons._earliest_today = lambda: "2027-01-15"
        status, season = call(self.seasons, "PUT", site_id=sid, season_id=season["season_id"], body={"end_date": "2027-03-01"})
        self.assertEqual((status, season["end_date"]), (200, "2027-03-01"))

    def test_earliest_today_allows_for_time_zones(self):
        seasons = load_handler("seasons")  # unpinned
        real = seasons.datetime

        class FrozenDatetime(real):
            @classmethod
            def now(cls, tz=None):
                # 8pm Pacific on Dec 10 is already Dec 11 in UTC.
                return real.fromisoformat("2026-12-11T04:00:00+00:00")

        seasons.datetime = FrozenDatetime
        self.assertEqual(seasons._earliest_today(), "2026-12-10")

    def test_season_with_teams_cannot_be_deleted(self):
        sid, _ = self.create_club()
        _, season = call(self.seasons, "POST", body={"name": "S", "start_date": "2027-01-01", "end_date": "2027-02-01"}, site_id=sid)
        _, team = call(self.teams, "POST", body={"name": "Varsity", "season_id": season["season_id"]}, site_id=sid)
        status, body = call(self.seasons, "DELETE", site_id=sid, season_id=season["season_id"])
        self.assertEqual(status, 400)
        self.assertIn("Varsity", body["error"])
        call(self.teams, "DELETE", site_id=sid, team_id=team["team_id"])
        self.assertEqual(call(self.seasons, "DELETE", site_id=sid, season_id=season["season_id"])[0], 204)

    def test_team_validation(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.teams, "POST", body={"name": ""}, site_id=sid)[0], 400)
        self.assertEqual(call(self.teams, "POST", body={"name": "T", "season_id": "nope"}, site_id=sid)[0], 400)
        self.assertEqual(call(self.teams, "POST", body={"name": "T", "coach_emails": [BOB]}, site_id=sid)[0], 400)
        self.add_staff(sid, BOB, "coach")
        status, team = call(self.teams, "POST", body={"name": "T", "coach_emails": ["BOB@example.com", BOB]}, site_id=sid)
        self.assertEqual((status, team["coach_emails"]), (201, [BOB]))

    def test_team_edits_keep_order(self):
        sid, _ = self.create_club()
        _, team = call(self.teams, "POST", body={"name": "T"}, site_id=sid)
        _, edited = call(self.teams, "PUT", body={"name": "T2"}, site_id=sid, team_id=team["team_id"])
        self.assertEqual(edited["order"], team["order"])

    def test_coaches_edit_only_their_own_teams_and_only_some_fields(self):
        sid, _ = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        _, mine = call(self.teams, "POST", body={"name": "Mine", "coach_emails": [CAROL]}, site_id=sid)
        _, other = call(self.teams, "POST", body={"name": "Other"}, site_id=sid)
        status, body = call(self.teams, "PUT", user=CAROL, site_id=sid, team_id=mine["team_id"],
                            body={"description": "Practice Tuesdays", "name": "Renamed", "coach_emails": []})
        self.assertEqual(status, 200)
        self.assertEqual((body["description"], body["name"], body["coach_emails"]), ("Practice Tuesdays", "Mine", [CAROL]))
        self.assertEqual(call(self.teams, "PUT", user=CAROL, body={"description": "x"}, site_id=sid, team_id=other["team_id"])[0], 403)
        self.assertEqual(call(self.teams, "DELETE", user=CAROL, site_id=sid, team_id=mine["team_id"])[0], 403)

    # Uploads

    def test_uploads_are_stored_per_club_for_its_people_only(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.uploads, "POST", body={"content_type": "image/svg+xml", "site_id": sid})[0], 400)
        self.assertEqual(call(self.uploads, "POST", body={"content_type": "image/png"})[0], 403)  # no club
        self.assertEqual(call(self.uploads, "POST", user=BOB, body={"content_type": "image/png", "site_id": sid})[0], 403)
        status, body = call(self.uploads, "POST", body={"content_type": "image/png", "site_id": sid})
        self.assertEqual(status, 200)
        key = body["upload"]["fields"]["key"]
        self.assertTrue(key.startswith(f"uploads/{sid}/other/") and key.endswith(".png"))
        teams = call(self.uploads, "POST", body={"content_type": "image/png", "site_id": sid, "category": "teams"})[1]
        self.assertTrue(teams["upload"]["fields"]["key"].startswith(f"uploads/{sid}/teams/"))
        self.assertTrue(call(self.uploads, "POST", body={"content_type": "image/png", "site_id": sid, "category": "../x"})[1]
                        ["upload"]["fields"]["key"].startswith(f"uploads/{sid}/other/"))
        self.assertEqual(body["url"], f"https://sites.example/{key}")
        self.assertNotIn("preview_upload", body)
        self.assertEqual(self.tables["Uploads"].items[(sid, key)]["uploader"], ALICE)
        self.assertEqual(self.tables["Uploads"].items[(sid, key)]["category"], "other")

    def test_uploads_with_previews_and_videos(self):
        sid, _ = self.create_club()
        # Videos only where the editor asks for them (photo albums).
        self.assertEqual(call(self.uploads, "POST", body={"content_type": "video/mp4", "site_id": sid})[0], 400)
        status, body = call(self.uploads, "POST", body={"content_type": "video/quicktime", "video": True, "preview": True, "site_id": sid})
        self.assertEqual(status, 200)
        key, preview_key = body["upload"]["fields"]["key"], body["preview_upload"]["fields"]["key"]
        self.assertTrue(key.endswith(".mov"))
        self.assertEqual(preview_key, key[: -len(".mov")] + ".preview.jpg")
        self.assertEqual(body["preview_upload"]["fields"]["Content-Type"], "image/jpeg")
        self.assertEqual(body["preview_url"], f"https://sites.example/{preview_key}")
        # S3 refuses anything over the caps: 30 MB videos, 2 MB previews.
        size = lambda k: next(c for c in self.s3.presigned[k] if isinstance(c, list) and c[0] == "content-length-range")[2]
        self.assertEqual((size(key), size(preview_key)), (30 * 1024 * 1024, 2 * 1024 * 1024))
        status, body = call(self.uploads, "POST", body={"content_type": "image/jpeg", "preview": True, "site_id": sid})
        self.assertEqual((status, body["preview_url"].endswith(".preview.jpg")), (200, True))


if __name__ == "__main__":
    unittest.main()
