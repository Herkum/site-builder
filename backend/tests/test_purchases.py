"""Buying clubs and paying for another year (sites/purchases.py)."""

import json
import os
import unittest
from datetime import date, timedelta
from unittest import mock

import test_handlers as th
from test_handlers import ALICE, BOB, CAROL, SNS, call, event

GOOD, DECLINED = "4242 4242 4242 4242", "4000 0000 0000 0002"


class PurchasesTest(unittest.TestCase):
    create_club = th.HandlerTest.create_club
    add_staff = th.HandlerTest.add_staff

    def setUp(self):
        th.HandlerTest.setUp(self)
        os.environ["CLUB_PRICE_CENTS"] = "50000"
        self.addCleanup(os.environ.pop, "CLUB_PRICE_CENTS", None)
        SNS.sent.clear()

    def api(self, method, user=ALICE, body=None, purchase_id=None, pay=False):
        e = event(method, user=user, body=body, **({"purchase_id": purchase_id} if purchase_id else {}))
        e["routeKey"] = f"{method} /purchases" + ("/{purchase_id}" if purchase_id else "") + ("/pay" if pay else "")
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def start(self, user=ALICE, **body):
        return self.api("POST", user, body or {"name": "Hoops", "slug": "hoops"})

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
        with mock.patch.object(self.sites, "_new_club", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.pay(checkout["purchase_id"])
        self.assertEqual(self.tables["Sites"].items, {})
        row = next(iter(self.tables["ClubPurchases"].items.values()))
        self.assertEqual(row["status"], "paid")
        row["paid_at"] -= 61000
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
        os.environ.pop("CLUB_PRICE_CENTS")
        sid, _ = self.create_club()
        self.tables["Staff"].items[(sid, ALICE)]["roles"] = ["admin"]  # Alice: its Admin, not a Club Manager
        os.environ["CLUB_PRICE_CENTS"] = "50000"
        self.assertEqual(self.start(site_id=sid)[0], 404)
        self.assertEqual(self.api("GET")[1]["clubs"], [])
        self.tables["Staff"].put_item(Item={"site_id": sid, "email": BOB, "roles": ["club_manager"]})  # from Site Builder
        self.assertEqual(self.api("GET", BOB)[1]["clubs"][0]["status"], "unpaid")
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
        for off in ({"CLUB_PRICE_CENTS": "0"}, {"PAYMENT_PROVIDER": ""}):
            with mock.patch.dict(os.environ, off):
                self.assertEqual(self.api("GET")[1]["price_cents"], 0)
                self.assertEqual(self.start()[0], 400)
        os.environ["CLUB_PRICE_CENTS"] = "0"
        self.create_club()

    def test_new_club_checks(self):
        for body in ({"name": "", "slug": "x"}, {"name": "X", "slug": "Bad Slug"}, {"name": "X", "slug": "admin"}, {"name": "X", "slug": "x", "timezone": "Mars"}):
            self.assertEqual(self.start(**body)[0], 400, body)
        with mock.patch.dict(os.environ, {"PLATFORM_ADMINS": BOB}):
            sid = self.buy()["site_id"]
            self.assertEqual(self.tables["Sites"].items[(sid,)]["approval"], "pending")  # paid clubs are approved too
            self.assertEqual(call(self.sites, "POST", user=BOB, body={"name": "Free", "slug": "free"})[0], 201)


if __name__ == "__main__":
    unittest.main()
