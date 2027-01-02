"""Buying clubs and paying for another year (sites/purchases.py)."""

import json
import os
import unittest
from datetime import date, timedelta
from unittest import mock

import test_handlers as th
from test_handlers import ALICE, BOB, CAROL, SNS, call, event

GOOD, DECLINED = "4242 4242 4242 4242", "4000 0000 0000 0002"


def add_active_family(tables, sid, name):
    tables["Players"].put_item(Item={"site_id": sid, "player_id": name})
    tables["Families"].put_item(Item={"site_id": sid, "family_id": name, "player_ids": [name]})


class PurchasesTest(unittest.TestCase):
    create_club = th.HandlerTest.create_club
    add_staff = th.HandlerTest.add_staff

    def setUp(self):
        th.HandlerTest.setUp(self)
        th.sell_clubs(self)
        SNS.sent.clear()

    def api(self, method, user=ALICE, body=None, purchase_id=None, pay=False):
        e = event(method, user=user, body=body, **({"purchase_id": purchase_id} if purchase_id else {}))
        e["routeKey"] = f"{method} /purchases" + ("/{purchase_id}" if purchase_id else "") + ("/pay" if pay else "")
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def start(self, user=ALICE, **body):
        body = body or {"name": "Hoops", "slug": "hoops"}
        if "site_id" not in body and "entity" not in body:  # a new club names who it belongs to
            body["entity"] = {"name": "Hoops Inc", "kind": "business"}
        return self.api("POST", user, body)

    def pay(self, purchase_id, card=GOOD, user=ALICE):
        return self.api("POST", user, {"card_number": card}, purchase_id, pay=True)

    def buy(self, user=ALICE, **body):
        status, checkout = self.start(user, **body)
        self.assertEqual(status, 201, checkout)
        status, bought = self.pay(checkout["purchase_id"], user=user)
        self.assertEqual(status, 200, bought)
        return bought

    def today(self, sid):
        return date.fromisoformat(self.sites.purchases.common.club_today(self.tables["Sites"].items[(sid,)]))

    def ends(self, sid, days):
        """Sets the club's paid year to end in `days`."""
        self.tables["Sites"].items[(sid,)]["paid_through"] = (self.today(sid) + timedelta(days)).isoformat()

    def test_buying_a_club(self):
        bought = self.buy(name="Hoops", slug="Hoops")
        sid = bought["site_id"]
        site = self.tables["Sites"].items[(sid,)]
        year = (self.today(sid).replace(year=self.today(sid).year + 1)).isoformat()
        self.assertEqual((site["name"], site["slug"], site["paid_through"]), ("Hoops", "hoops", year))
        self.assertEqual(self.tables["Slugs"].items[("hoops",)]["site_id"], sid)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["roles"], ["admin", "club_manager"])
        self.assertTrue(call(self.sites, "GET", site_id=sid)[1]["pages"])
        _, mine = self.api("GET")
        self.assertEqual([(c["name"], c["status"], c["payable"]) for c in mine["clubs"]], [("Hoops", "paid", False)])
        self.assertEqual([(p["amount_cents"], p["last4"], p["through"]) for p in mine["purchases"]], [(50000, "4242", year)])
        self.assertTrue(any("Receipt" in m["subject"] and "$500.00" in m["message"] and "no money moved" in m["message"] for m in SNS.sent))
        self.assertNotIn("4242424242424242", json.dumps(list(self.tables["ClubPurchases"].items.values())).replace(" ", ""))

    def test_a_declined_card_makes_no_club_and_frees_the_address(self):
        _, checkout = self.start()
        for card, why in ((DECLINED, "declined"), ("4111 1111 1111 1111", "Test mode"), (None, "Test mode")):
            status, body = self.pay(checkout["purchase_id"], card)
            self.assertEqual(status, 400)
            self.assertIn(why, body["error"])
        self.assertEqual((self.tables["Sites"].items, self.tables["Slugs"].items, self.tables["Staff"].items), ({}, {}, {}))
        self.assertEqual(self.api("GET")[1]["purchases"], [])
        self.assertEqual(self.pay(checkout["purchase_id"])[0], 200)  # another card, same checkout

    def test_paying_twice_charges_once(self):
        _, checkout = self.start()
        charge = mock.Mock(return_value=(True, "", "4242"))
        with mock.patch("payments.MockProvider.charge", charge):
            first, again = self.pay(checkout["purchase_id"])[1], self.pay(checkout["purchase_id"])[1]
            self.assertEqual((first["through"], charge.call_count), (again["through"], 1))
        self.assertEqual((len(self.tables["Sites"].items), len(self.tables["Staff"].items)), (1, 1))
        # Two clicks at once: the second is turned away while the first pays.
        _, checkout = self.start(name="B", slug="b")
        inner = []
        def slow(_self, card):
            inner.append(self.pay(checkout["purchase_id"])[0])
            return True, "", "4242"
        with mock.patch("payments.MockProvider.charge", slow):
            self.assertEqual(self.pay(checkout["purchase_id"])[0], 200)
        self.assertEqual(inner, [409])

    def test_the_address_was_taken_while_paying(self):
        _, checkout = self.start()
        self.buy(BOB, name="Other", slug="hoops")
        with mock.patch("payments.MockProvider.charge") as charge:
            status, body = self.pay(checkout["purchase_id"])
        self.assertEqual((status, charge.called), (400, False))
        self.assertIn("weren't charged", body["error"])
        self.assertEqual(len(self.tables["Slugs"].items), 1)  # still the other club's
        self.assertEqual(self.start()[0], 409)

    def test_a_crash_after_the_charge_is_finished_later(self):
        _, checkout = self.start()
        with mock.patch.object(self.sites, "_new_club", side_effect=RuntimeError), self.assertRaises(RuntimeError):
            self.pay(checkout["purchase_id"])
        self.assertEqual(self.tables["Sites"].items, {})
        row = next(iter(self.tables["ClubPurchases"].items.values()))
        self.assertEqual(row["status"], "paid")
        row["paid_at"] -= 61000
        row["finishing_at"] -= 61000  # the crashed run's claim
        self.assertEqual(len(self.api("GET")[1]["clubs"]), 1)
        self.api("GET")
        self.assertEqual(len(self.tables["Sites"].items), 1)

    def test_another_year(self):
        sid = self.buy()["site_id"]
        self.assertEqual(self.start(site_id=sid)[0], 409)  # just paid
        self.ends(sid, 60)
        through = self.tables["Sites"].items[(sid,)]["paid_through"]
        self.buy(site_id=sid)
        self.assertEqual(self.tables["Sites"].items[(sid,)]["paid_through"], self.sites.purchases._year_after(through))  # on top
        self.ends(sid, -10)
        self.assertEqual(self.api("GET")[1]["clubs"][0]["status"], "grace")
        self.buy(site_id=sid)
        self.assertEqual(self.tables["Sites"].items[(sid,)]["paid_through"], self.sites.purchases._year_after(self.today(sid).isoformat()))
        self.assertEqual(len(self.tables["Sites"].items), 1)
        # Two checkouts for the same year: the second isn't charged.
        self.ends(sid, 10)
        one, two = self.start(site_id=sid)[1], self.start(site_id=sid)[1]
        self.assertEqual([self.pay(c["purchase_id"])[0] for c in (one, two)], [200, 400])

    def test_statuses(self):
        sid = self.buy()["site_id"]
        for days, expected in ((61, ("paid", False)), (60, ("paid", True)), (31, ("paid", True)), (30, ("due", True)), (0, ("due", True)), (-1, ("grace", True)),
                               (-30, ("grace", True)), (-31, ("stopped", True))):
            self.ends(sid, days)
            club = self.api("GET")[1]["clubs"][0]
            self.assertEqual((club["status"], club["payable"]), expected, days)
        self.assertEqual(self.sites.purchases._year_after("2028-02-29"), "2029-02-28")

    def test_only_its_club_managers_pay_for_a_club(self):
        self.tables["ClubPlans"].items.clear()  # free to create
        sid, _ = self.create_club()
        self.tables["Staff"].items[(sid, ALICE)]["roles"] = ["admin"]  # Alice: its Admin, not a Club Manager
        th.sell_clubs(self)
        self.assertEqual(self.start(site_id=sid)[0], 404)
        self.assertEqual(self.api("GET")[1]["clubs"], [])
        self.tables["Staff"].put_item(Item={"site_id": sid, "email": BOB, "roles": ["club_manager"]})  # from Team Manager
        self.assertEqual(self.api("GET", BOB)[1]["clubs"][0]["status"], "unpaid")
        # A plan put on it by hand, with no year paid: "Not paid yet", and paying works.
        self.tables["Sites"].items[(sid,)]["plan"] = {"plan_id": "standard0001", "name": "Standard", "limits": {}}
        self.assertEqual(self.api("GET", BOB)[1]["clubs"][0]["status"], "no_year")
        self.buy(BOB, site_id=sid)
        _, checkout = self.start(BOB, name="B", slug="b")
        self.assertEqual(self.api("GET", CAROL, purchase_id=checkout["purchase_id"])[0], 404)  # someone else's
        self.assertEqual(self.pay(checkout["purchase_id"], user=CAROL)[0], 404)
        self.tables["Staff"].items[(sid, BOB)]["disabled"] = True
        self.assertEqual(self.api("GET", BOB)[1]["clubs"], [])

    def test_a_checkout_expires_in_an_hour(self):
        _, checkout = self.start()
        next(iter(self.tables["ClubPurchases"].items.values()))["created_at"] -= 3600001
        self.assertEqual(self.api("GET", purchase_id=checkout["purchase_id"])[1]["status"], "expired")
        self.assertEqual(self.pay(checkout["purchase_id"])[0], 409)

    def test_with_no_price_clubs_are_free_and_nothing_is_sold(self):
        with mock.patch.dict(os.environ, {"PAYMENT_PROVIDER": ""}):
            self.assertEqual((self.api("GET")[1]["plans"], self.start()[0]), ([], 400))
        self.tables["ClubPlans"].items[("standard0001",)]["active"] = False
        self.assertEqual((self.api("GET")[1]["plans"], self.start()[0]), ([], 400))
        self.create_club()

    def test_new_club_checks(self):
        for body in ({"name": "", "slug": "x"}, {"name": "X", "slug": "Bad Slug"}, {"name": "X", "slug": "admin"}, {"name": "X", "slug": "x", "timezone": "Mars"}):
            self.assertEqual(self.start(**body)[0], 400, body)
        with mock.patch.dict(os.environ, {"PLATFORM_ADMINS": BOB}):
            sid = self.buy()["site_id"]
            # Decided 2026-12-29: a card payment nobody approved still waits...
            self.assertEqual(self.tables["Sites"].items[(sid,)]["approval"], "pending")
            # ...a purchase a Platform Admin approved is the club's approval.
            self.tables["ClubPlans"].items[("standard0001",)]["approval"] = True
            status, asked = self.start(name="Checked", slug="checked")
            self.assertEqual((status, asked.get("pending")), (201, True), asked)
            e = event("PUT", user=BOB, body={"action": "approve", "email": ALICE}, purchase_id=asked["purchase_id"])
            e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
            self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
            self.assertEqual(self.pay(asked["purchase_id"])[0], 200)
            site = self.tables["Sites"].items[(self.tables["Slugs"].items[("checked",)]["site_id"],)]
            self.assertNotIn("approval", site)
            self.assertTrue(site["approved_by"].startswith("purchase "))
            # Someone not buying still waits (a Platform Admin's own club doesn't).
            with mock.patch.object(self.sites.purchases, "selling", return_value=False):
                self.assertEqual(call(self.sites, "POST", user=CAROL, body={"name": "Mine", "slug": "mine", "entity": {"name": "Org", "kind": "business"}})[0], 201)
            self.assertEqual(self.tables["Sites"].items[(self.tables["Slugs"].items[("mine",)]["site_id"],)]["approval"], "pending")
            self.assertEqual(call(self.sites, "POST", user=BOB, body={"name": "Free", "slug": "free", "entity": {"name": "Org", "kind": "business"}})[0], 201)



