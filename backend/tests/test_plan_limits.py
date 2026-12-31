"""A club's plan limits, enforced by the Lambdas (common.plan_limits; the
plan is put on the club when it's paid for: test_purchases.py)."""

import json
import unittest

import test_handlers as th
from test_handlers import call, event

NEW = "new.parent@example.com"
KIDS = [{"first_name": "Ava", "last_name": "New", "birth_date": "2015-04-02"}]


class PlanLimitsTest(unittest.TestCase):
    setUp, create_club = th.HandlerTest.setUp, th.HandlerTest.create_club

    def on_plan(self, sid, **limits):
        """Puts the club on a plan with these limits (the rest: none)."""
        self.tables["Sites"].items[(sid,)]["plan"] = {"plan_id": "basic000001", "name": "Basic",
                                                     "limits": {**self.sites.common.PLAN_LIMITS, **limits}}

    def join(self, sid, user=NEW):
        e = event("POST", user=user, body={"parent": {"name": "Nia"}, "children": KIDS}, site_id=sid)
        e["routeKey"] = "POST /sites/{site_id}/family/join"
        result = self.family.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_no_plan_no_limits(self):
        sid, _ = self.create_club()
        for n in range(3):
            self.assertEqual(call(self.teams, "POST", body={"name": f"T{n}"}, site_id=sid)[0], 201)
        self.assertEqual(call(self.albums, "POST", body={"title": "Day"}, site_id=sid)[0], 201)

    def test_old_team_limits_are_ignored(self):
        for clubs in (1, 4):
            sid, _ = self.create_club(slug=f"club-{clubs}")
            self.on_plan(sid, clubs=clubs, teams=1, families=10)
            for name in ("A", "B"):
                self.assertEqual(call(self.teams, "POST", body={"name": name}, site_id=sid)[0], 201)
            site = self.tables["Sites"].items[(sid,)]
            self.assertNotIn("teams", self.sites.common.plan_limits(site))
            self.assertNotIn("teams", self.sites.common.plan_usage(site))

    def test_only_approved_families_with_access_and_children_count(self):
        sid, _ = self.create_club()
        self.on_plan(sid, families=1)
        site = self.tables["Sites"].items[(sid,)]

        def used():
            return self.sites.common.plan_usage(site)["families"]

        def create(name, **fields):
            return call(self.families, "POST", body={"parent": {"name": name}, **fields}, site_id=sid)

        def edit(row, **fields):
            return call(self.families, "PUT", body=fields, site_id=sid, family_id=row["family_id"])[0]

        status, first = create("First", children=KIDS)
        self.assertEqual(status, 201)
        self.assertEqual(used(), 1)
        self.assertEqual(create("Over", children=KIDS)[0], 403)
        status, pending = self.join(sid)
        self.assertEqual(status, 201)
        status, empty = create("Empty")
        self.assertEqual(status, 201)
        status, disabled = create("Disabled", sign_in="off", children=KIDS)
        self.assertEqual(status, 201)
        self.assertEqual(used(), 1)
        self.assertEqual(edit(pending, approval="approved"), 403)
        self.assertEqual(edit(empty, children=KIDS), 403)
        self.assertEqual(edit(disabled, sign_in="on"), 403)
        self.assertEqual(edit(first, children=[*KIDS, {"first_name": "Sam"}]), 200)
        self.assertEqual(used(), 1)
        self.assertEqual(edit(first, sign_in="off"), 200)
        self.assertEqual(used(), 0)
        self.assertEqual(edit(pending, approval="approved"), 200)
        self.assertEqual(used(), 1)
        self.assertEqual(edit(pending, children=[]), 200)
        self.assertEqual(edit(disabled, sign_in="on"), 200)
        self.assertEqual(used(), 1)
        self.assertEqual(edit(disabled, access_until="2000-01-01"), 200)
        self.assertEqual(used(), 0)
        self.assertEqual(edit(empty, children=KIDS), 200)
        self.assertEqual(edit(disabled, access_until=""), 403)
        linked = self.tables["Families"].items[(sid, empty["family_id"])]["player_ids"]
        del self.tables["Players"].items[(sid, linked[0])]
        self.assertEqual(used(), 0)
        self.assertEqual(edit(disabled, access_until=""), 200)

    def test_no_albums(self):
        sid, _ = self.create_club()
        album = call(self.albums, "POST", body={"title": "Day"}, site_id=sid)[1]
        self.on_plan(sid, albums=False)
        self.assertEqual(call(self.albums, "POST", body={"title": "More"}, site_id=sid)[0], 403)
        self.assertEqual(call(self.albums, "PUT", body={"title": "Day 2"}, site_id=sid, album_id=album["album_id"])[0], 403)
        self.assertEqual(call(self.albums, "DELETE", site_id=sid, album_id=album["album_id"])[0], 204)  # cleaning up is fine

    def test_no_website(self):
        sid, _ = self.create_club()
        self.on_plan(sid, site_builder=False)
        status, body = call(self.pages, "POST", site_id=sid, body={"title": "Camps", "path": "camps"})
        self.assertEqual(status, 403)
        self.assertIn("doesn't include a website", body["error"])
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 403)
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"theme": {"primary": "#112233"}})[0], 403)
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"name": "Renamed"})[0], 200)  # Club Info isn't the website

    def test_no_store(self):
        sid, _ = self.create_club()
        item = {"item_id": "a1b2c3d4e5f6", "name": "Shirt", "price_cents": 2000, "on": "on"}
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"store": [item]}})[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        today = self.sites.common.club_today(site)
        self.assertEqual(len(self.sites.common.store_for_sale(site, today)), 1)
        self.on_plan(sid, store=False)
        self.assertEqual(self.sites.common.store_for_sale(site, today), [])  # nothing to buy, on the site or in checkout
        self.assertEqual(self.publish._club_data(site)["info"]["store"], [])
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"store": [{**item, "name": "Hat"}]}})[0], 403)

    def test_retention_is_the_same_for_every_club(self):
        sid, _ = self.create_club()
        site = self.tables["Sites"].items[(sid,)]
        state = self.messages._season_state
        seasons = {"s": {"end_date": "2026-01-01"}}
        self.assertEqual(state({"season_id": "s"}, seasons, "2026-03-01", self.messages._keep_days(site))[0], "closed")
        self.on_plan(sid, retention_days=30)  # an older plan's setting counts for nothing
        self.assertEqual(self.messages._keep_days(self.tables["Sites"].items[(sid,)]), 90)


if __name__ == "__main__":
    unittest.main()
