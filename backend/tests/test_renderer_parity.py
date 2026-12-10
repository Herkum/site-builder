"""The editor preview (frontend/src/render/render.js) and the publish Lambda
(backend/functions/publish/renderer.py) must produce byte-identical HTML,
or what users see while editing won't be what goes live.

Run from the repo root: python3 -m unittest discover backend/tests
"""

import json
import os
import shutil
import subprocess
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend", "functions", "publish"))

import renderer  # noqa: E402

NASTY = "Tom & Jerry's \"<b>bold</b>\" ) ( \\"

PAGES = [
    {
        "page_id": "home",
        "title": "Home",
        "path": "",
        "order": 0,
        "blocks": [
            {
                "id": "b1",
                "type": "hero",
                "props": {
                    "heading": NASTY,
                    "subheading": "Line one",
                    "buttonText": "Go",
                    "buttonUrl": "javascript:alert(1)",
                    "image": "https://example.com/a b'c\").jpg",
                    "align": "left",
                },
            },
            {"id": "b2", "type": "hero", "props": {"heading": "Plain", "align": "nonsense"}},
            {"id": "b3", "type": "text", "props": {"heading": "", "body": "Para one\nstill one\r\n\r\n  \n\nPara <two>"}},
            {"id": "b4", "type": "image", "props": {"src": "", "alt": "x"}},
            {"id": "b5", "type": "image", "props": {"src": "/uploads/x.png", "alt": NASTY, "caption": "Cap", "width": "full"}},
            {
                "id": "b6",
                "type": "features",
                "props": {"heading": "Why", "items": [{"title": "A", "text": "one\n\ntwo"}, {"text": "no title"}, "junk", None]},
            },
            {"id": "b7", "type": "gallery", "props": {"images": [{"src": "https://x/1.jpg", "alt": "1"}, {"src": ""}, {"src": "data:x"}]}},
            {"id": "b8", "type": "gallery", "props": {"heading": "Empty"}},
            {"id": "b9", "type": "cta", "props": {"heading": "Ready?", "text": "Do it", "buttonText": "Now", "buttonUrl": "mailto:a@b.c"}},
            {"id": "b10", "type": "contact", "props": {"heading": "Hi", "email": " me@x.com ", "phone": "+1 (555) 010-2000", "address": "1 Main St\r\nTown"}},
            {"id": "b11", "type": "contact", "props": {}},
            {"id": "b12", "type": "unknown", "props": {"heading": "skip me"}},
            {"id": "b13", "type": "text", "props": {"heading": 42, "body": ["not", "a", "string"]}},
            "junk",
        ],
    },
    {"page_id": "about", "title": "About <us>", "path": "about", "order": 2, "description": "About page", "blocks": []},
    {"page_id": "hidden", "title": "Hidden", "path": "hidden", "order": 1, "showInNav": False, "blocks": []},
    {"page_id": "same-order", "title": "", "path": "aaa", "order": 2, "blocks": [{"id": "x", "type": "cta", "props": {}}]},
]

SITE = {"name": NASTY, "description": "A site", "theme": {"primary": "#ff0000", "background": "red", "text": "#000000"}}


def _render_js(site, pages, ctx):
    result = subprocess.run(
        ["node", os.path.join(ROOT, "frontend", "scripts", "render-fixture.mjs")],
        input=json.dumps({"site": site, "pages": pages, "ctx": ctx}),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)


def _render_py(site, pages, ctx):
    py_ctx = {"base_path": ctx["basePath"], "preview": ctx["preview"], "year": ctx["year"]}
    if "inlineCss" in ctx:
        py_ctx["inline_css"] = ctx["inlineCss"]
    else:
        py_ctx["css_href"] = ctx["cssHref"]
    return [renderer.render_page(site, pages, page, py_ctx) for page in pages]


@unittest.skipUnless(shutil.which("node"), "node is required for the parity test")
class RendererParityTest(unittest.TestCase):
    def assert_same(self, site, pages, ctx):
        js_pages = _render_js(site, pages, ctx)
        py_pages = _render_py(site, pages, ctx)
        for page, js_html, py_html in zip(pages, js_pages, py_pages):
            self.assertEqual(js_html, py_html, f"renderers differ for page {page.get('page_id')!r}")

    def test_published(self):
        self.assert_same(SITE, PAGES, {"basePath": "/my-site/", "cssHref": "/_assets/site.css", "preview": False, "year": 2026})

    def test_preview(self):
        self.assert_same(SITE, PAGES, {"basePath": "/", "inlineCss": "body{color:red}", "preview": True, "year": 2026})

    def test_every_font_pair(self):
        for fonts in list(renderer.FONT_PAIRS) + ["bogus"]:
            site = dict(SITE, theme={"fonts": fonts})
            self.assert_same(site, PAGES[1:2], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})

    def test_empty_site(self):
        self.assert_same({}, [{}], {"basePath": "/s/", "cssHref": "/c.css", "preview": True, "year": 2026})


class RendererSafetyTest(unittest.TestCase):
    def render(self, blocks, site=None):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": blocks}
        return renderer.render_page(site or {"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})

    def test_user_text_is_escaped(self):
        html = self.render([{"id": "b", "type": "text", "props": {"body": "<script>alert(1)</script>"}}])
        self.assertNotIn("<script>", html)
        self.assertIn("&lt;script&gt;", html)

    def test_javascript_urls_are_neutralised(self):
        html = self.render([{"id": "b", "type": "cta", "props": {"buttonText": "x", "buttonUrl": " JavaScript:alert(1)"}}])
        self.assertNotIn("avascript:", html)
        self.assertIn('href="#"', html)

    def test_background_image_cannot_break_out_of_css_url(self):
        html = self.render([{"id": "b", "type": "hero", "props": {"heading": "h", "image": "https://x/');}body{display:none"}}])
        self.assertIn("url('https://x/%27%29;}body{display:none')", html)

    def test_theme_values_are_validated(self):
        html = self.render([], site={"name": "S", "theme": {"primary": "red;}</style><script>", "fonts": "__proto__"}})
        self.assertNotIn("<script>", html)
        self.assertIn("--sb-primary:#2f5bea", html)

    def test_unpublished_image_placeholders_are_omitted(self):
        html = self.render([{"id": "b", "type": "image", "props": {"src": ""}}])
        self.assertNotIn("sb-placeholder", html)
        self.assertNotIn('data-block-id="b"', html)


if __name__ == "__main__":
    unittest.main()