PRO = {"name": "Pro", "description": "Everything", "price_cents": 90000, "active": True,
       "limits": {"site_builder": True, "families": "200", "teams": 20, "store": True, "albums": True, "storage_gb": 50,
                  "retention_days": 365, "integrations": ["instagram"]}}


class PlansTest(unittest.TestCase):
    """Platform › Plans (sites/plans.py) and buying on a plan."""

    buy, start, pay, api, ends = PurchasesTest.buy, PurchasesTest.start, PurchasesTest.pay, PurchasesTest.api, PurchasesTest.ends
    today, create_club = PurchasesTest.today, th.HandlerTest.create_club

    def setUp(self):
        PurchasesTest.setUp(self)
        self.tables["ClubPlans"].items.clear()
        os.environ["PLATFORM_ADMINS"] = BOB
        self.addCleanup(os.environ.pop, "PLATFORM_ADMINS", None)

    def platform(self, method, body=None, plan_id=None, user=BOB):
        e = event(method, user=user, body=body, **({"plan_id": plan_id} if plan_id else {}))
        e["routeKey"] = f"{method} /platform/plans" + ("/{plan_id}" if plan_id else "")
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def add(self, **changes):
        status, plan = self.platform("POST", {**PRO, **changes})
        self.assertEqual(status, 201, plan)
        return plan

    def test_platform_admins_make_and_change_plans(self):
        self.assertEqual(self.platform("GET", user=ALICE)[0], 404)
        self.assertEqual(self.platform("POST", PRO, user=ALICE)[0], 404)
        plan = self.add()
        self.assertEqual(plan["limits"], {"site_builder": True, "families": 200, "store": True, "albums": True,
                                          "storage_gb": 50, "integrations": [], "clubs": 1, "clubs_min": 0, "own_domain": ""})  # Instagram taken off the list: dropped
        self.assertEqual((plan["created_by"], plan["approval"]), (BOB, False))
        for bad in ({"name": ""}, {"price_cents": 50}, {"price_cents": "900"}, {"limits": {**PRO["limits"], "families": -1}},
                    {"limits": {**PRO["limits"], "integrations": "instagram"}},
                    {"limits": {**PRO["limits"], "clubs": 0}}, {"limits": {**PRO["limits"], "clubs": 51}},
                    {"limits": {**PRO["limits"], "own_domain": "transfer"}}, {"limits": {**PRO["limits"], "own_domain": True}}):
            self.assertEqual(self.platform("POST", {**PRO, **bad})[0], 400, bad)
        status, changed = self.platform("PUT", {**PRO, "name": "Pro+", "limits": {**PRO["limits"], "albums": False}}, plan["plan_id"])
        self.assertEqual((status, changed["name"], changed["limits"]["storage_gb"]), (200, "Pro+", 0))  # no albums, no space
        self.assertEqual(self.platform("PUT", PRO, "nope")[0], 404)
        _, listed = self.platform("GET")
        self.assertEqual([p["name"] for p in listed["plans"]], ["Pro+"])
        self.assertEqual(listed["integrations"], {})
        # Own domain: one the club owns, one we register, or either.
        for how in ("connect", "register", "either", ""):
            limits = self.platform("PUT", {**PRO, "limits": {**PRO["limits"], "own_domain": how}}, plan["plan_id"])[1]["limits"]
            self.assertEqual(limits["own_domain"], how)
        self.assertEqual(set(listed["own_domain_choices"]), {"", "connect", "register", "either"})

    def test_buying_on_a_plan_puts_its_limits_on_the_club(self):
        basic = self.add(name="Basic", price_cents=30000, limits={**PRO["limits"], "families": 5, "store": False})
        pro = self.add()
        self.add(name="Old", active=False)
        _, mine = self.api("GET")
        self.assertEqual([p["name"] for p in mine["plans"]], ["Basic", "Pro"])  # on sale, cheapest first
        self.assertEqual(self.start(name="Hoops", slug="hoops")[1]["error"], "Pick a plan.")
        sid = self.buy(name="Hoops", slug="hoops", plan_id=basic["plan_id"])["site_id"]
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual((site["plan"]["name"], self.sites.common.plan_limits(site)["families"]), ("Basic", 5))
        row = next(iter(self.tables["ClubPurchases"].items.values()))
        self.assertEqual(row["amount_cents"], 30000)
        self.assertTrue(any("Basic plan" in m["message"] for m in SNS.sent))
        # A new price reaches the club when it renews; its plan unless it picks another.
        self.platform("PUT", {**PRO, "name": "Basic", "price_cents": 35000, "limits": {**PRO["limits"], "families": 6}}, basic["plan_id"])
        self.assertEqual(self.sites.common.plan_limits(self.tables["Sites"].items[(sid,)])["families"], 5)
        self.ends(sid, 10)
        self.buy(site_id=sid)
        self.assertEqual(max(r["amount_cents"] for r in self.tables["ClubPurchases"].items.values()), 35000)
        self.assertEqual(self.sites.common.plan_limits(self.tables["Sites"].items[(sid,)])["families"], 6)
        self.ends(sid, 10)
        self.buy(site_id=sid, plan_id=pro["plan_id"])
        self.assertEqual(self.tables["Sites"].items[(sid,)]["plan"]["name"], "Pro")
        self.ends(sid, 10)
        self.assertEqual(self.start(site_id=sid, plan_id="gone")[1]["error"], "That plan isn't sold any more. Pick another.")

    def test_a_club_too_big_for_a_smaller_plan_cleans_up_first(self):
        small = self.add(name="Small", price_cents=30000, limits={**PRO["limits"], "families": 1, "storage_gb": 1})
        pro = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=pro["plan_id"])["site_id"]
        families = self.tables["Families"]
        for name in ("A", "B"):
            add_active_family(self.tables, sid, name)
        photo = f"uploads/{sid}/albums/{'2' * 8}-2222-2222-2222-{'2' * 12}.jpg"
        self.s3.objects[photo], self.s3.sizes = b"", {photo: 2 * 1024 ** 3}
        self.ends(sid, 10)
        SNS.sent.clear()
        status, body = self.start(site_id=sid, plan_id=small["plan_id"])
        self.assertEqual(status, 409, body)
        self.assertEqual([(o["what"], o["used"], o["limit"]) for o in body["over"]], [("families", 2, 1), ("storage_gb", 2.0, 1)])
        self.assertIn("more than the Small plan allows", body["error"])
        self.assertTrue(any("Clean up Hoops" in m["subject"] for m in SNS.sent))
        # Admins see what to clean up on Home (the club GET's plan_check).
        check = call(self.sites, "GET", site_id=sid)[1]["plan_check"]
        self.assertEqual((check["wanted"]["name"], len(check["wanted"]["over"]), check["current"]["over"]), ("Small", 2, []))
        self.assertEqual(self.tables["Sites"].items[(sid,)]["plan_cleanup"]["by"], ALICE)
        # Cleaned up: the move goes through, and the card goes away.
        del families.items[(sid, "B")]
        del self.s3.objects[photo]
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["plan_check"]["wanted"]["over"], [])
        status, checkout = self.start(site_id=sid, plan_id=small["plan_id"])
        self.assertEqual(status, 201, checkout)
        # It grew again before paying: not charged.
        add_active_family(self.tables, sid, "C")
        status, body = self.pay(checkout["purchase_id"])
        self.assertEqual((status, "weren't charged" in body["error"]), (400, True), body)
        del families.items[(sid, "C")]
        self.assertEqual(self.pay(checkout["purchase_id"])[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual((site["plan"]["name"], "plan_cleanup" in site), ("Small", False))
        # Nothing over; at its one family, Needs you says it's full.
        check = call(self.sites, "GET", site_id=sid)[1]["plan_check"]
        self.assertEqual((check["current"]["over"], [(n["what"], n["level"]) for n in check["current"]["near"]]), ([], [("families", "full")]))
        # Staying on a plan is never refused, even past its limits.
        add_active_family(self.tables, sid, "extra")
        self.ends(sid, 10)
        self.assertEqual(self.start(site_id=sid)[0], 201)
        self.assertEqual(call(self.sites, "GET", site_id=sid)[1]["plan_check"]["current"]["over"][0]["what"], "families")

    def test_plans_are_ordered_by_dragging(self):
        cheap, dear, mid = self.add(name="Cheap", price_cents=10000), self.add(name="Dear"), self.add(name="Mid", price_cents=50000)
        _, listed = self.platform("GET")
        self.assertEqual([p["name"] for p in listed["plans"]], ["Cheap", "Dear", "Mid"])  # new ones go last
        e = event("PUT", user=BOB, body={"plan_ids": [mid["plan_id"], cheap["plan_id"], dear["plan_id"]]})
        e["routeKey"] = "PUT /platform/plan-order"
        result = self.sites.handler(e, None)
        self.assertEqual([p["name"] for p in json.loads(result["body"])["plans"]], ["Mid", "Cheap", "Dear"])
        # Editing a plan keeps its place; a list missing one is refused.
        self.platform("PUT", {**PRO, "name": "Dear", "order": 0}, dear["plan_id"])
        self.assertEqual([p["name"] for p in self.platform("GET")[1]["plans"]], ["Mid", "Cheap", "Dear"])
        e["body"] = json.dumps({"plan_ids": [mid["plan_id"]]})
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 409)
        e["requestContext"]["authorizer"]["jwt"]["claims"]["email"] = ALICE
        e["body"] = json.dumps({"plan_ids": [mid["plan_id"], cheap["plan_id"], dear["plan_id"]]})
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 404)  # Platform Admins only

    def add_bundle_club(self, purchase_id, name, user=ALICE):
        e = event("POST", user=user, body={"name": name, "slug": name.lower()}, purchase_id=purchase_id)
        e["routeKey"] = "POST /purchases/{purchase_id}/clubs"
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_a_bundle_covers_several_clubs_renewed_together(self):
        trio = self.add(name="Trio", price_cents=120000, limits={**PRO["limits"], "clubs": 3})
        solo = self.add(name="Solo", price_cents=40000)
        bought = self.buy(name="North", slug="north", plan_id=trio["plan_id"])
        north, pid = bought["site_id"], bought["purchase_id"]
        bundles = self.api("GET")[1]["bundles"]
        self.assertEqual([(b["plan"], b["clubs"], [c["name"] for c in b["used"]]) for b in bundles], [("Trio", 3, ["North"])])
        # The buyer sets up the others: same plan, same paid year, Club Manager and Admin.
        status, made = self.add_bundle_club(pid, "South")
        self.assertEqual(status, 201, made)
        south = made["site"]["site_id"]
        sites = self.tables["Sites"].items
        self.assertEqual((sites[(south,)]["paid_through"], sites[(south,)]["plan"]["name"]), (sites[(north,)]["paid_through"], "Trio"))
        self.assertEqual(set(self.tables["Staff"].items[(south, ALICE)]["roles"]), {"admin", "club_manager"})
        self.assertEqual(self.add_bundle_club(pid, "South")[0], 409)  # the address is taken
        self.assertEqual(self.add_bundle_club(pid, "East")[0], 201)
        status, body = self.add_bundle_club(pid, "West")
        self.assertEqual((status, "All 3 clubs" in body["error"]), (409, True))
        self.assertEqual(self.add_bundle_club(pid, "West", user="someone@example.com")[0], 404)  # only the buyer
        # Renewing any of them renews all three, at the bundle's price; a plan for fewer clubs is refused.
        for sid in (north, south):
            self.ends(sid, 10)
        east = next(s for s in sites.values() if s["name"] == "East")["site_id"]
        self.ends(east, 10)
        status, body = self.start(site_id=south, plan_id=solo["plan_id"])
        self.assertEqual((status, "3 clubs share this bundle" in body["error"]), (409, True))
        self.buy(site_id=south)
        through = {sites[(sid,)]["paid_through"] for sid in (north, south, east)}
        self.assertEqual((len(through), max(r["amount_cents"] for r in self.tables["ClubPurchases"].items.values())), (1, 120000))
        # A deleted club frees its place in the bundle.
        call(self.sites, "DELETE", site_id=east)
        self.assertEqual(len(self.api("GET")[1]["bundles"][0]["used"]), 2)
        self.assertEqual(self.add_bundle_club(pid, "West")[0], 201)
        # A refund of the renewal takes the year back from every club.
        renewal = next(r for r in self.tables["ClubPurchases"].items.values() if r.get("kind") == "year")
        e = event("PUT", user=BOB, body={"action": "refund", "email": ALICE, "reason": "Test", "confirm": renewal["club"]}, purchase_id=renewal["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
        self.assertLess(sites[(north,)]["paid_through"], renewal["through"])
        self.assertLess(sites[(south,)]["paid_through"], renewal["through"])

    def test_a_range_of_clubs_is_priced_per_club(self):
        """Decided 2026-12-28: a plan's clubs can be a range; the buyer picks how
        many at checkout and pays per club, picks again at renewal (never fewer
        than are set up), and can add clubs during the year for the rest of it."""
        self.assertEqual(self.platform("POST", {**PRO, "limits": {**PRO["limits"], "clubs": 5, "clubs_min": 6}})[0], 400)
        fixed = self.add(name="Fixed", limits={**PRO["limits"], "clubs": 3, "clubs_min": 3})
        self.assertEqual(fixed["limits"]["clubs_min"], 0)  # the same as the most: a fixed bundle
        team = self.add(name="Team", price_cents=20000, limits={**PRO["limits"], "clubs": 6, "clubs_min": 2})
        for bundle in (fixed, team):
            self.assertNotIn("teams", bundle["limits"])
            self.assertEqual(bundle["limits"]["families"], 200)
        for bad in (None, 1, 7, "x"):
            status, body = self.start(name="North", slug="north", plan_id=team["plan_id"], **({} if bad is None else {"clubs": bad}))
            self.assertEqual((status, "2 to 6 clubs" in body.get("error", "")), (400, True), bad)
        # 3 clubs: 3 x $200, a code's amount off the whole.
        self.tables["ClubCodes"].put_item(Item={"code": "TEAM", "email": ALICE, "kind": "amount", "amount_cents": 5000, "starts": "2000-01-01",
                                                "ends": "2999-12-31", "applies": "both", "plan_ids": [], "max_uses": 0, "uses": 0, "active": True})
        bought = self.buy(name="North", slug="north", plan_id=team["plan_id"], clubs=3, code="TEAM")
        row = self.tables["ClubPurchases"].items[(ALICE, bought["purchase_id"])]
        self.assertEqual((row["amount_cents"], row["clubs"]), (55000, 3))
        north = bought["site_id"]
        [bundle] = self.api("GET")[1]["bundles"]
        self.assertEqual((bundle["clubs"], bundle["room"]), (3, 3))
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "South")[0], 201)
        # During the year: more clubs, for the rest of it, up to the plan's most.
        self.ends(north, 73)  # a fifth of the year left
        self.ends(next(s["site_id"] for s in self.tables["Sites"].items.values() if s["name"] == "South"), 73)
        [bundle] = self.api("GET")[1]["bundles"]
        self.assertEqual((bundle["room"], bundle["add_each_cents"]), (3, 4000))
        self.assertEqual(self.start(site_id=north, add_clubs=4)[0], 400)
        self.assertEqual(self.start(user=CAROL, site_id=north, add_clubs=1)[0], 404)  # only its Club Managers
        status, more = self.start(site_id=north, add_clubs=2)
        self.assertEqual(status, 201, more)
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, more["purchase_id"])]["amount_cents"], 8000)
        self.assertEqual(self.pay(more["purchase_id"])[0], 200)
        bundle_row = self.tables["ClubPurchases"].items[(ALICE, bought["purchase_id"])]
        self.assertEqual(bundle_row["bundle_clubs"], 5)
        self.assertEqual(self.tables["Sites"].items[(north,)]["paid_through"], (self.today(north) + timedelta(73)).isoformat())  # same year
        self.assertTrue(any("2 more clubs" in m["subject"] for m in SNS.sent))
        # Renewing picks again: never fewer than are set up (2), within the range.
        for sid in (north, next(s["site_id"] for s in self.tables["Sites"].items.values() if s["name"] == "South")):
            self.ends(sid, 30)
        self.assertEqual(self.start(site_id=north)[0], 400)
        status, body = self.start(site_id=north, clubs=2)
        self.assertEqual(status, 201, body)
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, body["purchase_id"])]["amount_cents"], 40000)
        self.assertEqual(self.pay(body["purchase_id"])[0], 200)
        self.assertEqual(bundle_row["bundle_clubs"], 2)
        self.assertEqual(self.api("GET")[1]["bundles"][0]["room"], 4)  # up to 6 again
        # A fixed plan's bundle can't grow during the year.
        other = self.buy(name="East", slug="east", plan_id=fixed["plan_id"])
        self.assertEqual(self.start(site_id=other["site_id"], add_clubs=1)[0], 409)

    def test_an_entitys_club_managers_share_its_bundles_and_payments(self):
        """Decided 2026-12-29: every Club Manager of the entity sees its
        bundles and payments and sets up and adds clubs. Moving a club to
        another organization stays the Platform Admins'."""
        team = self.add(name="Team", price_cents=20000, limits={**PRO["limits"], "clubs": 6, "clubs_min": 2})
        bought = self.buy(name="North", slug="north", plan_id=team["plan_id"], clubs=3)
        north = bought["site_id"]
        hoops = self.tables["Sites"].items[(north,)]["entity_id"]
        self.assertEqual(self.plat("POST", "/entities/{entity_id}/managers", {"email": CAROL, "name": "Carol"}, user=ALICE, entity_id=hoops)[0], 200)
        _, mine = self.api("GET", user=CAROL)
        self.assertEqual([b["purchase_id"] for b in mine["bundles"]], [bought["purchase_id"]])
        self.assertEqual([(p["purchase_id"], p["email"]) for p in mine["purchases"]], [(bought["purchase_id"], ALICE)])
        self.assertEqual(mine["clubs"][0]["bundle_id"], bought["purchase_id"])
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "South", user=CAROL)[0], 201)
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "West", user="dave@example.com")[0], 404)  # not a Club Manager
        self.ends(north, 73)
        status, more = self.start(user=CAROL, site_id=north, add_clubs=1)
        self.assertEqual(status, 201, more)
        self.assertEqual(self.pay(more["purchase_id"], user=CAROL)[0], 200)
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, bought["purchase_id"])]["bundle_clubs"], 4)
        _, mine = self.api("GET")  # the buyer sees Carol's payment too
        self.assertIn((more["purchase_id"], CAROL), [(p["purchase_id"], p["email"]) for p in mine["purchases"]])
        # Moving a club to another organization is the Platform Admins' alone.
        e = event("PUT", user=ALICE, body={}, entity_id=hoops, site_id=north)
        e["routeKey"] = "PUT /entities/{entity_id}/clubs/{site_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 400)  # no such route
        status, _ = self.plat("PUT", "/platform/clubs/{site_id}", {"action": "entity", "entity_id": hoops}, user=ALICE, site_id=north)
        self.assertEqual(status, 404)

    def test_changing_to_a_bigger_plan_during_the_year(self):
        """Decided 2026-12-29: a paid club moves to a plan that costs more for
        the rest of its year, paying the difference for the days left; the
        year stays. Cheaper plans wait for the renewal; a refund moves it back."""
        basic = self.add(name="Basic", price_cents=60000)
        pro = self.add(name="Pro", price_cents=120000)
        self.add(name="Cheap", price_cents=30000)
        team = self.add(name="Team", price_cents=20000, limits={**PRO["limits"], "clubs": 6, "clubs_min": 2})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=basic["plan_id"])["site_id"]
        self.ends(sid, 73)  # a fifth of the year left
        through = self.tables["Sites"].items[(sid,)]["paid_through"]
        [club] = self.api("GET")[1]["clubs"]
        self.assertEqual(club["changes"], [{"plan_id": pro["plan_id"], "cents": 12000, "clubs": 1}])  # (1200 - 600) / 5
        cheap_id = next(p["plan_id"] for p in self.tables["ClubPlans"].items.values() if p["name"] == "Cheap")
        self.assertEqual(self.start(site_id=sid, change_plan=basic["plan_id"])[0], 400)  # already on it
        self.assertEqual(self.start(site_id=sid, change_plan=cheap_id)[0], 409)  # costs less: at renewal
        self.assertEqual(self.start(site_id=sid, change_plan=team["plan_id"])[0], 409)  # 2 x $200 isn't more
        self.assertEqual(self.start(user=CAROL, site_id=sid, change_plan=pro["plan_id"])[0], 404)
        status, opened = self.start(site_id=sid, change_plan=pro["plan_id"])
        self.assertEqual(status, 201, opened)
        row = self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]
        self.assertEqual((row["kind"], row["amount_cents"], row["from_plan"]["name"]), ("change", 12000, "Basic"))
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        site = self.tables["Sites"].items[(sid,)]
        self.assertEqual((site["plan"]["name"], site["paid_through"]), ("Pro", through))  # the year doesn't move
        self.assertTrue(any("is on the Pro plan" in m["subject"] for m in SNS.sent))
        self.assertEqual(self.api("GET")[1]["clubs"][0]["changes"], [])  # nothing pricier left
        # A second checkout opened on the old plan can't be paid now.
        site["plan"] = row["from_plan"]
        status, again = self.start(site_id=sid, change_plan=pro["plan_id"])
        site["plan"] = row["plan"]
        self.assertEqual(self.pay(again["purchase_id"])[0], 400)
        # A refund puts it back on Basic; the paid year stays.
        e = event("PUT", user=BOB, body={"action": "refund", "email": ALICE, "reason": "Test", "confirm": "Hoops"}, purchase_id=opened["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
        self.assertEqual((site["plan"]["name"], site["paid_through"]), ("Basic", through))
        # A plan that needs approval waits for a Platform Admin, then is paid.
        elite = self.add(name="Elite", price_cents=240000, approval=True)
        status, asked = self.start(site_id=sid, change_plan=elite["plan_id"])
        self.assertEqual((status, asked.get("pending")), (201, True), asked)
        e = event("PUT", user=BOB, body={"action": "approve", "email": ALICE}, purchase_id=asked["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 200)
        self.assertEqual(self.pay(asked["purchase_id"])[0], 200)
        self.assertEqual(site["plan"]["name"], "Elite")
        # A bundle on a range plan moves all its clubs, at its number of clubs.
        big = self.add(name="Team Plus", price_cents=30000, limits={**PRO["limits"], "clubs": 6, "clubs_min": 2})
        bought = self.buy(name="North", slug="north", plan_id=team["plan_id"], clubs=3)
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "South")[0], 201)
        south = next(s["site_id"] for s in self.tables["Sites"].items.values() if s["name"] == "South")
        for club_id in (bought["site_id"], south):
            self.ends(club_id, 73)
        status, opened = self.start(site_id=south, change_plan=big["plan_id"])
        self.assertEqual(status, 201, opened)
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, opened["purchase_id"])]["amount_cents"], 6000)  # 3 x $100 / 5
        self.assertEqual(self.pay(opened["purchase_id"])[0], 200)
        self.assertEqual({self.tables["Sites"].items[(c,)]["plan"]["name"] for c in (bought["site_id"], south)}, {"Team Plus"})
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, bought["purchase_id"])]["plan"]["name"], "Team Plus")

    def test_plan_sale_dates_and_deleting_only_unsold_plans(self):
        today = self.sites.common.club_today({})
        soon = (date.fromisoformat(today) + timedelta(days=5)).isoformat()
        past = (date.fromisoformat(today) - timedelta(days=5)).isoformat()
        now = self.add(name="Now", starts=past, ends=soon)
        later = self.add(name="Later", starts=soon)
        self.add(name="Gone", ends=past)
        self.assertEqual(self.platform("POST", {**PRO, "starts": soon, "ends": past})[0], 400)
        _, mine = self.api("GET")
        self.assertEqual([p["name"] for p in mine["plans"]], ["Now"])  # on sale only between its dates
        listed = {p["name"]: p for p in self.platform("GET")[1]["plans"]}
        self.assertEqual((listed["Now"]["on_sale"], listed["Later"]["on_sale"], listed["Gone"]["on_sale"]), (True, False, False))
        # Never bought: deleted. Bought: only disabled.
        e = event("DELETE", user=BOB, plan_id=later["plan_id"])
        e["routeKey"] = "DELETE /platform/plans/{plan_id}"
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 204)
        self.buy(name="Hoops", slug="hoops", plan_id=now["plan_id"])
        self.assertEqual(self.platform("GET")[1]["plans"][0]["sold"], 1)
        e["pathParameters"]["plan_id"] = now["plan_id"]
        result = self.sites.handler(e, None)
        self.assertEqual((result["statusCode"], "Disable it" in json.loads(result["body"])["error"]), (409, True))
        e["requestContext"]["authorizer"]["jwt"]["claims"]["email"] = ALICE
        self.assertEqual(self.sites.handler(e, None)["statusCode"], 404)

    def plat(self, method, route, body=None, user=BOB, **path):
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"]) if result["body"] else {}

    def test_entities_group_clubs_and_a_club_shows_its_history(self):
        trio = self.add(name="Trio", price_cents=120000, limits={**PRO["limits"], "clubs": 3})
        self.tables["ClubCodes"].put_item(Item={"code": "LINCOLN", "email": ALICE, "kind": "percent", "percent": 10, "starts": "2000-01-01",
                                                "ends": "2999-12-31", "applies": "both", "plan_ids": [], "max_uses": 0, "uses": 0, "active": True})
        bought = self.buy(name="North", slug="north", plan_id=trio["plan_id"], code="LINCOLN")
        north = bought["site_id"]
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "South")[0], 201)
        south = next(s for s in self.tables["Sites"].items.values() if s["name"] == "South")["site_id"]
        # Platform Admins make entities and put clubs in them; the bundle moves together.
        self.assertEqual(self.plat("POST", "/platform/entities", {"name": "Lincoln High", "kind": "club"})[0], 400)
        self.assertEqual(self.plat("POST", "/platform/entities", {"name": "X", "kind": "school"}, user=ALICE)[0], 404)
        status, lincoln = self.plat("POST", "/platform/entities", {"name": "Lincoln High", "kind": "school"})
        self.assertEqual(status, 201, lincoln)
        move = {"action": "entity", "entity_id": lincoln["entity_id"]}
        self.assertEqual(self.plat("PUT", "/platform/clubs/{site_id}", move, site_id=north)[0], 400)  # no Club Manager yet
        self.plat("POST", "/platform/entities/{entity_id}/managers", {"email": ALICE}, entity_id=lincoln["entity_id"])
        status, club = self.plat("PUT", "/platform/clubs/{site_id}", {"action": "entity", "entity_id": lincoln["entity_id"]}, site_id=north)
        self.assertEqual((status, club["entity_id"]), (200, lincoln["entity_id"]))
        self.assertEqual(self.tables["Sites"].items[(south,)]["entity_id"], lincoln["entity_id"])
        # A Club Manager of an entity with no club yet still gets My Clubs.
        status, empty = self.plat("POST", "/platform/entities", {"name": "Empty Org", "kind": "school"})
        self.plat("POST", "/platform/entities/{entity_id}/managers", {"email": "new@example.com"}, entity_id=empty["entity_id"])
        e = event("GET", user="new@example.com")
        e["routeKey"], e["queryStringParameters"] = "GET /sites", {"me": "1"}
        me = json.loads(self.sites.handler(e, None)["body"])
        self.assertEqual((me["clubs"], me["club_manager"]), ([], True))
        e = event("GET", user=CAROL)
        e["routeKey"], e["queryStringParameters"] = "GET /sites", {"me": "1"}
        self.assertFalse(json.loads(self.sites.handler(e, None)["body"])["club_manager"])
        listed = self.plat("GET", "/platform/clubs")[1]
        self.assertEqual(listed["purchases_waiting"], 0)
        self.assertEqual(([e["name"] for e in listed["entities"] if e["name"] != "Empty Org"], listed["entity_kinds"]["nonprofit"]),
                         (["Hoops Inc", "Lincoln High"], "Non-profit"))  # Hoops Inc: as the buyer named it
        # A new bundle club takes the bundle's entity.
        self.assertEqual(self.add_bundle_club(bought["purchase_id"], "East")[0], 201)
        east = next(s for s in self.tables["Sites"].items.values() if s["name"] == "East")
        self.assertEqual(east.get("entity_id"), lincoln["entity_id"])
        # One club: plan or bundle, Club Managers, purchases, codes used.
        status, detail = self.plat("GET", "/platform/clubs/{site_id}", site_id=south)
        self.assertEqual(status, 200, detail)
        self.assertEqual([p["purchase_id"] for p in detail["purchases"]], [bought["purchase_id"]])
        self.assertEqual([(c["code"], c["state"], c["cents"]) for c in detail["codes"]], [("LINCOLN", "active", 12000)])
        self.assertEqual((detail["bundle"]["clubs"], len(detail["bundle"]["used"])), (3, 3))
        self.assertEqual([m["email"] for m in detail["club"]["managers"]], [ALICE])
        # An entity with clubs can't be deleted; empty, it can.
        self.assertEqual(self.plat("DELETE", "/platform/entities/{entity_id}", entity_id=lincoln["entity_id"])[0], 409)
        self.assertEqual(self.plat("PUT", "/platform/clubs/{site_id}", {"action": "entity", "entity_id": ""}, site_id=north)[0], 400)  # always one
        hoops = next(e for e in listed["entities"] if e["name"] == "Hoops Inc")
        self.plat("PUT", "/platform/clubs/{site_id}", {"action": "entity", "entity_id": hoops["entity_id"]}, site_id=north)
        self.assertEqual(self.tables["Sites"].items[(east["site_id"],)]["entity_id"], hoops["entity_id"])
        self.assertEqual(self.plat("PUT", "/platform/entities/{entity_id}", {"name": "Lincoln HS", "kind": "school"},
                                   entity_id=lincoln["entity_id"])[1]["name"], "Lincoln HS")
        self.assertEqual(self.plat("DELETE", "/platform/entities/{entity_id}", entity_id=lincoln["entity_id"])[0], 204)

    def test_a_buyer_names_the_clubs_entity(self):
        plan = self.add(name="Solo", price_cents=40000)
        self.assertEqual(self.start(name="North", slug="north", plan_id=plan["plan_id"], entity={"name": "", "kind": "school"})[0], 400)
        self.assertEqual(self.start(name="North", slug="north", plan_id=plan["plan_id"], entity={"name": "Lincoln", "kind": "club"})[0], 400)
        north = self.buy(name="North", slug="north", plan_id=plan["plan_id"], entity={"name": "Lincoln High", "kind": "school"})["site_id"]
        south = self.buy(name="South", slug="south", plan_id=plan["plan_id"], entity={"name": "lincoln high", "kind": "school"})["site_id"]
        other = self.buy(user="other@example.com", name="East", slug="east", plan_id=plan["plan_id"],
                         entity={"name": "Lincoln High", "kind": "school"})["site_id"]
        sites = self.tables["Sites"].items
        self.assertEqual(sites[(north,)]["entity_id"], sites[(south,)]["entity_id"])  # the same buyer's, by name and type
        self.assertNotEqual(sites[(other,)]["entity_id"], sites[(north,)]["entity_id"])  # never another buyer's
        entity = self.tables["ClubEntities"].items[(sites[(north,)]["entity_id"],)]
        self.assertEqual((entity["name"], entity["kind"], entity["created_by"]), ("Lincoln High", "school", ALICE))
        self.assertEqual([m["email"] for m in entity["managers"]], [ALICE])  # the buyer is its Club Manager
        # A Club Manager buys straight into their entity; someone else can't.
        eid = entity["entity_id"]
        self.assertEqual(self.start(user="other@example.com", name="West", slug="west", plan_id=plan["plan_id"], entity={"entity_id": eid})[0], 400)
        self.tables["ClubEntities"].items[(eid,)]["managers"].append({"email": BOB, "name": "Bob", "added_at": 1, "added_by": ALICE})
        west = self.buy(name="West", slug="west", plan_id=plan["plan_id"], entity={"entity_id": eid})["site_id"]
        self.assertEqual(sites[(west,)]["entity_id"], eid)
        self.assertEqual(sorted(self.tables["Staff"].items[(west, BOB)]["roles"]), ["admin", "club_manager"])  # the entity's, too
        e = event("GET", user=None)
        e["routeKey"] = "GET /plans"
        self.assertEqual(json.loads(self.sites.handler(e, None)["body"])["entity_kinds"]["school"], "School")

    def test_the_plans_on_sale_without_signing_in(self):
        self.add(name="Basic", price_cents=30000)
        self.add(name="Hidden", active=False)
        e = event("GET", user=None)
        e["routeKey"] = "GET /plans"
        result = self.sites.handler(e, None)
        offer = json.loads(result["body"])
        self.assertEqual((result["statusCode"], [p["name"] for p in offer["plans"]], offer["from_cents"]), (200, ["Basic"], 30000))
        self.assertTrue(offer["custom"]["approval"])
        self.assertEqual(set(offer["plans"][0]), {"plan_id", "name", "description", "price_cents", "limits", "approval"})  # approval: the buy button says it waits

    def test_a_club_from_before_plans_has_no_limits(self):
        sid, _ = self.create_club()
        site = self.tables["Sites"].items[(sid,)]
        self.assertNotIn("plan", site)
        self.assertEqual(self.sites.common.plan_limits(site), self.sites.common.PLAN_LIMITS)


