"""Club Info's sport list is the same in the editor and the sites Lambda, and
each has a drawing."""

import os
import re
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend", "common"))
# The copies the app and the publish Lambda are built from (team-manager/
# architecture.md); team-manager/tests compares them with the originals.
sys.path.insert(0, os.path.join(ROOT, "team-manager", "web-builder", "backend", "publish"))

import common  # noqa: E402
import sport_art  # noqa: E402


class ClubSportsTest(unittest.TestCase):
    def test_editor_and_lambda_lists_match(self):
        with open(os.path.join(ROOT, "frontend", "src", "constants.js"), encoding="utf-8") as f:
            sports = f.read().split("export const CLUB_SPORTS = [", 1)[1].split("\n];", 1)[0]
        keys = re.findall(r'\["(\w*)", "', sports)
        self.assertEqual(tuple(keys), common.CLUB_SPORTS)
        self.assertEqual(keys[0], "")  # "Not set" first

    def test_every_sport_has_a_banner_drawing(self):
        self.assertEqual(set(sport_art.SPORT_ART), set(common.CLUB_SPORTS))


if __name__ == "__main__":
    unittest.main()
