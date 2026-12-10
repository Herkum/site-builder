"""Turns a site's pages into static HTML.

This module and frontend/src/render/render.js are ports of each other: the
editor preview renders with the JS one, publishing renders with this one,
and backend/tests/test_renderer_parity.py fails if their output for the same
input ever differs. Change both together.
"""

import re
from datetime import date as Date
from decimal import Decimal
from urllib.parse import quote

FONT_PAIRS = {
    "modern": {
        "label": "Modern",
        "families": ["Inter"],
        "heading": "'Inter', system-ui, sans-serif",
        "body": "'Inter', system-ui, sans-serif",
    },
    "classic": {
        "label": "Classic",
        "families": ["Playfair Display", "Source Serif 4"],
        "heading": "'Playfair Display', Georgia, serif",
        "body": "'Source Serif 4', Georgia, serif",
    },
    "friendly": {
        "label": "Friendly",
        "families": ["Poppins", "Nunito"],
        "heading": "'Poppins', system-ui, sans-serif",
        "body": "'Nunito', system-ui, sans-serif",
    },
    "technical": {
        "label": "Technical",
        "families": ["Space Grotesk", "IBM Plex Sans"],
        "heading": "'Space Grotesk', system-ui, sans-serif",
        "body": "'IBM Plex Sans', system-ui, sans-serif",
    },
}

DEFAULT_THEME = {
    "primary": "#2f5bea",
    "background": "#ffffff",
    "text": "#1d2330",
    "fonts": "modern",
    "nav": "top",
}

# Where the site's page links go: a header bar across the top, or a
# sidebar down the left (which falls back to the top bar on phones).
NAV_LAYOUTS = {"top": "Top header", "side": "Left sidebar"}

# The one script on every published page. It runs in <head> and listens on
# document, so it needs no DOM yet, and it tags <html> with sb-js so things
# only hide when the script can bring them back.
# - Phone-width menu (below 720px): the page links hide behind a Menu
#   button, as basketball-website's initNavToggle does.
# - Schedule team filter: shows one team's rows (data-team) and hides
#   months left empty.
SITE_SCRIPT = """(function () {
  var root = document.documentElement;
  root.classList.add("sb-js");
  function setOpen(open) {
    root.classList.toggle("sb-menu-open", open);
    var button = document.querySelector(".sb-menu-button");
    if (button) {
      button.setAttribute("aria-expanded", String(open));
      button.textContent = open ? "Close" : "Menu";
    }
    return button;
  }
  document.addEventListener("click", function (e) {
    if (e.target.closest(".sb-menu-button")) setOpen(!root.classList.contains("sb-menu-open"));
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && root.classList.contains("sb-menu-open")) {
      var button = setOpen(false);
      if (button) button.focus();
    }
  });
  document.addEventListener("click", function (e) {
    var picked = e.target.closest(".sb-team-filter button");
    if (!picked) return;
    var block = picked.closest(".sb-block");
    var team = picked.getAttribute("data-filter");
    block.querySelectorAll(".sb-team-filter button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === picked));
    });
    block.querySelectorAll("[data-team]").forEach(function (row) {
      row.hidden = team !== "" && row.getAttribute("data-team") !== team;
    });
    block.querySelectorAll(".sb-month-group").forEach(function (group) {
      group.hidden = !group.querySelector("[data-team]:not([hidden])");
    });
  });
})();"""

HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
SAFE_SCHEME = re.compile(r"^(https?:|mailto:|tel:)", re.IGNORECASE)
CSS_URL_UNSAFE = re.compile(r"[\s'\"()\\]")
PARAGRAPH_BREAK = re.compile(r"\n\s*\n")
NOT_PHONE_CHAR = re.compile(r"[^0-9+]")
IMAGE_WIDTHS = ["full", "wide", "narrow"]


# Block props come from user-edited JSON, so anything that isn't the
# expected type is treated as empty rather than stringified.
def _str(value):
    return value if isinstance(value, str) else ""


def _num(value):
    if isinstance(value, bool):
        return 0
    return value if isinstance(value, (int, float, Decimal)) else 0


def _obj(value):
    return value if isinstance(value, dict) else {}


def _list(value):
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def esc(value):
    return (
        _str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#39;")
    )


