"""Role workflows (docs/workflows/*.md), one test class per role.

Each test walks one numbered step of a role's page, end to end through the
handlers, with the same in-memory fakes as test_handlers. Test names carry
the step number (`test_03_...` = step 3 of that role's page), so a failure
points at the step in the docs.

Steps marked *(Planned)* on the pages are skipped tests (`@planned`) that
describe the behavior to build; their bodies hold the intended assertions
where the API already has a route, else `NotImplementedError`. When one is
built, remove its `@planned` and make it pass. Steps that are planned to
*end* (today's behavior goes away) have a test of today's behavior and a
skipped test of the planned one; delete the first when the change lands.
"""

import json
from datetime import date, timedelta
import os
import unittest
from unittest import mock

import test_handlers as th
import test_registrations as tr
from test_handlers import ALICE, BOB, CAROL, DAN, ERIN, FRAN, KID, SNS, call, event

STRANGER = "fan@example.com"  # signed in, verified, no role in the club
MANAGER = "manager@example.com"
TEAM_MANAGER = "tm@example.com"


def planned(why):
    """A planned step: skipped until built (TODO.md, "Role changes from the
    role workflows")."""
    return unittest.skip(f"Planned: {why}")


class WorkflowTest(unittest.TestCase):
    """Shared set-up: HandlerTest's fakes and helpers, plus Registration's.
    Borrowed (not inherited) so neither class's own tests run twice."""

    _handler_setup = th.HandlerTest.setUp
    create_club = th.HandlerTest.create_club
    add_staff = th.HandlerTest.add_staff
    add_family = th.HandlerTest.add_family
    family_club = th.HandlerTest.family_club
    set_access = th.HandlerTest.set_access
    msg = th.HandlerTest.msg
    team_view = th.HandlerTest.team_view
    outbox = th.HandlerTest.outbox
    signup = th.HandlerTest.signup
    bill = th.HandlerTest.bill
    give = th.HandlerTest.give
    # Registrations Lambda helpers (`call` there is a registrations route).
    call = tr.RegistrationTest.call
    program = tr.RegistrationTest.program
    register = tr.RegistrationTest.register
    decide = tr.RegistrationTest.decide
    club = tr.RegistrationTest.club

    def setUp(self):
        self._handler_setup()
        self.registrations = th.load_handler("registrations")

    # Small helpers used by several roles.

    def platform(self, method, user=BOB, site_id=None, body=None):
        e = event(method, user=user, body=body, **({"site_id": site_id} if site_id else {}))
        e["routeKey"] = f"{method} /platform/clubs" + ("/{site_id}" if site_id else "")
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def join(self, sid, method, user, body=None):
        e = event(method, user=user, body=body, site_id=sid)
        e["routeKey"] = f"{method} /sites/{{site_id}}/family/join"
        result = self.family.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def route(self, handler_name, method, route, user=ALICE, body=None, query=None, **path):
        handler = th.load_handler(handler_name)
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        e["queryStringParameters"] = query
        result = handler.handler(e, None)
        return result["statusCode"], json.loads(result["body"]) if result["body"] else {}

    def plat(self, method, route, user=BOB, body=None, **path):
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def buy_club(self, user=STRANGER, slug="bought"):
        """Buys a club with the mock provider (a price set), as test_purchases."""
        th.sell_clubs(self)
        status, checkout = self.route("sites", "POST", "/purchases", user=user, body={"name": "Bought", "slug": slug, "entity": {"name": "Bought LLC", "kind": "business"}})
        self.assertEqual(status, 201, checkout)
        status, bought = self.route("sites", "POST", "/purchases/{purchase_id}/pay", user=user,
                                    body={"card_number": "4242 4242 4242 4242"}, purchase_id=checkout["purchase_id"])
        self.assertEqual(status, 200, bought)
        return bought

    def year_ends(self, sid, days):
        """Sets the club's paid year to end in `days` (negative: ended)."""
        site = self.tables["Sites"].items[(sid,)]
        today = date.fromisoformat(self.sites.purchases.common.club_today(site))
        site["paid_through"] = (today + timedelta(days)).isoformat()

    def roles_of(self, user, sid):
        return next(c for c in call(self.sites, "GET", user=user)[1] if c["site_id"] == sid)

    def dan_family(self, sid):
        return next(f for f in self.tables["Families"].items.values()
                    if f["site_id"] == sid and f["parent"].get("email") == "Dan@Example.com")


# --- Platform Admin (platform-admin.md) ---------------------------------------


class PlatformAdminWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        os.environ["PLATFORM_ADMINS"] = BOB
        self.addCleanup(os.environ.pop, "PLATFORM_ADMINS", None)

    def test_01_02_listed_emails_open_platform_others_get_404(self):
        self.assertEqual(self.platform("GET")[0], 200)
        self.assertEqual(self.platform("GET", user=ALICE)[0], 404)

    def test_03_new_club_emails_platform_admins(self):
        SNS.sent.clear()
        self.create_club()
        self.assertTrue(any("New club to approve" in m["subject"] for m in SNS.sent))

    def test_04_05_review_then_approve_lets_the_club_publish(self):
        sid, body = self.create_club()
        self.assertEqual(body["site"]["approval"], "pending")
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 403)  # builds, can't publish
        self.assertIn(sid, [c["site_id"] for c in self.platform("GET")[1]["clubs"]])
        status, club = self.platform("PUT", site_id=sid, body={"action": "approve"})
        self.assertEqual((status, "approval" in club), (200, False))
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)

    def manager(self, sid, email=MANAGER, action="club_manager", user=BOB, **fields):
        """Club Managers are the club's entity's (decided 2026-12-28)."""
        site = self.tables["Sites"].items.get((sid,)) or {}
        entity_id = site.get("entity_id") or "nope"
        if action == "club_manager":
            return self.plat("POST", "/platform/entities/{entity_id}/managers", user=user, body={"email": email, **fields}, entity_id=entity_id)
        return self.plat("DELETE", "/platform/entities/{entity_id}/managers/{email}", user=user, entity_id=entity_id, email=email)

    def test_06_make_someone_club_manager_of_an_existing_club(self):
        sid, _ = self.create_club()
        self.assertEqual(self.manager(sid)[0], 200)
        self.assertEqual(sorted(self.roles_of(MANAGER, sid)["roles"]), ["admin", "club_manager"])

    def test_06_tells_them_and_the_clubs_admins(self):
        sid, _ = self.create_club()
        SNS.sent.clear()
        self.assertEqual(self.manager(sid, " Manager@Example.com ", name="Mo  Lee")[0], 200)
        new, admins = SNS.sent
        self.assertIn(MANAGER, new["message"].splitlines()[0])
        self.assertIn(ALICE, admins["message"].splitlines()[0])
        self.assertNotIn(MANAGER, admins["message"].splitlines()[0])
        self.assertEqual(self.tables["Staff"].items[(sid, MANAGER)]["name"], "Mo Lee")

    def test_06_keeps_the_roles_and_profile_they_have(self):
        sid, _ = self.create_club()
        self.add_staff(sid, CAROL, "coach")
        self.tables["Staff"].items[(sid, CAROL)].update(name="Carol", bio="Hi")
        self.assertEqual(self.manager(sid, CAROL, name="Other")[0], 200)
        row = self.tables["Staff"].items[(sid, CAROL)]
        self.assertEqual((sorted(row["roles"]), row["name"], row["bio"]), (["admin", "club_manager", "coach"], "Carol", "Hi"))

    def test_06_refusals(self):
        sid, _ = self.create_club()
        self.assertEqual(self.manager(sid, user=ALICE)[0], 404)  # the club's own Admin isn't a Platform Admin
        self.assertEqual(self.manager("nope")[0], 404)
        for bad in ("", "nobody", None, ["x"]):
            self.assertEqual(self.manager(sid, bad)[0], 400, bad)
        self.assertEqual(self.manager(sid)[0], 200)
        self.assertEqual(self.manager(sid)[0], 409)  # already
        # The club turned their access off: that's the club's to undo.
        self.assertEqual(self.set_access(sid, CAROL, True)[0], 200)
        self.assertEqual(self.manager(sid, CAROL)[0], 409)
        self.assertNotIn((sid, CAROL), self.tables["Staff"].items)

    def test_07_free_set_up(self):
        """A free set-up: one club without paying, even with a price set."""
        th.sell_clubs(self)
        self.assertEqual(call(self.sites, "POST", user=STRANGER, body={"name": "Free", "slug": "free-club", "entity": {"name": "Org", "kind": "business"}})[0], 403)
        self.assertEqual(self.plat("POST", "/platform/grants", user=ALICE, body={"email": STRANGER})[0], 404)  # not a platform admin
        self.assertEqual(self.plat("POST", "/platform/grants", body={"email": "nope"})[0], 400)
        self.assertEqual(self.plat("POST", "/platform/grants", body={"email": STRANGER})[0], 201)
        status, made = call(self.sites, "POST", user=STRANGER, body={"name": "Free", "slug": "free-club", "entity": {"name": "Org", "kind": "business"}})
        self.assertEqual((status, sorted(made["roles"])), (201, ["admin", "club_manager"]))
        self.assertNotIn("paid_through", made["site"])  # never stops
        self.assertEqual(call(self.sites, "POST", user=STRANGER, body={"name": "Two", "slug": "two-club", "entity": {"name": "Org", "kind": "business"}})[0], 403)  # used up
        grants = self.plat("GET", "/platform/purchases")[1]["grants"]
        self.assertEqual([(g["status"], g["used_site_id"]) for g in grants], [("used", made["site"]["site_id"])])

    def test_08_club_managers_belong_to_the_entity(self):
        """An entity's Club Managers are Club Manager and Admin of every club
        it has, now and later (decided 2026-12-28)."""
        sid, _ = self.create_club()
        other, _ = self.create_club(slug="other-club")  # ALICE's entity again, by name
        entity_id = self.tables["Sites"].items[(sid,)]["entity_id"]
        self.assertEqual(self.tables["Sites"].items[(other,)]["entity_id"], entity_id)
        self.add_staff(sid, ERIN, "coach")
        self.assertEqual(self.manager(sid, name="Mo Lee")[0], 200)
        for club in (sid, other):
            self.assertEqual(sorted(self.roles_of(MANAGER, club)["roles"]), ["admin", "club_manager"])
        listed = self.platform("GET")[1]
        entity = next(e for e in listed["entities"] if e["entity_id"] == entity_id)
        self.assertEqual([m["email"] for m in entity["managers"]], [ALICE, MANAGER])
        club = next(c for c in listed["clubs"] if c["site_id"] == sid)
        self.assertEqual([m["email"] for m in club["managers"]], [ALICE, MANAGER])  # nobody else on the staff
        # Edit Access can't take their Admin role.
        self.assertEqual(call(self.staff, "PUT", body={"roles": ["coach"]}, site_id=sid, email=MANAGER)[0], 403)
        # Removed: off every club, Admin too.
        status, entity = self.manager(sid, action="remove_club_manager")
        self.assertEqual((status, [m["email"] for m in entity["managers"]]), (200, [ALICE]))
        self.assertNotIn((sid, MANAGER), self.tables["Staff"].items)
        self.assertNotIn((other, MANAGER), self.tables["Staff"].items)
        # Roles they had before stay.
        self.assertEqual(self.manager(sid, ERIN)[0], 200)
        self.assertEqual(sorted(self.roles_of(ERIN, sid)["roles"]), ["admin", "club_manager", "coach"])
        self.assertEqual(self.manager(sid, ERIN, "remove_club_manager")[0], 200)
        self.assertEqual(self.roles_of(ERIN, sid)["roles"], ["coach"])
        self.assertEqual(self.manager(sid, ERIN, "remove_club_manager")[0], 404)  # already gone
        self.assertEqual(self.manager(sid, ALICE, "remove_club_manager")[0], 409)  # the last one stays
        self.assertEqual(self.manager(sid, ALICE, "remove_club_manager", user=ALICE)[0], 404)  # not a Platform Admin
        # The entity's own Club Managers add and remove them too (My Clubs).
        mine = self.route("sites", "GET", "/purchases", user=ALICE)[1]["entities"]
        self.assertEqual([(e["entity_id"], len(e["clubs"])) for e in mine], [(entity_id, 2)])
        status, _ = self.route("sites", "POST", "/entities/{entity_id}/managers", user=ALICE, body={"email": CAROL}, entity_id=entity_id)
        self.assertEqual(status, 200)
        self.assertEqual(self.route("sites", "POST", "/entities/{entity_id}/managers", user=ERIN, body={"email": DAN}, entity_id=entity_id)[0], 404)
        # A new club in the entity has them all.
        status, made = call(self.sites, "POST", user=CAROL, body={"name": "Third", "slug": "third-club", "entity": {"entity_id": entity_id}})
        self.assertEqual(status, 201, made)
        third = made["site"]["site_id"]
        self.assertEqual(sorted(m["email"] for m in made["staff"]), [ALICE, CAROL])
        self.assertEqual(self.route("sites", "DELETE", "/entities/{entity_id}/managers/{email}", user=CAROL, entity_id=entity_id, email=ALICE)[0], 200)
        self.assertNotIn((third, ALICE), self.tables["Staff"].items)
        self.assertNotIn((sid, ALICE), self.tables["Staff"].items)  # Admin goes too, even of the club she made
        # Moving a club: the new entity's Club Managers replace the old one's.
        status, lincoln = self.plat("POST", "/platform/entities", body={"name": "Lincoln", "kind": "school"})
        move = {"action": "entity", "entity_id": lincoln["entity_id"]}
        self.assertEqual(self.platform("PUT", site_id=other, body=move)[0], 400)  # needs a Club Manager first
        self.plat("POST", "/platform/entities/{entity_id}/managers", body={"email": DAN}, entity_id=lincoln["entity_id"])
        self.assertEqual(self.platform("PUT", site_id=other, body=move)[0], 200)
        self.assertEqual(sorted(self.roles_of(DAN, other)["roles"]), ["admin", "club_manager"])
        self.assertNotIn((other, CAROL), self.tables["Staff"].items)
        self.assertEqual(self.platform("PUT", site_id=other, body={"action": "entity", "entity_id": ""})[0], 400)  # always in one

    def test_08_entities_from_before_take_their_clubs_club_managers(self):
        sid, _ = self.create_club()
        other, _ = self.create_club(slug="other-club")
        entity_id = self.tables["Sites"].items[(sid,)]["entity_id"]
        del self.tables["ClubEntities"].items[(entity_id,)]["managers"]
        self.tables["Staff"].put_item(Item={"site_id": sid, "email": CAROL, "roles": ["club_manager"], "name": "Carol"})
        entity = next(e for e in self.platform("GET")[1]["entities"] if e["entity_id"] == entity_id)
        self.assertEqual([(m["email"], m["name"]) for m in entity["managers"]], [(ALICE, ""), (CAROL, "Carol")])
        self.assertEqual(sorted(self.roles_of(CAROL, other)["roles"]), ["admin", "club_manager"])

    def test_09_see_subscriptions(self):
        bought = self.buy_club()
        sid = bought["site_id"]
        self.assertEqual(self.plat("GET", "/platform/purchases", user=ALICE)[0], 404)
        purchases = self.plat("GET", "/platform/purchases")[1]["purchases"]
        self.assertEqual([(p["email"], p["club"], p["amount_cents"]) for p in purchases], [(STRANGER, "Bought", 50000)])
        for days, state in ((10, "due"), (-5, "grace"), (-40, "stopped")):
            self.year_ends(sid, days)
            club = next(c for c in self.platform("GET")[1]["clubs"] if c["site_id"] == sid)
            self.assertEqual(club["subscription"], state, days)

    def test_10_cancel_or_refund(self):
        bought = self.buy_club()
        sid, pid = bought["site_id"], bought["purchase_id"]
        # Cancel: no more renewals (needs a reason); resume undoes it.
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "cancel_subscription"})[0], 400)
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "cancel_subscription", "reason": "Fraud"})[0], 200)
        self.year_ends(sid, 10)
        self.assertEqual(self.route("sites", "POST", "/purchases", user=STRANGER, body={"site_id": sid})[0], 409)
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "resume_subscription"})[0], 200)
        self.assertEqual(self.route("sites", "POST", "/purchases", user=STRANGER, body={"site_id": sid})[0], 201)
        # Refund: recorded, and the year it bought is taken back.
        self.tables["Sites"].items[(sid,)]["paid_through"] = bought["through"]
        refund = {"action": "refund", "email": STRANGER}
        self.assertEqual(self.plat("PUT", "/platform/purchases/{purchase_id}", body=refund, purchase_id=pid)[0], 400)  # a reason
        # Not by a click alone: the club's name typed out.
        for typed in (None, "", "Another club"):
            self.assertEqual(self.plat("PUT", "/platform/purchases/{purchase_id}", body={**refund, "reason": "Duplicate", "confirm": typed}, purchase_id=pid)[0], 400, typed)
        refund["confirm"] = " bought "
        SNS.sent.clear()
        status, row = self.plat("PUT", "/platform/purchases/{purchase_id}", body={**refund, "reason": "Duplicate"}, purchase_id=pid)
        self.assertEqual((status, row["refund"]["reason"]), (200, "Duplicate"), row)
        self.assertLess(self.tables["Sites"].items[(sid,)]["paid_through"], bought["starts"])
        self.assertTrue(any("Refund" in m["subject"] for m in SNS.sent))
        self.assertEqual(self.plat("PUT", "/platform/purchases/{purchase_id}", body={**refund, "reason": "x"}, purchase_id=pid)[0], 409)

    def test_11_12_take_down_with_a_reason_then_restore(self):
        sid, _ = self.create_club()
        self.platform("PUT", site_id=sid, body={"action": "approve"})
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "takedown"})[0], 400)  # needs a reason
        SNS.sent.clear()
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "takedown", "reason": "Phishing"})[0], 200)
        self.assertIn({"unpublish": sid}, [i[2] for i in self.lambda_client.invocations])
        self.assertTrue(any("Phishing" in m["message"] for m in SNS.sent))  # the club's admins are told why
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 403)
        self.assertEqual(self.platform("PUT", site_id=sid, body={"action": "restore"})[0], 200)
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)

    def test_13_the_log_shows_what_platform_admins_did_and_emailed(self):
        sid, _ = self.create_club()
        self.platform("PUT", site_id=sid, body={"action": "takedown", "reason": "Phishing"})
        status, body = self.plat("GET", "/platform/log")
        self.assertEqual(status, 200, body)
        actions = [r["action"] for r in body["log"]]
        self.assertIn("email", actions)  # the club's admins were told
        takedown = next(r for r in body["log"] if r["action"] == "takedown")
        self.assertEqual((takedown["reason"], takedown["club"], takedown["actor"]), ("Phishing", "My Club", BOB))
        self.assertEqual(self.plat("GET", "/platform/log", user=ALICE)[0], 404)


