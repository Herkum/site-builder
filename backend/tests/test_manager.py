"""One club in My Clubs (sites/manager.py), add-ons (sites/addons.py), the
website sent elsewhere or on a maintenance page (publish), and role changes
(common.log_roles). Decided and built 2026-12-29."""

import json
import unittest
from unittest import mock

import test_handlers as th
from test_handlers import ALICE, BOB, CAROL, SNS, call, event
import test_purchases as tp

PRO = tp.PRO

FAMILIES = "item-families"  # 25 more families, at Default prices (addons.py)
DOMAIN = "item-register_domain"  # Purchase domain name: always listed, priced by the name


def priced(items):
    """Extra items but Purchase domain name (listed with no default price)."""
    return [a for a in items if a["addon_id"] != DOMAIN]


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

    def addon(self, user=BOB):
        return self.route(self.sites, "GET", "/platform/addons", user=user)

    def prices(self, **body):
        """Default prices: what the extra items cost."""
        status, saved = self.route(self.sites, "PUT", "/platform/prices", user=BOB, body=body)
        self.assertEqual(status, 200, saved)

    def detail(self, sid, user=ALICE):
        return self.route(self.sites, "GET", "/manager/clubs/{site_id}", user=user, site_id=sid)

    def website(self, sid, body, user=ALICE):
        return self.route(self.sites, "PUT", "/manager/clubs/{site_id}/website", user=user, body=body, site_id=sid)

    def test_domain_search_for_club_managers(self):
        """Add-Ons › Purchase domain name searches for the club's Club
        Managers (and Platform Admins); anyone else gets 404."""
        import test_domains
        sid = self.buy(name="Hoops", slug="hoops", plan_id=self.add()["plan_id"])["site_id"]
        self.sites.domain_buy._domains = lambda: test_domains.FakeRoute53Domains()
        status, body = self.route(self.sites, "POST", "/manager/clubs/{site_id}/domain/search", body={"name": "Lincoln Hoops"},
                                  site_id=sid)
        self.assertEqual(status, 200, body)
        self.assertEqual([(r["name"], r["available"], r["price_cents"]) for r in body["results"]],
                         [("lincolnhoops.com", False, 1500), ("lincolnhoops.org", True, 1500), ("lincolnhoops.net", True, 1700)])
        self.assertEqual(self.route(self.sites, "POST", "/manager/clubs/{site_id}/domain/search", user=BOB, body={"name": "Hoops"},
                                    site_id=sid)[0], 200)
        self.assertEqual(self.route(self.sites, "POST", "/manager/clubs/{site_id}/domain/search", user=CAROL, body={"name": "Hoops"},
                                    site_id=sid)[0], 404)

    def test_album_space_by_album(self):
        """The club page lists album space album by album (website albums by
        their photos' uploads, team albums by folder) and says MB under 1 GB."""
        plan = self.add()  # albums, 50 GB
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        a, b, gone = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"
        base = f"https://sites.example/uploads/{sid}/albums"
        self.tables["Albums"].items[(sid, "alb1")] = {"site_id": sid, "album_id": "alb1", "title": "Spring",
                                                      "photos": [{"src": f"{base}/{a}.jpg", "preview": f"{base}/{a}.preview.jpg"},
                                                                 {"src": f"{base}/{b}.mov", "type": "video"}]}
        self.tables["Albums"].items[(sid, "alb2")] = {"site_id": sid, "album_id": "alb2", "title": "Empty", "photos": []}
        sizes = {f"{a}.jpg": 3_000_000, f"{a}.preview.jpg": 100_000, f"{b}-web.mp4": 4_000_000, f"{b}-still.0000000.jpg": 50_000,
                 f"{gone}.jpg": 1_000_000}
        self.s3.sizes = getattr(self.s3, "sizes", {})
        for name, size in sizes.items():
            self.s3.objects[f"uploads/{sid}/albums/{name}"] = b"x"
            self.s3.sizes[f"uploads/{sid}/albums/{name}"] = size
        self.tables["Teams"].items[(sid, "t1")] = {"site_id": sid, "team_id": "t1", "name": "14U Black"}
        self.tables["Messages"].items[(sid, "g#t1#ta1")] = {"site_id": sid, "msg_key": "g#t1#ta1", "team_id": "t1", "title": "Tournament"}
        self.s3.upload_version(f"files/{sid}/teams/t1/albums/ta1/i1", size=2_000_000)
        self.s3.upload_version(f"files/{sid}/teams/t1/messages/m1", size=9_000_000)  # not album space
        status, body = self.detail(sid)
        self.assertEqual(status, 200, body)
        catalog = body["albums"]
        self.assertEqual([(r["kind"], r["title"], r["team"], r["files"], r["bytes"]) for r in catalog["albums"]],
                         [("website", "Spring", "", 4, 7_150_000), ("team", "Tournament", "14U Black", 1, 2_000_000), ("website", "Empty", "", 0, 0)])
        self.assertEqual((catalog["loose"], catalog["total"]), ({"files": 1, "bytes": 1_000_000}, 10_150_000))
        [space] = [u for u in body["usage"] if u["what"] == "storage_gb"]
        self.assertEqual(space["bytes"], 10_150_000)
        self.assertEqual((self.sites.common.space_text(10_150_000), self.sites.common.space_text(3 * 1024 ** 3)), ("9.7 MB", "3.0 GB"))

    def test_website_visits(self):
        """The sites distribution's logs become a row a club a day: pages
        only, people only, devices counted once; Club Managers, Admins and
        Platform Admins see the last 30 days; others don't."""
        import gzip
        from datetime import date
        plan = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        visits = self.sites.visits
        old_domain = visits.common.SITES_DOMAIN
        visits.common.SITES_DOMAIN = "team-manager.us"
        visits.os.environ.update(LOGS_BUCKET="logs", SITES_DISTRIBUTION_ID="E123")

        def restore():
            visits.common.SITES_DOMAIN = old_domain
            for name in ("LOGS_BUCKET", "SITES_DISTRIBUTION_ID"):
                visits.os.environ.pop(name, None)
        self.addCleanup(restore)

        def line(uri, host="hoops.team-manager.us", ip="1.2.3.4", agent="Mozilla/5.0%20(Mac)", status="200", method="GET"):
            fields = ["2026-12-28", "10:00:00", "SEA", "100", ip, method, "d1.cloudfront.net", uri, status, "-", agent, "-", "-",
                      "Hit", "id", host, "https", "100", "0.01"]
            return "\t".join(fields)
        lines = ["#Version: 1.0", line("/"), line("/"), line("/about/", ip="5.6.7.8"), line("/about/index.html"),
                 line("/_assets/site.css"), line("/uploads/x/photo.jpg"), line("/news/", agent="Googlebot/2.1"),
                 line("/missing/", status="404"), line("/", method="HEAD"),
                 line("/hoops/schedule/", host="d1.cloudfront.net"),  # the old address
                 line("/", host="nobody.team-manager.us")]  # no such club
        self.s3.objects["sites/E123.2026-12-28-10.abc.gz"] = gzip.compress("\n".join(lines).encode())
        self.s3.objects["sites/E123.2026-12-27-10.abc.gz"] = gzip.compress(line("/").encode())
        self.assertEqual(visits.daily(self.sites._scan, today=date(2026, 12, 29)), {"clubs": 1, "updated": 1})
        row = self.tables["SiteVisits"].items[(sid, "2026-12-28")]
        self.assertEqual((row["views"], row["visitors"]), (5, 2))
        self.assertEqual(row["pages"], {"/": 2, "/about/": 2, "/schedule/": 1})
        self.assertEqual(self.tables["Sites"].items[(sid,)]["visits"], {"views": 6, "visitors": 3, "through": "2026-12-28"})
        report = visits.report(sid, today=date(2026, 12, 29))
        self.assertEqual((len(report["days"]), report["days"][-1], report["views"]), (30, {"day": "2026-12-28", "views": 5, "visitors": 2}, 6))
        self.assertEqual(report["pages"][0], {"path": "/", "views": 3})
        # Counting again overwrites, never adds.
        visits.daily(self.sites._scan, today=date(2026, 12, 29))
        self.assertEqual(self.tables["SiteVisits"].items[(sid, "2026-12-28")]["views"], 5)
        # Who sees them: the club page (Club Managers), Club Info (Admins), Platform.
        self.assertIn("visits", self.detail(sid)[1])
        status, usage = self.route(self.sites, "GET", "/sites/{site_id}/usage", site_id=sid)
        self.assertEqual((status, set(usage)), (200, {"visits", "space"}), usage)
        self.assertEqual(self.route(self.sites, "GET", "/sites/{site_id}/usage", user=CAROL, site_id=sid)[0], 404)
        self.assertIn("visits", self.route(self.sites, "GET", "/platform/clubs/{site_id}", user=BOB, site_id=sid)[1])

    def test_add_ons(self):
        """A Club Manager buys an extra item, priced from Default prices, for
        the rest of the year; it adds to the plan's limits and renews with the
        year at the default price then."""
        plan = self.add()  # 200 families
        self.assertEqual(self.addon(user=ALICE)[0], 404)
        self.assertEqual(priced(self.addon()[1]["addons"]), [])  # nothing priced: nothing sold
        self.prices(families={"cents": 2000})
        [addon] = priced(self.addon()[1]["addons"])
        self.assertEqual((addon["addon_id"], addon["adds"], addon["price_cents"]), (FAMILIES, {"families": 25}, 2000))
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.ends(sid, 73)  # a fifth of the year left
        through = self.tables["Sites"].items[(sid,)]["paid_through"]
        [offer] = priced(self.detail(sid)[1]["buy"]["addons"])
        self.assertEqual(offer["each_cents"], 400)
        self.assertEqual(self.start(user=CAROL, site_id=sid, addon_id=FAMILIES)[0], 404)
        self.assertEqual(self.start(site_id=sid, addon_id=FAMILIES, quantity=21)[0], 400)
        status, opened = self.start(site_id=sid, addon_id=FAMILIES, quantity=2)
        self.assertEqual(status, 201, opened)
        row = self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]
        self.assertEqual((row["kind"], row["amount_cents"], row["through"]), ("addon", 800, through))
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual(self.sites.common.plan_limits(site)["families"], 250)
        self.assertTrue(any("25 more families" in m["subject"] for m in SNS.sent))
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
        e = event("PUT", user=BOB, body={"action": "refund", "email": ALICE, "reason": "test", "confirm": "hoops"}, purchase_id=opened["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual((site["addons"], self.sites.common.plan_limits(site)["families"]), ({}, 200))
        # A plan with no limit on families: nothing to add to.
        free = self.add(name="Free", limits={**PRO["limits"], "families": 0})
        other = self.buy(name="Two", slug="two", plan_id=free["plan_id"], entity={"name": "Hoops Inc", "kind": "business"})["site_id"]
        self.assertEqual(self.start(site_id=other, addon_id=FAMILIES)[0], 409)
        self.assertEqual(priced(self.detail(other)[1]["buy"]["addons"]), [])

    def test_purchase_domain_name(self):
        """Add-Ons › Purchase domain name: the name's fee at Route 53, plus the
        item's own price for the rest of the year; codes never touch the fee;
        paying registers it for the club; it renews with the year, fee included."""
        plan = self.add()
        self.prices(register_domain=1000)
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.ends(sid, 73)  # a fifth of the year left: $2 of the $10
        [listed] = [a for a in self.detail(sid)[1]["buy"]["addons"] if a["addon_id"] == DOMAIN]
        self.assertTrue(listed["domain"])  # the screen shows its search box
        domain_buy = self.sites.purchases.domain_buy
        owner = {"address": "1 Main St", "city": "Portland", "state": "OR", "zip": "97201"}  # Club Info's address, in parts
        registered = []
        with mock.patch.object(domain_buy, "for_sale", lambda name: (name, 1500)), \
                mock.patch.object(domain_buy, "register", lambda site, body, actor: registered.append((site["site_id"], body["domain"], actor))):
            self.assertEqual(self.start(site_id=sid, addon_id=DOMAIN, domain="hoops.org", contact=owner)[0], 400)  # terms not agreed
            self.assertEqual(self.start(site_id=sid, addon_id=DOMAIN, domain="hoops.org", contact=owner, agree=True)[0], 409)  # no club email
            self.tables["Sites"].items[(sid,)]["info"] = {"email": "club@hoops.org", "phone": "5035551234"}
            self.tables["Staff"].items[(sid, ALICE)]["name"] = "Alice"
            self.assertEqual(self.start(site_id=sid, addon_id=DOMAIN, domain="hoops.org", contact=owner, agree=True)[0], 400)  # no last name
            self.tables["Staff"].items[(sid, ALICE)]["name"] = "Alice Ash"
            self.assertEqual(self.start(site_id=sid, addon_id=DOMAIN, domain="hoops.org", contact={**owner, "zip": "x"}, agree=True)[0], 400)
            status, opened = self.start(site_id=sid, addon_id=DOMAIN, domain="hoops.org", contact=owner, agree=True)
            self.assertEqual(status, 201, opened)
            row = self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]
            self.assertEqual((row["amount_cents"], row["domain_name"]), (200 + 1500, "hoops.org"))
            # Owned by the club's organization; the registrar writes to Club Info's email; the buyer is the contact.
            contact = row["domain"]["contact"]
            self.assertEqual((contact["type"], contact["organization"], contact["email"], contact["last_name"]),
                             ("company", "Hoops Inc", "club@hoops.org", "Ash"))
            self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        self.assertEqual(registered, [(sid, "hoops.org", ALICE)])
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual(self.sites.common.plan_limits(site)["own_domain"], "register")
        # Renewing takes it along: the item's $10 and the name's $15.
        self.ends(sid, 30)
        self.assertEqual(self.api("GET")[1]["clubs"][0]["addons_cents"], 2500)
        # A name that's no longer free when paid: the purchase says why, Platform Admins are told.
        other = self.buy(name="Two", slug="two", plan_id=plan["plan_id"], entity={"name": "Two Inc", "kind": "business"})["site_id"]
        self.tables["Sites"].items[(other,)]["info"] = {"email": "club@two.org", "phone": "5035551234"}
        self.tables["Staff"].items[(other, ALICE)]["name"] = "Alice Ash"

        def taken(site, body, actor):
            raise self.sites.common.Conflict("hoops.net was just taken. Search again.")

        with mock.patch.object(domain_buy, "for_sale", lambda name: (name, 1500)), mock.patch.object(domain_buy, "register", taken):
            opened = self.start(site_id=other, addon_id=DOMAIN, domain="hoops.net", contact=owner, agree=True)[1]
            self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        self.assertIn("just taken", self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]["domain_error"])
        self.assertTrue(any("Couldn't register hoops.net" in m["subject"] for m in SNS.sent))

    def test_add_ons_from_before(self):
        """Add-ons bought before extra items keep their benefits (not retired
        team ones) until their year ends, and aren't renewed."""
        plan = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.ends(sid, 30)
        site = self.tables["Sites"].items[(sid,)]
        site["addons"] = {}
        for key, adds in (("old", {"teams": 5}), ("mixed", {"teams": 1, "families": 25})):
            site["addons"][key] = {"addon_id": key, "name": "More families", "adds": adds, "through": site["paid_through"]}
        self.assertEqual(self.api("GET")[1]["clubs"][0]["addons_cents"], 0)  # not sold any more
        self.assertEqual(self.detail(sid)[1]["plan"]["with_addons"]["families"], 225)

    def test_an_add_on_ends_with_its_year_unless_renewed(self):
        plan = self.add()
        self.prices(families={"cents": 2000})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        opened = self.start(site_id=sid, addon_id=FAMILIES)[1]
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        self.prices()  # no default price: not sold any more
        self.ends(sid, 30)
        renewal = self.start(site_id=sid)[1]
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, renewal["purchase_id"])]["amount_cents"], 90000)
        self.pay(renewal["purchase_id"])
        self.assertEqual(self.sites.common.plan_limits(self.tables["Sites"].items[(sid,)])["families"], 200)

    def test_the_club_page(self):
        plan = self.add(limits={**PRO["limits"], "families": 5})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        self.assertEqual(self.detail(sid, user=CAROL)[0], 404)
        self.add_staff(sid, CAROL, "coach")
        self.assertEqual(self.detail(sid, user=CAROL)[0], 404)  # staff, not its Club Manager
        self.add_staff(sid, BOB, "admin")
        call(self.staff, "PUT", site_id=sid, email=BOB, body={"roles": ["site_builder"]})
        for name in "ABCD":
            tp.add_active_family(self.tables, sid, name)
        status, body = self.detail(sid)
        self.assertEqual(status, 200, body)
        self.assertEqual((body["club"]["name"], body["plan"]["name"], len(body["history"])), ("Hoops", "Pro", 1))
        self.assertEqual(body["history"][0]["kind"], "club")
        renewal = body["renewal"]
        self.assertEqual((renewal["status"], renewal["plan_on_sale"], renewal["plan_cents"], renewal["payable"]), ("paid", True, 90000, False))
        self.assertEqual(renewal["opens"] < renewal["paid_through"] < renewal["grace_until"] < renewal["deletes_on"], True)
        self.assertNotIn("teams", [u["what"] for u in body["usage"]])
        families = next(u for u in body["usage"] if u["what"] == "families")
        self.assertEqual((families["used"], families["limit"], families["level"]), (4, 5, "near"))
        self.assertEqual(body["website"]["url"], "https://sites.example/hoops/")
        people = {p["email"]: p["roles"] for p in body["admins"]["people"]}
        self.assertEqual(people, {ALICE: ["admin", "club_manager"]})  # BOB isn't an Admin now
        log = [(r["email"], r["before"], r["after"]) for r in body["admins"]["log"]]
        self.assertIn((BOB, ["admin"], ["site_builder"]), log)
        self.assertIn((BOB, [], ["admin"]), log)
        self.assertIn((ALICE, [], ["admin", "club_manager"]), log)
        # Home's Needs you: near the family limit.
        near = call(self.sites, "GET", site_id=sid)[1]["plan_check"]["current"]["near"]
        self.assertEqual([(n["what"], n["level"]) for n in near], [("families", "near")])
        # Access turned off is logged too.
        self.route(self.staff, "PUT", "/sites/{site_id}/access/{email}", body={"disabled": True}, site_id=sid, email=BOB)
        self.assertIn("disabled", [r.get("access") for r in self.detail(sid)[1]["admins"]["log"]])

    def test_near_limits_emails_the_club_managers_once(self):
        plan = self.add(limits={**PRO["limits"], "families": 5})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        for name in "ABC":
            tp.add_active_family(self.tables, sid, name)
        scan = self.sites._scan
        self.assertEqual(self.sites.manager.limits_daily(scan), 0)  # 3 of 5
        tp.add_active_family(self.tables, sid, "D")
        SNS.sent.clear()
        self.assertEqual(self.sites.manager.limits_daily(scan), 1)
        self.assertIn("near its plan's limits", SNS.sent[0]["subject"])
        self.assertEqual(self.sites.manager.limits_daily(scan), 0)  # once
        tp.add_active_family(self.tables, sid, "E")
        self.assertEqual(self.sites.manager.limits_daily(scan), 1)  # full now
        self.assertEqual(self.tables["Sites"].items[(sid,)]["limit_notices"], {"families": "full"})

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