def safe_url(value):
    url = _str(value).strip()
    if not url:
        return ""
    if SAFE_SCHEME.match(url) or url.startswith("/") or url.startswith("#"):
        return url
    return "#"


# For url('...') inside a style attribute. HTML-escaping alone isn't enough
# there: the parser decodes &#39; back to ' before CSS sees it, so the
# characters that could end the url() are percent-encoded instead.
def _css_url(value):
    return CSS_URL_UNSAFE.sub(lambda m: "%" + format(ord(m.group(0)), "02X"), safe_url(value))


def _paragraphs(value):
    parts = [p.strip() for p in PARAGRAPH_BREAK.split(_str(value).replace("\r\n", "\n"))]
    return "".join("<p>" + esc(p).replace("\n", "<br>") + "</p>" for p in parts if p)


def _heading(tag, value):
    return f"<{tag}>{esc(value)}</{tag}>" if _str(value) else ""


def _button(text, url):
    if not _str(text):
        return ""
    return f'<a class="sb-button" href="{esc(safe_url(url) or "#")}">{esc(text)}</a>'


def _placeholder(ctx, label):
    return f'<div class="sb-placeholder">{esc(label)}</div>' if ctx.get("preview") else ""


def _section(block, classes, inner, extra=""):
    cls = " ".join(["sb-block", f"sb-{block['type']}"] + classes)
    return f'<section class="{cls}" data-block-id="{esc(block["id"])}"{extra}><div class="sb-inner">{inner}</div></section>'


def _hero(block, p, ctx):
    image = _css_url(p.get("image"))
    classes = ["sb-align-left" if p.get("align") == "left" else "sb-align-center"]
    if image:
        classes.append("sb-has-image")
    inner = f"<h1>{esc(p.get('heading'))}</h1>"
    if _str(p.get("subheading")):
        inner += f'<p class="sb-lead">{esc(p.get("subheading"))}</p>'
    inner += _button(p.get("buttonText"), p.get("buttonUrl"))
    style = f" style=\"background-image:url('{esc(image)}')\"" if image else ""
    return _section(block, classes, inner, style)


def _text(block, p, ctx):
    return _section(block, [], f'<div class="sb-narrow">{_heading("h2", p.get("heading"))}{_paragraphs(p.get("body"))}</div>')


def _image(block, p, ctx):
    src = safe_url(p.get("src"))
    width = p.get("width") if p.get("width") in IMAGE_WIDTHS else "wide"
    if not src:
        empty = _placeholder(ctx, "Add an image")
        return _section(block, [f"sb-width-{width}"], empty) if empty else ""
    caption = f"<figcaption>{esc(p.get('caption'))}</figcaption>" if _str(p.get("caption")) else ""
    figure = f'<figure class="sb-figure"><img src="{esc(src)}" alt="{esc(p.get("alt"))}" loading="lazy">{caption}</figure>'
    return _section(block, [f"sb-width-{width}"], figure)


def _features(block, p, ctx):
    cards = "".join(
        f'<div class="sb-card">{_heading("h3", item.get("title"))}{_paragraphs(item.get("text"))}</div>'
        for item in _list(p.get("items"))
    )
    return _section(block, [], f'{_heading("h2", p.get("heading"))}<div class="sb-grid">{cards}</div>')


def _gallery(block, p, ctx):
    images = "".join(
        f'<img src="{esc(safe_url(item.get("src")))}" alt="{esc(item.get("alt"))}" loading="lazy">'
        for item in _list(p.get("images"))
        if safe_url(item.get("src"))
    )
    body = f'<div class="sb-gallery">{images}</div>' if images else _placeholder(ctx, "Add some photos")
    return _section(block, [], _heading("h2", p.get("heading")) + body)


def _cta(block, p, ctx):
    return _section(
        block, [], _heading("h2", p.get("heading")) + _paragraphs(p.get("text")) + _button(p.get("buttonText"), p.get("buttonUrl"))
    )