# --- Club Manager (club-manager.md) -------------------------------------------


class ClubManagerWorkflow(WorkflowTest):
    def test_01_03_buy_a_club_makes_you_its_club_manager_and_admin(self):
        """In full: test_purchases."""
        self.sell_clubs()
        status, checkout = self.route("sites", "POST", "/purchases", user=STRANGER,
                                        body={"name": "X", "slug": "x-club", "entity": {"name": "X Club", "kind": "nonprofit"}})
        self.assertEqual(status, 201)
        self.assertEqual(call(self.sites, "GET", user=STRANGER)[1], [])  # not before paying
        status, bought = self.route("sites", "POST", "/purchases/{purchase_id}/pay", user=STRANGER,
                                    body={"card_number": "4242 4242 4242 4242"}, purchase_id=checkout["purchase_id"])
        self.assertEqual((status, bought["status"]), (200, "paid"))
        self.assertEqual(sorted(self.roles_of(STRANGER, bought["site_id"])["roles"]), ["admin", "club_manager"])

    def test_01_clubs_are_bought_not_created_free(self):
        self.sell_clubs()
        status, _ = call(self.sites, "POST", user=STRANGER, body={"name": "X", "slug": "x-club", "entity": {"name": "Org", "kind": "business"}})
        self.assertEqual(status, 403)

    def sell_clubs(self):
        th.sell_clubs(self)

    def test_02_platform_admin_assigns_club_manager(self):
        """Or a free set-up: PlatformAdminWorkflow.test_07."""
        os.environ["PLATFORM_ADMINS"] = BOB
        self.addCleanup(os.environ.pop, "PLATFORM_ADMINS", None)
        sid, _ = self.create_club()
        # Of the club's entity: Club Manager of all its clubs (decided 2026-12-28).
        entity_id = self.tables["Sites"].items[(sid,)]["entity_id"]
        self.plat("POST", "/platform/entities/{entity_id}/managers", body={"email": MANAGER}, entity_id=entity_id)
        self.assertEqual(sorted(self.roles_of(MANAGER, sid)["roles"]), ["admin", "club_manager"])

    def daily(self):
        return self.sites.handler({"subscriptions_daily": True}, None)

    def test_04_unrenewed_club_stops_then_is_deleted(self):
        sid = self.buy_club()["site_id"]
        self.assertEqual(call(self.staff, "POST", user=STRANGER, site_id=sid, body={"email": CAROL, "roles": ["coach"]})[0], 201)
        # Ended: 30 days of grace, emailed once; everything still works.
        self.year_ends(sid, -1)
        SNS.sent.clear()
        self.assertEqual(self.daily()["grace"], 1)
        self.assertEqual(self.daily()["grace"], 0)
        self.assertTrue(any("Renew Bought" in m["subject"] for m in SNS.sent))
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=sid)[0], 200)
        # Past the grace: stopped, unpublished, nobody in, nothing sent; the
        # domain we registered for it stops renewing too.
        self.tables["Sites"].items[(sid,)]["domain"] = {"name": "bought.org", "status": "live", "registered": {"at": 1}}
        renewing = []
        domain_buy = self.sites.purchases.domain_buy
        stub = mock.patch.object(domain_buy, "set_renewing", lambda site, on: renewing.append((domain_buy.registered_names(site), on)))
        stub.start()
        self.addCleanup(stub.stop)
        self.year_ends(sid, -31)
        self.lambda_client.invocations.clear()
        self.assertEqual(self.daily()["stopped"], 1)
        self.assertEqual(renewing, [(["bought.org"], False)])
        self.assertIn({"unpublish": sid}, [i[2] for i in self.lambda_client.invocations])
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=sid)[0], 404)
        self.assertEqual(call(self.sites, "GET", user=STRANGER, site_id=sid)[0], 404)
        self.assertTrue(next(c for c in call(self.sites, "GET", user=STRANGER)[1] if c["site_id"] == sid)["stopped"])
        # Emailed 30 and 7 days before deletion, once each.
        for days, warned in ((-335, 1), (-335, 0), (-358, 1), (-300, 0)):
            self.year_ends(sid, days)
            self.assertEqual(self.daily()["warned"], warned, days)
        # The Club Manager can still renew; that turns it back on.
        self.year_ends(sid, -40)
        status, checkout = self.route("sites", "POST", "/purchases", user=STRANGER, body={"site_id": sid})
        self.assertEqual(status, 201, checkout)
        # Through self.sites: route() loads a fresh copy, without the stub.
        status, paid = self.plat("POST", "/purchases/{purchase_id}/pay", user=STRANGER, body={"card_number": "4242 4242 4242 4242"},
                                 purchase_id=checkout["purchase_id"])
        self.assertEqual(status, 200, paid)
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=sid)[0], 200)
        self.assertNotIn("stopped_at", self.tables["Sites"].items[(sid,)])
        self.assertEqual(renewing[-1], (["bought.org"], True))  # renewed: so is the domain
        del self.tables["Sites"].items[(sid,)]["domain"]
        # A year without renewal: deleted. If the audit archive fails, nothing
        # is, and nobody is told it was (the next run tries again).
        self.year_ends(sid, -365)
        put = self.s3.put_object
        self.s3.put_object = lambda **kw: (_ for _ in ()).throw(RuntimeError("S3 down"))
        SNS.sent.clear()
        self.assertEqual(self.daily()["deleted"], 0)
        self.s3.put_object = put
        self.assertIn((sid,), self.tables["Sites"].items)
        self.assertFalse(any("was deleted" in m["subject"] for m in SNS.sent))
        self.assertEqual(self.daily()["deleted"], 1)
        self.assertNotIn((sid,), self.tables["Sites"].items)
        self.assertTrue(any("was deleted" in m["subject"] for m in SNS.sent))

    def test_05_06_add_and_remove_admins(self):
        sid, _ = self.create_club()
        self.add_staff(sid, MANAGER, "club_manager")
        self.assertEqual(call(self.staff, "POST", user=MANAGER, site_id=sid, body={"email": CAROL, "roles": ["admin"]})[0], 201)
        self.assertEqual(call(self.staff, "DELETE", user=MANAGER, site_id=sid, email=CAROL)[0], 204)

    def test_07_club_managers_no_longer_run_the_club(self):
        """In full: test_registrations.test_club_managers_pay_for_clubs_and_manage_admins_only."""
        sid, _ = self.create_club()
        self.add_staff(sid, MANAGER, "club_manager")
        self.assertEqual(call(self.staff, "POST", user=MANAGER, site_id=sid, body={"email": CAROL, "roles": ["coach"]})[0], 403)
        self.assertEqual(call(self.teams, "POST", user=MANAGER, site_id=sid, body={"name": "U10"})[0], 403)


