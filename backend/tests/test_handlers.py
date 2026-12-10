"""Handler logic tests against in-memory fakes of the DynamoDB/S3 calls the
Lambdas make, so they run without AWS credentials or boto3 installed.

Run from the repo root: python3 -m unittest discover backend/tests
"""

import importlib.util
import json
import os
import sys
import types
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FUNCTIONS = os.path.join(ROOT, "backend", "functions")


# --- fakes --------------------------------------------------------------------


class ClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class Key:
    def __init__(self, name):
        self.name = name

    def eq(self, value):
        return (self.name, value)


class FakeTable:
    def __init__(self, name, keys):
        self.name, self.keys, self.items = name, keys, {}

    def _key(self, item):
        return tuple(item[k] for k in self.keys)

    def get_item(self, Key):
        item = self.items.get(self._key(Key))
        return {"Item": json.loads(json.dumps(item))} if item else {}

    def put_item(self, Item, ConditionExpression=None):
        if ConditionExpression and self._key(Item) in self.items:
            raise ClientError("ConditionalCheckFailedException")
        self.items[self._key(Item)] = json.loads(json.dumps(Item, default=str))

    def delete_item(self, Key):
        self.items.pop(self._key(Key), None)

    def update_item(self, Key, UpdateExpression, ExpressionAttributeValues=None):
        item = self.items[self._key(Key)]
        if UpdateExpression.startswith("SET "):
            field = UpdateExpression[4:].split(" = ")[0]
            item[field] = list(ExpressionAttributeValues.values())[0]
        elif UpdateExpression.startswith("REMOVE "):
            item.pop(UpdateExpression[7:], None)

    def query(self, KeyConditionExpression, IndexName=None, **kwargs):
        # Index queries filter on the index's key attribute, same as a
        # table query in this fake.
        name, value = KeyConditionExpression
        return {"Items": [json.loads(json.dumps(i)) for i in self.items.values() if i.get(name) == value]}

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
    def __init__(self, s3):
        self.s3 = s3

    def paginate(self, Bucket, Prefix):
        yield {"Contents": [{"Key": k} for k in sorted(self.s3.objects) if k.startswith(Prefix)]}


class FakeS3:
    def __init__(self):
        self.objects = {}

    def put_object(self, Bucket, Key, Body, **kwargs):
        self.objects[Key] = Body

    def delete_objects(self, Bucket, Delete):
        for o in Delete["Objects"]:
            self.objects.pop(o["Key"], None)

    def get_paginator(self, name):
        return FakePaginator(self)

    def generate_presigned_post(self, Bucket, Key, Fields, Conditions, ExpiresIn):
        return {"url": f"https://{Bucket}.s3.amazonaws.com/", "fields": dict(Fields, key=Key)}


TABLE_KEYS = {
    "Sites": ("site_id",),
    "Pages": ("site_id", "page_id"),
    "Slugs": ("slug",),
    "Staff": ("site_id", "email"),
    "Seasons": ("site_id", "season_id"),
    "Teams": ("site_id", "team_id"),
}


def install_fakes():
    tables = {name: FakeTable(name, keys) for name, keys in TABLE_KEYS.items()}
    s3 = FakeS3()

    boto3 = types.ModuleType("boto3")
    boto3.resource = lambda service: types.SimpleNamespace(Table=lambda name: tables[name])
    boto3.client = lambda service, **kwargs: s3
    conditions = types.ModuleType("boto3.dynamodb.conditions")
    conditions.Key = Key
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
            "SITES_BUCKET": "bucket",
            "SITES_ORIGIN": "https://sites.example",
        }
    )
    return tables, s3