def _contact(block, p, ctx):
    rows = []
    email, phone, address = _str(p.get("email")), _str(p.get("phone")), _str(p.get("address"))
    if email:
        rows.append(f'<li><span>Email</span><a href="mailto:{esc(email.strip())}">{esc(email)}</a></li>')
    if phone:
        rows.append(f'<li><span>Phone</span><a href="tel:{esc(NOT_PHONE_CHAR.sub("", phone))}">{esc(phone)}</a></li>')
    if address:
        rows.append("<li><span>Address</span><div>" + esc(address.replace("\r\n", "\n")).replace("\n", "<br>") + "</div></li>")
    details = f'<ul class="sb-contact">{"".join(rows)}</ul>' if rows else ""
    which = p.get("staff") if p.get("staff") in STAFF_FILTERS else ""
    people = _staff_cards(ctx.get("staff"), which) if which else ""
    if which and not people:
        people = _placeholder(ctx, "No staff to show yet: turn on “Show on the website” in the Staff tab.")
    return _section(block, [], f'<div class="sb-narrow">{_heading("h2", p.get("heading"))}{details}</div>{people}')


# Staff on the Contact block. ctx["staff"] is the club's Staff rows; only
# people marked show_on_site (with a name) appear, and their sign-in email
# only with show_email.

STAFF_FILTERS = ("all", "coaches", "admins")
ROLE_TITLES = {"admin": "Club admin", "coach": "Coach"}


def _staff_cards(staff, which):
    people = [
        m
        for m in _list(staff)
        if m.get("show_on_site") is True
        and _str(m.get("name"))
        and (which == "all" or m.get("role") == ("coach" if which == "coaches" else "admin"))
    ]
    # Admins first, then by name (stable, like the JS sort).
    people.sort(key=lambda m: (0 if m.get("role") == "admin" else 1, _str(m.get("name"))))
    cards = []
    for m in people:
        photo = safe_url(m.get("photo"))
        image = f'<img class="sb-person-photo" src="{esc(photo)}" alt="" loading="lazy">' if photo and photo != "#" else ""
        title = _str(m.get("title")) or ROLE_TITLES.get(_str(m.get("role")), "")
        links = []
        if m.get("show_email") is True and _str(m.get("email")):
            links.append(f'<a href="mailto:{esc(m["email"])}">{esc(m["email"])}</a>')
        if _str(m.get("phone")):
            links.append(f'<a href="tel:{esc(NOT_PHONE_CHAR.sub("", m["phone"]))}">{esc(m["phone"])}</a>')
        contact = f'<p class="sb-person-contact">{"".join(links)}</p>' if links else ""
        cards.append(
            f'<div class="sb-person">{image}<div class="sb-person-text">{_heading("h3", m.get("name"))}'
            + (f'<p class="sb-person-title">{esc(title)}</p>' if title else "")
            + f'{_paragraphs(m.get("bio"))}{contact}</div></div>'
        )
    return f'<div class="sb-people">{"".join(cards)}</div>' if cards else ""


# News & Events. Posts are club data (the News table), passed in as
# ctx["news"]; ctx["today"] (YYYY-MM-DD) decides what's current, the same
# way basketball-website's isNewsActive does: news shows from its date
# until its optional end date, events until their last day. Because
# published pages are static, "today" is the day of the last publish.

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
NEWS_LAYOUTS = ["list", "cards", "featured", "compact"]
ISO_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")
NEWS_LIMIT = re.compile(r"[1-9][0-9]?")


def _format_date(iso):
    m = ISO_DATE.fullmatch(_str(iso))
    if not m or not 1 <= int(m.group(2)) <= 12:
        return ""
    return f"{MONTHS[int(m.group(2)) - 1]} {int(m.group(3))}, {m.group(1)}"


def _current_posts(posts, today):
    """Events soonest first, news newest first (sorts are stable in both
    languages, so ties keep their input order)."""
    events = sorted(
        (p for p in _list(posts) if p.get("kind") == "event" and (_str(p.get("end_date")) or _str(p.get("date"))) >= today),
        key=lambda p: _str(p.get("date")),
    )
    news = sorted(
        (
            p
            for p in _list(posts)
            if p.get("kind") != "event"
            and _str(p.get("date"))
            and _str(p.get("date")) <= today
            and (not _str(p.get("end_date")) or _str(p.get("end_date")) >= today)
        ),
        key=lambda p: _str(p.get("date")),
        reverse=True,
    )
    return events, news


