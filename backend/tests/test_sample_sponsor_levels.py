"""backend/scripts/sample_sponsor_levels.py: which clubs get sample levels."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import sample_sponsor_levels as sample  # noqa: E402


class SampleLevelsTest(unittest.TestCase):
    def test_which_clubs_change(self):
        tiers, levels = sample.sample_levels({"site_id": "a"})
        self.assertEqual(tiers, ["Banner", "Court", "Friend of the Program"])
        self.assertEqual([lv["name"] for lv in levels], tiers)
        self.assertEqual(sample.sample_levels({"sponsor_levels": []})[0], tiers)
        # Only levels the club has by those names; its own names stay.
        tiers, levels = sample.sample_levels({"sponsor_tiers": ["Gold", "Court"]})
        self.assertEqual(tiers, ["Gold", "Court"])
        self.assertEqual([lv["name"] for lv in levels], ["Court"])
        self.assertIsNone(sample.sample_levels({"sponsor_tiers": ["Gold"]}))
        self.assertIsNone(sample.sample_levels({"sponsor_levels": [{"name": "Banner"}]}))
        levels[0]["benefits"].append("x")  # copies, not the shared samples
        self.assertNotIn("x", sample.SAMPLE_SPONSOR_LEVELS[1]["benefits"])


if __name__ == "__main__":
    unittest.main()