def load_handler(name):
    sys.path.insert(0, os.path.join(FUNCTIONS, name))
    try:
        spec = importlib.util.spec_from_file_location(f"{name}_handler", os.path.join(FUNCTIONS, name, "handler.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.pop(0)


ALICE, BOB, CAROL = "alice@example.com", "bob@example.com", "carol@example.com"


def event(method, user=ALICE, body=None, verified="true", **path):
    claims = {"sub": f"sub-{user}", "email": user, "email_verified": verified} if user else {}
    return {
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "pathParameters": path or None,
        "body": json.dumps(body) if body is not None else None,
    }


def call(handler, *args, **kwargs):
    result = handler.handler(event(*args, **kwargs), None)
    return result["statusCode"], json.loads(result["body"])


# --- tests --------------------------------------------------------------------


class HandlerTest(unittest.TestCase):
    def setUp(self):
        self.tables, self.s3 = install_fakes()
        self.sites = load_handler("sites")
        self.pages = load_handler("pages")
        self.publish = load_handler("publish")
        self.uploads = load_handler("uploads")
        self.staff = load_handler("staff")
        self.seasons = load_handler("seasons")
        self.teams = load_handler("teams")

    def create_club(self, slug="my-club", user=ALICE):
        status, body = call(self.sites, "POST", user=user, body={"name": "My Club", "slug": slug})
        self.assertEqual(status, 201, body)
        return body["site"]["site_id"], body

    def add_staff(self, sid, email, role):
        status, body = call(self.staff, "POST", body={"email": email, "role": role}, site_id=sid)
        self.assertEqual(status, 201, body)

    def home_page(self, sid):
        return next(p for p in call(self.sites, "GET", site_id=sid)[1]["pages"] if p["path"] == "")

    # Access

    def test_requires_signed_in_verified_user(self):
        for module in (self.sites, self.pages, self.publish, self.uploads, self.staff, self.seasons, self.teams):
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
        self.assertEqual([(c["site_id"], c["role"]) for c in clubs], [(sid, "admin")])
        status, body = call(self.sites, "GET", user=BOB, site_id=sid)
        self.assertEqual((status, body["role"]), (200, "admin"))
        # Emails match case-insensitively.
        self.assertEqual(call(self.sites, "GET", user="BOB@Example.com", site_id=sid)[0], 200)

    def test_coaches_can_view_but_not_change_the_club(self):
        sid, body = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        home = body["pages"][0]["page_id"]
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=sid)[1]["role"], "coach")
        for module, method, extra in (
            (self.sites, "PUT", {}),
            (self.sites, "DELETE", {}),
            (self.pages, "PUT", {"page_id": home}),
            (self.publish, "POST", {}),
            (self.staff, "POST", {}),
            (self.seasons, "POST", {}),
            (self.teams, "POST", {}),
        ):
            status, _ = call(module, method, user=CAROL, body={"name": "x"}, site_id=sid, **extra)
            self.assertEqual(status, 403, (module.__name__, method))

    # Clubs

    def test_new_club_gets_the_template_and_its_creator_as_admin(self):
        sid, body = self.create_club()
        self.assertEqual(body["role"], "admin")
        self.assertEqual([m["email"] for m in body["staff"]], [ALICE])
        paths = [p["path"] for p in sorted(body["pages"], key=lambda p: p["order"])]
        self.assertEqual(paths, ["", "about", "schedule", "news", "sponsors", "store", "donate", "register"])
        home = body["pages"][0]
        self.assertEqual(home["blocks"][0]["props"]["buttonUrl"], "/my-club/register/")

    def test_slug_rules(self):
        for bad in ("", "a/b", "-dash", "dash-", "has space", "uploads", "_assets", "x" * 41):
            self.assertEqual(call(self.sites, "POST", body={"name": "n", "slug": bad})[0], 400, bad)

    def test_slug_is_globally_unique(self):
        self.create_club(slug="taken")
        status, body = call(self.sites, "POST", user=BOB, body={"name": "Mine", "slug": "taken"})
        self.assertEqual(status, 409)

    def test_update_club_ignores_slug_and_cleans_theme(self):
        sid, _ = self.create_club()
        status, body = call(self.sites, "PUT", site_id=sid,
                            body={"name": "Renamed", "slug": "hijack", "theme": {"primary": "#000000", "evil": "x"}})
        self.assertEqual((status, body["name"], body["slug"]), (200, "Renamed", "my-club"))
        self.assertEqual(body["theme"], {"primary": "#000000"})

    def test_delete_club_removes_everything(self):
        sid, _ = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        _, season = call(self.seasons, "POST", body={"name": "2027", "start_date": "2027-01-01", "end_date": "2027-03-01"}, site_id=sid)
        call(self.teams, "POST", body={"name": "Varsity", "season_id": season["season_id"]}, site_id=sid)
        call(self.publish, "POST", site_id=sid)
        self.assertEqual(call(self.sites, "DELETE", site_id=sid)[0], 204)
        self.assertEqual(self.s3.objects, {})
        for table in self.tables.values():
            self.assertEqual(table.items, {}, table.name)

    # Pages and publishing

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
        self.assertEqual(call(self.pages, "DELETE", site_id=sid, page_id=page["page_id"])[0], 204)

    def test_blocks_are_validated(self):
        sid, _ = self.create_club()
        ids = dict(site_id=sid, page_id=self.home_page(sid)["page_id"])
        for bad in ("nope", [{"type": "text"}], [{"id": "a", "type": "text", "props": []}], [{"id": "a", "type": "x"}] * 201):
            self.assertEqual(call(self.pages, "PUT", body={"blocks": bad}, **ids)[0], 400)
        status, body = call(self.pages, "PUT", body={"blocks": [{"id": "a", "type": "text", "props": {"body": "hi"}}]}, **ids)
        self.assertEqual((status, body["blocks"][0]["props"]), (200, {"body": "hi"}))

    def test_publish_writes_pages_and_removes_stale_ones(self):
        sid, _ = self.create_club()
        status, body = call(self.publish, "POST", site_id=sid)
        self.assertEqual((status, body["url"]), (200, "https://sites.example/my-club/"))
        self.assertEqual(len(self.s3.objects), 8)
        self.assertIn(b'href="/my-club/about/"', self.s3.objects["my-club/index.html"])

        about = next(p for p in call(self.sites, "GET", site_id=sid)[1]["pages"] if p["path"] == "about")
        call(self.pages, "PUT", body={"path": "who-we-are"}, site_id=sid, page_id=about["page_id"])
        call(self.publish, "POST", site_id=sid)
        self.assertIn("my-club/who-we-are/index.html", self.s3.objects)
        self.assertNotIn("my-club/about/index.html", self.s3.objects)

        self.assertEqual(call(self.publish, "DELETE", site_id=sid)[0], 204)
        self.assertEqual(self.s3.objects, {})
        self.assertNotIn("published_at", call(self.sites, "GET", site_id=sid)[1]["site"])

    def test_publish_does_not_touch_other_clubs_with_a_shared_prefix(self):
        sid, _ = self.create_club(slug="shop")
        self.s3.objects["shop-two/index.html"] = b"other club"
        call(self.publish, "POST", site_id=sid)
        self.assertIn("shop-two/index.html", self.s3.objects)

    # Staff

    def test_staff_rules(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.staff, "POST", body={"email": "nope", "role": "coach"}, site_id=sid)[0], 400)
        self.assertEqual(call(self.staff, "POST", body={"email": BOB, "role": "owner"}, site_id=sid)[0], 400)
        self.add_staff(sid, "Bob@Example.com", "coach")
        self.assertEqual(call(self.staff, "POST", body={"email": BOB, "role": "coach"}, site_id=sid)[0], 409)
        # Emails arrive URL-encoded in the path.
        status, body = call(self.staff, "PUT", body={"role": "admin"}, site_id=sid, email="bob%40example.com")
        self.assertEqual((status, body["role"]), (200, "admin"))

    def test_a_club_always_keeps_one_admin(self):
        sid, _ = self.create_club()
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
            "registration_opens": "2026-11-01", "registration_closes": "2026-12-15"})
        self.assertEqual(status, 201)
        status, season = call(self.seasons, "PUT", body={"name": "Winter 27"}, site_id=sid, season_id=season["season_id"])
        self.assertEqual((status, season["name"], season["start_date"]), (200, "Winter 27", "2027-01-01"))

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

    def test_uploads_are_scoped_to_the_user_and_image_types(self):
        self.assertEqual(call(self.uploads, "POST", body={"content_type": "image/svg+xml"})[0], 400)
        status, body = call(self.uploads, "POST", body={"content_type": "image/png"})
        self.assertEqual(status, 200)
        key = body["upload"]["fields"]["key"]
        self.assertTrue(key.startswith(f"uploads/sub-{ALICE}/") and key.endswith(".png"))
        self.assertEqual(body["url"], f"https://sites.example/{key}")


if __name__ == "__main__":
    unittest.main()