def _post_meta(post):
    when = _format_date(post.get("date"))
    if post.get("kind") == "event" and _str(post.get("end_date")) and post.get("end_date") != post.get("date"):
        when += f" – {_format_date(post.get('end_date'))}"
    parts = [part for part in (when, _str(post.get("time")), _str(post.get("location"))) if part]
    tag = '<span class="sb-post-tag">Event</span>' if post.get("kind") == "event" else ""
    return f'<p class="sb-post-meta">{tag}{esc(" · ".join(parts))}</p>'


def _post_image(post):
    src = safe_url(post.get("image"))
    return f'<img class="sb-post-photo" src="{esc(src)}" alt="" loading="lazy">' if src and src != "#" else ""


def _post_id(post):
    return f"news-{esc(post.get('post_id'))}"


def _excerpt(post):
    """The first paragraph; CSS clamps it to a few lines (rather than
    cutting characters here, where JS and Python count emoji differently)."""
    first = PARAGRAPH_BREAK.split(_str(post.get("body")).replace("\r\n", "\n"))[0].strip()
    return f'<p class="sb-post-excerpt">{esc(first)}</p>' if first else ""


def _post_link(post, more_url, inner, cls):
    """Cards and headlines link to the story's full version on the "Link
    to" page (a List block there gives each story an id)."""
    base = safe_url(more_url)
    if base and base != "#":
        return f'<a class="{cls}" href="{esc(base)}#{_post_id(post)}">{inner}</a>'
    return f'<div class="{cls}">{inner}</div>'


def _post_card(post, more_url, cls):
    inner = f'{_post_image(post)}<div class="sb-post-text">{_post_meta(post)}{_heading("h3", post.get("title"))}{_excerpt(post)}</div>'
    return _post_link(post, more_url, inner, cls)


def _render_posts(posts, layout, more_url):
    if layout == "list":
        return "".join(
            f'<article class="sb-post" id="{_post_id(p)}">{_post_image(p)}<div class="sb-post-text">'
            f'{_post_meta(p)}{_heading("h3", p.get("title"))}{_paragraphs(p.get("body"))}</div></article>'
            for p in posts
        )
    if layout == "compact":
        rows = "".join(
            "<li>"
            + _post_link(p, more_url, f'{_post_meta(p)}<span class="sb-post-title">{esc(p.get("title"))}</span>', "sb-post-row")
            + "</li>"
            for p in posts
        )
        return f'<ul class="sb-post-compact">{rows}</ul>'
    rest, lead = posts, ""
    if layout == "featured":
        lead = _post_card(posts[0], more_url, "sb-post-card sb-post-lead")
        rest = posts[1:]
    grid = (
        '<div class="sb-post-grid">' + "".join(_post_card(p, more_url, "sb-post-card") for p in rest) + "</div>" if rest else ""
    )
    return lead + grid


def _news(block, p, ctx):
    layout = p.get("layout") if p.get("layout") in NEWS_LAYOUTS else "cards"
    show = p.get("show") if p.get("show") in ("news", "events") else "both"
    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    events, news = _current_posts(ctx.get("news"), _str(ctx.get("today")))
    groups = []
    if show != "news":
        groups.append(("Upcoming events", events))
    if show != "events":
        groups.append(("News", news))
    filled = [(label, posts[:limit] if limit else posts) for label, posts in groups]
    filled = [(label, posts) for label, posts in filled if posts]
    body = "".join(
        (f'<h3 class="sb-post-group">{label}</h3>' if len(filled) > 1 else "")
        + f'<div class="sb-posts sb-posts-{layout}">{_render_posts(posts, layout, p.get("moreUrl"))}</div>'
        for label, posts in filled
    )
    if not body:
        body = f'<p class="sb-post-empty">{"No upcoming events." if show == "events" else "No news right now."}</p>'
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
    return _section(block, [], _heading("h2", p.get("heading")) + body + more)


# Schedule. Games, practices, and events are club data (the Schedule
# table), passed in as ctx["schedule"], with ctx["teams"] for team names.
# Like News, what's "upcoming" is decided by ctx["today"]. Modelled on
# basketball-website's schedule page: a month-grouped table with a team
# filter (wired up by SITE_SCRIPT), vs/at matchups, and W/L results.

WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
LONG_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]
SCHEDULE_LAYOUTS = ["table", "cards", "compact"]
SCHEDULE_SHOW = ["upcoming", "results", "all"]
SCORE = re.compile(r"[0-9]{1,3}")