# --- Admin (admin.md) ---------------------------------------------------------


class AdminWorkflow(WorkflowTest):
    def test_01_03_create_the_club_with_starter_pages(self):
        """Its creator is its Club Manager and Admin (only Club Managers create clubs)."""
        sid, body = self.create_club()
        self.assertEqual(body["roles"], ["admin", "club_manager"])
        paths = [p["path"] for p in sorted(body["pages"], key=lambda p: p["order"])]
        self.assertEqual(paths, ["", "about", "schedule", "news", "sponsors", "store", "donate", "register"])

    def test_02_admins_cannot_create_clubs(self):
        """Only Club Managers (or someone new) create clubs."""
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "admin")
        self.assertEqual(call(self.sites, "POST", user=BOB, body={"name": "Mine", "slug": "bobs-club", "entity": {"name": "Org", "kind": "business"}})[0], 403)

    def test_04_05_club_info(self):
        sid, _ = self.create_club()
        info = {"email": "club@example.com", "phone": "555-0100", "timezone": "America/Denver",
                "instagram": "https://instagram.com/myclub", "terms": "Be kind."}
        status, body = call(self.sites, "PUT", site_id=sid, body={"description": "Hoops", "info": info})
        self.assertEqual(status, 200, body)
        saved = call(self.sites, "GET", site_id=sid)[1]["site"]["info"]
        self.assertEqual((saved["email"], saved["timezone"], saved["terms"]), ("club@example.com", "America/Denver", "Be kind."))

    def test_06_payment_methods(self):
        sid, _ = self.create_club()
        payments = [{"kind": "venmo", "account": "@MyClub", "purposes": ["support"]}]
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"payments": payments}})[0], 200)
        saved = call(self.sites, "GET", site_id=sid)[1]["site"]["info"]["payments"]
        self.assertEqual(saved[0]["account"], "MyClub")  # just the name

    def test_07_populate_the_store(self):
        sid, _ = self.create_club()
        shirt = {"name": "Team shirt", "price_cents": 2500, "on": "on", "sizes": ["YM", "AL"]}
        self.assertEqual(call(self.sites, "PUT", site_id=sid, body={"info": {"store": [shirt]}})[0], 200)
        self.assertEqual(self.give("GET", STRANGER, sid)[1]["store"][0]["name"], "Team shirt")

    def test_08_add_staff_with_roles_and_an_invite_including_other_admins(self):
        sid, _ = self.create_club()
        SNS.sent.clear()
        self.assertEqual(call(self.staff, "POST", site_id=sid, body={"email": BOB, "roles": ["coach", "content_editor"]})[0], 201)
        self.assertTrue(SNS.sent, "an invite email")
        self.add_staff(sid, CAROL, "admin")
        self.assertEqual(self.roles_of(CAROL, sid)["roles"], ["admin"])

    def test_09_seasons_and_teams(self):
        sid, _ = self.create_club()
        self.add_staff(sid, BOB, "coach")
        status, season = call(self.seasons, "POST", site_id=sid,
                              body={"name": "Fall", "start_date": "2027-09-01", "end_date": "2027-11-30"})
        self.assertEqual(status, 201, season)
        status, team = call(self.teams, "POST", site_id=sid, body={"name": "Black", "season_id": season["season_id"],
                                                                   "division": "12U", "coach_emails": [BOB]})
        self.assertEqual((status, team["coach_emails"]), (201, [BOB]), team)

    def test_10_players_and_families(self):
        sid, team, _, sam = self.family_club()
        self.assertEqual(self.roles_of(DAN, sid)["family_roles"], ["parent"])
        self.assertIn(sam["player_id"], self.dan_family(sid)["player_ids"])

    def test_11_13_create_open_a_program_and_accept(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        rid = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"])[1]["registration_id"]
        status, reg = self.decide(sid, rid, status="accepted")
        self.assertEqual((status, reg["status"]), (200, "accepted"), reg)
        charges = [e for e in self.tables["Ledger"].items.values() if e.get("registration_id") == rid]
        self.assertEqual(len(charges), 1)  # the fee is billed to the family

    def test_12_fees_waivers_questions_and_discount_codes(self):
        sid, team, other, sam, program, *_ = self.club()
        status, made = self.program(sid, name="Camp", fee_cents=5000,
                                    waivers=[{"title": "Liability", "text": "I agree."}],
                                    questions=[{"label": "Shirt size", "kind": "text"}])
        self.assertEqual(status, 201, made)
        status, code = self.call("POST", "/sites/{site_id}/discounts", site_id=sid,
                                 body={"code": "SIBLING", "kind": "percent", "percent": 10, "program_ids": [program["program_id"]]})
        self.assertEqual(status, 201, code)

    def test_14_sponsors(self):
        sid, _ = self.create_club()
        status, sponsor = call(self.sponsors, "POST", site_id=sid,
                               body={"name": "Bright Smiles", "website": "https://smiles.example"})
        self.assertEqual(status, 201, sponsor)

    def test_15_sponsor_levels(self):
        sid, _ = self.create_club()
        e = event("PUT", body={"levels": [{"name": "Gold", "price_cents": 50000}]}, site_id=sid)
        e["routeKey"] = "PUT /sites/{site_id}/sponsor-tiers"
        self.assertEqual(self.sponsors.handler(e, None)["statusCode"], 200)

    def test_16_approve_sponsor_posts(self):
        """Admins approve or reject what Sponsors send: SponsorWorkflow.test_07.
        Nothing waiting = nothing to approve."""
        sid = self.create_club()[0]
        _, sponsor = call(self.sponsors, "POST", site_id=sid, body={"name": "Shop"})
        body = {"review": {"part": "listing", "decision": "approve"}}
        self.assertEqual(call(self.sponsors, "PUT", site_id=sid, sponsor_id=sponsor["sponsor_id"], body=body)[0], 400)

    def test_17_approve_team_photos(self):
        """Approve or reject in Tasks (TeamParentWorkflow.test_14 in full)."""
        sid, team, *_ = self.family_club()
        call(self.teams, "PUT", site_id=sid, team_id=team["team_id"], body={"photo": "https://sites.example/old.jpg"})
        self.tables["Teams"].items[(sid, team["team_id"])]["photo_pending"] = {"src": "https://sites.example/new.jpg", "by": ERIN}
        status, kept = call(self.teams, "PUT", site_id=sid, team_id=team["team_id"], body={"photo_review": "reject"})
        self.assertEqual((status, kept["photo"], "photo_pending" in kept), (200, "https://sites.example/old.jpg", False))

    def test_18_send_messages_and_read_every_team(self):
        sid, team, other, _ = self.family_club()
        status, sent = self.outbox("POST", ALICE, sid, body={"groups": ["parents"], "subject": "Hi", "body": "Welcome back."})
        self.assertEqual(status, 201, sent)
        self.assertIsNotNone(self.team_view(ALICE, sid, other["team_id"]))  # reads every team

    def test_19_tasks_and_activity(self):
        sid, _ = self.create_club()
        self.assertEqual(self.route("tasks", "GET", "/sites/{site_id}/tasks", site_id=sid)[0], 200)
        status, log = self.route("audit", "GET", "/sites/{site_id}/audit", site_id=sid)
        self.assertEqual(status, 200, log)

    def test_admins_and_accounting_change_billing(self):
        """Admins and Accounting both change Billing (decided 2027-01-01);
        Accounting is money-only, and other staff get nothing."""
        sid, *_ = self.family_club()
        fid = self.dan_family(sid)["family_id"]
        charge = {"kind": "charge", "family_id": fid, "amount_cents": 100, "description": "x"}
        self.assertEqual(self.bill("POST", ALICE, sid, body=charge)[0], 201)
        self.add_staff(sid, CAROL, "accounting")
        self.assertEqual(self.bill("POST", CAROL, sid, body=charge)[0], 201)
        self.add_staff(sid, FRAN, "coach")
        self.assertEqual(self.bill("GET", FRAN, sid)[0], 403)

    def test_only_admins_set_fees(self):
        """Only the Admin sets fees; Accounting can't (batch 1)."""
        sid, team, other, sam, program, *_ = self.club()
        self.add_staff(sid, CAROL, "accounting")
        status, _ = self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=CAROL, site_id=sid,
                              program_id=program["program_id"], body={"fee_cents": 1})
        self.assertEqual(status, 403)


# --- Web Builder (web-builder.md) ---------------------------------------------


class WebBuilderWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.body = self.create_club()
        self.add_staff(self.sid, BOB, "site_builder")
        self.home = self.body["pages"][0]["page_id"]

    def test_01_02_added_and_signed_in_as_web_builder(self):
        self.assertEqual(self.roles_of(BOB, self.sid)["roles"], ["site_builder"])

    def test_03_04_website_style(self):
        theme = {"primary": "#123456", "nav": "side", "header_style": "banner"}
        self.assertEqual(call(self.sites, "PUT", user=BOB, site_id=self.sid, body={"theme": theme})[0], 200)

    def test_05_pages_sub_menus_links_dividers(self):
        status, page = call(self.pages, "POST", user=BOB, site_id=self.sid, body={"title": "Camps", "path": "camps"})
        self.assertEqual(status, 201, page)
        status, link = call(self.pages, "POST", user=BOB, site_id=self.sid,
                            body={"title": "Tickets", "path": "tickets", "link": "https://tickets.example"})
        self.assertEqual(status, 201, link)

    def test_06_08_blocks_settings_and_club_tags(self):
        blocks = [{"id": "b1", "type": "content", "props": {"heading": "Contact", "text": "Email {{club.email}}",
                                                             "layout_span": "1-2"}}]
        status, page = call(self.pages, "PUT", user=BOB, site_id=self.sid, page_id=self.home, body={"blocks": blocks})
        self.assertEqual(status, 200, page)

    def test_10_11_publish_then_unpublish(self):
        self.assertEqual(call(self.publish, "POST", user=BOB, site_id=self.sid)[0], 200)
        self.assertEqual(call(self.publish, "GET", user=BOB, site_id=self.sid)[0], 200)  # changes since Publish
        self.assertEqual(call(self.publish, "DELETE", user=BOB, site_id=self.sid)[0], 204)

    def test_cant_edit_club_info_teams_schedule_or_news(self):
        for module, body in ((self.teams, {"name": "x"}), (self.news, {"title": "x", "date": "2026-12-01"}),
                             (self.schedule, {"kind": "event", "title": "x", "date": "2026-12-12"})):
            self.assertEqual(call(module, "POST", user=BOB, body=body, site_id=self.sid)[0], 403, module.__name__)


# --- Content Editor (content-editor.md) ---------------------------------------


class ContentEditorWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.body = self.create_club()
        self.add_staff(self.sid, BOB, "content_editor")
        self.team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=self.sid)[1]["team_id"]

    def test_03_schedule_for_every_team(self):
        for body in ({"team_id": self.team, "date": "2026-12-12", "opponent": "X"},
                     {"kind": "practice", "team_id": self.team, "date": "2026-12-13"}):
            self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=self.sid, body=body)[0], 201, body)

    def test_04_club_wide_events_linked_to_a_sponsor(self):
        sponsor = call(self.sponsors, "POST", site_id=self.sid, body={"name": "Bright Smiles"})[1]
        status, ev = call(self.schedule, "POST", user=BOB, site_id=self.sid,
                          body={"kind": "event", "title": "Picnic", "date": "2026-12-12", "sponsor_id": sponsor["sponsor_id"]})
        self.assertEqual((status, ev.get("sponsor_id")), (201, sponsor["sponsor_id"]), ev)

    def test_05_locations(self):
        status, loc = call(self.locations, "POST", user=BOB, site_id=self.sid, body={"name": "Main Gym", "address": "1 Court St"})
        self.assertEqual(status, 201, loc)

    def test_06_news(self):
        self.assertEqual(call(self.news, "POST", user=BOB, site_id=self.sid, body={"title": "We won", "date": "2026-12-01"})[0], 201)

    def test_07_albums(self):
        status, album = call(self.albums, "POST", user=BOB, site_id=self.sid,
                             body={"title": "Opening Night", "photos": [{"src": "https://sites.example/uploads/a.jpg"}]})
        self.assertEqual(status, 201, album)

    def test_cant_edit_pages_club_info_or_players(self):
        home = self.body["pages"][0]["page_id"]
        self.assertEqual(call(self.pages, "PUT", user=BOB, site_id=self.sid, page_id=home, body={"title": "x"})[0], 403)
        self.assertEqual(call(self.sites, "PUT", user=BOB, site_id=self.sid, body={"name": "x"})[0], 403)
        self.assertEqual(call(self.players, "POST", user=BOB, site_id=self.sid, body={"team_id": self.team, "first_name": "x"})[0], 403)

    def test_sponsors_are_admin_only(self):
        """Sponsors moved to the Admin (decided 2026-12-26): Content Editors
        only link events to them."""
        self.assertEqual(call(self.sponsors, "POST", user=BOB, site_id=self.sid, body={"name": "X"})[0], 403)
        self.assertEqual(call(self.sponsors, "POST", user=ALICE, site_id=self.sid, body={"name": "X"})[0], 201)


# --- Accounting (accounting.md) -----------------------------------------------


class AccountingWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam, self.prog, self.u12, self.u14, self.clinic = self.club()
        self.add_staff(self.sid, CAROL, "accounting")
        self.fid = self.dan_family(self.sid)["family_id"]

    def test_01_02_added_and_signed_in(self):
        self.assertEqual(self.roles_of(CAROL, self.sid)["roles"], ["accounting"])

    def test_03_cannot_set_fees(self):
        """Only the Admin sets fees (decided 2026-12-26)."""
        status, _ = self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=CAROL, site_id=self.sid,
                              program_id=self.prog["program_id"], body={"fee_cents": 20000})
        self.assertEqual(status, 403)

    def test_04_discount_codes(self):
        status, code = self.call("POST", "/sites/{site_id}/discounts", user=CAROL, site_id=self.sid,
                                 body={"code": "EARLY", "kind": "amount", "amount_cents": 1000,
                                       "program_ids": [self.prog["program_id"]]})
        self.assertEqual(status, 201, code)

    def test_05_reads_programs_and_registrations(self):
        self.register(self.sid, program_id=self.prog["program_id"], division_id=self.u14, player_id=self.sam["player_id"])
        club = call(self.sites, "GET", user=CAROL, site_id=self.sid)[1]
        self.assertEqual((len(club["programs"]), len(club["registrations"])), (1, 1))

    def test_06_manage_registrations(self):
        rid = self.register(self.sid, program_id=self.prog["program_id"], division_id=self.u14,
                            player_id=self.sam["player_id"])[1]["registration_id"]
        status, reg = self.call("PUT", "/sites/{site_id}/registrations/{registration_id}", user=CAROL, site_id=self.sid,
                                registration_id=rid, body={"status": "accepted"})
        self.assertEqual((status, reg.get("status")), (200, "accepted"))

    def test_07_bill_a_family_a_team_or_everyone(self):
        status, made = self.bill("POST", CAROL, self.sid, body={"kind": "charge", "team_id": self.team["team_id"],
                                                               "amount_cents": 12000, "description": "Uniform", "date": "2026-11-01"})
        self.assertEqual(status, 201, made)
        self.assertEqual(self.bill("POST", CAROL, self.sid, body={"kind": "charge", "family_id": self.fid, "amount_cents": 500,
                                                                "description": "Late fee", "date": "2026-11-02"})[0], 201)

    def test_08_payments_and_voids(self):
        self.bill("POST", CAROL, self.sid, body={"kind": "charge", "family_id": self.fid, "amount_cents": 5000,
                                                 "description": "Tournament", "date": "2026-11-01"})
        status, paid = self.bill("POST", CAROL, self.sid, body={"kind": "payment", "family_id": self.fid, "amount_cents": 5000,
                                                               "method": "check", "date": "2026-11-05"})
        self.assertEqual(status, 201, paid)
        entry_id = paid["entries"][0]["entry_id"]
        self.assertEqual(self.bill("PUT", CAROL, self.sid, entry_id=entry_id, body={"void": True})[0], 400)  # needs a reason
        status, voided = self.bill("PUT", CAROL, self.sid, entry_id=entry_id, body={"void": True, "reason": "Bounced"})
        self.assertEqual(status, 200, voided)

    def test_10_reads_billing(self):
        self.assertEqual(self.bill("GET", CAROL, self.sid)[0], 200)

    def test_11_tasks(self):
        self.assertEqual(self.route("tasks", "GET", "/sites/{site_id}/tasks", user=CAROL, site_id=self.sid)[0], 200)

    def test_cant_touch_teams_or_families(self):
        self.assertEqual(call(self.teams, "PUT", user=CAROL, body={"name": "x"}, site_id=self.sid, team_id=self.team["team_id"])[0], 403)
        self.assertEqual(call(self.families, "POST", user=CAROL, body={"parent": {"email": "z@z.com"}}, site_id=self.sid)[0], 403)


# --- Scorekeeper (scorekeeper.md) ---------------------------------------------


class ScorekeeperWorkflow(WorkflowTest):
    """Not staff (decided 2026-12-26, built 2026-12-27): BOB is tagged on
    Varsity's scorekeeper_emails, with no Staff row."""

    def setUp(self):
        super().setUp()
        self.sid, _ = self.create_club()
        self.team = call(self.teams, "POST", body={"name": "Varsity"}, site_id=self.sid)[1]["team_id"]
        self.other = call(self.teams, "POST", body={"name": "JV"}, site_id=self.sid)[1]["team_id"]
        SNS.sent.clear()
        # Tagged for Varsity only (an Admin or the team's Team Manager).
        call(self.teams, "PUT", site_id=self.sid, team_id=self.team, body={"scorekeeper_emails": [BOB]})
        self.game = call(self.schedule, "POST", site_id=self.sid, body={"team_id": self.team, "date": "2026-12-12", "opponent": "X"})[1]

    def scores(self, user=BOB):
        e = event("GET", user=user, site_id=self.sid)
        e["routeKey"] = "GET /sites/{site_id}/scores"
        result = self.schedule.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def test_01_02_tagged_emailed_and_sign_in(self):
        self.assertIn("Keep score for Varsity", [m["subject"] for m in SNS.sent])
        club = self.roles_of(BOB, self.sid)
        self.assertEqual((club["roles"], club["family_roles"]), ([], ["scorekeeper"]))

    def test_01_tagged_by_a_team_manager(self):
        self.add_staff(self.sid, TEAM_MANAGER, "team_manager")
        call(self.teams, "PUT", site_id=self.sid, team_id=self.other, body={"manager_emails": [TEAM_MANAGER]})
        # Any email (not staff), up to 6, and only on their own teams.
        self.assertEqual(call(self.teams, "PUT", user=TEAM_MANAGER, site_id=self.sid, team_id=self.other,
                              body={"scorekeeper_emails": [BOB, CAROL]})[0], 200)
        self.assertEqual(call(self.teams, "PUT", user=TEAM_MANAGER, site_id=self.sid, team_id=self.other,
                              body={"scorekeeper_emails": ["not-an-email"]})[0], 400)
        self.assertEqual(call(self.teams, "PUT", user=TEAM_MANAGER, site_id=self.sid, team_id=self.other,
                              body={"scorekeeper_emails": [f"s{n}@x.com" for n in range(7)]})[0], 400)
        self.assertEqual(call(self.teams, "PUT", user=TEAM_MANAGER, site_id=self.sid, team_id=self.team,
                              body={"scorekeeper_emails": []})[0], 403)

    def test_02_scores_screen_shows_only_their_teams_games(self):
        call(self.schedule, "POST", site_id=self.sid, body={"team_id": self.other, "date": "2026-12-12", "opponent": "Z"})
        call(self.schedule, "POST", site_id=self.sid, body={"kind": "practice", "team_id": self.team, "date": "2026-12-13"})
        status, body = self.scores()
        self.assertEqual(status, 200)
        self.assertEqual([t["name"] for t in body["teams"]], ["Varsity"])
        self.assertEqual([g["opponent"] for g in body["games"]], ["X"])
        self.assertNotIn("notes", body["games"][0])
        self.assertEqual(self.scores(CAROL)[0], 404)

    def test_03_04_enter_and_correct_a_score(self):
        gid = self.game["game_id"]
        status, scored = call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=gid,
                              body={"our_score": "52", "opponent_score": "48"})
        self.assertEqual((status, scored["our_score"]), (200, "52"))
        status, fixed = call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=gid, body={"our_score": "54"})
        self.assertEqual((status, fixed["our_score"]), (200, "54"))

    def test_05_saves_refresh_the_website(self):
        self.lambda_client.invocations.clear()
        call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=self.game["game_id"], body={"our_score": "1"})
        self.assertIn({"site_id": self.sid}, [i[2] for i in self.lambda_client.invocations])

    def test_never_practices_events_or_other_club_data(self):
        status, _ = call(self.schedule, "POST", user=BOB, site_id=self.sid,
                         body={"kind": "practice", "team_id": self.team, "date": "2026-12-12"})
        self.assertEqual(status, 403)
        self.assertEqual(call(self.news, "POST", user=BOB, body={"title": "x", "date": "2026-12-01"}, site_id=self.sid)[0], 404)
        self.assertEqual(call(self.sites, "GET", user=BOB, site_id=self.sid)[0], 404)  # no club data

    def test_06_scores_only(self):
        """No adding, moving, editing or deleting games (decided 2026-12-26)."""
        self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=self.sid,
                              body={"team_id": self.team, "date": "2026-12-14", "opponent": "Y"})[0], 403)
        self.assertEqual(call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=self.game["game_id"],
                              body={"date": "2026-12-20"})[0], 403)
        self.assertEqual(call(self.schedule, "DELETE", user=BOB, site_id=self.sid, game_id=self.game["game_id"])[0], 403)

    def test_03_tagged_teams_only(self):
        other_game = call(self.schedule, "POST", site_id=self.sid,
                          body={"team_id": self.other, "date": "2026-12-12", "opponent": "Z"})[1]
        self.assertEqual(call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=other_game["game_id"],
                              body={"our_score": "1"})[0], 403)

    def test_older_games_and_rows(self):
        """Review fixes: an older game missing keys a save fills in still
        takes a score; a Scorekeeper gets back only the Scores fields; an old
        Scorekeeper-only Staff row isn't staff; an old coach + scorekeeper
        row can still be saved in Edit Access."""
        gid = self.game["game_id"]
        row = self.tables["Schedule"].items[(self.sid, gid)]
        for key in ("sponsor_id", "end_date", "end_time", "details", "link"):
            row.pop(key, None)
        call(self.schedule, "PUT", site_id=self.sid, game_id=gid, body={"notes": "Sam sits out"})
        status, saved = call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=gid, body={"our_score": "3", "opponent_score": "1"})
        self.assertEqual((status, saved["our_score"]), (200, "3"), saved)
        self.assertNotIn("notes", saved)
        self.tables["Staff"].put_item(Item={"site_id": self.sid, "email": CAROL, "roles": ["scorekeeper"]})
        self.assertEqual(call(self.sites, "GET", user=CAROL, site_id=self.sid)[0], 404)
        self.tables["Staff"].put_item(Item={"site_id": self.sid, "email": DAN, "roles": ["coach", "scorekeeper"]})
        status, body = call(self.staff, "PUT", site_id=self.sid, email=DAN, body={"roles": ["coach", "scorekeeper"], "title": "Coach"})
        self.assertEqual((status, body.get("roles")), (200, ["coach"]), body)
        self.assertEqual(call(self.staff, "PUT", site_id=self.sid, email=DAN, body={"roles": ["coach", "scorekeeper"]})[0], 400)

    def test_07_not_staff(self):
        self.assertNotIn((self.sid, BOB), self.tables["Staff"].items)
        status, body = call(self.staff, "POST", site_id=self.sid, body={"email": CAROL, "roles": ["scorekeeper"]})
        self.assertEqual((status, "Teams" in body["error"]), (400, True))
        # Untagged = gone; disabled access = nothing.
        call(self.teams, "PUT", site_id=self.sid, team_id=self.team, body={"scorekeeper_emails": [BOB, CAROL]})
        self.set_access(self.sid, CAROL, True)
        self.assertEqual(self.scores(CAROL)[0], 404)
        call(self.teams, "PUT", site_id=self.sid, team_id=self.team, body={"scorekeeper_emails": []})
        self.assertEqual(self.scores()[0], 404)
        self.assertEqual([c for c in call(self.sites, "GET", user=BOB)[1] if c["site_id"] == self.sid], [])
        self.assertEqual(call(self.schedule, "PUT", user=BOB, site_id=self.sid, game_id=self.game["game_id"],
                              body={"our_score": "9"})[0], 404)


