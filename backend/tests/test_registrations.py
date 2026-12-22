"""Registration (registrations Lambda): programs, parents' registrations,
and accepting children onto teams. Same in-memory fakes as test_handlers."""

import json
import unittest

import test_handlers as th
from test_handlers import ALICE, BOB, DAN, FRAN, event


class RegistrationTest(unittest.TestCase):
    # Borrowed so HandlerTest's own tests don't run twice.
    setUp = th.HandlerTest.setUp
    create_club = th.HandlerTest.create_club
    add_staff = th.HandlerTest.add_staff
    add_family = th.HandlerTest.add_family
    family_club = th.HandlerTest.family_club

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
        erin_family = next(f for f in self.tables["Families"].items.values() if f["parent"]["email"] == th.ERIN)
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
