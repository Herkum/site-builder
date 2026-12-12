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
    {"email": "odd@x.com", "roles": "coach", "name": "String roles", "show_on_site": True},
    "junk",
]

STAFF_PAGE = {
    "page_id": "contact",
    "title": "Contact",
    "path": "contact",
    "blocks": [
        {"id": f"c-{which}", "type": "contact", "props": {"heading": "Contact", "email": "a@b.c", "staff": which}}
        for which in ("all", "coaches", "admins", "", "bogus", None)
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
    for key in ("today", "info", "news", "staff", "schedule", "teams", "players", "locations", "albums"):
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

    def test_club_tags(self):
        info = {"email": "hello@club.example", "instagram": "https://instagram.com/club", "x": NASTY, "phone": 5}
        page = {"page_id": "t", "title": "Tags", "path": "", "blocks": [
            {"id": "a", "type": "text", "props": {"heading": "{{club.name}} · {{ club.email }}", "body": "Call {{club.phone}}. {{club.nope}} {{club.x}}"}},
            {"id": "b", "type": "cta", "props": {"heading": "Follow", "buttonText": "Instagram", "buttonUrl": "{{club.instagram}}"}},
            {"id": "c", "type": "cta", "props": {"heading": "Mail", "buttonText": "Email", "buttonUrl": "mailto:{{club.email}}"}},
            {"id": "d", "type": "features", "props": {"items": [{"title": "{{club.website}}", "text": "{{club.address}}"}, "junk"]}},
        ]}
        for ctx_info in (info, {}, None, "junk"):
            ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026}
            if ctx_info is not None:
                ctx["info"] = ctx_info
            self.assert_same(SITE, [page], ctx)

    def test_sign_in_link(self):
        for url in ("https://app.example/#/club/abc", "javascript:alert(1)", "", 5):
            self.assert_same(SITE, PAGES[:1], {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "signInUrl": url})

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

    def test_contact_staff(self):
        pages = [STAFF_PAGE]
        ctx = {"basePath": "/s/", "cssHref": "/c.css", "preview": False, "year": 2026, "staff": STAFF}
        self.assert_same(SITE, pages, ctx)
        self.assert_same(SITE, pages, dict(ctx, preview=True, staff=[]))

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
        # Events soonest first, then news newest first.
        titles = ("Ongoing", "Today", "Tournament", "No kind = news", "Tom &amp; Jerry", "Same day")
        order = [html.index(f'<span class="sb-post-title">{t}') for t in titles]
        self.assertIn('<p class="sb-post-meta">Dec 2, 2026</p><span class="sb-post-title">Old-style', html)
        self.assertEqual(order, sorted(order))
        self.assertIn("Dec 20, 2026 – Dec 22, 2026 · 9:00 AM · Main Gym", html)

    def test_contact_staff_privacy(self):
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
        self.assertIn('<h3>Builder</h3></div>', html)  # no public title for site builders
        self.assertEqual(order, sorted(order))

    def test_schedule_content(self):
        page = {"page_id": "p", "title": "Home", "path": "", "blocks": [
            {"id": "b", "type": "schedule", "props": {"show": "all", "layout": "table"}}]}
        html = renderer.render_page({"name": "S"}, [page], page, {
            "base_path": "/s/", "css_href": "/c.css", "year": 2026, "today": TODAY, "schedule": SCHEDULE, "teams": TEAMS})
        self.assertNotIn("Bad date", html)
        self.assertNotIn("Tiny year", html)
        self.assertIn("<h3 class=\"sb-month\">November 2026</h3>", html)
        self.assertIn("Sat, Dec 12", html)  # 2026-12-12 is a Saturday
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
        self.assertIn("Sat, Dec 5 – Sat, Dec 12", html)
        self.assertIn('<tr class="sb-kind-event" data-team="*">', html)
        self.assertIn('<a class="sb-game-link" href="https://x.com/sign-up"', html)
        self.assertIn("<p>All welcome</p>", html)
        self.assertNotIn("ignored.example", html)
        self.assertNotIn("Practices ignore titles", html)
        self.assertNotIn("notes are for games", html)
        # Practices show start – end; an end alone, or on a game, is ignored.
        self.assertIn("<td>5:30 PM – 7:00 PM</td>", html)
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
        self.assertIn("Dec 21, 2026 · 9:00 AM – 3:30 PM · Bulldog Arena", html)  # events on News blocks too
        self.assertIn("<td>12:05 AM</td>", html)
        self.assertIn("<td>12:00 PM – 1:30 PM</td>", html)
        self.assertIn("<td>24:00</td>", html)  # not a time: shown as typed
        self.assertIn('vs Tagged</span> <span class="sb-game-label">League</span> <span class="sb-game-label">Tom &amp;', html)
        self.assertNotIn("Old label", html)  # tags win over the old label
        self.assertIn('Tags not a list</span> <span class="sb-game-label">Kept</span>', html)
        self.assertNotIn("Practices have none", html)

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
