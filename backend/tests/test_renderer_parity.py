"""render.js and renderer.py must produce byte-identical HTML, so the preview
is what goes live. Run from the repo root: python3 -m unittest discover
backend/tests"""

import json
import re
import os
import shutil
import subprocess
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
# The copies the app and the publish Lambda are built from (team-manager/
# architecture.md); team-manager/tests compares them with the originals.
sys.path.insert(0, os.path.join(ROOT, "team-manager", "web-builder", "backend", "publish"))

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
            {"id": "b6b", "type": "features", "props": {"collapse": False, "items": [{"title": "Open", "text": "always"}]}},
            {"id": "b6c", "type": "features", "props": {"collapse": "false", "items": [{"title": "T", "text": "folds"}, {"title": "Title only"}]}},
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

TODAY = "2026-12-10"

NEWS = [
    {"post_id": "n1", "kind": "news", "title": NASTY, "date": "2026-12-01", "body": "First para\nline\n\nSecond", "image": "/uploads/n1.jpg"},
    {"post_id": "n2", "kind": "news", "title": "Same day", "date": "2026-12-01", "end_date": "", "body": ""},
    {"post_id": "n3", "kind": "news", "title": "Expired", "date": "2026-11-01", "end_date": "2026-12-09"},
    {"post_id": "n4", "kind": "news", "title": "Future", "date": "2026-12-11"},
    {"post_id": "n5", "title": "No kind = news", "date": "2026-12-10", "end_date": "2026-12-10", "image": "javascript:x"},
    {"post_id": "n6", "kind": "event", "title": "Old-style event is a story", "date": "2026-12-02"},
    "junk",
    None,
]

# Events for the News & Events block come from the schedule.
NEWS_EVENTS = [
    {"game_id": "e1", "kind": "event", "title": "Tournament", "date": "2026-12-20", "end_date": "2026-12-22",
     "time": "9:00 AM", "location": "Main Gym", "details": "Bring 😀 water\n\nSecond para", "team_id": "t1"},
    {"game_id": "e2", "kind": "event", "title": "Today", "date": "2026-12-10", "end_date": "2026-12-10"},
    {"game_id": "e3", "kind": "event", "title": "Past", "date": "2026-12-01"},
    {"game_id": "e4", "kind": "event", "title": "Ongoing", "date": "2026-12-01", "end_date": "2026-12-15", "time": NASTY},
    {"game_id": "e5", "kind": "event", "title": "Backwards end", "date": "2026-12-12", "end_date": "2026-12-01"},
    {"game_id": "bad", "kind": "event", "title": "Bad date", "date": "2026-13-45"},
    {"game_id": "g", "kind": "game", "title": "A game is not an event", "date": "2026-12-11", "opponent": "X"},
    "junk",
]

NEWS_PAGE = {
    "page_id": "news",
    "title": "News",
    "path": "news",
    "order": 3,
    "blocks": [
        {"id": f"n-{layout}-{show}", "type": "news",
         "props": {"heading": "News", "layout": layout, "show": show, "limit": limit, "moreText": more, "moreUrl": url}}
        for layout, show, limit, more, url in [
            ("list", "both", "", "", ""),
            ("cards", "both", "2", "All news", "/s/news/"),
            ("featured", "news", "3", "", "/s/news/"),
            ("featured", "events", "1", "", ""),
            ("compact", "both", "99", "More", "javascript:x"),
            ("compact", "events", "", "", "/s/news/"),
            ("bogus", "bogus", "0", "", ""),
            ("list", "news", " 2", "", ""),
            ("cards", "both", 3, "", ""),
        ]
    ],
}

STAFF = [
    {"email": "coach@x.com", "role": "coach", "name": "Zed Coach", "show_on_site": True, "show_email": True,
     "title": "", "photo": "/uploads/z.jpg", "bio": "Ten years.\n\nLoves defense.", "phone": "(555) 010-1234"},
    {"email": "secret@x.com", "role": "admin", "name": NASTY, "show_on_site": True, "show_email": False, "title": "President"},
    {"email": "hidden@x.com", "role": "admin", "name": "Hidden", "show_on_site": False, "show_email": True},
    {"email": "noname@x.com", "role": "coach", "name": "", "show_on_site": True},
    {"email": "truthy@x.com", "role": "coach", "name": "Truthy", "show_on_site": "yes", "show_email": "yes"},
    {"email": "odd@x.com", "role": "toString", "name": "Odd role", "show_on_site": True, "photo": "javascript:x"},
    {"email": "amy@x.com", "role": "coach", "name": "Amy", "show_on_site": True},
    {"email": "multi@x.com", "roles": ["admin", "coach"], "name": "Multi Role", "show_on_site": True},
    {"email": "builder@x.com", "roles": ["site_builder"], "name": "Builder", "show_on_site": True},
    # Scorekeeper only: never on the site; with another role: shown.
    {"email": "score@x.com", "roles": ["scorekeeper"], "name": "Score Keeper", "show_on_site": True},
    {"email": "score2@x.com", "roles": ["coach", "scorekeeper"], "name": "Coach Scorer", "show_on_site": True},
    {"email": "odd@x.com", "roles": "coach", "name": "String roles", "show_on_site": True},
    "junk",
]

STAFF_PAGE = {
    "page_id": "contact",
    "title": "Contact",
    "path": "contact",
    "blocks": [
        {"id": f"s-{which}", "type": "staff", "props": {"heading": "Staff", "which": which}}
        for which in ("all", "coaches", "admins", "", "bogus", None)
    ] + [
        # Contact's old staff list is gone: the setting is ignored.
        {"id": "c-old", "type": "contact", "props": {"heading": "Contact", "staff": "all"}}
    ],
}

TEAMS = [
    {"team_id": "t2", "name": "Varsity", "order": 2},
    {"team_id": "t1", "name": NASTY, "order": 1},
    {"team_id": "t3", "name": "", "order": True},
    "junk",
]

SCHEDULE = [
    {"game_id": "g1", "team_id": "t1", "kind": "game", "date": "2026-12-12", "time": "6:00 PM", "opponent": NASTY,
     "home_away": "home", "title": "League", "location": "", "address": "1 Main St, Town", "notes": "Wear white"},
    {"game_id": "g2", "team_id": "t2", "kind": "game", "date": "2026-12-10", "opponent": "Rivals", "home_away": "away",
     "location": "Their Gym", "address": "Café ☕ 😀 (x)'s", "our_score": "50", "opponent_score": "48"},
    {"game_id": "g3", "team_id": "t2", "kind": "game", "date": "2026-11-28", "opponent": "Old", "home_away": "neutral",
     "our_score": "40", "opponent_score": "52"},
    {"game_id": "g4", "team_id": "t1", "kind": "practice", "date": "2027-01-05", "time": "TBA", "our_score": "1", "opponent_score": "0"},
    {"game_id": "g5", "team_id": "t1", "kind": "event", "date": "2027-01-05", "title": "Banquet", "location": "Hall"},
    {"game_id": "g6", "team_id": "t3", "kind": "event", "date": "2026-11-28"},
    {"game_id": "g7", "team_id": "gone", "date": "2026-12-20", "opponent": "Tie team", "our_score": "3", "opponent_score": "3"},
    {"game_id": "g8", "team_id": "t1", "date": "2027-02-30", "opponent": "Bad date"},
    {"game_id": "g9", "team_id": "t1", "date": "0099-01-01", "opponent": "Tiny year"},
    {"game_id": "g10", "team_id": "t1", "date": "2026-12-12", "opponent": "Score text", "our_score": "1.5", "opponent_score": "2"},
    {"game_id": "g11", "team_id": "", "kind": "event", "title": "Club picnic", "date": "2026-12-05", "end_date": "2026-12-12",
     "time": "Noon", "location": "Park", "address": "Park Rd", "details": "Bring food 😀\n\nAll welcome", "link": "https://x.com/sign-up"},
    {"game_id": "g12", "team_id": "t2", "kind": "event", "title": "Clinic", "date": "2026-11-20", "end_date": "2026-11-21",
     "details": "Past clinic", "link": "javascript:x", "notes": "notes are for games", "our_score": "1", "opponent_score": "2"},
    {"game_id": "g13", "team_id": "t1", "kind": "practice", "date": "2026-12-14", "title": "Practices ignore titles",
     "notes": "Both jerseys", "link": "https://ignored.example", "time": "5:30 PM", "end_time": "7:00 PM"},
    {"game_id": "g14", "team_id": "t2", "kind": "practice", "date": "2026-12-15", "time": "", "end_time": "8:00 PM"},
    {"game_id": "g15", "team_id": "t2", "kind": "game", "date": "2026-12-16", "opponent": "End ignored",
     "time": "6 PM", "end_time": "9 PM"},
    {"game_id": "g16", "team_id": "t1", "kind": "game", "date": "2026-12-17", "opponent": "Saved venue", "location_id": "L1",
     "location": "Stale text", "address": "Stale address"},
    {"game_id": "g17", "team_id": "t1", "kind": "game", "date": "2026-12-18", "opponent": "Nasty venue", "location_id": "L2"},
    {"game_id": "g18", "team_id": "t1", "kind": "game", "date": "2026-12-19", "opponent": "Address only", "location_id": "L3"},
    {"game_id": "g19", "team_id": "t1", "kind": "game", "date": "2026-12-20", "opponent": "Missing venue", "location_id": "gone",
     "location": "Fallback text"},
    {"game_id": "g20", "team_id": "", "kind": "event", "title": "Venue event", "date": "2026-12-21", "location_id": "L1",
     "time": "09:00", "end_time": "15:30"},
    {"game_id": "g21", "team_id": "t2", "kind": "game", "date": "2026-12-22", "opponent": "Clock game", "time": "00:05"},
    {"game_id": "g22", "team_id": "t2", "kind": "practice", "date": "2026-12-23", "time": "12:00", "end_time": "13:30"},
    {"game_id": "g23", "team_id": "t2", "kind": "game", "date": "2026-12-24", "opponent": "Bad clock", "time": "24:00"},
    {"game_id": "g24", "team_id": "t2", "kind": "game", "date": "2026-12-25", "opponent": "Tagged", "title": "Old label",
     "tags": ["League", NASTY, "", 7, None]},
    {"game_id": "g25", "team_id": "t2", "kind": "game", "date": "2026-12-26", "opponent": "Tags not a list", "title": "Kept",
     "tags": "League"},
    {"game_id": "g26", "team_id": "t2", "kind": "practice", "date": "2026-12-27", "tags": ["Practices have none"]},
    "junk",
]

SCHEDULE_PAGE = {
    "page_id": "schedule",
    "title": "Schedule",
    "path": "schedule",
    "blocks": [
        {"id": f"s-{i}", "type": "schedule",
         "props": {"heading": "Games", "team": team, "show": show, "layout": layout, "limit": limit, "moreText": more, "moreUrl": "/s/schedule/"}}
        for i, (team, show, layout, limit, more) in enumerate([
            ("", "all", "table", "", ""),
            ("", "upcoming", "cards", "3", "Full schedule"),
            ("", "results", "compact", "", ""),
            ("t1", "all", "table", "", ""),
            ("t2", "upcoming", "compact", "", ""),
            ("", "all", "cards", "", ""),
            ("", "all", "compact", "", ""),
            ("nope", "bogus", "bogus", "x", ""),
            ("", "results", "table", "1", ""),
        ])
    ],
}

PLAYERS = [
    {"player_id": "p1", "team_id": "t1", "first_name": "Zed", "last_name": "Adams", "number": "23", "position": "Guard",
     "grade": "8th", "height": "5'10\"", "weight": "140 lb", "photo": "/uploads/p1.jpg", "bio": "Loves defense.\n\nTeam captain.",
     "birth_date": "2012-01-01", "email": "kid@private.example", "phone": "555-PRIVATE",
     "guardians": [{"name": "Parent Private", "phone": "555-0000", "email": "parent@private.example"}]},
    {"player_id": "p2", "team_id": "t1", "first_name": NASTY, "last_name": "", "number": "007", "photo": "javascript:x"},
    {"player_id": "p3", "team_id": "t1", "first_name": "Amy", "last_name": "Zhu", "number": "7", "grade": "8", "weight": "120",
     "birth_date": "2013-03-04", "birth_date_public": True},
    {"player_id": "p8", "team_id": "t1", "first_name": "Not", "last_name": "Shown", "birth_date": "2013-05-06",
     "birth_date_public": "true"},
    {"player_id": "p4", "team_id": "t1", "first_name": "No", "last_name": "Number", "number": ""},
    {"player_id": "p5", "team_id": "t1", "first_name": "Bad", "last_name": "Number", "number": "1.5"},
    {"player_id": "p6", "team_id": "t1", "first_name": "", "last_name": ""},
    {"player_id": "p7", "team_id": "t2", "first_name": "Other", "last_name": "Team", "number": "1"},
    "junk",
]

ROSTER_PAGE = {
    "page_id": "roster",
    "title": "Roster",
    "path": "roster",
    "blocks": [
        {"id": f"r-{i}", "type": "roster", "props": {"heading": "Roster", "team": team, "layout": layout, "size": size}}
        for i, (team, layout, size) in enumerate([
            ("t1", "table", ""),
            ("t1", "table", "show"),
            ("t1", "cards", ""),
            ("t1", "cards", "show"),
            ("t2", "bogus", "yes"),
            ("", "table", ""),
            ("nobody", "cards", ""),
        ])
    ],
}

ALBUMS = [
    {"album_id": "A1", "title": NASTY, "date": "2026-11-02", "description": "Great\n\nday",
     "photos": [{"src": "/uploads/1.jpg", "caption": NASTY, "preview": "/uploads/1.preview.jpg"}, {"src": "javascript:x"},
                {"src": "https://x/2.jpg", "preview": "javascript:x"}, "bad",
                {"src": "https://x/v.mp4", "type": "video", "preview": "https://x/v.preview.jpg", "caption": "Dunk"},
                {"src": "https://x/w.mov", "type": "video"}, {"src": "https://x/p.mov", "type": "video", "status": "processing"},
                {"src": "https://x/f.mov", "type": "video", "status": 1}]},
    {"album_id": "A2", "title": "", "date": "", "photos": [{"src": "https://x/3.jpg", "caption": 5}]},
    {"album_id": "A3", "title": "Older", "date": "2026-11-02", "photos": [{"src": "https://x/4.jpg"}]},
    {"album_id": "A4", "title": "Empty", "date": "2026-12-01", "photos": []},
    {"album_id": "bad id", "title": "Bad", "photos": [{"src": "https://x/5.jpg"}]},
    {"album_id": "A5", "title": "Videos only", "date": "2026-10-01", "photos": [{"src": "https://x/x.mp4", "type": "video", "preview": 7}]},
]

ALBUMS_PAGE = {
    "page_id": "photos",
    "title": "Photos",
    "path": "photos",
    "order": 1,
    "blocks": [
        {"id": "a1", "type": "albums", "props": {"heading": "Photos"}},
        {"id": "a2", "type": "albums", "props": {"limit": "1"}},
        {"id": "a3", "type": "album", "props": {"album": "A1"}},
        {"id": "a4", "type": "album", "props": {"album": "A4"}},
    ],
}

LOCATIONS = [
    {"location_id": "L1", "name": "Bulldog Arena", "address": "1 Main St, Town"},
    {"location_id": "L2", "name": NASTY, "address": ""},
    {"location_id": "L3", "name": "", "address": "9 Side St"},
    "junk",
]

