"""One club in My Clubs (sites/manager.py), add-ons (sites/addons.py), the
website sent elsewhere or on a maintenance page (publish), and role changes
(common.log_roles). Decided and built 2026-12-29."""

import json
import unittest

import test_handlers as th
from test_handlers import ALICE, BOB, CAROL, SNS, call, event
import test_purchases as tp

PRO = tp.PRO

STORAGE = {"name": "More families", "description": "25 more", "price_cents": 2000, "active": True, "adds": {"families": 25}}


class ManagerTest(unittest.TestCase):
    buy, start, pay, api, ends, today = tp.PlansTest.buy, tp.PlansTest.start, tp.PlansTest.pay, tp.PlansTest.api, tp.PlansTest.ends, tp.PlansTest.today
    create_club, add_staff, add = th.HandlerTest.create_club, th.HandlerTest.add_staff, tp.PlansTest.add
    platform = tp.PlansTest.platform

    def setUp(self):
        tp.PlansTest.setUp(self)

    def route(self, handler, method, route, user=ALICE, body=None, **path):
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        result = handler.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def addon(self, method="POST", body=None, addon_id=None, user=BOB):
        return self.route(self.sites, method, "/platform/addons" + ("/{addon_id}" if addon_id else ""), user=user, body=body,
                          **({"addon_id": addon_id} if addon_id else {}))

    def detail(self, sid, user=ALICE):
        return self.route(self.sites, "GET", "/manager/clubs/{site_id}", user=user, site_id=sid)

    def website(self, sid, body, user=ALICE):
        return self.route(self.sites, "PUT", "/manager/clubs/{site_id}/website", user=user, body=body, site_id=sid)

    def test_add_ons(self):
        """A Club Manager buys an add-on for the rest of the year; it adds to
        the plan's limits and renews with the year at the price then."""
        plan = self.add()  # 200 families
        self.assertEqual(self.addon("GET", user=ALICE)[0], 404)
        for bad in ({"name": ""}, {"price_cents": 50}, {"adds": {}}, {"adds": {"families": -1}}, {"adds": {"disk": 5}}):
            self.assertEqual(self.addon(body={**STORAGE, **bad})[0], 400, bad)
        status, addon = self.addon(body=STORAGE)
        self.assertEqual((status, addon["adds"]), (201, {"families": 25}))
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.ends(sid, 73)  # a fifth of the year left
        through = self.tables["Sites"].items[(sid,)]["paid_through"]
        [offer] = self.detail(sid)[1]["buy"]["addons"]
        self.assertEqual(offer["each_cents"], 400)
        self.assertEqual(self.start(user=CAROL, site_id=sid, addon_id=addon["addon_id"])[0], 404)
        self.assertEqual(self.start(site_id=sid, addon_id=addon["addon_id"], quantity=21)[0], 400)
        status, opened = self.start(site_id=sid, addon_id=addon["addon_id"], quantity=2)
        self.assertEqual(status, 201, opened)
        row = self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]
        self.assertEqual((row["kind"], row["amount_cents"], row["through"]), ("addon", 800, through))
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual(self.sites.common.plan_limits(site)["families"], 250)
        self.assertTrue(any("More families" in m["subject"] for m in SNS.sent))
        detail = self.detail(sid)[1]
        self.assertEqual((detail["plan"]["limits"]["families"], detail["plan"]["with_addons"]["families"]), (200, 250))
        self.assertEqual(sorted(h["kind"] for h in detail["history"]), ["addon", "club"])
        # Renewing takes it along at today's price: 2 x $20.
        self.ends(sid, 30)
        [club] = self.api("GET")[1]["clubs"]
        self.assertEqual(club["addons_cents"], 4000)
        status, renewal = self.start(site_id=sid)
        self.assertEqual(status, 201, renewal)
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, renewal["purchase_id"])]["amount_cents"], 90000 + 4000)
        self.assertEqual(self.pay(renewal["purchase_id"])[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual(site["addons"][opened["purchase_id"]]["through"], site["paid_through"])
        self.assertEqual(self.sites.common.plan_limits(site)["families"], 250)
        # A refund takes it off.
        e = event("PUT", user=BOB, body={"action": "refund", "email": ALICE, "reason": "test"}, purchase_id=opened["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual((site["addons"], self.sites.common.plan_limits(site)["families"]), ({}, 200))
        # A plan with no limit on families: nothing to add to.
        free = self.add(name="Free", limits={**PRO["limits"], "families": 0})
        other = self.buy(name="Two", slug="two", plan_id=free["plan_id"], entity={"name": "Hoops Inc", "kind": "business"})["site_id"]
        self.assertEqual(self.start(site_id=other, addon_id=addon["addon_id"])[0], 409)
        self.assertEqual(self.detail(other)[1]["buy"]["addons"], [])

    def test_an_add_on_ends_with_its_year_unless_renewed(self):
        plan = self.add()
        status, addon = self.addon(body=STORAGE)
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        opened = self.start(site_id=sid, addon_id=addon["addon_id"])[1]
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        self.addon("PUT", {**STORAGE, "active": False}, addon_id=addon["addon_id"])  # not sold any more
        self.ends(sid, 30)
        renewal = self.start(site_id=sid)[1]
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, renewal["purchase_id"])]["amount_cents"], 90000)
        self.pay(renewal["purchase_id"])
        self.assertEqual(self.sites.common.plan_limits(self.tables["Sites"].items[(sid,)])["families"], 200)

    def test_the_club_page(self):
        plan = self.add(limits={**PRO["limits"], "teams": 5})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.assertEqual(self.detail(sid, user=CAROL)[0], 404)
        self.add_staff(sid, CAROL, "coach")
        self.assertEqual(self.detail(sid, user=CAROL)[0], 404)  # staff, not its Club Manager
        self.add_staff(sid, BOB, "admin")
        call(self.staff, "PUT", site_id=sid, email=BOB, body={"roles": ["site_builder"]})
        for name in "ABCD":
            call(self.teams, "POST", body={"name": name}, site_id=sid)
        status, body = self.detail(sid)
        self.assertEqual(status, 200, body)
        self.assertEqual((body["club"]["name"], body["plan"]["name"], len(body["history"])), ("Hoops", "Pro", 1))
        self.assertEqual(body["history"][0]["kind"], "club")
        renewal = body["renewal"]
        self.assertEqual((renewal["status"], renewal["plan_on_sale"], renewal["plan_cents"], renewal["payable"]), ("paid", True, 90000, False))
        self.assertEqual(renewal["opens"] < renewal["paid_through"] < renewal["grace_until"] < renewal["deletes_on"], True)
        teams = next(u for u in body["usage"] if u["what"] == "teams")
        self.assertEqual((teams["used"], teams["limit"], teams["level"]), (4, 5, "near"))
        self.assertEqual(body["website"]["url"], "https://sites.example/hoops/")
        people = {p["email"]: p["roles"] for p in body["admins"]["people"]}
        self.assertEqual(people, {ALICE: ["admin", "club_manager"]})  # BOB isn't an Admin now
        log = [(r["email"], r["before"], r["after"]) for r in body["admins"]["log"]]
        self.assertIn((BOB, ["admin"], ["site_builder"]), log)
        self.assertIn((BOB, [], ["admin"]), log)
        self.assertIn((ALICE, [], ["admin", "club_manager"]), log)
        # Home's Needs you: near the team limit.
        near = call(self.sites, "GET", site_id=sid)[1]["plan_check"]["current"]["near"]
        self.assertEqual([(n["what"], n["level"]) for n in near], [("teams", "near")])
        # Access turned off is logged too.
        self.route(self.staff, "PUT", "/sites/{site_id}/access/{email}", body={"disabled": True}, site_id=sid, email=BOB)
        self.assertIn("disabled", [r.get("access") for r in self.detail(sid)[1]["admins"]["log"]])

    def test_near_limits_emails_the_club_managers_once(self):
        plan = self.add(limits={**PRO["limits"], "teams": 5})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        for name in "ABC":
            call(self.teams, "POST", body={"name": name}, site_id=sid)
        scan = self.sites._scan
        self.assertEqual(self.sites.manager.limits_daily(scan), 0)  # 3 of 5
        call(self.teams, "POST", body={"name": "D"}, site_id=sid)
        SNS.sent.clear()
        self.assertEqual(self.sites.manager.limits_daily(scan), 1)
        self.assertIn("near its plan's limits", SNS.sent[0]["subject"])
        self.assertEqual(self.sites.manager.limits_daily(scan), 0)  # once
        call(self.teams, "POST", body={"name": "E"}, site_id=sid)
        self.assertEqual(self.sites.manager.limits_daily(scan), 1)  # full now
        self.assertEqual(self.tables["Sites"].items[(sid,)]["limit_notices"], {"teams": "full"})

    def test_sending_the_website_elsewhere_or_a_maintenance_page(self):
        plan = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.add_staff(sid, CAROL, "site_builder")
        self.assertEqual(self.website(sid, {"offline": {"mode": "redirect", "url": "https://x.org"}}, user=CAROL)[0], 404)
        for bad in ({"mode": "away"}, {"mode": "redirect", "url": "http://x.org"}, {"mode": "redirect", "url": "x.org"},
                    {"mode": "redirect", "url": "https://sites.example/hoops/"}):
            self.assertEqual(self.website(sid, {"offline": bad})[0], 400, bad)
        self.tables["Sites"].items[(sid,)].pop("approval", None)  # a card purchase still waits for approval
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        home = "hoops/index.html"
        self.assertNotIn(b"has moved", self.s3.objects[home])
        SNS.sent.clear()
        status, body = self.website(sid, {"offline": {"mode": "redirect", "url": "https://old.example.org/home"}})
        self.assertEqual((status, body["offline"]["mode"]), (200, "redirect"))
        self.assertTrue(any("offline" in m["subject"] for m in SNS.sent))  # its Web Builder is told
        self.publish.handler({"site_id": sid}, None)  # the refresh the save asks for
        page = self.s3.objects[home].decode()
        self.assertIn('http-equiv="refresh" content="0; url=https://old.example.org/home"', page)
        self.assertNotIn("<script", page)
        # Publishing still works, and still shows the redirect.
        status, published = call(self.publish, "POST", site_id=sid)
        self.assertEqual((status, published["offline"]), (200, "redirect"))
        self.assertIn(b"has moved", self.s3.objects[home])
        # A maintenance page, escaped.
        self.website(sid, {"offline": {"mode": "maintenance", "message": "Back <soon>\nThanks"}})
        self.publish.handler({"site_id": sid}, None)
        page = self.s3.objects[home].decode()
        self.assertIn("currently unavailable", page)
        self.assertIn("Back &lt;soon&gt;<br>Thanks", page)
        # Back on: the club's pages again.
        self.assertEqual(self.website(sid, {"offline": None})[0], 200)
        self.publish.handler({"site_id": sid}, None)
        self.assertNotIn(b"currently unavailable", self.s3.objects[home])
        self.assertNotIn("offline", self.tables["Sites"].items[(sid,)])

    def test_a_club_never_published_still_answers_while_offline(self):
        plan = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.website(sid, {"offline": {"mode": "maintenance", "message": ""}})
        self.publish.handler({"site_id": sid}, None)
        self.assertIn(b"currently unavailable", self.s3.objects["hoops/index.html"])
        self.website(sid, {"offline": None})
        self.publish.handler({"site_id": sid}, None)
        self.assertNotIn("hoops/index.html", self.s3.objects)
        # Taken down: nothing to redirect.
        self.tables["Sites"].items[(sid,)]["takedown"] = {"reason": "x"}
        self.assertEqual(self.website(sid, {"offline": {"mode": "maintenance"}})[0], 409)


if __name__ == "__main__":
    unittest.main()