def _parse_date(iso):
    """A real calendar date as {y, mo, d, weekday (Sunday 0)}, or None.
    Years below 1000 are refused to match the JS port (Date.UTC maps 0-99
    to 1900-1999)."""
    m = ISO_DATE.fullmatch(_str(iso))
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 1000:
        return None
    try:
        weekday = (Date(y, mo, d).weekday() + 1) % 7
    except ValueError:
        return None
    return {"y": y, "mo": mo, "d": d, "weekday": weekday}


def _maps_url(address):
    # The same characters encodeURIComponent leaves alone.
    try:
        return "https://www.google.com/maps/search/?api=1&query=" + quote(address, safe="-_.!~*'()")
    except UnicodeEncodeError:
        return ""  # a lone surrogate can't be encoded


def _is_game(g):
    return g.get("kind") not in ("practice", "event")


def _matchup(g):
    if g.get("kind") == "practice":
        return _str(g.get("title")) or "Practice"
    if g.get("kind") == "event":
        return _str(g.get("title")) or "Event"
    return ("at " if g.get("home_away") == "away" else "vs ") + _str(g.get("opponent"))


def _game_result(g):
    if not _is_game(g):
        return ""
    us, them = _str(g.get("our_score")), _str(g.get("opponent_score"))
    if not SCORE.fullmatch(us) or not SCORE.fullmatch(them):
        return ""
    us, them = int(us), int(them)
    cls, label = ("win", "W") if us > them else ("loss", "L") if us < them else ("tie", "T")
    return f'<span class="sb-result sb-result-{cls}">{label} {us}–{them}</span>'


def _game_location(g):
    home = _is_game(g) and g.get("home_away") not in ("away", "neutral")
    name = _str(g.get("location")) or ("Home" if home else "")
    url = _maps_url(g["address"]) if _str(g.get("address")) else ""
    if url:
        return f'<a href="{esc(url)}" target="_blank" rel="noopener">{esc(name or g["address"])}</a>'
    return esc(name)


def _game_label(g):
    return f' <span class="sb-game-label">{esc(g.get("title"))}</span>' if _is_game(g) and _str(g.get("title")) else ""


def _game_notes(g):
    return f'<div class="sb-game-notes">{esc(g.get("notes"))}</div>' if _str(g.get("notes")) else ""


def _render_schedule(rows, layout, team_name, show_team):
    def team_attr(g):
        return f' data-team="{esc(g.get("team_id"))}"' if show_team else ""

    if layout == "cards":
        cards = []
        for g, date in rows:
            meta = " · ".join(part for part in (esc(_str(g.get("time"))), _game_location(g)) if part)
            cards.append(
                f'<div class="sb-game-card"{team_attr(g)}>'
                f'<div class="sb-game-date"><span>{WEEKDAYS[date["weekday"]]}</span><strong>{date["d"]}</strong>'
                f'<span>{MONTHS[date["mo"] - 1]}</span></div>'
                '<div class="sb-game-text">'
                + (f'<p class="sb-game-team">{esc(team_name(g))}</p>' if show_team and team_name(g) else "")
                + f'<p class="sb-game-matchup">{esc(_matchup(g))}{_game_label(g)}</p>'
                + (f'<p class="sb-game-meta">{meta}</p>' if meta else "")
                + _game_result(g)
                + "</div></div>"
            )
        return f'<div class="sb-game-grid">{"".join(cards)}</div>'
    if layout == "compact":
        items = []
        for g, date in rows:
            when = " · ".join(
                part for part in (f'{WEEKDAYS[date["weekday"]]}, {MONTHS[date["mo"] - 1]} {date["d"]}', _str(g.get("time"))) if part
            )
            who = (f"{team_name(g)}: " if show_team and team_name(g) else "") + _matchup(g)
            items.append(
                f'<li{team_attr(g)}><span class="sb-game-when">{esc(when)}</span>'
                f'<span class="sb-game-matchup">{esc(who)}{_game_label(g)}</span>{_game_result(g)}</li>'
            )
        return f'<ul class="sb-game-list">{"".join(items)}</ul>'
    # Table: one per month, like basketball-website's schedule list.
    has_results = any(_game_result(g) for g, _ in rows)
    head = (
        "<thead><tr><th>Date</th><th>Time</th>"
        + ("<th>Team</th>" if show_team else "")
        + "<th>Event</th><th>Location</th>"
        + ("<th>Result</th>" if has_results else "")
        + "</tr></thead>"
    )
    months = []
    for g, date in rows:
        key = (date["y"], date["mo"])
        if not months or months[-1]["key"] != key:
            months.append({"key": key, "date": date, "rows": []})
        months[-1]["rows"].append((g, date))
    html = []
    for month in months:
        body = "".join(
            f'<tr{team_attr(g)}><td>{WEEKDAYS[date["weekday"]]}, {MONTHS[date["mo"] - 1]} {date["d"]}</td>'
            f'<td>{esc(g.get("time"))}</td>'
            + (f"<td>{esc(team_name(g))}</td>" if show_team else "")
            + f"<td>{esc(_matchup(g))}{_game_label(g)}{_game_notes(g)}</td><td>{_game_location(g)}</td>"
            + (f"<td>{_game_result(g)}</td>" if has_results else "")
            + "</tr>"
            for g, date in month["rows"]
        )
        html.append(
            f'<div class="sb-month-group"><h3 class="sb-month">{LONG_MONTHS[month["date"]["mo"] - 1]} {month["date"]["y"]}</h3>'
            f'<div class="sb-table-wrap"><table class="sb-schedule">{head}<tbody>{body}</tbody></table></div></div>'
        )
    return "".join(html)


