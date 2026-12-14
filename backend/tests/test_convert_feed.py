"""The Schedule & News conversion (backend/scripts/convert_feed_blocks.py),
which must match feedFromOld in frontend/src/blockTypes.js."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import convert_feed_blocks as convert  # noqa: E402


class FeedConversionTest(unittest.TestCase):
    def test_news_blocks(self):
        self.assertEqual(convert.feed_props("news", {"heading": "N", "show": "both", "layout": "featured", "limit": "4"}),
                         {"heading": "N", "layout": "featured", "limit": "4", "types": ["events", "news"], "team": "", "team_filter": "off"})
        self.assertEqual(convert.feed_props("news", {"show": "news"})["types"], ["news"])
        self.assertEqual(convert.feed_props("news", {"show": "events"})["types"], ["events"])
        self.assertEqual(convert.feed_props("news", {})["layout"], "cards")

    def test_schedule_blocks(self):
        self.assertEqual(convert.feed_props("schedule", {"heading": "S", "team": "t1", "show": "results", "layout": "compact", "paging": "on",
                                                         "calendar": "list", "days": "14"}),
                         {"heading": "S", "team": "t1", "layout": "compact", "calendar": "list", "days": "14", "types": ["results"]})
        self.assertEqual(convert.feed_props("schedule", {"show": "all"})["types"], ["games", "results", "practices", "events"])
        self.assertEqual(convert.feed_props("schedule", {"show": "upcoming"})["types"], ["games", "practices", "events"])
        self.assertEqual(convert.feed_props("schedule", {})["layout"], "table")

    def test_only_old_blocks_change(self):
        blocks = [{"id": "a", "type": "content", "props": {"heading": "H"}}, {"id": "b", "type": "schedule", "props": {"show": "all"}},
                  {"id": "c", "type": "news"}, "junk"]
        new, changed = convert.convert_blocks(blocks)
        self.assertEqual(changed, 2)
        self.assertEqual(new[0], blocks[0])
        self.assertEqual(new[1]["type"], "feed")
        self.assertEqual(new[1]["id"], "b")
        self.assertEqual(new[2]["props"]["types"], ["events", "news"])
        self.assertEqual(new[3], "junk")
        self.assertEqual(convert.convert_blocks(None), ([], 0))


if __name__ == "__main__":
    unittest.main()