class ApprovalTest(unittest.TestCase):
    """A plan that needs approval: nothing charged until a Platform Admin
    approves (then the card), or marks it paid by check or cash."""

    buy, start, pay, api, ends, add, platform = (PurchasesTest.buy, PurchasesTest.start, PurchasesTest.pay, PurchasesTest.api,
                                                  PurchasesTest.ends, PlansTest.add, PlansTest.platform)
    today = PurchasesTest.today

    def setUp(self):
        PlansTest.setUp(self)
        self.plan = self.add(approval=True)

    def review(self, row, action, user=BOB, **body):
        e = event("PUT", user=user, body={"action": action, "email": row["email"], **body}, purchase_id=row["purchase_id"])
        e["routeKey"] = "PUT /platform/purchases/{purchase_id}"
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def ask(self, **body):
        status, out = self.start(**(body or {"name": "Hoops", "slug": "hoops"}))
        self.assertEqual((status, out.get("pending")), (201, True), out)
        return self.tables["ClubPurchases"].items[(ALICE, out["purchase_id"])]

    def test_nothing_is_charged_until_approved(self):
        row = self.ask()
        self.assertEqual((row["status"], self.tables["Slugs"].items[("hoops",)]["site_id"]), ("pending", row["site_id"]))  # address held
        self.assertTrue(any(m["subject"].startswith("Club purchase to approve") for m in SNS.sent))
        self.assertEqual(self.start(name="Other", slug="hoops")[0], 409)
        with mock.patch("payments.MockProvider.charge") as charge:
            self.assertEqual(self.pay(row["purchase_id"])[0], 409)
        self.assertFalse(charge.called)
        self.assertEqual(self.tables["Sites"].items, {})
        _, mine = self.api("GET")
        self.assertEqual([w["status"] for w in mine["waiting"]], ["pending"])
        self.assertEqual(self.review(row, "approve", user=ALICE)[0], 404)  # not a platform admin
        status, approved = self.review(row, "approve")
        self.assertEqual((status, approved["status"], approved["approved_by"]), (200, "open", BOB))
        self.assertTrue(any(m["subject"] == "Approved: Hoops" for m in SNS.sent))
        # A declined card keeps the address for this approved purchase.
        self.assertEqual(self.pay(row["purchase_id"], DECLINED)[0], 400)
        self.assertIn(("hoops",), self.tables["Slugs"].items)
        row["approved_at"] -= 2 * 3600 * 1000  # still good after the hour a checkout lasts
        self.assertEqual(self.pay(row["purchase_id"])[0], 200)
        self.assertEqual(len(self.tables["Sites"].items), 1)
        self.assertEqual(self.api("GET")[1]["waiting"], [])

    def test_paid_by_check_makes_the_club_then(self):
        row = self.ask()
        self.assertEqual(self.review(row, "paid", method="venmo")[0], 400)
        self.assertEqual(self.tables["Sites"].items, {})
        status, paid = self.review(row, "paid", method="check", reference="#1042")
        self.assertEqual((status, paid["status"], paid["method"], paid["reference"]), (200, "paid", "check", "#1042"))
        site = self.tables["Sites"].items[(row["site_id"],)]
        self.assertEqual((site["name"], site["plan"]["name"]), ("Hoops", "Pro"))
        self.assertTrue(any("paid by check" in m["message"] for m in SNS.sent if m["subject"] == "Receipt: Hoops"))
        self.assertEqual(self.review(row, "paid", method="cash")[0], 409)  # once
        self.assertEqual(self.review(row, "refund", reason="Changed their mind", confirm="Hoops")[0], 200)

    def test_declined_lets_the_address_go(self):
        row = self.ask()
        self.assertEqual(self.review(row, "decline")[0], 400)  # a reason
        status, declined = self.review(row, "decline", reason="Not a youth club")
        self.assertEqual((status, declined["status"]), (200, "declined"))
        self.assertEqual(self.tables["Slugs"].items, {})
        self.assertTrue(any("Not a youth club" in m["message"] for m in SNS.sent))
        self.assertEqual(self.pay(row["purchase_id"])[0], 409)
        self.assertEqual(self.review(row, "approve")[0], 409)
        listed = self.sites.purchases.platform_overview(self.sites._scan)["purchases"]
        self.assertEqual([(p["status"], p["decline"]["reason"]) for p in listed], [("declined", "Not a youth club")])

    def test_renewing_on_a_plan_that_needs_approval(self):
        self.tables["ClubPlans"].items[(self.plan["plan_id"],)]["approval"] = False
        sid = self.buy(name="Hoops", slug="hoops", plan_id=self.plan["plan_id"])["site_id"]
        self.tables["ClubPlans"].items[(self.plan["plan_id"],)]["approval"] = True
        self.ends(sid, 10)
        row = self.ask(site_id=sid)
        through = self.tables["Sites"].items[(sid,)]["paid_through"]
        self.review(row, "paid", method="cash")
        self.assertEqual(self.tables["Sites"].items[(sid,)]["paid_through"], self.sites.purchases._year_after(through))


