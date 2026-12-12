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
      var rowTeam = row.getAttribute("data-team");
      row.hidden = team !== "" && rowTeam !== team && rowTeam !== "*";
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


def _staff_roles(m):
    """A staff member's roles: `roles`, or the single `role` older rows have."""
    roles = m.get("roles")
    return [r for r in roles if isinstance(r, str)] if isinstance(roles, list) else [_str(m.get("role"))]


def _role_title(m):
    """Shown when a staff member has no title: Coach over Club admin; other
    roles (site builder, content editor) aren't public titles."""
    roles = _staff_roles(m)
    return "Coach" if "coach" in roles else "Club admin" if "admin" in roles else ""


def _staff_cards(staff, which):
    people = [
        m
        for m in _list(staff)
        if m.get("show_on_site") is True
        and _str(m.get("name"))
        and (which == "all" or ("coach" if which == "coaches" else "admin") in _staff_roles(m))
    ]
    # Admins first, then by name (stable, like the JS sort).
    people.sort(key=lambda m: (0 if "admin" in _staff_roles(m) else 1, _str(m.get("name"))))
    cards = []
    for m in people:
        photo = safe_url(m.get("photo"))
        image = f'<img class="sb-person-photo" src="{esc(photo)}" alt="" loading="lazy">' if photo and photo != "#" else ""
        title = _str(m.get("title")) or _role_title(m)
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


# News & Events. Stories are club data (the News table, ctx["news"]);
# events come from the schedule (ctx["schedule"] entries of kind "event"),
# so an event is entered once and shows on both blocks. ctx["today"]
# (YYYY-MM-DD) decides what's current, the same way basketball-website's
# isNewsActive does: a story shows from its date until its optional end
# date, an event until its last day. Because published pages are static,
# "today" is the day of the last publish.

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
NEWS_LAYOUTS = ["list", "cards", "featured", "compact"]
ISO_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")
NEWS_LIMIT = re.compile(r"[1-9][0-9]?")
DIGITS = re.compile(r"[0-9]{1,3}")


def _format_date(iso):
    m = ISO_DATE.fullmatch(_str(iso))
    if not m or not 1 <= int(m.group(2)) <= 12:
        return ""
    return f"{MONTHS[int(m.group(2)) - 1]} {int(m.group(3))}, {m.group(1)}"


