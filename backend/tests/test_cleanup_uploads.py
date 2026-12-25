"""backend/scripts/cleanup_uploads.py: which uploads count as unused."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import cleanup_uploads as cleanup  # noqa: E402

A = "11111111-1111-1111-1111-111111111111"
B = "22222222-2222-2222-2222-222222222222"
C = "33333333-3333-3333-3333-333333333333"
DAY = 86400 * 1000


class CleanupUploadsTest(unittest.TestCase):
    def test_unused_files(self):
        rows = [{"site_id": "s1", "info": {"logo": f"https://cdn.example/uploads/s1/info/{A}.png"}},
                [{"blocks": [{"props": {"images": [{"src": f"https://cdn.example/uploads/s1/pages/{B}.jpg"}]}}]}],
                {"photo": f"https://cdn.example/uploads/other/players/{C}.jpg"}]  # another club's file isn't ours
        used = cleanup.used_ids("s1", rows)
        self.assertEqual(used, {A, B})
        now = 100 * DAY
        objects = [
            {"Key": f"uploads/s1/info/{A}.png", "LastModified": 0},
            {"Key": f"uploads/s1/pages/{B}.preview.jpg", "LastModified": 0},  # made from a used file
            {"Key": f"uploads/s1/players/{C}.jpg", "LastModified": 0},
            {"Key": f"uploads/s1/players/{C}-still.1.jpg", "LastModified": 0},
            {"Key": "uploads/s1/players/44444444-4444-4444-4444-444444444444.jpg", "LastModified": now - DAY},  # too new
            {"Key": "uploads/s1/readme.txt", "LastModified": 0},  # not an upload
        ]
        self.assertEqual(cleanup.unused(objects, used, now, 7), [f"uploads/s1/players/{C}.jpg", f"uploads/s1/players/{C}-still.1.jpg"])


if __name__ == "__main__":
    unittest.main()
