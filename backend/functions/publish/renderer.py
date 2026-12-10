"""Turns a site's pages into static HTML.

This module and frontend/src/render/render.js are ports of each other: the
editor preview renders with the JS one, publishing renders with this one,
and backend/tests/test_renderer_parity.py fails if their output for the same
input ever differs. Change both together.
"""

import re
from decimal import Decimal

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
}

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
    return _section(block, [], f'<div class="sb-narrow">{_heading("h2", p.get("heading"))}{details}</div>')


RENDERERS = {
    "hero": _hero,
    "text": _text,
    "image": _image,
    "features": _features,
    "gallery": _gallery,
    "cta": _cta,
    "contact": _contact,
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
    return {"primary": color("primary"), "background": color("background"), "text": color("text"), "fonts": fonts}


def render_page(site, pages, page, ctx):
    """ctx: {"base_path", "css_href" | "inline_css", "preview", "year"}"""
    site = _obj(site)
    page = _obj(page)
    theme = resolve_theme(site.get("theme"))
    pair = FONT_PAIRS[theme["fonts"]]
    base_path = ctx["base_path"]
    site_name = _str(site.get("name")) or "Untitled site"
    page_title = _str(page.get("title")) or "Untitled"
    title = f"{page_title} | {site_name}" if _str(page.get("path")) else site_name
    description = _str(page.get("description")) or _str(site.get("description"))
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
        '<link rel="preconnect" href="https://fonts.googleapis.com">',
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
        f'<link rel="stylesheet" href="{esc(fonts_url)}">',
        f"<style>{inline_css}</style>" if isinstance(inline_css, str) else f'<link rel="stylesheet" href="{esc(ctx.get("css_href"))}">',
        f"<style>:root{{--sb-primary:{theme['primary']};--sb-bg:{theme['background']};--sb-text:{theme['text']};"
        f"--sb-heading-font:{pair['heading']};--sb-body-font:{pair['body']}}}</style>",
        "</head>",
        "<body>",
        f'<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="{esc(base_path)}">{esc(site_name)}</a>'
        f'<nav class="sb-nav">{nav}</nav></div></header>',
        "<main>",
        main,
        "</main>",
        f'<footer class="sb-footer"><div class="sb-inner">&copy; {ctx["year"]} {esc(site_name)}</div></footer>',
        "</body>",
        "</html>",
    ]
    return "\n".join(line for line in lines if line is not None) + "\n"