def _current_posts(posts, schedule, today, locations=None):
    """Events soonest first, news newest first (sorts are stable in both
    languages, so ties keep their input order)."""
    places = _places_by_id(locations)
    events = sorted(
        (
            {
                "post_id": g.get("game_id"),
                "kind": "event",
                "title": g.get("title"),
                "date": g.get("date"),
                "end_date": g.get("end_date") if _event_end(g) else "",
                "time": _time_label(g),
                "location": _place(g, places)[0],
                "body": g.get("details"),
                "image": "",
                "album_id": g.get("album_id"),
            }
            for g in _list(schedule)
            if g.get("kind") == "event" and _parse_date(g.get("date")) and not schedule_past(g, today)
        ),
        key=lambda p: _str(p.get("date")),
    )
    # Stories are never tagged as events, whatever an old row says.
    news = sorted(
        (
            dict(p, kind="news")
            for p in _list(posts)
            if _str(p.get("date"))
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


def _post_title(post, more_url):
    """Cards and headlines link to the story's full version on the "Link
    to" page (a List block there gives each story an id). The link is on
    the title and CSS stretches it over the whole card, so a Photos link
    can sit in the card too (links can't nest)."""
    base = safe_url(more_url)
    if base and base != "#":
        return f'<a class="sb-post-link" href="{esc(base)}#{_post_id(post)}">{esc(post.get("title"))}</a>'
    return esc(post.get("title"))


def _post_card(post, more_url, photos, cls):
    title = f"<h3>{_post_title(post, more_url)}</h3>" if _str(post.get("title")) else ""
    return (
        f'<div class="{cls}">{_post_image(post)}<div class="sb-post-text">'
        f"{_post_meta(post)}{title}{_excerpt(post)}{photos(post)}</div></div>"
    )


def _render_posts(posts, layout, more_url, photos):
    if layout == "list":
        return "".join(
            f'<article class="sb-post" id="{_post_id(p)}">{_post_image(p)}<div class="sb-post-text">'
            f'{_post_meta(p)}{_heading("h3", p.get("title"))}{_paragraphs(p.get("body"))}{photos(p)}</div></article>'
            for p in posts
        )
    if layout == "compact":
        rows = "".join(
            f'<li><div class="sb-post-row">{_post_meta(p)}<span class="sb-post-title">{_post_title(p, more_url)}{photos(p)}</span></div></li>'
            for p in posts
        )
        return f'<ul class="sb-post-compact">{rows}</ul>'
    rest, lead = posts, ""
    if layout == "featured":
        lead = _post_card(posts[0], more_url, photos, "sb-post-card sb-post-lead")
        rest = posts[1:]
    grid = (
        '<div class="sb-post-grid">' + "".join(_post_card(p, more_url, photos, "sb-post-card") for p in rest) + "</div>"
        if rest
        else ""
    )
    return lead + grid


def _news(block, p, ctx):
    layout = p.get("layout") if p.get("layout") in NEWS_LAYOUTS else "cards"
    show = p.get("show") if p.get("show") in ("news", "events") else "both"
    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    events, news = _current_posts(ctx.get("news"), ctx.get("schedule"), _str(ctx.get("today")), ctx.get("locations"))
    albums = _albums_by_id(ctx.get("albums"))

    def photos(post):
        return _photos_link(post, albums, ctx.get("base_path"), "sb-post-photos")
    groups = []
    if show != "news":
        groups.append(("Upcoming events", events))
    if show != "events":
        groups.append(("News", news))
    filled = [(label, posts[:limit] if limit else posts) for label, posts in groups]
    filled = [(label, posts) for label, posts in filled if posts]
    body = "".join(
        (f'<h3 class="sb-post-group">{label}</h3>' if len(filled) > 1 else "")
        + f'<div class="sb-posts sb-posts-{layout}">{_render_posts(posts, layout, p.get("moreUrl"), photos)}</div>'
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
#
# The kinds render differently: games are matchups with scores; events
# are informational (a name, optional end date for multi-day events,
# details, a "More info" link) and may be for every team (no team_id);
# practices are just a time and place.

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


def _is_game(g):
    return g.get("kind") not in ("practice", "event")


def _event_end(g):
    """A multi-day event's last day, if it has a real one after its first."""
    if g.get("kind") != "event" or not _str(g.get("end_date")) > _str(g.get("date")):
        return None
    return _parse_date(g.get("end_date"))


def schedule_past(g, today):
    """Past once its last day is before today (an event runs to its end
    date). The publish Lambda's fingerprint uses this too."""
    return (g["end_date"] if _event_end(g) else _str(g.get("date"))) < today


CLOCK = re.compile(r"([01][0-9]|2[0-3]):([0-5][0-9])")


def _clock(value):
    """"18:00" -> "6:00 PM". Times from before time pickers were free text
    and pass through unchanged."""
    m = CLOCK.fullmatch(_str(value))
    if not m:
        return _str(value)
    hour = int(m.group(1))
    return f'{hour % 12 or 12}:{m.group(2)} {"AM" if hour < 12 else "PM"}'


def _time_label(g):
    """"5:30 PM – 7:00 PM" for a practice or event with an end time;
    otherwise just the start."""
    start = _clock(g.get("time"))
    end = _clock(g.get("end_time")) if g.get("kind") in ("practice", "event") else ""
    return f"{start} – {end}" if start and end else start


def _day_label(date):
    return f'{WEEKDAYS[date["weekday"]]}, {MONTHS[date["mo"] - 1]} {date["d"]}'


def _when_label(g, date):
    end = _event_end(g)
    return f"{_day_label(date)} – {_day_label(end)}" if end else _day_label(date)


def _maps_url(address):
    # The same characters encodeURIComponent leaves alone.
    try:
        return "https://www.google.com/maps/search/?api=1&query=" + quote(address, safe="-_.!~*'()")
    except UnicodeEncodeError:
        return ""  # a lone surrogate can't be encoded


def _matchup(g):
    if g.get("kind") == "practice":
        return "Practice"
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


def _places_by_id(locations):
    """Saved venues (ctx["locations"]) by id."""
    return {_str(v.get("location_id")): v for v in _list(locations)}


def _place(g, places):
    """A row's venue as (name, address): its saved location if it has one,
    else the free text rows had before saved locations."""
    saved = places.get(_str(g.get("location_id"))) if _str(g.get("location_id")) else None
    if saved is not None:
        return _str(saved.get("name")), _str(saved.get("address"))
    return _str(g.get("location")), _str(g.get("address"))


# Photo albums (ctx["albums"]). Each album with photos gets its own
# published page at <base_path>photos/<album_id>/ (album_pages below), and
# news stories, games, and events link to one by album_id.
ALBUM_ID = re.compile(r"[A-Za-z0-9-]{1,64}")


def _album_photos(album):
    """An album's items that can show: a usable src, and not a video that's
    still being converted (or failed to; `status`, set by the albums Lambda)."""
    return [
        photo
        for photo in _list(album.get("photos"))
        if not _str(photo.get("status")) and safe_url(photo.get("src")) and safe_url(photo.get("src")) != "#"
    ]


def _media_thumb(photo):
    """What a grid shows for an album item: its preview (the scaled-down copy
    the editor made: a thumbnail, or a video's still frame), else the image
    itself. A video without a still frame has nothing to show."""
    preview = safe_url(photo.get("preview"))
    if preview and preview != "#":
        return preview
    return "" if photo.get("type") == "video" else safe_url(photo.get("src"))


def _media_count(photos):
    """"5 photos · 1 video"."""
    videos = sum(1 for photo in photos if photo.get("type") == "video")
    images = len(photos) - videos
    parts = (
        f'{images} photo{"" if images == 1 else "s"}' if images else "",
        f'{videos} video{"" if videos == 1 else "s"}' if videos else "",
    )
    return " · ".join(part for part in parts if part)


def _albums_by_id(albums):
    """Albums that have a page: a usable id and at least one photo."""
    return {
        a["album_id"]: a for a in _list(albums) if ALBUM_ID.fullmatch(_str(a.get("album_id"))) and _album_photos(a)
    }


def _album_href(base_path, album_id):
    return f"{_str(base_path)}photos/{album_id}/"


def _photos_link(row, albums, base_path, cls):
    """"Photos (12)" for a row (story, game, or event) linked to an album."""
    album = albums.get(_str(row.get("album_id"))) if _str(row.get("album_id")) else None
    if album is None:
        return ""
    return f'<a class="{cls}" href="{esc(_album_href(base_path, album["album_id"]))}">Photos ({len(_album_photos(album))})</a>'


def album_pages(albums):
    """The page each album with photos gets: an album block on its own,
    at photos/<album_id>/ (page paths are one segment, so no club page can
    collide). Not in the nav."""
    return [
        {
            "page_id": f"album-{album_id}",
            "title": _str(album.get("title")) or "Photos",
            "path": f"photos/{album_id}",
            "showInNav": False,
            "blocks": [{"id": "album", "type": "album", "props": {"album": album_id}}],
        }
        for album_id, album in _albums_by_id(albums).items()
    ]


def _game_location(g, places):
    home = _is_game(g) and g.get("home_away") not in ("away", "neutral")
    venue_name, address = _place(g, places)
    name = venue_name or ("Home" if home else "")
    url = _maps_url(address) if address else ""
    if url:
        return f'<a href="{esc(url)}" target="_blank" rel="noopener">{esc(name or address)}</a>'
    return esc(name)


def _game_label(g):
    """A game's tags as pills (or the single `title` label games had before
    tags). Practices and events have none."""
    if not _is_game(g):
        return ""
    tags = [t for t in g["tags"] if isinstance(t, str) and t] if isinstance(g.get("tags"), list) else []
    labels = tags or ([g["title"]] if _str(g.get("title")) else [])
    return "".join(f' <span class="sb-game-label">{esc(t)}</span>' for t in labels)


def _game_notes(g):
    return f'<div class="sb-game-notes">{esc(g.get("notes"))}</div>' if g.get("kind") != "event" and _str(g.get("notes")) else ""


def _event_link(g):
    url = safe_url(g.get("link")) if g.get("kind") == "event" else ""
    return f'<a class="sb-game-link" href="{esc(url)}" target="_blank" rel="noopener">More info</a>' if url and url != "#" else ""


def _event_details(g, full):
    """Events' details: in full in the table, the first paragraph on cards
    (clamped by CSS)."""
    if g.get("kind") != "event" or not _str(g.get("details")):
        return ""
    if full:
        return f'<div class="sb-game-details">{_paragraphs(g.get("details"))}</div>'
    first = PARAGRAPH_BREAK.split(_str(g.get("details")).replace("\r\n", "\n"))[0].strip()
    return f'<p class="sb-game-details">{esc(first)}</p>' if first else ""


def _kind_class(g):
    return " sb-kind-event" if g.get("kind") == "event" else " sb-kind-practice" if g.get("kind") == "practice" else ""


def _render_schedule(rows, layout, team_label, show_team, places, photos):
    def team_attr(g):
        # Club-wide events (no team) match every team in the filter.
        return f' data-team="{esc(_str(g.get("team_id")) or "*")}"' if show_team else ""

    if layout == "cards":
        cards = []
        for g, date in rows:
            end = _event_end(g)
            meta = " · ".join(
                part for part in (f"Through {_day_label(end)}" if end else "", esc(_time_label(g)), _game_location(g, places)) if part
            )
            cards.append(
                f'<div class="sb-game-card{_kind_class(g)}"{team_attr(g)}>'
                f'<div class="sb-game-date"><span>{WEEKDAYS[date["weekday"]]}</span><strong>{date["d"]}</strong>'
                f'<span>{MONTHS[date["mo"] - 1]}</span></div>'
                '<div class="sb-game-text">'
                + (f'<p class="sb-game-team">{esc(team_label(g))}</p>' if show_team and team_label(g) else "")
                + f'<p class="sb-game-matchup">{esc(_matchup(g))}{_game_label(g)}</p>'
                + (f'<p class="sb-game-meta">{meta}</p>' if meta else "")
                + _event_details(g, False)
                + _game_result(g)
                + _event_link(g)
                + photos(g)
                + "</div></div>"
            )
        return f'<div class="sb-game-grid">{"".join(cards)}</div>'
    if layout == "compact":
        items = []
        for g, date in rows:
            when = " · ".join(part for part in (_when_label(g, date), _time_label(g)) if part)
            who = (f"{team_label(g)}: " if show_team and team_label(g) else "") + _matchup(g)
            items.append(
                f'<li class="{_kind_class(g).strip()}"{team_attr(g)}><span class="sb-game-when">{esc(when)}</span>'
                f'<span class="sb-game-matchup">{esc(who)}{_game_label(g)}</span>{_game_result(g)}{_event_link(g)}{photos(g)}</li>'
            )
        return f'<ul class="sb-game-list">{"".join(items)}</ul>'
    # Table: one per month (by first day), like basketball-website's list.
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
            f'<tr class="{_kind_class(g).strip()}"{team_attr(g)}><td>{esc(_when_label(g, date))}</td><td>{esc(_time_label(g))}</td>'
            + (f"<td>{esc(team_label(g))}</td>" if show_team else "")
            + f'<td><span class="sb-game-matchup">{esc(_matchup(g))}</span>{_game_label(g)}{_game_notes(g)}'
            f"{_event_details(g, True)}{_event_link(g)}{photos(g)}</td>"
            f"<td>{_game_location(g, places)}</td>"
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

    def team_label(g):
        if _str(g.get("team_id")):
            return _str((teams.get(_str(g.get("team_id"))) or {}).get("name"))
        return "All teams" if g.get("kind") == "event" else ""

    # A one-team block also shows the club-wide events.
    rows = [(g, _parse_date(g.get("date"))) for g in _list(ctx.get("schedule"))]
    rows = [
        (g, date)
        for g, date in rows
        if date and (not team or _str(g.get("team_id")) == team or (g.get("kind") == "event" and not _str(g.get("team_id"))))
    ]
    if show == "upcoming":
        rows = [(g, date) for g, date in rows if not schedule_past(g, today)]
    if show == "results":
        rows = [(g, date) for g, date in rows if schedule_past(g, today)]
    rows.sort(key=lambda row: row[0]["date"])
    if show == "results":
        rows.reverse()
    if limit:
        rows = rows[:limit]

    # The team filter appears when the block shows every team and more than
    # one is on it; without JavaScript every row just stays visible.
    show_team = not team
    present = {_str(g.get("team_id")) for g, _ in rows}
    filter_teams = sorted(
        (t for t in teams.values() if _str(t.get("team_id")) and _str(t.get("team_id")) in present),
        key=lambda t: _num(t.get("order")),
    )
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
    body = (
        _render_schedule(
            rows,
            layout,
            team_label,
            show_team,
            _places_by_id(ctx.get("locations")),
            lambda g: _photos_link(g, _albums_by_id(ctx.get("albums")), ctx.get("base_path"), "sb-game-link"),
        )
        if rows
        else f'<p class="sb-post-empty">{empty}</p>'
    )
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
    return _section(block, [], _heading("h2", p.get("heading")) + filter_html + body + more)


# Roster. Players are club data (ctx["players"]). Only the public fields
# below are ever read, so contact details can't reach a page, and a birth
# date only when marked public; height and weight show only when the
# block opts in.

ROSTER_LAYOUTS = ["table", "cards"]
JERSEY = re.compile(r"[0-9]{1,3}")


def _player_name(p):
    return " ".join(part for part in (_str(p.get("first_name")), _str(p.get("last_name"))) if part)


def _has_number(p):
    return bool(JERSEY.fullmatch(_str(p.get("number"))))


def _birth_date(p):
    """A player's birth date, only if marked public (the publish Lambda
    also drops it otherwise; the editor preview has every field)."""
    return _format_date(p.get("birth_date")) if p.get("birth_date_public") is True else ""


def _with_unit(value, unit):
    """Grade and weight are whole numbers now; older free text shows as is."""
    value = _str(value)
    return f"{unit[0]}{value}{unit[1]}" if DIGITS.fullmatch(value) else value


def _sort_roster(players):
    """Numbered players first, by number, then by last and first name."""
    return sorted(
        players,
        key=lambda p: (
            0 if _has_number(p) else 1,
            int(p["number"]) if _has_number(p) else 0,
            _str(p.get("last_name")),
            _str(p.get("first_name")),
        ),
    )


def _roster(block, p, ctx):
    layout = p.get("layout") if p.get("layout") in ROSTER_LAYOUTS else "table"
    show_size = p.get("size") == "show"
    team = _str(p.get("team"))
    if not team:
        empty = _placeholder(ctx, "Choose a team for this roster.")
        return _section(block, [], _heading("h2", p.get("heading")) + empty) if empty else ""
    players = _sort_roster([x for x in _list(ctx.get("players")) if _str(x.get("team_id")) == team and _player_name(x)])
    if not players:
        body = '<p class="sb-post-empty">Roster coming soon.</p>'
    elif layout == "cards":
        cards = []
        for x in players:
            photo = safe_url(x.get("photo"))
            if photo and photo != "#":
                image = f'<img class="sb-player-photo" src="{esc(photo)}" alt="" loading="lazy">'
            else:
                image = f'<div class="sb-player-photo sb-player-nophoto">{esc(x["number"]) if _has_number(x) else ""}</div>'
            sizes = [_str(x.get("height")), _with_unit(x.get("weight"), ("", " lb"))] if show_size else []
            born = f"Born {_birth_date(x)}" if _birth_date(x) else ""
            meta = [part for part in [_str(x.get("position")), _with_unit(x.get("grade"), ("Grade ", "")), born, *sizes] if part]
            cards.append(
                f'<div class="sb-player">{image}<div class="sb-player-text">'
                + (f'<p class="sb-player-number">#{esc(x["number"])}</p>' if _has_number(x) else "")
                + f"<h3>{esc(_player_name(x))}</h3>"
                + (f'<p class="sb-player-meta">{esc(" · ".join(meta))}</p>' if meta else "")
                + _paragraphs(x.get("bio"))
                + "</div></div>"
            )
        body = f'<div class="sb-roster-grid">{"".join(cards)}</div>'
    else:
        # The Born column shows only when someone on the team has a public birth date.
        show_born = any(_birth_date(x) for x in players)
        head = (
            "<thead><tr><th>#</th><th>Name</th><th>Position</th><th>Grade</th>"
            + ("<th>Born</th>" if show_born else "")
            + ("<th>Height</th><th>Weight (lb)</th>" if show_size else "")
            + "</tr></thead>"
        )
        rows = "".join(
            f'<tr><td class="sb-roster-number">{esc(x["number"]) if _has_number(x) else ""}</td><td>{esc(_player_name(x))}</td>'
            f'<td>{esc(x.get("position"))}</td><td>{esc(x.get("grade"))}</td>'
            + (f"<td>{esc(_birth_date(x))}</td>" if show_born else "")
            + (f'<td>{esc(x.get("height"))}</td><td>{esc(x.get("weight"))}</td>' if show_size else "")
            + "</tr>"
            for x in players
        )
        body = f'<div class="sb-table-wrap"><table class="sb-roster">{head}<tbody>{rows}</tbody></table></div>'
    return _section(block, [], _heading("h2", p.get("heading")) + body)


def _albums(block, p, ctx):
    """Every album with photos, newest first, each linking to its own page."""
    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    albums = sorted(_albums_by_id(ctx.get("albums")).values(), key=lambda a: _str(a.get("date")), reverse=True)
    if limit:
        albums = albums[:limit]
    cards = []
    for a in albums:
        photos = _album_photos(a)
        meta = " · ".join(part for part in (_format_date(a.get("date")), _media_count(photos)) if part)
        cover = next((src for src in map(_media_thumb, photos) if src), "")
        cards.append(
            f'<a class="sb-album-card" href="{esc(_album_href(ctx.get("base_path"), a["album_id"]))}">'
            + (
                f'<img class="sb-album-cover" src="{esc(cover)}" alt="" loading="lazy">'
                if cover
                else '<div class="sb-album-cover sb-album-nocover"></div>'
            )
            + f'<div class="sb-album-text"><h3>{esc(_str(a.get("title")) or "Photos")}</h3><p class="sb-post-meta">{esc(meta)}</p></div></a>'
        )
    body = f'<div class="sb-album-grid">{"".join(cards)}</div>' if cards else '<p class="sb-post-empty">No photo albums yet.</p>'
    return _section(block, [], _heading("h2", p.get("heading")) + body)


def _album(block, p, ctx):
    """One album's photos: the page each album gets, or a block on any page."""
    album = _albums_by_id(ctx.get("albums")).get(_str(p.get("album")))
    if album is None:
        empty = _placeholder(ctx, "Choose a photo album that has photos.")
        return _section(block, [], empty) if empty else ""
    date = _format_date(album.get("date"))
    # Grids load the previews; a photo opens in full, a video plays in place
    # (with its still frame as the poster until then).
    def item(photo):
        src, thumb = esc(safe_url(photo.get("src"))), esc(_media_thumb(photo))
        caption = f"<figcaption>{esc(photo.get('caption'))}</figcaption>" if _str(photo.get("caption")) else ""
        if photo.get("type") == "video":
            poster = f' poster="{thumb}"' if thumb else ""
            return (
                f'<figure class="sb-album-photo sb-album-video"><video src="{src}"{poster} controls playsinline '
                f'preload="{"none" if thumb else "metadata"}"></video>{caption}</figure>'
            )
        return (
            f'<figure class="sb-album-photo"><a href="{src}" target="_blank" rel="noopener">'
            f'<img src="{thumb}" alt="{esc(photo.get("caption"))}" loading="lazy"></a>{caption}</figure>'
        )

    photos = "".join(item(photo) for photo in _album_photos(album))
    return _section(
        block,
        [],
        f'<h2>{esc(_str(album.get("title")) or "Photos")}</h2>'
        + (f'<p class="sb-post-meta">{esc(date)}</p>' if date else "")
        + _paragraphs(album.get("description"))
        + f'<div class="sb-album-photos">{photos}</div>',
    )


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
    "roster": _roster,
    "albums": _albums,
    "album": _album,
}


# Club info tags: {{club.email}}, {{club.instagram}}, ... in any block text
# or link, filled from the club's Club Info (ctx["info"], live club data) and
# its name. Filled before escaping and URL checks, so a tag can't get round
# either. Unknown tags stay as typed, so a typo shows on the page.
CLUB_TAG = re.compile(r"\{\{\s*club\.([a-z_]+)\s*\}\}")
CLUB_INFO_KEYS = ("email", "phone", "address", "website", "instagram", "x", "facebook", "tiktok", "youtube", "threads")


def club_tags(site, info):
    info = _obj(info)
    return {"name": _str(_obj(site).get("name")), **{k: _str(info.get(k)) for k in CLUB_INFO_KEYS}}


def _fill_tags(value, tags):
    if isinstance(value, str):
        return CLUB_TAG.sub(lambda m: tags[m.group(1)] if m.group(1) in tags else m.group(0), value)
    if isinstance(value, list):
        return [_fill_tags(v, tags) for v in value]
    if isinstance(value, dict):
        return {k: _fill_tags(v, tags) for k, v in value.items()}
    return value


def render_block(block, ctx):
    block = _obj(block)
    block_type = _str(block.get("type"))
    if block_type not in RENDERERS:
        return ""
    props = _obj(block.get("props"))
    if ctx.get("tags"):
        props = _fill_tags(props, ctx["tags"])
    return RENDERERS[block_type]({"id": _str(block.get("id")), "type": block_type}, props, ctx)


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
    """ctx: {"base_path", "css_href" | "inline_css", "preview", "year", "today", "sign_in_url", "info", "news", "staff", "schedule", "teams", "players", "locations", "albums"}"""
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
    # Families and staff sign in on the editor's origin (see "Two origins").
    sign_in = safe_url(ctx.get("sign_in_url"))
    if sign_in and sign_in != "#":
        nav_links.append(f'<a class="sb-signin" href="{esc(sign_in)}">Sign in</a>')
    nav = "".join(nav_links)

    ctx = dict(ctx, tags=club_tags(site, ctx.get("info")))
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
