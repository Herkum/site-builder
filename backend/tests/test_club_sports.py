"""Club Info's sport list is the same in the editor and the sites Lambda."""

import os
import re
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend", "common"))

import common  # noqa: E402


class ClubSportsTest(unittest.TestCase):
    def test_editor_and_lambda_lists_match(self):
        with open(os.path.join(ROOT, "frontend", "src", "clubSports.js"), encoding="utf-8") as f:
            keys = re.findall(r'\["(\w*)", "', f.read())
        self.assertEqual(tuple(keys), common.CLUB_SPORTS)
        self.assertEqual(keys[0], "")  # "Not set" first


if __name__ == "__main__":
    unittest.main()