class CodesTest(unittest.TestCase):
    """Platform › Codes: a discount for one email, between two dates, typed
    when buying or renewing, on some plans or any."""

    buy, start, pay, api, ends, add, platform = (PurchasesTest.buy, PurchasesTest.start, PurchasesTest.pay, PurchasesTest.api,
                                                  PurchasesTest.ends, PlansTest.add, PlansTest.platform)
    today = PurchasesTest.today

    def setUp(self):
        PlansTest.setUp(self)
        self.pro = self.add()  # $900
        self.basic = self.add(name="Basic", price_cents=30000)
        self.day = self.sites.common.club_today({})

    def codes(self, method, body=None, code=None, user=BOB):
        e = event(method, user=user, body=body, **({"code": code} if code else {}))
        e["routeKey"] = f"{method} /platform/codes" + ("/{code}" if code else "")
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def make(self, **changes):
        body = {"code": "spring", "email": ALICE, "kind": "percent", "percent": 20, "starts": self.day, "ends": self.day,
                "applies": "both", "plan_ids": [], "max_uses": 1, "active": True, **changes}
        status, code = self.codes("POST", body)
        self.assertEqual(status, 201, code)
        return code

    def apply(self, purchase_id, code, user=ALICE):
        e = event("POST", user=user, body={"code": code}, purchase_id=purchase_id)
        e["routeKey"] = "POST /purchases/{purchase_id}/code"
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_a_code_goes_on_the_checkout(self):
        """Typed once on the checkout page, off the final bill: swapped or
        taken off while it's open, never on someone else's checkout or a paid one."""
        self.make()  # SPRING: 20% off, Alice's
        status, opened = self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"])
        self.assertEqual(status, 201, opened)
        pid = opened["purchase_id"]
        self.assertEqual(self.apply(pid, "nope")[0], 400)
        self.assertEqual(self.apply(pid, "spring", user=CAROL)[0], 404)  # not theirs
        status, view = self.apply(pid, "spring")
        self.assertEqual((status, view["amount_cents"], view["discount"]["cents"]), (200, 72000, 18000))
        status, view = self.apply(pid, "")  # taken off
        self.assertEqual((status, view["amount_cents"], view.get("discount")), (200, 90000, None))
        self.apply(pid, "SPRING")
        self.assertEqual(self.pay(pid)[0], 200)
        self.assertEqual(self.tables["ClubCodes"].items[("SPRING",)]["uses"], 1)
        self.assertEqual(self.apply(pid, "")[0], 409)  # paid: nothing changes

    def test_platform_admins_make_codes(self):
        self.assertEqual(self.codes("GET", user=ALICE)[0], 404)
        code = self.make()
        self.assertEqual((code["code"], code["uses"], code["percent"]), ("SPRING", 0, 20))
        self.assertEqual(self.codes("POST", {**code, "code": "spring"})[0], 409)  # taken
        for bad in ({"code": "x"}, {"email": "nope"}, {"percent": 101}, {"percent": 0}, {"kind": "free"}, {"ends": "2000-01-01"}, {"plan_ids": ["zzz"]},
                    {"applies": "never"}):
            self.assertEqual(self.codes("POST", {**code, "code": "OTHER", **bad})[0], 400, bad)
        status, changed = self.codes("PUT", {**code, "kind": "amount", "amount_cents": 5000}, "spring")
        self.assertEqual((status, changed["amount_cents"], "percent" in changed), (200, 5000, False))

    def test_a_code_takes_money_off_and_counts_once_paid(self):
        self.make(plan_ids=[self.pro["plan_id"]])
        self.assertEqual(self.start(name="H", slug="h", plan_id=self.basic["plan_id"], code="spring")[1]["error"],
                         "SPRING doesn't work on the Basic plan.")
        self.assertEqual(self.start(BOB, name="H", slug="h", plan_id=self.pro["plan_id"], code="spring")[1]["error"],
                         "SPRING isn't a code for you.")  # someone else's
        bought = self.buy(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code=" Spring ")
        self.assertEqual((bought["amount_cents"], bought["discount"]), (72000, {"code": "SPRING", "cents": 18000, "list_cents": 90000}))
        self.assertEqual(self.tables["ClubCodes"].items[("SPRING",)]["uses"], 1)
        self.assertTrue(any("code SPRING: $180.00 off" in m["message"] for m in SNS.sent))
        self.ends(bought["site_id"], 10)
        self.assertEqual(self.start(site_id=bought["site_id"], code="spring")[1]["error"], "SPRING has been used up.")

    def test_only_its_dates_kinds_and_while_on(self):
        self.make(starts="2099-01-01", ends="2099-01-31")
        self.assertIn("can be used 2099-01-01 to 2099-01-31", self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code="spring")[1]["error"])
        self.make(code="RENEW", applies="year")
        self.assertEqual(self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code="renew")[1]["error"], "RENEW is only for renewals.")
        self.make(code="OFF", active=False)
        self.assertEqual(self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code="off")[1]["error"], "OFF is turned off.")
        self.make(code="BIG", kind="amount", amount_cents=500000, max_uses=0)  # never below $1
        self.assertEqual(self.buy(name="Hoops", slug="hoops", plan_id=self.basic["plan_id"], code="big")["amount_cents"], 100)

    def test_100_percent_off_needs_no_card(self):
        """Since 2026-12-30: nothing charged, no card, a normal plan and year,
        and one use is one club even with two checkouts open."""
        self.make(percent=100)
        one = self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code="spring")[1]
        two = self.start(name="B", slug="b", plan_id=self.pro["plan_id"], code="spring")[1]
        with mock.patch("payments.MockProvider.charge") as charge:
            status, bought = self.pay(one["purchase_id"], card=None)
            self.assertEqual(status, 200, bought)
            self.assertEqual((bought["amount_cents"], bought["status"]), (0, "paid"))
            self.assertEqual(self.pay(one["purchase_id"], card=None)[0], 200)  # again: the same purchase
            self.assertEqual(self.pay(two["purchase_id"], card=None)[0], 400)
        self.assertFalse(charge.called)
        self.assertEqual((len(self.tables["Sites"].items), self.tables["ClubCodes"].items[("SPRING",)]["uses"]), (1, 1))
        site = self.tables["Sites"].items[(bought["site_id"],)]
        self.assertEqual((site["plan"]["name"], site["paid_through"]), ("Pro", bought["through"]))
        self.assertTrue(any("nothing to pay" in m["message"] for m in SNS.sent if m["subject"] == "Receipt: Hoops"))
        # A price still can't be skipped: without a code, a card is needed.
        paid = self.start(name="C", slug="c", plan_id=self.pro["plan_id"])[1]
        self.assertEqual(self.pay(paid["purchase_id"], card=None)[0], 400)

    def test_two_checkouts_one_use(self):
        self.make()
        one = self.start(name="Hoops", slug="hoops", plan_id=self.pro["plan_id"], code="spring")[1]
        two = self.start(name="B", slug="b", plan_id=self.pro["plan_id"], code="spring")[1]
        self.assertEqual(self.pay(one["purchase_id"])[0], 200)
        with mock.patch("payments.MockProvider.charge") as charge:
            status, body = self.pay(two["purchase_id"])
        self.assertEqual((status, charge.called), (400, False))
        self.assertIn("used up", body["error"])