# --- Team Manager (team-manager.md): the whole role is planned ----------------


class TeamManagerWorkflow(WorkflowTest):
    """Built 2026-12-27: TEAM_MANAGER manages U12 (Sam's team, coach BOB),
    not U14."""

    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam, self.program, self.u12, self.u14, self.clinic = self.club()
        self.tid = self.team["team_id"]
        self.add_staff(self.sid, TEAM_MANAGER, "team_manager")
        self.assertEqual(call(self.teams, "PUT", site_id=self.sid, team_id=self.tid,
                              body={"manager_emails": [TEAM_MANAGER]})[0], 200)

    def manage(self, body, team_id=None):
        return call(self.teams, "PUT", user=TEAM_MANAGER, site_id=self.sid, team_id=team_id or self.tid, body=body)

    def place(self, player_id, team_id):
        return call(self.players, "PUT", user=TEAM_MANAGER, site_id=self.sid, player_id=player_id, body={"team_id": team_id})

    def new_child(self):
        """A child on no team in Dan's family, registered for the clinic and
        accepted with no team picked."""
        kid = {"site_id": self.sid, "player_id": "kid-2", "team_id": "", "first_name": "Max", "last_name": "Lee"}
        self.tables["Players"].put_item(Item=kid)
        family = self.dan_family(self.sid)
        family["player_ids"] = list(family.get("player_ids") or []) + ["kid-2"]
        self.tables["Families"].put_item(Item=family)
        status, reg = self.register(self.sid, program_id=self.program["program_id"], division_id=self.clinic, player_id="kid-2")
        self.assertEqual(status, 201, reg)
        return reg["registration_id"]

    def test_01_admin_adds_the_role(self):
        self.assertEqual(self.roles_of(TEAM_MANAGER, self.sid)["roles"], ["team_manager"])
        # Only an Admin grants it: a Club Manager can't.
        self.add_staff(self.sid, CAROL, "club_manager")
        status, _ = call(self.staff, "POST", user=CAROL, site_id=self.sid, body={"email": "x@example.com", "roles": ["team_manager"]})
        self.assertEqual(status, 403)

    def test_02_assigned_teams_only(self):
        self.assertEqual(call(self.teams, "POST", user=TEAM_MANAGER, site_id=self.sid, body={"name": "x"})[0], 403)
        for field in ({"name": "x"}, {"season_id": ""}, {"division": "U13"}, {"manager_emails": []}, {"players_group": True}):
            status, team = self.manage(field)
            self.assertEqual(status, 200)  # sent fields they don't own are ignored
            self.assertEqual(team.get("name"), "U12")
        self.assertEqual(team["manager_emails"], [TEAM_MANAGER])
        self.assertEqual(self.manage({"coach_emails": []}, team_id=self.other["team_id"])[0], 403)
        # Only Team Manager-role staff are assigned.
        self.assertEqual(call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"manager_emails": [BOB]})[0], 400)

    def test_03_assign_coaches(self):
        self.assertEqual(self.manage({"coach_emails": []})[1]["coach_emails"], [])
        self.assertEqual(self.manage({"coach_emails": [BOB]})[1]["coach_emails"], [BOB])
        status, body = self.manage({"coach_emails": [DAN.lower()]})
        self.assertEqual((status, "Coach role" in body["error"]), (400, True))

    def test_04_flag_team_parents(self):
        self.assertEqual(self.manage({"team_parent_emails": ["dan@example.com"]})[0], 200)
        self.assertEqual(self.manage({"team_parent_emails": ["nobody@example.com"]})[0], 400)

    def test_05_tag_scorekeepers(self):
        self.assertEqual(self.manage({"scorekeeper_emails": [CAROL]})[1]["scorekeeper_emails"], [CAROL])
        game = call(self.schedule, "POST", site_id=self.sid, body={"team_id": self.tid, "date": "2026-12-12", "opponent": "X"})[1]
        self.assertEqual(call(self.schedule, "PUT", user=CAROL, site_id=self.sid, game_id=game["game_id"],
                              body={"our_score": "3"})[0], 200)
        # Untagging ends it.
        self.manage({"scorekeeper_emails": []})
        self.assertEqual(call(self.schedule, "PUT", user=CAROL, site_id=self.sid, game_id=game["game_id"],
                              body={"our_score": "4"})[0], 404)

    def test_06_place_accepted_children(self):
        rid = self.new_child()
        # Not before the registration is accepted; they never accept it.
        self.assertEqual(self.place("kid-2", self.tid)[0], 403)
        self.assertEqual(self.decide(self.sid, rid, status="accepted")[0], 200)
        e = event("PUT", user=TEAM_MANAGER, body={"status": "declined"}, site_id=self.sid, registration_id=rid)
        e["routeKey"] = "PUT /sites/{site_id}/registrations/{registration_id}"
        self.assertIn(self.registrations.handler(e, None)["statusCode"], (403, 404))
        self.assertEqual(self.tables["Registrations"].get_item(Key={"site_id": self.sid, "registration_id": rid})["Item"]["status"], "accepted")
        waiting = call(self.sites, "GET", user=TEAM_MANAGER, site_id=self.sid)[1]["to_place"]
        self.assertEqual([(w["player_id"], w["division"]) for w in waiting], [("kid-2", "Clinic")])
        self.assertEqual(self.place("kid-2", self.other["team_id"])[0], 403)  # not their team
        status, placed = self.place("kid-2", self.tid)
        self.assertEqual((status, placed["team_id"]), (200, self.tid))
        self.assertEqual(call(self.sites, "GET", user=TEAM_MANAGER, site_id=self.sid)[1]["to_place"], [])
        # Only the team changes.
        status, _ = call(self.players, "PUT", user=TEAM_MANAGER, site_id=self.sid, player_id="kid-2",
                         body={"team_id": self.tid, "first_name": "Maxine"})
        self.assertEqual(status, 403)

    def test_07_move_a_child(self):
        second = call(self.teams, "POST", body={"name": "U12 Gold", "manager_emails": [TEAM_MANAGER]}, site_id=self.sid)[1]
        status, moved = self.place(self.sam["player_id"], second["team_id"])
        self.assertEqual((status, moved["team_id"]), (200, second["team_id"]))
        # Not from or to a team they don't manage.
        self.assertEqual(self.place(self.sam["player_id"], self.other["team_id"])[0], 403)
        others = [p for p in self.tables["Players"].items.values() if p["site_id"] == self.sid and p.get("first_name") == "Other"]
        self.assertEqual(self.place(others[0]["player_id"], self.tid)[0], 403)

    def test_08_rosters_and_player_files(self):
        players = call(self.sites, "GET", user=TEAM_MANAGER, site_id=self.sid)[1]["players"]
        sam = next(p for p in players if p["player_id"] == self.sam["player_id"])
        self.assertEqual(sam.get("birth_date"), "2016-05-01")  # private details of their teams
        self.assertTrue(sam.get("guardians"))
        self.assertNotIn("Other", {p.get("first_name") for p in players})  # only their teams
        f = th.HandlerTest.add_file(self, self.sid, self.sam["player_id"])
        status, _ = th.HandlerTest.download(self, self.sid, self.sam["player_id"], f["file_id"], user=TEAM_MANAGER)
        self.assertEqual(status, 200)
        # Read and download only: no adding.
        self.assertEqual(call(self.files, "POST", user=TEAM_MANAGER, site_id=self.sid, player_id=self.sam["player_id"],
                              body={"name": "x", "filename": "x.pdf", "content_type": "application/pdf", "size": 10})[0], 403)

    def test_09_team_messages(self):
        view = self.team_view(TEAM_MANAGER, self.sid, self.tid)
        chans = {c["id"]: c["can_post"] for c in view["channels"]}
        self.assertEqual(chans, {"announcements": True, "team": True, "coaches": True, "coaches_only": True})
        self.assertEqual(self.msg("POST", TEAM_MANAGER, self.sid, self.tid, "announcements", body={"body": "Roster is set"})[0], 201)
        # Coaches only (decided 2026-12-29): the team's coaches and Team
        # Managers; no Team Parent, parents or players.
        status, posted = self.msg("POST", TEAM_MANAGER, self.sid, self.tid, "coaches_only", body={"subject": "Lineups", "body": "Coaches only"})
        self.assertEqual(status, 201, posted)
        self.assertEqual(self.msg("GET", BOB, self.sid, self.tid, "coaches_only")[0], 200)
        self.assertNotIn("coaches_only", {c["id"] for c in self.team_view(ERIN, self.sid, self.tid)["channels"]})
        self.assertEqual(self.msg("GET", ERIN, self.sid, self.tid, "coaches_only")[0], 404)
        self.assertIn("Team Manager", {p["role"] for p in self.team_view(BOB, self.sid, self.tid)["people"]})


# --- Coach (coach.md) ---------------------------------------------------------


class CoachWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam = self.family_club()  # BOB coaches U12
        self.tid = self.team["team_id"]

    def test_01_02_added_and_assigned(self):
        self.assertEqual(self.roles_of(BOB, self.sid)["roles"], ["coach"])
        self.assertEqual(self.team["coach_emails"], [BOB])

    def test_03_team_description_and_photo(self):
        status, team = call(self.teams, "PUT", user=BOB, site_id=self.sid, team_id=self.tid, body={"description": "Go U12!"})
        self.assertEqual((status, team["description"]), (200, "Go U12!"))
        self.assertEqual(call(self.teams, "PUT", user=BOB, site_id=self.sid, team_id=self.other["team_id"],
                              body={"description": "x"})[0], 403)

    def test_04_roster_with_private_details_and_guardians(self):
        players = {p["first_name"]: p for p in call(self.sites, "GET", user=BOB, site_id=self.sid)[1]["players"]}
        self.assertIn("guardians", players["Sam"])
        self.assertNotIn("Other", players)  # only their teams

    def test_05_no_player_file_downloads(self):
        """Coaches don't list or download player files (the Team Manager will)."""
        f = th.HandlerTest.add_file(self, self.sid, self.sam["player_id"])
        status, _ = th.HandlerTest.download(self, self.sid, self.sam["player_id"], f["file_id"], user=BOB)
        self.assertEqual(status, 404)
        self.assertEqual(call(self.files, "GET", user=BOB, site_id=self.sid, player_id=self.sam["player_id"])[0], 404)

    def test_06_schedule_games_practices_events_for_their_teams(self):
        for body in ({"team_id": self.tid, "date": "2027-01-10", "opponent": "Hawks"},
                     {"kind": "practice", "team_id": self.tid, "date": "2027-01-11"},
                     {"kind": "event", "team_id": self.tid, "title": "Dinner", "date": "2027-01-12"}):
            self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=self.sid, body=body)[0], 201, body)
        self.assertEqual(call(self.schedule, "POST", user=BOB, site_id=self.sid,
                              body={"team_id": self.other["team_id"], "date": "2027-01-10", "opponent": "X"})[0], 403)

    def test_07_08_channels(self):
        chans = {c["id"]: c["can_post"] for c in self.team_view(BOB, self.sid, self.tid)["channels"]}
        self.assertEqual(chans, {"announcements": True, "team": True, "coaches": True, "coaches_only": True})
        self.assertEqual(self.msg("POST", BOB, self.sid, self.tid, "announcements", body={"body": "Practice at 6"})[0], 201)

    def test_09_players_group_once_an_admin_turns_it_on(self):
        self.assertNotIn("players", {c["id"] for c in self.team_view(BOB, self.sid, self.tid)["channels"]})
        call(self.teams, "PUT", body={"players_group": True}, site_id=self.sid, team_id=self.tid)
        self.assertIn("players", {c["id"] for c in self.team_view(BOB, self.sid, self.tid)["channels"]})

    def test_10_people_to_message_are_adults_only(self):
        people = self.team_view(BOB, self.sid, self.tid)["people"]
        self.assertTrue(people)
        self.assertNotIn("Player", {p["role"] for p in people})  # never a single player

    def test_11_send_to_their_team(self):
        status, sent = self.outbox("POST", BOB, self.sid, body={"team_id": self.tid, "groups": ["parents"],
                                                               "subject": "Picture day", "body": "Wear the home jersey."})
        self.assertEqual(status, 201, sent)
        self.assertEqual(self.outbox("POST", BOB, self.sid, body={"groups": ["parents"], "subject": "x", "body": "y"})[0], 400)

    def test_12_reads_volunteer_sign_ups(self):
        self.assertEqual(self.signup("GET", BOB, self.sid)[0], 200)


# --- Team Parent (team-parent.md) ---------------------------------------------


class TeamParentWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam = self.family_club()  # ERIN is U12's Team Parent
        self.tid = self.team["team_id"]

    def test_01_02_flagged_parent_of_the_team(self):
        club = self.roles_of(ERIN, self.sid)
        self.assertEqual((club["family_roles"], club["team_parent"]), (["parent"], True))

    def test_02_flag_needs_a_parent_of_the_team(self):
        status, _ = call(self.teams, "PUT", site_id=self.sid, team_id=self.other["team_id"], body={"team_parent_emails": [ERIN]})
        self.assertEqual(status, 400)

    def test_02_team_manager_flags(self):
        """The team's Team Manager can also flag Team Parents (batch 2)."""
        self.add_staff(self.sid, CAROL, "team_manager")
        self.assertEqual(call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"manager_emails": [CAROL]})[0], 200)
        status, team = call(self.teams, "PUT", user=CAROL, site_id=self.sid, team_id=self.tid, body={"team_parent_emails": [ERIN]})
        self.assertEqual((status, team.get("team_parent_emails")), (200, [ERIN]), team)

    def test_03_my_team_shared_contacts(self):
        roster = call(self.family, "GET", user=ERIN, site_id=self.sid)[1]["rosters"][self.tid]
        sam = next(p for p in roster if p["first_name"] == "Sam")
        self.assertTrue(sam["guardians"])
        self.assertNotIn("birth_date", sam)

    def test_04_team_events_only(self):
        ev = {"kind": "event", "title": "Team dinner", "date": "2027-02-01", "team_id": self.tid}
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=ev, site_id=self.sid)[0], 201)
        game = {"team_id": self.tid, "date": "2027-02-02", "opponent": "Hawks"}
        self.assertEqual(call(self.schedule, "POST", user=ERIN, body=game, site_id=self.sid)[0], 403)

    def test_05_06_channels(self):
        chans = {c["id"]: c["can_post"] for c in self.team_view(ERIN, self.sid, self.tid)["channels"]}
        self.assertEqual(chans, {"announcements": True, "team": True, "parents": True, "coaches": True})

    def test_07_send_to_the_team(self):
        status, sent = self.outbox("POST", ERIN, self.sid, body={"team_id": self.tid, "groups": ["parents"],
                                                                "subject": "Snacks", "body": "Bring oranges."})
        self.assertEqual(status, 201, sent)

    def test_08_10_volunteer_sign_ups(self):
        sheet = {"team_id": self.tid, "title": "Home game", "date": "2099-01-10", "slots": [{"task": "Snacks", "needed": 2}]}
        status, made = self.signup("POST", ERIN, self.sid, body=sheet)
        self.assertEqual((status, made["can_manage"]), (201, True), made)
        self.assertEqual(self.signup("POST", DAN, self.sid, body=sheet)[0], 403)  # plain parents volunteer only

    # Team albums (team_albums.py in the messages Lambda): team-only.

    def team_albums(self, method, user, album_id=None, item_id=None, suffix="", body=None, team_id=None):
        path = {"site_id": self.sid, "team_id": team_id or self.tid}
        route = "/sites/{site_id}/team-albums/{team_id}"
        if album_id:
            path["album_id"] = album_id
            route += "/{album_id}"
        if item_id:
            path["item_id"] = item_id
            route += "/items/{item_id}"
        route += suffix
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        result = self.messages.handler(e, None)
        return result["statusCode"], json.loads(result["body"]) if result["body"] else {}

    def add_item(self, album_id, user=ERIN, content_type="image/jpeg"):
        status, started = self.team_albums("POST", user, album_id, suffix="/uploads", body={"content_type": content_type})
        self.assertEqual(status, 201, started)
        key = f"files/{self.sid}/teams/{self.tid}/albums/{album_id}/{started['item_id']}"
        self.s3.upload_version(key, content_type=content_type)
        return self.team_albums("POST", user, album_id, item_id=started["item_id"], body={"caption": "Warm-ups"})

    def test_11_create_albums(self):
        status, album = self.team_albums("POST", ERIN, body={"title": "Tournament"})
        self.assertEqual((status, album["may_manage"]), (201, True), album)
        status, album = self.add_item(album["album_id"])
        self.assertEqual((status, album["items"][0]["caption"], album["items"][0]["type"]), (200, "Warm-ups", "image"), album)
        self.assertEqual(self.add_item(album["album_id"], content_type="video/mp4")[1]["items"][1]["type"], "video")
        # Only photos and videos; plain parents, coaches and players don't create.
        self.assertEqual(self.team_albums("POST", ERIN, album["album_id"], suffix="/uploads", body={"content_type": "application/pdf"})[0], 400)
        for user in (DAN, BOB):
            self.assertEqual(self.team_albums("POST", user, body={"title": "x"})[0], 403, user)

    def test_11_limits(self):
        th_albums = __import__("team_albums")
        for n in range(th_albums.MAX_ALBUMS):
            self.assertEqual(self.team_albums("POST", ERIN, body={"title": f"A{n}"})[0], 201)
        status, body = self.team_albums("POST", ERIN, body={"title": "One too many"})
        self.assertEqual((status, "10 albums" in body["error"]), (400, True))
        album = self.team_albums("GET", ERIN)[1]["albums"][0]
        row = self.tables["Messages"].get_item(Key={"site_id": self.sid, "msg_key": f"g#{self.tid}#{album['album_id']}"})["Item"]
        row["items"] = [{"item_id": f"{n:032x}", "s3_key": "x", "type": "image"} for n in range(th_albums.MAX_ITEMS)]
        self.tables["Messages"].put_item(Item=row)
        self.assertEqual(self.team_albums("POST", ERIN, album["album_id"], suffix="/uploads", body={"content_type": "image/png"})[0], 400)

    def test_11_album_space_counts_website_and_team_albums(self):
        """The plan's album space (storage_gb) is shared by website and team albums."""
        gb = 1024 ** 3
        site = self.tables["Sites"].items[(self.sid,)]
        site["plan"] = {"plan_id": "p", "name": "Basic", "limits": {**self.sites.common.PLAN_LIMITS, "storage_gb": 1}}
        album = self.team_albums("POST", ERIN, body={"title": "Tournament"})[1]
        self.s3.upload_version(f"files/{self.sid}/teams/{self.tid}/albums/{album['album_id']}/old", size=gb // 2)
        self.s3.upload_version(f"files/{self.sid}/teams/{self.tid}/messages/big.pdf", size=gb)  # message files don't count
        site_photo = f"uploads/{self.sid}/albums/{'1' * 8}-1111-1111-1111-{'1' * 12}.jpg"
        self.s3.objects[site_photo], self.s3.sizes = b"", {site_photo: gb // 2}
        status, space = self.route("uploads", "GET", "/sites/{site_id}/storage", site_id=self.sid)
        self.assertEqual((status, space["used_bytes"], space["limit_bytes"]), (200, gb, gb))
        # Album by album: the team album; the website photo is in no album.
        self.assertEqual([(a["kind"], a["title"], a["bytes"]) for a in space["albums"]], [("team", "Tournament", gb // 2)])
        self.assertEqual(space["loose"], {"files": 1, "bytes": gb // 2})
        status, body = self.team_albums("POST", ERIN, album["album_id"], suffix="/uploads", body={"content_type": "image/jpeg"})
        self.assertEqual(status, 403)
        self.assertIn("1 GB for photo albums", body["error"])
        status, body = self.route("uploads", "POST", "/uploads", body={"site_id": self.sid, "content_type": "image/jpeg", "category": "albums"})
        self.assertEqual(status, 403)
        self.assertEqual(self.route("uploads", "POST", "/uploads", body={"site_id": self.sid, "content_type": "image/jpeg", "category": "news"})[0],
                         200)  # other uploads aren't album space
        del self.s3.objects[site_photo]  # deleting photos makes room
        self.assertEqual(self.team_albums("POST", ERIN, album["album_id"], suffix="/uploads", body={"content_type": "image/jpeg"})[0], 201)

    def test_12_manage_own_albums_only(self):
        album = self.team_albums("POST", ERIN, body={"title": "Tournament"})[1]
        album = self.add_item(album["album_id"])[1]
        aid = album["album_id"]
        # Everyone on the team sees it, through private links.
        for user in (DAN, BOB, ALICE):
            listed = self.team_albums("GET", user)[1]["albums"]
            self.assertEqual([a["album_id"] for a in listed], [aid], user)
            self.assertTrue(listed[0]["items"][0]["url"].startswith("https://signed.example/files/"))
        self.assertEqual(self.team_albums("GET", "outsider@example.com")[0], 404)
        self.assertEqual(self.team_albums("GET", DAN, team_id=self.other["team_id"])[0], 404)
        # Only the Team Parent who made it changes it; admins remove.
        self.assertEqual(self.team_albums("PUT", DAN, aid, body={"title": "Mine now"})[0], 403)
        self.assertEqual(self.team_albums("PUT", ERIN, aid, body={"title": "Spring tournament"})[1]["title"], "Spring tournament")
        status, emptied = self.team_albums("PUT", ERIN, aid, body={"items": []})
        self.assertEqual((status, emptied["items"]), (200, []))
        self.assertFalse([k for k in self.s3.versions if f"/albums/{aid}/" in k])  # every version deleted
        # A Team Parent no longer flagged can't change it.
        call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"team_parent_emails": []})
        self.assertEqual(self.team_albums("PUT", ERIN, aid, body={"title": "x"})[0], 403)
        self.assertEqual(self.team_albums("DELETE", ALICE, aid)[0], 204)

    def test_13_albums_never_public(self):
        """Rows and files outside everything the website or the Web Builder
        reads: no Albums row, no public upload, nothing in the club GET."""
        album = self.team_albums("POST", ERIN, body={"title": "Tournament"})[1]
        self.add_item(album["album_id"])
        self.assertEqual([a for a in self.tables["Albums"].items.values() if a["site_id"] == self.sid], [])
        self.assertFalse([k for k in self.s3.objects if "albums" in k])
        self.assertNotIn("Tournament", json.dumps(call(self.sites, "GET", site_id=self.sid)[1]["albums"]))
        keys = [k for k in self.s3.versions if "/albums/" in k]
        self.assertTrue(keys and all(k.startswith(f"files/{self.sid}/teams/{self.tid}/albums/") for k in keys))

    def test_14_team_photo_needs_admin_approval(self):
        call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"photo": "https://sites.example/old.jpg"})
        photo = f"https://sites.example/uploads/{self.sid}/teams/{'a' * 8}-{'b' * 4}-{'c' * 4}-{'d' * 4}-{'e' * 12}.jpg"
        self.tables["Uploads"].put_item(Item={"site_id": self.sid, "upload_key": photo[len("https://sites.example/"):], "uploader": ERIN})
        status, team = call(self.teams, "PUT", user=ERIN, site_id=self.sid, team_id=self.tid, body={"photo": photo})
        self.assertEqual((status, team["photo"], team["photo_pending"]["src"]), (200, "https://sites.example/old.jpg", photo), team)
        # Their own upload only, and only the photo; not other teams.
        self.assertEqual(call(self.teams, "PUT", user=ERIN, site_id=self.sid, team_id=self.tid,
                              body={"photo": photo.replace("aaaa", "ffff")})[0], 400)
        self.assertEqual(call(self.teams, "PUT", user=ERIN, site_id=self.sid, team_id=self.tid, body={"name": "x"})[0], 403)
        self.assertEqual(call(self.teams, "PUT", user=ERIN, site_id=self.sid, team_id=self.other["team_id"], body={"photo": photo})[0], 404)
        self.assertEqual(call(self.teams, "PUT", user=DAN, site_id=self.sid, team_id=self.tid, body={"photo": photo})[0], 404)
        # The Admin's task; approving makes it the team photo.
        e = event("GET", site_id=self.sid) | {"routeKey": "GET /sites/{site_id}/tasks"}
        tasks = json.loads(th.load_handler("tasks").handler(e, None)["body"])["tasks"]
        self.assertIn(("team_photo", self.tid), [(t["kind"], t["id"]) for t in tasks])
        self.assertEqual(call(self.teams, "PUT", user=BOB, site_id=self.sid, team_id=self.tid, body={"photo_review": "approve"})[0], 403)
        status, team = call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"photo_review": "approve"})
        self.assertEqual((status, team["photo"], "photo_pending" in team), (200, photo, False))
        self.assertEqual(call(self.teams, "PUT", site_id=self.sid, team_id=self.tid, body={"photo_review": "approve"})[0], 400)


# --- Parent (parent.md) -------------------------------------------------------


class ParentWorkflow(WorkflowTest):
    NEW = "new.parent@example.com"
    KIDS = [{"first_name": "Ava", "last_name": "New", "birth_date": "2015-04-02"}]

    def test_01_04_join_online_wait_for_approval_then_approved(self):
        sid, *_ = self.club()
        self.assertEqual(self.join(sid, "GET", self.NEW)[1]["open"], True)
        status, made = self.join(sid, "POST", self.NEW, body={"parent": {"name": "Nia New"}, "children": self.KIDS})
        self.assertEqual(status, 201, made)
        self.assertTrue(self.roles_of(self.NEW, sid)["family_pending"])
        status, approved = call(self.families, "PUT", site_id=sid, family_id=made["family_id"], body={"approval": "approved"})
        self.assertEqual((status, "approval" in approved), (200, False), approved)

    def test_05_08_register_then_accepted(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        status, reg = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"])
        self.assertEqual((status, reg["status"]), (201, "pending"), reg)
        SNS.sent.clear()
        self.assertEqual(self.decide(sid, reg["registration_id"], status="accepted")[1]["status"], "accepted")
        self.assertTrue(SNS.sent, "an acceptance email")

    def test_07_cart_is_kept_per_person(self):
        sid, *_ = self.club()
        status, cart = self.route("billing", "GET", "/sites/{site_id}/family/billing/cart", user=DAN, site_id=sid)
        self.assertEqual(status, 200, cart)

    def test_09_add_contacts_and_children(self):
        sid, *_ = self.family_club()
        fid = self.dan_family(sid)["family_id"]
        status, saved = call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid, body={
            "add_children": [{"first_name": "Lu", "last_name": "Lee", "birth_date": "2018-01-01"}],
            "add_contacts": [{"name": "Uncle Al", "relationship": "Other", "email": "al@example.com", "phone": "555"}]})
        self.assertEqual(status, 200, saved)
        self.assertIn("Uncle Al", [c["name"] for c in saved["contacts"]])
        self.assertEqual(saved["added_children"][0]["first_name"], "Lu")
        # A sign-in contact can't add people; only the original parent.
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=sid, family_id=fid,
                              body={"add_contacts": [{"name": "X"}]})[0], 403)

    def test_09_contact_limits_and_relationships(self):
        sid, *_ = self.family_club()
        fid = self.dan_family(sid)["family_id"]
        put = lambda body: call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid, body=body)[0]  # noqa: E731
        family = self.dan_family(sid)
        edits = [{} for _ in family["contacts"]]
        # From the pick list only.
        self.assertEqual(put({"contacts": edits, "add_contacts": [{"name": "Al", "relationship": "Uncle"}]}), 400)
        # One Spouse at most.
        self.assertEqual(put({"contacts": edits, "add_contacts": [{"name": "Pat", "relationship": "Spouse"}]}), 200)
        edits.append({})
        self.assertEqual(put({"contacts": edits, "family_revision": self.dan_family(sid).get("family_revision"),
                              "add_contacts": [{"name": "Lou", "relationship": "spouse"}]}), 400)

    def test_10_own_contact_details(self):
        sid, *_ = self.family_club()
        fid = self.dan_family(sid)["family_id"]
        status, _ = call(self.family, "PUT", user=DAN, site_id=sid, family_id=fid,
                         body={"parent": {"phone": "555-0001", "hide_contact": True}})
        self.assertEqual(status, 200)

    def test_11_contact_preferences(self):
        sid, *_ = self.family_club()
        self.assertEqual(self.route("contacts", "GET", "/sites/{site_id}/family/preferences", user=DAN, site_id=sid)[0], 200)

    def test_12_approve_an_under_13_childs_sign_in(self):
        sid, team, _, sam = self.family_club()
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 404)
        call(self.family, "PUT", user=DAN, site_id=sid, player_id=sam["player_id"], body={"sign_in_allowed": True})
        self.assertEqual(call(self.family, "GET", user=KID, site_id=sid)[0], 200)

    def test_13_season_schedule_and_children(self):
        sid, team, _, _ = self.family_club()
        call(self.schedule, "POST", body={"team_id": team["team_id"], "date": "2027-01-01", "opponent": "Hawks"}, site_id=sid)
        view = call(self.family, "GET", user=DAN, site_id=sid)[1]
        self.assertEqual([c["first_name"] for c in view["children"]], ["Sam"])
        self.assertTrue(view["schedule"])

    def test_14_take_a_volunteer_spot(self):
        sid, team, *_ = self.family_club()
        sheet = self.signup("POST", ERIN, sid, body={"team_id": team["team_id"], "title": "Snacks", "date": "2099-01-10",
                                                    "slots": [{"task": "Snacks", "needed": 2}]})[1]
        status, _ = self.signup("POST", DAN, sid, sheet_id=sheet["sheet_id"], slot_id=sheet["slots"][0]["slot_id"])
        self.assertEqual(status, 200)

    def test_15_statement(self):
        sid, *_ = self.family_club()
        self.assertEqual(self.bill("GET", DAN, sid, family=True)[0], 200)


