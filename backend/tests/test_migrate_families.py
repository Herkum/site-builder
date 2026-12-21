"""Moving players' guardians into Families
(backend/scripts/migrate_guardians_to_families.py)."""

import itertools
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import migrate_guardians_to_families as migrate  # noqa: E402


def player(pid, first, last="Lee", birth="", guardians=()):
    return {"player_id": pid, "first_name": first, "last_name": last, "birth_date": birth, "guardians": list(guardians)}


DAN = {"name": "Dan Lee", "relationship": "Father", "email": "Dan@Example.com", "phone": "555-2000"}
FRAN = {"name": "Fran Lee", "relationship": "Mother", "email": "fran@example.com", "phone": ""}
GRAN = {"name": "Gran", "relationship": "Grandmother", "email": "", "phone": "555-4000"}


class MigrateFamiliesTest(unittest.TestCase):
    def build(self, players):
        ids = (f"id{n}" for n in itertools.count())
        return migrate.build_families("s1", players, now=5, new_id=lambda: next(ids))

    def test_co_listed_guardians_are_one_family(self):
        families, warnings = self.build([
            player("p1", "Sam", birth="2016-05-01", guardians=[DAN, FRAN, GRAN]),
            # The same child on a second team, and a sibling listing Dan alone
            # (by email, any case).
            player("p2", "Sam", birth="2016-05-01", guardians=[dict(DAN, email="dan@example.com")]),
            player("p3", "Ava", guardians=[FRAN]),
            player("p4", "Other", last="Diaz", guardians=[{"email": "x@y.com"}]),
            player("p5", "NoParents"),
        ])
        self.assertEqual(warnings, [])
        self.assertEqual(len(families), 2)
        lee = next(f for f in families if f["parent"]["email"] == "Dan@Example.com")
        self.assertEqual(lee["parent"], DAN)
        self.assertEqual([(c["name"], c["notify"], c["can_sign_in"]) for c in lee["contacts"]],
                         [("Fran Lee", True, True), ("Gran", True, False)])
        self.assertEqual(lee["player_ids"], ["p1", "p2", "p3"])
        self.assertEqual((lee["sign_in"], lee["access_until"], lee["created_by"], lee["site_id"]), ("on", "", "migration", "s1"))
        self.assertEqual(migrate.sign_in_emails(lee), ["dan@example.com", "fran@example.com"])
        diaz = next(f for f in families if f is not lee)
        self.assertEqual((diaz["parent"]["email"], diaz["contacts"], diaz["player_ids"]), ("x@y.com", [], ["p4"]))

    def test_guardians_without_email(self):
        families, _ = self.build([player("p1", "Kid", guardians=[GRAN, {"name": "Pop"}]), player("p2", "Two", guardians=[{}, "junk"])])
        self.assertEqual(len(families), 1)
        self.assertEqual(families[0]["parent"]["name"], "Gran")  # no email anywhere: the first
        self.assertEqual([c["name"] for c in families[0]["contacts"]], ["Pop"])
        self.assertEqual(migrate.sign_in_emails(families[0]), [])

    def test_limits_warn_and_trim(self):
        many = [{"name": f"C{i}", "email": f"c{i}@x.com"} for i in range(8)]
        kids = [player(f"p{i:02d}", f"Kid{i:02d}", guardians=[many[0]]) for i in range(22)]
        families, warnings = self.build([player("pa", "A", guardians=many)] + kids)
        self.assertEqual((len(families[0]["contacts"]), len(families[0]["player_ids"])), (6, 20))
        self.assertEqual(len(warnings), 2)


if __name__ == "__main__":
    unittest.main()
