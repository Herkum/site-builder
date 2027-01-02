"""Every CSS variable shared/site.css reads is either defined there or
written by both renderers.

The theme's --sb-* variables (--sb-bg, --sb-text, --sb-primary, ...) are
written on each page by render.js and renderer.py, and element-scoped ones
(--sb-hdr-bg, --sb-panel-bg, --sb-bar-text, --sb-bg-image, ...) as inline
style attributes, so an IDE reading site.css alone reports them as missing.
This test is the real check: a variable nobody defines fails here.
"""

import os
import re
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class SiteCssVariablesTest(unittest.TestCase):
    def test_every_variable_is_defined_or_written_by_both_renderers(self):
        css = re.sub(r"/\*.*?\*/", "", _read("shared", "site.css"), flags=re.S)
        used = set(re.findall(r"var\(\s*(--[\w-]+)", css))
        defined = set(re.findall(r"(--[\w-]+)\s*:", css))
        # The copies the app and the publish Lambda are built from
        # (team-manager/architecture.md); team-manager/tests compares them.
        js = _read("team-manager", "web-builder", "frontend", "render", "render.js")
        py = _read("team-manager", "web-builder", "backend", "publish", "renderer.py")

        def written(name, src):
            # Literally, or built from a prefix ("--sb-tag-" + kind + "-text").
            if name in src:
                return True
            parts = name.split("-")
            return any(
                re.search(re.escape("-".join(parts[:i]) + "-") + r"['\"`]?\s*(\+|\$\{|\{|%)", src)
                for i in range(3, len(parts))
            )

        missing = sorted(n for n in used - defined if not (written(n, js) and written(n, py)))
        self.assertEqual(missing, [], "site.css reads variables nothing defines")


if __name__ == "__main__":
    unittest.main()