SITE = {"name": NASTY, "description": "A site", "logo": "/uploads/u/logo.png?a=1&b='\"", "theme": {"primary": "#ff0000", "background": "red", "text": "#000000"}}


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
    for key in ("today", "info", "news", "staff", "schedule", "teams", "players", "locations", "albums", "sponsors", "sponsor_tiers", "sponsor_levels", "programs"):
        if key in ctx:
            py_ctx[key] = ctx[key]
    if "signInUrl" in ctx:
        py_ctx["sign_in_url"] = ctx["signInUrl"]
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

    def test_boxed_blocks(self):
        blocks = [
            {"id": "a", "type": "content", "props": {"heading": "Boxed by the site", "text": "Hi"}},
            {"id": "b", "type": "content", "props": {"heading": "Own: no panel", "layout_bg_on": False}},
            {"id": "c", "type": "content", "props": {"heading": "Own panel", "layout_bg_on": True, "layout_bg_color": "accent"}},
            {"id": "d", "type": "hero", "props": {"heading": "Hero keeps its own"}},
            {"id": "e", "type": "content", "props": {"text": "No heading"}},
        ]
        pages = [{"page_id": "home", "title": "Home", "path": "", "order": 0, "blocks": blocks}]
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026}
        for theme in ({"block_box": "on"}, {"block_box": "on", "block_box_bar": "secondary"}, {}):
            self.assert_same(dict(SITE, theme=theme), pages, ctx)
        html = _render_py(dict(SITE, theme={"block_box": "on"}), pages, ctx)[0]
        self.assertIn('<div class="sb-bar sb-bar-black"><h2>Boxed by the site</h2></div>', html)
        self.assertNotIn("sb-bar\"><h2>Own: no panel", html)
        self.assertIn("sb-lay-panel-accent", html)

    def test_banner(self):
        top = {"heading": "Riverside FC", "heading_size": "large", "text": "Hi", "buttonText": "Join", "buttonUrl": "/join"}
        cases = {
            "auto": top, "medium": dict(top, heading_size=""), "small": dict(top, heading_size="small"), "off": dict(top, banner="off"), "on": dict(top, heading_size="", banner="on"),
            "panel": dict(top, layout_bg_on=True, layout_border=True), "color_panel": dict(top, banner="on", layout_bg_on=True, layout_bg_color="accent"),
            "bar": dict(top, layout_bg_on=True, layout_bar="black"), "narrow": dict(top, banner="on", layout_span="1-2"),
            "no_game": dict(top, next_game="off"), "centered": dict(top, content_align="center"), "junk": dict(top, banner='"><b>', next_game=5),
        }
        shown = {"auto", "on", "no_game", "centered", "junk", "medium", "panel"}
        games = [
            {"game_id": "p", "team_id": "t1", "date": "2027-03-02", "time": "09:00", "opponent": "Past"},
            {"game_id": "x", "team_id": "t1", "date": "2027-03-10", "kind": "practice"},
            {"game_id": "n", "team_id": "t1", "date": "2027-03-13", "time": "09:00", "opponent": "<b>Lakeside", "home_away": "home", "location": "North Field"},
            {"game_id": "l", "team_id": "t1", "date": "2027-03-20", "opponent": "Later"},
        ]
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2027, "today": "2027-03-05", "schedule": games,
               "teams": [{"team_id": "t1", "name": "Red"}], "info": {"sport": "soccer"}}
        for name, props in cases.items():
            pages = [{"page_id": "home", "title": "Home", "path": "", "order": 0, "blocks": [
                {"id": "a", "type": "content", "props": props}, {"id": "b", "type": "content", "props": top}]}]
            with self.subTest(name):
                self.assert_same(SITE, pages, ctx)
                html = _render_py(SITE, pages, ctx)[0]
                self.assertEqual(len(re.findall('class="sb-block sb-content sb-banner[ "]', html)), int(name in shown))  # only the first block
                self.assertEqual('class="sb-next"' in html, name in (shown | {"narrow"}) and name != "no_game")
                self.assertEqual(html.count('<div class="sb-banner sb-banner-row">'), int(name == "narrow"))  # the row is the banner
                if name == "auto":
                    self.assertIn("&lt;b&gt;Lakeside", html)
                    self.assertIn("<span>Sat, Mar 13 · 9:00 AM</span>", html)
                    self.assertNotIn("Later", html)
        # The older hero block too, unless it has a photo.
        for image, shows in (("", 1), ("https://a.example/x.jpg", 0)):
            pages = [{"page_id": "home", "title": "Home", "path": "", "order": 0, "blocks": [
                {"id": "a", "type": "hero", "props": {"heading": "Hi", "subheading": "Sub", "image": image}}]}]
            self.assert_same(SITE, pages, ctx)
            self.assertEqual(_render_py(SITE, pages, ctx)[0].count('class="sb-block sb-content sb-banner'), shows)
        # Other pages open with a smaller one, without the next game.
        other = [{"page_id": "x", "title": "X", "path": "x", "order": 0, "blocks": [{"id": "a", "type": "content", "props": top}]}]
        self.assert_same(SITE, other, ctx)
        html = _render_py(SITE, other, ctx)[0]
        self.assertEqual(html.count("sb-banner-page"), 1)
        self.assertNotIn('class="sb-next"', html)
        # Not under a page title band, which already names the page.
        banded = dict(SITE, theme={"page_title": "accent"})
        self.assert_same(banded, other, ctx)
        self.assertNotIn("sb-banner", _render_py(banded, other, ctx)[0])

    def test_opening_heading_of_other_blocks(self):
        """A page's first block of any other type: its heading in the banner, once."""
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "news": NEWS, "staff": STAFF, "info": {"sport": "golf"}}
        for type_, props in (("staff", {}), ("features", {"items": [{"title": "A", "text": "B"}]}), ("video", {"url": "https://youtu.be/dQw4w9WgXcQ"}),
                             ("feed", {"types": ["news"]}), ("sponsors", {}), ("contact", {}), ("html", {"html": "<p>x</p>"})):
            for extra in ({}, {"heading_size": "large"}, {"heading_size": "small"}, {"banner": "off"}, {"layout_bg_on": True, "layout_border": True},
                          {"layout_bg_on": True, "layout_bg_color": "secondary"}, {"layout_span": "1-2"}, {"page_head": True}, {"heading": "  "}):
                for path in ("", "x"):
                    with self.subTest(type=type_, extra=extra, path=path):
                        block = {"id": "a", "type": type_, "props": {"heading": "<i>Top", **props, **extra}}
                        pages = [{"page_id": "p", "title": "T", "path": path, "order": 0, "blocks": [block, dict(block, id="b")]}]
                        self.assert_same(SITE, pages, ctx)
                        html = _render_py(SITE, pages, ctx)[0]
                        on = path == "x" and type_ != "html" and (extra in ({}, {"heading_size": "large"}, {"page_head": True}) or "layout_border" in extra)
                        self.assertEqual("sb-headed" in html, on)
                        if type_ != "html" and "heading" not in extra:
                            self.assertEqual(html.count("&lt;i&gt;Top</h"), 2)

    def test_card_color(self):
        """A block's own Card color: listed values or a hex color, with words that read on it, on any panel."""
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "news": NEWS, "staff": STAFF}
        cases = [("accent", "", "--sb-card:var(--sb-primary)"), ("secondary", "", "--sb-card-text:var(--sb-on-secondary)"), ("page", "", "--sb-card:var(--sb-bg)"),
                 ("custom", "#ffee00", "--sb-card:#ffee00;--sb-card-text:#141414"), ("custom", "#112233", "--sb-card-text:#ffffff"),
                 ("custom", "red;}*{x:y", None), ("custom", ["#112233"], None), ("", "#112233", None), ("toString", "", None), (5, None, None)]
        for color, hex_, expected in cases:
            for panel in ({}, {"layout_bg_on": True, "layout_bg_color": "secondary"}, {"layout_bg_on": True, "layout_bg_color": "custom", "layout_bg_hex": "#abcdef"}):
                with self.subTest(color=color, hex=hex_, panel=panel):
                    props = {"heading": "H", "items": [{"title": "A", "text": "B"}], "card_color": color, "card_color_hex": hex_, **panel}
                    pages = [{"page_id": "p", "title": "T", "path": "", "order": 0, "blocks": [{"id": t, "type": t, "props": props} for t in ("features", "staff", "feed")]}]
                    self.assert_same(SITE, pages, ctx)
                    html = _render_py(SITE, pages, ctx)[0]
                    self.assertEqual("sb-cards-own" in html, expected is not None)
                    if expected:
                        self.assertIn(expected, html)
                    self.assertNotIn("x:y", html)

    def test_opening_row_dark_site(self):
        """A dark club site whose Home opens with a row: words in a plain panel beside a sponsor carousel."""
        theme = {"primary": "#ea580c", "background": "#1f2229", "text": "#ffffff", "secondary": "#8b92a0", "surface": "#2f3138", "heading_font": "oswald"}
        blocks = [
            {"id": "a", "type": "content", "props": {"heading": "Rowdy", "layout_bg_on": True, "layout_span": "2-3"}},
            {"id": "b", "type": "sponsors", "props": {"layout": "carousel", "arrows": "both", "levels": ["Court"], "layout_span": "1-3"}},
            {"id": "c", "type": "content", "props": {"heading": "Two"}}, {"id": "d", "type": "content", "props": {"heading": "Three"}},
        ]
        sponsors = [{"sponsor_id": str(i), "name": f"S{i}", "tier": "Court"} for i in range(3)]
        for path in ("", "about"):
            for toc in ("", "off"):
                pages = [{"page_id": "p", "title": "T", "path": path, "order": 0, "blocks": blocks}]
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "sponsors": sponsors, "info": {"sport": "basketball"}}
                site = dict(SITE, theme=dict(theme, toc=toc))
                self.assert_same(site, pages, ctx)
                html = _render_py(site, pages, ctx)[0]
                self.assertIn('<div class="sb-banner sb-banner-row', html)
                self.assertNotIn("sb-lay-panel", html)  # the plain panel gives way
                self.assertIn("sb-sponsor-carousel", html)
                self.assertEqual('class="sb-toc"' in html, toc == "")  # where every page has them
                self.assertEqual("sb-has-toc" in html.split("<body", 1)[1][:120], toc == "")
        self.assertIn("--sb-card-pad:20px", html)
        self.assertIn("--sb-foot:", html)
        # As round as the block's Border setting, alone, in a row, or as another block's heading.
        round_ = {"heading": "Rowdy", "layout_bg_on": True, "layout_rounded": True, "layout_radius": "large"}
        for first in ({"type": "content", "props": round_}, {"type": "content", "props": {**round_, "layout_span": "2-3"}}, {"type": "contact", "props": round_}):
            pages = [{"page_id": "p", "title": "T", "path": "about", "order": 0, "blocks": [{"id": "a", **first}]}]
            self.assert_same(site, pages, ctx)
            self.assertIn("sb-banner-r-large", _render_py(site, pages, ctx)[0])
        # A main column and sidebar isn't one banner; nor is a row with a schedule in it.
        for more in ([{"id": "e", "type": "content", "props": {"heading": "Under", "layout_span": "1-3"}}], None):
            row = blocks[:2] + more if more else [blocks[0], {"id": "f", "type": "feed", "props": {"types": ["games"], "layout_span": "1-3"}}]
            pages = [{"page_id": "p", "title": "T", "path": "", "order": 0, "blocks": row}]
            self.assert_same(site, pages, ctx)
            self.assertNotIn("sb-banner-main", _render_py(site, pages, ctx)[0])

    def test_banner_colors_and_sport(self):
        page = [{"page_id": "home", "title": "Home", "path": "", "order": 0, "blocks": [
            {"id": "a", "type": "content", "props": {"heading": "Hi", "banner": "on"}},
            {"id": "s", "type": "features", "props": {"heading": "Why", "fold": True, "items": [{"title": "A", "text": "B"}]}},
            {"id": "o", "type": "features", "props": {"heading": "Why", "collapse": True, "items": [{"title": "A", "text": "B"}]}}]}]
        themes = [
            {"primary": "#ffd400"}, {"primary": "#ffd400", "on_primary": "#112233"}, {"primary": "#0b3d2e", "secondary": "#ffd400"},
            {"primary": "#7a1420", "secondary": "#7a2030"}, {"primary": "#111111", "background": "#141414", "text": "#ffffff"},
            {"fonts": "modern", "button_shape": "pill"}, {"fonts": "clean"}, {"heading_font": "barlow-condensed", "fonts": "clean"},
            {"heading_font": "oswald"}, {"button_shape": "round"}, {"tag_news_color": "#b45309"},
            {"tag_event_color": "#ffee00", "tag_game_color": "secondary", "tag_result_color": "text", "tag_practice_color": "white", "button_color": "#ffee00"},
            {"button_color": "secondary", "button_text_color": "white", "filter_color": "#112233"}, {"button_color": "accent", "filter_color": "accent"},
            {"footer_bg": "#ffee00", "header_custom": "on", "header_bg": "secondary"},
        ]
        for theme in themes:
            for sport in ("swimming", "nope", "", 5):
                with self.subTest(theme=theme, sport=sport):
                    self.assert_same(dict(SITE, theme=theme), page, {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2027, "info": {"sport": sport}})
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2027}
        html = lambda theme: _render_py(dict(SITE, theme=theme), page, ctx)[0]  # noqa: E731
        self.assertIn("--sb-band-text:#141414", html({"primary": "#ffd400"}))
        self.assertIn("--sb-ink:var(--sb-text)", html({"primary": "#ffd400"}))
        self.assertNotIn("--sb-ink", html({"primary": "#0b3d2e"}))
        picked = html({"tag_event_color": "#ffee00", "button_color": "#112233"})
        self.assertIn("--sb-tag-event-text:var(--sb-tag-text, #141414)", picked)
        self.assertIn("--sb-button-text:#ffffff", picked)
        # The old default font and buttons are the new ones now.
        self.assertIn("Barlow Condensed", html({"fonts": "modern", "button_shape": "pill"}))
        self.assertNotIn("--sb-button-radius", html({"button_shape": "pill"}))
        self.assertIn("--sb-button-radius:999px", html({"button_shape": "round"}))
        self.assertEqual(html({}).count("<details"), 1)  # fold only, not the old collapse

    def test_analytics_on_published_pages_only(self):
        pages = [{"page_id": "home", "title": "Home", "path": "", "order": 0, "blocks": []}]
        for info in ({"analytics_ga": "G-ABC123XYZ", "analytics_pixel": "123456789012"}, {"analytics_ga": "G-ABC123XYZ"},
                     {"analytics_ga": 'G-1"><script>', "analytics_pixel": "12ab"}, {"analytics_pixel": ["1234567"]}, {}):
            for preview in (False, True):
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "info": info}
                self.assert_same(SITE, pages, ctx)
                self.assert_same(SITE, renderer.legal_pages(info), ctx)
        info = {"analytics_ga": "G-ABC123XYZ", "analytics_pixel": "123456789012"}
        published = _render_py(SITE, pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "info": info})[0]
        self.assertIn('gtag("config","G-ABC123XYZ")', published)
        self.assertIn('fbq("init","123456789012")', published)
        preview = _render_py(SITE, pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": True, "year": 2026, "info": info})[0]
        self.assertNotIn("gtag", preview)
        bad = _render_py(SITE, pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026,
                                       "info": {"analytics_ga": 'G-1"><script>'}})[0]
        self.assertNotIn("googletagmanager", bad)
        policy = renderer.cookie_policy(info)
        self.assertIn("# Analytics", policy)
        self.assertNotIn("does not use cookies for advertising, tracking, or analytics", policy)

    def test_html_block(self):
        samples = [
            "<h2>Tryouts</h2><p>Bring <b>water</b> &amp; shoes &copy; 2026 &#169; &#xA9; & more</p>",
            "<script>alert(1)</script><SCRIPT >x</ScRiPt ><p onclick=\"x\" class=\"y\" style=\"color:red\" id=z>ok</p>",
            "<a href=\"javascript:alert(1)\">x</a><a href=' JavaScript:1'>y</a><a href=\"&#106;avascript:1\">z</a>",
            "<a href=\"https://a.example/?x=1&amp;y=2\" title=t target=_blank>link</a><a href=mailto:a@b.example>m</a><a>no href</a>",
            "<div><p>unclosed<ul><li>one<li>two</ul>", "</p>stray</div></b>", "a < b & c > d <3 <", "<<p>>",
            "<img src=x onerror=alert(1)><img src=\"/u/a.png\" width=\"300px\" height=200 alt=\"A &quot;q&quot;\"><img alt=nosrc>",
            "<!-- hidden --><!DOCTYPE html><?xml ?><svg><script>1</script></svg>after<iframe src=//x></iframe><style>p{}",
            "<table><caption>C</caption><thead><tr><th colspan=2 rowspan=x>H</th></tr></thead><tbody><tr><td colspan=\"2\">1</td></tr></tbody></table>",
            "<ol start=3><li>x</li></ol><ol start=-1></ol><br/><hr /><pre><code>if (a < b) {}</code></pre><blockquote>q</blockquote>",
            "<P TITLE=x>Caps</P><A HREF=\"https://x.example\" HREF=\"javascript:1\">dup</A><span title=x>s</span>",
            "<custom-el>kept text</custom-el><form><input></form>after form<textarea><b>x</b></textarea>ok",
            "<p>Emoji 🏀 and ſcript <ſcript>x</ſcript> K</p>", "{{club.name}} <a href=\"{{club.instagram}}\">IG</a>",
            "", "   \n ", "<br>", "<script>", 5, None, ["<b>x</b>"],
        ]
        page = {"page_id": "h", "title": "HTML", "path": "", "blocks": [
            {"id": f"h{i}", "type": "html", "props": {"html": html}} for i, html in enumerate(samples)]}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026,
                                            "info": {"instagram": "https://instagram.com/club"}})

    def test_video_block(self):
        urls = [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=42", " https://m.youtube.com/watch?feature=x&v=dQw4w9WgXcQ&t=0012s ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://youtube.com/live/dQw4w9WgXcQ?start=90", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "http://www.youtube.com/embed/dQw4w9WgXcQ#t=5", "https://evil.example/watch?v=dQw4w9WgXcQ", "https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXc", "https://youtu.be/dQw4w9WgXcQQ", "javascript:alert(1)//youtu.be/dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ\"><script>alert(1)</script>", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://evil.example", "", 5, None,
        ]
        page = {"page_id": "v", "title": "Video", "path": "", "blocks": [
            {"id": f"v{i}", "type": "video", "props": {"url": url, "heading": NASTY if i == 0 else ("Highlights" if i % 2 else ""), "caption": "Cap" if i % 3 else ""}}
            for i, url in enumerate(urls)]}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})

    def test_fonts(self):
        for theme in ({}, {"fonts": "classic"}, {"heading_font": "oswald", "body_font": "lora"}, {"heading_font": "inter", "body_font": "inter"},
                      {"fonts": "classic", "heading_font": "montserrat"}, {"fonts": "friendly", "body_font": "dm-sans"},
                      {"heading_font": "comic-sans", "body_font": "x');}*{display:none"}, {"heading_font": "__proto__", "body_font": 5}):
            self.assert_same(dict(SITE, theme=theme), PAGES[:1], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})

    def test_contact_and_staff_blocks(self):
        info = {"email": "info@club.example", "phone": "(555) 010-0123", "address": "PO Box 9\nSpringfield",
                "street_address": "1 Court St & Main\r\nSpringfield <b>",
                "instagram": "https://instagram.com/club", "x": "https://x.com/club", "website": "javascript:alert(1)", "threads": ""}
        blocks = []
        for i, props in enumerate([
            {"heading": "Old", "email": "a@b.example", "staff": "all"},
            {"heading": "Club Info", "show": ["email", "phone", "street", "address", "socials", "map"]},
            {"heading": "Cards", "layout": "cards", "show": ["street", "email", "map"], "email": "typed@club.example", "street_address": "typed"},
            {"heading": "Inline", "layout": "inline", "show": ["phone", "socials", "bogus", 5]},
            {"heading": "Nothing", "show": []}, {"heading": "Bad", "show": "email", "layout": "grid", "staff": "coaches"},
        ]):
            blocks.append({"id": f"c{i}", "type": "contact", "props": props})
        for i, props in enumerate([
            {}, {"heading": "Coaches", "which": "coaches", "layout": "list"}, {"which": "admins", "layout": "table"},
            {"layout": "table", "fields": ["title", "email"]}, {"layout": "list", "fields": ["photo", "bio", "phone"]},
            {"layout": "cards", "fields": []}, {"layout": "cards", "fields": "photo", "which": "bogus"},
            {"layout": "list2"}, {"layout": "list2", "fields": ["title", "phone"], "which": "coaches"},
        ]):
            blocks.append({"id": f"s{i}", "type": "staff", "props": props})
        page = {"page_id": "c", "title": "Contact", "path": "", "blocks": blocks}
        for staff in (STAFF, []):
            for ctx_info in (info, None):
                for preview in (False, True):
                    ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "staff": staff}
                    if ctx_info is not None:
                        ctx["info"] = ctx_info
                    self.assert_same(SITE, [page], ctx)
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "staff": STAFF})
        self.assertIn('<ul class="sb-staff-list sb-staff-list-2">', html)  # the compact list in two columns

    def test_markdown(self):
        samples = [
            "# Big\n## Mid\n### Small\n#### Tiny\n####### seven\n#nospace\n# ",
            "**bold** *em* _em_ __strong__ ~~del~~ `code <b>` \\*lit\\* \\q",
            "***both*** **a *b* c** *a **b** c* **unclosed *also _also",
            "snake_case_name 2 * 3 * 4 a*b*c _x_y_ (_paren_) **  spaced** *trail *",
            "[ok](https://x.example) [rel](/p) [js](javascript:alert(1)) [js2](JaVaScRiPt:x) [e](mailto:a@b.c) [](x) [a [b](c)](d) [**b**](#h)",
            "- a\n* b\n+ c\n  more\n    deeper\n- \n-nospace\n1. one\n2) two\n\n07. seven\n1234567890. big",
            "> q1\n> q2\n>> nested\n> > > > > deep\n>\n> after",
            "```\n<script>alert(1)</script>\n  indented\n```\ntext\n```\nunclosed",
            "---\n***\n___\n- - -\n--\nPara\n---\nline\n- list right after",
            "😀**é**😀 _é_ *😀* ü_x_ü `😀` [😀](https://x.example/😀)",
            "tab\tsep\r\nwindows\r\rold mac\n\n\n   \n spaced  ",
            "<b onclick=x>&amp;</b> \" ' < > &",
            NASTY,
        ]
        blocks = [{"id": f"m{i}", "type": "content", "props": {"text": s}} for i, s in enumerate(samples)]
        blocks += [{"id": f"f{i}", "type": "features", "props": {"items": [{"title": "T", "text": s}]}} for i, s in enumerate(samples)]
        blocks += [{"id": "t", "type": "text", "props": {"body": samples[5]}}, {"id": "c", "type": "cta", "props": {"text": samples[1]}}]
        blocks += [{"id": f"h{size}", "type": "content", "props": {"heading": "H", "heading_size": size}} for size in ("small", "", "large", "xlarge", "bogus")]
        # Every other block's heading takes the same sizes (blockHeading / _block_heading).
        blocks += [{"id": f"hs{kind}{i}", "type": kind, "props": {"heading": "H", "heading_size": size}}
                   for kind in ("features", "video", "contact")
                   for i, size in enumerate(("small", "", "large", "xlarge", 5))]
        page = {"page_id": "m", "title": "M", "path": "", "blocks": blocks}
        self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})
        md = renderer._markdown
        self.assertEqual(md("One\ntwo\n\nThree"), "<p>One<br>two</p><p>Three</p>")
        self.assertEqual(md("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>")
        self.assertEqual(md("[x](javascript:y)"), '<p><a href="#">x</a></p>')
        self.assertEqual(md("<script>"), "<p>&lt;script&gt;</p>")
        self.assertEqual(md("snake_case and _it_"), "<p>snake_case and <em>it</em></p>")
        self.assertEqual(md("3. c\n4. d"), '<ol class="sb-md" start="3"><li>c</li><li>d</li></ol>')
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertNotIn("<script>alert", html)
        self.assertIn('<h3>H</h3>', html)
        self.assertIn('sb-content-xlarge', html)

    def test_payments_block(self):
        methods = [
            {"kind": "venmo", "account": "Rowdy", "purposes": ["support", "donation"], "note": NASTY},
            {"kind": "venmo", "account": "@Rowdy_Bulldogs", "label": "ignored", "url": "https://evil.example", "purposes": ["donation"]},
            {"kind": "venmo", "account": "bad name!", "purposes": ["donation"]},
            {"kind": "cashapp", "account": "$Club1", "purposes": ["donation"]}, {"kind": "cashapp", "account": "1bad", "purposes": ["donation"]},
            {"kind": "paypal", "account": "paypal.me/Club", "purposes": ["donation"]}, {"kind": "paypal", "account": "Club2", "purposes": ["support"]},
            {"kind": "paypal", "account": "x\" onclick=1", "purposes": ["donation"]},
            {"kind": "zelle", "label": "Zelle <b>", "account": NASTY, "purposes": ["support"]}, {"kind": "zelle", "account": "", "purposes": ["support"]},
            {"kind": "zelle", "account": "a@b.co", "url": "https://enroll.zellepay.com/qr-codes?data=x\"y", "qr": "https://u.example/q.png", "purposes": ["support"]},
            {"kind": "zelle", "account": "a@b.co", "url": "javascript:x", "qr": "javascript:x", "purposes": ["support"]},
            {"kind": "venmo", "account": "Rowdy", "qr": "/uploads/rel.png", "purposes": ["support"]},
            {"kind": "check", "account": "C", "qr": "https://u.example/q.png", "purposes": ["support"]},
            {"kind": "check", "account": "Rowdy Inc.", "purposes": ["donation"]}, {"kind": "check", "account": "", "purposes": ["donation"]},
            {"kind": "link", "label": "Donate by card", "url": "javascript:alert(1)", "purposes": ["donation"]},
            {"kind": "link", "label": "", "url": "https://pay.example/x", "purposes": ["donation"]},
            {"kind": "paypal", "account": "Club3", "purposes": "donation"},
            {"kind": ["venmo"], "account": "x", "purposes": ["donation"]}, {"kind": "bitcoin"}, "junk",
        ]
        blocks = [{"id": f"p{i}", "type": "payments", "props": props} for i, props in enumerate([
            {"heading": "All"}, {"purpose": "donation", "layout": "list"}, {"purpose": "support", "layout": "bogus"}, {"purpose": 5},
        ])]
        page = {"page_id": "p", "title": "Pay", "path": "", "blocks": blocks}
        for info in ({"payments": methods, "mailing_address": "PO Box 1\r\nTown"}, {"payments": methods, "mailing_address": "PO Box 2\nCity"}, {"payments": methods}, {}, {"payments": "x"}):
            for preview in (False, True):
                self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "info": info})

    def test_give_online_and_store(self):
        store = [
            {"item_id": "a1b2c3d4e5f6", "name": "Shirt <M>", "price_cents": 2550, "description": "Cotton", "image": "https://x.example/s.jpg", "on": "on",
             "sizes": ["YS", "<M>", 5, ""], "colors": ["Navy & Gold"]},
            {"item_id": "b1b2c3d4e5f6", "name": "Hat", "price_cents": 1000, "on": ""},
            {"item_id": "bad", "name": "Bad id", "price_cents": 1000, "on": "on"},
            {"item_id": "c1b2c3d4e5f6", "name": "Cap", "price_cents": "12", "image": "javascript:x", "on": "on", "sizes": "x", "colors": []}, "junk",
            {"item_id": "d1b2c3d4e5f6", "name": "Scarf", "price_cents": 1000, "on": "on", "start_date": "2026-11-01", "end_date": "2026-11-30"},
            {"item_id": "e1b2c3d4e5f6", "name": "Socks", "price_cents": 1000, "on": "on", "start_date": "soon", "end_date": 5},
        ]
        blocks = [{"id": f"g{i}", "type": t, "props": props} for i, (t, props) in enumerate([
            ("payments", {"online": "on"}), ("payments", {"online": "on", "purpose": "donation", "buttonText": "Donate"}),
            ("payments", {"online": True}), ("store", {}), ("store", {"layout": "list", "buttonText": "Order", "note": "**Pickup** at games"}),
        ])]
        page = {"page_id": "p", "title": "Give", "path": "", "blocks": blocks}
        for info in ({"store": store, "payments": [{"kind": "venmo", "account": "Club1", "purposes": ["donation"]}]}, {"store": "x"}, {}):
            for preview in (False, True):
                for sign_in in ("https://app.example/#/club/s1", ""):
                    self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026,
                                                    "info": info, "signInUrl": sign_in})
        html = _render_py(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "info": {"store": store},
                                         "signInUrl": "https://app.example/#/club/s1"})[0]
        self.assertIn('href="https://app.example/#/club/s1/give/donation">Donate</a>', html)
        self.assertIn('href="https://app.example/#/club/s1/store/a1b2c3d4e5f6">Buy</a>', html)
        for today, there in (("2026-10-31", False), ("2026-11-01", True), ("2026-11-30", True), ("2026-12-01", False), ("", False)):
            ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today, "info": {"store": store}}
            self.assert_same(SITE, [page], ctx)
            self.assertEqual("Scarf" in _render_py(SITE, [page], ctx)[0], there, today)
        self.assertIn("Shirt &lt;M&gt;", html)
        self.assertIn("Sizes: YS, &lt;M&gt; · Colors: Navy &amp; Gold</p>", html)
        self.assertNotIn("Hat", html)
        self.assertNotIn("javascript", html)

    def test_content_block(self):
        blocks = [{"id": f"c{i}", "type": "content", "props": props} for i, props in enumerate([
            {"heading": "Welcome", "heading_size": "large", "text": "Building players.", "buttonText": "Register", "buttonUrl": "/r",
             "image": "/u/h.png", "layout_align": "center", "layout_spacing": "roomy"},
            {"heading": "About", "text": "One.\n\nTwo\nlines."}, {"heading": "Join", "text": "Now", "buttonText": "Sign up", "buttonUrl": "javascript:x",
             "layout_bg_on": True},
            {"image": "/u/only.png"}, {"buttonText": "Just a button", "buttonUrl": "https://x.example"}, {}, {"text": "   \n  "},
            {"heading": NASTY, "heading_size": "huge", "text": NASTY, "image": "x');}*{color:red", "buttonText": 5},
            {"heading": "Toggle off", "show_button": False, "buttonText": "Hidden", "buttonUrl": "/x"},
            {"heading": "Toggle on", "show_button": True, "buttonText": "Shown", "buttonUrl": "/x"},
            {"heading": "Odd toggle", "show_button": "false", "buttonText": "Shown", "buttonUrl": "/x"},
        ])]
        page = {"page_id": "c", "title": "Content", "path": "", "blocks": blocks}
        for theme in ({}, {"block_align": "center", "block_width": "full"}):
            for preview in (False, True):
                self.assert_same(dict(SITE, theme=theme), [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        # The old full-width photo is gone (a photo Background replaced it).
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertNotIn("sb-has-image", html)
        self.assertNotIn("/u/only.png", html)

    def test_photos_block_renders_like_the_old_blocks(self):
        album_id = next(a["album_id"] for a in ALBUMS if isinstance(a, dict) and a.get("photos"))
        old = [
            {"id": "g", "type": "gallery", "props": {"heading": "Gym", "images": [{"src": "/u/a.png", "alt": "A"}]}},
            {"id": "a", "type": "album", "props": {"album": album_id}},
            {"id": "l", "type": "albums", "props": {"heading": "Photos", "limit": "2"}},
        ]
        source = {"gallery": "upload", "album": "album", "albums": "albums"}
        new = [{"id": b["id"], "type": "photos", "props": dict(b["props"], source=source[b["type"]])} for b in old]
        weird = [{"id": "w", "type": "photos", "props": {"source": src, "images": [{"src": "/u/b.png"}]}} for src in ("", "bogus", ["album"], 5)]
        ctx_py = {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "albums": ALBUMS}
        page = lambda blocks: {"page_id": "p", "title": "Home", "path": "", "blocks": blocks}  # noqa: E731
        self.assertEqual(renderer.render_page({"name": "S"}, [page(old)], page(old), ctx_py),
                         renderer.render_page({"name": "S"}, [page(new)], page(new), ctx_py))
        for preview in (False, True):
            self.assert_same(SITE, [page(new + weird)], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "albums": ALBUMS})

    def test_menu_dividers_and_children(self):
        pages = [
            {"page_id": "h", "title": "Home", "path": "", "order": 1, "blocks": []},
            {"page_id": "c0", "title": "Orphan child", "path": "o", "order": 0, "child": True, "blocks": []},
            {"page_id": "a", "title": "About", "path": "about", "order": 2, "blocks": []},
            {"page_id": "a1", "title": "Coaches", "path": "coaches", "order": 3, "child": True, "blocks": []},
            {"page_id": "a2", "title": NASTY, "path": "mission", "order": 4, "child": True, "blocks": []},
            {"page_id": "d1", "title": "", "path": "divider-1", "order": 5, "divider": True, "blocks": []},
            {"page_id": "x", "title": "Hidden", "path": "x", "order": 6, "showInNav": False, "blocks": []},
            {"page_id": "x1", "title": "Child of hidden", "path": "x1", "order": 7, "child": True, "blocks": []},
            {"page_id": "d2", "title": "Teams <b>", "path": "divider-2", "order": 8, "divider": True, "blocks": []},
            {"page_id": "t", "title": "Store", "path": "store", "order": 9, "link": "https://shop.example", "child": "yes", "blocks": []},
            {"page_id": "t1", "title": "Shop child", "path": "shop", "order": 10, "child": True, "blocks": []},
            {"page_id": "d3", "title": "Hidden divider", "path": "divider-3", "order": 11, "divider": "true", "showInNav": False, "blocks": []},
            # A label with sub-pages after it is a menu heading.
            {"page_id": "d4", "title": "Events", "path": "divider-4", "order": 12, "divider": True, "blocks": []},
            {"page_id": "e1", "title": "Tryouts", "path": "tryouts", "order": 13, "child": True, "blocks": []},
            {"page_id": "e2", "title": "Camps", "path": "camps", "order": 14, "child": True, "link": "https://camps.example", "blocks": []},
        ]
        for nav in ("top", "side", "split"):  # each page is rendered as the current one
            ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026}
            site = dict(SITE, theme={"nav": nav})
            self.assertEqual(_render_js(site, pages, ctx), _render_py(site, pages, ctx))
        html = renderer.render_page({"name": "S"}, pages, pages[3], {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertIn('<div class="sb-nav-group sb-has-active"><a href="/s/about/"', html)
        self.assertIn('<span class="sb-nav-divider" role="separator"></span>', html)
        self.assertIn('<span class="sb-nav-divider sb-nav-label">Teams &lt;b&gt;</span>', html)
        self.assertIn('<div class="sb-nav-group"><a class="sb-nav-heading" tabindex="0">Events</a><div class="sb-nav-sub"><a href="/s/tryouts/" data-page-id="e1">Tryouts</a>'
                      '<a href="https://camps.example" target="_blank" rel="noopener" data-page-id="e2">Camps</a></div></div>', html)
        heading = renderer.render_page({"name": "S"}, pages, pages[13], {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertIn('<div class="sb-nav-group sb-has-active"><a class="sb-nav-heading" tabindex="0">Events</a>', heading)

    def test_feed_block(self):
        """Schedule & News: every layout, type mix, and team choice, with hostile props, in both renderers."""
        type_sets = [None, ["games"], ["results"], ["practices", "events"], ["news"], ["games", "results", "practices", "events", "news"],
                     [], ["events", "news", "bogus", 5], "games", ["results", "news"]]
        layouts = ["list", "cards", "featured", "compact", "table", "calendar", "bogus", None]
        blocks = []
        for i, types in enumerate(type_sets):
            for j, layout in enumerate(layouts):
                props = {"heading": "Feed", "layout": layout, "moreText": "All", "moreUrl": "/s/news/"}
                if types is not None:
                    props["types"] = types
                if (i + j) % 3 == 0:
                    props["team"] = "t1"
                if (i + j) % 4 == 1:
                    props["team_filter"] = "off"
                if (i + j) % 5 == 2:
                    props["calendar"] = "calendar" if j % 2 else "list"
                if (i + j) % 7 == 3:
                    props["limit"] = "2"
                if (i + j) % 6 == 4:
                    props["days"] = "14"
                if (i + j) % 8 == 5:
                    props["show_button"] = (i + j) % 3 == 0  # the switch off, or on
                blocks.append({"id": f"f{i}-{j}", "type": "feed", "props": props})
        page = {"page_id": "f", "title": "Feed", "path": "", "blocks": blocks}
        for today in (TODAY, "2026-11-20", "", "bad"):
            teams = TEAMS + [{"team_id": "t1", "name": "Black", "division": " 14U\n", "order": 3}]
            for team_list in (TEAMS, [dict(t, division=d) if isinstance(t, dict) else t for t, d in zip(teams, ("U12", NASTY, 5, "", "\u00a0"))]):
                self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today,
                                                "schedule": SCHEDULE + NEWS_EVENTS, "news": NEWS, "teams": team_list, "locations": LOCATIONS,
                                                "albums": ALBUMS})

    def test_feed_button_switch(self):
        # "Show a button": off hides it; on, or unset with text, shows it.
        blocks = [{"id": f"b{i}", "type": "feed", "props": dict({"types": ["news"], "moreText": "All news", "moreUrl": "/s/news/"}, **extra)}
                  for i, extra in enumerate([{}, {"show_button": True}, {"show_button": False}, {"show_button": True, "moreText": ""}])]
        page = {"page_id": "f", "title": "Feed", "path": "", "blocks": blocks}
        self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "news": NEWS})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "news": NEWS})
        self.assertEqual(html.count('<p class="sb-post-more">'), 2)
        off = html.split('data-block-id="b2">')[1].split("</section>")[0]
        self.assertNotIn("sb-post-more", off)
        on = html.split('data-block-id="b1">')[1].split("</section>")[0]
        self.assertIn('<p class="sb-post-more"><a class="sb-button" href="/s/news/">All news</a></p>', on)

    def test_feed_order_and_kinds(self):
        page = {"page_id": "f", "title": "Feed", "path": "", "blocks": [
            {"id": "a", "type": "feed", "props": {"types": ["games", "results", "events", "news"], "layout": "compact"}},
            {"id": "b", "type": "feed", "props": {"types": ["games", "news"], "layout": "table"}}]}
        rows = [{"game_id": "g1", "kind": "game", "team_id": "t1", "date": "2026-12-11", "opponent": "Eagles"},
                {"game_id": "g2", "kind": "game", "team_id": "t1", "date": "2026-12-08", "opponent": "Hawks", "our_score": "54",
                 "opponent_score": "48"},
                {"game_id": "e1", "kind": "event", "team_id": "", "date": "2026-12-20", "title": "Banquet"}]
        news = [{"post_id": "n1", "title": "Tryout results", "date": "2026-12-09", "body": "B"}]
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY,
                                                                   "schedule": rows, "news": news,
                                                                   "teams": [{"team_id": "t1", "name": "Black", "division": "14U", "order": 1}]})
        compact = html[html.index('data-block-id="a"'):html.index('data-block-id="b"')]
        # Upcoming first, soonest first (Dec 11 game, Dec 20 event), then past
        # ones, newest first (Dec 9 story, Dec 8 result).
        order = [compact.index(t) for t in ("vs Eagles", "Banquet", "Tryout results", "vs Hawks")]
        table = html[html.index('data-block-id="b"'):]
        self.assertLess(table.index("vs Eagles"), table.index("Tryout results"))  # the table too
        self.assertIn("Black (14U): vs Eagles", compact)  # the team's name and division
        self.assertEqual(order, sorted(order))
        self.assertIn('<span class="sb-post-tag sb-tag-result">Result</span>', compact)
        self.assertIn('<span class="sb-post-tag sb-tag-news">News</span>', compact)
        self.assertIn('<span class="sb-post-extra"><span class="sb-result sb-result-win">W 54–48</span></span>', compact)
        table = html[html.index('data-block-id="b"'):]
        self.assertIn('class="sb-kind-news"', table)  # a story as a table row
        self.assertNotIn(">Home<", table.split("Tryout results")[1].split("</tr>")[0])  # not treated as a game

    def test_schedule_days_ahead(self):
        rows = [{"game_id": f"g{i}", "kind": kind, "team_id": "t1", "date": date, "opponent": "X", "title": "E"}
                for i, (kind, date) in enumerate([("game", "2026-12-12"), ("game", "2026-12-19"), ("game", "2026-12-26"), ("event", "2027-01-10"),
                                                   ("game", "2027-02-27"), ("game", "2027-03-12"), ("practice", "2027-06-01"), ("game", "2026-11-30")])]
        teams = [{"team_id": "t1", "name": "Black", "order": 1}]
        blocks = [{"id": f"s{i}", "type": "schedule", "props": {"heading": "S", "team": "", "show": show, "layout": layout, "days": days}}
                  for i, (show, layout, days) in enumerate([("upcoming", "table", "7"), ("upcoming", "cards", "14"), ("all", "compact", "30"),
                                                             ("upcoming", "table", "90"), ("results", "table", "7"), ("upcoming", "table", "5"),
                                                             ("upcoming", "table", 30), ("upcoming", "table", "")])]
        page = {"page_id": "s", "title": "Schedule", "path": "", "blocks": blocks}
        for today in ("2026-12-12", "2026-12-31", "2027-02-28", "", "bad"):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today,
                                            "schedule": rows, "teams": teams})

    def test_news_popups(self):
        album_id = next(a["album_id"] for a in ALBUMS if isinstance(a, dict) and a.get("photos"))
        news = [{"post_id": "n1", "title": "Big win", "date": "2026-12-01", "body": "First.\n\nSecond <b>para</b>.", "image": "/u/n.png", "album_id": album_id},
                {"post_id": "n2", "title": NASTY, "date": "2026-12-02", "body": NASTY, "album_id": "missing"}]
        events = [{"game_id": "e1", "kind": "event", "title": "Picnic", "date": TODAY, "details": "Bring food", "link": "https://x.example/p",
                   "album_id": album_id, "team_id": ""},
                  {"game_id": "e2", "kind": "event", "title": "Bad link", "date": TODAY, "link": "javascript:alert(1)", "team_id": ""}]
        blocks = [{"id": f"b{i}", "type": "news", "props": {"layout": layout, "show": "both", "moreUrl": more}}
                  for i, (layout, more) in enumerate([("cards", ""), ("featured", "/s/news/"), ("compact", ""), ("list", "")])]
        page = {"page_id": "n", "title": "News", "path": "", "blocks": blocks}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": TODAY,
                                            "news": news, "schedule": events, "albums": ALBUMS})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY,
                                                                   "news": news, "schedule": events, "albums": ALBUMS})
        self.assertEqual(html.count("<script"), 1)
        self.assertNotIn("javascript:", html)
        self.assertIn('<dialog class="sb-post-dialog" id="sb-dlg-b0-n1"', html)
        self.assertIn('href="/s/news/#news-n1" data-dialog="sb-dlg-b1-n1"', html)  # no-JS fallback: the "Link to" page
        self.assertIn('<a class="sb-button" href="https://x.example/p">More info</a>', html)
        self.assertIn(f'href="/s/photos/{album_id}/">View the album', html)
        self.assertNotIn('id="sb-dlg-b3-', html)  # List shows the whole item; no popups

    def test_story_fields_never_pass_as_markup(self):
        # `extra` and `place_html` are renderer-built markup for games; a
        # story row holding either is escaped like any text, in every news
        # layout.
        news = [{"post_id": "n1", "title": "Story", "date": "2026-12-01", "location": "Gym",
                 "extra": "<script>alert(1)</script>", "place_html": "<img src=x onerror=alert(2)>"}]
        blocks = [{"id": f"f{i}", "type": "feed", "props": {"types": ["news"], "layout": layout}}
                  for i, layout in enumerate(["list", "cards", "featured", "compact", "calendar"])]
        blocks += [{"id": f"n{i}", "type": "news", "props": {"layout": layout, "show": "news"}}
                   for i, layout in enumerate(["list", "cards", "featured", "compact"])]
        page = {"page_id": "n", "title": "News", "path": "", "blocks": blocks}
        self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "news": news})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "news": news})
        self.assertEqual(html.count("<script"), 1)
        self.assertNotIn("<img src=x", html)
        self.assertIn('<p class="sb-post-where">Gym</p>', html)

    def test_blanks_filled_and_words_that_read(self):
        """No photo: initials. No logo and no name asked for: the name. One
        uploaded picture keeps its Heading. A custom panel the page's words
        wouldn't read on brings its own."""
        site = {"slug": "s", "name": "S", "theme": {"text": "#ffffff", "background": "#1f2229"}}
        blocks = [
            {"id": "a", "type": "staff", "props": {"layout": "list", "fields": ["photo"]}},
            {"id": "b", "type": "roster", "props": {"teams": ["t1"], "layout": "cards"}},
            {"id": "c", "type": "sponsors", "props": {"layout": "cards", "show": []}},
            {"id": "d", "type": "image", "props": {"heading": "Our gym", "source": "upload", "images": [{"src": "/u/a.png"}]}},
            {"id": "e", "type": "content", "props": {"text": "x", "layout_bg_on": True, "layout_bg_color": "custom", "layout_bg_hex": "#ffee00"}},
            {"id": "f", "type": "content", "props": {"text": "x", "layout_bg_on": True, "layout_bg_color": "custom", "layout_bg_hex": "#123abc"}},
        ]
        page = {"page_id": "h", "title": "Home", "path": "", "blocks": blocks}
        data = {"today": "2026-06-01", "teams": [{"team_id": "t1", "name": "Black"}],
                "staff": [{"name": "Marcus Reed", "show_on_site": True, "roles": ["coach"]}],
                "players": [{"player_id": "p", "team_id": "t1", "first_name": "Owen", "last_name": "Patel", "number": ""}],
                "sponsors": [{"sponsor_id": "s", "name": "Corner Cafe"}]}
        self.assert_same(site, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, **data})
        html = renderer.render_page(site, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, **data})
        self.assertIn('<div class="sb-staff-avatar sb-person-initials" aria-hidden="true">MR</div>', html)
        self.assertIn('sb-player-nophoto">OP</div>', html)
        self.assertIn("<h3>Corner Cafe</h3>", html)
        self.assertIn('<h2>Our gym</h2><figure class="sb-figure">', html)
        self.assertIn('style="--sb-panel-bg:#ffee00;--sb-panel-text:#141414"', html)
        self.assertIn('style="--sb-panel-bg:#123abc"', html)

    def test_background_panels(self):
        combos = [
            {"layout_bg_on": True}, {"layout_bg_on": True, "layout_bg_color": "accent", "layout_border": True, "layout_rounded": True},
            {"layout_bg_on": True, "layout_bg_color": "custom", "layout_bg_hex": "#123abc", "layout_rounded": True},
            {"layout_bg_on": True, "layout_bg_color": "custom", "layout_bg_hex": "red;}*{display:none"},
            {"layout_bg_on": True, "layout_bg_kind": "photo", "layout_bg_photo": "/u/bg.png", "layout_border": True},
            {"layout_bg_on": True, "layout_bg_kind": "photo", "layout_bg_photo": "javascript:x"},
            {"layout_bg_on": True, "layout_bg_kind": "photo", "layout_bg_photo": "x') ;}*{color:red"},
            {"layout_bg_on": "true", "layout_border": True}, {"layout_bg_on": False, "layout_bg_color": "accent"},
            {"layout_bg_on": True, "layout_bg_color": "secondary", "layout_border": True},
            {"layout_bg_on": True, "layout_bg_color": "toString"}, {"layout_bg_on": True, "layout_bg_color": ["accent"]},
            {"layout_bg_on": True, "layout_rounded": True, "layout_radius": "small"},
            {"layout_bg_on": True, "layout_rounded": True, "layout_radius": "large", "layout_border": True},
            {"layout_bg_on": True, "layout_rounded": True, "layout_radius": "huge"}, {"layout_bg_on": True, "layout_radius": "large"},
        ]
        blocks = [{"id": f"p{i}", "type": kind, "props": dict(base, **c)}
                  for i, c in enumerate(combos)
                  for kind, base in (("content", {"heading": "H", "text": "T"}), ("photos", {"source": "upload", "images": [{"src": "/u/a.png"}]}))]
        page = {"page_id": "b", "title": "Backgrounds", "path": "", "blocks": blocks}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        # Dark text wouldn't read on it, so the panel brings its own.
        self.assertIn('<div class="sb-inner" style="--sb-panel-bg:#123abc;--sb-panel-text:#ffffff">', html)
        self.assertNotIn("display:none", html)
        self.assertNotIn("javascript:", html)
        self.assertEqual(html.count("<script"), 1)

    def test_schedule_calendar(self):
        rows = [{"game_id": f"g{i}", "kind": kind, "team_id": team, "date": date, "time": time, "opponent": "Hawks", "title": "Picnic",
                 "home_away": "away" if i % 2 else "home"}
                for i, (kind, team, date, time) in enumerate([
                    ("game", "t1", "2026-12-12", "18:00"), ("practice", "t2", "2026-12-12", "17:00"), ("event", "", "2026-12-25", ""),
                    ("game", "t2", "2027-01-31", "09:30"), ("game", "t1", "2027-02-01", ""), ("game", "t1", "2028-02-29", "12:00"),
                    ("game", "t1", "2026-11-30", "")])]
        teams = [{"team_id": "t1", "name": "Black", "order": 1}, {"team_id": "t2", "name": "White", "order": 2}]
        blocks = [{"id": f"s{i}", "type": "schedule", "props": {"heading": "S", "team": team, "show": show, "layout": layout, "calendar": cal}}
                  for i, (team, show, layout, cal) in enumerate([("", "all", "table", "list"), ("", "upcoming", "cards", "calendar"),
                                                                  ("t1", "all", "compact", "calendar"), ("", "results", "table", "list"),
                                                                  ("", "all", "table", "bogus"), ("", "all", "table", "")])]
        page = {"page_id": "s", "title": "Schedule", "path": "", "blocks": blocks}
        for today in ("2026-12-12", "2030-01-01"):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today,
                                            "schedule": rows, "teams": teams})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                   "today": "2026-12-12", "schedule": rows, "teams": teams})
        self.assertIn("<h3 class=\"sb-month\">February 2028</h3>", html)
        self.assertEqual(html.count("<script"), 1)
        # One month at a time: every month from Nov 2026 to Feb 2028 (16),
        # opening on today's (December 2026); the empty ones say so.
        self.assertEqual(html.count('<div class="sb-cal-month"><div class="sb-cal-nav">'), 4)  # four calendar blocks, one month open each
        self.assertIn('<div class="sb-cal-month"><div class="sb-cal-nav"><button type="button" data-cal-go="-1" aria-label="Previous month">‹</button>'
                      '<h3 class="sb-month">December 2026</h3>', html)
        self.assertIn('<h3 class="sb-month">June 2027</h3>', html)  # a month with nothing on
        self.assertIn("Nothing this month.", html)
        later = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                    "today": "2030-01-01", "schedule": rows, "teams": teams})
        self.assertIn('<div class="sb-cal-month"><div class="sb-cal-nav"><button type="button" data-cal-go="-1" aria-label="Previous month">‹</button>'
                      '<h3 class="sb-month">February 2028</h3><button type="button" data-cal-go="1" aria-label="Next month" disabled>›</button>', later)

    def test_schedule_paging(self):
        rows = [{"game_id": f"g{i}", "kind": "game", "team_id": "t1" if i % 3 else "t2", "opponent": f"Team {i}",
                 "date": f"2027-0{(i // 9) + 1}-{(i % 9) * 3 + 1:02d}", "time": "18:00", "our_score": "50" if i < 4 else "", "opponent_score": "40" if i < 4 else ""}
                for i in range(25)]
        teams = [{"team_id": "t1", "name": "Black", "order": 1}, {"team_id": "t2", "name": "White", "order": 2}]
        cases = [("table", "all", "", "on", ""), ("cards", "upcoming", "", "on", "4"), ("compact", "results", "", "on", "1"),
                 ("table", "all", "t1", "on", "8"), ("table", "all", "", "on", "list"), ("cards", "all", "", "", "6"), ("compact", "all", "", "on", "100")]
        blocks = [{"id": f"p{i}", "type": "schedule", "props": {"layout": layout, "show": show, "team": team, "paging": paging,
                                                                "limit": "" if limit == "list" else limit, "calendar": "list" if limit == "list" else ""}}
                  for i, (layout, show, team, paging, limit) in enumerate(cases)]
        page = {"page_id": "p", "title": "Schedule", "path": "", "blocks": blocks}
        self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": "2027-01-05",
                                        "schedule": rows, "teams": teams})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                   "today": "2027-01-05", "schedule": rows, "teams": teams})
        self.assertIn('<div class="sb-pager" data-pages="3" data-page="1" data-size="10">', html)  # 25 rows, 10 a page
        self.assertIn('<div class="sb-month-group" data-page-hidden>', html)  # a month only on page 2+
        self.assertIn("‹ Earlier", html)
        self.assertIn("‹ Newer", html)  # results run newest first
        self.assertEqual(html.count("<script"), 1)

    def test_news_paging(self):
        news = [{"post_id": f"n{i}", "title": f"Story {i}", "date": f"2026-{(i % 12) + 1:02d}-0{(i % 9) + 1}", "body": "B",
                 "end_date": "2026-02-01" if i % 3 == 0 else ""} for i in range(15)]
        blocks = [{"id": f"b{i}", "type": "news", "props": {"layout": layout, "show": show, "paging": paging, "limit": limit}}
                  for i, (layout, show, paging, limit) in enumerate([("cards", "news", "on", "4"), ("list", "both", "on", ""), ("compact", "news", "on", "10"),
                                                                     ("featured", "news", "on", "3"), ("cards", "news", "", "4"), ("cards", "news", "on", "20")])]
        page = {"page_id": "n", "title": "News", "path": "", "blocks": blocks}
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": "2026-11-15", "news": news, "schedule": NEWS_EVENTS}
        self.assert_same(SITE, [page], ctx)
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-11-15",
                                                                   "news": news, "schedule": NEWS_EVENTS})
        # News always pages: the 9 current stories (between "Goes up" and
        # "Comes down"), "How many" a page where a block still has one, else 6.
        self.assertIn('<div class="sb-pager" data-pages="3" data-page="1" data-size="4">', html)
        # "Events & news": one list (5 events + 9 stories), 6 a page.
        self.assertIn('<div class="sb-pager" data-pages="3" data-page="1" data-size="6">', html)
        self.assertNotIn("Story 0<", html)  # came down Feb 1: never shown, paging or not
        self.assertNotIn("Story 3<", html)
        self.assertNotIn("Story 11<", html)  # not up until Dec 3
        self.assertEqual(html.count("<script"), 1)

    def test_sponsors_block(self):
        sponsors = [
            {"sponsor_id": "a", "name": "Bright Smiles", "kind": "Orthodontics · Thousand Oaks", "website": "https://smiles.example", "tier": "Gold",
             "logo": "/u/s.png", "order": 2},
            {"sponsor_id": "b", "name": "Corner Cafe", "tier": "Silver", "website": "javascript:x", "order": 1},
            {"sponsor_id": "c", "name": NASTY, "kind": NASTY, "tier": "Retired tier", "order": 3},
            {"sponsor_id": "d", "name": "", "tier": "Gold"}, {"sponsor_id": "e", "name": "Ace Hardware", "tier": "Gold", "order": 2},
            "junk",
        ]
        blocks = [{"id": f"s{i}", "type": "sponsors", "props": props} for i, props in enumerate([
            {"heading": "Our sponsors", "layout": "tiers"}, {"heading": "Spotlight", "layout": "spotlight", "moreText": "All sponsors", "moreUrl": "/s/sponsors/"},
            {"layout": "bogus"}])]
        page = {"page_id": "sp", "title": "Sponsors", "path": "", "blocks": blocks}
        for tiers in (["Gold", "Silver"], None, [], ["Silver", 5, "Gold"]):
            for spons in (sponsors, []):
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "sponsors": spons}
                if tiers is not None:
                    ctx["sponsor_tiers"] = tiers
                self.assert_same(SITE, [page], ctx)
        html = renderer.render_page({"name": "Bulldogs"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                          "sponsors": sponsors, "sponsor_tiers": ["Gold", "Silver"]})
        self.assertLess(html.index(">Gold</h3>"), html.index(">Silver</h3>"))
        self.assertLess(html.index(">Silver</h3>"), html.index(">Other sponsors</h3>"))
        self.assertIn("Thank you for supporting Bulldogs.", html)
        self.assertNotIn("javascript:", html)
        self.assertEqual(html.count("<script"), 1)

    def test_registration_block(self):
        programs = [
            {"program_id": "a", "name": "Spring club", "summary": "Two practices a week.\n\nTournaments.", "location": "Northside",
             "season": "Spring 2027", "status": "open", "opens": "2026-05-01", "closes": "2026-07-01", "fee_cents": 15000,
             "monthly_cents": 9000, "months": 4, "divisions": [{"name": "12U", "schedule": "Mon & Wed", "fee_cents": 15000, "monthly_cents": 9000},
                                                              {"name": "14U", "schedule": "", "fee_cents": 20050, "monthly_cents": 0}, "junk"]},
            {"program_id": "b", "name": "Summer camp", "status": "open", "opens": "2026-08-01", "closes": "", "fee_cents": 0,
             "monthly_cents": 0, "months": 0, "divisions": []},
            {"program_id": "c", "name": "Winter clinic", "status": "closed", "opens": "", "closes": "", "fee_cents": 5000, "divisions": "x"},
            {"program_id": "d", "name": "Ended", "status": "open", "opens": "", "closes": "2026-01-01", "fee_cents": 100},
            {"program_id": "e", "name": NASTY, "summary": NASTY, "location": NASTY, "season": NASTY, "status": "open",
             "fee_cents": "900", "monthly_cents": True, "months": "3", "divisions": [{"name": NASTY, "schedule": NASTY}]},
            {"program_id": "f", "name": "", "status": "open"}, "junk",
        ]
        blocks = [{"id": f"r{i}", "type": "registration", "props": props} for i, props in enumerate([
            {"heading": "Register"}, {"layout": "list", "include": "all"}, {"layout": "bogus", "show": ["price", "dates"]},
            {"show": [], "buttonText": "Sign up"}, {"show": "price", "include": "bogus"},
            {"note": "**New?** Email {{club.email}}"}, {"note": " \n "},
        ])]
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        site = dict(SITE, info={"email": "hi@club.example"})
        for today in ("2026-06-01", "2026-09-01", ""):
            for preview in (False, True):
                for progs in (programs, [], None):
                    for url in ("https://app.example/#/club/x", "javascript:x", None):
                        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": today, "info": site["info"]}
                        if progs is not None:
                            ctx["programs"] = progs
                        if url is not None:
                            ctx["signInUrl"] = url
                        self.assert_same(site, [page], ctx)
        html = renderer.render_page(site, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01",
                                                         "programs": programs, "info": site["info"],
                                                         "sign_in_url": "https://app.example/#/club/x"})
        self.assertIn('<div class="sb-program sb-program-open"><h3>Spring club</h3><p class="sb-program-meta">Spring 2027 · Northside</p>'
                      '<p class="sb-program-when">Registration open until Jul 1, 2026</p>'
                      '<p class="sb-program-price">$150 registration + $90/month for 4 months</p>', html)
        self.assertIn("<li>12U · Mon &amp; Wed</li><li>14U · $200.50 registration</li>", html)
        self.assertIn('Registration opens Aug 1, 2026', html)
        self.assertIn('<a class="sb-button" href="https://app.example/#/club/x/register">Register</a>', html)
        self.assertNotIn(">Winter clinic<", html.split('data-block-id="r1"')[0])  # closed: only with include all
        self.assertIn(">Winter clinic<", html)
        self.assertNotIn("$9 ", html)  # a fee that isn't a number

    def test_sponsor_packages_block(self):
        levels = [
            {"name": "Gold", "price_cents": 150000, "description": "Top partners.\n\nSeen everywhere.", "benefits": ["Large logo", "", 5, "3 events"],
             "start_date": "2026-01-01", "end_date": "2026-12-31"},
            {"name": "Gold", "price_cents": 160000, "period": NASTY, "start_date": "2027-01-01", "end_date": "2027-12-31"},
            {"name": "Silver", "price_cents": 75050, "benefits": "not a list"},
            {"name": "Later", "price_cents": 100, "start_date": "2027-01-01"},
            {"name": "Ended", "end_date": "2026-03-01"}, {"name": "Open end", "start_date": "2026-01-01", "period": 5}, {"name": "Until", "end_date": "2026-11-30"},
            {"name": NASTY, "description": NASTY, "benefits": [NASTY], "price_cents": -5},
            {"name": "Odd", "price_cents": "900", "start_date": "nope", "end_date": "2026-02-30"},
            {"name": "Free", "price_cents": 0}, {"name": "Big", "price_cents": 123456789}, {"name": "Flag", "price_cents": True},
            {"name": ""}, "junk",
        ]
        names = [lv["name"] for lv in levels if isinstance(lv, dict) and lv["name"]] + ["Name only"]
        blocks = [{"id": f"k{i}", "type": "packages", "props": props} for i, props in enumerate([
            {"heading": "Become a sponsor"}, {"layout": "list", "levels": ["Gold", "Ended", 5]}, {"layout": "bogus", "show": ["price"]}, {"show": ["dates"]},
            {"show": [], "buttonText": "Join", "buttonUrl": "mailto:{{club.email}}"}, {"show": "price", "buttonText": "Go", "buttonUrl": "javascript:x"},
            {"note": "**Questions?** Email {{club.email}}"}, {"note": " \n "}, {"levels": ["Nobody"]},
        ])]
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        site = dict(SITE, info={"email": "hi@club.example"})
        for today in ("2026-06-01", "2027-06-01", ""):
            for preview in (False, True):
                for lv in (levels, [], None):
                    for tiers in (names, ["Gold", 5, ""], [], None):
                        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": today, "info": site["info"]}
                        if lv is not None:
                            ctx["sponsor_levels"] = lv
                        if tiers is not None:
                            ctx["sponsor_tiers"] = tiers
                        self.assert_same(site, [page], ctx)
        html = renderer.render_page(site, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01",
                                                         "sponsor_levels": levels, "sponsor_tiers": names, "info": site["info"]})
        self.assertIn('<div class="sb-package"><h3>Gold</h3><p class="sb-package-when">Jan 1, 2026 – Dec 31, 2026</p><p class="sb-package-price">$1,500</p>'
                      '<div class="sb-package-desc"><p>Top partners.</p><p>Seen everywhere.</p></div>'
                      '<ul class="sb-package-benefits"><li>Large logo</li><li>3 events</li></ul></div>', html)
        self.assertIn("$750.50", html)
        self.assertIn("$1,234,567.89", html)
        self.assertIn('<p class="sb-package-price">$0</p>', html)
        self.assertIn('<h3>Later</h3><p class="sb-package-when">From Jan 1, 2027</p>', html)  # to buy ahead
        self.assertIn('Jan 1, 2027 – Dec 31, 2027</p><p class="sb-package-price">$1,600</p>', html)  # Gold again, next year
        self.assertIn('<h3>Until</h3><p class="sb-package-when">Until Nov 30, 2026</p>', html)
        prices = html.split('data-block-id="k2"')[1].split('data-block-id="k3"')[0]  # show: price alone
        self.assertNotIn("Until Nov", prices)
        self.assertIn("From Jan 1, 2027", prices)  # but not without the dates it needs
        self.assertIn("Jan 1, 2026 – Dec 31, 2026", prices)
        self.assertNotIn(">Ended<", html)
        self.assertIn(">Odd<", html)  # dates that don't parse are ignored
        self.assertNotIn("$9", html)  # a price that isn't a number
        self.assertIn('</div></div><div class="sb-packages-cta"><a class="sb-button" href="mailto:hi@club.example">Join</a></div>', html)
        self.assertEqual(html.count(">Join</a>"), 1)  # one button for the block, not one per package
        self.assertNotIn('data-block-id="k8"', html)  # no level left: published pages skip it
        self.assertNotIn("javascript:", html)
        self.assertIn('<div class="sb-package"><h3>Name only</h3></div>', html)  # a level without details still shows
        self.assertEqual(html.count("<script"), 1)
        # Buy buttons (`online` "on"): only levels with a price and an id, only with a sign-in link.
        ids = [dict(lv, level_id=f"{n:08x}-0000-4000-8000-000000000000") if isinstance(lv, dict) else lv for n, lv in enumerate(levels)]
        ids.append({"name": "Bad id", "price_cents": 500, "level_id": "../x"})
        buy_blocks = [{"id": f"b{i}", "type": "packages", "props": props} for i, props in enumerate([
            {"online": "on"}, {"online": "on", "buyText": NASTY}, {"online": "yes"}, {"online": "on", "show": []}])]
        buy_page = {"page_id": "p", "title": "P", "path": "", "blocks": buy_blocks}
        for url in ("https://app.example/#/club/s1", "javascript:alert(1)", None):
            for preview in (False, True):
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": "2026-06-01",
                       "info": site["info"], "sponsor_levels": ids, "sponsor_tiers": names + ["Bad id"]}
                if url:
                    ctx["signInUrl"] = url
                self.assert_same(site, [buy_page], ctx)
        bought = renderer.render_page(site, [buy_page], buy_page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01",
                                                                   "sponsor_levels": ids, "sponsor_tiers": names + ["Bad id"], "info": site["info"],
                                                                   "sign_in_url": "https://app.example/#/club/s1"})
        self.assertIn('<p class="sb-package-buy"><a class="sb-button" href="https://app.example/#/club/s1/sponsor/00000000-0000-4000-8000-000000000000">Buy</a></p>', bought)
        self.assertNotIn("/sponsor/../x", bought)
        self.assertNotIn('data-block-id="b2"', bought.split("sb-package-buy")[-1])  # "yes" isn't on
        # No tiers saved: the default level names, as the Sponsors block.
        bare = renderer.render_page(site, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01"})
        self.assertIn("<h3>Friend of the Program</h3>", bare)

    def test_sponsor_messages_and_sponsored_events(self):
        sponsors = [
            {"sponsor_id": "a", "name": "Bright Smiles", "tier": "Gold", "order": 1, "website": "https://smiles.example",
             "message": "Free checkups for players.\nCall us!\n\nGo Bulldogs"},
            {"sponsor_id": "b", "name": "Corner Cafe", "tier": "Silver", "order": 2, "website": "javascript:x", "message": NASTY},
            {"sponsor_id": "c", "name": "Ended", "tier": "Gold", "order": 3, "end_date": "2026-01-01", "message": "Gone"},
            {"sponsor_id": "d", "name": "Blank", "tier": "Gold", "order": 4, "message": " \n "},
            {"sponsor_id": "e", "name": "Odd", "tier": "Gold", "order": 5, "message": 7},
        ]
        events = [
            {"game_id": "e1", "kind": "event", "title": "Smile Day", "date": "2026-06-10", "sponsor_id": "a", "details": "Fun"},
            {"game_id": "e2", "kind": "event", "title": "Cafe Night", "date": "2026-06-11", "sponsor_id": "b"},
            {"game_id": "e3", "kind": "event", "title": "Old Sponsor", "date": "2026-06-12", "sponsor_id": "c"},
            {"game_id": "e4", "kind": "event", "title": "Missing", "date": "2026-06-13", "sponsor_id": "zzz"},
            {"game_id": "e5", "kind": "event", "title": "Odd id", "date": "2026-06-14", "sponsor_id": 5},
            {"game_id": "g1", "kind": "game", "opponent": "Rivals", "team_id": "t", "date": "2026-06-15", "sponsor_id": "a"},
        ]
        blocks = [{"id": f"s{i}", "type": "sponsors", "props": props} for i, props in enumerate([
            {"layout": "cards"}, {"layout": "spotlight"}, {"layout": "tiers", "show": ["name", "message"]},
            {"layout": "cards", "show": ["name", "kind"]}, {"layout": "carousel", "show": ["message"]},
        ])]
        blocks += [{"id": f"f{i}", "type": "feed", "props": {"types": ["games", "events"], "layout": layout}}
                   for i, layout in enumerate(("list", "cards", "compact", "calendar", "table"))]
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        teams = [{"team_id": "t", "name": "Black"}]
        for today in ("2026-06-01", ""):
            for spons in (sponsors, []):
                self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today,
                                                "sponsors": spons, "schedule": events, "teams": teams})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01",
                                                         "sponsors": sponsors, "schedule": events, "teams": teams})
        self.assertIn('<div class="sb-sponsor-message"><p>Free checkups for players.<br>Call us!</p><p>Go Bulldogs</p></div>', html)
        self.assertNotIn('<div class="sb-sponsor-message"></div>', html)  # whitespace and non-strings: none
        self.assertIn('<p class="sb-post-sponsor">Sponsored by <a href="https://smiles.example" rel="noopener">Bright Smiles</a></p>', html)
        self.assertIn('<p class="sb-post-sponsor">Sponsored by Corner Cafe</p>', html)  # unsafe website: no link
        # Only events of sponsors showing today: not games, ended or unknown sponsors.
        self.assertEqual(html.count('<p class="sb-post-sponsor">'), html.count("Sponsored by Corner Cafe") + html.count(">Bright Smiles</a></p>"))
        self.assertNotIn("Sponsored by Ended", html)
        self.assertNotIn("javascript:", html)
        self.assertEqual(html.count("<script"), 1)

    def test_sponsor_cards_levels_dates_and_content_sponsor(self):
        sponsors = [
            {"sponsor_id": "a", "name": "Gold Now", "tier": "Gold", "order": 1, "start_date": "2026-01-01", "end_date": "2026-12-31",
             "website": "https://gold.example"},
            {"sponsor_id": "b", "name": "Gold Later", "tier": "Gold", "order": 2, "start_date": "2027-01-01"},
            {"sponsor_id": "c", "name": "Silver Ended", "tier": "Silver", "order": 3, "end_date": "2026-03-01"},
            {"sponsor_id": "d", "name": "Silver Open", "tier": "Silver", "order": 4, "start_date": "not a date", "end_date": "2026-02-30"},
            {"sponsor_id": "e", "name": NASTY, "tier": NASTY, "order": 5, "logo": "/u/l.png", "website": "https://x.example"},
            {"sponsor_id": "f", "name": "Old tier", "tier": "Bronze", "order": 6},
        ]
        blocks = [{"id": f"s{i}", "type": "sponsors", "props": props} for i, props in enumerate([
            {"layout": "cards"}, {"layout": "cards", "levels": ["Silver"]}, {"layout": "tiers", "levels": ["Gold", "Bronze", 5]},
            {"layout": "spotlight", "levels": ["Gold"]}, {"layout": "cards", "levels": "Gold"}, {"layout": "cards", "levels": ["Nobody"]},
            # What each card shows, and the thank-you line.
            {"layout": "cards", "show": [], "thanks": "Thanks, {{club.name}} fans!"}, {"layout": "spotlight", "show": ["name", 5], "thanks": ""},
            {"layout": "tiers", "show": ["tier", "kind", "link"], "thanks": NASTY}, {"layout": "cards", "show": "name", "thanks": 7},
            # Logo size; the text is Markdown, and only whitespace is none.
            {"layout": "cards", "logo_size": "m", "thanks": "**Thanks** to [{{club.name}}](https://x.example)\n\nGo team"},
            {"layout": "spotlight", "logo_size": "l", "thanks": " \n\t "}, {"layout": "tiers", "logo_size": "xl"},
            # The carousel: one row of cards.
            {"layout": "carousel", "logo_size": "m", "thanks": "Thanks!"}, {"layout": "carousel", "levels": ["Nobody"]},
            {"layout": "carousel", "arrows": "on"}, {"layout": "carousel", "arrows": True},
            {"layout": "carousel", "arrows": "dots"}, {"layout": "carousel", "arrows": "both", "seconds": "8"},
            {"layout": "carousel", "seconds": "99"},
        ])]
        # The Content block's sponsor was removed: old blocks' settings are ignored.
        blocks += [{"id": f"c{i}", "type": "content", "props": dict({"heading": "H", "text": "Body"}, **props)} for i, props in enumerate([
            {"sponsor_on": True}, {"sponsor_on": True, "sponsor_level": "Silver", "sponsor_side": "left", "sponsor_width": "25"},
        ])]
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        for today in ("2026-06-01", "2027-06-01", ""):
            for preview in (False, True):
                self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": today,
                                                "sponsors": sponsors, "sponsor_tiers": ["Gold", "Silver"]})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01",
                                                         "sponsors": sponsors, "sponsor_tiers": ["Gold", "Silver"]})
        self.assertNotIn("Gold Later", html)  # not started
        self.assertNotIn("Silver Ended", html)  # ended
        self.assertIn("Silver Open", html)  # dates that don't parse are ignored
        self.assertIn('<section class="sb-block sb-content" data-block-id="c1"><div class="sb-inner"><div class="sb-content-body"><h2>H</h2>', html)
        # The logo links to the website; `show: []` leaves only the logo.
        self.assertIn('<div class="sb-sponsor"><a class="sb-sponsor-logo-link" href="https://x.example" rel="noopener" aria-label=', html)
        self.assertRegex(html, r'data-block-id="s6">.*?<div class="sb-sponsor"><a class="sb-sponsor-logo-link" [^>]*><img [^>]*></a></div>')
        self.assertRegex(html, r'data-block-id="s6">.*?<div class="sb-sponsor-thanks"><p>Thanks, [^<]+ fans!</p></div></div></section>')
        self.assertRegex(html, r'data-block-id="s13"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel" data-carousel="15000"><div class="sb-carousel-track"><div class="sb-sponsor">'
                               r'.*?</div></div><div class="sb-sponsor-thanks"><p>Thanks!</p></div></div></section>')
        self.assertRegex(html, r'data-block-id="s14">.*?No sponsors listed yet')
        # Arrows only with "on"; none by default.
        self.assertIn('data-block-id="s15"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel" data-carousel="15000"><button type="button" '
                      'class="sb-carousel-go sb-carousel-prev" data-carousel-go="-1" aria-label="Previous">‹</button>', html)
        self.assertNotIn('data-block-id="s16"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel" data-carousel="15000"><button', html)
        # Scrolling: indicators alone, then arrows and indicators.
        self.assertIn('data-block-id="s17"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel sb-carousel-dotted" data-carousel="15000"><div class="sb-carousel-track">', html)
        self.assertIn('data-block-id="s18"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel sb-carousel-dotted" data-carousel="8000"><button', html)
        self.assertIn('data-block-id="s19"><div class="sb-inner"><div class="sb-carousel sb-sponsor-carousel" data-carousel="15000">', html)  # out of range: 15
        self.assertEqual(html.count("sb-carousel-go"), 4)
        self.assertEqual(html.count('<div class="sb-carousel-dots"></div>'), 2)
        # No logo: the name links instead. No "Visit website" text any more.
        self.assertIn('<h3><a href="https://gold.example" rel="noopener">Gold Now</a></h3>', html)
        self.assertNotIn("Visit website", html)
        self.assertIn('<section class="sb-block sb-sponsors sb-logo-m" data-block-id="s10">', html)
        self.assertIn('<section class="sb-block sb-sponsors sb-logo-l" data-block-id="s11">', html)
        self.assertIn('<section class="sb-block sb-sponsors" data-block-id="s12">', html)
        self.assertRegex(html, r'data-block-id="s10">.*?<div class="sb-sponsor-thanks"><p><strong>Thanks</strong> to <a href="https://x.example">')
        # Old blocks thank supporters under a Spotlight only; "" or blank turns it off.
        self.assertEqual(html.count('class="sb-sponsor-thanks"'), 5)  # s3, s6, s8, s10, s13
        self.assertNotIn("sb-content-split", html)
        self.assertNotIn("Sponsored", html)
        self.assertEqual(html.count("<script"), 1)

    def test_feed_calendar_list_and_compact_popups(self):
        rows = [{"game_id": "g1", "kind": "game", "team_id": "t1", "date": "2026-12-16", "time": "18:00", "opponent": "Eagles", "location": "Main Gym",
                 "address": "1 Main St"},
                {"game_id": "p1", "kind": "practice", "team_id": "t1", "date": "2026-12-17", "time": "17:30", "end_time": "19:00", "notes": "Bring water"},
                {"game_id": "e1", "kind": "event", "team_id": "", "date": "2026-12-20", "end_date": "2026-12-21", "title": "Banquet", "details": "Dinner"}]
        news = [{"post_id": "n1", "title": "Tryouts", "date": "2026-12-09", "body": "Sign up"}]
        teams = [{"team_id": "t1", "name": "Black", "division": "14U", "order": 1}]
        blocks = [{"id": layout, "type": "feed", "props": {"types": ["games", "practices", "events", "news"], "layout": layout, **extra}}
                  for layout, extra in (("calendar", {}), ("list", {}), ("compact", {}), ("cards", {"calendar": "list"}), ("list", {"team": "t1"}))]
        blocks[-1]["id"] = "one"
        page = {"page_id": "f", "title": "Feed", "path": "", "blocks": blocks}
        for today in (TODAY, "2026-12-18", ""):
            self.assert_same({"name": "S"}, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": today,
                                                    "schedule": rows, "news": news, "teams": teams})
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY,
                                                                   "schedule": rows, "news": news, "teams": teams})
        cal = html[html.index('data-block-id="calendar"'):html.index('data-block-id="list"')]
        # Calendar items: start time, team, tag; each opens its popup.
        self.assertIn('<a class="sb-cal-link" href="#sb-dlg-calendar-cal-p1" data-dialog="sb-dlg-calendar-cal-p1"><span class="sb-cal-time">5:30 PM</span>'
                      '<span class="sb-cal-team">Black (14U)</span><span class="sb-post-tag sb-tag-practice">Practice</span></a>', cal)
        self.assertIn('id="sb-dlg-calendar-cal-p1"', cal)
        self.assertIn('id="sb-dlg-calendar-cal-n1"', cal)
        self.assertIn("<p>Bring water</p>", cal)  # the details are in the popup
        self.assertNotIn("Eagles</li>", cal)
        # List: the tag beside the title, the date and time under it; opens a popup.
        lst = html[html.index('data-block-id="list"'):html.index('data-block-id="compact"')]
        self.assertIn('<h3 class="sb-post-head"><a class="sb-post-link" href="#sb-dlg-list-g1" data-dialog="sb-dlg-list-g1">Black (14U): vs Eagles</a>'
                      '<span class="sb-post-tag sb-tag-game">Game</span></h3>', lst)
        self.assertIn('<p class="sb-post-meta">6:00 PM</p><p class="sb-post-where"><a href="https://www.google.com/maps/search/?api=1&amp;query=1%20Main%20St" target="_blank" rel="noopener">Main Gym</a></p>', lst)
        self.assertIn('<div class="sb-date"><span>Wed</span><strong>16</strong><span>Dec</span></div>', lst)
        self.assertIn('id="sb-dlg-list-g1"', lst)
        # Calendar beside a list (the switch) gets its own popups.
        both = html[html.index('data-block-id="cards"'):html.index('data-block-id="one"')]
        self.assertIn('id="sb-dlg-cards-g1"', both)
        self.assertIn('id="sb-dlg-cards-cal-g1"', both)
        # The popup has everything: the place with its map link, and on a
        # one-team block (whose titles leave the team out) the team.
        self.assertIn('<p class="sb-post-meta"><span class="sb-post-tag sb-tag-game">Game</span>Wed, Dec 16 · 6:00 PM</p>'
                      '<p class="sb-post-where"><a href="https://www.google.com/maps/search/?api=1&amp;query=1%20Main%20St" target="_blank" '
                      'rel="noopener">Main Gym</a></p>', lst)
        one = html[html.index('data-block-id="one"'):]
        self.assertIn('<h2 id="sb-dlg-one-g1-title">vs Eagles</h2><p class="sb-post-where">Black (14U)</p>', one)

    def test_team_names_filter_dropdown_and_toc(self):
        teams = [{"team_id": f"t{i}", "name": f"Team {i}", "division": f" {10 + i}U " if i % 2 else "", "order": i} for i in range(8)]
        games = [{"game_id": f"g{i}", "kind": "game", "team_id": f"t{i}", "date": "2026-07-01", "opponent": "Eagles"} for i in range(8)]
        roster = [{"player_id": "p1", "team_id": "t1", "first_name": "Ann", "last_name": "Lee"}, {"player_id": "p2", "team_id": "t2", "first_name": "Bo", "last_name": "Kim"}]
        blocks = [
            {"id": "a", "type": "content", "props": {"heading": "Welcome {{club.name}}", "text": "Hi"}},
            {"id": "b", "type": "feed", "props": {"heading": "Schedule", "types": ["games"], "layout": "table"}},
            {"id": "c", "type": "schedule", "props": {"heading": "  ", "layout": "cards"}},
            {"id": "d", "type": "roster", "props": {"heading": "<Roster>", "teams": ["t1", "t2"]}},
        ]
        few = {"id": "e", "type": "feed", "props": {"types": ["games"], "layout": "cards"}}
        for nav in ("top", "side", "split"):
            for toc in ("", "off", "nope"):
                site = dict(SITE, theme=dict(SITE["theme"], nav=nav, toc=toc))
                for page_blocks in (blocks, blocks[:1], blocks[:2], [few]):
                    page = {"page_id": "p", "title": "P", "path": "", "blocks": page_blocks}
                    for n in (2, 3, 4, 8):
                        self.assert_same(site, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": "2026-06-01",
                                                        "teams": teams[:n], "schedule": games[:n], "players": roster})
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-06-01", "teams": teams, "schedule": games, "players": roster}
        html = renderer.render_page(dict(SITE, name="Bulldogs"), [page], page, ctx)
        self.assertIn('<option value="t1">Team 1 (11U)</option>', html)  # 8 teams: a drop-down
        self.assertNotIn('data-filter="t1"', html)
        self.assertIn('<h3 class="sb-roster-team-name">Team 1 (11U)</h3>', html)
        self.assertIn('<nav class="sb-toc" aria-label="On this page"><p class="sb-toc-title">On this page</p><ul>'
                      '<li><a href="#sb-a">Welcome Bulldogs</a></li><li><a href="#sb-b">Schedule</a></li><li><a href="#sb-d">&lt;Roster&gt;</a></li></ul></nav>', html)
        self.assertIn('<section id="sb-a" class="sb-block sb-content', html)
        self.assertNotIn('id="sb-c"', html)  # a blank heading isn't listed
        ctx3 = dict(ctx, teams=teams[:3], schedule=games[:3])  # 3 teams: buttons
        html = renderer.render_page(SITE, [page], page, ctx3)
        self.assertIn('<button type="button" data-filter="t1" aria-pressed="false">Team 1 (11U)</button>', html)
        self.assertNotIn('class="sb-team-select"', html)
        off = dict(SITE, theme=dict(SITE["theme"], toc="off"))
        self.assertNotIn('class="sb-toc', renderer.render_page(off, [page], page, ctx))
        one = {"page_id": "p", "title": "P", "path": "", "blocks": blocks[:3]}  # only 2 with headings
        html = renderer.render_page(SITE, [one], one, ctx)
        self.assertNotIn('class="sb-toc', html)
        self.assertNotIn('<section id=', html)

    def test_text_styles(self):
        themes = [
            {},
            {"body_size": "xl", "h1_size": "s", "h2_size": "l", "h3_size": "xl", "h1_weight": "regular", "h2_weight": "semibold",
             "h1_font": "body", "h3_font": "body", "h1_case": "upper", "h2_case": "upper", "heading_spacing": "wide",
             "h1_color": "accent", "h2_color": "#ff0000", "h3_color": "text", "link_color": "text", "link_underline": "hover",
             "button_color": "#00AA00", "button_shape": "square", "button_case": "upper", "button_effect": "shadow"},
            {"secondary": "#e11d48", "surface": "#f4f1ea", "h1_color": "secondary", "button_color": "secondary"},
            {"button_text_color": "#1d2330"}, {"button_text_color": "text", "button_color": "#ffd400"}, {"button_text_color": "white"},
            {"button_text_color": "red;}a{color:red"}, {"h1_color": "white"},
            {"title_weight": "regular", "title_font": "body", "title_case": "upper", "title_color": "#ff0000"}, {"title_color": "auto", "title_weight": "x"},
            {"h1_font": "oswald", "h2_font": "lora", "h3_font": "body", "title_font": "playfair-display", "heading_font": "inter"},
            {"h1_font": "oswald", "h2_font": "oswald", "title_font": "__proto__", "h3_font": "comic-sans"},
            {"on_primary": "#1d2330", "primary": "#f5e663"}, {"on_primary": "black;}x{y:z"},
            {"title_color": "accent", "header_custom": "on", "header_bg": "accent"},
            {"secondary": "red;}*{x:1", "surface": ["#ffffff"], "link_color": "secondary"},
            {"h1_size": "huge", "h1_color": "red", "h2_color": "#fff", "button_shape": "1px;}body{display:none", "link_color": "#abcdef\n",
             "h3_color": "accent;--x:1", "button_color": ["#000000"], "h1_weight": "__proto__", "block_align": "justify"},
            {"button_effect": "groove"}, {"button_effect": "outset"}, {"button_effect": "none"}, {"button_effect": "inset;}a{b:c"},
        ]
        effect = lambda theme: renderer.render_page(dict(SITE, theme=theme), PAGES[:1], PAGES[0], {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertIn(";--sb-button-effect:inset 3px 3px 0 rgba(255,255,255,.5),inset -3px -3px 0 rgba(0,0,0,.5),0 3px 0 rgba(0,0,0,.5),0 10px 18px rgba(0,0,0,.45)}", effect({"button_effect": "shadow"}))
        for theme in ({}, {"button_effect": "none"}, {"button_effect": "inset;}a{b:c"}):
            self.assertNotIn("--sb-button-effect", effect(theme))
        for theme in themes:
            self.assert_same(dict(SITE, theme=theme), PAGES[:2], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})

    def test_header_and_footer(self):
        info = {"email": " hi@club.example ", "phone": "(555) 010-0123", "instagram": "https://instagram.com/club",
                "facebook": "javascript:alert(1)", "youtube": NASTY, "privacy": "# We respect you\n\n- no **selling**", "terms": " \n\t "}
        themes = [
            {"header_style": "banner", "header_tagline": NASTY, "header_logo_size": "l", "footer_contact": "on", "footer_socials": "on"},
            {"header_style": "banner", "nav": "side", "footer_contact": "on"},
            {"header_style": "banner", "nav": "split", "header_tagline": "Go", "footer_socials": "on"},
            {"nav": "split"}, {"nav": "toString"},
            {"header_style": "banner", "header_logo_size": "huge", "header_tagline": ["x"], "footer_socials": True},
            {"header_style": "__proto__", "header_logo_size": "constructor", "footer_contact": "yes"},
            # Footer colors, as the header's.
            {"footer_bg": "accent"}, {"footer_bg": "light", "footer_text": "secondary"}, {"footer_bg": "#112233", "footer_text": "#ffeedd", "footer_contact": "on"},
            {"footer_text": "accent"}, {"footer_bg": "red;}*{x:y", "footer_text": ["white"]}, {"footer_bg": "page", "footer_text": "auto"},
        ]
        for theme in themes:
            for ctx_info in (info, {}, None):
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026}
                if ctx_info is not None:
                    ctx["info"] = ctx_info
                self.assert_same(dict(SITE, theme=theme), PAGES[:1], ctx)
                self.assert_same(dict(SITE, theme=theme, logo=""), PAGES[:1], ctx)

    def test_header_and_footer_defaults_are_unchanged(self):
        ctx = {"base_path": "/s/", "css_href": "/c.css", "preview": False, "year": 2026, "info": {"email": "a@b.co"}}
        html = renderer.render_page({"name": "Club"}, PAGES[:1], PAGES[0], ctx)
        self.assertIn('<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="/s/">Club</a>', html)
        # Every footer links the platform's Cookie policy.
        self.assertIn('<footer class="sb-footer"><div class="sb-inner sb-footer-full"><span>&copy; 2026 Club</span>'
                      '<span class="sb-footer-legal"><a href="/s/legal/privacy/">Privacy policy</a><a href="/s/legal/cookies/">Cookie policy</a></span></div></footer>', html)
        footer = lambda theme: renderer.render_page({"name": "Club", "theme": theme}, PAGES[:1], PAGES[0], ctx)
        self.assertIn('<footer class="sb-footer sb-ftr sb-ftr-filled" style="--sb-ftr-bg:var(--sb-primary);--sb-ftr-text:var(--sb-band-text)">', footer({"footer_bg": "accent"}))
        self.assertIn('<footer class="sb-footer sb-ftr sb-ftr-filled" style="--sb-ftr-bg:var(--sb-surface, color-mix(in srgb, var(--sb-text) 5%, var(--sb-bg)))">',
                      footer({"footer_bg": "light"}))
        self.assertIn('<footer class="sb-footer sb-ftr" style="--sb-ftr-text:#ffeedd">', footer({"footer_text": "#ffeedd"}))
        self.assertIn('<footer class="sb-footer"><div', footer({"footer_bg": "red;}*{x:y"}))
        banner = renderer.render_page({"name": "Club", "theme": {"header_style": "banner", "header_tagline": "<Go>", "footer_contact": "on"}},
                                      PAGES[:1], PAGES[0], ctx)
        self.assertIn('<header class="sb-header sb-header-banner sb-logo-m">', banner)
        self.assertIn('<span class="sb-tagline">&lt;Go&gt;</span>', banner)
        self.assertIn('<span class="sb-footer-contact"><a href="mailto:a@b.co">a@b.co</a></span>', banner)
        legal = renderer.render_page({"name": "Club"}, PAGES[:1], PAGES[0], dict(ctx, info={"privacy": "Our policy", "terms": "Our terms"}))
        self.assertIn('<span class="sb-footer-legal"><a href="/s/legal/privacy/">Privacy policy</a><a href="/s/legal/terms/">Terms</a>'
                      '<a href="/s/legal/cookies/">Cookie policy</a></span>', legal)
        blank = renderer.render_page({"name": "Club"}, PAGES[:1], PAGES[0], dict(ctx, info={"privacy": " \n ", "terms": ["x"], "cookies": "Club's own"}))
        self.assertIn('<span class="sb-footer-legal"><a href="/s/legal/privacy/">Privacy policy</a>'
                      '<a href="/s/legal/cookies/">Cookie policy</a></span>', blank)
        side = renderer.render_page({"name": "Club", "theme": {"header_style": "banner", "nav": "side"}}, PAGES[:1], PAGES[0], ctx)
        self.assertNotIn("sb-header-banner", side)
        custom = renderer.render_page({"name": "Club", "theme": {"header_custom": "on", "header_icon": "off", "header_bg": "accent", "nav": "split",
                                                                  "header_signin": "header", "header_signin_label": "up"}},
                                      PAGES[:1], PAGES[0], dict(ctx, sign_in_url="https://app.example/#/club/x"))
        self.assertIn('<header class="sb-header sb-hdr sb-hdr-filled sb-hdr-title-s sb-hdr-left sb-hdr-icon-s sb-hdr-links-beside"'
                      ' style="--sb-hdr-bg:var(--sb-primary);--sb-hdr-text:var(--sb-band-text)">', custom)
        self.assertIn('<a class="sb-signin sb-signin-top" href="https://app.example/#/club/x">Sign up</a>', custom)
        self.assertNotIn('<a class="sb-signin" href', custom)  # "header": not in the sidebar too
        split = renderer.render_page({"name": "Club", "theme": {"header_style": "banner", "nav": "split"}}, PAGES[:1], PAGES[0], ctx)
        self.assertIn('<body class="sb-nav-split sb-header-fixed">', split)  # Header + side menu keeps its header in place
        top = renderer.render_page({"name": "Club", "theme": {"header_fixed": "on"}}, PAGES[:1], PAGES[0], ctx)
        self.assertIn('<body class="sb-nav-top sb-header-fixed sb-has-toc">', top)  # this page has a table of contents
        loose = renderer.render_page({"name": "Club", "theme": {"nav": "split", "header_fixed": "off"}}, PAGES[:1], PAGES[0], ctx)
        self.assertIn('<body class="sb-nav-split">', loose)
        self.assertIn('<header class="sb-header sb-header-banner sb-logo-m">', split)

    def test_external_link_pages(self):
        pages = [
            {"page_id": "h", "title": "Home", "path": "", "blocks": [{"id": "a", "type": "text", "props": {"body": "Hi"}}]},
            {"page_id": "s", "title": "Store", "path": "store", "link": " https://rowdy.myshopify.com/x?a=1&b=2 ", "blocks": [
                {"id": "b", "type": "text", "props": {"body": "hidden"}}]},
            {"page_id": "q", "title": "Bad", "path": "bad", "link": 'https://x"onmouseover=1', "blocks": []},
            {"page_id": "w", "title": "Http", "path": "http", "link": "http://insecure.example", "blocks": []},
            {"page_id": "n", "title": "Odd", "path": "odd", "link": ["https://x.example"], "showInNav": False, "blocks": []},
        ]
        for preview in (False, True):
            self.assert_same(SITE, pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        html = renderer.render_page(SITE, pages, pages[0], {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertIn('<a href="https://rowdy.myshopify.com/x?a=1&amp;b=2" target="_blank" rel="noopener" data-page-id="s">Store</a>', html)
        self.assertIn('href="/s/bad/"', html)  # an unsafe link is ignored

    def test_legal_pages(self):
        infos = [{"privacy": "# Privacy\n\nWe keep **nothing**.\n\n<script>alert(1)</script>", "terms": NASTY,
                  "email": "hi@club.example", "mailing_address": " PO Box 1\r\n\n\t Town, ST <b>x</b> **y** [z](javascript:1) "},
                 {"privacy": "Only privacy", "terms": "   ", "street_address": "1 Main St\rTown"},
                 {"privacy": 5, "terms": "Terms only", "email": ["x"], "mailing_address": " \n\t "}, {}]
        for info in infos:
            self.assert_same(SITE, PAGES[:1] + renderer.legal_pages(info),
                             {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "info": info})
        self.assertEqual([p["path"] for p in renderer.legal_pages(infos[0])], ["legal/privacy", "legal/terms", "legal/cookies"])
        self.assertEqual([p["path"] for p in renderer.legal_pages(infos[2])], ["legal/privacy", "legal/terms", "legal/cookies"])
        self.assertEqual([p["path"] for p in renderer.legal_pages({})], ["legal/privacy", "legal/cookies"])
        # The cookie policy is the platform's: a club can't replace it.
        cookies = next(p for p in renderer.legal_pages({"cookies": "<b>mine</b>"}) if p["path"] == "legal/cookies")
        html = renderer.render_page(SITE, PAGES[:1], cookies, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "info": {"cookies": "<b>mine</b>"}})
        self.assertIn("<h1>Cookie policy</h1><p>Last updated: December 19, 2026</p>", html)
        self.assertIn("<h2>The short version</h2>", html)
        self.assertNotIn("mine", html)
        html = renderer.render_page(SITE, PAGES[:1], renderer.legal_pages(infos[0])[0], {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "info": infos[0]})
        # The privacy policy is the platform's too, ending with the club's
        # contacts; a club's own text is ignored.
        self.assertIn("<h1>Privacy policy</h1><p>Last updated: December 29, 2026</p>", html)
        self.assertNotIn("We keep", html)
        self.assertIn("<li><strong>Email:</strong> hi@club.example</li>", html)
        self.assertIn("<li><strong>Mail:</strong> PO Box 1, Town, ST &lt;b&gt;x&lt;/b&gt; <strong>y</strong>", html)
        self.assertNotIn("javascript:", html)
        self.assertEqual(html.count("<script"), 1)
        street = renderer.render_page(SITE, PAGES[:1], renderer.legal_pages(infos[1])[0], {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "info": infos[1]})
        self.assertIn("<li><strong>Mail:</strong> 1 Main St, Town</li>", street)
        self.assertNotIn("<strong>Email:", street)

    def test_block_layout(self):
        blocks = []
        for i, props in enumerate([
            {}, {"layout_align": "center"}, {"layout_align": "right", "layout_width": "wide"}, {"layout_width": "full"}, {"layout_width": "narrow", "layout_spacing": "roomy"},
            {"content_align": "right"}, {"content_align": "center", "layout_align": "right"}, {"content_align": "bogus", "layout_align": "center"},
            {"content_align": "", "layout_position": "left", "layout_width": "narrow"}, {"layout_position": "right"}, {"layout_position": "center"},
            {"layout_position": ["left"], "content_align": 5},
            {"layout_spacing": "compact", "layout_bg_on": True}, {"layout_bg_on": True, "layout_bg_color": "accent", "layout_align": "left"},
            {"layout_align": "bogus", "layout_width": 5, "layout_spacing": None, "layout_bg_on": "none"},
        ]):
            for block_type, base in (("text", {"heading": f"T{i}", "body": "x"}), ("hero", {"heading": f"H{i}", "align": "left"}),
                                     ("image", {"src": "/u/a.png", "width": "narrow"}), ("cta", {"heading": "C", "buttonText": "B", "buttonUrl": "/x"})):
                blocks.append({"id": f"{block_type}{i}", "type": block_type, "props": dict(base, **props)})
        page = {"page_id": "l", "title": "Layout", "path": "", "blocks": blocks}
        for theme in ({}, {"block_align": "center", "block_width": "wide", "block_spacing": "compact"},
                      {"block_align": "right", "block_width": "full", "block_spacing": "huge"},
                      {"block_position": "left"}, {"block_position": "right"}, {"block_position": "middle"}):
            for preview in (False, True):
                self.assert_same(dict(SITE, theme=theme), [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        # Block alignment and Content width were removed: old site and block
        # settings are ignored.
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026}
        html = renderer.render_page(dict(SITE, theme={"block_position": "left", "block_width": "wide"}), [page], page, ctx)
        self.assertIn('class="sb-block sb-text" data-block-id="text0"', html)
        self.assertIn('class="sb-block sb-text sb-lay-sp-roomy" data-block-id="text4"', html)
        self.assertNotIn("sb-pos-", html)
        self.assertNotIn("sb-lay-w-", html)

    def test_gaps_title_bars_bands_and_backgrounds(self):
        panel = {"layout_bg_on": True, "layout_span": "1-2"}
        blocks = [{"id": f"b{i}", "type": t, "props": props} for i, (t, props) in enumerate([
            ("content", {"heading": "Bar", "text": "Body", "layout_bar": "black", **panel}),
            ("feed", {"heading": "Small bar", "heading_size": "small", "types": ["news"], "layout_bar": "accent", **panel}),
            ("content", {"heading": "Only a heading", "layout_bar": "secondary", "layout_bg_on": True, "layout_rounded": True, "layout_radius": "small"}),
            ("content", {"heading": "No panel", "text": "x", "layout_bar": "black"}),
            ("content", {"heading": "Bad bar", "text": "x", "layout_bar": "purple", "layout_bg_on": True}),
            ("content", {"heading": "Large", "heading_size": "xlarge", "layout_bar": "black", "layout_bg_on": True}),
            ("content", {"text": "No heading", "layout_bar": "black", "layout_bg_on": True}),
            ("hero", {"heading": "Hero keeps its own", "layout_bar": "black", "layout_bg_on": True}),
            ("staff", {"heading": NASTY, "layout_bar": "accent", "layout_bg_on": True, "layout_rounded": True}),
            # A custom color, with words that read on it; a bad color means no bar.
            ("content", {"heading": "Dark custom", "layout_bar": "custom", "layout_bar_hex": "#1E3A8A", "layout_bg_on": True}),
            ("content", {"heading": "Light custom", "layout_bar": "custom", "layout_bar_hex": "#ffd400", "layout_bg_on": True}),
            ("content", {"heading": "Bad custom", "layout_bar": "custom", "layout_bar_hex": "red;}x{y:z", "layout_bg_on": True}),
            ("content", {"heading": "No custom", "layout_bar": "custom", "layout_bg_on": True}),
        ])]
        pages = [{"page_id": "h", "title": "Home", "path": "", "blocks": blocks},
                 {"page_id": "a", "title": NASTY, "path": "about", "blocks": blocks[:2]},
                 {"page_id": "l", "title": "Privacy", "path": "legal/privacy", "blocks": []}]
        themes = [
            {},
            {"block_gap": "m", "page_title": "on_primary", "bg_gradient": "on", "bg_image": "/u/bg.png", "bg_image_place": "left", "bg_image_fade": "soft"},
            {"block_gap": "s", "page_title": "light", "bg_image": "https://x.example/a b'(c).png"},
            {"block_gap": "l", "page_title": "accent", "nav": "split", "bg_image": "/u/bg.png"},
            {"block_gap": "xl", "page_title": "x", "bg_gradient": "yes", "bg_image": "javascript:alert(1)", "bg_image_place": "bogus", "bg_image_fade": 5},
            {"bg_image": "x') ;}*{color:red\"><script>"}, {"bg_image": 7, "page_title": ["text"]}, {"page_title": "black"}, {"page_title": "text"}, {"page_title": "secondary"}, {"page_title": "page"},
        ]
        for theme in themes:
            for preview in (False, True):
                self.assert_same(dict(SITE, theme=theme), pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026,
                                                                  "staff": STAFF, "news": NEWS, "today": TODAY})
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "staff": STAFF, "news": NEWS, "today": TODAY}
        home = renderer.render_page(dict(SITE, theme=themes[1]), pages, pages[0], ctx)
        about = renderer.render_page(dict(SITE, theme=themes[1]), pages, pages[1], ctx)
        legal = renderer.render_page(dict(SITE, theme=themes[1]), pages, pages[2], ctx)
        self.assertIn('<body class="sb-nav-top sb-gap-m sb-bg-gradient sb-bg-img sb-bg-img-left sb-bg-img-soft sb-has-toc" style="--sb-bg-image:url(\'/u/bg.png\')">', home)
        # With the table of contents, only the top header gets sb-has-toc.
        self.assertIn('<body class="sb-nav-split sb-header-fixed sb-gap-l sb-bg-img sb-bg-img-cover" style=', renderer.render_page(dict(SITE, theme=themes[3]), pages, pages[0], ctx))
        self.assertIn('<body class="sb-nav-top sb-gap-m sb-bg-gradient sb-bg-img sb-bg-img-left sb-bg-img-soft" style=', about)
        # The title band: not on Home or a legal page.
        self.assertNotIn("sb-page-title", home)
        self.assertNotIn("sb-page-title", legal)
        self.assertIn('<div class="sb-page-title sb-page-title-on_primary"><div class="sb-inner"><h1>', about)
        # Title bars: the heading moves into the bar, at its heading size.
        self.assertIn('data-block-id="b0"><div class="sb-inner"><div class="sb-bar sb-bar-black"><h2>Bar</h2></div><div class="sb-content-body"><div class="sb-content-text">', home)
        self.assertIn('<div class="sb-bar sb-bar-accent"><h3>Small bar</h3></div>', home)
        self.assertIn('<div class="sb-bar sb-bar-secondary"><h2>Only a heading</h2></div>', home)
        self.assertIn('<div class="sb-bar sb-bar-black"><h1>Large</h1></div>', home)
        self.assertIn("<h2>No panel</h2>", home)
        self.assertIn("<h2>Bad bar</h2>", home)
        self.assertIn("<h1>Hero keeps its own</h1>", home)
        self.assertIn('<div class="sb-bar sb-bar-custom" style="--sb-bar-bg:#1E3A8A;--sb-bar-text:#fff"><h2>Dark custom</h2></div>', home)
        self.assertIn('<div class="sb-bar sb-bar-custom" style="--sb-bar-bg:#ffd400;--sb-bar-text:#141414"><h2>Light custom</h2></div>', home)
        self.assertIn("<h2>Bad custom</h2>", home)
        self.assertIn("<h2>No custom</h2>", home)
        self.assertEqual(home.count('class="sb-bar '), 7)
        # Unsafe pictures and unknown values add nothing.
        for i in (4, 5, 6, 7):  # 7: the retired "black" band
            html = renderer.render_page(dict(SITE, theme=themes[i]), pages, pages[1], ctx)
            self.assertIn('<body class="sb-nav-top">', html)
            self.assertNotIn("sb-page-title", html)
            self.assertNotIn("javascript:", html)
        quoted = renderer.render_page(dict(SITE, theme=themes[2]), pages, pages[0], ctx)
        self.assertIn("--sb-bg-image:url('https://x.example/a%20b%27%28c%29.png')", quoted)

    def test_block_width_rows(self):
        # Blocks with a Block width (layout_span) share a row, one row per run
        # of them; full-width blocks (and unknown values) end the run.
        spans = ["1-2", "1-2", "", "1-3", "2-3", "1-3", "bogus", "2-3", ["1-2"], 5, "1-3"]
        blocks = [{"id": f"b{i}", "type": "content", "props": {"banner": "off", "heading": f"H{i}", "layout_span": span, "layout_position": {4: "right", 5: "center"}.get(i, ""),
                                                                "layout_width": "narrow" if i == 3 else ""}}
                  for i, span in enumerate(spans)]
        blocks.insert(1, {"id": "gone", "type": "content", "props": {"heading": "", "text": "", "layout_span": "1-2"}})  # renders nothing
        page = {"page_id": "r", "title": "Rows", "path": "", "blocks": blocks}
        for theme in ({}, {"toc": "off"}, {"block_position": "right"}):
            for preview in (False, True):
                self.assert_same(dict(SITE, theme=theme), [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertEqual(html.count('<div class="sb-row">'), 4)  # b0-b1, b3-b5, b7, b10
        self.assertRegex(html, r'<div class="sb-row">\n<div class="sb-col sb-span-1-2">\n<section [^>]*class="sb-block sb-content sb-span-1-2" data-block-id="b0">.*\n</div>\n'
                               r'<div class="sb-col sb-span-1-2">\n<section [^>]*class="sb-block sb-content sb-span-1-2" data-block-id="b1">.*\n</div>\n</div>\n<section [^>]*data-block-id="b2"')
        # Old Block alignment and Content width settings are ignored.
        self.assertIn('class="sb-block sb-content sb-span-1-3" data-block-id="b3"', html)
        self.assertIn('class="sb-block sb-content sb-span-2-3" data-block-id="b4"', html)
        # b5 (1/3) stacks under b3, the 1/3 column.
        self.assertRegex(html, r'data-block-id="b3">.*\n<section [^>]*data-block-id="b5">.*\n</div>\n<div class="sb-col sb-span-2-3">\n<section [^>]*data-block-id="b4">.*\n</div>\n</div>\n'
                               r'<section [^>]*class="sb-block sb-content" data-block-id="b6"')
        self.assertRegex(html, r'data-block-id="b10">.*\n</div>\n</div>\n</main>')
        self.assertNotIn('data-block-id="gone"', html)

    def test_block_width_columns(self):
        # The first blocks across start the columns; later ones stack under
        # the column of their width with the fewest blocks (leftmost on a
        # tie); one with no column of its width starts a new row.
        def cols(spans):
            blocks = [{"id": f"c{i}", "type": "content", "props": {"heading": f"H{i}", "layout_span": span}} for i, span in enumerate(spans)]
            page = {"page_id": "c", "title": "Cols", "path": "", "blocks": blocks}
            for preview in (False, True):
                self.assert_same(dict(SITE, theme={"block_gap": "m"}), [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
            html = renderer.render_page(dict(SITE, theme={"toc": "off"}), [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
            main = html[html.index("<main"):html.index("</main>")]
            return [[re.findall(r'data-block-id="(c\d+)"', col) for col in row.split('<div class="sb-col ')[1:]] for row in (r.split("</div>\n</div>")[0] for r in main.split('<div class="sb-row">')[1:])]

        # Main column beside a sidebar (Announcements, Events, Contact, Photos).
        self.assertEqual(cols(["2-3", "1-3", "2-3", "1-3"]), [[["c0", "c2"], ["c1", "c3"]]])
        self.assertEqual(cols(["2-3", "1-3", "1-3", "1-3", "2-3"]), [[["c0", "c4"], ["c1", "c2", "c3"]]])
        # Mirrored lines go under the column of their width.
        self.assertEqual(cols(["1-3", "2-3", "2-3", "1-3"]), [[["c0", "c3"], ["c1", "c2"]]])
        # Same widths: the column with the fewest blocks, leftmost on a tie.
        self.assertEqual(cols(["1-3"] * 7), [[["c0", "c3", "c6"], ["c1", "c4"], ["c2", "c5"]]])
        self.assertEqual(cols(["1-2", "1-3", "1-3", "1-3"]), [[["c0"], ["c1", "c2", "c3"]]])
        # No column of its width: a new row.
        self.assertEqual(cols(["1-2", "1-2", "1-3", "1-3", "1-3", "1-2"]), [[["c0"], ["c1"]], [["c2"], ["c3"], ["c4"]], [["c5"]]])
        self.assertEqual(cols(["2-3", "", "2-3"]), [[["c0"]], [["c2"]]])

    def test_image_width(self):
        # Older Image blocks keep their own width, unless they had a Content
        # width (now removed) set.
        variants = [{}, {"width": "narrow"}, {"width": "wide"}, {"width": "full"}, {"layout_width": "narrow"},
                    {"width": "full", "layout_width": "wide"}, {"width": "narrow", "layout_width": "bogus"}, {"width": 5},
                    {"image_size": "small", "layout_position": "left"}, {"image_size": "medium", "width": "narrow"}, {"image_size": "huge"}]
        blocks = [{"id": f"i{i}", "type": "image", "props": dict({"src": "/u/a.png"}, **v)} for i, v in enumerate(variants)]
        blocks.append({"id": "empty", "type": "image", "props": {"width": "narrow"}})
        page = {"page_id": "i", "title": "I", "path": "", "blocks": blocks}
        for theme in ({}, {"block_width": "wide"}):
            for preview in (False, True):
                self.assert_same(dict(SITE, theme=theme), [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertIn('class="sb-block sb-image" data-block-id="i0"', html)
        self.assertIn('class="sb-block sb-image sb-width-full" data-block-id="i3"', html)
        self.assertIn('class="sb-block sb-image" data-block-id="i4"', html)
        self.assertIn('class="sb-block sb-image" data-block-id="i5"', html)  # its Content width had replaced "full"
        self.assertIn('class="sb-block sb-image sb-img-small" data-block-id="i8"', html)
        self.assertIn('class="sb-block sb-image sb-width-narrow sb-img-medium" data-block-id="i9"', html)
        self.assertIn('class="sb-block sb-image" data-block-id="i10"', html)  # not a size: Large

    def test_image_block_photo_sources(self):
        # An Image block with a source draws exactly as a Photos block with the
        # same settings (the Photos block now converts into it).
        albums = [{"album_id": "a1", "title": "Tournament", "date": "2026-11-01",
                   "photos": [{"src": "/u/1.jpg", "type": "image"}, {"src": "/u/2.jpg", "type": "image", "caption": "Win"}]}]
        settings = [{"source": "upload", "heading": "Gym", "images": [{"src": "/u/g.jpg", "alt": "Gym"}, {"src": "/u/h.jpg"}, {"src": "javascript:x"}]},
                    {"source": "album", "album": "a1"}, {"source": "albums", "heading": "Albums", "limit": "1"},
                    {"source": "upload", "images": [], "layout_width": "narrow", "layout_position": "right"}]
        # Image alignment: only the Image block has it (a class on the section).
        aligned = [{"source": "upload", "images": [{"src": "/u/g.jpg"}, {"src": "/u/h.jpg"}], "image_align": "center"}, {"source": "album", "album": "a1", "image_align": "right"},
                   {"source": "albums", "image_align": "left"}, {"src": "/u/a.png", "image_size": "small", "image_align": "right"},
                   {"src": "/u/a.png", "image_align": "middle"}]
        for props in aligned:
            page = {"page_id": "p", "title": "P", "path": "", "blocks": [{"id": "b", "type": "image", "props": props}]}
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "albums": albums})
        page = {"page_id": "p", "title": "P", "path": "", "blocks": [{"id": "b", "type": "image", "props": aligned[0]}]}
        self.assertIn('class="sb-block sb-gallery sb-imgal-center"',
                      renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "albums": albums}))
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "albums": albums}
        for props in settings:
            for preview in (False, True):
                image = {"page_id": "p", "title": "P", "path": "", "blocks": [{"id": "b", "type": "image", "props": props}]}
                photos = {"page_id": "p", "title": "P", "path": "", "blocks": [{"id": "b", "type": "photos", "props": props}]}
                self.assert_same(SITE, [image], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "albums": albums})
                self.assertEqual(renderer.render_page(SITE, [image], image, dict(ctx, preview=preview)),
                                 renderer.render_page(SITE, [photos], photos, dict(ctx, preview=preview)))

    def test_image_block_displays(self):
        # Show all (unset: the grid; tile_size s/l), Fit all (square grid with
        # even rows), and the two carousels, for each source; one uploaded
        # image shown in full draws as the single picture.
        albums = [{"album_id": "a1", "title": "Tournament", "date": "2026-11-01", "description": "Two days",
                   "photos": [{"src": f"/u/{i}.jpg", "type": "image", "caption": "Win" if i == 2 else ""} for i in range(7)]
                   + [{"src": "/u/v.mp4", "type": "video", "preview": "/u/v.preview.jpg"}]},
                  {"album_id": "a2", "title": "Camp", "date": "2026-07-01", "photos": [{"src": "/u/c.jpg", "type": "image"}]}]
        five = [{"src": f"/u/g{i}.jpg", "alt": f"G{i}"} for i in range(5)]
        cases = [
            {"source": "upload", "images": five, "tile_size": "s"}, {"source": "upload", "images": five, "tile_size": "l", "image_align": "center"},
            {"source": "upload", "images": five, "tile_size": "xl"}, {"source": "upload", "images": five, "display": "fit"},
            {"source": "upload", "heading": "Gym", "images": five, "display": "carousel"}, {"source": "upload", "images": five, "display": "auto"},
            {"source": "upload", "images": five[:1], "display": "fit"}, {"source": "upload", "images": [], "display": "auto"},
            {"source": "upload", "images": five[:1], "image_size": "small", "image_align": "right"}, {"source": "upload", "images": five, "display": "bogus"},
            {"source": "album", "album": "a1", "display": "fit"}, {"source": "album", "album": "a1", "display": "auto", "tile_size": "s"},
            {"source": "album", "album": "a1", "tile_size": "l"}, {"source": "album", "album": "nope", "display": "carousel"},
            {"source": "albums", "heading": "Albums", "display": "carousel"}, {"source": "albums", "display": "fit", "limit": "1"},
            {"source": "upload", "images": five, "display": "auto", "arrows": "off"}, {"source": "upload", "images": five, "display": "carousel", "arrows": False},
            {"source": "upload", "images": five, "display": "carousel", "arrows": "dots"}, {"source": "upload", "images": five, "display": "auto", "arrows": "both", "seconds": "12"},
            {"source": "upload", "images": five, "display": "auto", "seconds": "1"}, {"source": "upload", "images": five, "display": "auto", "seconds": "61"},
            {"source": "upload", "images": five, "display": "auto", "seconds": 8}, {"source": "upload", "images": five, "display": "carousel", "seconds": "9", "arrows": "x"},
        ]
        blocks = [{"id": f"i{n}", "type": "image", "props": props} for n, props in enumerate(cases)]
        page = {"page_id": "p", "title": "P", "path": "", "blocks": blocks}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "albums": albums})
        html = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "albums": albums})
        self.assertIn('class="sb-block sb-gallery sb-tiles-s" data-block-id="i0"', html)
        self.assertIn('class="sb-block sb-gallery sb-imgal-center sb-tiles-l" data-block-id="i1"', html)
        self.assertIn('class="sb-block sb-gallery" data-block-id="i2"', html)
        self.assertIn('data-block-id="i3"><div class="sb-inner"><div class="sb-photo-fit sb-fit-5 sb-fit-p3"><img src="/u/g0.jpg" alt="G0" loading="lazy">', html)
        self.assertIn('data-block-id="i4"><div class="sb-inner"><h2>Gym</h2><div class="sb-carousel sb-photo-carousel"><button type="button" class="sb-carousel-go sb-carousel-prev" '
                      'data-carousel-go="-1" aria-label="Previous">‹</button><div class="sb-carousel-track"><img src="/u/g0.jpg"', html)
        self.assertIn('data-block-id="i5"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel" data-carousel="5000">', html)
        self.assertIn('data-block-id="i6"><div class="sb-inner"><div class="sb-photo-fit sb-fit-1 sb-fit-p1">', html)
        self.assertIn('class="sb-block sb-gallery" data-block-id="i7"><div class="sb-inner"></div>', html)  # nothing to show: the usual empty grid
        self.assertIn('class="sb-block sb-image sb-img-small sb-imgal-right" data-block-id="i8"><div class="sb-inner"><figure class="sb-figure"><img src="/u/g0.jpg" alt="G0"', html)
        self.assertIn('class="sb-block sb-gallery" data-block-id="i9"><div class="sb-inner"><div class="sb-gallery">', html)
        self.assertIn('data-block-id="i10"><div class="sb-inner"><h2>Tournament</h2><p class="sb-post-meta">', html)
        self.assertIn('<div class="sb-photo-fit sb-fit-4 sb-fit-p3"><figure class="sb-album-photo">', html)  # 8 items: 4 + 4
        self.assertNotIn("sb-tiles-s\" data-block-id=\"i11", html)
        self.assertIn('class="sb-block sb-album sb-tiles-l" data-block-id="i12"', html)
        self.assertNotIn('data-block-id="i13"', html)
        self.assertIn('data-block-id="i14"><div class="sb-inner"><h2>Albums</h2><div class="sb-carousel sb-photo-carousel"><button', html)
        self.assertIn('data-block-id="i15"><div class="sb-inner"><div class="sb-photo-fit sb-fit-1 sb-fit-p1"><a class="sb-album-card"', html)
        # Arrows hide only with "off".
        self.assertIn('data-block-id="i16"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel" data-carousel="5000"><div class="sb-carousel-track">', html)
        self.assertIn('data-block-id="i17"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel"><button', html)
        # Scrolling: indicators add the dots' box (SITE_SCRIPT fills it);
        # `seconds` (2 to 60, a string) sets the auto-scroll, else 5.
        self.assertIn('data-block-id="i18"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel sb-carousel-dotted"><div class="sb-carousel-track">', html)
        self.assertIn('</div><div class="sb-carousel-dots"></div></div></div></section>', html)
        self.assertIn('data-block-id="i19"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel sb-carousel-dotted" data-carousel="12000"><button', html)
        for n in (20, 21, 22):
            self.assertIn(f'data-block-id="i{n}"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel" data-carousel="5000"><button', html)
        self.assertIn('data-block-id="i23"><div class="sb-inner"><div class="sb-carousel sb-photo-carousel"><button', html)  # unknown = arrows, no timer
        self.assertEqual(html.count("<script"), 1)
        # Columns for n squares: as even as can be, not too narrow.
        self.assertEqual([renderer._fit_columns(n, 6) for n in range(1, 14)], [1, 2, 3, 4, 5, 6, 4, 4, 3, 5, 6, 6, 5])
        self.assertEqual([renderer._fit_columns(n, 3) for n in range(1, 8)], [1, 2, 3, 2, 3, 3, 3])

    def test_video_preview_thumbnail(self):
        # The editor preview (sandboxed, where YouTube won't play) shows the
        # thumbnail; published pages get the player.
        page = {"page_id": "v", "title": "V", "path": "", "blocks": [{"id": "v", "type": "video", "props": {"url": "https://youtu.be/dQw4w9WgXcQ?t=42"}}]}
        for preview in (False, True):
            self.assert_same(SITE, [page], {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026})
        live = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        draft = renderer.render_page(SITE, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "preview": True})
        self.assertIn('<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42"', live)
        self.assertNotIn("<iframe", draft)
        self.assertIn('<img src="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" alt="">', draft)

    def test_club_tags(self):
        info = {"email": "hello@club.example", "instagram": "https://instagram.com/club", "x": NASTY, "phone": 5}
        page = {"page_id": "t", "title": "Tags", "path": "", "blocks": [
            {"id": "a", "type": "text", "props": {"heading": "{{club.name}} · {{ club.email }}", "body": "Call {{club.phone}}. {{club.nope}} {{club.x}}"}},
            {"id": "b", "type": "cta", "props": {"heading": "Follow", "buttonText": "Instagram", "buttonUrl": "{{club.instagram}}"}},
            {"id": "c", "type": "cta", "props": {"heading": "Mail", "buttonText": "Email", "buttonUrl": "mailto:{{club.email}}"}},
            {"id": "d", "type": "features", "props": {"items": [{"title": "{{club.website}}", "text": "{{club.mailing_address}}"}, "junk"]}},
        ]}
        for ctx_info in (info, {}, None, "junk"):
            ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026}
            if ctx_info is not None:
                ctx["info"] = ctx_info
            self.assert_same(SITE, [page], ctx)

    def test_sign_in_link(self):
        for url in ("https://app.example/#/club/abc", "javascript:alert(1)", "", 5):
            self.assert_same(SITE, PAGES[:1], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "signInUrl": url})

    def test_header_settings(self):
        """A club's own header settings (header_custom) and the Sign-in link's place and words, in every menu layout."""
        themes = [
            {"header_custom": "on"},
            {"header_custom": "on", "header_bg": "accent", "header_title_size": "l", "header_title_align": "center", "header_icon_size": "m",
             "header_links": "below", "header_tagline": NASTY},
            {"header_custom": "on", "header_icon": "off", "header_title_size": "m", "header_signin": "hidden"},
            {"header_custom": "yes", "header_bg": "accent", "header_signin_label": "up"},
            {"header_custom": "on", "header_bg": "toString", "header_title_size": ["l"], "header_icon": 5, "header_links": "__proto__",
             "header_signin": "sidebar", "header_signin_label": "constructor"},
            {"header_signin": "header", "header_signin_label": "both"}, {"header_signin": "both"},
            {"header_signin_icon": "on"}, {"header_signin_icon": "only", "header_signin_label": "both", "nav": "split", "header_signin": "both"},
            {"header_signin_icon": "toString"}, {"block_align": "right"},
            {"block_box": "on"}, {"block_box": "on", "block_box_bar": "accent"}, {"block_box": "yes", "block_box_bar": "__proto__"},
            {"header_custom": "on", "header_bg": "light"}, {"header_custom": "on", "header_bg": "#123abc", "header_text": "#ffd400"},
            {"header_custom": "on", "header_bg": "secondary", "header_text": "text", "secondary": "#e11d48"},
            {"header_custom": "on", "header_bg": "page", "header_text": "accent"},
            {"header_custom": "on", "header_bg": "red;}*{x:y", "header_text": "#fff\"><script>"},
            {"header_custom": "on", "header_bg": "__proto__", "header_text": "constructor"},
            {"header_custom": "on", "header_title_align": "center", "header_icon_place": "corner", "header_icon_size": "l"},
            {"header_custom": "on", "header_icon_place": "corner"}, {"header_custom": "on", "header_icon_place": "elsewhere"},
            {"header_custom": "on", "header_title_size": "xl", "header_title_align": "center"},
            {"header_fixed": "on"}, {"header_fixed": "off"}, {"header_fixed": "sticky"},
            {"h1_spacing": "wide", "h2_spacing": "tight", "title_spacing": "wide", "heading_spacing": "wide"}, {"h3_spacing": "loose"},
            {"h1_scale": "l", "h2_scale": "l", "h3_scale": "xl", "h1_size": "l"}, {"h1_scale": "xl", "h2_scale": "huge", "h3_scale": "s"},
            {"tag_result_color": "#828889", "tag_practice_color": "accent", "tag_text_color": "#111111"}, {"tag_result_color": "auto"},
        ]
        for theme in themes:
            for nav in ("top", "side", "split"):
                for url in ("https://app.example/#/club/abc", ""):
                    ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "signInUrl": url}
                    self.assert_same(dict(SITE, theme=dict(theme, nav=nav)), PAGES[:1], ctx)
                    self.assert_same(dict(SITE, theme=dict(theme, nav=nav), logo=""), PAGES[:1], ctx)

    def test_preview(self):
        self.assert_same(SITE, PAGES, {"basePath": "/", "inlineCss": "body{color:red}", "preview": True, "year": 2026})

    def test_every_font_pair(self):
        for fonts in list(renderer.FONT_PAIRS) + ["bogus"]:
            site = dict(SITE, theme={"fonts": fonts})
            self.assert_same(site, PAGES[1:2], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})

    def test_news_block(self):
        pages = PAGES[:1] + [NEWS_PAGE]
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "news": NEWS,
               "schedule": NEWS_EVENTS}
        self.assert_same(SITE, pages, ctx)
        self.assert_same(SITE, pages, dict(ctx, news=[], schedule=[]))
        self.assert_same(SITE, pages, {"basePath": "/s/", "cssHref": "/c.css", "preview": True, "year": 2026})

    def test_albums(self):
        def linked(row, album_id):  # the fixtures include junk rows on purpose
            return dict(row, album_id=album_id) if isinstance(row, dict) else row

        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "albums": ALBUMS,
               "news": [linked(n, "A1") for n in NEWS], "schedule": [linked(g, "A2") for g in SCHEDULE + NEWS_EVENTS],
               "teams": TEAMS, "locations": LOCATIONS}
        pages = [ALBUMS_PAGE, NEWS_PAGE, SCHEDULE_PAGE] + renderer.album_pages(ALBUMS)
        self.assertEqual(len(pages), 7)  # A1-A3 and A5 get pages; the empty and bad-id albums don't
        self.assert_same(SITE, pages, ctx)
        self.assert_same(SITE, pages, dict(ctx, preview=True, albums=[]))

    def test_labels_on_events_stories_and_albums(self):
        tags = [["Fundraiser", NASTY], "not a list", ["", None, 7], None, ["Senior night"]]
        label = lambda rows: [dict(r, tags=tags[i % 5], extra="<b>raw</b>") if isinstance(r, dict) else r for i, r in enumerate(rows)]
        feed = [{"id": f"l{i}", "type": "feed", "props": {"layout": layout, "types": ["games", "results", "practices", "events", "news"], "limit": "50"}}
                for i, layout in enumerate(["list", "cards", "featured", "compact", "table", "calendar"])]
        old = [dict(b, id=f"o{i}") for page in (NEWS_PAGE, SCHEDULE_PAGE, ALBUMS_PAGE) for i, b in enumerate(page["blocks"])]
        pages = [{"page_id": "l", "title": "L", "path": "", "blocks": feed}, {"page_id": "o", "title": "O", "path": "o", "blocks": old}]
        event = {"game_id": "lab", "kind": "event", "team_id": "", "title": "Car wash", "date": TODAY, "tags": ["Fundraiser"]}
        story = {"post_id": "labs", "title": "Big win", "date": TODAY, "body": "x", "tags": ["Senior night"]}
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY, "albums": label(ALBUMS), "news": label(NEWS) + [story],
               "schedule": label(SCHEDULE + NEWS_EVENTS) + [event], "teams": TEAMS, "locations": LOCATIONS}
        pages += renderer.album_pages(label(ALBUMS))
        for preview in (False, True):
            self.assert_same(SITE, pages, dict(ctx, preview=preview))
        html = _render_py(SITE, pages, ctx)
        text = html if isinstance(html, str) else str(html)
        self.assertIn('<span class="sb-post-extra"> <span class="sb-game-label">Fundraiser</span></span>', text)
        self.assertNotIn("<b>raw</b>", text)

    def test_staff_people(self):
        pages = [STAFF_PAGE]
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "staff": STAFF}
        self.assert_same(SITE, pages, ctx)
        self.assert_same(SITE, pages, dict(ctx, preview=True, staff=[]))

    def test_photo_previews(self):
        def previewed(rows, field):
            out = []
            for i, row in enumerate(rows):
                if isinstance(row, dict) and row.get(field):
                    preview = ["https://x.example/p.preview.jpg", "javascript:x", 5, "", "<b>"][i % 5]
                    row = dict(row, **{f"{field}_preview": preview})
                out.append(row)
            return out
        players = previewed([dict(p, photo=p.get("photo") or "https://x.example/p.jpg") if isinstance(p, dict) else p for p in PLAYERS], "photo")
        staff = previewed([dict(m, photo=m.get("photo") or "https://x.example/m.jpg") if isinstance(m, dict) else m for m in STAFF], "photo")
        news = previewed([dict(n, image=n.get("image") or "https://x.example/n.jpg") if isinstance(n, dict) else n for n in NEWS], "image")
        for preview in (False, True):
            ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "today": TODAY, "players": players,
                   "staff": staff, "news": news, "schedule": SCHEDULE, "teams": TEAMS, "locations": LOCATIONS}
            self.assert_same(SITE, [ROSTER_PAGE, STAFF_PAGE, NEWS_PAGE, SCHEDULE_PAGE], ctx)
        html = _render_py(SITE, [STAFF_PAGE], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026,
                                               "staff": [{"name": "A", "show_on_site": True, "photo": "https://x.example/a.jpg",
                                                          "photo_preview": "https://x.example/a.preview.jpg"}]})[0]
        self.assertIn("a.preview.jpg", html)

    def test_schedule_block(self):
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": TODAY,
               "schedule": SCHEDULE, "teams": TEAMS, "locations": LOCATIONS}
        self.assert_same(SITE, [SCHEDULE_PAGE], ctx)
        self.assert_same(SITE, [SCHEDULE_PAGE, NEWS_PAGE], dict(ctx, news=NEWS))
        self.assert_same(SITE, [SCHEDULE_PAGE], dict(ctx, schedule=[], teams=[]))
        self.assert_same(SITE, [SCHEDULE_PAGE], {"basePath": "/", "inlineCss": "", "preview": True, "year": 2026})

    def test_roster_block(self):
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "players": PLAYERS}
        self.assert_same(SITE, [ROSTER_PAGE], ctx)
        self.assert_same(SITE, [ROSTER_PAGE], dict(ctx, preview=True, players=[]))

    def test_roster_table_player_popups(self):
        """In the table, each name opens a popup with that player's details;
        cards have no popups."""
        page = {"page_id": "r", "title": "R", "path": "", "blocks": [
            {"id": "t", "type": "roster", "props": {"teams": ["t1", "t2"], "layout": "table", "size": "show"}},
            {"id": "c", "type": "roster", "props": {"team": "t1", "layout": "cards"}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "players": PLAYERS})
        table = html[html.index('data-block-id="t"'):html.index('data-block-id="c"')]
        links = re.findall(r'<a class="sb-player-link" href="#([^"]+)" data-dialog="\1">', table)
        self.assertTrue(links)
        self.assertEqual(len(set(links)), len(links))  # one popup each, ids unique across teams
        for dialog_id in links:
            self.assertIn(f'<dialog class="sb-post-dialog sb-player-dialog" id="{dialog_id}" aria-labelledby="{dialog_id}-title">', table)
        cards = html[html.index('data-block-id="c"'):]
        self.assertNotIn("sb-player-dialog", cards)

    def test_roster_several_teams(self):
        """Teams in the order picked, each once, with names above them; old
        blocks' one `team` still works; a lone team has no name heading."""
        teams = [{"team_id": "t1", "name": "Black <14U>"}, {"team_id": "t2", "name": "Gold"}, {"team_id": "t9"}, "junk"]
        page = {"page_id": "r", "title": "R", "path": "", "blocks": [
            {"id": f"m{i}", "type": "roster", "props": dict({"heading": "Rosters", "layout": layout}, **props)}
            for i, (props, layout) in enumerate([
                ({"teams": ["t2", "t1"]}, "table"), ({"teams": ["t1", "t2", "t1", 5, "", "t9", "gone"]}, "cards"),
                ({"teams": ["t1"]}, "table"), ({"teams": [], "team": "t1"}, "table"), ({"teams": "t1", "team": "t2"}, "table"),
                ({"team": "t1"}, "cards"), ({"teams": None}, "table"),
            ])
        ]}
        for preview in (False, True):
            for ctx_teams in (teams, None):
                ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": preview, "year": 2026, "players": PLAYERS}
                if ctx_teams is not None:
                    ctx["teams"] = ctx_teams
                self.assert_same(SITE, [page], ctx)
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                  "players": PLAYERS, "teams": teams})
        first = html[html.index('data-block-id="m0"'):html.index('data-block-id="m1"')]
        self.assertLess(first.index("Gold</h3>"), first.index("Black &lt;14U&gt;</h3>"))
        third = html[html.index('data-block-id="m2"'):html.index('data-block-id="m4"')]
        self.assertNotIn("sb-roster-team-name", third)
        # An emptied team list means no teams, even with an old `team` left.
        self.assertNotIn('data-block-id="m3"', html)

    def test_every_nav_layout(self):
        for nav in list(renderer.NAV_LAYOUTS) + ["bogus", None]:
            site = dict(SITE, theme={"nav": nav})
            self.assert_same(site, PAGES[:2], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026})

    def test_empty_site(self):
        self.assert_same({}, [{}], {"basePath": "/s/", "cssHref": "/c.css", "preview": True, "year": 2026})


