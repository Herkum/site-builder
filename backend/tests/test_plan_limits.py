"""A club's plan limits, enforced by the Lambdas (common.plan_limits; the
plan is put on the club when it's paid for: test_purchases.py)."""

import json
import unittest

import test_handlers as th
from test_handlers import SNS, call, event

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

    def test_teams_up_to_the_limit_counting_seasons_not_over(self):
        sid, _ = self.create_club()
        self.on_plan(sid, teams=2)
        old = call(self.teams, "POST", body={"name": "Old"}, site_id=sid)[1]
        self.assertEqual(call(self.teams, "POST", body={"name": "B"}, site_id=sid)[0], 201)
        status, body = call(self.teams, "POST", body={"name": "C"}, site_id=sid)
        self.assertEqual(status, 403)
        self.assertIn("plan allows 2 teams", body["error"])
        # A team whose season is over doesn't count.
        self.tables["Seasons"].put_item(Item={"site_id": sid, "season_id": "s-old", "name": "2020", "start_date": "2020-01-01",
                                              "end_date": "2020-06-01"})
        self.tables["Teams"].items[(sid, old["team_id"])]["season_id"] = "s-old"
        self.assertEqual(call(self.teams, "POST", body={"name": "C"}, site_id=sid)[0], 201)

    def test_families_full_refuses_joins_and_tells_the_admins(self):
        sid, _ = self.create_club()
        self.on_plan(sid, families=1)
        self.assertEqual(call(self.families, "POST", body={"parent": {"name": "First"}}, site_id=sid)[0], 201)
        status, body = call(self.families, "POST", body={"parent": {"name": "Second"}}, site_id=sid)
        self.assertEqual(status, 403)
        self.assertIn("plan allows 1 families", body["error"])
        SNS.sent.clear()
        status, body = self.join(sid)
        self.assertEqual(status, 403)
        self.assertIn("Contact the club", body["error"])
        self.assertTrue(any("couldn't join" in m["subject"] and NEW in m["message"] for m in SNS.sent))
        self.on_plan(sid, families=2)
        self.assertEqual(self.join(sid)[0], 201)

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

    def test_retention_from_the_plan(self):
        sid, _ = self.create_club()
        site = self.tables["Sites"].items[(sid,)]
        state = self.messages._season_state
        seasons = {"s": {"end_date": "2026-01-01"}}
        self.assertEqual(self.messages._keep_days(site), 90)
        self.assertEqual(state({"season_id": "s"}, seasons, "2026-03-01", self.messages._keep_days(site))[0], "closed")
        self.on_plan(sid, retention_days=30)
        self.assertEqual(state({"season_id": "s"}, seasons, "2026-03-01", self.messages._keep_days(site))[0], "expired")


if __name__ == "__main__":
    unittest.main()
