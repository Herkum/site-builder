"""backend/scripts/set_signin_keys.py: reading Google's file, merging, never showing a secret."""

import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import set_signin_keys as keys  # noqa: E402

SECRET = "GOCSPX-not-a-real-secret"  # noqa: S105 (test value)


class SetSigninKeysTest(unittest.TestCase):
    def test_google_file(self):
        text = json.dumps({"web": {"client_id": "1.apps.googleusercontent.com", "client_secret": SECRET,
                                   "redirect_uris": ["https://team-manager.us/"]}})
        self.assertEqual(keys.keys_from_google_file(text), ("1.apps.googleusercontent.com", SECRET, ["https://team-manager.us/"]))
        for bad in ({"installed": {}}, {"web": {"client_id": "x"}}):
            with self.assertRaises(ValueError):
                keys.keys_from_google_file(json.dumps(bad))

    def test_merging_keeps_the_others_and_shows_no_secret(self):
        current = {"microsoft": {"client_id": "m", "client_secret": "ms"}, "junk": {}}
        value = keys.merged(current, "google", {"client_id": "g", "client_secret": SECRET})
        self.assertEqual(set(value), {"google", "microsoft"})
        self.assertEqual(set(keys.merged(value, "microsoft", None)), {"google"})
        shown = json.dumps(keys.describe(value))
        self.assertNotIn(SECRET, shown)
        self.assertIn(f"set ({len(SECRET)} characters)", shown)


if __name__ == "__main__":
    unittest.main()