def _schedule(block, p, ctx):
    layout = p.get("layout") if p.get("layout") in SCHEDULE_LAYOUTS else "table"
    show = p.get("show") if p.get("show") in SCHEDULE_SHOW else "upcoming"
    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    today = _str(ctx.get("today"))
    team = _str(p.get("team"))
    teams = {}
    for t in _list(ctx.get("teams")):
        teams[_str(t.get("team_id"))] = t

    def team_name(g):
        return _str((teams.get(_str(g.get("team_id"))) or {}).get("name"))

    rows = [(g, _parse_date(g.get("date"))) for g in _list(ctx.get("schedule"))]
    rows = [(g, date) for g, date in rows if date and (not team or _str(g.get("team_id")) == team)]
    if show == "upcoming":
        rows = [(g, date) for g, date in rows if g["date"] >= today]
    if show == "results":
        rows = [(g, date) for g, date in rows if g["date"] < today]
    rows.sort(key=lambda row: row[0]["date"])
    if show == "results":
        rows.reverse()
    if limit:
        rows = rows[:limit]

    # The team filter appears when the block shows every team and more than
    # one is on it; without JavaScript every row just stays visible.
    show_team = not team
    present = {_str(g.get("team_id")) for g, _ in rows}
    filter_teams = sorted((t for t in teams.values() if _str(t.get("team_id")) in present), key=lambda t: _num(t.get("order")))
    filter_html = ""
    if show_team and len(filter_teams) > 1:
        filter_html = (
            '<div class="sb-team-filter" role="group" aria-label="Show one team">'
            '<button type="button" data-filter="" aria-pressed="true">All teams</button>'
            + "".join(
                f'<button type="button" data-filter="{esc(t.get("team_id"))}" aria-pressed="false">{esc(_str(t.get("name")) or "Team")}</button>'
                for t in filter_teams
            )
            + "</div>"
        )

    empty = {"upcoming": "Nothing scheduled right now.", "results": "No results yet.", "all": "Nothing on the schedule yet."}[show]
    body = _render_schedule(rows, layout, team_name, show_team) if rows else f'<p class="sb-post-empty">{empty}</p>'
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
    return _section(block, [], _heading("h2", p.get("heading")) + filter_html + body + more)


RENDERERS = {
    "hero": _hero,
    "text": _text,
    "image": _image,
    "features": _features,
    "gallery": _gallery,
    "cta": _cta,
    "contact": _contact,
    "news": _news,
    "schedule": _schedule,
}


def render_block(block, ctx):
    block = _obj(block)
    block_type = _str(block.get("type"))
    if block_type not in RENDERERS:
        return ""
    return RENDERERS[block_type]({"id": _str(block.get("id")), "type": block_type}, _obj(block.get("props")), ctx)