class RendererSafetyTest(unittest.TestCase):
    def render(self, blocks, site=None):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": blocks}
        return renderer.render_page(site or {"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})

    def test_user_text_is_escaped(self):
        html = self.render([{"id": "b", "type": "text", "props": {"body": "<script>alert(1)</script>"}}])
        self.assertEqual(html.count("<script"), 1)  # only the menu script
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
        self.assertEqual(html.count("<script"), 1)  # only the menu script
        self.assertIn("--sb-primary:#2f5bea", html)

    def test_extra_colors(self):
        """Secondary and card colors are written only when set (and valid)."""
        plain = self.render([], site={"name": "S", "theme": {}})
        self.assertNotIn("--sb-secondary", plain)
        self.assertNotIn("--sb-surface", plain)
        html = self.render([], site={"name": "S", "theme": {"secondary": "#e11d48", "surface": "#f4f1ea", "h1_color": "secondary"}})
        self.assertIn(";--sb-secondary:#e11d48;--sb-surface:#f4f1ea;--sb-h1-color:var(--sb-secondary, var(--sb-primary))", html)
        bad = self.render([], site={"name": "S", "theme": {"secondary": "red;}</style><script>", "surface": "nope"}})
        self.assertNotIn("--sb-secondary", bad)
        self.assertEqual(bad.count("<script"), 1)

    def test_news_windows(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "news", "props": {"layout": "compact", "show": "both"}}]}
        html = renderer.render_page({"name": "S"}, [page], page,
                                    {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "news": NEWS,
                                     "schedule": NEWS_EVENTS})
        titles = [t for t in ("Tom &amp; Jerry", "Same day", "No kind = news", "Tournament", "Today", "Ongoing") if t in html]
        self.assertEqual(len(titles), 6)
        for hidden in ("Expired", "Future", "Past", "Bad date", "A game is not an event"):
            self.assertNotIn(hidden, html)
        # One list, closest to TODAY (Dec 10) first either side: under way and
        # today (the event before the story), then Dec 1 news, then Dec 20.
        titles = ("Ongoing", "Today", "No kind = news", "Tom &amp; Jerry", "Same day", "Tournament")
        # Each compact row's title opens its popup (the popups come after the rows).
        order = [re.search(f'data-dialog="[^"]*">{re.escape(t)}', html).start() for t in titles]
        # Title first, then the date and time, then the place.
        # One line: title, date, place.
        self.assertIn('<div class="sb-post-row"><span class="sb-post-head"><span class="sb-post-title"><a class="sb-post-link"', html)
        self.assertIn('<span class="sb-post-at">Dec 2, 2026</span></span><span class="sb-post-snippet">', html)
        self.assertEqual(order, sorted(order))
        self.assertNotIn('class="sb-post-group"', html)  # no "Upcoming events" / "News" headings
        self.assertIn('Sun, Dec 20 – Tue, Dec 22 · 9:00 AM</p><p class="sb-post-where">Main Gym</p>', html)

    def test_staff_privacy(self):
        page = STAFF_PAGE
        html = renderer.render_page({"name": "S"}, [page], page,
                                    {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "staff": STAFF})
        self.assertIn("coach@x.com", html)
        for private in ("secret@x.com", "hidden@x.com", "Hidden", "truthy@x.com", "Truthy", "noname@x.com"):
            self.assertNotIn(private, html)
        self.assertIn('<p class="sb-person-title">President</p>', html)
        self.assertIn('<p class="sb-person-title">Coach</p>', html)
        # Admins first, then by name.
        first = html.index("sb-people")
        order = [html.index(n, first) for n in ("Multi Role", "President", "Amy", "Builder", "Odd role", "String roles", "Zed Coach")]
        self.assertIn('<h3>Multi Role</h3><p class="sb-person-title">Coach</p>', html)  # Coach over Club admin
        self.assertIn('<h3>Builder</h3></div>', html)  # no public title for Team Managers
        self.assertEqual(order, sorted(order))
        self.assertIn('data-block-id="c-old"><div class="sb-inner"><div class="sb-narrow"><h2>Contact</h2></div></div></section>', html)

    def test_schedule_content(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "schedule", "props": {"show": "all", "layout": "table"}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {
            "base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "schedule": SCHEDULE, "teams": TEAMS})
        self.assertNotIn("Bad date", html)
        self.assertNotIn("Tiny year", html)
        self.assertIn("<h3 class=\"sb-month\">November 2026</h3>", html)
        self.assertIn('<td class="sb-col-date">12/12/2026</td>', html)
        self.assertIn('<thead><tr><th class="sb-col-event">Event</th><th class="sb-col-date">Date</th><th class="sb-col-time">Time</th>', html)
        self.assertIn("at Rivals", html)
        self.assertIn('<span class="sb-result sb-result-win">W 50–48</span>', html)
        self.assertIn('<span class="sb-result sb-result-loss">L 40–52</span>', html)
        self.assertIn('<span class="sb-result sb-result-tie">T 3–3</span>', html)
        self.assertNotIn("W 1–0", html)  # practices have no result
        self.assertIn("query=1%20Main%20St%2C%20Town", html)
        # Filter buttons in team order, only for teams on the schedule.
        self.assertIn('data-filter="t1"', html)
        self.assertLess(html.index('data-filter="t1"'), html.index('data-filter="t2"'))
        self.assertNotIn('data-filter="gone"', html)
        # Events: multi-day label, details, link, and club-wide rows match every team.
        self.assertIn('<td class="sb-col-date">12/05/2026 – 12/12/2026</td>', html)
        self.assertIn('<tr class="sb-kind-event" data-team="*">', html)
        self.assertIn('<a class="sb-game-link" href="https://x.com/sign-up"', html)
        self.assertIn("<p>All welcome</p>", html)
        self.assertNotIn("ignored.example", html)
        self.assertNotIn("Practices ignore titles", html)
        self.assertNotIn("notes are for games", html)
        # Practices show start – end; an end alone, or on a game, is ignored.
        self.assertIn('<td class="sb-col-time">5:30 PM – 7:00 PM</td>', html)
        self.assertNotIn("8:00 PM", html)
        self.assertNotIn("9 PM", html)

    def test_saved_locations(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "schedule", "props": {"show": "all", "layout": "table"}},
            {"id": "n", "type": "news", "props": {"show": "events", "layout": "list"}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {
            "base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "schedule": SCHEDULE, "teams": TEAMS,
            "locations": LOCATIONS})
        self.assertIn('query=1%20Main%20St%2C%20Town" target="_blank" rel="noopener">Bulldog Arena</a>', html)
        self.assertNotIn("Stale", html)  # the saved venue wins over old free text
        self.assertIn('query=9%20Side%20St" target="_blank" rel="noopener">Home</a>', html)  # unnamed venue, home game
        self.assertIn("Fallback text", html)  # a deleted venue falls back
        self.assertIn('Mon, Dec 21 · 9:00 AM – 3:30 PM</p><p class="sb-post-where"><a href="https://www.google.com/maps/search/?api=1&amp;query=1%20Main%20St%2C%20Town" target="_blank" rel="noopener">Bulldog Arena</a></p>', html)  # events on News blocks too
        self.assertIn('<td class="sb-col-time">12:05 AM</td>', html)
        self.assertIn('<td class="sb-col-time">12:00 PM – 1:30 PM</td>', html)
        self.assertIn('<td class="sb-col-time">24:00</td>', html)  # not a time: shown as typed
        self.assertIn('vs Tagged</span> <span class="sb-game-label">League</span> <span class="sb-game-label">Tom &amp;', html)
        self.assertNotIn("Old label", html)  # tags win over the old label
        self.assertIn('Tags not a list</span> <span class="sb-game-label">Kept</span>', html)
        self.assertNotIn("Practices have none", html)

    def test_places_link_to_maps_in_every_layout(self):
        """A place with an address links to Google Maps wherever a layout lists it; one without stays text, and a story can't add markup."""
        locations = [{"location_id": "l1", "name": "Civic <Center>", "address": "1 Main St"}, {"location_id": "l2", "name": "No Address Gym", "address": ""}]
        schedule = [{"game_id": "a", "team_id": "t1", "date": "2027-01-09", "opponent": "A", "location_id": "l1"},
                    {"game_id": "b", "team_id": "t1", "date": "2027-01-10", "opponent": "B", "location_id": "l2"},
                    {"game_id": "c", "kind": "event", "title": "Clinic", "date": "2027-01-11", "location_id": "l1"}]
        news = [{"post_id": "n", "title": "Story", "date": "2026-12-01", "location": "Typed", "place_html": "<a href=x>bad</a>"}]
        link = '<a href="https://www.google.com/maps/search/?api=1&amp;query=1%20Main%20St" target="_blank" rel="noopener">Civic &lt;Center&gt;</a>'
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "today": "2026-12-12", "schedule": schedule, "news": news, "locations": locations, "teams": TEAMS}
        for layout, links in (("cards", 4), ("featured", 4), ("list", 4), ("compact", 2), ("table", 2), ("calendar", 2)):
            with self.subTest(layout):
                pages = [{"page_id": "p", "title": "T", "path": "x", "order": 0, "blocks": [
                    {"id": "f", "type": "feed", "props": {"types": ["games", "events", "news"], "layout": layout}}]}]
                RendererParityTest.assert_same(self, SITE, pages, ctx)
                html = _render_py(SITE, pages, ctx)[0]
                self.assertEqual(html.count(link), links)  # in the list itself, and in each popup
                self.assertNotIn("bad</a>", html)
                self.assertNotIn(">No Address Gym</a>", html)

    def test_schedule_upcoming_and_one_team(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "schedule", "props": {"show": "upcoming", "layout": "compact", "team": "t2"}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {
            "base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "schedule": SCHEDULE, "teams": TEAMS})
        self.assertIn("Club picnic", html)  # club-wide and still running (ends Dec 12)
        self.assertIn("at Rivals", html)  # today counts as upcoming
        self.assertNotIn("Clinic", html)  # past
        self.assertNotIn("Banquet", html)  # another team's

    def test_roster_never_shows_private_details(self):
        html = renderer.render_page({"name": "S"}, [ROSTER_PAGE], ROSTER_PAGE,
                                    {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "players": PLAYERS})
        for private in ("private.example", "PRIVATE", "2012-01-01", "Jan 1, 2012", "Parent Private", "May 6, 2013"):
            self.assertNotIn(private, html)
        self.assertIn("Born Mar 4, 2013", html)  # marked public (true, not "true")
        self.assertIn("<th>Born</th>", html)
        self.assertIn("Loves defense.", html)  # bios are public

    def test_roster_order_and_sizes(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "roster", "props": {"team": "t1", "layout": "table"}}]}
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "players": PLAYERS}
        html = renderer.render_page({"name": "S"}, [page], page, ctx)
        # By number (7 and 007 tie, then last name), then unnumbered by last name.
        order = [html.index(n) for n in ("Tom &amp; Jerry", "Amy Zhu", "Zed Adams", "Bad Number", "No Number")]
        self.assertEqual(order, sorted(order))
        self.assertNotIn("Other Team", html)
        self.assertNotIn("140 lb", html)  # height/weight only when the block opts in
        page["blocks"][0]["props"]["size"] = "show"
        self.assertIn("140 lb", renderer.render_page({"name": "S"}, [page], page, ctx))

    def test_club_icon(self):
        html = self.render([], site={"name": "S", "logo": "https://x/logo.png"})
        self.assertIn('<link rel="icon" href="https://x/logo.png">', html)
        self.assertIn('<img class="sb-logo" src="https://x/logo.png" alt="">S</a>', html)
        html = self.render([], site={"name": "S", "logo": "javascript:alert(1)"})
        self.assertNotIn("sb-logo", html)
        self.assertNotIn('rel="icon"', html)

    def test_html_block_is_safe(self):
        hostile = ("<script>alert(1)</script><img src=x onerror=alert(1)><a href=\"javascript:alert(1)\" onmouseover=x>a</a>"
                   "<iframe src=https://evil.example></iframe><p style=\"background:url(javascript:1)\" class=x>p</p>"
                   "<svg onload=alert(1)><circle/></svg><object data=x></object><a href=\"&#106;avascript:1\">b</a>"
                   "<div><p>unclosed")
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [{"id": "h", "type": "html", "props": {"html": hostile}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        self.assertEqual(html.count("<script"), 1)  # only the platform's own
        for bad in ("onerror", "onmouseover", "onload", "<iframe", "<svg", "<object", "javascript:", "style=\"background", 'class="x"'):
            self.assertNotIn(bad, html)
        self.assertIn('<div class="sb-rich"><img src="#"><a href="#">a</a><p>p</p><a href="#">b</a><div><p>unclosed</p></div></div>', html)

    def test_video_block_embeds_only_youtube(self):
        def render(url):
            page = {"page_id": "p", "title": "Home", "path": "", "blocks": [{"id": "v", "type": "video", "props": {"url": url, "heading": "Game"}}]}
            return renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        html = render("https://youtu.be/dQw4w9WgXcQ?t=42")
        self.assertIn('<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42" title="Game"', html)
        for bad in ("https://evil.example/watch?v=dQw4w9WgXcQ", "https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
                    "https://youtu.be/dQw4w9WgXcQ\"><script>alert(1)</script>", "javascript:alert(1)"):
            html = render(bad)
            self.assertNotIn("<iframe", html, bad)
            self.assertEqual(html.count("<script"), 1, bad)

    def test_chosen_fonts(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": []}
        def render(theme):
            return renderer.render_page({"name": "S", "theme": theme}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        html = render({"fonts": "classic", "heading_font": "oswald"})
        self.assertIn("family=Oswald:wght@400;600;700&amp;family=Source+Serif+4:wght@400;600;700", html)
        self.assertIn("--sb-heading-font:'Oswald', Impact, system-ui, sans-serif;--sb-body-font:'Source Serif 4', Georgia, serif", html)
        self.assertIn("family=Lora:wght@400;600;700&amp;display", render({"heading_font": "lora", "body_font": "lora"}))
        self.assertEqual(render({"heading_font": "nope"}), render({}))  # unknown: the pair, as before

    def test_contact_uses_club_info_and_staff_privacy_holds(self):
        info = {"email": "info@club.example", "street_address": "1 Court St", "mailing_address": "PO Box 9", "instagram": "https://instagram.com/club",
                "website": "javascript:x"}
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "c", "type": "contact", "props": {"show": ["email", "street", "address", "map", "socials"], "email": "typed@club.example"}},
            {"id": "s", "type": "staff", "props": {"layout": "table", "fields": ["title", "email", "phone"]}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026,
                                                                  "info": info, "staff": STAFF})
        self.assertIn('href="mailto:info@club.example"', html)
        # Club Info's email, not what the block once had typed in.
        self.assertNotIn("typed@club.example", html)
        # The street address links to Google Maps; the mailing address is text.
        self.assertIn('<span>Street address</span><div><a href="https://www.google.com/maps/search/?api=1&amp;query=1%20Court%20St" '
                      'target="_blank" rel="noopener">1 Court St</a></div>', html)
        self.assertIn("<span>Mailing address</span><div>PO Box 9</div>", html)
        # "map" is still in this block's show list, but the old link is gone.
        self.assertNotIn("Get directions", html)
        self.assertIn('<a class="sb-social sb-social-instagram" href="https://instagram.com/club" title="Instagram" aria-label="Instagram"></a>', html)
        self.assertNotIn("javascript:", html)
        for m in STAFF:
            if isinstance(m, dict) and m.get("email") and m.get("show_email") is not True:
                self.assertNotIn(m["email"], html)  # email only when they allow it

    def test_days_ahead_window(self):
        self.assertEqual(renderer.add_days("2026-12-25", 7), "2027-01-01")
        self.assertEqual(renderer.add_days("2028-02-27", 2), "2028-02-29")
        self.assertEqual(renderer.add_days("nope", 7), "")
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "s", "type": "schedule", "props": {"show": "upcoming", "layout": "compact", "days": "7"}}]}
        rows = [{"game_id": "a", "team_id": "t", "date": "2026-12-19", "opponent": "Near"}, {"game_id": "b", "team_id": "t", "date": "2026-12-20", "opponent": "Far"}]
        html = renderer.render_page({"name": "S"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": "2026-12-12",
                                                                  "schedule": rows, "teams": [{"team_id": "t", "name": "T"}]})
        self.assertIn("Near", html)
        self.assertNotIn("Far", html)
        self.assertEqual([renderer.days_window(d, "2026-12-12") for d in ("2026-12-19", "2026-12-20", "2027-03-12", "2027-03-13")], [7, 14, 90, 0])

    def test_style_settings_are_values_from_a_list(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "t", "type": "text", "props": {"body": "x", "layout_align": "center\" onclick=\"x", "layout_background": "accent"}}]}
        def render(theme):
            return renderer.render_page({"name": "S", "theme": theme}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026})
        plain = render({})
        self.assertIn("--sb-body-font:'Barlow', system-ui, sans-serif;--sb-band-text:#ffffff;--sb-on-secondary:#ffffff;--sb-accent:#ffffff;--sb-accent-text:#2f5bea}</style>", plain)  # defaults add nothing
        # The old full-width background was replaced by the Background panel.
        self.assertIn('class="sb-block sb-text"', plain)
        self.assertNotIn("sb-lay-bg", plain)
        self.assertNotIn("onclick", plain)
        styled = render({"h1_color": "#ff0000", "button_shape": "square", "h2_color": "red;}body{display:none", "block_align": "center"})
        self.assertIn(";--sb-h1-color:#ff0000;--sb-button-radius:0}", styled)
        self.assertNotIn("display:none", styled)
        self.assertIn('class="sb-block sb-text sb-lay-center"', styled)

    def test_club_tags_fill_text_and_links_safely(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "a", "type": "text", "props": {"heading": "{{club.name}}: {{club.email}}", "body": "{{club.nope}}"}},
            {"id": "b", "type": "cta", "props": {"buttonText": "IG", "buttonUrl": "{{club.instagram}}"}},
            {"id": "c", "type": "cta", "props": {"buttonText": "Bad", "buttonUrl": "{{club.website}}"}},
        ]}
        info = {"email": "a@b.example", "instagram": "https://instagram.com/club", "website": "javascript:alert(1)", "x": "<b>"}
        html = renderer.render_page({"name": "Bulldogs"}, [page], page, {"base_path": "/s/", "css_href": "/c.css", "year": 2026, "info": info})
        self.assertIn("Bulldogs: a@b.example", html)
        self.assertIn('href="https://instagram.com/club"', html)
        self.assertIn("{{club.nope}}", html)  # unknown tags stay, so typos show
        self.assertNotIn("javascript:", html)  # tags go through the same URL checks

    def test_sign_in_link(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": []}
        ctx = {"base_path": "/s/", "css_href": "/c.css", "year": 2026}
        html = renderer.render_page({"name": "S"}, [page], page, dict(ctx, sign_in_url="https://app.example/#/club/abc"))
        self.assertIn('<a class="sb-signin" href="https://app.example/#/club/abc">Sign in</a></nav>', html)
        self.assertNotIn("sb-signin", renderer.render_page({"name": "S"}, [page], page, ctx))
        self.assertNotIn("sb-signin", renderer.render_page({"name": "S"}, [page], page, dict(ctx, sign_in_url="javascript:x")))

    def test_phone_menu(self):
        html = self.render([])
        self.assertIn('<button type="button" class="sb-menu-button" aria-controls="sb-nav"', html)
        self.assertIn('<nav class="sb-nav" id="sb-nav">', html)
        self.assertIn('root.classList.add("sb-js")', html)

    def test_nav_layout(self):
        self.assertIn('<body class="sb-nav-top">', self.render([]))
        self.assertIn('<body class="sb-nav-side">', self.render([], site={"name": "S", "theme": {"nav": "side"}}))
        self.assertIn('<body class="sb-nav-top">', self.render([], site={"name": "S", "theme": {"nav": "x\"><script>"}}))

    def test_unpublished_image_placeholders_are_omitted(self):
        html = self.render([{"id": "b", "type": "image", "props": {"src": ""}}])
        self.assertNotIn("sb-placeholder", html)
        self.assertNotIn('data-block-id="b"', html)


if __name__ == "__main__":
    unittest.main()
