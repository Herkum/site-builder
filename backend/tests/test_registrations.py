"""Registration (registrations Lambda): programs, parents' registrations,
and accepting children onto teams. Same in-memory fakes as test_handlers."""

import json
import sys
import unittest
from datetime import datetime, timezone

import test_handlers as th
from test_handlers import ALICE, BOB, DAN, FRAN, event


class RegistrationTest(unittest.TestCase):
    # Borrowed so HandlerTest's own tests don't run twice.
    setUp = th.HandlerTest.setUp
    create_club = th.HandlerTest.create_club
    add_staff = th.HandlerTest.add_staff
    add_family = th.HandlerTest.add_family
    family_club = th.HandlerTest.family_club
    set_access = th.HandlerTest.set_access

    def call(self, method, route, user=ALICE, body=None, **path):
        e = event(method, user=user, body=body, **path)
        e["routeKey"] = f"{method} {route}"
        result = self.registrations.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def program(self, sid, user=ALICE, **fields):
        return self.call("POST", "/sites/{site_id}/programs", user=user, body=fields, site_id=sid)

    def register(self, sid, user=DAN, **body):
        return self.call("POST", "/sites/{site_id}/family/registrations", user=user, body=body, site_id=sid)

    def decide(self, sid, rid, **body):
        return self.call("PUT", "/sites/{site_id}/registrations/{registration_id}", body=body, site_id=sid,
                         registration_id=rid)

    def club(self):
        """family_club plus an open Spring program ($150 + $90/month for 4
        months): U12 (Sam's team, room for 2, its own $900), U14 ($1,050, free
        monthly), and a clinic on no team (the program's fees)."""
        self.registrations = th.load_handler("registrations")
        sid, team, other, sam = self.family_club()
        status, program = self.program(sid, name="Spring 2027", status="open", fee_cents=15000, monthly_cents="9000",
                                       months=4, divisions=[
            {"name": "U12", "team_id": team["team_id"], "fee_cents": 90000, "capacity": 2},
            {"name": "U14", "team_id": other["team_id"], "fee_cents": "105000", "monthly_cents": 0},
            {"name": "Clinic", "fee_cents": "", "schedule": "Sat 9-10 AM"},
        ])
        self.assertEqual(status, 201, program)
        u12, u14, clinic = (d["division_id"] for d in program["divisions"])
        return sid, team, other, sam, program, u12, u14, clinic

    def test_admins_manage_programs(self):
        self.registrations = th.load_handler("registrations")
        sid, team, other, _ = self.family_club()
        self.assertEqual(self.program(sid, user=BOB, name="X")[0], 403)
        bad = [
            {"name": ""},
            {"name": "X", "status": "live"},
            {"name": "X", "season_id": "nope"},
            {"name": "X", "registration_opens": "2027-02-01", "registration_closes": "2027-01-01"},
            {"name": "X", "divisions": [{"name": ""}]},
            {"name": "X", "divisions": [{"name": "A", "team_id": "nope"}]},
            {"name": "X", "divisions": [{"name": "A", "fee_cents": -1}]},
            {"name": "X", "divisions": [{"name": "A", "fee_cents": 12.5}]},
            {"name": "X", "divisions": [{"name": "A", "capacity": True}]},
            {"name": "X", "fee_cents": "12.50"},
            {"name": "X", "monthly_cents": -5},
            {"name": "X", "months": 25},
            {"name": "X", "divisions": [{"name": str(i)} for i in range(21)]},
        ]
        for body in bad:
            self.assertEqual(self.program(sid, **body)[0], 400, body)
        status, program = self.program(sid, name="Fall", divisions=[{"name": "U12", "team_id": team["team_id"]}])
        self.assertEqual((status, program["status"], program["fee_cents"], program["monthly_cents"], program["months"]),
                         (201, "draft", 0, 0, 0))
        self.assertNotIn("fee_cents", program["divisions"][0])  # uses the program's
        # Editing keeps division ids; club GET carries programs to admins only.
        division = dict(program["divisions"][0], fee_cents=5000)
        status, program = self.call("PUT", "/sites/{site_id}/programs/{program_id}", site_id=sid,
                                    program_id=program["program_id"], body={"divisions": [division, {"name": "U14"}]})
        self.assertEqual((status, program["divisions"][0]["division_id"], program["divisions"][0]["fee_cents"]),
                         (200, division["division_id"], 5000))
        self.assertEqual(len(th.call(self.sites, "GET", site_id=sid)[1]["programs"]), 1)
        self.assertEqual(th.call(self.sites, "GET", user=BOB, site_id=sid)[1]["programs"], [])
        status, _ = self.call("DELETE", "/sites/{site_id}/programs/{program_id}", site_id=sid,
                              program_id=program["program_id"])
        self.assertEqual(status, 204)

    def test_parents_see_open_programs_and_register(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.program(sid, name="Hidden draft")
        self.program(sid, name="Not yet", status="open", registration_opens="2999-01-01")
        status, view = self.call("GET", "/sites/{site_id}/family/registrations", user=DAN, site_id=sid)
        self.assertEqual(status, 200, view)
        self.assertEqual(sorted((p["name"], p["state"]) for p in view["programs"]),
                         [("Not yet", "upcoming"), ("Spring 2027", "open")])
        self.assertEqual([c["first_name"] for c in view["children"]], ["Sam"])
        # Strangers and staff without a family get nothing.
        self.assertEqual(self.call("GET", "/sites/{site_id}/family/registrations", user=BOB, site_id=sid)[0], 404)

        status, reg = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"],
                                    note="Plays up a year")
        self.assertEqual((status, reg["status"], reg["fee_cents"], reg["monthly_cents"], reg["months"], reg["paid"]),
                         (201, "pending", 105000, 0, 4, False), reg)
        spring = next(p for p in view["programs"] if p["name"] == "Spring 2027")
        self.assertEqual([(d["fee_cents"], d["monthly_cents"]) for d in spring["divisions"]],
                         [(90000, 9000), (105000, 0), (15000, 9000)])
        self.assertEqual(self.register(sid, program_id=program["program_id"], division_id=u14,
                                       player_id=sam["player_id"])[0], 400)  # once per division
        status, second = self.register(sid, program_id=program["program_id"], division_id=u12, player_id=sam["player_id"])
        self.assertEqual(status, 201, second)  # another division of the same program
        not_yet = next(p for p in view["programs"] if p["name"] == "Not yet")
        self.assertEqual(self.register(sid, program_id=not_yet["program_id"], division_id=u12,
                                       player_id=sam["player_id"])[0], 400)
        jo = next(p for p in self.tables["Players"].items.values() if p["first_name"] == "Jo")
        self.assertEqual(self.register(sid, program_id=program["program_id"], division_id=u12,
                                       player_id=jo["player_id"])[0], 400)  # not Dan's child
        # A new child joins the family on no team; FRAN (a sign-in contact) may register too.
        self.assertEqual(self.register(sid, user=FRAN, program_id=program["program_id"], division_id=clinic,
                                       child={"first_name": "Ava"})[0], 400)  # birth date needed
        status, ava = self.register(sid, user=FRAN, program_id=program["program_id"], division_id=clinic,
                                    child={"first_name": "Ava", "last_name": "Lee", "birth_date": "2018-03-02"})
        self.assertEqual((status, ava["fee_cents"], ava["monthly_cents"]), (201, 15000, 9000), ava)
        row = self.tables["Players"].items[(sid, ava["player_id"])]
        self.assertEqual((row["team_id"], row["first_name"]), ("", "Ava"))
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        self.assertEqual(dan["player_ids"], [sam["player_id"], ava["player_id"]])
        # Withdraw while pending; admins' notes stay private.
        status, out = self.call("PUT", "/sites/{site_id}/family/registrations/{registration_id}", user=DAN, site_id=sid,
                                registration_id=ava["registration_id"], body={"status": "withdrawn"})
        self.assertEqual((status, out["status"], "admin_note" in out), (200, "withdrawn", False))

    def test_accepting_places_children_on_teams(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        pid = program["program_id"]
        rid = self.register(sid, program_id=pid, division_id=u14, player_id=sam["player_id"])[1]["registration_id"]
        self.assertEqual(self.decide(sid, rid, status="approved")[0], 400)
        self.assertEqual(th.call(self.sites, "GET", user=BOB, site_id=sid)[1]["registrations"], [])
        # Sam plays U12, so accepting into U14 adds a U14 row the family links.
        status, reg = self.decide(sid, rid, status="accepted", paid=True, admin_note="Paid by check")
        self.assertEqual((status, reg["status"], reg["paid"], reg["paid_by"]), (200, "accepted", True, ALICE), reg)
        new = self.tables["Players"].items[(sid, reg["roster_player_id"])]
        self.assertEqual((new["team_id"], new["first_name"], new["birth_date"], new["email"]),
                         (other["team_id"], "Sam", "2016-05-01", sam["email"]))
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        self.assertIn(new["player_id"], dan["player_ids"])
        self.assertTrue(self.lambda_client.invocations)  # roster changed: refresh
        self.assertEqual(self.call("PUT", "/sites/{site_id}/family/registrations/{registration_id}", user=DAN,
                                   site_id=sid, registration_id=rid, body={"status": "withdrawn"})[0], 400)
        # Stale writes conflict; unpaying clears who marked it.
        self.assertEqual(self.decide(sid, rid, paid=False, revision="old")[0], 409)
        self.assertEqual(self.decide(sid, rid, paid=False)[1]["paid_by"], "")

        # A new child (no team) accepted into U12 moves onto the team.
        ava = self.register(sid, program_id=pid, division_id=u12,
                            child={"first_name": "Ava", "last_name": "Lee", "birth_date": "2018-03-02"})[1]
        reg = self.decide(sid, ava["registration_id"], status="accepted")[1]
        self.assertEqual((reg["roster_player_id"], self.tables["Players"].items[(sid, ava["player_id"])]["team_id"]),
                         (ava["player_id"], team["team_id"]))
        # Capacity: U12 holds 2. Jo's family fills it; the next waits.
        erin_family = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"].lower() == th.ERIN.lower())
        jo_id = erin_family["player_ids"][0]
        jo = self.register(sid, user=th.ERIN, program_id=pid, division_id=u12, player_id=jo_id)[1]
        self.assertEqual(self.decide(sid, jo["registration_id"], status="accepted")[1]["roster_player_id"], jo_id)
        # Admins register for a family too; a move into a full division is refused.
        x = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "x@y.com")
        status, extra = self.call("POST", "/sites/{site_id}/registrations", site_id=sid, body={
            "family_id": x["family_id"], "program_id": pid, "division_id": clinic, "player_id": x["player_ids"][0]})
        self.assertEqual((status, extra["status"]), (201, "pending"))
        self.assertEqual(self.decide(sid, extra["registration_id"], division_id=u12, status="accepted")[0], 400)
        status, waiting = self.register(sid, program_id=pid, division_id=u12,
                                        child={"first_name": "Max", "last_name": "Lee", "birth_date": "2017-01-01"})
        self.assertEqual((status, waiting["status"]), (201, "waitlisted"))
        # Divisions and programs with registrations stay.
        status, _ = self.call("PUT", "/sites/{site_id}/programs/{program_id}", site_id=sid, program_id=pid,
                              body={"divisions": [d for d in program["divisions"] if d["division_id"] != u12]})
        self.assertEqual(status, 400)
        self.assertEqual(self.call("DELETE", "/sites/{site_id}/programs/{program_id}", site_id=sid, program_id=pid)[0], 400)
        self.assertEqual(len(th.call(self.sites, "GET", site_id=sid)[1]["registrations"]), 5)

    def test_program_capacity_schedule_and_teams(self):
        """A program's own capacity and schedule, and the team staff pick for
        an accepted child (`team_id`)."""
        self.registrations = th.load_handler("registrations")
        sid, team, other, sam = self.family_club()
        self.assertEqual(self.program(sid, name="X", capacity=-1)[0], 400)
        status, program = self.program(sid, name="Fall", status="open", capacity=1, schedule="Mon & Wed",
                                       divisions=[{"name": "14U"}, {"name": "16U"}])
        self.assertEqual((status, program["capacity"], program["schedule"]), (201, 1, "Mon & Wed"))
        d14, d16 = (d["division_id"] for d in program["divisions"])
        pid = program["program_id"]
        full = lambda: [d["full"] for d in self.call("GET", "/sites/{site_id}/family/registrations", user=DAN,  # noqa: E731
                                                     site_id=sid)[1]["programs"][0]["divisions"]]
        self.assertEqual(full(), [False, False])
        first = self.register(sid, program_id=pid, division_id=d16, player_id=sam["player_id"])[1]["registration_id"]
        self.assertEqual(self.decide(sid, first, status="accepted", team_id="nope")[0], 400)
        reg = self.decide(sid, first, status="accepted", team_id=other["team_id"])[1]
        self.assertEqual(self.tables["Players"].items[(sid, reg["roster_player_id"])]["team_id"], other["team_id"])
        # One spot over both divisions: now the program is full.
        self.assertEqual(full(), [True, True])
        ava = self.register(sid, program_id=pid, division_id=d14,
                            child={"first_name": "Ava", "last_name": "Lee", "birth_date": "2014-03-02"})[1]
        self.assertEqual(ava["status"], "waitlisted")
        status, error = self.decide(sid, ava["registration_id"], status="accepted")
        self.assertEqual((status, "Fall is full (1 of 1)" in error["error"]), (400, True), error)
        self.assertEqual(self.call("PUT", "/sites/{site_id}/programs/{program_id}", site_id=sid, program_id=pid, body={"capacity": 0})[0], 200)
        self.assertEqual(self.decide(sid, ava["registration_id"], status="accepted", team_id="")[1]["roster_player_id"], "")

    def test_accounting_saves_an_older_programs_form(self):
        """Settings an older program lacks, sent as their defaults, aren't a change."""
        sid, team, other, sam, program, *_ = self.club()
        self.add_staff(sid, th.CAROL, "accounting")
        body = dict(capacity=0, schedule="", divisions=program["divisions"], fee_cents=20000)
        put = lambda b: self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=th.CAROL, site_id=sid,  # noqa: E731
                                  program_id=program["program_id"], body=b)
        self.assertEqual(put(body)[0], 200)
        self.assertEqual(put({**body, "capacity": 5})[0], 403)

    def test_accounting_sets_fees_only_in_registration(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.add_staff(sid, th.CAROL, "accounting")
        pid = program["program_id"]
        as_carol = lambda rid, **body: self.call("PUT", "/sites/{site_id}/registrations/{registration_id}",  # noqa: E731
                                                 user=th.CAROL, body=body, site_id=sid, registration_id=rid)
        put_program = lambda **body: self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=th.CAROL,  # noqa: E731
                                               site_id=sid, program_id=pid, body=body)
        # Reads the club's registrations, programs and families.
        rid = self.register(sid, program_id=pid, division_id=u14, player_id=sam["player_id"])[1]["registration_id"]
        club = th.call(self.sites, "GET", user=th.CAROL, site_id=sid)[1]
        self.assertEqual((len(club["registrations"]), len(club["programs"]), len(club["families"]) > 0), (1, 1, True))
        self.assertEqual(club["blocks"], [])
        # Fees: the program's, a division's, a registration's.
        divisions = [dict(d, fee_cents=12345) if d["division_id"] == u12 else d for d in program["divisions"]]
        status, saved = put_program(fee_cents=20000, divisions=divisions)
        self.assertEqual((status, saved["fee_cents"]), (200, 20000), saved)
        self.assertEqual(next(d for d in saved["divisions"] if d["division_id"] == u12)["fee_cents"], 12345)
        status, reg = as_carol(rid, fee_cents=80000, status="pending", admin_note="", division_id=u14)  # unchanged rest is fine
        self.assertEqual((status, reg["fee_cents"]), (200, 80000), reg)
        # Nothing else in Registration: Club Managers' (and admins').
        self.assertEqual(self.program(sid, user=th.CAROL, name="Summer camp")[0], 403)
        self.assertEqual(put_program(name="Renamed")[0], 403)
        self.assertEqual(put_program(status="closed")[0], 403)
        self.assertEqual(put_program(divisions=program["divisions"][:1] + [dict(program["divisions"][1], capacity=3)] + program["divisions"][2:])[0], 403)
        self.assertEqual(self.call("DELETE", "/sites/{site_id}/programs/{program_id}", user=th.CAROL, site_id=sid, program_id=pid)[0], 403)
        self.assertEqual(th.call(self.seasons, "POST", user=th.CAROL, site_id=sid,
                                 body={"name": "Fall", "start_date": "2027-09-01", "end_date": "2027-11-30"})[0], 403)
        rosters = dict(self.tables["Players"].items)
        for body in ({"status": "accepted"}, {"status": "waitlisted"}, {"status": "declined"}, {"admin_note": "Check #12"},
                     {"division_id": clinic}):
            status, error = as_carol(rid, **body)
            self.assertEqual((status, "fees only" in error.get("error", "")), (403, True), body)
        self.assertEqual(self.tables["Players"].items, rosters)
        self.assertEqual(self.call("DELETE", "/sites/{site_id}/registrations/{registration_id}", user=th.CAROL,
                                   site_id=sid, registration_id=rid)[0], 403)
        self.assertEqual(self.call("POST", "/sites/{site_id}/registrations", user=th.CAROL, site_id=sid,
                                   body={"family_id": "x"})[0], 403)
        # Nothing else of an admin's.
        self.assertEqual(th.call(self.teams, "PUT", user=th.CAROL, body={"name": "x"}, site_id=sid, team_id=team["team_id"])[0], 403)
        self.assertEqual(th.call(self.families, "POST", user=th.CAROL, body={"parent": {"email": "z@z.com"}}, site_id=sid)[0], 403)
        self.assertEqual(th.call(self.sites, "GET", user=th.CAROL)[1][0]["roles"], ["accounting"])

    def test_accepting_posts_the_fee_to_billing(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.billing = th.load_handler("billing")
        pid = program["program_id"]
        ledger = lambda: [e for e in self.tables["Ledger"].items.values()]  # noqa: E731
        rid = self.register(sid, program_id=pid, division_id=u14, player_id=sam["player_id"])[1]["registration_id"]
        self.assertEqual(ledger(), [])  # nothing until accepted
        reg = self.decide(sid, rid, status="accepted")[1]
        [charge] = ledger()
        self.assertEqual((charge["kind"], charge["amount_cents"], charge["registration_id"], charge["player_id"], charge["family_id"]),
                         ("charge", 105000, rid, reg["roster_player_id"], reg["family_id"]))
        self.assertEqual(charge["description"], "Spring 2027 · U14 registration")
        # Saving again doesn't bill twice; the fee can't change under it.
        self.decide(sid, rid, admin_note="x")
        self.assertEqual(len(ledger()), 1)
        status, body = self.decide(sid, rid, fee_cents=1)
        self.assertEqual((status, "Billing" in body["error"]), (400, True))
        # Moving an accepted child voids the old charge and bills the new fee.
        status, moved = self.decide(sid, rid, division_id=clinic, status="accepted")
        self.assertEqual(status, 200, moved)
        live = [e for e in ledger() if not e.get("voided_at")]
        voided = [e for e in ledger() if e.get("voided_at")]
        self.assertEqual(([e["amount_cents"] for e in live], [e["amount_cents"] for e in voided]), ([15000], [105000]))
        self.assertIn("Moved to Clinic", voided[0]["void_reason"])
        # Billing shows it to staff (with its status) and the family.
        th.call(self.staff, "POST", body={"email": th.CAROL, "roles": ["accounting"]}, site_id=sid)
        e = event("GET", user=th.CAROL, site_id=sid)
        e["routeKey"] = "GET /sites/{site_id}/billing"
        view = json.loads(self.billing.handler(e, None)["body"])
        [row] = [x for x in view["entries"] if x.get("registration_id") == rid and not x.get("voided_at")]
        self.assertEqual(row["status"], "due")
        # A free division posts nothing; declining later leaves the charge.
        jo = self.register(sid, user=th.ERIN, program_id=pid, division_id=u14,
                           player_id=next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == th.ERIN)["player_ids"][0])[1]
        self.assertEqual(self.decide(sid, jo["registration_id"], status="accepted", fee_cents=0)[0], 200)
        self.assertFalse(any(x.get("registration_id") == jo["registration_id"] for x in ledger()))
        self.decide(sid, rid, status="declined")
        self.assertEqual(len([x for x in ledger() if not x.get("voided_at")]), 1)

    def test_invite_only_programs(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        pid = program["program_id"]
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"].lower() == th.DAN.lower())
        erin_family = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"].lower() == th.ERIN.lower())
        visible = lambda user: [p["program_id"] for p in self.call("GET", "/sites/{site_id}/family/registrations", user=user,  # noqa: E731
                                                                     site_id=sid)[1]["programs"]]
        self.assertIn(pid, visible(th.ERIN))
        self.assertEqual(self.program(sid, name="Bad", invite_only=True, invited_families=["nope"])[0], 400)
        th.SNS.sent.clear()
        status, saved = self.call("PUT", "/sites/{site_id}/programs/{program_id}", body={"invite_only": True,
                                  "invited_families": [dan["family_id"]]}, site_id=sid, program_id=pid)
        self.assertEqual(status, 200, saved)
        self.assertTrue(any("invited to register" in m["subject"] for m in th.SNS.sent))
        self.assertIn(pid, visible(th.DAN))
        self.assertNotIn(pid, visible(th.ERIN))
        jo = erin_family["player_ids"][0]
        status, body = self.register(sid, user=th.ERIN, program_id=pid, division_id=clinic, player_id=jo)
        self.assertEqual((status, "invitation" in body["error"]), (400, True))
        # Inviting a team lets in families with a child on it; never public.
        jo_team = self.tables["Players"].items[(sid, jo)].get("team_id")
        if jo_team:
            self.call("PUT", "/sites/{site_id}/programs/{program_id}", body={"invited_teams": [jo_team]}, site_id=sid, program_id=pid)
            self.assertIn(pid, visible(th.ERIN))
        site = self.tables["Sites"].items[(sid,)]
        self.assertFalse(any(p["program_id"] == pid for p in sys.modules["common"].public_programs(
            [self.tables["Programs"].items[(sid, pid)]], [])))
        self.assertEqual(site["site_id"], sid)

    def test_monthly_fees_bill_on_the_first_of_each_month(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        r = self.registrations
        months = lambda reg, season, now: r._months_due(reg, season, now)  # noqa: E731
        self.assertEqual(months({"accepted_at": "2027-01-20", "months": 4}, None, "2027-03"), ["2027-01", "2027-02", "2027-03"])
        self.assertEqual(months({"accepted_at": "2027-01-20", "months": 2}, None, "2027-06"), ["2027-01", "2027-02"])
        self.assertEqual(months({"accepted_at": "2026-10-02", "months": 0}, {"start_date": "2026-09-01", "end_date": "2027-02-28"}, "2027-05"),
                         ["2027-01", "2027-02"])  # not before automatic billing began; stops at the season's end
        self.assertEqual(months({"accepted_at": "2027-01-05", "months": 3}, {"start_date": "2027-03-01"}, "2027-03"), ["2027-03"])
        self.assertEqual(months({"accepted_at": "2027-11-05", "months": 2}, None, "2027-12"), ["2027-11", "2027-12"])
        # Accepting records the day; the daily run bills each month once.
        rid = self.register(sid, program_id=program["program_id"], division_id=clinic, player_id=sam["player_id"])[1]["registration_id"]
        reg = self.decide(sid, rid, status="accepted")[1]
        self.assertTrue(reg["accepted_at"])
        self.tables["Registrations"].items[(sid, rid)]["accepted_at"] = "2027-01-20"
        r.club_today = lambda site: "2027-03-05"
        self.assertEqual(r.handler({"monthly_fees": True}, None), {"billed": 3})
        self.assertEqual(r.handler({"monthly_fees": True}, None), {"billed": 0})  # never twice
        monthly = sorted((e for e in self.tables["Ledger"].items.values() if e.get("monthly_registration_id") == rid),
                         key=lambda e: e["month"])
        self.assertEqual([(e["date"], e["amount_cents"]) for e in monthly], [("2027-01-20", 9000), ("2027-02-01", 9000), ("2027-03-01", 9000)])
        self.assertEqual(monthly[1]["description"], "Spring 2027 · Clinic monthly fee (February 2027)")
        self.assertFalse(any("registration_id" in e for e in monthly))  # not mistaken for the registration fee
        # Withdrawn or declined: no more months.
        self.decide(sid, rid, status="declined")
        r.club_today = lambda site: "2027-04-02"
        self.assertEqual(r.handler({"monthly_fees": True}, None), {"billed": 0})

    def test_payment_terms_date_the_fees(self):
        """The club's terms (Billing): due and received-by days on registration
        and monthly fees, in the parents' view and the family's email."""
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        r, billing = self.registrations, th.load_handler("billing")
        site = lambda: self.tables["Sites"].items[(sid,)]  # noqa: E731
        save = lambda **b: billing._save_settings(site(), th.CAROL, b)  # noqa: E731
        self.assertEqual(billing._settings(site())["due_day"], 1)
        for bad in ({"due_day": 0}, {"due_day": 29}, {"received_day": "x"}, {"due_day": 10, "received_day": 5}, {"fee_days": 61}):
            self.assertEqual(save(**bad)["statusCode"], 400, bad)
        self.assertEqual(save(due_day=5, received_day=15, fee_days=14, overdue_reminders="on")["statusCode"], 200)
        self.assertEqual(save(overdue_reminders="on", every_days=7)["statusCode"], 200)  # an older editor keeps the terms
        terms = {"due_day": 5, "received_day": 15, "fee_days": 14}
        view = self.call("GET", "/sites/{site_id}/family/registrations", user=DAN, site_id=sid)[1]
        self.assertEqual({k: int(v) for k, v in view["terms"].items()}, terms)
        sent = []
        r.send_email = lambda to, subject, body, **_k: sent.append(body)
        r.club_today = lambda _site: "2027-01-20"
        rid = self.register(sid, program_id=program["program_id"], division_id=clinic, player_id=sam["player_id"])[1]["registration_id"]
        self.assertIn("due when the club accepts; the club must receive it within 14 days of accepting", sent[-1])
        self.assertIn("due on the 5th of each month; the club must receive it by the 15th", sent[-1])
        self.decide(sid, rid, status="accepted")
        entries = self.tables["Ledger"].items.values()
        fee = next(e for e in entries if e.get("registration_id") == rid)
        self.assertEqual((fee["date"], fee["due_date"], fee["program_id"]), ("2027-01-20", "2027-02-03", program["program_id"]))
        # Accepted after the due day: the first month has as many days as any
        # other; the next bills on its due day, not before.
        r.club_today = lambda _site: "2027-02-04"
        self.assertEqual(r.handler({"monthly_fees": True}, None), {"billed": 1})
        r.club_today = lambda _site: "2027-02-05"
        self.assertEqual(r.handler({"monthly_fees": True}, None), {"billed": 1})
        monthly = sorted((e["date"], e["due_date"], e["program_id"]) for e in entries if e.get("monthly_registration_id") == rid)
        self.assertEqual(monthly, [("2027-01-20", "2027-01-30", program["program_id"]), ("2027-02-05", "2027-02-15", program["program_id"])])
        self.decide(sid, rid, status="declined")
        self.assertNotIn("Payment:", sent[-1])

    def test_waivers_questions_codes_donations_and_paying_at_registration(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        pid = program["program_id"]
        put_program = lambda user=th.ALICE, **b: self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=user,  # noqa: E731
                                                           site_id=sid, program_id=pid, body=b)
        # Program: a waiver, questions, a donation ask (Club Managers; not Accounting).
        self.add_staff(sid, th.CAROL, "accounting")
        self.assertEqual(put_program(th.CAROL, waivers=[{"title": "Liability", "text": "I agree."}])[0], 403)
        self.assertEqual(put_program(questions=[{"label": "Shirt size", "kind": "choice", "options": ["S"]}])[0], 400)
        status, saved = put_program(
            waivers=[{"title": "Liability", "text": "I agree to the rules."}],
            questions=[{"label": "Shirt size", "kind": "choice", "options": ["S", "M", "L"], "required": True},
                       {"label": "Allergies", "kind": "text"}, {"label": "Photos OK?", "kind": "yes_no"}],
            donation={"on": True, "amounts": [2500, 5000], "message": "Help a family in need."})
        self.assertEqual(status, 200, saved)
        wid, (shirt, _allergies, photos) = saved["waivers"][0]["waiver_id"], [q["question_id"] for q in saved["questions"]]
        # Discount codes: admins and Accounting, not Club Managers.
        self.add_staff(sid, "mgr@example.com", "club_manager")
        code = lambda user, **b: self.call("POST", "/sites/{site_id}/discounts", user=user, site_id=sid, body=b)  # noqa: E731
        self.assertEqual(code("mgr@example.com", code="SIB10", kind="percent", percent=10)[0], 403)
        self.assertEqual(code(th.CAROL, code="x", kind="percent", percent=10)[0], 400)
        self.assertEqual(code(th.CAROL, code="sib10", kind="percent", percent=10, max_uses=1, program_ids=[pid])[1]["code"], "SIB10")
        self.assertEqual(code(th.ALICE, code="OLD", kind="amount", amount_cents=500, expires="2020-01-01", program_ids=[pid])[0], 201)
        # A registration code names its program; one for a single family is refused to others.
        self.assertIn("Pick the program", code(th.CAROL, code="ANY", kind="percent", percent=10)[1]["error"])
        self.assertEqual(code(th.CAROL, code="LOST", kind="percent", percent=10, program_ids=[pid], family_id="nope")[0], 400)
        families = {f["parent"]["email"].lower(): f["family_id"] for f in self.tables["Families"].items.values()}
        for name, owner in (("ERINS", th.ERIN), ("DANS", th.DAN)):
            self.assertEqual(code(th.CAROL, code=name, kind="percent", percent=10, program_ids=[pid], family_id=families[owner.lower()])[0], 201)
        check = lambda c: self.call("POST", "/sites/{site_id}/family/registrations/code", user=th.DAN, site_id=sid,  # noqa: E731
                                    body={"code": c, "program_id": pid, "division_id": u14})
        self.assertIn("another family", check("ERINS")[1]["error"])
        self.assertEqual(check("DANS")[0], 200)
        # An older code for every program still works, and can be turned off as it is.
        self.tables["Discounts"].items[(sid, "EVERY")] = {"site_id": sid, "code": "EVERY", "kind": "percent", "percent": 5, "active": True,
                                                          "uses": 0, "program_ids": [], "created_at": 1}
        self.assertEqual(check("EVERY")[0], 200)
        put = lambda **b: self.call("PUT", "/sites/{site_id}/discounts/{code}", user=th.CAROL, site_id=sid, code="EVERY", body=b)[0]  # noqa: E731
        self.assertEqual((put(program_ids=[], active=True), put(program_ids=[], active=False)), (400, 200))
        # The parent view: waivers, questions; no donation until the club is a non-profit.
        view = self.call("GET", "/sites/{site_id}/family/registrations", user=th.DAN, site_id=sid)[1]
        mine = next(p for p in view["programs"] if p["program_id"] == pid)
        self.assertEqual((len(mine["waivers"]), len(mine["questions"]), mine["donation"], view["online"]), (1, 3, None, True))
        # Submitting: waivers signed, required answers, a valid code.
        base = dict(program_id=pid, division_id=u14, player_id=sam["player_id"])
        sign = [{"waiver_id": wid, "agreed": True, "signed_name": "Dan Parent"}]
        self.assertIn("sign", self.register(sid, **base, answers={shirt: "M"})[1]["error"])
        self.assertIn("Shirt size", self.register(sid, **base, waivers=sign)[1]["error"])
        self.assertIn("choices", self.register(sid, **base, waivers=sign, answers={shirt: "XXL"})[1]["error"])
        self.assertIn("expired", self.register(sid, **base, waivers=sign, answers={shirt: "M"}, code="old")[1]["error"])
        checked = self.call("POST", "/sites/{site_id}/family/registrations/code", user=th.DAN, site_id=sid,
                            body={"code": "sib10", "program_id": pid, "division_id": u14})[1]
        self.assertEqual((checked["list_fee_cents"], checked["discount_cents"], checked["fee_cents"]), (105000, 10500, 94500))
        status, reg = self.register(sid, **base, waivers=sign, answers={shirt: "M", photos: "yes"}, code="sib10")
        self.assertEqual(status, 201, reg)
        self.assertEqual((reg["fee_cents"], reg["list_fee_cents"], reg["discount_code"]), (94500, 105000, "SIB10"))
        self.assertEqual(reg["waivers"][0]["signed_name"], "Dan Parent")
        self.assertEqual([a["value"] for a in reg["answers"]], ["M", "", "yes"])
        self.assertEqual(self.tables["Discounts"].items[(sid, "SIB10")]["uses"], 1)
        rid = reg["registration_id"]
        # Used up; and a used code can't be deleted (turn it off instead).
        status, body = self.register(sid, program_id=pid, division_id=clinic, player_id=sam["player_id"], waivers=sign,
                                     answers={shirt: "S"}, code="SIB10")
        self.assertEqual((status, "used up" in body["error"]), (400, True))
        self.assertEqual(self.call("DELETE", "/sites/{site_id}/discounts/{code}", user=th.CAROL, site_id=sid, code="SIB10")[0], 400)
        # Moving keeps the discount on the new division's fee.
        moved = self.decide(sid, rid, division_id=clinic)[1]
        self.assertEqual((moved["list_fee_cents"], moved["fee_cents"]), (15000, 13500))
        # Pay at registration: the fee (no donation: not a non-profit yet).
        self.billing = th.load_handler("billing")
        pay = lambda body: th.HandlerTest.pay(self, "POST", th.DAN, sid, body=body)  # noqa: E731
        self.assertIn("donations", pay({"registration_id": rid, "donation_cents": 2500})[1]["error"])
        site = self.tables["Sites"].items[(sid,)]
        site["info"] = {**(site.get("info") or {}), "nonprofit": "on"}
        view = self.call("GET", "/sites/{site_id}/family/registrations", user=th.DAN, site_id=sid)[1]
        self.assertEqual(next(p for p in view["programs"] if p["program_id"] == pid)["donation"]["amounts"], [2500, 5000])
        self.assertTrue(next(r for r in view["registrations"] if r["registration_id"] == rid)["pay_now"])
        status, checkout = pay({"registration_id": rid, "donation_cents": 2500})
        self.assertEqual((status, checkout["amount_cents"], checkout["fee_cents"], checkout["donation_cents"]), (201, 16000, 13500, 2500))
        second = pay({"registration_id": rid, "donation_cents": 2500})[1]  # a second tab, before the first is paid
        status, paid = th.HandlerTest.pay(self, "POST", th.DAN, sid, checkout["payment_id"], {"card_number": "4242424242424242"}, "/pay")
        self.assertEqual(paid["status"], "paid", paid)
        # The second checkout can't record a second payment for the registration.
        row = self.tables["Payments"].items[(sid, second["payment_id"])]
        self.assertEqual(self.billing.record_payment(site, row, "4242", th.DAN)["status"], "canceled")
        entries = sorted(((e["kind"], e["amount_cents"]) for e in self.tables["Ledger"].items.values()))
        self.assertEqual(entries, [("donation", 2500), ("payment", 13500)])
        # Once: no second Pay now; accepting bills the fee, which the payment covers.
        view = self.call("GET", "/sites/{site_id}/family/registrations", user=th.DAN, site_id=sid)[1]
        reg_view = next(r for r in view["registrations"] if r["registration_id"] == rid)
        self.assertEqual((reg_view["pay_now"], reg_view["paid_ahead"]), (False, True))
        self.assertIn("already paid", pay({"registration_id": rid})[1]["error"])
        self.decide(sid, rid, status="accepted")
        statement = th.HandlerTest.bill(self, "GET", th.DAN, sid, family=True)[1]["families"][0]
        self.assertEqual(statement["balance_cents"], 0)  # the donation is outside the balance
        self.assertEqual(th.HandlerTest.bill(self, "GET", th.ALICE, sid)[1]["totals"]["donations_month_cents"], 2500)

    def test_cart_pays_registrations_and_store_items_at_once(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.billing = th.load_handler("billing")
        site = self.tables["Sites"].items[(sid,)]
        site["info"] = {**(site.get("info") or {}), "store": [
            {"item_id": "a1b2c3d4e5f6", "name": "Jersey", "price_cents": 4000, "on": "on", "sizes": ["YM", "AL"], "colors": []},
            {"item_id": "b1b2c3d4e5f6", "name": "Old hat", "price_cents": 900, "on": ""}]}
        pay = lambda cart, user=th.DAN: th.HandlerTest.pay(self, "POST", user, sid, body={"cart": cart})  # noqa: E731
        card = lambda pid, number="4242424242424242": th.HandlerTest.pay(self, "POST", th.DAN, sid, pid, {"card_number": number}, "/pay")  # noqa: E731
        first = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"])[1]
        second = self.register(sid, program_id=program["program_id"], division_id=clinic, player_id=sam["player_id"])[1]
        regs = [{"registration_id": r["registration_id"]} for r in (first, second)]
        jersey = {"item_id": "a1b2c3d4e5f6", "quantity": 2, "size": "YM", "price_cents": 1}
        view = self.call("GET", "/sites/{site_id}/family/registrations", user=th.DAN, site_id=sid)[1]
        self.assertTrue(view["cart"])
        # Refused: nothing in it, the same registration twice, someone else's, not for sale, no size.
        for bad in ({}, "x", {"registrations": [], "items": []}, {"registrations": regs + regs[:1]},
                    {"items": [{"item_id": "b1b2c3d4e5f6", "quantity": 1}]}, {"items": [{**jersey, "size": ""}]},
                    {"registrations": [{**regs[0], "donation_cents": 500}]}):
            self.assertEqual(pay(bad)[0], 400, bad)
        self.assertEqual(pay({"registrations": [{"registration_id": "nope"}]})[0], 404)
        self.assertEqual(pay({"registrations": regs}, th.ERIN)[0], 404)
        self.assertEqual(self.tables["Payments"].items, {})
        # One payment for all of it, at the club's prices.
        fees = first["fee_cents"] + second["fee_cents"]
        status, checkout = pay({"registrations": regs, "items": [jersey], "note": "For #7"})
        self.assertEqual((status, checkout["amount_cents"], checkout["cart"], len(checkout["lines"])), (201, fees + 8000, True, 2), checkout)
        tab = pay({"registrations": regs[:1]})[1]  # another tab, before this one is paid
        self.assertEqual(card(checkout["payment_id"], "4000000000000002")[0], 402)
        self.assertEqual(self.tables["Ledger"].items, {})
        th.SNS.sent.clear()
        status, paid = card(checkout["payment_id"])
        self.assertEqual((status, paid["status"]), (200, "paid"), paid)
        entries = sorted((e["kind"], e["amount_cents"], bool(e["family_id"]), e.get("registration_id", "")) for e in self.tables["Ledger"].items.values())
        self.assertEqual(entries, sorted([("payment", first["fee_cents"], True, first["registration_id"]),
                                          ("payment", second["fee_cents"], True, second["registration_id"]), ("sale", 8000, False, "")]))
        sale = next(e for e in self.tables["Ledger"].items.values() if e["kind"] == "sale")
        self.assertEqual((sale["description"], sale["note"], sale["items"][0]["size"]), ("Store: 2 × Jersey (YM)", "For #7", "YM"))
        # One receipt, with every line.
        [mail] = [m for m in th.SNS.sent if "payment received" in m["message"] or "payment received" in m.get("subject", "")]
        for text in ("2 × Jersey (YM): $80", "registration", "For #7"):
            self.assertIn(text, mail["message"])
        # Paying again charges nothing: this checkout, the other tab, or a new cart.
        card(checkout["payment_id"])
        self.assertEqual(card(tab["payment_id"])[0], 400)
        self.assertEqual(self.tables["Payments"].items[(sid, tab["payment_id"])]["status"], "canceled")
        self.assertEqual(pay({"registrations": regs[:1]})[0], 400)
        self.assertEqual(len(self.tables["Ledger"].items), 3)
        # The two race past the check: the second records nothing at all.
        for e in self.tables["Ledger"].items.values():
            if e.get("registration_id") == first["registration_id"]:
                e["voided_at"] = 1  # voided by staff: it can be paid online again
        one, two = (pay({"registrations": regs[:1], "items": [jersey]})[1] for _ in range(2))
        self.assertEqual(card(one["payment_id"])[1]["status"], "paid")
        row = self.tables["Payments"].items[(sid, two["payment_id"])]
        self.assertEqual(self.billing.record_payment(site, row, "4242", th.DAN)["status"], "canceled")
        self.assertEqual(len(self.tables["Ledger"].items), 5)
        # Accepted, billed and paid some other way: not offered or taken again.
        third = self.register(sid, program_id=program["program_id"], division_id=u12, player_id=sam["player_id"])[1]
        row = [{"registration_id": third["registration_id"]}]
        offered = lambda: next(r for r in self.call("GET", "/sites/{site_id}/family/registrations", user=th.DAN, site_id=sid)[1]["registrations"]  # noqa: E731
                               if r["registration_id"] == third["registration_id"])["pay_now"]
        self.assertTrue(offered())
        keep = dict(self.tables["Ledger"].items)
        if third["fee_cents"]:
            self.decide(sid, third["registration_id"], status="accepted")
            self.assertEqual((offered(), pay({"registrations": row})[0]), (True, 201))
            self.tables["Ledger"].items[(sid, "check")] = {"site_id": sid, "entry_id": "check", "family_id": third["family_id"], "kind": "payment",
                                                           "method": "check", "amount_cents": 10_000_000, "date": "2026-01-01", "created_at": 1}
            self.assertFalse(offered())
            self.assertIn("on your statement", pay({"registrations": row})[1]["error"])
        self.tables["Ledger"].items = keep
        # Store items alone; accepting then leaves nothing owed.
        alone = pay({"items": [{**jersey, "quantity": 1}]})[1]
        self.assertEqual((card(alone["payment_id"])[1]["status"], alone["amount_cents"]), ("paid", 4000))
        for r in regs:
            self.decide(sid, r["registration_id"], status="accepted")
        self.assertEqual(th.HandlerTest.bill(self, "GET", th.DAN, sid, family=True)[1]["families"][0]["balance_cents"], 0)

    def test_each_persons_cart_is_saved_and_staff_see_it(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.billing = th.load_handler("billing")
        site = self.tables["Sites"].items[(sid,)]
        hat = {"item_id": "b1b2c3d4e5f6", "name": "Hat", "price_cents": 900, "on": "on"}
        site["info"] = {**(site.get("info") or {}), "store": [
            {"item_id": "a1b2c3d4e5f6", "name": "Jersey", "price_cents": 4000, "on": "on", "sizes": ["YM", "AL"], "colors": []}, hat]}

        def cart(method="GET", user=th.DAN, body=None):
            e = th.event(method, user=user, body=body, site_id=sid)
            e["routeKey"] = f"{method} /sites/{{site_id}}/family/billing/cart"
            result = self.billing.handler(e, None)
            return result["statusCode"], json.loads(result["body"])

        carts = lambda: th.HandlerTest.bill(self, "GET", th.ALICE, sid)[1]["carts"]  # noqa: E731
        reg = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"])[1]
        rid = reg["registration_id"]
        empty = {"registrations": [], "items": [], "version": ""}
        self.assertEqual(cart(), (200, {"cart": empty}))
        self.assertEqual((cart(user=th.CAROL)[0], cart("PUT", th.CAROL, empty)[0], carts()), (404, 404, []))
        jersey = {"item_id": "a1b2c3d4e5f6", "quantity": 2, "size": "YM", "price_cents": 1}
        logged = len(self.tables["AuditLog"].items)
        status, saved = cart("PUT", body={"registrations": [rid, rid, 5, "someone-elses"], "version": "", "items": [
            jersey, {"item_id": hat["item_id"], "quantity": 1}, {"item_id": "gone", "quantity": 1}, {**jersey, "quantity": 99}, "x"]})
        self.assertEqual(status, 200, saved)
        saved = saved["cart"]
        self.assertEqual((saved["registrations"], [(i["name"], i["price_cents"], i["quantity"]) for i in saved["items"]]),
                         ([rid, "someone-elses"], [("Jersey", 4000, 2), ("Hat", 900, 1)]))
        self.assertEqual(cart()[1]["cart"], saved)
        self.assertEqual(len(self.tables["AuditLog"].items), logged)  # no line per change
        self.assertEqual(cart(user=th.ERIN)[1]["cart"], empty)
        # The family's other parent has a cart of their own, and is named.
        family = next(f for f in self.tables["Families"].items.values() if f["family_id"] == reg["family_id"])
        contacts = [*(family.get("contacts") or []), {"name": "Pat Lee", "email": "Pat@Example.com", "can_sign_in": True}]
        self.assertEqual(th.call(self.families, "PUT", body={"contacts": contacts}, site_id=sid, family_id=family["family_id"])[0], 200)
        self.assertEqual(cart(user="pat@example.com")[1]["cart"], empty)
        self.assertEqual(cart("PUT", "pat@example.com", {**empty, "items": [{"item_id": hat["item_id"], "quantity": 3}]})[0], 200)
        self.assertEqual(cart()[1]["cart"], saved)
        self.assertEqual({(c["email"], c["name"], c["total_cents"]) for c in carts()},
                         {("pat@example.com", "Pat Lee", 2700), (th.DAN, family["parent"]["name"], reg["fee_cents"] + 8900)})
        mine = cart(user="pat@example.com")[1]["cart"]
        self.assertEqual(cart("PUT", "pat@example.com", {**empty, "version": mine["version"]})[0], 200)
        for bad in ({}, {"registrations": "x", "items": []}, {"registrations": [], "items": [jersey] * 31}):
            self.assertEqual(cart("PUT", body=bad)[0], 400, bad)
        # An older copy doesn't overwrite it: it gets the newer one back.
        for seen in ("", "old"):
            status, newer = cart("PUT", body={**empty, "version": seen})
            self.assertEqual((status, newer["cart"]), (409, saved))
        # Staff see what could be paid for now, at today's prices.
        [row] = carts()
        self.assertEqual((row["total_cents"], len(row["lines"]), len(row["items"]), row["email"]), (reg["fee_cents"] + 8900, 1, 2, th.DAN), row)
        self.assertIn("registration", row["lines"][0]["label"])
        hat["on"] = ""
        self.assertEqual([i["name"] for i in carts()[0]["items"]], ["Jersey"])
        hat["on"] = "on"
        # Paying takes out what was paid; what was added meanwhile stays.
        bought = {"registrations": [{"registration_id": rid}], "items": [{**jersey, "quantity": 1}]}
        checkout = th.HandlerTest.pay(self, "POST", th.DAN, sid, body={"cart": bought})[1]
        self.assertEqual(th.HandlerTest.pay(self, "POST", th.DAN, sid, checkout["payment_id"], {"card_number": "4242424242424242"}, "/pay")[1]["status"], "paid")
        now = cart()[1]["cart"]
        self.assertEqual((now["registrations"], [(i["name"], i["quantity"]) for i in now["items"]]), (["someone-elses"], [("Jersey", 1), ("Hat", 1)]))
        self.assertNotEqual(now["version"], saved["version"])
        self.assertEqual(cart("PUT", body={**empty, "version": now["version"]})[0], 200)
        self.assertEqual(carts(), [])

    def test_new_families_join_online_then_register(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        NEW = "new.parent@example.com"

        def join(method, user=NEW, body=None, verified="true"):
            e = th.event(method, user=user, body=body, verified=verified, site_id=sid)
            e["routeKey"] = f"{method} /sites/{{site_id}}/family/join"
            result = self.family.handler(e, None)
            return result["statusCode"], json.loads(result["body"])

        kids = [{"first_name": "Ava", "last_name": "New", "birth_date": "2015-04-02"}]
        # The join screen: open to someone the club doesn't have.
        info = join("GET")[1]
        self.assertEqual((info["open"], info["member"], info["in_family"]), (True, False, False))
        # Unverified emails, existing parents, disabled emails can't.
        self.assertEqual(join("POST", verified="false", body={"parent": {"name": "N"}, "children": kids})[0], 401)
        self.assertEqual(join("POST", user=th.DAN, body={"parent": {"name": "Dan"}, "children": kids})[0], 409)
        self.set_access(sid, "blocked@example.com", True)
        self.assertEqual(join("GET", user="blocked@example.com")[1]["open"], False)
        self.assertEqual(join("POST", user="blocked@example.com", body={"parent": {"name": "B"}, "children": kids})[0], 403)
        # Validation: a name, 1-6 children with birth dates.
        self.assertEqual(join("POST", body={"parent": {"name": ""}, "children": kids})[0], 400)
        self.assertEqual(join("POST", body={"parent": {"name": "Nia"}, "children": []})[0], 400)
        self.assertEqual(join("POST", body={"parent": {"name": "Nia"}, "children": [{"first_name": "Ava"}]})[0], 400)
        self.assertEqual(join("POST", body={"parent": {"name": "Nia"}, "children": kids * 2})[0], 400)
        # Joined: a family they head, children on no team, marked online.
        status, made = join("POST", body={"parent": {"name": "Nia New", "phone": "555-0101", "email": "ignored@x.com"}, "children": kids})
        self.assertEqual(status, 201, made)
        family = self.tables["Families"].items[(sid, made["family_id"])]
        self.assertEqual((family["parent"]["email"], family["parent"]["name"], family["source"], family["sign_in"]),
                         (NEW, "Nia New", "online", "on"))
        ava = self.tables["Players"].items[(sid, made["children"][0]["player_id"])]
        self.assertEqual((ava["first_name"], ava["team_id"]), ("Ava", ""))
        self.assertEqual(join("POST", body={"parent": {"name": "Again"}, "children": kids})[0], 409)
        self.assertEqual(family["approval"], "pending")
        # Waiting for approval: Registration (and paying for it) only.
        clubs = th.call(self.sites, "GET", user=NEW)[1]
        club = next(c for c in clubs if c["site_id"] == sid)
        self.assertEqual((club["family_roles"], club["family_pending"]), (["parent"], True))
        self.assertEqual(join("GET")[1]["pending"], True)
        portal = th.call(self.family, "GET", user=NEW, site_id=sid)[1]
        self.assertEqual((portal["pending"], portal["children"], portal["teams"]), (True, [], []))
        status, reg = self.register(sid, user=NEW, program_id=program["program_id"], division_id=clinic, player_id=ava["player_id"])
        self.assertEqual((status, reg["status"]), (201, "pending"), reg)
        self.assertEqual(th.call(self.family, "PUT", user=NEW, site_id=sid, family_id=made["family_id"],
                                 body={"parent": {"phone": "1"}})[0], 404)  # no My Family
        e = th.event("GET", user=NEW, site_id=sid)
        e["routeKey"] = "GET /sites/{site_id}/messages"
        self.assertEqual(self.messages.handler(e, None)["statusCode"], 404)  # no messages
        e["routeKey"] = "GET /sites/{site_id}/signups"
        self.assertEqual(self.signups.handler(e, None)["statusCode"], 404)  # no sign-ups
        self.billing = th.load_handler("billing")
        self.assertEqual(th.HandlerTest.bill(self, "GET", NEW, sid, family=True)[0], 200)  # sees what it owes
        # Even on a team (accepted), no team role until approved.
        self.decide(sid, reg["registration_id"], status="accepted")
        self.assertEqual(self.messages.handler(dict(e, routeKey="GET /sites/{site_id}/messages"), None)["statusCode"], 404)
        # An admin approves it in Parents: now a full parent.
        status, approved = th.call(self.families, "PUT", site_id=sid, family_id=made["family_id"], body={"approval": "approved"})
        self.assertEqual((status, "approval" in approved, approved["approved_by"]), (200, False, th.ALICE), approved)
        club = next(c for c in th.call(self.sites, "GET", user=NEW)[1] if c["site_id"] == sid)
        self.assertEqual(club["family_pending"], False)
        self.assertNotIn("pending", th.call(self.family, "GET", user=NEW, site_id=sid)[1])
        self.assertEqual(th.call(self.family, "PUT", user=NEW, site_id=sid, family_id=made["family_id"],
                                 body={"parent": {"phone": "1"}})[0], 200)  # My Family now

    def test_tasks_list_what_needs_action_by_role(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        tasks_h = th.load_handler("tasks")
        self.billing = th.load_handler("billing")

        def tasks(user=th.ALICE, summary=False):
            e = th.event("GET", user=user, site_id=sid)
            e["routeKey"] = "GET /sites/{site_id}/tasks"
            if summary:
                e["queryStringParameters"] = {"summary": "1"}
            result = tasks_h.handler(e, None)
            body = json.loads(result["body"])
            return result["statusCode"], body

        def kinds(user=th.ALICE):
            return sorted(t["kind"] for t in tasks(user)[1]["tasks"])

        self.assertEqual(tasks()[1]["tasks"], [])
        # A family joins online and registers; Dan registers Sam.
        e = th.event("POST", user="new@example.com", site_id=sid,
                     body={"parent": {"name": "Nia"}, "children": [{"first_name": "Ava", "birth_date": "2015-01-01"}]})
        e["routeKey"] = "POST /sites/{site_id}/family/join"
        made = json.loads(self.family.handler(e, None)["body"])
        ava = made["children"][0]["player_id"]
        self.register(sid, user="new@example.com", program_id=program["program_id"], division_id=clinic, player_id=ava)
        status, reg = self.register(sid, program_id=program["program_id"], division_id=u14, player_id=sam["player_id"])
        self.assertEqual(kinds(), ["family_approval", "registration_review", "registration_review"])
        review = next(t for t in tasks()[1]["tasks"] if t.get("pending_family"))
        self.assertEqual((review["title"], review["detail"], review["family"]), ("Ava", "Spring 2027 · Clinic", "Nia"))
        self.assertEqual(tasks(summary=True)[1], {"count": 3})
        # Waitlisted with room in the division: a spot to fill.
        self.decide(sid, reg["registration_id"], status="waitlisted")
        self.assertIn("waitlist_spot", kinds())
        # Overdue charges and refunds: money roles only.
        fid = reg["family_id"]
        self.billing.handler(dict(th.event("POST", body={"kind": "charge", "family_id": fid, "amount_cents": 5000,
                                                         "description": "Uniform", "date": "2026-01-01",
                                                         "due_date": "2026-01-15"}, site_id=sid),
                                  routeKey="POST /sites/{site_id}/billing"), None)
        self.assertIn("overdue", kinds())
        self.add_staff(sid, th.CAROL, "accounting")
        self.add_staff(sid, "mgr@example.com", "club_manager")
        self.assertEqual(kinds(th.CAROL), ["overdue"])
        self.assertEqual(kinds("mgr@example.com"), ["family_approval", "registration_review", "waitlist_spot"])
        self.add_staff(sid, "coach2@example.com", "coach")
        self.assertEqual(tasks("coach2@example.com")[0], 403)
        self.assertEqual(tasks("stranger@example.com")[0], 404)
        # Done = gone: approving the family clears its task.
        th.call(self.families, "PUT", site_id=sid, family_id=made["family_id"], body={"approval": "approved"})
        self.assertNotIn("family_approval", kinds())

    def test_emails_go_to_the_test_inbox(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.billing = th.load_handler("billing")

        def subjects():
            got = [(m["subject"], m["message"].split("\n")[0]) for m in th.SNS.sent]
            th.SNS.sent.clear()
            return got

        subjects()
        # Staff invite.
        th.call(self.staff, "POST", body={"email": "coach9@example.com", "roles": ["coach"]}, site_id=sid)
        [(subject, meant)] = subjects()
        self.assertIn("You've been added to", subject)
        self.assertEqual(meant, "[Test mode] Meant for: coach9@example.com")
        # Joining: a welcome to them, a heads-up to admins and Club Managers.
        e = th.event("POST", user="nia@example.com", site_id=sid,
                     body={"parent": {"name": "Nia"}, "children": [{"first_name": "Ava", "birth_date": "2015-01-01"}]})
        e["routeKey"] = "POST /sites/{site_id}/family/join"
        made = json.loads(self.family.handler(e, None)["body"])
        sent = subjects()
        self.assertTrue(sent[0][0].endswith("thanks for joining") and "nia@example.com" in sent[0][1])
        self.assertTrue(sent[1][0].endswith("new family to approve") and th.ALICE in sent[1][1])
        # Registration received, then accepted.
        status, reg = self.register(sid, user="nia@example.com", program_id=program["program_id"], division_id=clinic,
                                    player_id=made["children"][0]["player_id"])
        self.assertEqual(subjects(), [(sent[0][0].replace("thanks for joining", "Ava's registration received"),
                                       "[Test mode] Meant for: nia@example.com")])
        self.decide(sid, reg["registration_id"], status="accepted")
        self.assertTrue(subjects()[0][0].endswith("Ava's registration accepted"))
        # Approved.
        th.call(self.families, "PUT", site_id=sid, family_id=made["family_id"], body={"approval": "approved"})
        self.assertTrue(subjects()[0][0].endswith("your family is approved"))
        # A family an admin adds: an invite to its sign-in emails.
        th.call(self.families, "POST", site_id=sid, body={"parent": {"name": "Pat", "email": "pat@example.com"}})
        self.assertEqual(subjects()[0][1], "[Test mode] Meant for: pat@example.com")
        # An online payment: a receipt.
        fid = made["family_id"]
        status, checkout = th.HandlerTest.pay(self, "POST", "nia@example.com", sid, body={"family_id": fid, "amount_cents": 15000})
        self.assertEqual(status, 201, checkout)
        subjects()
        th.HandlerTest.pay(self, "POST", "nia@example.com", sid, checkout["payment_id"], body={"card_number": "4242 4242 4242 4242"},
                           suffix="/pay")
        [(subject, meant)] = subjects()
        self.assertIn("payment received, $150", subject)

    def test_audit_log_records_changes_with_field_names_only(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        audit = th.load_handler("audit")
        self.tables["AuditLog"].items.clear()
        th.call(self.staff, "POST", body={"email": "coach9@example.com", "roles": ["coach"], "phone": "555-0199"}, site_id=sid)
        th.call(self.staff, "POST", body={"email": "bad"}, site_id=sid)  # 400: not logged
        e = th.event("GET", site_id=sid)
        e["routeKey"] = "GET /sites/{site_id}/audit"
        body = json.loads(audit.handler(e, None)["body"])
        [row] = body["entries"]
        self.assertEqual((row["actor"], row["function"], row["method"], row["status"]), (th.ALICE, "staff", "POST", 201))
        self.assertEqual(row["fields"], ["email", "phone", "roles"])
        self.assertNotIn("555-0199", json.dumps(row))
        # Admins only.
        self.add_staff(sid, "mgr@example.com", "club_manager")
        e2 = th.event("GET", user="mgr@example.com", site_id=sid)
        self.assertEqual(audit.handler(e2, None)["statusCode"], 403)

    def test_email_and_text_rules_and_choices_per_contact(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        contacts = th.load_handler("contacts")
        common = sys.modules["common"]
        site = self.tables["Sites"].items[(sid,)]
        site["info"] = {**(site.get("info") or {}), "mailing_address": "PO Box 1, Town, CA"}
        fam = next(f for f in self.tables["Families"].items.values() if f["parent"].get("email", "").lower() == th.DAN)
        fam["parent"]["phone"] = "(555) 123-4567"
        fam["contacts"] = [{"name": "Gran", "email": "gran@example.com", "phone": "555-765-4321", "can_sign_in": False}]

        def prefs(method, user=th.DAN, body=None):
            e = th.event(method, user=user, body=body, site_id=sid)
            e["routeKey"] = f"{method} /sites/{{site_id}}/family/preferences"
            r = contacts.handler(e, None)
            return r["statusCode"], json.loads(r["body"])

        status, got = prefs("GET")
        self.assertEqual(status, 200, got)
        dan, gran, sam_row = got["people"]
        self.assertEqual((dan["phone"], dan["me"], gran["me"], gran["may_manage"], gran["may_agree"]),
                         ("+15551234567", True, False, True, False))
        self.assertEqual((sam_row["child"], sam_row["may_manage"], sam_row["may_agree"]), (True, True, True))
        self.assertIn("Reply STOP to opt out", got["consent_text"])
        # Texts: the owner agrees (the parent for a child), with the box ticked.
        fid = fam["family_id"]
        self.assertEqual(prefs("PUT", body={"key": f"{fid}:1", "sms_opt_in": True, "agree": True})[0], 403)
        self.assertEqual(prefs("PUT", body={"key": f"{fid}:0", "sms_opt_in": True})[0], 400)
        status, me = prefs("PUT", body={"key": f"{fid}:0", "sms_opt_in": True, "agree": True})
        self.assertEqual((status, me["sms_opt_in"], me["sms_consent"]["by"]), (200, True, th.DAN))
        # A sign-in contact manages only their own choices; the parent can't change theirs.
        fam["contacts"].insert(0, {"name": "Fran", "email": th.FRAN, "phone": "555-111-2222", "can_sign_in": True})
        self.assertEqual(prefs("PUT", body={"key": f"{fid}:1", "email_opt_out": True})[0], 403)
        self.assertEqual(prefs("PUT", user=th.FRAN, body={"key": f"{fid}:1", "email_opt_out": True})[0], 200)
        self.assertEqual(prefs("PUT", user=th.FRAN, body={"key": f"{fid}:0", "email_opt_out": True})[0], 403)
        self.assertNotIn(f"child:{sam['player_id']}", [p["key"] for p in prefs("GET", user=th.FRAN)[1]["people"]])
        # Sending: consent, quiet-hours warning, STOP.
        th.SNS.sent.clear()
        noon = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)  # noon Pacific
        late = datetime(2026, 12, 25, 6, 0, tzinfo=timezone.utc)  # 10pm Pacific
        self.assertEqual(common.send_sms(site, "555-123-4567", "Practice moved to 6pm.", now=noon), "")
        self.assertIn("Reply STOP to opt out", th.SNS.sent[-1]["message"])
        self.assertEqual(common.send_sms(site, "555-123-4567", "Late", now=late), "")  # late texts still go...
        self.assertIn("10:00 PM", common.sms_quiet_warning(site, late))  # ...with a warning for the sender
        self.assertEqual(common.sms_quiet_warning(site, noon), "")
        self.assertEqual(common.send_sms(site, "555-765-4321", "Hi", now=noon), "hasn't agreed to texts")
        reply = contacts.handler({"inbound_sms": {"from": "+1 555 123 4567", "text": "stop"}}, None)
        self.assertIn("unsubscribed", reply["reply"])
        self.assertEqual(common.send_sms(site, "555-123-4567", "Hi", now=noon), "replied STOP")
        self.assertIn("Reply STOP", contacts.handler({"inbound_sms": {"from": "5551234567", "text": "HELP"}}, None)["reply"])
        # Agreeing again in the portal doesn't undo a STOP: only START from the phone does.
        self.assertEqual(prefs("PUT", body={"key": f"{fid}:0", "sms_opt_in": True, "agree": True})[0], 200)
        self.assertEqual(common.send_sms(site, "555-123-4567", "Hi", now=noon), "replied STOP")
        contacts.handler({"inbound_sms": {"from": "5551234567", "text": "START"}}, None)
        self.assertEqual(common.send_sms(site, "555-123-4567", "Hi", now=noon), "")
        for reply in ("Stop.", "STOP!", "stop\nthanks", "  Quit please"):  # punctuation and line breaks count
            contacts.handler({"inbound_sms": {"from": "5551234567", "text": reply}}, None)
            self.assertEqual(common.send_sms(site, "555-123-4567", "Hi", now=noon), "replied STOP", reply)
            contacts.handler({"inbound_sms": {"from": "5551234567", "text": "start"}}, None)
        # Email: account emails always go (with the club's address); optional
        # ones skip opted-out people and carry a working unsubscribe link.
        th.SNS.sent.clear()
        common.send_email([th.DAN], "Receipt", "Thanks", site=site)
        self.assertIn("PO Box 1, Town, CA", th.SNS.sent[-1]["message"])
        self.assertNotIn("Unsubscribe", th.SNS.sent[-1]["message"])
        self.assertEqual(common.send_email([th.DAN, "gran@example.com"], "Newsletter", "News", site=site, optional=True), 2)
        line = next(ln for m in th.SNS.sent for ln in m["message"].splitlines() if ln.strip().startswith("gran@example.com: "))
        token = line.split("#/unsubscribe/")[1].split()[0]
        e = th.event("POST", user=None, body={"token": token})
        e["routeKey"] = "POST /unsubscribe"
        result = json.loads(contacts.handler(e, None)["body"])
        self.assertEqual(result["email"], "gran@example.com")
        self.assertEqual(common.send_email([th.DAN, "gran@example.com"], "Newsletter", "News", site=site, optional=True), 1)
        e["body"] = json.dumps({"token": token[:-2] + "xx"})
        self.assertEqual(contacts.handler(e, None)["statusCode"], 400)
        # A bounced address gets nothing, account emails included.
        self.tables["ContactPrefs"].put_item(Item={"site_id": "*", "address": th.DAN, "email_suppressed": True})
        self.assertEqual(common.send_email([th.DAN], "Receipt", "Thanks", site=site), 0)
        # Admins read the choices.
        e = th.event("GET", site_id=sid)
        e["routeKey"] = "GET /sites/{site_id}/preferences"
        self.assertEqual(len(json.loads(contacts.handler(e, None)["body"])["prefs"]), 3)

    def test_move_uploads_script_maps_and_rewrites_urls(self):
        import importlib.util
        import os
        path = os.path.join(os.path.dirname(__file__), "..", "scripts", "move_uploads_to_clubs.py")
        spec = importlib.util.spec_from_file_location("move_uploads", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        u = "0e4a1c2b-1111-4222-8333-944455556666"
        old = f"https://s.example/uploads/sub-1/{u}"
        u2 = "1e4a1c2b-1111-4222-8333-944455556666"
        places = {"info": [{"logo": f"{old}.png"}],
                  "Albums": [{"photos": [{"src": f"https://s.example/uploads/sub-1/{u2}-web.mp4"}]}],
                  "Pages": [{"blocks": [{"props": {"src": f"https://s.example/uploads/sub-2/{u2}.jpg"}}]}],
                  "Teams": [{"photo": f"https://s.example/uploads/club1/teams/{u}.png", "n": 5}]}
        mapping = mod.moves("club1", places)
        # Used in an album and on a page: albums wins (CATEGORY_ORDER).
        self.assertEqual(mapping, {f"uploads/sub-1/{u}": f"uploads/club1/info/{u}",
                                   f"uploads/sub-1/{u2}": f"uploads/club1/albums/{u2}",
                                   f"uploads/sub-2/{u2}": f"uploads/club1/pages/{u2}"})
        new = mod.rewrite(places, mapping)
        self.assertEqual(new["info"][0]["logo"], f"https://s.example/uploads/club1/info/{u}.png")
        self.assertEqual(new["Albums"][0]["photos"][0]["src"], f"https://s.example/uploads/club1/albums/{u2}-web.mp4")
        self.assertEqual(new["Teams"], places["Teams"])  # already in place
        self.assertEqual(mod.moves("club1", new), {})

    def test_family_contacts_are_limited_to_three(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        people = [{"name": f"C{i}", "email": f"c{i}@example.com"} for i in range(4)]
        status, fam = th.call(self.families, "POST", site_id=sid, body={"parent": {"name": "P", "email": "p3@example.com"},
                                                                         "contacts": people})
        self.assertEqual((status, fam.get("error")), (400, "Up to 3 other contacts."))
        status, fam = th.call(self.families, "POST", site_id=sid, body={"parent": {"name": "P", "email": "p3@example.com"},
                                                                         "contacts": people[:3]})
        self.assertEqual(status, 201, fam)
        status, body = th.call(self.family, "PUT", user="p3@example.com", site_id=sid, family_id=fam["family_id"],
                               body={"add_contacts": [{"name": "Fourth"}]})
        self.assertEqual((status, "up to 3" in body["error"]), (400, True))

    def test_backfill_script_posts_old_accepted_fees(self):
        import importlib.util
        path = th.os.path.join(th.os.path.dirname(th.FUNCTIONS), "scripts", "post_registration_fees.py")
        spec = importlib.util.spec_from_file_location("post_registration_fees", path)
        script = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(script)
        program = {"name": "Spring", "divisions": [{"division_id": "d1", "name": "U12"}]}
        reg = {"site_id": "s", "registration_id": "r1", "family_id": "f", "status": "accepted", "fee_cents": 9000,
               "division_id": "d1", "player_id": "p", "first_name": "Sam", "paid": True, "paid_at": 1798761600000}
        rows = script.entries_for(reg, program, [])
        self.assertEqual([(r["kind"], r["amount_cents"]) for r in rows], [("charge", 9000), ("payment", 9000)])
        self.assertEqual(rows[0]["description"], "Spring · U12 registration")
        self.assertEqual(script.entries_for(reg, program, [{"registration_id": "r1", "kind": "charge"}]), [])
        self.assertEqual(script.entries_for(dict(reg, status="pending"), program, []), [])
        self.assertEqual(script.entries_for(dict(reg, fee_cents=0), program, []), [])

    def test_club_managers_run_the_club_but_not_admin_only_parts(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        self.billing = th.load_handler("billing")
        M = th.CAROL
        self.add_staff(sid, M, "club_manager")
        self.add_staff(sid, "money@example.com", "accounting")
        call = th.call
        # Runs the club: Club Info, teams, players, families, schedule, pages.
        self.assertEqual(call(self.sites, "PUT", user=M, site_id=sid, body={"description": "Hoops"})[0], 200)
        self.assertEqual(call(self.teams, "POST", user=M, site_id=sid, body={"name": "U10"})[0], 201)
        self.assertEqual(call(self.players, "POST", user=M, site_id=sid, body={"team_id": team["team_id"], "first_name": "Max"})[0], 201)
        self.assertEqual(call(self.families, "POST", user=M, site_id=sid, body={"parent": {"email": "new@x.com"}})[0], 201)
        self.assertEqual(call(self.schedule, "POST", user=M, site_id=sid,
                              body={"kind": "event", "title": "Picnic", "date": "2027-01-10"})[0], 201)
        club = call(self.sites, "GET", user=M, site_id=sid)[1]
        self.assertTrue(club["families"] and club["registrations"] is not None)
        self.assertIn("email", next(p for p in club["players"] if p["player_id"] == sam["player_id"]))  # private details
        # Registration with Accept (which bills the fee), but no fee changes.
        pid = program["program_id"]
        self.assertEqual(self.program(sid, user=M, name="Camp")[0], 201)
        self.assertEqual(self.program(sid, user=M, name="Paid camp", fee_cents=5000)[0], 403)
        self.assertEqual(self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=M, site_id=sid, program_id=pid,
                                   body={"name": "Spring 2027!"})[0], 200)
        self.assertEqual(self.call("PUT", "/sites/{site_id}/programs/{program_id}", user=M, site_id=sid, program_id=pid,
                                   body={"fee_cents": 1})[0], 403)
        rid = self.register(sid, program_id=pid, division_id=u14, player_id=sam["player_id"])[1]["registration_id"]
        put = lambda **b: self.call("PUT", "/sites/{site_id}/registrations/{registration_id}", user=M, body=b,  # noqa: E731
                                    site_id=sid, registration_id=rid)
        self.assertEqual(put(fee_cents=1)[0], 403)
        self.assertEqual(put(admin_note="Called them", status="waitlisted")[1]["status"], "waitlisted")
        self.assertEqual(call(self.seasons, "POST", user=M, site_id=sid,
                              body={"name": "Fall", "start_date": "2027-09-01", "end_date": "2027-11-30"})[0], 201)
        self.assertEqual(put(status="accepted")[1]["status"], "accepted")
        self.assertEqual(len(self.tables["Ledger"].items), 1)
        # No Billing, no payment methods, no deleting the club.
        e = event("GET", user=M, site_id=sid)
        e["routeKey"] = "GET /sites/{site_id}/billing"
        self.assertEqual(self.billing.handler(e, None)["statusCode"], 403)
        info = call(self.sites, "GET", site_id=sid)[1]["site"]["info"]
        status, body = call(self.sites, "PUT", user=M, site_id=sid,
                            body={"info": {**info, "payments": [{"kind": "venmo", "account": "MyOwnVenmo"}]}})
        self.assertEqual((status, "payment methods" in body["error"]), (403, True))
        self.assertEqual(call(self.sites, "PUT", user=M, site_id=sid, body={"info": {**info, "phone": "555-0100"}})[0], 200)
        self.assertEqual(call(self.sites, "DELETE", user=M, site_id=sid)[0], 403)
        # Edit Access: other staff yes; Admin and Accounting (and their holders) no.
        self.assertEqual(call(self.staff, "POST", user=M, site_id=sid, body={"email": "c@x.com", "roles": ["coach"]})[0], 201)
        self.assertEqual(call(self.staff, "POST", user=M, site_id=sid, body={"email": "m2@x.com", "roles": ["club_manager"]})[0], 201)
        for roles in (["admin"], ["accounting"], ["coach", "admin"]):
            self.assertEqual(call(self.staff, "POST", user=M, site_id=sid, body={"email": "z@x.com", "roles": roles})[0], 403, roles)
        self.assertEqual(call(self.staff, "PUT", user=M, site_id=sid, email=M, body={"roles": ["club_manager", "admin"]})[0], 403)
        self.assertEqual(call(self.staff, "PUT", user=M, site_id=sid, email=M, body={"roles": ["club_manager", "accounting"]})[0], 403)
        self.assertEqual(call(self.staff, "PUT", user=M, site_id=sid, email="c@x.com", body={"roles": ["coach", "scorekeeper"]})[0], 200)
        for target in (th.ALICE, "money@example.com"):
            self.assertEqual(call(self.staff, "PUT", user=M, site_id=sid, email=target, body={"name": "x"})[0], 403, target)
            self.assertEqual(call(self.staff, "DELETE", user=M, site_id=sid, email=target)[0], 403, target)
            self.assertEqual(self.set_access(sid, target, True, user=M)[0], 403, target)
        self.assertEqual(self.set_access(sid, "c@x.com", True, user=M)[0], 200)
        # Admins still can.
        self.assertEqual(call(self.staff, "PUT", site_id=sid, email=M, body={"roles": ["club_manager", "accounting"]})[0], 200)

    def test_one_child_one_registration_per_division(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        pid = program["program_id"]
        dan = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == "Dan@Example.com")
        # "Add a child" with a name the family already has is that child.
        status, reg = self.register(sid, program_id=pid, division_id=clinic, child={
            "first_name": sam["first_name"], "last_name": sam["last_name"], "birth_date": "2016-05-01"})
        self.assertEqual((status, reg["player_id"], reg["players"]), (201, sam["player_id"], []), reg)
        after = self.tables["Families"].items[(sid, dan["family_id"])]
        self.assertEqual(after["player_ids"], dan["player_ids"])
        # A child two families share registers once per division, from either.
        erin = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == th.ERIN)
        erin["player_ids"] = [*erin["player_ids"], sam["player_id"]]
        self.assertEqual(self.register(sid, user=th.ERIN, program_id=pid, division_id=clinic,
                                       player_id=sam["player_id"])[0], 400)
        self.assertEqual(self.register(sid, user=th.ERIN, program_id=pid, division_id=u14,
                                       player_id=sam["player_id"])[0], 201)

    def test_concurrent_accepts_conflict(self):
        sid, team, other, sam, program, u12, u14, clinic = self.club()
        pid = program["program_id"]
        rid = self.register(sid, program_id=pid, division_id=clinic, player_id=sam["player_id"])[1]["registration_id"]
        # Another accept lands after this one read the program: it must not
        # count capacity on stale data.
        real = self.registrations.query_all

        def racing(table, site_id):
            if table is self.registrations.registrations_table:
                self.tables["Programs"].items[(sid, pid)]["accept_rev"] = "someone-else"
            return real(table, site_id)

        self.registrations.query_all = racing
        try:
            self.assertEqual(self.decide(sid, rid, status="accepted")[0], 409)
        finally:
            self.registrations.query_all = real
        self.assertEqual(self.decide(sid, rid, status="accepted")[1]["status"], "accepted")
        # Program edits still save once an accept set accept_rev.
        self.assertEqual(self.call("PUT", "/sites/{site_id}/programs/{program_id}", site_id=sid, program_id=pid,
                                   body={"location": "Main Gym"})[0], 200)


if __name__ == "__main__":
    unittest.main()