class OptionsTest(unittest.TestCase):
    """Built 2026-12-30: default prices, pick and choose, limited bundles,
    codes for anyone and for add-ons, feature add-ons, and a Platform Admin
    changing a club's settings by hand."""

    buy, start, pay, api, ends, add, platform, plat = (PurchasesTest.buy, PurchasesTest.start, PurchasesTest.pay, PurchasesTest.api,
                                                        PurchasesTest.ends, PlansTest.add, PlansTest.platform, PlansTest.plat)
    today = PurchasesTest.today
    PRICES = {"base": 10000, "site_builder": 2000, "store": 7500, "albums": 5000, "families": {"per": 25, "cents": 2500, "unlimited": None},
              "storage_gb": {"per": 100, "cents": 1000, "unlimited": None}, "retention": {"365": 2000}, "own_domain": None,
              "integrations": {}, "custom": {"active": True, "approval": False}}

    def setUp(self):
        PlansTest.setUp(self)
        self.day = self.sites.common.club_today({})

    def site(self, sid):
        return self.tables["Sites"].items[(sid,)]

    def price(self, **changes):
        status, saved = self.plat("PUT", "/platform/prices", {**self.PRICES, **changes})
        self.assertEqual(status, 200, saved)
        return saved

    def refuses(self, why, **body):
        status, out = self.start(**{"name": "Hoops", "slug": "hoops", **body})
        self.assertIn(status, (400, 409), out)
        self.assertIn(why, out["error"])

    def test_default_prices(self):
        self.assertEqual(self.plat("PUT", "/platform/prices", self.PRICES, user=ALICE)[0], 404)
        for bad in ({"base": -1}, {"store": "75"}, {"families": {"cents": -1}}, {"own_domain": {"connect": 5000}}):
            self.assertEqual(self.plat("PUT", "/platform/prices", {**self.PRICES, **bad})[0], 400, bad)
        nothing = {"families": {"per": 25}, "storage_gb": {"per": 10}, "custom": {"active": True}}
        self.assertEqual(self.plat("PUT", "/platform/prices", nothing)[0], 200)  # legacy switches are ignored
        self.price(store=0)
        _, listed = self.platform("GET")
        self.assertEqual((listed["plans"], listed["prices"]["store"], listed["prices"]["storage_gb"]["unlimited"]), ([], 0, None))  # never a plan
        self.assertEqual(self.platform("PUT", PRO, "_prices")[0], 404)
        # Only the Website, at $20: worth $20.
        prices = self.sites.prices
        only = {**prices.empty(), "site_builder": 2000}
        found, missing = prices.parts({"site_builder": True, "retention_days": 90, "families": 0}, only)
        self.assertEqual(([(p["key"], p["cents"]) for p in found], missing), ([("site_builder", 2000)], ["families"]))
        found, _ = prices.parts({"albums": True, "storage_gb": 11, "families": 26, "retention_days": 365}, self.sites.prices.load())
        self.assertEqual({p["key"]: p["cents"] for p in found}, {"base": 10000, "families": 5000, "storage_gb": 1000})  # albums: only their space
        # Fixed amounts, never unlimited, whatever is sent.
        saved = self.price(families={"per": 1, "cents": 2500, "unlimited": 30000})
        self.assertEqual(saved["families"], {"per": 25, "cents": 2500, "unlimited": None})
        # A club's own domain: Migrate (connect) and Purchase (register) priced apart; "either" takes both.
        domains = {**prices.empty(), "own_domain": 1000, "register_domain": 4000}
        for how, want in (("connect", {"own_domain": 1000}), ("register", {"register_domain": 4000}),
                          ("either", {"own_domain": 1000, "register_domain": 4000}), ("", {})):
            found, _ = prices.parts({"own_domain": how, "families": 0}, {**domains, "families": {"per": 25, "cents": None, "unlimited": 0}})
            self.assertEqual({p["key"]: p["cents"] for p in found if p["key"] != "families"}, want, how)
        common = self.sites.common
        self.assertEqual([common.domain_with(c, a) for c, a in (("", {"own_domain": 1}), ("connect", {"register_domain": 1}), ("register", {}), ("", {}))],
                         ["connect", "either", "register", ""])

    def test_pick_and_choose(self):
        pick = {"site_builder": True, "families": 50}
        self.refuses("turned on", plan_id="custom", custom=pick)
        self.price(custom={"active": False, "approval": False})
        self.tables["ClubPlans"].items[("_prices",)]["custom"] = {"active": False, "approval": False}
        _, mine = self.api("GET")
        self.assertTrue(mine["custom"]["approval"])
        self.assertEqual((mine["plans"], mine["from_cents"]), ([], 11000))  # sold, so clubs aren't free
        self.assertNotIn("updated_by", mine["custom"]["prices"])
        self.assertEqual(call(self.sites, "POST", user=CAROL, body={"name": "F", "slug": "f", "entity": {"name": "O", "kind": "school"}})[0], 403)
        self.refuses("isn't sold without a limit", plan_id="custom", custom={**pick, "albums": True, "storage_gb": 0})
        self.refuses("isn't sold on its own", plan_id="custom", custom={**pick, "own_domain": "register"})
        row = ApprovalTest.ask(self, name="Hoops", slug="hoops", plan_id="custom", custom={**pick, "price_cents": 1, "clubs": 9})
        self.assertEqual(self.pay(row["purchase_id"])[0], 409)
        self.assertEqual(ApprovalTest.review(self, row, "paid", method="cash")[0], 409)
        self.assertEqual(ApprovalTest.review(self, row, "approve")[0], 200)
        status, bought = self.pay(row["purchase_id"])
        self.assertEqual(status, 200, bought)
        self.assertEqual(bought["amount_cents"], 10000 + 2000 + 5000)  # the server's sum, not the browser's
        sid = bought["site_id"]
        limits = self.sites.common.plan_limits(self.site(sid))
        self.assertEqual((limits["site_builder"], limits["store"], limits["families"], limits["clubs"]), (True, False, 50, 1))
        # Renewing keeps its options, at today's prices.
        self.price(site_builder=3000)
        self.ends(sid, 10)
        status, again = self.start(site_id=sid)
        self.assertEqual(status, 201, again)
        self.assertTrue(again["pending"])
        self.assertEqual(self.tables["ClubPurchases"].items[(ALICE, again["purchase_id"])]["amount_cents"], 18000)
        # Fewer options than it uses: a clean-up first, though it's still "custom".
        for n in range(30):
            add_active_family(self.tables, sid, str(n))
        self.assertEqual(self.start(site_id=sid, plan_id="custom", custom={**pick, "families": 25})[0], 409)
        self.add()
        self.assertTrue(self.api("GET")[1]["custom"]["approval"])

    def test_old_unapproved_custom_checkout_cannot_charge(self):
        self.price()
        row = ApprovalTest.ask(self, name="Hoops", slug="hoops", plan_id="custom", custom={"families": 25})
        row.update(status="open", needs_approval=False)
        with mock.patch("payments.MockProvider.charge") as charge:
            self.assertEqual(self.pay(row["purchase_id"])[0], 409)
            charge.assert_not_called()

    def test_a_limited_bundle_sells_out(self):
        few = self.add(name="Founders", max_sold=1)
        self.add(name="Other")
        self.assertEqual([p.get("left") for p in self.api("GET")[1]["plans"]], [1, None])
        first = self.start(name="A", slug="a", plan_id=few["plan_id"])[1]
        second = self.start(name="B", slug="b", plan_id=few["plan_id"])[1]
        self.assertEqual(self.pay(first["purchase_id"])[0], 200)
        with mock.patch("payments.MockProvider.charge") as charge:
            status, body = self.pay(second["purchase_id"])
        self.assertEqual((status, charge.called, "sold out" in body["error"]), (400, False, True))
        self.refuses("sold out", plan_id=few["plan_id"])
        listed = next(p for p in self.platform("GET")[1]["plans"] if p["name"] == "Founders")
        self.assertEqual((listed["taken"], listed["sold_out"], listed["on_sale"]), (1, True, False))
        # The club on it still renews, and that uses none up.
        sid = next(s["site_id"] for s in self.tables["Sites"].items.values() if s["name"] == "A")
        self.ends(sid, 10)
        self.buy(site_id=sid)
        self.assertEqual(next(p for p in self.platform("GET")[1]["plans"] if p["name"] == "Founders")["taken"], 1)

    def test_disable_and_enable_change_nothing_else(self):
        plan = self.add(max_sold=5)
        status, off = self.platform("PUT", {"active": False}, plan["plan_id"])
        self.assertEqual((status, off["active"], off["price_cents"], off["max_sold"]), (200, False, 90000, 5))
        self.assertEqual(self.api("GET")[1]["plans"], [])
        self.assertEqual(self.platform("PUT", {"active": "yes"}, plan["plan_id"])[0], 400)
        self.assertTrue(self.platform("PUT", {"active": True}, plan["plan_id"])[1]["active"])


    def code(self, **changes):
        body = {"code": "OPEN", "email": "", "kind": "percent", "percent": 50, "starts": self.day, "ends": self.day, "applies": "all", "max_uses": 2, "active": True, **changes}
        return self.plat("POST", "/platform/codes", body)

    def test_an_add_on_turns_on_a_feature(self):
        plan = self.add(name="Basic", limits={**PRO["limits"], "store": False, "albums": False})
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        # Extra items come from Default prices: the Store at $365, album space at $10 per 100 GB.
        self.price(store=36500, storage_gb={"cents": 1000})
        store = {"addon_id": "item-store"}
        self.assertEqual(self.start(site_id=sid, addon_id=store["addon_id"], quantity=2)[0], 400)  # one is enough
        # A code for anyone works on it, and counts a use.
        self.assertEqual(self.code(max_uses=0)[0], 400)  # anyone: so many uses
        self.assertEqual(self.code()[0], 201)
        self.ends(sid, 100)
        opened = self.start(site_id=sid, addon_id=store["addon_id"], code="open")[1]
        self.assertEqual(self.pay(opened["purchase_id"])[1]["amount_cents"], 5000)  # $365 x 100 / 365, half off
        self.assertEqual(self.tables["ClubCodes"].items[("OPEN",)]["uses"], 1)
        self.assertTrue(self.sites.common.plan_limits(self.site(sid))["store"])
        self.assertTrue(call(self.sites, "GET", site_id=sid)[1]["site"]["plan"]["limits"]["store"])  # its screens see it
        self.assertEqual(self.start(site_id=sid, addon_id=store["addon_id"])[0], 409)  # has it
        # Album space brings the albums, and starts from no space, not from no limit.
        self.pay(self.start(site_id=sid, addon_id="item-storage_gb")[1]["purchase_id"])
        limits = self.sites.common.plan_limits(self.site(sid))
        self.assertEqual((limits["albums"], limits["storage_gb"]), (True, 100))
        # Renewed on a bundle that has the Store: not paid for twice.
        full = self.add(name="Full", limits={**PRO["limits"], "albums": False})
        self.ends(sid, 10)
        for a in self.site(sid)["addons"].values():
            a["through"] = self.site(sid)["paid_through"]
        row = self.tables["ClubPurchases"].items[(ALICE, self.start(site_id=sid, plan_id=full["plan_id"])[1]["purchase_id"])]
        self.assertEqual([line["name"] for line in row["addons"]], ["100 GB more photo album space"])

    def test_codes_for_anyone_and_for_some_things(self):
        plan = self.add()
        self.assertEqual(self.code(applies="addon")[0], 201)
        self.refuses("only for add-ons", plan_id=plan["plan_id"], code="open")
        self.assertEqual(self.code(code="BOTH", plan_ids=[plan["plan_id"]])[0], 201)
        self.assertEqual(self.start(BOB, name="B", slug="b", plan_id=plan["plan_id"], code="both")[0], 201)  # anyone
        self.assertEqual(self.code(code="BAD", addon_ids=["nope"])[0], 400)

    def test_changing_a_clubs_settings_by_hand(self):
        plan = self.add()
        sid = self.buy(name="Hoops", slug="hoops", plan_id=plan["plan_id"])["site_id"]
        detail = self.plat("GET", "/platform/clubs/{site_id}", site_id=sid)[1]
        later = (self.today(sid) + timedelta(400)).isoformat()
        body = {"action": "settings", "seen": detail["settings"], "reason": "Paid by check", "confirm": "Hoops",
                "changes": {"paid_through": later, "limits": {"families": "300"}}}

        def change(user=BOB, **changes):
            return self.plat("PUT", "/platform/clubs/{site_id}", {**body, **changes}, user=user, site_id=sid)
        past = (self.today(sid) - timedelta(1)).isoformat()
        for bad in ({"reason": " "}, {"confirm": "Hoop"}, {"changes": {}}, {"changes": {"paid_through": past}}, {"changes": {"paid_through": ""}}, {"changes": {"name": " "}}):
            self.assertEqual(change(**bad)[0], 400, bad)
        self.assertEqual(change(user=ALICE)[0], 404)
        self.assertEqual(change(seen={**detail["settings"], "paid_through": past})[0], 409)  # it changed meanwhile
        self.assertEqual(self.plat("GET", "/platform/clubs/{site_id}", site_id=sid)[1]["settings"], detail["settings"])  # nothing saved
        SNS.sent.clear()
        status, club = change()
        self.assertEqual((status, club["paid_through"]), (200, later), club)
        self.assertEqual(self.sites.common.plan_limits(self.site(sid))["families"], 300)
        self.assertTrue(any("changed Hoops's settings" in m["subject"] and "Paid by check" in m["message"] for m in SNS.sent))
        log = self.plat("GET", "/platform/clubs/{site_id}", site_id=sid)[1]["log"]
        self.assertEqual((log[0]["actor"], log[0]["action"], log[0]["reason"]), (BOB, "settings", "Paid by check"))
        self.assertIn({"what": "Families", "before": "200", "after": "300"}, log[0]["changes"])
        self.assertEqual(change()[0], 409)  # the same form again


if __name__ == "__main__":
    unittest.main()