# --- Alternate contact (alternate-contact.md) ---------------------------------


class AlternateContactWorkflow(WorkflowTest):
    """FRAN: Dan's family's sign-in contact (relationship Mother)."""

    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam = self.family_club()
        self.fid = self.dan_family(self.sid)["family_id"]

    def test_01_03_added_with_an_email_and_signs_in(self):
        self.assertEqual(self.roles_of(FRAN, self.sid)["family_roles"], ["parent"])

    def test_04_sees_the_family_and_children_read_only(self):
        view = call(self.family, "GET", user=FRAN, site_id=self.sid)[1]
        self.assertEqual([c["first_name"] for c in view["children"]], ["Sam"])
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=self.sid, player_id=self.sam["player_id"],
                              body={"phone": "1"})[0], 403)

    def test_05_schedule_and_team_messages(self):
        self.assertIsNotNone(self.team_view(FRAN, self.sid, self.team["team_id"]))

    def test_06_statement_only_for_spouse_mother_father(self):
        aunt = "aunt@example.com"
        contacts = self.dan_family(self.sid)["contacts"] + [{"name": "Aunt", "relationship": "Other", "email": aunt, "can_sign_in": True}]
        self.assertEqual(call(self.families, "PUT", site_id=self.sid, family_id=self.fid, body={"contacts": contacts})[0], 200)
        self.assertEqual(self.bill("GET", aunt, self.sid, family=True)[0], 404)
        self.assertEqual(self.bill("GET", FRAN, self.sid, family=True)[0], 200)  # Mother

    def test_no_files_for_alternate_contacts(self):
        f = th.HandlerTest.add_file(self, self.sid, self.sam["player_id"])
        self.assertEqual(th.HandlerTest.download(self, self.sid, self.sam["player_id"], f["file_id"], user=FRAN)[0], 404)
        self.assertEqual(th.HandlerTest.download(self, self.sid, self.sam["player_id"], f["file_id"], user=DAN)[0], 200)
        self.assertEqual(call(self.files, "GET", user=FRAN, site_id=self.sid, family_id=self.fid)[0], 404)

    def test_relationship_is_the_original_parents_to_set(self):
        # A contact can't change their own relationship (it decides the statement)...
        self.assertEqual(call(self.family, "PUT", user=FRAN, site_id=self.sid, family_id=self.fid,
                              body={"contacts": [{"relationship": "Spouse"}, {}]})[0], 403)
        # ...the original parent can, from the pick list.
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=self.sid, family_id=self.fid,
                              body={"contacts": [{"relationship": "Auntie"}, {}]})[0], 400)
        self.assertEqual(call(self.family, "PUT", user=DAN, site_id=self.sid, family_id=self.fid,
                              body={"contacts": [{"relationship": "grandparent"}, {}]})[0], 200)
        self.assertEqual(self.dan_family(self.sid)["contacts"][0]["relationship"], "Grandparent")
        self.assertEqual(self.bill("GET", FRAN, self.sid, family=True)[0], 404)  # no longer a Mother

    def test_07_08_own_details_and_hide_contact(self):
        status, _ = call(self.family, "PUT", user=FRAN, site_id=self.sid, family_id=self.fid,
                         body={"contacts": [{"phone": "555-0002", "hide_contact": True}, {}]})
        self.assertEqual(status, 200)

    def test_09_contact_preferences(self):
        self.assertEqual(self.route("contacts", "GET", "/sites/{site_id}/family/preferences", user=FRAN, site_id=self.sid)[0], 200)

    def test_10_remove_yourself(self):
        status, _ = call(self.family, "PUT", user=FRAN, site_id=self.sid, family_id=self.fid, body={"remove_contacts": [0]})
        self.assertEqual(status, 200)
        self.assertEqual(call(self.family, "GET", user=FRAN, site_id=self.sid)[0], 404)


# --- Player (player.md) -------------------------------------------------------


class PlayerWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, self.team, self.other, self.sam = self.family_club()  # Sam (KID) is 10
        self.tid = self.team["team_id"]

    def approve(self):
        call(self.family, "PUT", user=DAN, site_id=self.sid, player_id=self.sam["player_id"], body={"sign_in_allowed": True})

    def test_01_03_under_13_signs_in_once_a_parent_approves(self):
        self.assertEqual(call(self.family, "GET", user=KID, site_id=self.sid)[0], 404)
        self.approve()
        status, view = call(self.family, "GET", user=KID, site_id=self.sid)
        self.assertEqual((status, view["roles"]), (200, ["player"]))

    def test_04_my_profile(self):
        self.approve()
        status, saved = call(self.family, "PUT", user=KID, site_id=self.sid, player_id=self.sam["player_id"],
                             body={"phone": "1", "number": "00"})
        self.assertEqual((status, saved["number"]), (200, "00"))
        self.assertEqual(call(self.family, "PUT", user=KID, site_id=self.sid, player_id=self.sam["player_id"],
                              body={"sign_in_allowed": False})[0], 403)

    def test_05_schedule(self):
        self.approve()
        call(self.schedule, "POST", body={"team_id": self.tid, "date": "2027-01-01", "opponent": "Hawks"}, site_id=self.sid)
        self.assertTrue(call(self.family, "GET", user=KID, site_id=self.sid)[1]["schedule"])

    def test_06_announcements_read_only_under_13_too(self):
        self.approve()
        chans = {c["id"]: c["can_post"] for c in self.team_view(KID, self.sid, self.tid)["channels"]}
        self.assertEqual(chans, {"announcements": False})

    def test_07_players_group_where_the_team_has_it(self):
        self.approve()
        call(self.teams, "PUT", body={"players_group": True}, site_id=self.sid, team_id=self.tid)
        chans = {c["id"]: c["can_post"] for c in self.team_view(KID, self.sid, self.tid)["channels"]}
        self.assertEqual(chans, {"announcements": False, "players": True})

    def test_08_never_a_one_to_one_message(self):
        self.approve()
        self.assertEqual(self.team_view(KID, self.sid, self.tid)["people"], [])
        coach_people = self.team_view(BOB, self.sid, self.tid)["people"]
        self.assertNotIn("Player", {p["role"] for p in coach_people})


# --- Sponsor (sponsor.md) ----------------------------------------------------


class SponsorWorkflow(WorkflowTest):
    BUYER = "shop@example.com"

    def setUp(self):
        super().setUp()
        self.sid, *_ = self.family_club()
        e = event("PUT", site_id=self.sid, body={"levels": [
            {"name": "Banner", "price_cents": 50000, "event_limit": 1, "message_limit": 40,
             "start_date": "2026-01-01", "end_date": "2030-12-31"},
            {"name": "Friend of the Program"}]})  # no price: not for sale
        e["routeKey"] = "PUT /sites/{site_id}/sponsor-tiers"
        self.assertEqual(self.sponsors.handler(e, None)["statusCode"], 200)

    def mine(self, method="GET", user=None, sponsor_id=None, body=None, suffix=""):
        path = {"site_id": self.sid, **({"sponsor_id": sponsor_id} if sponsor_id else {})}
        e = event(method, user=user or self.BUYER, body=body, **path)
        e["routeKey"] = f"{method} /sites/{{site_id}}/sponsorship{'/{sponsor_id}' if sponsor_id else ''}{suffix}"
        result = self.sponsors.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def review(self, sponsor_id, part, decision="approve", user=ALICE, **extra):
        return call(self.sponsors, "PUT", user=user, site_id=self.sid, sponsor_id=sponsor_id,
                    body={"review": {"part": part, "decision": decision, **extra}})

    def buy(self, business="Corner Shop"):
        level = next(lv for lv in self.give("GET", self.BUYER, self.sid)[1]["sponsorships"] if lv["name"] == "Banner")
        status, checkout = self.give("POST", self.BUYER, self.sid, body={"gift": "sponsor", "level_id": level["level_id"], "business": business})
        self.assertEqual((status, checkout["amount_cents"]), (201, 50000), checkout)
        status, paid = self.give("POST", self.BUYER, self.sid, checkout["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        self.assertEqual((status, paid["status"]), (200, "paid"), paid)
        return self.mine()[1]["sponsorships"][0]

    def test_01_needs_a_login(self):
        e = event("POST", user=None, site_id=self.sid, body={"gift": "sponsor"})
        e["routeKey"] = "POST /sites/{site_id}/give/checkout"
        self.assertEqual(self.billing.handler(e, None)["statusCode"], 401)
        e = event("GET", user=None, site_id=self.sid)
        e["routeKey"] = "GET /sites/{site_id}/sponsorship"
        self.assertEqual(self.sponsors.handler(e, None)["statusCode"], 401)

    def test_02_pick_a_level(self):
        levels = self.give("GET", self.BUYER, self.sid)[1]["sponsorships"]
        self.assertEqual([lv["name"] for lv in levels], ["Banner"])  # only levels with a price
        status, body = self.give("POST", self.BUYER, self.sid, body={"gift": "sponsor", "level_id": "nope", "business": "X"})
        self.assertEqual(status, 400, body)

    def test_03_pay_with_receipt(self):
        SNS.sent.clear()
        mine = self.buy()
        self.assertIn("Next: add your logo", SNS.sent[-1]["message"])
        self.assertEqual((mine["name"], mine["approved"], mine["paid"][0]["amount_cents"]), ("Corner Shop", False, 50000))
        clubs = call(self.sites, "GET", user=self.BUYER)[1]
        self.assertEqual(next(c for c in clubs if c["site_id"] == self.sid)["family_roles"], ["sponsor"])

    def test_04_logo_and_link_need_approval(self):
        mine = self.buy()
        rows = self.tables["Sponsors"].items
        row = next(r for r in rows.values() if r.get("owner_email") == self.BUYER)
        self.assertEqual(row["approval"], "pending")
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"website": "corner.example"})[0], 400)
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"logo": "https://evil.example/x.png"})[0], 400)
        status, sent = self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"website": "https://corner.example"})
        self.assertEqual((status, sent["listing_pending"]["website"]), (200, "https://corner.example"))
        self.assertEqual(self.review(mine["sponsor_id"], "listing")[0], 200)
        row = next(r for r in rows.values() if r.get("owner_email") == self.BUYER)
        self.assertNotIn("approval", row)
        self.assertEqual(row["website"], "https://corner.example")
        # A change waits again; the approved link stays until then.
        self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"website": "https://new.example"})
        row = next(r for r in rows.values() if r.get("owner_email") == self.BUYER)
        self.assertEqual((row["website"], row["listing_pending"]["website"]), ("https://corner.example", "https://new.example"))

    def test_05_message_within_limit(self):
        mine = self.buy()
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"message": "x" * 41})[0], 400)
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"message": "Proud to support the club"})[0], 200)

    def test_06_events_within_limit(self):
        mine = self.buy()
        post = lambda d: self.mine("POST", sponsor_id=mine["sponsor_id"], body={"title": "Shop night", "date": d}, suffix="/events")  # noqa: E731
        self.assertEqual(post("2031-02-01")[0], 400)  # outside the sponsorship
        self.assertEqual(post("2027-02-01")[0], 201)
        self.assertEqual(post("2027-03-01")[0], 400)  # the level allows 1

    def test_07_admin_approves(self):
        mine = self.buy()
        self.mine("POST", sponsor_id=mine["sponsor_id"], body={"title": "Shop night", "date": "2027-02-01"}, suffix="/events")
        tasks = call(th.load_handler("tasks"), "GET", user=ALICE, site_id=self.sid)[1]["tasks"]
        parts = sorted(t["part"] for t in tasks if t["kind"] == "sponsor_review")
        self.assertEqual(parts, ["event", "listing"])
        event_id = self.mine()[1]["sponsorships"][0]["events"][0]["event_id"]
        self.assertEqual(self.review(mine["sponsor_id"], "event", user=BOB, event_id=event_id)[0], 403)  # a coach
        self.assertEqual(self.review(mine["sponsor_id"], "event", event_id=event_id)[0], 200)
        games = [g for g in self.tables["Schedule"].items.values() if g.get("sponsor_id") == mine["sponsor_id"]]
        self.assertEqual([(g["kind"], g["team_id"], g["title"]) for g in games], [("event", "", "Shop night")])
        self.assertEqual(self.review(mine["sponsor_id"], "listing", "reject", reason="Logo missing")[0], 200)
        self.assertEqual(self.mine()[1]["sponsorships"][0]["listing_rejected"]["reason"], "Logo missing")

    def test_08_posts_are_final(self):
        mine = self.buy()
        self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"message": "First"})
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"message": "Swapped"})[0], 409)
        self.review(mine["sponsor_id"], "message", "reject")
        self.assertEqual(self.mine("PUT", sponsor_id=mine["sponsor_id"], body={"message": "Again"})[0], 200)  # a new post
        self.assertEqual(self.mine("DELETE", sponsor_id=mine["sponsor_id"])[0], 400)  # no such route

    def test_09_approved_posts_show(self):
        def on_site():
            site = self.publish.db.sites.get_item(Key={"site_id": self.sid})["Item"]
            return [s["name"] for s in self.publish._club_data(site)["sponsors"]]
        mine = self.buy()
        self.assertEqual(on_site(), [])  # waiting: not on the website
        self.review(mine["sponsor_id"], "listing")
        self.assertEqual(on_site(), ["Corner Shop"])

    def test_sees_only_their_own(self):
        mine = self.buy()
        self.assertEqual(self.mine(user=STRANGER)[1]["sponsorships"], [])
        self.assertEqual(self.mine("PUT", user=STRANGER, sponsor_id=mine["sponsor_id"], body={"message": "Hi"})[0], 404)
        self.assertEqual(call(self.sites, "GET", user=self.BUYER, site_id=self.sid)[0], 404)  # no club data


# --- Supporter (supporter.md) -------------------------------------------------


class SupporterWorkflow(WorkflowTest):
    def setUp(self):
        super().setUp()
        self.sid, *_ = self.family_club()
        shirt = {"name": "Team shirt", "price_cents": 2500, "on": "on"}
        call(self.sites, "PUT", site_id=self.sid, body={"info": {"store": [shirt], "nonprofit": "on", "ein": "12-3456789"}})

    def test_01_needs_a_verified_login(self):
        e = event("GET", user=STRANGER, verified="false", site_id=self.sid)
        e["routeKey"] = "GET /sites/{site_id}/give"
        self.assertEqual(self.billing.handler(e, None)["statusCode"], 401)
        e = event("GET", user=None, site_id=self.sid)
        e["routeKey"] = "GET /sites/{site_id}/give"
        self.assertEqual(self.billing.handler(e, None)["statusCode"], 401)

    def test_02_05_donate_with_a_receipt(self):
        status, gift = self.give("POST", STRANGER, self.sid, body={"gift": "donation", "amount_cents": 5000, "name": "A Fan"})
        self.assertEqual(status, 201, gift)
        SNS.sent.clear()
        status, paid = self.give("POST", STRANGER, self.sid, gift["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        self.assertEqual((status, paid["status"]), (200, "paid"), paid)
        self.assertIn("EIN 12-3456789", SNS.sent[-1]["message"])

    def test_03_buy_store_items(self):
        item = self.give("GET", STRANGER, self.sid)[1]["store"][0]
        status, order = self.give("POST", STRANGER, self.sid, body={"gift": "store", "items": [{"item_id": item["item_id"], "quantity": 2}]})
        self.assertEqual((status, order["amount_cents"]), (201, 5000), order)

    def test_disabled_emails_cannot_pay(self):
        self.set_access(self.sid, STRANGER, True)
        status, _ = self.give("POST", STRANGER, self.sid, body={"gift": "donation", "amount_cents": 5000})
        self.assertIn(status, (403, 404))

    def test_04_buy_a_sponsorship(self):
        """Becoming a Sponsor: SponsorWorkflow.test_03."""
        self.assertIn("sponsorships", self.give("GET", STRANGER, self.sid)[1])


# --- Visitor (visitor.md) -----------------------------------------------------


class VisitorWorkflow(WorkflowTest):
    def test_01_browse_the_published_site(self):
        sid, _ = self.create_club()
        self.assertEqual(call(self.publish, "POST", site_id=sid)[0], 200)
        self.assertTrue(any(k.startswith("my-club/") and k.endswith("index.html") for k in self.s3.objects))

    def test_02_paying_or_registering_needs_a_login(self):
        sid, *_ = self.family_club()
        for route, handler in (("GET /sites/{site_id}/give", self.billing),
                               ("POST /sites/{site_id}/give/checkout", self.billing),
                               ("GET /sites/{site_id}/family/join", self.family)):
            e = event(route.split()[0], user=None, body={"gift": "donation", "amount_cents": 5000}, site_id=sid)
            e["routeKey"] = route
            self.assertEqual(handler.handler(e, None)["statusCode"], 401, route)

    def test_03_once_signed_in_they_can_join(self):
        sid, *_ = self.club()
        self.assertEqual(self.join(sid, "GET", STRANGER)[1]["open"], True)


if __name__ == "__main__":
    unittest.main()