def sort_pages(pages):
    return sorted(_list(pages), key=lambda p: (_num(p.get("order")), _str(p.get("path"))))


def page_href(base_path, page):
    path = _str(page.get("path"))
    return base_path + (f"{path}/" if path else "")


def resolve_theme(theme):
    theme = _obj(theme)

    def color(key):
        return theme[key] if HEX_COLOR.match(_str(theme.get(key))) else DEFAULT_THEME[key]

    fonts = theme["fonts"] if _str(theme.get("fonts")) in FONT_PAIRS else DEFAULT_THEME["fonts"]
    nav = theme["nav"] if _str(theme.get("nav")) in NAV_LAYOUTS else DEFAULT_THEME["nav"]
    return {"primary": color("primary"), "background": color("background"), "text": color("text"), "fonts": fonts, "nav": nav}


def render_page(site, pages, page, ctx):
    """ctx: {"base_path", "css_href" | "inline_css", "preview", "year", "today", "news", "staff", "schedule", "teams"}"""
    site = _obj(site)
    page = _obj(page)
    theme = resolve_theme(site.get("theme"))
    pair = FONT_PAIRS[theme["fonts"]]
    base_path = ctx["base_path"]
    site_name = _str(site.get("name")) or "Untitled site"
    page_title = _str(page.get("title")) or "Untitled"
    title = f"{page_title} | {site_name}" if _str(page.get("path")) else site_name
    description = _str(page.get("description")) or _str(site.get("description"))
    # The club icon: beside the name in the header, and the browser-tab icon.
    logo = "" if safe_url(site.get("logo")) == "#" else safe_url(site.get("logo"))
    fonts_url = (
        "https://fonts.googleapis.com/css2?"
        + "&".join(f"family={f.replace(' ', '+')}:wght@400;600;700" for f in pair["families"])
        + "&display=swap"
    )

    nav_links = []
    for p in sort_pages(pages):
        if p.get("showInNav") is False:
            continue
        active = ' class="sb-active"' if _str(p.get("page_id")) == _str(page.get("page_id")) else ""
        nav_links.append(
            f'<a href="{esc(page_href(base_path, p))}" data-page-id="{esc(p.get("page_id"))}"{active}>'
            f'{esc(_str(p.get("title")) or "Untitled")}</a>'
        )
    nav = "".join(nav_links)

    main = "\n".join(html for html in (render_block(b, ctx) for b in _list(page.get("blocks"))) if html)
    if not main and ctx.get("preview"):
        main = '<div class="sb-inner"><div class="sb-empty">This page has no blocks yet.</div></div>'

    inline_css = ctx.get("inline_css")
    lines = [
        "<!doctype html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        f"<title>{esc(title)}</title>",
        f'<meta name="description" content="{esc(description)}">' if description else None,
        f'<link rel="icon" href="{esc(logo)}">' if logo else None,
        '<link rel="preconnect" href="https://fonts.googleapis.com">',
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
        f'<link rel="stylesheet" href="{esc(fonts_url)}">',
        f"<style>{inline_css}</style>" if isinstance(inline_css, str) else f'<link rel="stylesheet" href="{esc(ctx.get("css_href"))}">',
        f"<style>:root{{--sb-primary:{theme['primary']};--sb-bg:{theme['background']};--sb-text:{theme['text']};"
        f"--sb-heading-font:{pair['heading']};--sb-body-font:{pair['body']}}}</style>",
        f"<script>{SITE_SCRIPT}</script>",
        "</head>",
        f'<body class="sb-nav-{theme["nav"]}">',
        f'<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="{esc(base_path)}">'
        + (f'<img class="sb-logo" src="{esc(logo)}" alt="">' if logo else "")
        + f'{esc(site_name)}</a>'
        '<button type="button" class="sb-menu-button" aria-controls="sb-nav" aria-expanded="false">Menu</button>'
        f'<nav class="sb-nav" id="sb-nav">{nav}</nav></div></header>',
        "<main>",
        main,
        "</main>",
        f'<footer class="sb-footer"><div class="sb-inner">&copy; {ctx["year"]} {esc(site_name)}</div></footer>',
        "</body>",
        "</html>",
    ]
    return "\n".join(line for line in lines if line is not None) + "\n"
