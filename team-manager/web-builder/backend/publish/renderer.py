# COPY of backend/functions/publish/renderer.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
"""Renders a site's pages to static HTML. A port of
frontend/src/render/render.js: test_renderer_parity.py requires identical
output, so change both together."""

import math
import re
from datetime import date as Date
from datetime import timedelta
from decimal import Decimal
from urllib.parse import quote

from sport_art import SPORT_ART

# The big heading sizes scale by --sb-fit: 1 suits Athletic's narrow letters;
# wider fonts are drawn smaller. "modern" is the retired default, which saved
# themes carry whether or not anyone picked it (resolve_theme).
FONT_PAIRS = {
    "athletic": {
        "label": "Athletic",
        "families": ["Barlow Condensed", "Barlow"],
        "heading": "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif",
        "body": "'Barlow', system-ui, sans-serif",
    },
    "clean": {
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

# Heading and Body fonts, picked one by one (each has the 400/600/700 weights
# pages request, or Google refuses the stylesheet). Unset: the FONT_PAIRS
# pair.
FONTS = {
    "inter": {"label": "Inter", "family": "Inter", "stack": "'Inter', system-ui, sans-serif"},
    "roboto": {"label": "Roboto", "family": "Roboto", "stack": "'Roboto', system-ui, sans-serif"},
    "open-sans": {"label": "Open Sans", "family": "Open Sans", "stack": "'Open Sans', system-ui, sans-serif"},
    "montserrat": {"label": "Montserrat", "family": "Montserrat", "stack": "'Montserrat', system-ui, sans-serif"},
    "poppins": {"label": "Poppins", "family": "Poppins", "stack": "'Poppins', system-ui, sans-serif"},
    "nunito": {"label": "Nunito", "family": "Nunito", "stack": "'Nunito', system-ui, sans-serif"},
    "raleway": {"label": "Raleway", "family": "Raleway", "stack": "'Raleway', system-ui, sans-serif"},
    "work-sans": {"label": "Work Sans", "family": "Work Sans", "stack": "'Work Sans', system-ui, sans-serif"},
    "dm-sans": {"label": "DM Sans", "family": "DM Sans", "stack": "'DM Sans', system-ui, sans-serif"},
    "rubik": {"label": "Rubik", "family": "Rubik", "stack": "'Rubik', system-ui, sans-serif"},
    "barlow": {"label": "Barlow", "family": "Barlow", "stack": "'Barlow', system-ui, sans-serif"},
    "barlow-condensed": {"label": "Barlow Condensed", "family": "Barlow Condensed", "stack": "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif"},
    "archivo": {"label": "Archivo", "family": "Archivo", "stack": "'Archivo', system-ui, sans-serif"},
    "ibm-plex-sans": {"label": "IBM Plex Sans", "family": "IBM Plex Sans", "stack": "'IBM Plex Sans', system-ui, sans-serif"},
    "space-grotesk": {"label": "Space Grotesk", "family": "Space Grotesk", "stack": "'Space Grotesk', system-ui, sans-serif"},
    "oswald": {"label": "Oswald", "family": "Oswald", "stack": "'Oswald', Impact, system-ui, sans-serif"},
    "playfair-display": {"label": "Playfair Display", "family": "Playfair Display", "stack": "'Playfair Display', Georgia, serif"},
    "source-serif-4": {"label": "Source Serif 4", "family": "Source Serif 4", "stack": "'Source Serif 4', Georgia, serif"},
    "lora": {"label": "Lora", "family": "Lora", "stack": "'Lora', Georgia, serif"},
}


# A text style's font: the site's heading font (unset), its body font, or
# any one of FONTS. Mirrors render.js.
FONT_CHOICES = {"heading": "", "body": "var(--sb-body-font)", **{key: font["stack"] for key, font in FONTS.items()}}
# The one heading size scale (headings and the site title; site.css's
# .sb-hdr-title-* use the same sizes).
HEADING_SCALE = {"s": "1rem", "m": "1.2rem", "l": "clamp(1.6rem, 3.5vw, 2.25rem)", "xl": "clamp(2.25rem, 6vw, 3.75rem)"}
# The text styles that can pick a font (their fonts load with the page's).
FONT_KEYS = ("h1_font", "h2_font", "h3_font", "title_font")


def page_families(theme, pair):
    """Every family the page loads: its heading and body fonts, then any
    other font a text style picked."""
    families = list(pair["families"])
    for key in FONT_KEYS:
        font = FONTS.get(_str(theme.get(key)))
        if font and font["family"] not in families:
            families.append(font["family"])
    return families


def _brightness(color):
    """A color's brightness, 0 to 255000. Mirrors brightness."""
    r, g, b = (int(color[i:i + 2], 16) for i in (1, 3, 5))
    return r * 299 + g * 587 + b * 114


def _words_on(color):
    return "#141414" if _brightness(color) >= 126000 else "#ffffff"


def _look_vars(theme):
    """The banner's colors: words on the primary color, and an accent for its
    button, ball and next game: the secondary color when it stands out from
    the primary, else the words' own color. Also words on the secondary
    color, and the headings' --sb-fit."""
    text = theme["on_primary"] or _words_on(theme["primary"])
    stands = theme["secondary"] and abs(_brightness(theme["secondary"]) - _brightness(theme["primary"])) >= 60000
    accent, accent_text = (theme["secondary"], _words_on(theme["secondary"])) if stands else (text, theme["primary"])
    narrow = (theme["heading_font"] or ("barlow-condensed" if theme["fonts"] == "athletic" else "")) == "barlow-condensed"
    fit = "" if narrow else ";--sb-fit:0.78"
    secondary_text = _words_on(theme["secondary"]) if theme["secondary"] else text
    # Links and other words in the primary color, when it is too close to the
    # page's own color to read.
    ink = ";--sb-ink:var(--sb-text)" if abs(_brightness(theme["primary"]) - _brightness(theme["background"])) < 75000 else ""
    # A Card color makes cards of people and highlights; on a dark page the
    # footer is the page's color, darker.
    cards = ";--sb-card-pad:20px;--sb-card-ink:var(--sb-text)" if theme["surface"] else ""
    dark = _brightness(theme["background"]) < 90000
    foot = ";--sb-foot:color-mix(in srgb, #000 32%, var(--sb-bg))" if dark else ""
    if dark and not stands:  # no color to accent it: the next game is a deeper shade
        foot += ";--sb-next-bg:color-mix(in srgb, #000 58%, var(--sb-primary));--sb-next-text:#ffffff"
    return f";--sb-band-text:{text};--sb-on-secondary:{secondary_text};--sb-accent:{accent};--sb-accent-text:{accent_text}{ink}{cards}{foot}{fit}"


def _sport_art(info):
    """The club's sport (Club Info) drawn as its playing surface."""
    art = SPORT_ART.get(_str(_obj(info).get("sport"))) or SPORT_ART[""]
    ball = f'<circle class="sb-art-ball" cx="{art["ball"][0]}" cy="{art["ball"][1]}" r="13"></circle>' if art["ball"] else ""
    return (
        '<svg class="sb-art" viewBox="0 0 1200 520" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">'
        f'<path class="sb-art-shade" d="{art["shade"]}"></path><path class="sb-art-line" d="{art["line"]}"></path>{ball}</svg>'
    )


def font_stacks(theme):
    """The page's fonts: {"families", "heading", "body"} from the chosen
    fonts, or the FONT_PAIRS pair where none is chosen."""
    pair = FONT_PAIRS[theme["fonts"]]
    heading, body = FONTS.get(theme["heading_font"]), FONTS.get(theme["body_font"])
    if not heading and not body:
        return pair
    families = []
    for font, fallback in ((heading, pair["families"][0]), (body, pair["families"][-1])):
        family = font["family"] if font else fallback
        if family not in families:
            families.append(family)
    return {
        "families": families,
        "heading": heading["stack"] if heading else pair["heading"],
        "body": body["stack"] if body else pair["body"],
    }

DEFAULT_THEME = {
    "primary": "#2f5bea",
    "background": "#ffffff",
    "text": "#1d2330",
    "fonts": "athletic",
    "nav": "top",
}

# Where the page links go: a top bar, a left sidebar (top bar on phones), or
# "split": the header on top and the links in a sidebar under it.
NAV_LAYOUTS = {"top": "Top header", "side": "Left sidebar", "split": "Header and left sidebar"}

# Header & footer. Defaults (the "bar" header, no footer extras) render the
# original. The banner (logo, name, tagline) is top-header only. The footer
# can add Club Info's contacts and social links.
HEADER_STYLES = ("bar", "banner")
LOGO_SIZES = ("m", "s", "l")
FOOTER_OPTIONS = ("footer_contact", "footer_socials")
# Header settings (Website Style > Header), used once header_custom is "on";
# until then the bar or banner renders as always. Each list's first value is
# its default. The Sign-in link's place and words apply either way.
HEADER_SETTINGS = {
    "header_title_size": ("s", "m", "l", "xl"),
    "header_title_align": ("left", "center"),
    "header_icon": ("on", "off"),
    "header_icon_size": ("s", "m", "l"),
    # With a centered title, the icon beside it or at the left edge.
    "header_icon_place": ("title", "corner"),
    "header_links": ("beside", "below"),
    "header_signin": ("", "header", "both", "hidden"),
    "header_signin_label": ("in", "up", "both"),
    "header_signin_icon": ("", "on", "only"),
    # Keep the header in place while the page scrolls: "" is the layout's
    # own way (Header + side menu yes, the top header no).
    "header_fixed": ("", "on", "off"),
    "toc": ("", "off"),
    # A band across the top of every page but Home with the page's title.
    "page_title": ("", "accent", "page", "text", "secondary", "light", "on_primary"),
}
# Page background (Website Style's Colors): a gradient down the page color,
# and an uploaded picture (`bg_image`) filling the page or large at the left.
PAGE_BG_SETTINGS = {"bg_gradient": ("", "on"), "bg_image_place": ("cover", "left"), "bg_image_fade": ("", "soft")}
SIGNIN_LABELS = {"in": "Sign in", "up": "Sign up", "both": "Sign in / Sign up"}
# Header background and text: a site color or hex. "page" = no fill; "auto"
# text = the text color on page/light, white otherwise.
HEADER_BGS = {
    "page": "",
    "light": "var(--sb-surface, color-mix(in srgb, var(--sb-text) 5%, var(--sb-bg)))",
    "accent": "var(--sb-primary)",
    "secondary": "var(--sb-secondary, var(--sb-primary))",
}
HEADER_TEXTS = {"auto": "", "text": "var(--sb-text)", "white": "#fff", "accent": "var(--sb-primary)", "secondary": "var(--sb-secondary, var(--sb-primary))"}

# Text styles: (theme key, CSS variable, choices, default). The default writes
# nothing (site.css falls back to the original look), and only listed values
# reach the page.
# Button effects as box-shadows (button_effect). Mirrors BUTTON_EFFECTS.
BUTTON_EFFECTS = {
    "none": "",
    "groove": "inset 0 0 0 1px rgba(0,0,0,.35),inset 0 0 0 3px rgba(255,255,255,.3),inset 0 0 0 4px rgba(0,0,0,.35)",
    "outset": "inset 3px 3px 0 rgba(255,255,255,.5),inset -3px -3px 0 rgba(0,0,0,.5),0 3px 0 rgba(0,0,0,.5)",
    "shadow": "inset 3px 3px 0 rgba(255,255,255,.5),inset -3px -3px 0 rgba(0,0,0,.5),0 3px 0 rgba(0,0,0,.5),0 10px 18px rgba(0,0,0,.45)",
}

STYLE_VARS = [
    ("body_size", "--sb-body-size", {"s": "1rem", "m": "", "l": "1.125rem", "xl": "1.25rem"}, "m"),
    ("h1_size", "--sb-h1-size", {"s": "clamp(1.9rem, 5vw, 3rem)", "m": "", "l": "clamp(2.6rem, 7vw, 4.5rem)", "xl": "clamp(3rem, 8.5vw, 5.5rem)"}, "m"),
    ("h2_size", "--sb-h2-size", {"s": "clamp(1.35rem, 3vw, 1.85rem)", "m": "", "l": "clamp(1.85rem, 4.2vw, 2.75rem)", "xl": "clamp(2.1rem, 5vw, 3.25rem)"}, "m"),
    ("h3_size", "--sb-h3-size", {"s": "1.05rem", "m": "", "l": "1.4rem", "xl": "1.6rem"}, "m"),
    ("h1_weight", "--sb-h1-weight", {"regular": "400", "semibold": "600", "bold": ""}, "bold"),
    ("h2_weight", "--sb-h2-weight", {"regular": "400", "semibold": "600", "bold": ""}, "bold"),
    ("h3_weight", "--sb-h3-weight", {"regular": "400", "semibold": "600", "bold": ""}, "bold"),
    ("h1_font", "--sb-h1-font", FONT_CHOICES, "heading"),
    ("h2_font", "--sb-h2-font", FONT_CHOICES, "heading"),
    ("h3_font", "--sb-h3-font", FONT_CHOICES, "heading"),
    ("h1_case", "--sb-h1-case", {"normal": "", "upper": "uppercase"}, "normal"),
    ("h2_case", "--sb-h2-case", {"normal": "", "upper": "uppercase"}, "normal"),
    ("h3_case", "--sb-h3-case", {"normal": "", "upper": "uppercase"}, "normal"),
    ("heading_spacing", "--sb-heading-spacing", {"tight": "-0.02em", "normal": "", "wide": "0.06em"}, "normal"),
    # Per-heading letter spacing (unset: heading_spacing) and one size scale
    # shared by headings and the site title. Defaults are each heading's
    # original size (H1 xl, H2 l, H3 m); an older h*_size applies until a
    # scale is set.
    ("h1_scale", "--sb-h1-scale", HEADING_SCALE, "xl"),
    ("h2_scale", "--sb-h2-scale", HEADING_SCALE, "l"),
    ("h3_scale", "--sb-h3-scale", HEADING_SCALE, "m"),
    ("h1_spacing", "--sb-h1-spacing", {"tight": "-0.02em", "normal": "", "wide": "0.06em"}, "normal"),
    ("h2_spacing", "--sb-h2-spacing", {"tight": "-0.02em", "normal": "", "wide": "0.06em"}, "normal"),
    ("h3_spacing", "--sb-h3-spacing", {"tight": "-0.02em", "normal": "", "wide": "0.06em"}, "normal"),
    ("title_spacing", "--sb-title-spacing", {"tight": "-0.02em", "normal": "", "wide": "0.06em"}, "normal"),
    ("h1_color", "--sb-h1-color", "color", "text"),
    ("h2_color", "--sb-h2-color", "color", "text"),
    ("h3_color", "--sb-h3-color", "color", "text"),
    ("link_color", "--sb-link-color", "color", "accent"),
    ("link_underline", "--sb-link-decoration", {"always": "", "hover": "none"}, "always"),
    ("button_color", "--sb-button-color", "color", "accent"),
    ("button_shape", "--sb-button-radius", {"soft": "", "round": "999px", "rounded": "8px", "square": "0"}, "soft"),
    ("button_case", "--sb-button-case", {"normal": "", "upper": "uppercase"}, "normal"),
    # A carved line, a raised edge (light top left, dark bottom right, a
    # dark lip under it), or the
    # raised edge with a drop shadow.
    ("button_effect", "--sb-button-effect", BUTTON_EFFECTS, "none"),
    # "auto": the site's Text on primary color (white until it's set).
    ("button_text_color", "--sb-button-text", "color", "auto"),
    # Schedule & News pills, one color per kind ("auto": site.css's own), and
    # the team filter's selected button.
    ("tag_game_color", "--sb-tag-game", "color", "auto"),
    ("tag_result_color", "--sb-tag-result", "color", "auto"),
    ("tag_practice_color", "--sb-tag-practice", "color", "auto"),
    ("tag_event_color", "--sb-tag-event", "color", "auto"),
    ("tag_news_color", "--sb-tag-news", "color", "auto"),
    ("tag_text_color", "--sb-tag-text", "color", "auto"),
    # The site title (the club name in the header); "auto" color: the
    # header's own text color.
    ("title_weight", "--sb-title-weight", {"regular": "400", "semibold": "600", "bold": ""}, "bold"),
    ("title_font", "--sb-title-font", FONT_CHOICES, "heading"),
    ("title_case", "--sb-title-case", {"normal": "", "upper": "uppercase"}, "normal"),
    ("title_color", "--sb-title-color", "color", "auto"),
    # "auto": the same as the site's buttons.
    ("filter_color", "--sb-filter-color", "color", "auto"),
    ("filter_text_color", "--sb-filter-text", "color", "auto"),
]
# Named colors a color setting may use besides a hex color ("white" is the
# buttons' text color until it's changed).
STYLE_COLORS = {"text": "var(--sb-text)", "accent": "var(--sb-primary)", "secondary": "var(--sb-secondary, var(--sb-primary))", "white": "#fff"}

# Optional colors: secondary (card details) and surface (cards); unset,
# site.css uses the accent and a light tint. on_primary: text on
# the primary color; unset, white or near-black, whichever reads.
EXTRA_COLORS = (("secondary", "--sb-secondary"), ("surface", "--sb-surface"), ("on_primary", "--sb-on-primary"))

# Block layout: site defaults and each block's layout_* override ("" =
# default). Classes only for non-default choices. The Hero keeps its own
# alignment.
LAYOUT_DEFAULTS = {
    "block_align": ("left", "center", "right"),
    "block_spacing": ("normal", "compact", "roomy"),
    "block_box": ("", "on"),
    "block_box_bar": ("black", "accent", "secondary"),
    # The gap between blocks sharing a row (`sb-gap-*` on <body>).
    "block_gap": ("", "s", "m", "l"),
}
LAYOUT_ALIGN = ("left", "center", "right")
# The retired Content width (layout_width) is ignored, except that an old
# Image block that had one set no longer uses its own width.
LAYOUT_WIDTH = ("narrow", "normal", "wide")
LAYOUT_SPACING = ("compact", "normal", "roomy")
# Block width (layout_span): a share of the 1080px column, "" = all of it.
LAYOUT_SPANS = ("2-3", "1-2", "1-3")
# A Background panel's title bar colors (`layout_bar`).
LAYOUT_BARS = ("black", "accent", "secondary", "custom")

# The one script on every published page. It runs in <head>, listens on
# document, and adds sb-js to <html>, so things hide only when it can show
# them again:
# - phone menu (below 720px), as basketball-website's initNavToggle
# - team filter: one team's rows (data-team), hiding emptied months
# - popups: [data-dialog] opens that <dialog>; close button or outside click
#   closes
# - List / Calendar switch ([data-view-pane])
# - paging ([data-page]), counting only rows the team filter left, back to
#   page 1 when it changes
# - calendar: one month at a time with ‹ › and arrow keys ([data-cal-hidden])
# - Sponsor Spotlight: one random sponsor per visit ([data-spotlight])
# - carousels: ‹ › buttons ([data-carousel-go]) and moving on one item every
#   N ms ([data-carousel])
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
  function paginate(pager, page) {
    var size = Number(pager.getAttribute("data-size"));
    var scope = pager.previousElementSibling;
    var items = Array.prototype.filter.call(scope.querySelectorAll("[data-page]"), function (item) {
      return !item.hidden;
    });
    var pages = Math.max(1, Math.ceil(items.length / size));
    page = Math.min(pages, Math.max(1, page));
    items.forEach(function (item, i) {
      item.toggleAttribute("data-page-hidden", Math.floor(i / size) + 1 !== page);
    });
    scope.querySelectorAll(".sb-month-group").forEach(function (group) {
      group.toggleAttribute("data-page-hidden", !group.querySelector("[data-page]:not([hidden]):not([data-page-hidden])"));
    });
    pager.setAttribute("data-page", String(page));
    pager.setAttribute("data-pages", String(pages));
    pager.toggleAttribute("data-page-hidden", pages < 2);
    pager.querySelector(".sb-pager-status").textContent = "Page " + page + " of " + pages;
    pager.querySelector('[data-page-go="-1"]').disabled = page === 1;
    pager.querySelector('[data-page-go="1"]').disabled = page === pages;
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
    block.querySelectorAll(".sb-team-filter button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === picked));
    });
    showTeam(block, picked.getAttribute("data-filter"));
  });
  document.addEventListener("change", function (e) {
    var select = e.target.closest(".sb-team-select");
    if (select) showTeam(select.closest(".sb-block"), select.value);
  });
  function showTeam(block, team) {
    block.querySelectorAll("[data-team]").forEach(function (row) {
      var rowTeam = row.getAttribute("data-team");
      row.hidden = team !== "" && rowTeam !== team && rowTeam !== "*";
    });
    block.querySelectorAll(".sb-month-group").forEach(function (group) {
      group.hidden = !group.querySelector("[data-team]:not([hidden])");
    });
    block.querySelectorAll(".sb-pager").forEach(function (pager) {
      paginate(pager, 1);
    });
  }
  document.addEventListener("click", function (e) {
    var opener = e.target.closest("[data-dialog]");
    if (opener) {
      var dialog = document.getElementById(opener.getAttribute("data-dialog"));
      if (dialog && dialog.showModal) {
        e.preventDefault();
        dialog.showModal();
      }
      return;
    }
    var open = e.target.closest("dialog[open]");
    if (open && (e.target === open || e.target.closest("[data-close]"))) open.close();
  });
  document.addEventListener("click", function (e) {
    var view = e.target.closest(".sb-view-toggle button");
    if (!view) return;
    var block = view.closest(".sb-block");
    var want = view.getAttribute("data-view");
    block.querySelectorAll(".sb-view-toggle button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === view));
    });
    block.querySelectorAll("[data-view-pane]").forEach(function (pane) {
      pane.toggleAttribute("data-view-hidden", pane.getAttribute("data-view-pane") !== want);
    });
  });
  function calMonth(cal, step) {
    var months = cal.querySelectorAll(".sb-cal-month");
    var at = -1;
    for (var i = 0; i < months.length; i++) if (!months[i].hasAttribute("data-cal-hidden")) at = i;
    var to = at + step;
    if (at < 0 || to < 0 || to >= months.length) return false;
    months[at].setAttribute("data-cal-hidden", "");
    months[to].removeAttribute("data-cal-hidden");
    return true;
  }
  document.addEventListener("click", function (e) {
    var go = e.target.closest(".sb-cal [data-cal-go]");
    if (!go) return;
    var cal = go.closest(".sb-cal");
    var step = go.getAttribute("data-cal-go");
    calMonth(cal, Number(step));
    var again = cal.querySelector(".sb-cal-month:not([data-cal-hidden]) [data-cal-go='" + step + "']");
    if (again && !again.disabled) again.focus();
    else cal.focus();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    var cal = e.target.closest && e.target.closest(".sb-cal");
    if (cal && calMonth(cal, e.key === "ArrowLeft" ? -1 : 1)) e.preventDefault();
  });
  document.addEventListener("click", function (e) {
    var go = e.target.closest(".sb-pager [data-page-go]");
    if (!go) return;
    var pager = go.closest(".sb-pager");
    paginate(pager, Number(pager.getAttribute("data-page")) + Number(go.getAttribute("data-page-go")));
  });
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-spotlight]").forEach(function (box) {
      var cards = box.querySelectorAll(".sb-sponsor-spotlight");
      var pick = Math.floor(Math.random() * cards.length);
      cards.forEach(function (card, i) {
        card.hidden = i !== pick;
      });
    });
  });
  setInterval(function () {
    var now = Date.now();
    document.querySelectorAll(".sb-carousel").forEach(function (box) {
      var ms = Number(box.getAttribute("data-carousel"));
      if (ms) {
        if (!box.sbNext || box.matches(":hover, :focus-within")) box.sbNext = now + ms;
        else if (now >= box.sbNext) {
          box.sbNext = now + ms;
          carouselStep(box.querySelector(".sb-carousel-track"), 1);
        }
      }
      carouselStill(box);
      carouselDots(box);
    });
  }, 250);
  function carouselStill(box) {
    var track = box.querySelector(".sb-carousel-track");
    if (track) box.toggleAttribute("data-still", track.scrollWidth <= track.clientWidth + 2);
  }
  function carouselWidth(track) {
    return track.firstElementChild.getBoundingClientRect().width + (parseFloat(getComputedStyle(track).columnGap) || 0);
  }
  function carouselGo(track, left) {
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left: left, behavior: still ? "auto" : "smooth" });
  }
  function carouselStep(track, dir) {
    if (!track || !track.firstElementChild || track.scrollWidth <= track.clientWidth) return;
    var step = carouselWidth(track);
    var atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    var atStart = track.scrollLeft <= 2;
    carouselGo(track, dir > 0 ? (atEnd ? 0 : track.scrollLeft + step) : atStart ? track.scrollWidth : track.scrollLeft - step);
  }
  function carouselDots(box) {
    var dots = box.querySelector(".sb-carousel-dots");
    var track = box.querySelector(".sb-carousel-track");
    if (!dots || !track || !track.firstElementChild) return;
    var step = carouselWidth(track);
    var stops = track.scrollWidth > track.clientWidth + 2 ? Math.round((track.scrollWidth - track.clientWidth) / step) + 1 : 1;
    if (dots.children.length !== stops) {
      dots.textContent = "";
      for (var i = 0; i < stops; i++) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.setAttribute("data-carousel-dot", String(i));
        dot.setAttribute("aria-label", "Show " + (i + 1) + " of " + stops);
        dots.appendChild(dot);
      }
    }
    dots.hidden = stops < 2;
    var at = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2 ? stops - 1 : Math.round(track.scrollLeft / step);
    for (var j = 0; j < stops; j++) {
      if (j === at) dots.children[j].setAttribute("aria-current", "true");
      else dots.children[j].removeAttribute("aria-current");
    }
  }
  document.addEventListener("click", function (e) {
    var go = e.target.closest(".sb-carousel [data-carousel-go]");
    if (go) carouselStep(go.closest(".sb-carousel").querySelector(".sb-carousel-track"), Number(go.getAttribute("data-carousel-go")));
    var dot = e.target.closest(".sb-carousel [data-carousel-dot]");
    if (dot) {
      var track = dot.closest(".sb-carousel").querySelector(".sb-carousel-track");
      carouselGo(track, Number(dot.getAttribute("data-carousel-dot")) * carouselWidth(track));
    }
  });
  document.addEventListener("scroll", function (e) {
    var box = e.target.closest && e.target.closest(".sb-carousel");
    if (box) carouselDots(box);
  }, true);
  var lightbox;
  function showLight(links, i) {
    if (!lightbox) {
      lightbox = document.createElement("dialog");
      lightbox.className = "sb-lightbox";
      lightbox.innerHTML = '<figure><img alt=""><figcaption></figcaption></figure>' +
        '<button type="button" class="sb-lightbox-go sb-lightbox-prev" data-light-go="-1" aria-label="Previous photo">&#8249;</button>' +
        '<button type="button" class="sb-lightbox-go sb-lightbox-next" data-light-go="1" aria-label="Next photo">&#8250;</button>' +
        '<button type="button" class="sb-lightbox-close" aria-label="Close">&#215;</button>';
      document.body.appendChild(lightbox);
      lightbox.addEventListener("click", function (e) {
        var go = e.target.closest("[data-light-go]");
        if (go) showLight(lightbox.links, lightbox.index + Number(go.getAttribute("data-light-go")));
        else if (e.target === lightbox || e.target.closest(".sb-lightbox-close")) lightbox.close();
      });
      lightbox.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft") showLight(lightbox.links, lightbox.index - 1);
        if (e.key === "ArrowRight") showLight(lightbox.links, lightbox.index + 1);
      });
    }
    i = (i + links.length) % links.length;
    lightbox.links = links;
    lightbox.index = i;
    var link = links[i];
    var thumb = link.querySelector("img");
    var figure = link.closest("figure");
    var caption = figure && figure.querySelector("figcaption");
    var img = lightbox.querySelector("img");
    img.src = link.getAttribute("href");
    img.alt = thumb ? thumb.alt : "";
    lightbox.querySelector("figcaption").textContent = caption ? caption.textContent : "";
    lightbox.toggleAttribute("data-single", links.length < 2);
    if (!lightbox.open) lightbox.showModal();
  }
  document.addEventListener("click", function (e) {
    var link = e.target.closest && e.target.closest("a[data-lightbox]");
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button || !window.HTMLDialogElement) return;
    e.preventDefault();
    var scope = link.closest(".sb-inner") || document;
    var links = Array.prototype.slice.call(scope.querySelectorAll("a[data-lightbox]"));
    showLight(links, links.indexOf(link));
  });
})();"""

HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
SAFE_SCHEME = re.compile(r"^(https?:|mailto:|tel:)", re.IGNORECASE)
CSS_URL_UNSAFE = re.compile(r"[\s'\"()\\]")
PARAGRAPH_BREAK = re.compile(r"\n\s*\n")
NOT_PHONE_CHAR = re.compile(r"[^0-9+]")
IMAGE_WIDTHS = ["full", "wide", "narrow"]


# An Image block's picture size: small or medium caps it (for headshots and
# logos); unset (Large) fills the block's width.
IMAGE_SIZES = ("small", "medium")
# Image alignment: where the picture, or each row of photos, sits
# (`sb-imgal-*`); unset keeps the original look.
GA_ID = re.compile(r"G-[A-Z0-9]{4,12}")
PIXEL_ID = re.compile(r"[0-9]{6,20}")
IMAGE_ALIGNS = ("left", "center", "right")


def _image_own_width(p):
    """An old Image block's own width (narrow / wide / full), unless it had a
    Content width set. Mirrors imageOwnWidth."""
    return p.get("width") if p.get("width") in IMAGE_WIDTHS and p.get("layout_width") not in LAYOUT_WIDTH else ""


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


# For url('...') in a style attribute: the HTML parser decodes &#39; before
# CSS runs, so characters that could end url() are percent-encoded.
def _css_url(value):
    return CSS_URL_UNSAFE.sub(lambda m: "%" + format(ord(m.group(0)), "02X"), safe_url(value))


def _paragraphs(value):
    parts = [p.strip() for p in PARAGRAPH_BREAK.split(_str(value).replace("\r\n", "\n"))]
    return "".join("<p>" + esc(p).replace("\n", "<br>") + "</p>" for p in parts if p)


# Markdown for block text (Content, Features cards, old Text/CTA; not Custom
# HTML or club data): paragraphs (single newline = <br>), # to ### as h2-h4, -
# * + and 1. lists, > quotes, ``` code, --- rules; **bold**,
# *italic*/_italic_, ~~strike~~, `code`, [text](url) via safe_url, backslash
# escapes. Everything else is escaped. ASCII-only classes so Python and JS
# agree.
MD_HEADING = re.compile(r"^(#{1,6})[ \t]+(.*)$")
MD_RULE = re.compile(r"^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$")
MD_BULLET = re.compile(r"^ {0,3}[-*+][ \t]+(.*)$")
MD_NUMBER = re.compile(r"^ {0,3}([0-9]{1,9})[.)][ \t]+(.*)$")
MD_QUOTE = re.compile(r"^ {0,3}>[ \t]?(.*)$")
MD_FENCE = re.compile(r"^ {0,3}```")
MD_LINK = re.compile(r"\[([^\]\n]+)\]\(([^ \t\n()]*)\)")
MD_WORD = re.compile(r"[A-Za-z0-9]")
MD_PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"
MD_DELIMS = ("**", "__", "~~", "*", "_")
MD_TAGS = {"**": "strong", "__": "strong", "~~": "del", "*": "em", "_": "em"}


def _md_strip(s):
    return s.strip(" \t")


def _md_word(ch):
    return bool(MD_WORD.fullmatch(ch))


def _md_close(s, start, delim):
    """Where an emphasis run opened before `start` closes, or -1: not after a
    space or backslash, a lone * or _ not part of a double, and no _ inside
    a word."""
    j = s.find(delim, start)
    while j != -1:
        before, after = s[j - 1 : j], s[j + len(delim) : j + len(delim) + 1]
        if (
            j > start
            and before not in (" ", "\t", "\n", "\\")
            and (len(delim) == 2 or (before != delim and after != delim))
            and (delim[0] != "_" or not _md_word(after))
        ):
            return j
        j = s.find(delim, j + 1)
    return -1


def _md_inline(s, links=True):
    out, i, start, n = [], 0, 0, len(s)
    while i < n:
        ch, html, nxt = s[i], None, i
        if ch == "\\" and i + 1 < n and s[i + 1] in MD_PUNCT:
            html, nxt = esc(s[i + 1]), i + 2
        elif ch == "`":
            j = s.find("`", i + 1)
            if j > i + 1:
                html, nxt = "<code>" + esc(s[i + 1 : j]).replace("\n", " ") + "</code>", j + 1
        elif ch == "[" and links:
            m = MD_LINK.match(s, i)
            if m:
                html, nxt = f'<a href="{esc(safe_url(m.group(2)) or "#")}">{_md_inline(m.group(1), False)}</a>', m.end()
        elif ch in "*_~":
            for delim in MD_DELIMS:
                after = s[i + len(delim) : i + len(delim) + 1]
                if not s.startswith(delim, i) or after in ("", " ", "\t", "\n"):
                    continue
                if delim[0] == "_" and _md_word(s[i - 1 : i]):
                    continue
                j = _md_close(s, i + len(delim), delim)
                if j != -1:
                    tag = MD_TAGS[delim]
                    html, nxt = f"<{tag}>{_md_inline(s[i + len(delim) : j], links)}</{tag}>", j + len(delim)
                    break
        if html is None:
            i += 1
            continue
        out.append(esc(s[start:i]).replace("\n", "<br>") + html)
        i = start = nxt
    out.append(esc(s[start:]).replace("\n", "<br>"))
    return "".join(out)


def _md_starts_block(line, depth):
    return bool(
        MD_FENCE.match(line)
        or MD_HEADING.match(line)
        or MD_RULE.match(line)
        or MD_BULLET.match(line)
        or MD_NUMBER.match(line)
        or (depth < 3 and MD_QUOTE.match(line))
    )


def _markdown(value, depth=0):
    lines = _str(value).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out, i, n = [], 0, len(lines)
    while i < n:
        line = lines[i]
        if not _md_strip(line):
            i += 1
            continue
        if MD_FENCE.match(line):
            j = i + 1
            while j < n and not MD_FENCE.match(lines[j]):
                j += 1
            out.append('<pre class="sb-md"><code>' + esc("\n".join(lines[i + 1 : j])) + "</code></pre>")
            i = j + 1
            continue
        m = MD_HEADING.match(line)
        if m:
            text, tag = _md_strip(m.group(2)), f"h{min(len(m.group(1)) + 1, 4)}"
            out.append(f"<{tag}>{_md_inline(text)}</{tag}>" if text else "")
            i += 1
            continue
        if MD_RULE.match(line):
            out.append('<hr class="sb-md">')
            i += 1
            continue
        if depth < 3 and MD_QUOTE.match(line):
            inner = []
            while i < n and MD_QUOTE.match(lines[i]):
                inner.append(MD_QUOTE.match(lines[i]).group(1))
                i += 1
            out.append('<blockquote class="sb-md">' + _markdown("\n".join(inner), depth + 1) + "</blockquote>")
            continue
        bullet, number = MD_BULLET.match(line), MD_NUMBER.match(line)
        if bullet or number:
            items = []
            while i < n:
                m = (MD_BULLET if bullet else MD_NUMBER).match(lines[i])
                if m:
                    items.append(m.group(1) if bullet else m.group(2))
                elif _md_strip(lines[i]) and lines[i][:1] in (" ", "\t") and not _md_starts_block(lines[i], depth):
                    items[-1] += "\n" + _md_strip(lines[i])
                else:
                    break
                i += 1
            first = int(number.group(1)) if number else 1
            tag = "ul" if bullet else "ol"
            attr = f' start="{first}"' if first != 1 else ""
            lis = "".join(f"<li>{_md_inline(_md_strip(item))}</li>" for item in items)
            out.append(f'<{tag} class="sb-md"{attr}>{lis}</{tag}>')
            continue
        para = []
        while i < n and _md_strip(lines[i]) and not (para and _md_starts_block(lines[i], depth)):
            para.append(_md_strip(lines[i]))
            i += 1
        out.append("<p>" + _md_inline("\n".join(para)) + "</p>")
    return "".join(out)


def _heading(tag, value):
    return f"<{tag}>{esc(value)}</{tag}>" if _str(value) else ""


def _block_heading(p):
    """A block's own heading at its Heading size: small h3, large the page's
    h1, else (unset) h2. The Content block has its own (with the older xlarge)."""
    if _bar_on(p) or p.get("page_head") is True:
        return ""
    size = p.get("heading_size")
    return _heading("h3" if size == "small" else "h1" if size == "large" else "h2", p.get("heading"))


def _button(text, url):
    if not _str(text):
        return ""
    return f'<a class="sb-button" href="{esc(safe_url(url) or "#")}">{esc(text)}</a>'


def _placeholder(ctx, label):
    return f'<div class="sb-placeholder">{esc(label)}</div>' if ctx.get("preview") else ""


def _section(block, classes, inner, extra=""):
    cls = " ".join(["sb-block", f"sb-{block['type']}"] + classes + block.get("layout", []))
    panel = f' style="{block["panel_style"]}"' if block.get("panel_style") else ""
    return f'<section class="{cls}" data-block-id="{esc(block["id"])}"{extra}><div class="sb-inner"{panel}>{block.get("bar", "")}{inner}</div></section>'


def _bar_on(p):
    """A Background panel's title bar (`layout_bar`): the block's heading, at
    its Heading size, in a colored strip across the top of the panel
    (render_block); _block_heading then leaves it out. Mirrors barOn."""
    return (p.get("layout_bg_on") is True and p.get("layout_bar") in LAYOUT_BARS
            and (p.get("layout_bar") != "custom" or bool(HEX_COLOR.fullmatch(_str(p.get("layout_bar_hex"))))))


def _bar_style(p):
    """A custom title bar's color and words that read on it (near-black on a
    light color, else white). Mirrors barStyle."""
    if p.get("layout_bar") != "custom":
        return ""
    hex_color = _str(p.get("layout_bar_hex"))
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (1, 3, 5))
    text = "#141414" if r * 299 + g * 587 + b * 114 >= 150000 else "#fff"
    return f' style="--sb-bar-bg:{hex_color};--sb-bar-text:{text}"'


def _hero(block, p, ctx):
    """An older club's opening block: the banner too, unless it has a photo."""
    image = _css_url(p.get("image"))
    classes = ["sb-align-left" if p.get("align") == "left" else "sb-align-center"]
    if image:
        classes.append("sb-has-image")
    inner = f"<h1>{esc(p.get('heading'))}</h1>"
    if _str(p.get("subheading")):
        inner += f'<p class="sb-lead">{esc(p.get("subheading"))}</p>'
    inner += _button(p.get("buttonText"), p.get("buttonUrl"))
    if not image and _is_banner({**p, "heading_size": "large"}, ctx):
        return _banner(block, p, ["sb-content-large"], inner, ctx)
    style = f" style=\"background-image:url('{esc(image)}')\"" if image else ""
    return _section(block, classes, inner, style)


def _text(block, p, ctx):
    return _section(block, [], f'<div class="sb-narrow">{_block_heading(p)}{_markdown(p.get("body"))}</div>')


def _image(block, p, ctx):
    """One picture, or (`source`: upload / album / albums) the photos a Photos
    block shows, drawn exactly as it draws them."""
    aligned = [f"sb-imgal-{p['image_align']}"] if p.get("image_align") in IMAGE_ALIGNS else []
    kind = _drawn_as("image", p)
    if kind != "image":
        display = p.get("display") if p.get("display") in IMAGE_DISPLAYS else ""
        items = _photo_items(kind, p, ctx) if display else []
        if items:
            return _section(dict(block, type=kind), aligned, _photo_head(kind, p, ctx) + _photo_display(display, items, p))
        tiles = [f"sb-tiles-{p['tile_size']}"] if not display and p.get("tile_size") in TILE_SIZES else []
        return RENDERERS[kind](dict(block, type=kind, layout=list(block.get("layout") or []) + aligned + tiles), p, ctx)
    single = _single_upload(p)
    if single:
        p = dict(p, src=single.get("src"), alt=single.get("alt"))
    src = safe_url(p.get("src"))
    own = _image_own_width(p)
    classes = ([f"sb-width-{own}"] if own else []) + ([f"sb-img-{p['image_size']}"] if p.get("image_size") in IMAGE_SIZES else []) + aligned
    if not src:
        empty = _placeholder(ctx, "Add an image")
        return _section(block, classes, empty) if empty else ""
    caption = f"<figcaption>{esc(p.get('caption'))}</figcaption>" if _str(p.get("caption")) else ""
    figure = f'<figure class="sb-figure"><img src="{esc(src)}" alt="{esc(p.get("alt"))}" loading="lazy">{caption}</figure>'
    # An upload has a Heading, however many pictures there are.
    return _section(block, classes, (_block_heading(p) if single else "") + figure)


def _features(block, p, ctx):
    # `fold`: a card with a title and text shows its title and opens to its
    # text (<details>, so no script is needed). The old `collapse`, on by
    # default, is ignored.
    fold = p.get("fold") is True

    def card(item):
        title, text = _heading("h3", item.get("title")), _markdown(item.get("text"))
        if fold and title and text:
            return f'<details class="sb-card sb-card-fold"><summary>{title}</summary>{text}</details>'
        return f'<div class="sb-card">{title}{text}</div>'

    cards = "".join(card(item) for item in _list(p.get("items")))
    grid = "sb-grid sb-grid-fold" if fold else "sb-grid"
    return _section(block, [], f'{_block_heading(p)}<div class="{grid}">{cards}</div>')


def _gallery(block, p, ctx):
    images = "".join(_gallery_items(p))
    body = f'<div class="sb-gallery">{images}</div>' if images else _placeholder(ctx, "Add some photos")
    return _section(block, [], _block_heading(p) + body)


def _cta(block, p, ctx):
    return _section(
        block, [], _block_heading(p) + _markdown(p.get("text")) + _button(p.get("buttonText"), p.get("buttonUrl"))
    )


# Contact block: Club Info's email, phone, street address (Maps link), mailing
# address, and social links (ctx["info"]). `show` picks which; blocks from
# before it show email, phone, and mailing address. A block's own old contact
# fields are ignored; its old `staff` list still renders.
CONTACT_SHOW = ("email", "phone", "street", "address", "socials")
CONTACT_LAYOUTS = ("list", "cards", "inline")
SOCIAL_LINKS = (("website", "Website"), ("instagram", "Instagram"), ("x", "X"), ("facebook", "Facebook"), ("tiktok", "TikTok"),
                ("youtube", "YouTube"), ("threads", "Threads"))


def _social_link(url, label, key):
    """An icon (site.css draws it from the key), with the site's name as its
    tooltip and its name for screen readers. Mirrors render.js."""
    return f'<a class="sb-social sb-social-{key}" href="{esc(url)}" title="{label}" aria-label="{label}"></a>'


def _contact(block, p, ctx):
    info = _obj(ctx.get("info"))
    shown = [v for v in p["show"] if v in CONTACT_SHOW] if isinstance(p.get("show"), list) else ["email", "phone", "address"]
    # Always Club Info's; what older blocks typed in is ignored.
    email = _str(info.get("email"))
    phone = _str(info.get("phone"))
    street = _str(info.get("street_address"))
    address = _str(info.get("mailing_address"))

    def lines(text):
        return esc(text.replace("\r\n", "\n")).replace("\n", "<br>")

    rows = []
    if "email" in shown and email:
        rows.append(f'<li><span>Email</span><a href="mailto:{esc(email.strip())}">{esc(email)}</a></li>')
    if "phone" in shown and phone:
        rows.append(f'<li><span>Phone</span><a href="tel:{esc(NOT_PHONE_CHAR.sub("", phone))}">{esc(phone)}</a></li>')
    # One line for both when they're the same place.
    same = "street" in shown and "address" in shown and street.strip() == address.strip()
    if "street" in shown and street:
        url = _maps_url(street)
        text = f'<a href="{esc(url)}" target="_blank" rel="noopener">{lines(street)}</a>' if url else lines(street)
        rows.append(f"<li><span>{'Address' if same else 'Street address'}</span><div>{text}</div></li>")
    if "address" in shown and address and not same:
        rows.append(f"<li><span>Mailing address</span><div>{lines(address)}</div></li>")
    layout = p.get("layout") if p.get("layout") in CONTACT_LAYOUTS else "list"
    cls = "sb-contact" if layout == "list" else f"sb-contact sb-contact-{layout}"
    details = f'<ul class="{cls}">{"".join(rows)}</ul>' if rows else ""
    socials = ""
    if "socials" in shown:
        links = []
        for key, label in SOCIAL_LINKS:
            url = safe_url(info.get(key))
            if url and url != "#":
                links.append(_social_link(url, label, key))
        socials = f'<p class="sb-socials">{"".join(links)}</p>' if links else ""
    return _section(block, [], f'<div class="sb-narrow">{_block_heading(p)}{details}{socials}</div>')


# Staff on a Contact block: only show_on_site people with a name; email only
# with show_email.

STAFF_FILTERS = ("all", "coaches", "admins")


def _staff_roles(m):
    """A staff member's roles: `roles`, or the single `role` older rows have."""
    roles = m.get("roles")
    return [r for r in roles if isinstance(r, str)] if isinstance(roles, list) else [_str(m.get("role"))]


def _role_title(m):
    """Shown when a staff member has no title: Coach over Club admin; other
    roles (Team Manager, content editor) aren't public titles."""
    roles = _staff_roles(m)
    return "Coach" if "coach" in roles else "Club admin" if "admin" in roles else ""


# Staff block: show_on_site people as cards, a list, or a table. Email only
# with show_email, whatever the block says.
STAFF_LAYOUTS = ("cards", "list", "list2", "table")
STAFF_FIELDS = ("photo", "title", "bio", "phone", "email")


def scorekeeper_only(m):
    """Scorekeepers keep score; they aren't public staff unless they hold
    another role."""
    roles = _staff_roles(m)
    return bool(roles) and all(r == "scorekeeper" for r in roles)


def _staff_people(staff, which):
    people = [
        m
        for m in _list(staff)
        if m.get("show_on_site") is True
        and _str(m.get("name"))
        and not scorekeeper_only(m)
        and (which == "all" or ("coach" if which == "coaches" else "admin") in _staff_roles(m))
    ]
    # Admins first, then by name (stable, like the JS sort).
    people.sort(key=lambda m: (0 if "admin" in _staff_roles(m) else 1, _str(m.get("name"))))
    return people


def _staff_links(m, fields):
    links = []
    if "email" in fields and m.get("show_email") is True and _str(m.get("email")):
        links.append(f'<a href="mailto:{esc(m["email"])}">{esc(m["email"])}</a>')
    if "phone" in fields and _str(m.get("phone")):
        links.append(f'<a href="tel:{esc(NOT_PHONE_CHAR.sub("", m["phone"]))}">{esc(m["phone"])}</a>')
    return links


def _small_photo(row, field):
    """The 800px preview of an uploaded photo when it has one
    (`<field>_preview`; cards and avatars), else the photo."""
    preview = safe_url(row.get(f"{field}_preview"))
    return preview if preview and preview != "#" else safe_url(row.get(field))


def _staff_photo(m, cls):
    photo = _small_photo(m, "photo")
    return f'<img class="{cls}" src="{esc(photo)}" alt="" loading="lazy">' if photo and photo != "#" else ""


def _initials(name):
    """Someone with no photo: the first letters of their first and last names."""
    words = [w for w in re.split(r"[ \t\n\r]+", _str(name)) if w]
    letters = "".join(w[0] for w in ([words[0], words[-1]] if len(words) > 1 else words))
    return re.sub(r"[a-z]", lambda m: m.group(0).upper(), letters)


def _staff_image(m, cls):
    """A staff member's photo, else their initials in its place."""
    return _staff_photo(m, cls) or f'<div class="{cls} sb-person-initials" aria-hidden="true">{esc(_initials(m.get("name")))}</div>'


def _staff_cards(people, fields):
    cards = []
    for m in people:
        image = ""
        if "photo" in fields:
            image = _staff_image(m, "sb-person-photo")
        title = (_str(m.get("title")) or _role_title(m)) if "title" in fields else ""
        links = _staff_links(m, fields)
        contact = f'<p class="sb-person-contact">{"".join(links)}</p>' if links else ""
        cards.append(
            f'<div class="sb-person">{image}<div class="sb-person-text">{_heading("h3", m.get("name"))}'
            + (f'<p class="sb-person-title">{esc(title)}</p>' if title else "")
            + f'{_paragraphs(m.get("bio")) if "bio" in fields else ""}{contact}</div></div>'
        )
    return f'<div class="sb-people">{"".join(cards)}</div>' if cards else ""


def _staff(block, p, ctx):
    which = p.get("which") if p.get("which") in STAFF_FILTERS else "all"
    layout = p.get("layout") if p.get("layout") in STAFF_LAYOUTS else "cards"
    fields = [f for f in p["fields"] if f in STAFF_FIELDS] if isinstance(p.get("fields"), list) else list(STAFF_FIELDS)
    people = _staff_people(ctx.get("staff"), which)
    if not people:
        body = _placeholder(ctx, "No staff to show yet: turn on “Show on the website” in Edit Access.")
        return _section(block, [], _block_heading(p) + body) if body else ""
    if layout == "cards":
        body = _staff_cards(people, fields)
    elif layout in ("list", "list2"):
        # The compact list, in one column or (list2) two, one on phones.
        items = []
        for m in people:
            image = _staff_image(m, "sb-staff-avatar") if "photo" in fields else ""
            title = (_str(m.get("title")) or _role_title(m)) if "title" in fields else ""
            links = _staff_links(m, fields)
            items.append(
                f"<li>{image}<div><strong>{esc(m.get('name'))}</strong>"
                + (f'<span class="sb-staff-title">{esc(title)}</span>' if title else "")
                + (f'<span class="sb-staff-links">{"".join(links)}</span>' if links else "")
                + (_paragraphs(m.get("bio")) if "bio" in fields else "")
                + "</div></li>"
            )
        body = f'<ul class="sb-staff-list{" sb-staff-list-2" if layout == "list2" else ""}">{"".join(items)}</ul>'
    else:
        cols = [("title", "Role"), ("phone", "Phone"), ("email", "Email")]
        cols = [c for c in cols if c[0] in fields]
        head = "<th>Name</th>" + "".join(f"<th>{label}</th>" for _key, label in cols)
        rows = []
        for m in people:
            cells = [f"<td>{esc(m.get('name'))}</td>"]
            for key, _label in cols:
                if key == "title":
                    cells.append(f"<td>{esc(_str(m.get('title')) or _role_title(m))}</td>")
                else:
                    cells.append(f"<td>{''.join(_staff_links(m, (key,)))}</td>")
            rows.append(f"<tr>{''.join(cells)}</tr>")
        body = f'<div class="sb-table-wrap"><table class="sb-staff-table"><thead><tr>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table></div>'
    return _section(block, [], _block_heading(p) + body)


# News & Events: stories (ctx["news"]) and schedule events, current by
# ctx["today"] (on published pages, the last publish day): a story from its
# date to its optional end date, an event until its last day.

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
                "place_html": _game_location(g, places),
            "body": g.get("details"),
                "link": g.get("link"),
                "image": "",
                "album_id": g.get("album_id"),
                "extra": _label_pills(g),
            }
            for g in _list(schedule)
            if g.get("kind") == "event" and _parse_date(g.get("date")) and not schedule_past(g, today)
        ),
        key=lambda p: _str(p.get("date")),
    )
    # Stories are never events, and the renderer-built markup posts have
    # (`extra`, `place_html`) is never a row's own.
    news = sorted(
        (
            dict(p, kind="news", extra=_label_pills(dict(p, kind="news")), place_html=None)
            for p in _list(posts)
            if _str(p.get("date"))
            and _str(p.get("date")) <= today
            and (not _str(p.get("end_date")) or _str(p.get("end_date")) >= today)
        ),
        key=lambda p: _str(p.get("date")),
        reverse=True,
    )
    return events, news


def older_news(posts, today):
    """Every story dated today or earlier, newest first, including ones past
    their end date: what a News block's "Older news" pages through."""
    return sorted(
        (dict(p, kind="news") for p in _list(posts) if _str(p.get("date")) and _str(p.get("date")) <= today),
        key=lambda p: _str(p.get("date")),
        reverse=True,
    )


NEWS_PAGE_SIZE = 6


def _pager(pages, size, back="‹ Newer", forward="Older ›"):
    """Back / forward buttons for a paged list of `size` per page
    (SITE_SCRIPT runs them; without it every item shows)."""
    if pages < 2:
        return ""
    return (
        f'<div class="sb-pager" data-pages="{pages}" data-page="1" data-size="{size}">'
        f'<button type="button" data-page-go="-1" disabled>{back}</button>'
        f'<span class="sb-pager-status">Page 1 of {pages}</span>'
        f'<button type="button" data-page-go="1">{forward}</button></div>'
    )


def _page_attr(n):
    """A paged item's data-page attributes; only page 1 shows at first."""
    return f' data-page="{n}"' + (" data-page-hidden" if n > 1 else "")


def _numeric_date(iso):
    """MM/DD/YYYY: how Schedule & News shows every date."""
    m = ISO_DATE.fullmatch(_str(iso))
    return f"{m.group(2)}/{m.group(3)}/{m.group(1)}" if m and 1 <= int(m.group(2)) <= 12 else ""


def _post_when(post, with_tag=True, dated=False):
    """Each item reads title, then this line (its tag, the date through an
    event's last day, and the time), then _post_where's location."""
    text = _post_when_text(post, dated)
    tag = _post_tag(post) if with_tag else ""
    return f'<p class="sb-post-meta">{tag}{esc(text)}</p>' if tag or text else ""


def _post_when_text(post, dated=False):
    """What's ahead reads "Sat, Mar 13"; stories and results, "Mar 13, 2027".
    `dated`: beside a date block (_post_date), only the last day and the time."""
    past = _str(post.get("tag_kind")) in ("news", "result") or post.get("kind") == "news"

    def day(iso):
        date = _parse_date(iso)
        return "" if not date else _format_date(iso) if past else _day_label(date)

    last = day(post.get("end_date")) if post.get("kind") == "event" and _str(post.get("end_date")) and post.get("end_date") != post.get("date") else ""
    if dated:
        when = f"Through {last}" if last else ""
    else:
        when = day(post.get("date")) + (f" – {last}" if last else "")
    return " · ".join(part for part in (when, _str(post.get("time"))) if part)


def _post_date(post):
    """A game's, practice's or event's date as a block: day, number, month."""
    if post.get("kind") != "event" and post.get("tag_kind") not in ("game", "practice", "result"):
        return ""
    date = _parse_date(post.get("date"))
    if not date:
        return ""
    return f'<div class="sb-date"><span>{WEEKDAYS[date["weekday"]]}</span><strong>{date["d"]}</strong><span>{MONTHS[date["mo"] - 1]}</span></div>'


def _post_tag(post):
    """Game and practice posts carry their own tag; each kind's pill has its
    own class and color (tag_*_color)."""
    if post.get("kind") == "event":
        return '<span class="sb-post-tag sb-tag-event">Event</span>'
    return f'<span class="sb-post-tag sb-tag-{esc(post.get("tag_kind"))}">{esc(post.get("tag"))}</span>' if _str(post.get("tag")) else ""


def _where(html):
    return f'<p class="sb-post-where">{html}</p>' if html else ""


def _post_where(post):
    """Its place: a link to Google Maps when it has an address (place_html,
    built by _game_location, never typed), else the name."""
    html = post.get("place_html")
    return _where(html if isinstance(html, str) and html.startswith("<a ") else esc(post.get("location")))


def _post_extra(post):
    """A post's labels, and a game's score (markup built by the renderer,
    never typed)."""
    return f'<span class="sb-post-extra">{post["extra"]}</span>' if _str(post.get("extra")) else ""


def _post_image(post, full=False):
    """The popup (full) shows the photo itself; lists and cards its preview."""
    src = safe_url(post.get("image")) if full else _small_photo(post, "image")
    return f'<img class="sb-post-photo" src="{esc(src)}" alt="" loading="lazy">' if src and src != "#" else ""


def _post_id(post):
    return f"news-{esc(post.get('post_id'))}"


def _excerpt(post):
    """The first paragraph; CSS clamps it to a few lines (rather than
    cutting characters here, where JS and Python count emoji differently)."""
    first = _first_paragraph(post)
    return f'<p class="sb-post-excerpt">{esc(first)}</p>' if first else ""


def _first_paragraph(post):
    return PARAGRAPH_BREAK.split(_str(post.get("body")).replace("\r\n", "\n"))[0].strip()


def _post_title(post, more_url, dialog=""):
    """The title opens the item's popup (SITE_SCRIPT). Without JS it links to
    the story on the "Link to" page, or nowhere. CSS stretches the link
    over the card, so a Photos link can sit inside (links can't nest)."""
    base = safe_url(more_url)
    href = f"{esc(base)}#{_post_id(post)}" if base and base != "#" else ""
    if dialog:
        return f'<a class="sb-post-link" href="{href or "#" + esc(dialog)}" data-dialog="{esc(dialog)}">{esc(post.get("title"))}</a>'
    if href:
        return f'<a class="sb-post-link" href="{href}">{esc(post.get("title"))}</a>'
    return esc(post.get("title"))


def _post_dialog(post, dialog, albums, base_path):
    """The popup for one story or event: the whole item, and its album (up
    to 12 thumbnails, which load when it opens, and a link to the album)."""
    link = safe_url(post.get("link"))
    more = f'<p><a class="sb-button" href="{esc(link)}">More info</a></p>' if link and link != "#" else ""
    album = albums.get(_str(post.get("album_id"))) if _str(post.get("album_id")) else None
    strip = ""
    if album is not None:
        items = _album_photos(album)
        thumbs = "".join(
            f'<img src="{esc(thumb)}" alt="" loading="lazy">' for thumb in [t for t in (_media_thumb(x) for x in items) if t][:12]
        )
        strip = (
            f'<div class="sb-dialog-album"><h3>{esc(_str(album.get("title")) or "Photos")}</h3>'
            + (f'<div class="sb-dialog-thumbs">{thumbs}</div>' if thumbs else "")
            + f'<a href="{esc(_album_href(base_path, album["album_id"]))}">View the album ({_media_count(items)})</a></div>'
        )
    # Schedule & News posts bring their place with a map link (place_html,
    # renderer-built); others show their location as text.
    where = _where(post["place_html"]) if isinstance(post.get("place_html"), str) else _post_where(post)
    team = _where(esc(post.get("team")))
    return (
        f'<dialog class="sb-post-dialog" id="{esc(dialog)}" aria-labelledby="{esc(dialog)}-title"><div class="sb-dialog-inner">'
        '<button type="button" class="sb-dialog-close" data-close aria-label="Close">×</button>'
        f'{_post_image(post, True)}<h2 id="{esc(dialog)}-title">{esc(post.get("title"))}</h2>{_post_extra(post)}{team}{_post_when(post)}{where}'
        f"{_paragraphs(post.get('body'))}{post.get('sponsor_html') if isinstance(post.get('sponsor_html'), str) else ''}{more}{strip}</div></dialog>"
    )


def _post_card(post, more_url, photos, cls, dialog="", page="", art=""):
    """art: the sport's drawing, for a leading story with no photo."""
    title = f"<h3>{_post_title(post, more_url, dialog)}</h3>" if _str(post.get("title")) else ""
    date = _post_date(post)
    image = _post_image(post) or (f'<div class="sb-post-photo sb-post-art">{art}</div>' if art and not date else "")
    return (
        f'<div class="{cls}"{page}>{image}<div class="sb-post-text">'
        f"{date}{title}{_post_extra(post)}{_post_when(post, True, bool(date))}{_post_where(post)}{_excerpt(post)}{photos(post)}</div></div>"
    )


def _render_posts(posts, layout, more_url, photos, dialog, page=lambda post: "", art=""):
    """dialog(post): the id of the post's popup (cards, featured, compact);
    page(post): its data-page attributes when the list is paged."""
    # A list whose items open popups (Schedule & News): the title with its
    # tag, the date and time under it, and the place; the rest is in the popup.
    if layout == "list" and posts and dialog(posts[0]):
        return "".join(
            f'<article class="sb-post sb-post-brief" id="{_post_id(p)}"{page(p)}>{_post_image(p) or _post_date(p)}<div class="sb-post-text">'
            f'<h3 class="sb-post-head">{_post_title(p, more_url, dialog(p))}{_post_tag(p)}</h3>{_post_extra(p)}{_post_when(p, False, not _post_image(p) and bool(_post_date(p)))}{_post_where(p)}{_excerpt(p)}{photos(p)}</div></article>'
            for p in posts
        )
    if layout == "list":
        return "".join(
            f'<article class="sb-post" id="{_post_id(p)}"{page(p)}>{_post_image(p)}<div class="sb-post-text">'
            f'{_heading("h3", p.get("title"))}{_post_extra(p)}{_post_when(p)}{_post_where(p)}{_paragraphs(p.get("body"))}{photos(p)}</div></article>'
            for p in posts
        )
    if layout == "compact":
        # A line: title (wrapping when narrow), tags, date and time, and a
        # text snippet in the space left; the row opens the popup.
        rows = "".join(
            f'<li{page(p)}><div class="sb-post-row"><span class="sb-post-head"><span class="sb-post-title">{_post_title(p, more_url, dialog(p))}</span>'
            f'{_post_tag(p)}{_post_extra(p)}<span class="sb-post-at">{esc(_post_when_text(p))}</span></span>'
            f'<span class="sb-post-snippet">{esc(_first_paragraph(p))}</span>{photos(p)}</div></li>'
            for p in posts
        )
        return f'<ul class="sb-post-compact">{rows}</ul>'
    rest, lead = posts, ""
    if layout == "featured":
        lead = _post_card(posts[0], more_url, photos, "sb-post-card sb-post-lead", dialog(posts[0]), page(posts[0]), art)
        rest = posts[1:]
    grid = (
        '<div class="sb-post-grid">' + "".join(_post_card(p, more_url, photos, "sb-post-card", dialog(p), page(p)) for p in rest) + "</div>"
        if rest
        else ""
    )
    return lead + grid


def _news(block, p, ctx):
    layout = p.get("layout") if p.get("layout") in NEWS_LAYOUTS else "cards"
    show = p.get("show") if p.get("show") in ("news", "events") else "both"
    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    events, news = _current_posts(ctx.get("news"), ctx.get("schedule"), _str(ctx.get("today")), ctx.get("locations"))
    # News always pages (an old "How many", else NEWS_PAGE_SIZE) and shows
    # only current stories; events drop off after their day.
    page_size = limit or NEWS_PAGE_SIZE
    albums = _albums_by_id(ctx.get("albums"))

    def photos(post):
        return _photos_link(post, albums, ctx.get("base_path"), "sb-post-photos")

    # Every layout but List (which shows the whole item) opens a popup.
    def dialog(post):
        return "" if layout == "list" else f"sb-dlg-{block['id']}-{_str(post.get('post_id'))}"

    # Events & news: one list, closest to today first, paged like news.
    if show == "both":
        groups = [("News", by_today(events, news, _str(ctx.get("today"))))]
    else:
        groups = [("Upcoming events", events) if show == "events" else ("News", news)]
    filled = [(label, posts if page_size and label == "News" else posts[:limit] if limit else posts) for label, posts in groups]
    filled = [(label, posts) for label, posts in filled if posts]

    def render_group(label, posts):
        if not (page_size and label == "News"):
            return f'<div class="sb-posts sb-posts-{layout}">{_render_posts(posts, layout, p.get("moreUrl"), photos, dialog, art=_sport_art(ctx.get("info")))}</div>'
        index = {id(post): i for i, post in enumerate(posts)}

        def page(post):
            n = index[id(post)] // page_size + 1
            return f' data-page="{n}"' + (" data-page-hidden" if n > 1 else "")

        pages = (len(posts) + page_size - 1) // page_size
        return (
            f'<div class="sb-posts sb-posts-{layout}">{_render_posts(posts, layout, p.get("moreUrl"), photos, dialog, page, _sport_art(ctx.get("info")))}</div>'
            + _pager(pages, page_size)
        )

    body = "".join(
        (f'<h3 class="sb-post-group">{label}</h3>' if len(filled) > 1 else "") + render_group(label, posts) for label, posts in filled
    )
    if layout != "list":
        body += "".join(_post_dialog(post, dialog(post), albums, ctx.get("base_path")) for _label, posts in filled for post in posts)
    if not body:
        body = f'<p class="sb-post-empty">{"No upcoming events." if show == "events" else "No news right now."}</p>'
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
    return _section(block, [], _block_heading(p) + body + more)


# Schedule (ctx["schedule"], ctx["teams"]; upcoming by ctx["today"]): a
# month-grouped table with a team filter, vs/at matchups, W/L results. Events
# may run several days and be club-wide (no team_id).

WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
LONG_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]
SCHEDULE_LAYOUTS = ["table", "cards", "compact"]
SCHEDULE_SHOW = ["upcoming", "results", "all"]
SCORE = re.compile(r"[0-9]{1,3}")


def _parse_date(iso):
    """A real date as {y, mo, d, weekday (Sunday 0)}, or None. Years below
    1000 are refused, matching JS (Date.UTC maps 0-99 to 1900s)."""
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


def by_today(events, news, today):
    """"Events & news" as one list: closest to today first on either side (an
    event under way counts as today); ties put the event first. Mirrors
    byToday."""

    def day(iso):
        d = _parse_date(iso)
        return Date(d["y"], d["mo"], d["d"]).toordinal() if d else None

    now = day(today)

    def away(post):
        d = day(post.get("date"))
        if now is None or d is None:
            return 10**9
        return max(0, d - now if post.get("kind") == "event" else now - d)

    rows = list(events) + list(news)
    keyed = [(away(post), 0 if post.get("kind") == "event" else 1, i) for i, post in enumerate(rows)]
    return [rows[k[2]] for k in sorted(keyed)]


def _is_game(g):
    """Story rows in the Schedule & News block's table and calendar have
    kind "news": not games either."""
    return g.get("kind") not in ("practice", "event", "news")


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


def _numeric_when(g):
    """A row's date, MM/DD/YYYY, through a multi-day event's last day."""
    return f"{_numeric_date(g.get('date'))} – {_numeric_date(g.get('end_date'))}" if _event_end(g) else _numeric_date(g.get("date"))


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
    if g.get("kind") == "news":
        return _str(g.get("title")) or "News"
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


# Photo albums (ctx["albums"]): each with photos gets a page at
# <base_path>photos/<album_id>/; stories, games, and events link one by
# album_id.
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
    """What a grid shows for an album item: its preview, else the image; a
    video without a still has nothing."""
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
    """Each album with photos gets a page at photos/<album_id>/ (one-segment
    page paths can't collide). Not in the nav."""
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


def _label_pills(g):
    """A game's, event's, story's or album's labels (`tags`) as pills; for a
    game without any, the single `title` label games had before. Practices
    have none."""
    if g.get("kind") == "practice":
        return ""
    tags = [t for t in g["tags"] if isinstance(t, str) and t] if isinstance(g.get("tags"), list) else []
    labels = tags or ([g["title"]] if _is_game(g) and _str(g.get("title")) else [])
    return "".join(f' <span class="sb-game-label">{esc(t)}</span>' for t in labels)


def _game_notes(g):
    return f'<div class="sb-game-notes">{esc(g.get("notes"))}</div>' if g.get("kind") != "event" and _str(g.get("notes")) else ""


def _event_link(g):
    url = safe_url(g.get("link")) if g.get("kind") == "event" else ""
    return f'<a class="sb-game-link" href="{esc(url)}" target="_blank" rel="noopener">More info</a>' if url and url != "#" else ""


def _event_details(g, full):
    """Events' details: in full in the table, the first paragraph on cards
    (clamped by CSS)."""
    if g.get("kind") not in ("event", "news") or not _str(g.get("details")):
        return ""
    if full:
        return f'<div class="sb-game-details">{_paragraphs(g.get("details"))}</div>'
    first = PARAGRAPH_BREAK.split(_str(g.get("details")).replace("\r\n", "\n"))[0].strip()
    return f'<p class="sb-game-details">{esc(first)}</p>' if first else ""


def _kind_class(g):
    kinds = {"event": " sb-kind-event", "practice": " sb-kind-practice", "news": " sb-kind-news"}
    return kinds.get(g.get("kind"), "") if isinstance(g.get("kind"), str) else ""


def _render_schedule(rows, layout, team_label, show_team, places, photos, page_no=None):
    """page_no: each row's page number when the list is paged."""

    def team_attr(g):
        # Club-wide events (no team) match every team in the filter.
        return f' data-team="{esc(_str(g.get("team_id")) or "*")}"' if show_team else ""

    def page_attr(i):
        return _page_attr(page_no[i]) if page_no else ""

    if layout == "cards":
        cards = []
        for i, (g, date) in enumerate(rows):
            end = _event_end(g)
            meta = " · ".join(
                part for part in (f"Through {_day_label(end)}" if end else "", esc(_time_label(g)), _game_location(g, places)) if part
            )
            cards.append(
                f'<div class="sb-game-card{_kind_class(g)}"{team_attr(g)}{page_attr(i)}>'
                f'<div class="sb-game-date"><span>{WEEKDAYS[date["weekday"]]}</span><strong>{date["d"]}</strong>'
                f'<span>{MONTHS[date["mo"] - 1]}</span></div>'
                '<div class="sb-game-text">'
                + (f'<p class="sb-game-team">{esc(team_label(g))}</p>' if show_team and team_label(g) else "")
                + f'<p class="sb-game-matchup">{esc(_matchup(g))}{_label_pills(g)}</p>'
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
        for i, (g, date) in enumerate(rows):
            when = " · ".join(part for part in (_when_label(g, date), _time_label(g)) if part)
            who = (f"{team_label(g)}: " if show_team and team_label(g) else "") + _matchup(g)
            items.append(
                f'<li class="{_kind_class(g).strip()}"{team_attr(g)}{page_attr(i)}><span class="sb-game-when">{esc(when)}</span>'
                f'<span class="sb-game-matchup">{esc(who)}{_label_pills(g)}</span>{_game_result(g)}{_event_link(g)}{photos(g)}</li>'
            )
        return f'<ul class="sb-game-list">{"".join(items)}</ul>'
    # Table: one per month (by first day), like basketball-website's list.
    has_results = any(_game_result(g) for g, _ in rows)
    head = (
        '<thead><tr><th class="sb-col-event">Event</th><th class="sb-col-date">Date</th><th class="sb-col-time">Time</th>'
        + ('<th class="sb-col-team">Team</th>' if show_team else "")
        + '<th class="sb-col-place">Location</th>'
        + ('<th class="sb-col-result">Result</th>' if has_results else "")
        + "</tr></thead>"
    )
    months = []
    for i, (g, date) in enumerate(rows):
        key = (date["y"], date["mo"])
        if not months or months[-1]["key"] != key:
            months.append({"key": key, "date": date, "rows": []})
        months[-1]["rows"].append((i, g, date))
    html = []
    for month in months:
        body = "".join(
            f'<tr class="{_kind_class(g).strip()}"{team_attr(g)}{page_attr(i)}>'
            f'<td class="sb-col-event"><span class="sb-game-matchup">{esc(_matchup(g))}</span>{_label_pills(g)}{_game_notes(g)}'
            f"{_event_details(g, True)}{_event_link(g)}{photos(g)}</td>"
            f'<td class="sb-col-date">{esc(_numeric_when(g))}</td><td class="sb-col-time">{esc(_time_label(g))}</td>'
            + (f'<td class="sb-col-team">{esc(team_label(g))}</td>' if show_team else "")
            + f'<td class="sb-col-place">{_game_location(g, places)}</td>'
            + (f'<td class="sb-col-result">{_game_result(g)}</td>' if has_results else "")
            + "</tr>"
            for i, g, date in month["rows"]
        )
        # A month whose rows are all past page 1 starts hidden too.
        hidden = " data-page-hidden" if page_no and page_no[month["rows"][0][0]] > 1 else ""
        html.append(
            f'<div class="sb-month-group"{hidden}><h3 class="sb-month">{LONG_MONTHS[month["date"]["mo"] - 1]} {month["date"]["y"]}</h3>'
            f'<div class="sb-table-wrap"><table class="sb-schedule">{head}<tbody>{body}</tbody></table></div></div>'
        )
    return "".join(html)


# Calendar view: Sunday-first month grids of the list's rows, one per month
# with any, behind a List / Calendar switch. Each month is a .sb-month-group
# so the team filter hides empty ones.
SCHEDULE_CALENDAR = ("list", "calendar")


def _by_date_time(row):
    """Rows ((g, date)) by date, then start time ("HH:MM" sorts as text; no
    time first). Mirrors byDateTime in render.js."""
    return (_str(row[0].get("date")), _str(row[0].get("time")))


def _calendar(rows, team_label, show_team, today, popup=None):
    """`popup` (Schedule & News): {"dialog": f(g), "tag": f(g)}; items are
    then start time, team, and tag, opening popups the caller renders."""
    """Schedule Calendar view: every month from the first row's to the
    last's, one showing at a time (today's, or the nearest end) with ‹ ›
    buttons and the arrow keys (SITE_SCRIPT). Mirrors calendar() in
    render.js (parity)."""
    by_day = {}
    ordered = sorted(rows, key=_by_date_time)
    for g, _d in ordered:
        by_day.setdefault(g["date"], []).append(g)
    if not ordered:
        return ""
    first, last = ordered[0][1], ordered[-1][1]
    months = []
    y, mo = first["y"], first["mo"]
    while y * 12 + mo <= last["y"] * 12 + last["mo"]:
        months.append((y, mo))
        y, mo = (y + 1, 1) if mo == 12 else (y, mo + 1)
    now = re.match(r"(\d{4})-(\d{2})", _str(today))
    start = max(0, min(len(months) - 1, int(now.group(1)) * 12 + int(now.group(2)) - (first["y"] * 12 + first["mo"]))) if now else 0
    out = []
    for i, (y, mo) in enumerate(months):
        busy = False
        first_day = Date(y, mo, 1)
        lead = (first_day.weekday() + 1) % 7
        days = (Date(y + mo // 12, mo % 12 + 1, 1) - first_day).days
        cells = ['<div class="sb-cal-pad" aria-hidden="true"></div>'] * lead
        for day in range(1, days + 1):
            iso = f"{y:04d}-{mo:02d}-{day:02d}"
            items = "".join(
                f'<li class="{_kind_class(g).strip()}"'
                + (f' data-team="{esc(_str(g.get("team_id")) or "*")}"' if show_team else "")
                + ">"
                + (
                    f'<a class="sb-cal-link" href="#{esc(popup["dialog"](g))}" data-dialog="{esc(popup["dialog"](g))}">'
                    + (f'<span class="sb-cal-time">{esc(_clock(g.get("time")))}</span>' if _clock(g.get("time")) else "")
                    + (f'<span class="sb-cal-team">{esc(team_label(g))}</span>' if team_label(g) else "")
                    + popup["tag"](g)
                    + "</a>"
                    if popup
                    else f'<span class="sb-cal-time">{esc(_time_label(g))}</span> '
                    + esc((f"{team_label(g)}: " if show_team and team_label(g) else "") + _matchup(g))
                )
                + "</li>"
                for g in by_day.get(iso, [])
            )
            busy = busy or bool(items)
            weekday = WEEKDAYS[(lead + day - 1) % 7]
            cells.append(
                f'<div class="sb-cal-day{" sb-cal-busy" if items else ""}"><span class="sb-cal-date">'
                f'<span class="sb-cal-dow">{weekday} </span>{day}</span>'
                + (f'<ul class="sb-cal-items">{items}</ul>' if items else "")
                + "</div>"
            )
        head = "".join(f"<span>{d}</span>" for d in WEEKDAYS)
        out.append(
            f'<div class="sb-cal-month"{"" if i == start else " data-cal-hidden"}><div class="sb-cal-nav">'
            f'<button type="button" data-cal-go="-1" aria-label="Previous month"{" disabled" if i == 0 else ""}>‹</button>'
            f'<h3 class="sb-month">{LONG_MONTHS[mo - 1]} {y}</h3>'
            f'<button type="button" data-cal-go="1" aria-label="Next month"{" disabled" if i == len(months) - 1 else ""}>›</button></div>'
            f'<div class="sb-cal-head" aria-hidden="true">{head}</div><div class="sb-cal-grid">{"".join(cells)}</div>'
            + ("" if busy else '<p class="sb-cal-none">Nothing this month.</p>')
            + "</div>"
        )
    return '<div class="sb-cal" tabindex="0" aria-label="Calendar. Use the arrow keys to change the month.">' + "".join(out) + "</div>"


# Schedule "Days ahead": upcoming rows no later than today + N days.
SCHEDULE_DAYS = (7, 14, 30, 60, 90)

# Schedule paging: rows per page when "How many" is All.
SCHEDULE_PAGE_SIZE = 10


def add_days(iso, days):
    """iso + days as YYYY-MM-DD, or "" for a date that doesn't parse."""
    d = _parse_date(iso)
    if not d:
        return ""
    return (Date(d["y"], d["mo"], d["d"]) + timedelta(days=days)).isoformat()


def days_window(date_iso, today):
    """The smallest SCHEDULE_DAYS window an upcoming date falls in (0 past
    the largest), so the publish fingerprint changes when a row enters one."""
    for days in SCHEDULE_DAYS:
        end = add_days(today, days)
        if end and _str(date_iso) <= end:
            return days
    return 0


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
            return _team_name(teams.get(_str(g.get("team_id"))))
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
    days = int(p["days"]) if _str(p.get("days")) in {str(n) for n in SCHEDULE_DAYS} else 0
    cutoff = add_days(today, days) if days and show != "results" else ""
    if cutoff:
        rows = [(g, date) for g, date in rows if g["date"] <= cutoff]
    rows.sort(key=lambda row: row[0]["date"])
    if show == "results":
        rows.reverse()
    # Paging: every row, "How many" per page; otherwise "How many" is a cap.
    page_size = (limit or SCHEDULE_PAGE_SIZE) if p.get("paging") == "on" else 0
    if limit and not page_size:
        rows = rows[:limit]
    pages = (len(rows) + page_size - 1) // page_size if page_size else 0
    page_no = [i // page_size + 1 for i in range(len(rows))] if pages > 1 else None

    # The team filter appears when the block shows every team and more than
    # one is on it; without JavaScript every row just stays visible.
    show_team = not team
    present = {_str(g.get("team_id")) for g, _ in rows}
    filter_teams = sorted(
        (t for t in teams.values() if _str(t.get("team_id")) and _str(t.get("team_id")) in present),
        key=lambda t: _num(t.get("order")),
    )
    filter_html = _team_filter(filter_teams) if show_team and len(filter_teams) > 1 else ""

    empty = {"upcoming": "Nothing scheduled right now.", "results": "No results yet.", "all": "Nothing on the schedule yet."}[show]
    body = (
        _render_schedule(
            rows,
            layout,
            team_label,
            show_team,
            _places_by_id(ctx.get("locations")),
            lambda g: _photos_link(g, _albums_by_id(ctx.get("albums")), ctx.get("base_path"), "sb-game-link"),
            page_no,
        )
        if rows
        else f'<p class="sb-post-empty">{empty}</p>'
    )
    if page_no:
        back, forward = ("‹ Newer", "Older ›") if show == "results" else ("‹ Earlier", "Later ›")
        body = f'<div class="sb-paged">{body}</div>' + _pager(pages, page_size, back, forward)
    first = p.get("calendar") if p.get("calendar") in SCHEDULE_CALENDAR else ""
    if first and rows:
        def pane(view, html):
            return f'<div class="sb-view" data-view-pane="{view}"{"" if first == view else " data-view-hidden"}>{html}</div>'

        toggle = (
            '<div class="sb-view-toggle" role="group" aria-label="View">'
            + "".join(
                f'<button type="button" data-view="{view}" aria-pressed="{"true" if first == view else "false"}">{label}</button>'
                for view, label in (("list", "List"), ("calendar", "Calendar"))
            )
            + "</div>"
        )
        body = toggle + pane("list", body) + pane("calendar", _calendar(rows, team_label, show_team, ctx.get("today")))
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
    return _section(block, [], _block_heading(p) + filter_html + body + more)


# Roster (ctx["players"]): only the public fields below are read, a birth date
# only when marked public, height and weight only when the block opts in.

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


def _roster_teams(p):
    """A Roster block's teams, in order, each once (older blocks have one
    "team"). Mirrors rosterTeams in render.js."""
    ids = p["teams"] if isinstance(p.get("teams"), list) else [p.get("team")]
    out = []
    for team in (_str(i) for i in ids):
        if team and team not in out:
            out.append(team)
    return out


def _player_parts(x, show_size):
    """A player's photo (or their number, else initials, on a tint), number,
    and details line, shared by roster cards and the table's popups."""
    photo = _small_photo(x, "photo")
    if photo and photo != "#":
        image = f'<img class="sb-player-photo" src="{esc(photo)}" alt="" loading="lazy">'
    else:
        image = f'<div class="sb-player-photo sb-player-nophoto">{esc(x["number"] if _has_number(x) else _initials(_player_name(x)))}</div>'
    sizes = [_str(x.get("height")), _with_unit(x.get("weight"), ("", " lb"))] if show_size else []
    born = f"Born {_birth_date(x)}" if _birth_date(x) else ""
    meta = [part for part in [_str(x.get("position")), _with_unit(x.get("grade"), ("Grade ", "")), born, *sizes] if part]
    number = f'<p class="sb-player-number">#{esc(x["number"])}</p>' if _has_number(x) else ""
    meta_line = f'<p class="sb-player-meta">{esc(" · ".join(meta))}</p>' if meta else ""
    return image, number, meta_line


def _roster_body(players, layout, show_size, ids):
    """One team's players as a table or cards; in the table each name opens a
    popup (dialog ids start with `ids`). Mirrors rosterBody."""
    if not players:
        return '<p class="sb-post-empty">Roster coming soon.</p>'
    if layout == "cards":
        cards = []
        for x in players:
            image, number, meta = _player_parts(x, show_size)
            cards.append(
                f'<div class="sb-player">{image}<div class="sb-player-text">{number}<h3>{esc(_player_name(x))}</h3>'
                f'{meta}{_paragraphs(x.get("bio"))}</div></div>'
            )
        return f'<div class="sb-roster-grid">{"".join(cards)}</div>'
    # The Born column shows only when someone on the team has a public birth date.
    show_born = any(_birth_date(x) for x in players)
    head = (
        "<thead><tr><th>#</th><th>Name</th><th>Position</th><th>Grade</th>"
        + ("<th>Born</th>" if show_born else "")
        + ("<th>Height</th><th>Weight (lb)</th>" if show_size else "")
        + "</tr></thead>"
    )
    rows, dialogs = [], []
    for i, x in enumerate(players):
        dialog_id = esc(f"{ids}-{i}")
        rows.append(
            f'<tr><td class="sb-roster-number">{esc(x["number"]) if _has_number(x) else ""}</td>'
            f'<td><a class="sb-player-link" href="#{dialog_id}" data-dialog="{dialog_id}">{esc(_player_name(x))}</a></td>'
            f'<td>{esc(x.get("position"))}</td><td>{esc(x.get("grade"))}</td>'
            + (f"<td>{esc(_birth_date(x))}</td>" if show_born else "")
            + (f'<td>{esc(x.get("height"))}</td><td>{esc(x.get("weight"))}</td>' if show_size else "")
            + "</tr>"
        )
        image, number, meta = _player_parts(x, show_size)
        dialogs.append(
            f'<dialog class="sb-post-dialog sb-player-dialog" id="{dialog_id}" aria-labelledby="{dialog_id}-title"><div class="sb-dialog-inner">'
            '<button type="button" class="sb-dialog-close" data-close aria-label="Close">×</button>'
            f'<div class="sb-player-detail">{image}<div class="sb-player-text">{number}'
            f'<h2 id="{dialog_id}-title">{esc(_player_name(x))}</h2>{meta}{_paragraphs(x.get("bio"))}</div></div></div></dialog>'
        )
    return f'<div class="sb-table-wrap"><table class="sb-roster">{head}<tbody>{"".join(rows)}</tbody></table></div>{"".join(dialogs)}'



def _roster(block, p, ctx):
    """One or more teams' rosters, in the order picked. With two or more,
    each team's roster has its name above it."""
    layout = p.get("layout") if p.get("layout") in ROSTER_LAYOUTS else "table"
    show_size = p.get("size") == "show"
    teams = _roster_teams(p)
    if not teams:
        empty = _placeholder(ctx, "Choose the teams for this roster.")
        return _section(block, [], _block_heading(p) + empty) if empty else ""
    names = {_str(t.get("team_id")): _team_name(t) for t in _list(ctx.get("teams"))}

    def roster_of(team, i):
        players = _sort_roster([x for x in _list(ctx.get("players")) if _str(x.get("team_id")) == team and _player_name(x)])
        return _roster_body(players, layout, show_size, f"sb-dlg-{block['id']}-{i}")

    if len(teams) == 1:
        body = roster_of(teams[0], 0)
    else:
        parts = []
        for i, team in enumerate(teams):
            name = names.get(team) or ""
            title = f'<h3 class="sb-roster-team-name">{esc(name)}</h3>' if name else ""
            parts.append(f'<div class="sb-roster-team">{title}{roster_of(team, i)}</div>')
        body = "".join(parts)
    return _section(block, [], _block_heading(p) + body)


def _albums(block, p, ctx):
    """Every album with photos, newest first, each linking to its own page."""
    cards = _album_cards(p, ctx)
    body = f'<div class="sb-album-grid">{"".join(cards)}</div>' if cards else '<p class="sb-post-empty">No photo albums yet.</p>'
    return _section(block, [], _block_heading(p) + body)


def _album(block, p, ctx):
    """One album's photos: the page each album gets, or a block on any page."""
    album = _albums_by_id(ctx.get("albums")).get(_str(p.get("album")))
    if album is None:
        empty = _placeholder(ctx, "Choose a photo album that has photos.")
        return _section(block, [], empty) if empty else ""
    photos = "".join(_album_item(photo) for photo in _album_photos(album))
    return _section(block, [], _photo_head("album", p, ctx) + f'<div class="sb-album-photos">{photos}</div>')


# Custom HTML, filtered to safe markup: HTML_TAGS with only HTML_ATTRS (URLs
# via safe_url, numbers as digits); unknown tags dropped but their text kept;
# HTML_DROP tags dropped with their contents; stray end tags dropped, open
# ones closed. Mirrors sanitizeHtml exactly.
HTML_MAX = 20000
HTML_TAGS = {"p", "br", "hr", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "blockquote",
             "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "span", "div",
             "code", "pre", "figure", "figcaption"}
HTML_VOID = {"br", "hr", "img"}
HTML_DROP = {"script", "style", "iframe", "object", "embed", "template", "noscript", "textarea", "title", "svg", "math",
             "form", "select", "button", "head"}
HTML_ATTRS = {"a": ("href", "title"), "img": ("src", "alt", "width", "height", "title"), "td": ("colspan", "rowspan"),
              "th": ("colspan", "rowspan"), "ol": ("start",)}
HTML_URL_ATTRS = ("href", "src")
HTML_NUMBER_ATTRS = ("width", "height", "colspan", "rowspan", "start")
_WS = "[ \\t\\n\\r\\f]"
HTML_TAG = re.compile(
    r"<(/?)([a-zA-Z][a-zA-Z0-9]*)((?:" + _WS + r"+[^ \t\n\r\f/>\"'=]+(?:" + _WS + r"*=" + _WS
    + r"*(?:\"[^\"]*\"|'[^']*'|[^ \t\n\r\f\"'=<>`]+))?)*)" + _WS + r"*(/?)>"
)
HTML_ATTR = re.compile(
    r"([^ \t\n\r\f/>\"'=]+)(?:" + _WS + r"*=" + _WS + r"*(?:\"([^\"]*)\"|'([^']*)'|([^ \t\n\r\f\"'=<>`]+)))?"
)
HTML_ENTITY = re.compile(r"&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});)")
HTML_DIGITS = re.compile(r"[0-9]{1,4}")


def _html_text(text):
    """Text between tags: entities kept, a bare & or < > escaped."""
    return HTML_ENTITY.sub("&amp;", text).replace("<", "&lt;").replace(">", "&gt;")


def _html_attr_value(raw):
    """A few common entities decoded, so esc() doesn't double them (others
    stay as text, e.g. &#106;avascript: never becomes a scheme)."""
    return raw.replace("&quot;", '"').replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")


def _html_close(name):
    """</name, ASCII letters in either case (no Unicode case folding, which
    differs between Python and JS)."""
    return re.compile("</" + "".join(f"[{c}{c.upper()}]" if c.isalpha() else c for c in name))


def sanitize_html(source):
    source = _str(source)[:HTML_MAX]
    out, stack, i, n = [], [], 0, len(source)
    while i < n:
        lt = source.find("<", i)
        if lt == -1:
            out.append(_html_text(source[i:]))
            break
        out.append(_html_text(source[i:lt]))
        if source.startswith("<!--", lt):
            end = source.find("-->", lt + 4)
            i = n if end == -1 else end + 3
            continue
        if source.startswith("<!", lt) or source.startswith("<?", lt):
            end = source.find(">", lt)
            i = n if end == -1 else end + 1
            continue
        m = HTML_TAG.match(source, lt)
        if not m:
            out.append("&lt;")
            i = lt + 1
            continue
        i = m.end()
        closing, name = m.group(1) == "/", m.group(2).lower()
        if name in HTML_DROP:
            if not closing:
                end = _html_close(name).search(source, i)
                if end is None:
                    i = n
                else:
                    close = source.find(">", end.start())
                    i = n if close == -1 else close + 1
            continue
        if name not in HTML_TAGS:
            continue
        if closing:
            if name in stack:
                while stack:
                    top = stack.pop()
                    out.append(f"</{top}>")
                    if top == name:
                        break
            continue
        attrs = []
        allowed = HTML_ATTRS.get(name, ())
        seen = set()
        for a in HTML_ATTR.finditer(m.group(3)):
            key = a.group(1).lower()
            if key not in allowed or key in seen:
                continue
            seen.add(key)
            raw = a.group(2) if a.group(2) is not None else a.group(3) if a.group(3) is not None else a.group(4) or ""
            value = _html_attr_value(raw)
            if key in HTML_URL_ATTRS:
                value = safe_url(value)
                if not value:
                    continue
            elif key in HTML_NUMBER_ATTRS and not HTML_DIGITS.fullmatch(value):
                continue
            attrs.append(f' {key}="{esc(value)}"')
        if name == "img" and not any(a.startswith(' src="') for a in attrs):
            continue
        out.append(f"<{name}{''.join(attrs)}>")
        if name not in HTML_VOID:
            stack.append(name)
    while stack:
        out.append(f"</{stack.pop()}>")
    return "".join(out)


def _html(block, p, ctx):
    content = sanitize_html(p.get("html"))
    if re.fullmatch(r"[ \t\n\r\f]*", content):  # not .strip(): its whitespace differs from JS's trim()
        empty = _placeholder(ctx, "Add some HTML.")
        return _section(block, [], empty) if empty else ""
    return _section(block, [], f'<div class="sb-rich">{content}</div>')


# Video block: only the 11-character YouTube ID (from watch, youtu.be, shorts,
# live, embed links) and a start time are taken; the player URL is built here
# on youtube-nocookie.com, so a link can't embed anything else.
YOUTUBE_URL = re.compile(
    r"[ \t\n\r\f]*https?://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?(?:[^#]*&)?v=|embed/|shorts/|live/)"
    r"|youtube-nocookie\.com/embed/|youtu\.be/)([A-Za-z0-9_-]{11})(?:[?&#][^ \t\n\r\f]*)?[ \t\n\r\f]*"
)
YOUTUBE_START = re.compile(r"[?&#](?:t|start)=([0-9]{1,6})")
VIDEO_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"


def youtube_video(url):
    """(video ID, privacy-enhanced embed URL) for a YouTube link, or ("", "")."""
    url = _str(url)
    m = YOUTUBE_URL.fullmatch(url)
    if not m:
        return "", ""
    start = YOUTUBE_START.search(url)
    return m.group(1), f"https://www.youtube-nocookie.com/embed/{m.group(1)}" + (f"?start={int(start.group(1))}" if start else "")


def _video(block, p, ctx):
    video_id, src = youtube_video(p.get("url"))
    if not src:
        empty = _placeholder(ctx, "Paste a YouTube link.")
        return _section(block, [], _block_heading(p) + empty) if empty else ""
    title = _str(p.get("heading")) or "YouTube video"
    caption = f'<p class="sb-video-caption">{esc(p.get("caption"))}</p>' if _str(p.get("caption")) else ""
    # YouTube won't play in the origin-less preview frame, so the preview
    # shows the thumbnail.
    if ctx.get("preview"):
        player = (
            f'<div class="sb-video sb-video-preview"><img src="https://i.ytimg.com/vi/{video_id}/hqdefault.jpg" alt="">'
            '<span class="sb-video-play" aria-hidden="true"></span><span class="sb-video-note">Plays on the published site</span></div>'
        )
    else:
        player = (
            f'<div class="sb-video"><iframe src="{esc(src)}" title="{esc(title)}" loading="lazy" allow="{VIDEO_ALLOW}" '
            'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>'
        )
    return _section(block, [], _block_heading(p) + player + caption)


# Content block: heading (small h3, medium h2, large/xlarge h1), Markdown
# text, and button, all optional. Replaces hero / text / cta, which still
# render.
CONTENT_HEADING_SIZES = ("small", "large", "xlarge")


def _is_banner(p, ctx):
    """Content as a banner: the club's color, its sport drawn at the right,
    and its next game underneath. `banner` "on", or unset for a
    block with a heading that opens a page (ctx["opens"]: "home" or "page",
    smaller). The plain Background panel gives way to it; any other look of
    the club's own (another panel color, a photo, a title bar, a Small
    heading) doesn't. Mirrors isBanner."""
    if p.get("banner") == "off" or (p.get("layout_bg_on") is True and not _plain_panel(p)):
        return False
    opens = bool(ctx.get("opens"))
    if p.get("banner") == "on":
        return opens or p.get("layout_span") not in LAYOUT_SPANS
    return opens and p.get("heading_size") != "small" and bool(_str(p.get("heading")))


def _plain_panel(p):
    return p.get("layout_bg_kind") != "photo" and p.get("layout_bg_color") not in ("accent", "secondary", "custom") and not _bar_on(p)


def _banner_round(p):
    """As round as the block's Border settings (Slightly, Very; else
    site.css's). Mirrors bannerRound."""
    if p.get("layout_bg_on") is True and p.get("layout_rounded") is True and p.get("layout_radius") in ("small", "large"):
        return [f"sb-banner-r-{p['layout_radius']}"]
    return []


def _banner(block, p, classes, inner, ctx):
    """Its own spacing, and left-aligned unless the block's Text alignment
    says so. In a column (the row that opens a page), only its words: the
    row is the banner (_opening_row)."""
    align = [f'sb-lay-{p["content_align"]}'] if p.get("content_align") in ("center", "right") else []
    column = p.get("layout_span") in LAYOUT_SPANS
    small = ["sb-banner-page"] if ctx.get("opens") == "page" else []
    cls = " ".join(["sb-block", "sb-content"] + (["sb-banner-lead"] if column else ["sb-banner"] + small + _banner_round(p)) + classes + align)
    words = f'<div class="sb-inner"><div class="sb-content-body">{inner}</div></div>'
    body = words if column else f'<div class="sb-banner-main">{_sport_art(ctx.get("info"))}{words}</div>{_banner_game(p, ctx)}'
    return f'<section class="{cls}" data-block-id="{esc(block["id"])}">{body}</section>'


def _banner_game(p, ctx):
    return "" if p.get("next_game") == "off" or ctx.get("opens") == "page" else _next_game(ctx)


# Whether the row that opens a page can be its banner: one line of short
# blocks, not a main column and sidebar with more stacked under them.
BANNER_NEIGHBORS = ("content", "image", "photos", "sponsors", "video")


def _row_can_open(blocks):
    run = []
    for b in blocks:
        span = _obj(b.get("props")).get("layout_span")
        if span not in LAYOUT_SPANS:
            break
        run.append((_str(b.get("type")), span))
    used, line = 0, []
    for block_type, span in run:
        if used + SPAN_SIXTHS[span] > 6:
            break
        used += SPAN_SIXTHS[span]
        line.append((block_type, span))
    return all(t in BANNER_NEIGHBORS for t, _ in line) and not any(span == s for _, span in run[len(line):] for _, s in line)


def _opening_row(p, ctx):
    """(before, after) the row that opens a page with a banner's words in
    it. Mirrors openingRow."""
    small = (" sb-banner-page" if ctx.get("opens") == "page" else "") + "".join(f" {c}" for c in _banner_round(p))
    return (f'<div class="sb-banner sb-banner-row{small}"><div class="sb-banner-main">{_sport_art(ctx.get("info"))}\n',
            f"\n</div>{_banner_game(p, ctx)}</div>")


def _is_headed(block_type, p, ctx):
    """Another block with a heading that opens a page (not Home): the heading
    in the small banner, across the top of the block. Mirrors isHeaded."""
    return (ctx.get("opens") == "page" and block_type not in ("content", "hero", "html", "legal") and p.get("banner") != "off"
            and p.get("layout_span") not in LAYOUT_SPANS and p.get("heading_size") != "small"
            and bool(TRIM.sub("", _str(p.get("heading")))) and (p.get("layout_bg_on") is not True or _plain_panel(p)))


def _headed(html, p, ctx):
    if not html.startswith('<section class="sb-block '):
        return html
    at = html.index(">") + 1
    return (
        html[:at].replace("sb-block ", "sb-block sb-headed ", 1)
        + f'<div class="{" ".join(["sb-banner sb-banner-page"] + _banner_round(p))}"><div class="sb-banner-main">{_sport_art(ctx.get("info"))}<div class="sb-inner">'
        + _heading("h1" if p.get("heading_size") == "large" else "h2", p.get("heading")) + "</div></div></div>"
        + html[at:]
    )


def _next_game(ctx):
    today = _str(ctx.get("today"))
    rows = [(g, _parse_date(g.get("date"))) for g in _list(ctx.get("schedule"))]
    rows = sorted(((g, date) for g, date in rows if date and _is_game(g) and not schedule_past(g, today)), key=_by_date_time)
    if not rows:
        return ""
    g, date = rows[0]
    team = _team_name(next((t for t in _list(ctx.get("teams")) if _str(t.get("team_id")) == _str(g.get("team_id"))), None))
    when = " · ".join(part for part in (_day_label(date), _time_label(g)) if part)
    where = _game_location(g, _places_by_id(ctx.get("locations")))
    return (
        f'<div class="sb-next"><div class="sb-inner"><strong>Next game</strong><span class="sb-next-who">{esc((f"{team} " if team else "") + _matchup(g))}</span>'
        f'<span>{esc(when)}</span>{f"<span>{where}</span>" if where else ""}</div></div>'
    )


def _content(block, p, ctx):
    size = p.get("heading_size") if p.get("heading_size") in CONTENT_HEADING_SIZES else ""
    large = size in ("large", "xlarge")
    text = _markdown(p.get("text"))
    head = "" if _bar_on(p) else _heading("h1" if large else "h3" if size == "small" else "h2", p.get("heading"))
    rest = (
        (f'<div class="sb-content-text">{text}</div>' if text else "")
        # The "Show a button" toggle; blocks from before it show one when it has text.
        + (_button(p.get("buttonText"), p.get("buttonUrl")) if p.get("show_button") is not False else "")
    )
    inner = head + rest
    if not inner and not (_bar_on(p) and _str(p.get("heading"))):
        empty = _placeholder(ctx, "Add a heading or some text.")
        return _section(block, [], empty) if empty else ""
    classes = (["sb-content-large"] if large else []) + (["sb-content-xlarge"] if size == "xlarge" else [])
    if inner and _is_banner(p, ctx):
        return _banner(block, p, classes, inner, ctx)
    return _section(block, classes, f'<div class="sb-content-body">{inner}</div>' if inner else "")


def _drawn_as(block_type, p):
    """The type a block is drawn as (Photos, and an Image with a photo
    `source`, draw as an older block), so layout exceptions apply. Mirrors
    drawnAs."""
    if block_type not in ("photos", "image"):
        return block_type
    if block_type == "image" and _single_upload(p):
        return "image"
    return PHOTO_SOURCES.get(_str(p.get("source")), "gallery" if block_type == "photos" else block_type)


# Photo sources, drawn exactly as the older gallery / album / albums blocks.
PHOTO_SOURCES = {"upload": "gallery", "album": "album", "albums": "albums"}

# Images & Photos `display`: unset = show all (the grid, `tile_size` s/l), `fit`
# (a square grid whose rows come out even), `carousel` (moved by hand), `auto`
# (also moves on every 5 seconds, or `seconds`). Mirrors IMAGE_DISPLAYS.
IMAGE_DISPLAYS = ("fit", "carousel", "auto")
TILE_SIZES = ("s", "l")
IMAGE_CAROUSEL_MS = 5000


def _single_upload(p):
    """The one uploaded image of an Images block shown in full (unset
    display), drawn as the single picture. Mirrors singleUpload."""
    if _str(p.get("source")) != "upload" or p.get("display") in IMAGE_DISPLAYS:
        return None
    images = [item for item in _list(p.get("images")) if safe_url(item.get("src"))]
    return images[0] if len(images) == 1 else None


def _fit_columns(n, most):
    """Columns for a `fit` grid of n squares. Mirrors fitColumns."""
    if n <= 1:
        return 1
    least = min(most, n, math.ceil(math.sqrt(n)))
    best = min(most, n)
    for c in range(best, max(2, least) - 1, -1):
        if -(-n // c) * c - n < -(-n // best) * best - n:
            best = c
    return best


def _gallery_items(p):
    """An Images block's uploaded pictures, as the grid draws them."""
    return [
        f'<img src="{esc(safe_url(item.get("src")))}" alt="{esc(item.get("alt"))}" loading="lazy">'
        for item in _list(p.get("images"))
        if safe_url(item.get("src"))
    ]


def _album_item(photo):
    """One album photo or video: grids load the preview; a photo opens in
    full, a video plays in place. Mirrors albumItem."""
    src, thumb = esc(safe_url(photo.get("src"))), esc(_media_thumb(photo))
    caption = f"<figcaption>{esc(photo.get('caption'))}</figcaption>" if _str(photo.get("caption")) else ""
    if photo.get("type") == "video":
        poster = f' poster="{thumb}"' if thumb else ""
        return (
            f'<figure class="sb-album-photo sb-album-video"><video src="{src}"{poster} controls playsinline '
            f'preload="{"none" if thumb else "metadata"}"></video>{caption}</figure>'
        )
    return (
        f'<figure class="sb-album-photo"><a href="{src}" target="_blank" rel="noopener" data-lightbox>'
        f'<img src="{thumb}" alt="{esc(photo.get("caption"))}" loading="lazy"></a>{caption}</figure>'
    )


def _album_labels(album):
    return _post_extra({"extra": _label_pills({"kind": "album", "tags": album.get("tags")})})


def _album_cards(p, ctx):
    """Every album with photos (newest first, `limit` of them) as cards
    linking to each album's page. Mirrors albumCards."""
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
            + f'<div class="sb-album-text"><h3>{esc(_str(a.get("title")) or "Photos")}</h3>{_album_labels(a)}<p class="sb-post-meta">{esc(meta)}</p></div></a>'
        )
    return cards


def _photo_items(kind, p, ctx):
    """What an Images & Photos `display` shows. Mirrors photoItems."""
    if kind == "gallery":
        return _gallery_items(p)
    if kind == "albums":
        return _album_cards(p, ctx)
    album = _albums_by_id(ctx.get("albums")).get(_str(p.get("album")))
    return [_album_item(photo) for photo in _album_photos(album)] if album is not None else []


def _photo_head(kind, p, ctx):
    """The album's title, labels, date, and description, else the block's heading."""
    if kind != "album":
        return _block_heading(p)
    album = _albums_by_id(ctx.get("albums")).get(_str(p.get("album")))
    date = _format_date(album.get("date"))
    return (
        f'<h2>{esc(_str(album.get("title")) or "Photos")}</h2>'
        + _album_labels(album)
        + (f'<p class="sb-post-meta">{esc(date)}</p>' if date else "")
        + _paragraphs(album.get("description"))
    )


def _photo_display(display, items, p):
    """A `fit` grid or a carousel (`auto` every `seconds`) with the `arrows`
    (Scrolling) controls. Mirrors photoDisplay."""
    if display == "fit":
        return f'<div class="sb-photo-fit sb-fit-{_fit_columns(len(items), 6)} sb-fit-p{_fit_columns(len(items), 3)}">{"".join(items)}</div>'
    arrows = p.get("arrows") if isinstance(p.get("arrows"), str) else ""
    controls = CAROUSEL_CONTROLS.get(arrows, CAROUSEL_CONTROLS[""])
    return _carousel("sb-photo-carousel", "".join(items), _carousel_ms(p.get("seconds"), IMAGE_CAROUSEL_MS) if display == "auto" else 0, *controls)


# Images & Photos Scrolling (`arrows`): (‹ ›, dots). Mirrors CAROUSEL_CONTROLS.
CAROUSEL_CONTROLS = {"": (True, False), "off": (False, False), "dots": (False, True), "both": (True, True)}
# The Sponsors carousel's: unset = none, "on" = ‹ ›. Mirrors SPONSOR_CONTROLS.
SPONSOR_CONTROLS = {"": (False, False), "on": (True, False), "dots": (False, True), "both": (True, True)}
CAROUSEL_SECONDS = (2, 60)


def _carousel_ms(seconds, fallback):
    """A moving carousel's `seconds` per move, else `fallback` ms. Mirrors
    carouselMs."""
    s = seconds if isinstance(seconds, str) else ""
    n = int(s) if re.fullmatch(r"[0-9]{1,2}", s) else 0
    return n * 1000 if CAROUSEL_SECONDS[0] <= n <= CAROUSEL_SECONDS[1] else fallback


def _carousel(cls, items, ms, arrows, dots=False):
    """One row SITE_SCRIPT moves on every `ms` (0 = only by hand), with ‹ ›
    buttons when `arrows` and dots when `dots`. Mirrors carousel."""
    def go(direction, side, label, mark):
        if not arrows:
            return ""
        return f'<button type="button" class="sb-carousel-go sb-carousel-{side}" data-carousel-go="{direction}" aria-label="{label}">{mark}</button>'

    auto = f' data-carousel="{ms}"' if ms else ""
    dotted = " sb-carousel-dotted" if dots else ""
    return (f'<div class="sb-carousel {cls}{dotted}"{auto}>' + go(-1, "prev", "Previous", "‹")
            + f'<div class="sb-carousel-track">{items}</div>' + go(1, "next", "Next", "›")
            + ('<div class="sb-carousel-dots"></div>' if dots else "") + "</div>")


def _photos(block, p, ctx):
    kind = _drawn_as("photos", p)
    return RENDERERS[kind](dict(block, type=kind), p, ctx)


# Sponsors (ctx["sponsors"], ctx["sponsor_tiers"]): by tier in order (unknown
# tiers last, "Other sponsors"), one grid, or a Spotlight (random per visit
# via SITE_SCRIPT; the first without it).
SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"]
SPONSOR_LAYOUTS = ("tiers", "cards", "spotlight", "carousel")
# A Sponsors carousel moves on one sponsor every 15 seconds.
SPONSOR_CAROUSEL_MS = 15000
# What each sponsor card shows besides its logo (`show`); unset = all.
SPONSOR_SHOW = ("tier", "name", "kind", "message")
# How tall logos may be (`logo_size`, `sb-logo-*`); unset = small (96px).
SPONSOR_LOGO_SIZES = ("m", "l")


def _sponsor_show(p):
    return [x for x in p["show"] if x in SPONSOR_SHOW] if isinstance(p.get("show"), list) else list(SPONSOR_SHOW)


def sponsor_active(s, today):
    """A sponsor shows from its start_date through its end_date (either may
    be empty); a date that isn't a real one counts as empty."""
    start = _str(s.get("start_date")) if _parse_date(s.get("start_date")) else ""
    end = _str(s.get("end_date")) if _parse_date(s.get("end_date")) else ""
    return (not start or start <= today) and (not end or today <= end)


def _sponsor_levels(value):
    """A block's chosen levels (a list of names), or None for every level."""
    levels = [v for v in value if isinstance(v, str) and v] if isinstance(value, list) else []
    return levels or None


def _live_sponsors(ctx, levels=None):
    """Named sponsors showing today, in their order; only those at `levels`
    when given."""
    today = _str(ctx.get("today"))
    return sorted(
        (
            s
            for s in _list(ctx.get("sponsors"))
            if _str(s.get("name")) and sponsor_active(s, today) and (levels is None or _str(s.get("tier")) in levels)
        ),
        key=lambda s: (_num(s.get("order")), _str(s.get("name"))),
    )


def _spotlight(sponsors, show=SPONSOR_SHOW):
    """Every sponsor as a Spotlight card, the first shown: SITE_SCRIPT shows
    one at random on each visit."""
    cards = "".join(_sponsor_card(s, "sb-sponsor-spotlight", _str(s.get("tier")), i > 0, show) for i, s in enumerate(sponsors))
    return f'<div class="sb-spotlight" data-spotlight>{cards}'


def _sponsored_by(g, sponsors):
    """"Sponsored by" for an event linked to a sponsor showing today (its
    name links to its website when it has one); else ""."""
    sponsor = sponsors.get(_str(g.get("sponsor_id"))) if g.get("kind") == "event" and _str(g.get("sponsor_id")) else None
    if sponsor is None:
        return ""
    site = safe_url(sponsor.get("website"))
    name = f'<a href="{esc(site)}" rel="noopener">{esc(sponsor.get("name"))}</a>' if site and site != "#" else esc(sponsor.get("name"))
    return f'<p class="sb-post-sponsor">Sponsored by {name}</p>'


def _sponsor_card(s, cls, tier="", hidden=False, show=SPONSOR_SHOW):
    """`show` picks the card's level, name, description, and message. The logo links
    to the website when there is one (the name does when there's no logo)."""
    logo = safe_url(s.get("logo"))
    site = safe_url(s.get("website"))
    has_site = site and site != "#"
    image = f'<img class="sb-sponsor-logo" src="{esc(logo)}" alt="" loading="lazy">' if logo and logo != "#" else ""
    if image and has_site:
        label = _str(s.get("name")) or "Sponsor website"
        image = f'<a class="sb-sponsor-logo-link" href="{esc(site)}" rel="noopener" aria-label="{esc(label)}">{image}</a>'
    name = f'<a href="{esc(site)}" rel="noopener">{esc(s.get("name"))}</a>' if not image and has_site else esc(s.get("name"))
    message = _paragraphs(s.get("message")) if "message" in show else ""
    text = (
        (f'<span class="sb-sponsor-tier">{esc(tier)}</span>' if "tier" in show and tier else "")
        + (f"<h3>{name}</h3>" if "name" in show or not image else "")
        + (f'<p class="sb-sponsor-kind">{esc(s.get("kind"))}</p>' if "kind" in show and _str(s.get("kind")) else "")
        + (f'<div class="sb-sponsor-message">{message}</div>' if message else "")
    )
    return f'<div class="{cls}"{" hidden" if hidden else ""}>{image}' + (f'<div class="sb-sponsor-text">{text}</div>' if text else "") + "</div>"


# Payments block: Club Info's payment methods (normalized by the sites
# Lambda), all or one purpose. No money goes through us; each card says where
# to pay.
PAYMENT_KINDS = {"venmo": "Venmo", "paypal": "PayPal", "zelle": "Zelle", "cashapp": "Cash App", "check": "Check", "link": "Pay online"}
PAYMENT_PURPOSES = ("support", "donation")
PAYMENT_LAYOUTS = ("cards", "list")
PAYMENT_QR_KINDS = ("venmo", "paypal", "zelle", "cashapp")
PAYMENT_EXAMPLES = [
    {"kind": "venmo", "account": "YourClub", "note": "Put your player's name in the memo."},
    {"kind": "zelle", "account": "treasurer@yourclub.org"},
    {"kind": "check", "account": "Your Club Inc."},
    {"kind": "link", "label": "Donate by card", "url": "/"},
]
# Services with a standard link: only the name is stored and the link is built
# here, so it can't point elsewhere. (Zelle has none.)
PAYMENT_NAMES = {
    "venmo": (re.compile(r"@?([A-Za-z0-9_-]{5,30})"), "https://account.venmo.com/pay?recipients={}", "@{}"),
    "cashapp": (re.compile(r"[$]?([A-Za-z][A-Za-z0-9_]{0,19})"), "https://cash.app/${}", "${}"),
    "paypal": (re.compile(r"(?:paypal[.]me/)?([A-Za-z0-9]{1,20})"), "https://paypal.me/{}", "paypal.me/{}"),
}


def _payment_detail(m, info):
    kind, account = m["kind"], _str(m.get("account"))
    if kind in PAYMENT_NAMES:
        pattern, url, shown = PAYMENT_NAMES[kind]
        found = pattern.fullmatch(account)
        if not found:
            return ""
        name = found.group(1)
        return f'<a href="{esc(url.replace("{}", name))}" target="_blank" rel="noopener">{esc(shown.replace("{}", name))}</a>'
    if kind == "zelle":
        # Zelle's own link (the one its QR code opens), when the club gave it.
        url = safe_url(m.get("url"))
        link = f' <a href="{esc(url)}" target="_blank" rel="noopener">Open Zelle</a>' if url.startswith("https://") else ""
        return (f"Send to <strong>{esc(account)}</strong> with Zelle in your bank's app." if account else "") + link
    if kind == "check":
        # Checks go to the club's mailing address (Club Info).
        mail = _str(_obj(info).get("mailing_address"))
        return (f"Make checks payable to <strong>{esc(account)}</strong>" if account else "") + (
            f'</p><p class="sb-pay-account">Mail to:<br>{esc(mail).replace(chr(10), "<br>")}' if mail else ""
        )
    url = safe_url(m.get("url"))
    return f'<a href="{esc(url)}" target="_blank" rel="noopener">Pay online</a>' if url and url != "#" else ""


def _payment_card(m, info):
    kind = m["kind"]
    title = (_str(m.get("label")) if kind == "link" else "") or PAYMENT_KINDS[kind]
    detail = _payment_detail(m, info)
    # The app's QR code (an uploaded image), to scan with a phone.
    qr = safe_url(m.get("qr")) if kind in PAYMENT_QR_KINDS else ""
    return (
        f'<div class="sb-pay-method sb-pay-{kind}"><h3>{esc(title)}</h3>'
        + (f'<p class="sb-pay-account">{detail}</p>' if detail else "")
        + (f'<p class="sb-pay-note">{esc(m.get("note"))}</p>' if _str(m.get("note")) else "")
        + (f'<img class="sb-pay-qr" src="{esc(qr)}" alt="{PAYMENT_KINDS[kind]} QR code" loading="lazy">' if qr.startswith("https://") else "")
        + "</div>"
    )


def _payments(block, p, ctx):
    info = _obj(ctx.get("info"))
    purpose = p.get("purpose") if p.get("purpose") in PAYMENT_PURPOSES else ""
    layout = p.get("layout") if p.get("layout") in PAYMENT_LAYOUTS else "cards"
    methods = [
        m
        for m in _list(info.get("payments"))
        if _str(m.get("kind")) in PAYMENT_KINDS and (not purpose or (isinstance(m.get("purposes"), list) and purpose in m["purposes"]))
    ]
    # `online`: a button to give online (signed in: the club's sign-in link
    # + /give, with the purpose).
    sign_in = safe_url(ctx.get("sign_in_url")) if p.get("online") == "on" else ""
    give = ""
    if sign_in:
        url = f"{sign_in}/give" + (f"/{purpose}" if purpose else "")
        give = f'<p class="sb-pay-online">{_button(_str(p.get("buttonText")) or "Give online", url)}</p>'
    # Nothing to show: the editor preview draws dimmed examples so the
    # layout can be judged; published pages skip the block.
    example = not methods and not give
    if example:
        if not ctx.get("preview"):
            return ""
        methods = PAYMENT_EXAMPLES
    cards = "".join(_payment_card(m, info) for m in methods)
    cls = f"sb-pay sb-pay-{layout}" + (" sb-pay-example" if example else "")
    return _section(block, [], _block_heading(p) + (f'<div class="{cls}">{cards}</div>' if cards else "") + give)


# The club's store (Club Info `store`, items `on`): a Buy button each to the
# sign-in link + /store/<item_id>; buyers sign in and pay online.
STORE_LAYOUTS = ("cards", "list")
STORE_ITEM_ID = re.compile(r"[a-f0-9]{12}")


def _store_options(i):
    """"Sizes: YS, YM · Colors: Navy", or ""."""
    parts = []
    for label, key in (("Sizes", "sizes"), ("Colors", "colors")):
        value = i.get(key)
        names = [v for v in value if isinstance(v, str) and v] if isinstance(value, list) else []
        if names:
            parts.append(f"{label}: {', '.join(names)}")
    return f'<p class="sb-store-options">{esc(" · ".join(parts))}</p>' if parts else ""


def _store_item(i, sign_in, label):
    image = safe_url(i.get("image"))
    price = package_price(i.get("price_cents"))
    return (
        '<div class="sb-store-item">'
        + (f'<img class="sb-store-img" src="{esc(image)}" alt="" loading="lazy">' if image.startswith("https://") else "")
        + f"<h3>{esc(i.get('name'))}</h3>"
        + (f'<p class="sb-store-price">{price}</p>' if price else "")
        + (f'<p class="sb-store-desc">{esc(i.get("description"))}</p>' if _str(i.get("description")) else "")
        + _store_options(i)
        + (f'<p class="sb-store-buy">{_button(label, sign_in + "/store/" + i["item_id"])}</p>' if sign_in else "")
        + "</div>"
    )


def _store(block, p, ctx):
    items = [i for i in _list(_obj(ctx.get("info")).get("store"))
             if i.get("on") == "on" and sponsor_active(i, _str(ctx.get("today"))) and _str(i.get("name")) and STORE_ITEM_ID.fullmatch(_str(i.get("item_id")))]
    if not items:
        if not ctx.get("preview"):
            return ""
        return _section(block, [], _block_heading(p) + _placeholder(ctx, "No store items for sale. Add them in Transactions › Store."))
    layout = p.get("layout") if p.get("layout") in STORE_LAYOUTS else "cards"
    sign_in = safe_url(ctx.get("sign_in_url"))
    label = _str(p.get("buttonText")) or "Buy"
    cards = "".join(_store_item(i, sign_in, label) for i in items)
    note_html = _markdown(_str(p.get("note")))
    note = f'<div class="sb-store-note">{note_html}</div>' if note_html else ""
    return _section(block, [], _block_heading(p) + f'<div class="sb-store-items sb-store-{layout}">{cards}</div>{note}')


# Sponsor packages ("Become a sponsor"): the club's levels with details
# (ctx["sponsor_levels"]) that haven't ended on `today`: next season's are
# there to buy ahead (every level without a today), as cards or a list.
# `levels` limits which; `show` picks dates (the level's `period` and its
# start_date/end_date), price, description, benefits (unset = all). The dates
# show whatever `show` says on a level that hasn't started, or whose name is
# there twice: customers need to know which one they're buying. A button per
# package (`buttonText`/`buttonUrl`, tags filled, so mailto:{{club.email}}
# works); `note` Markdown under them. Nothing to show: the preview says so;
# published pages skip the block.
PACKAGE_LAYOUTS = ("cards", "list")
PACKAGE_SHOW = ("dates", "price", "description", "benefits")


def package_price(value):
    """Whole cents as "$1,500" or "$1,500.50"; "" unless a whole number
    0 or more."""
    if isinstance(value, bool) or not isinstance(value, (int, Decimal)) or value != int(value) or value < 0:
        return ""
    cents = int(value)
    dollars = f"{cents // 100:,}"
    return f"${dollars}.{cents % 100:02d}" if cents % 100 else f"${dollars}"


def club_levels(tiers, levels):
    """The club's levels in tier order (`sponsor_tiers`, else the defaults),
    each with its `sponsor_levels` details (every one of that name, for
    different dates), or just its name."""
    names = [t for t in tiers if isinstance(t, str) and t] if isinstance(tiers, list) else SPONSOR_TIERS
    details = {}
    for lv in _list(levels):
        name = _str(lv.get("name"))
        if name:
            details.setdefault(name, []).append(lv)
    return [lv for name in dict.fromkeys(names) for lv in details.get(name) or [{"name": name}]]


def offered_levels(levels, today):
    """Named levels that haven't ended on `today` (all when today is empty),
    in order. One that hasn't started is there to buy ahead."""
    def offered(lv):
        end = _str(lv.get("end_date")) if _parse_date(lv.get("end_date")) else ""
        return not today or not end or today <= end

    return [lv for lv in _list(levels) if _str(lv.get("name")) and offered(lv)]


def level_upcoming(level, today):
    start = _str(level.get("start_date")) if _parse_date(level.get("start_date")) else ""
    return bool(today and start and today < start)


def _package_when(level):
    """"2026-27 season · Sep 1, 2026 – Jun 30, 2027", from what it has."""
    start, end = _format_date(level.get("start_date")), _format_date(level.get("end_date"))
    dates = f"{start} – {end}" if start and end else f"From {start}" if start else f"Until {end}" if end else ""
    return " · ".join(x for x in (_str(level.get("period")), dates) if x)


# `online: "on"`: a Buy button on each level with a price, to the club's
# sign-in link + /sponsor/<level_id> (levels saved before ids get none).
LEVEL_ID = re.compile(r"[0-9a-f-]{36}")


def _package(level, show, buy="", label="Buy"):
    when = _package_when(level) if "dates" in show else ""
    price = package_price(level.get("price_cents")) if "price" in show else ""
    benefits = [b for b in level.get("benefits") if isinstance(b, str) and b] if isinstance(level.get("benefits"), list) else []
    description = _paragraphs(level.get("description")) if "description" in show else ""
    return (
        f'<div class="sb-package"><h3>{esc(level.get("name"))}</h3>'
        + (f'<p class="sb-package-when">{esc(when)}</p>' if when else "")
        + (f'<p class="sb-package-price">{esc(price)}</p>' if price else "")
        + (f'<div class="sb-package-desc">{description}</div>' if description else "")
        + ('<ul class="sb-package-benefits">' + "".join(f"<li>{esc(b)}</li>" for b in benefits) + "</ul>" if "benefits" in show and benefits else "")
        + (f'<p class="sb-package-buy">{_button(label, buy + "/sponsor/" + _str(level.get("level_id")))}</p>'
           if buy and package_price(level.get("price_cents")) and LEVEL_ID.fullmatch(_str(level.get("level_id"))) else "")
        + "</div>"
    )


def _packages(block, p, ctx):
    levels = offered_levels(club_levels(ctx.get("sponsor_tiers"), ctx.get("sponsor_levels")), _str(ctx.get("today")))
    chosen = _sponsor_levels(p.get("levels"))
    if chosen:
        levels = [lv for lv in levels if _str(lv.get("name")) in chosen]
    layout = p.get("layout") if p.get("layout") in PACKAGE_LAYOUTS else "cards"
    show = [x for x in p["show"] if x in PACKAGE_SHOW] if isinstance(p.get("show"), list) else list(PACKAGE_SHOW)
    if not levels:
        if not ctx.get("preview"):
            return ""
        return _section(block, [], _block_heading(p) + _placeholder(ctx, "No sponsor levels to offer. Check the levels and their dates under Sponsors."))
    note_html = _markdown(_str(p.get("note")))
    note = f'<div class="sb-package-note">{note_html}</div>' if note_html else ""
    names = [_str(lv.get("name")) for lv in levels]
    today = _str(ctx.get("today"))
    buy = safe_url(ctx.get("sign_in_url")) if p.get("online") == "on" else ""
    label = _str(p.get("buyText")) or "Buy"
    cards = "".join(_package(lv, ["dates", *show] if level_upcoming(lv, today) or names.count(_str(lv.get("name"))) > 1 else show, buy, label)
                    for lv in levels)
    # One button for the whole block, under the packages.
    cta = _button(p.get("buttonText"), p.get("buttonUrl"))
    cta = f'<div class="sb-packages-cta">{cta}</div>' if cta else ""
    return _section(block, [], _block_heading(p) + f'<div class="sb-packages sb-packages-{layout}">{cards}</div>{cta}{note}')


# Registration (`registration`): the club's programs (ctx["programs"],
# common.public_programs: open or closed, dates resolved) as cards or a
# list, each with its state on `today` (open / opens <date> / closed), and
# a Register button to the club's sign-in link (ctx["sign_in_url"]) plus
# "/register" while open: the editor opens Registration there, or the Join
# form for a family the club doesn't have yet. `include` "all" adds closed ones (unset: open and upcoming); `show`
# picks season, dates, price, divisions, summary, location (unset = all).
REGISTRATION_LAYOUTS = ("cards", "list")
REGISTRATION_SHOW = ("season", "dates", "price", "divisions", "summary", "location")


def program_state(program, today):
    """'open', 'upcoming' or 'closed' on `today`."""
    opens, closes = _str(program.get("opens")), _str(program.get("closes"))
    if program.get("status") != "open" or (closes and today and today > closes):
        return "closed"
    if opens and today and today < opens:
        return "upcoming"
    return "open"


def _program_price(fee, monthly, months):
    parts = []
    if package_price(fee) and fee:
        parts.append(f"{package_price(fee)} registration")
    if package_price(monthly) and monthly:
        times = f" for {months} months" if isinstance(months, (int, Decimal)) and not isinstance(months, bool) and months > 0 else ""
        parts.append(f"{package_price(monthly)}/month{times}")
    return " + ".join(parts)


def _program(program, state, show, register):
    when = {"open": "Registration open" + (f" until {_format_date(program.get('closes'))}" if _format_date(program.get("closes")) else ""),
            "upcoming": "Registration opens " + (_format_date(program.get("opens")) or "soon"),
            "closed": "Registration closed"}[state]
    meta = [_str(program.get(k)) for k, choice in (("season", "season"), ("location", "location"), ("schedule", "divisions"))
            if choice in show and _str(program.get(k))]
    price = _program_price(program.get("fee_cents"), program.get("monthly_cents"), program.get("months")) if "price" in show else ""
    divisions = []
    for d in _list(program.get("divisions")):
        own = _program_price(d.get("fee_cents"), d.get("monthly_cents"), program.get("months"))
        bits = [_str(d.get("name")), _str(d.get("schedule"))] + ([own] if "price" in show and own and own != price else [])
        text = " · ".join(b for b in bits if b)
        if text:
            divisions.append(f"<li>{esc(text)}</li>")
    summary = _paragraphs(program.get("summary")) if "summary" in show else ""
    cta = _button(register[0], register[1]) if state == "open" and register[1] else ""
    return (
        f'<div class="sb-program sb-program-{state}"><h3>{esc(program.get("name"))}</h3>'
        + (f'<p class="sb-program-meta">{esc(" · ".join(meta))}</p>' if meta else "")
        + (f'<p class="sb-program-when">{esc(when)}</p>' if "dates" in show else "")
        + (f'<p class="sb-program-price">{esc(price)}</p>' if price else "")
        + (f'<div class="sb-program-summary">{summary}</div>' if summary else "")
        + ('<ul class="sb-program-divisions">' + "".join(divisions) + "</ul>" if "divisions" in show and divisions else "")
        + (f'<p class="sb-program-cta">{cta}</p>' if cta else "")
        + "</div>"
    )


def _registration(block, p, ctx):
    today = _str(ctx.get("today"))
    everything = p.get("include") == "all"
    rows = []
    for program in _list(ctx.get("programs")):
        state = program_state(program, today)
        if _str(program.get("name")) and (everything or state != "closed"):
            rows.append((program, state))
    layout = p.get("layout") if p.get("layout") in REGISTRATION_LAYOUTS else "cards"
    show = [x for x in p["show"] if x in REGISTRATION_SHOW] if isinstance(p.get("show"), list) else list(REGISTRATION_SHOW)
    if not rows:
        if not ctx.get("preview"):
            return ""
        return _section(block, [], _block_heading(p) + _placeholder(ctx, "No programs open for registration. Set a program to Open in Registration."))
    label = _str(p.get("buttonText")) or "Register"
    sign_in = safe_url(ctx.get("sign_in_url"))
    register = (label, f"{sign_in}/register" if sign_in else "")
    cards = "".join(_program(program, state, show, register) for program, state in rows)
    note_html = _markdown(_str(p.get("note")))
    note = f'<div class="sb-program-note">{note_html}</div>' if note_html else ""
    return _section(block, [], _block_heading(p) + f'<div class="sb-programs sb-programs-{layout}">{cards}</div>{note}')


def _sponsors(block, p, ctx):
    tiers = [t for t in ctx["sponsor_tiers"] if isinstance(t, str) and t] if isinstance(ctx.get("sponsor_tiers"), list) else SPONSOR_TIERS
    # `levels`: only sponsors at these levels (every level when empty).
    levels = _sponsor_levels(p.get("levels"))
    sponsors = _live_sponsors(ctx, levels)
    layout = p.get("layout") if p.get("layout") in SPONSOR_LAYOUTS else "tiers"
    if levels:
        tiers = [t for t in tiers if t in levels]
    show = _sponsor_show(p)
    # The text under the sponsors (`thanks`, Markdown, tags filled); blocks
    # from before it say thanks under a Spotlight only.
    name = _str((ctx.get("tags") or {}).get("name"))
    if isinstance(p.get("thanks"), str):
        thanks_text = p["thanks"]
    else:
        thanks_text = f"Thank you for supporting {name}." if layout == "spotlight" and name else ""
    thanks_html = _markdown(thanks_text)
    thanks = f'<div class="sb-sponsor-thanks">{thanks_html}</div>' if thanks_html else ""
    classes = [f"sb-logo-{p['logo_size']}"] if p.get("logo_size") in SPONSOR_LOGO_SIZES else []
    if not sponsors:
        body = '<p class="sb-post-empty">No sponsors listed yet.</p>'
    elif layout == "spotlight":
        more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if _str(p.get("moreText")) else ""
        body = f"{_spotlight(sponsors, show)}{thanks}</div>{more}"
    elif layout == "carousel":
        # One row of cards that SITE_SCRIPT moves along, with the Scrolling
        # (`arrows`) controls. Mirrors sponsors.
        cards = "".join(_sponsor_card(s, "sb-sponsor", _str(s.get("tier")), False, show) for s in sponsors)
        controls = SPONSOR_CONTROLS.get(_str(p.get("arrows")), SPONSOR_CONTROLS[""])
        body = _carousel("sb-sponsor-carousel", cards, _carousel_ms(p.get("seconds"), SPONSOR_CAROUSEL_MS), *controls) + thanks
    elif layout == "cards":
        # One grid of cards, each with its level; no level headings.
        body = '<div class="sb-sponsor-grid">' + "".join(_sponsor_card(s, "sb-sponsor", _str(s.get("tier")), False, show) for s in sponsors) + "</div>" + thanks
    else:
        groups = [(tier, [s for s in sponsors if _str(s.get("tier")) == tier]) for tier in tiers]
        groups.append(("Other sponsors", [s for s in sponsors if _str(s.get("tier")) not in tiers]))
        body = "".join(
            f'<h3 class="sb-sponsor-group">{esc(tier)}</h3><div class="sb-sponsor-grid">'
            + "".join(_sponsor_card(s, "sb-sponsor", "", False, show) for s in group)
            + "</div>"
            for tier, group in groups
            if group
        ) + thanks
    return _section(block, classes, _block_heading(p) + body)


# Schedule & News (`feed`): games, results, practices, events, and current
# stories, picked by `types`, in six layouts.
FEED_TYPES = ("games", "results", "practices", "events", "news")
# Leading and trailing ASCII whitespace (JS's trim() would take more).
TRIM = re.compile(r"^[ \t\n\r\f]+|[ \t\n\r\f]+\Z")


def _team_name(t):
    """"Black (14U)": a team's name and its division, wherever the website
    names a team (as the editor's teamLabel does)."""
    t = _obj(t)
    division = TRIM.sub("", _str(t.get("division")))
    return f'{_str(t.get("name"))} ({division})' if division else _str(t.get("name"))


# Team filter: buttons, or a drop-down past TEAM_BUTTONS_MAX teams. Hidden
# without SITE_SCRIPT (every row shows).
TEAM_BUTTONS_MAX = 3


def _team_filter(teams):
    if len(teams) > TEAM_BUTTONS_MAX:
        return (
            '<div class="sb-team-filter sb-team-filter-select"><label><span>Team</span>'
            '<select class="sb-team-select" aria-label="Show one team"><option value="">All teams</option>'
            + "".join(f'<option value="{esc(t.get("team_id"))}">{esc(_team_name(t) or "Team")}</option>' for t in teams)
            + "</select></label></div>"
        )
    return (
        '<div class="sb-team-filter" role="group" aria-label="Show one team">'
        '<button type="button" data-filter="" aria-pressed="true">All teams</button>'
        + "".join(
            f'<button type="button" data-filter="{esc(t.get("team_id"))}" aria-pressed="false">{esc(_team_name(t) or "Team")}</button>'
            for t in teams
        )
        + "</div>"
    )
FEED_DEFAULT_TYPES = ["games", "events", "news"]
FEED_LAYOUTS = ("list", "cards", "featured", "compact", "table", "calendar")


def upcoming_first(items):
    """items ({date, upcoming}): upcoming first, soonest first (one under way
    first), then past, newest first; undated last in their group; ties keep
    input order. Mirrors upcomingFirst."""

    def key(it):
        d = _parse_date(it["date"])
        if not d:
            return 10**9
        n = Date(d["y"], d["mo"], d["d"]).toordinal()
        return n if it["upcoming"] else -n

    keyed = sorted((0 if it["upcoming"] else 1, key(it), i) for i, it in enumerate(items))
    return [items[k[2]] for k in keyed]


def _feed(block, p, ctx):
    """Schedule & News for one team or all (club-wide events and stories
    always show). Table and Calendar go by date (newest first when only
    past items show); all but the calendar page."""
    layout = p.get("layout") if p.get("layout") in FEED_LAYOUTS else "cards"
    types = [t for t in FEED_TYPES if t in p["types"]] if isinstance(p.get("types"), list) else FEED_DEFAULT_TYPES
    today = _str(ctx.get("today"))
    team = _str(p.get("team"))
    teams = {}
    for t in _list(ctx.get("teams")):
        teams[_str(t.get("team_id"))] = t

    def team_label(g):
        if _str(g.get("team_id")):
            return _team_name(teams.get(_str(g.get("team_id"))))
        return "All teams" if g.get("kind") == "event" else ""

    limit = int(p["limit"]) if NEWS_LIMIT.fullmatch(_str(p.get("limit"))) else 0
    days = int(p["days"]) if _str(p.get("days")) in {str(n) for n in SCHEDULE_DAYS} else 0
    cutoff = add_days(today, days) if days else ""

    def kind_of(g):
        past = schedule_past(g, today)
        if g.get("kind") == "practice":
            return "" if past else "practices"
        if g.get("kind") == "event":
            return "" if past else "events"
        return "results" if past else "games"

    rows = [(g, _parse_date(g.get("date"))) for g in _list(ctx.get("schedule"))]
    rows = [
        (g, date)
        for g, date in rows
        if date and (not team or _str(g.get("team_id")) == team or (g.get("kind") == "event" and not _str(g.get("team_id"))))
    ]
    rows = [(g, date) for g, date in rows if kind_of(g) in types and (not cutoff or kind_of(g) == "results" or g["date"] <= cutoff)]
    rows.sort(key=_by_date_time)
    stories = _current_posts(ctx.get("news"), [], today, ctx.get("locations"))[1] if "news" in types else []
    upcoming_types = any(t in ("games", "practices", "events") for t in types)

    # The team filter: a block for every team with more than one on it.
    show_team = not team
    filter_on = show_team and p.get("team_filter") != "off"
    present = {_str(g.get("team_id")) for g, _ in rows}
    filter_teams = sorted(
        (t for t in teams.values() if _str(t.get("team_id")) and _str(t.get("team_id")) in present),
        key=lambda t: _num(t.get("order")),
    )
    filter_html = _team_filter(filter_teams) if filter_on and len(filter_teams) > 1 else ""

    albums = _albums_by_id(ctx.get("albums"))
    places = _places_by_id(ctx.get("locations"))
    # Sponsors showing today, for "Sponsored by" in a sponsor's event popup.
    sponsors = {_str(s.get("sponsor_id")): s for s in _live_sponsors(ctx)}
    # Table and Calendar: stories as rows of their own kind.
    story_rows = [
        ({"kind": "news", "game_id": post.get("post_id"), "title": post.get("title"), "date": post.get("date"), "details": post.get("body"),
          "album_id": post.get("album_id"), "tags": post.get("tags")}, _parse_date(post.get("date")))
        for post in stories
    ]
    dated = sorted(rows + [row for row in story_rows if row[1]], key=_by_date_time)
    if not upcoming_types:
        dated.reverse()
    # Games, practices, and events as posts beside the stories.
    def to_post(g):
        label = team_label(g)
        if g.get("kind") == "event":
            tag = ""
        elif g.get("kind") == "practice":
            tag = "Practice"
        else:
            tag = "Result" if schedule_past(g, today) else {"home": "Home", "away": "Away"}.get(_str(g.get("home_away")), "Game")
        return {
            "tag_kind": "game" if tag in ("Home", "Away") else tag.lower(),
            "post_id": g.get("game_id"),
            "kind": "event" if g.get("kind") == "event" else "",
            "tag": tag,
            "title": (f"{label}: " if show_team and label else "") + _matchup(g),
            "date": g.get("date"),
            "end_date": g.get("end_date") if _event_end(g) else "",
            "time": _time_label(g),
            "location": _place(g, places)[0],
            "body": g.get("details") if g.get("kind") == "event" else g.get("notes"),
            "link": g.get("link") if g.get("kind") == "event" else "",
            "image": "",
            "album_id": g.get("album_id"),
            "extra": _label_pills(g) + _game_result(g),
            # For the popup: the place with its map link, and the team when
            # the title omits it (one-team block).
            "place_html": _game_location(g, places),
            "team": "" if show_team else label,
            "sponsor_html": _sponsored_by(g, sponsors),
        }

    # The calendar: each item is its start time, team, and tag, and opens a
    # popup with everything (rendered after the calendar).
    story_by_id = {_str(post.get("post_id")): post for post in stories}

    def as_post(g):
        if g.get("kind") == "news":
            return dict(_obj(story_by_id.get(_str(g.get("game_id")))), tag="News", tag_kind="news")
        return to_post(g)

    def cal_dialog(g):
        return f"sb-dlg-{block['id']}-cal-{_str(g.get('game_id'))}"

    def calendar_view():
        return _calendar(dated, team_label, show_team, ctx.get("today"), {"dialog": cal_dialog, "tag": lambda g: _post_tag(as_post(g))}) + "".join(
            _post_dialog(as_post(g), cal_dialog(g), albums, ctx.get("base_path")) for g, _ in dated
        )

    empty = '<p class="sb-post-empty">Nothing to show right now.</p>'
    if layout == "calendar":
        body = calendar_view() if dated else empty
    elif layout == "table":
        # Upcoming rows first, soonest first, then past ones, newest first.
        ordered = [
            it["row"]
            for it in upcoming_first(
                [{"row": row, "date": row[0]["date"], "upcoming": row[0].get("kind") != "news" and not schedule_past(row[0], today)} for row in dated]
            )
        ]
        page_size = limit or SCHEDULE_PAGE_SIZE
        pages = (len(ordered) + page_size - 1) // page_size
        page_no = [i // page_size + 1 for i in range(len(ordered))] if pages > 1 else None
        body = (
            _render_schedule(ordered, "table", team_label, show_team, places,
                             lambda g: _photos_link(g, albums, ctx.get("base_path"), "sb-game-link"), page_no)
            if ordered
            else empty
        )
        if page_no:
            body = f'<div class="sb-paged">{body}</div>' + _pager(pages, page_size, "‹ Previous", "Next ›")
    else:
        items = upcoming_first(
            [{"post": to_post(g), "date": g["date"], "upcoming": kind_of(g) != "results", "team": _str(g.get("team_id")) or "*"}
             for g, _ in rows]
            + [{"post": dict(post, tag="News", tag_kind="news"), "date": _str(post.get("date")), "upcoming": False, "team": "*"}
               for post in stories]
        )
        posts = [it["post"] for it in items]
        page_size = limit or NEWS_PAGE_SIZE
        pages = (len(posts) + page_size - 1) // page_size
        index = {id(post): i for i, post in enumerate(posts)}

        def attrs(post):
            i = index[id(post)]
            return (f' data-team="{esc(items[i]["team"])}"' if filter_on else "") + (_page_attr(i // page_size + 1) if pages > 1 else "")

        def dialog(post):
            return f"sb-dlg-{block['id']}-{_str(post.get('post_id'))}"

        def photos(post):
            return _photos_link(post, albums, ctx.get("base_path"), "sb-post-photos")

        body = (
            f'<div class="sb-posts sb-posts-{layout}">{_render_posts(posts, layout, p.get("moreUrl"), photos, dialog, attrs, _sport_art(ctx.get("info")))}</div>'
            + _pager(pages, page_size, "‹ Previous", "Next ›")
            + "".join(_post_dialog(post, dialog(post), albums, ctx.get("base_path")) for post in posts)
            if posts
            else empty
        )
    # A List / Calendar switch beside the list layouts (`calendar`: which first).
    first = p.get("calendar") if layout != "calendar" and p.get("calendar") in SCHEDULE_CALENDAR else ""
    if first and dated:
        def pane(view, html):
            return f'<div class="sb-view" data-view-pane="{view}"{"" if first == view else " data-view-hidden"}>{html}</div>'

        toggle = (
            '<div class="sb-view-toggle" role="group" aria-label="View">'
            + "".join(
                f'<button type="button" data-view="{view}" aria-pressed="{"true" if first == view else "false"}">{label}</button>'
                for view, label in (("list", "List"), ("calendar", "Calendar"))
            )
            + "</div>"
        )
        body = toggle + pane("list", body) + pane("calendar", calendar_view())
    # The "Show a button" switch; blocks from before it show one when it has text.
    shows = p.get("show_button") is not False and _str(p.get("moreText"))
    more = f'<p class="sb-post-more">{_button(p.get("moreText"), p.get("moreUrl"))}</p>' if shows else ""
    return _section(block, [], _block_heading(p) + filter_html + body + more)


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
    "feed": _feed,
    "roster": _roster,
    "albums": _albums,
    "album": _album,
    "html": _html,
    "video": _video,
    "staff": _staff,
    "photos": _photos,
    "content": _content,
    "sponsors": _sponsors,
    "packages": _packages,
    "registration": _registration,
    "payments": _payments,
    "store": _store,
}


# {{club.*}} tags: filled from Club Info and the name before escaping and URL
# checks, so they can't bypass either. Unknown tags stay as typed.
CLUB_TAG = re.compile(r"\{\{\s*club\.([a-z_]+)\s*\}\}")
CLUB_INFO_KEYS = ("email", "phone", "street_address", "mailing_address", "website", "instagram", "x", "facebook", "tiktok", "youtube", "threads", "terms")
# Legal pages, each published at legal/<key>/ (legal_pages) and linked from
# the footer. Not tags. Terms: Markdown in Club Info (when set). The privacy
# and cookie policies are the platform's own (PRIVACY_POLICY, COOKIE_POLICY),
# on every site.
LEGAL_LINKS = (("privacy", "Privacy policy"), ("terms", "Terms"), ("cookies", "Cookie policy"))
LEGAL_KEYS = tuple(key for key, _label in LEGAL_LINKS)
NOT_BLANK = re.compile(r"[^ \t\n\r\f]")

# Team Manager's privacy policy, the same on every site (Markdown), with the
# club's contact details added (privacy_policy). Mirrors PRIVACY_POLICY in
# render.js. Have counsel review changes (docs/legal.md).
PRIVACY_POLICY = "Last updated: December 29, 2026\n\nThis site is built and hosted with Team Manager, a platform for youth sports clubs. This policy explains what information is collected through this site and the club's member portal, how it is used, and the choices you have. Team Manager writes and keeps it up to date, and it is the same on every club's site.\n\n# The short version\n\nThe club decides what it collects about its members and uses it to run the club. Team Manager hosts the site and the portal for the club. Neither sells your information or shares it with advertisers.\n\n# What is collected\n\n- **Accounts.** Signing in to the member portal needs an account: an email address and a password, or a Google sign-in.\n- **Family and player details** entered by a parent or the club: names, birth dates, contact details, teams, and roster details such as number and position.\n- **Photos and documents.** Player, staff and club photos, and documents (such as forms) added for a player or family.\n- **Messages and sign-ups** in the portal: team messages, announcements and volunteer sign-ups.\n- **Registrations and payments**: the programs a child is registered for, signed waivers, answers to the club's questions, charges and payments. Card details are handled by a payment provider; only the last four digits of a card are kept.\n- **Email and text choices**, including any agreement to receive texts.\n- **Activity records**: who changed what, and when documents were viewed or changed, to keep information safe.\n- **Visits to this site.** The hosting service records each page request: the page, the time, the browser, and the internet address it came from. These records are only counted into visit totals for the club and Team Manager, then deleted.\n\n# Children's information\n\nInformation about children is entered by their parents or guardians, or by the club. A child under 13 can sign in only after a parent allows it. A child's birth date, email, phone and documents never appear on the public site and are never shown to other families. The roster details and photos the club chooses to publish (such as name, number, position and photo) do appear on the public site.\n\n# How it is used\n\n- To run the club: teams, schedules, registration, billing, volunteering and messages between coaches and families.\n- To show the club's public site: the teams, rosters, schedules, news, staff and sponsors the club publishes.\n- To send account emails (such as invitations, registration updates and receipts), and club updates or texts you agreed to receive.\n\nIt is never used for advertising.\n\n# Who can see it\n\n- **Club staff** see what their role needs: for example, a coach sees the rosters and family contacts of their own teams.\n- **Other families** on a team see only the contacts shared with the team, never hidden contacts or private player details.\n- **Service providers** that run the platform (hosting, email, text messages, payments) use it only to provide those services.\n- It may be disclosed when the law requires it.\n\n# Cookies and analytics\n\nThe Cookie policy, linked at the foot of every page, explains what is stored on your device and lists any visitor analytics the club has turned on.\n\n# Your choices\n\n- Update your own contact details and email and text choices in the club's member portal.\n- Stop club update emails with the unsubscribe link in any of them, and texts by replying STOP.\n- Ask the club to correct or delete your family's information.\n\n# How long it is kept\n\nInformation is kept while the club uses Team Manager. Team messages are deleted 90 days after the team's season ends. Deleted documents, and earlier versions of replaced ones, are kept for 30 days, then erased. Records of visits to this site are deleted after 30 days. When a club leaves Team Manager its information is deleted, except a record of who deleted it.\n\n# Security\n\nInformation travels over encrypted connections. Documents are stored privately and opened only through short-lived links, for people allowed to see them.\n\n# Changes and questions\n\nTeam Manager may update this policy as the platform changes; the latest version is always on this page. For questions about your information, or to correct or delete it, contact the club."

# Team Manager's cookie policy, the same on every site (Markdown). Mirrors
# COOKIE_POLICY in render.js.
COOKIE_POLICY = "Last updated: December 19, 2026\n\nThis site is built and hosted with Team Manager. This policy explains how cookies and similar technologies are used when you visit it. Team Manager writes and keeps it up to date, and it is the same on every club's site.\n\n# The short version\n\nThis site does not use cookies for advertising, tracking, or analytics, and it does not sell or share your information with advertisers.\n\n# What this site stores on your device\n\n- **Nothing by itself.** The pages you read here do not set cookies or save anything in your browser's storage.\n- **Signing in.** The Sign in link opens Team Manager's sign-in page, a separate site. Signing in there uses cookies that are strictly necessary to keep you signed in and protect your account, never for tracking. After you sign in, your session is kept only until you close that browser tab.\n\n# Content from other services\n\nSome parts of a page come from other services, which follow their own policies:\n\n- **Fonts** load from Google Fonts. Google receives your device's IP address to deliver them but does not set cookies for this.\n- **YouTube videos** use YouTube's privacy-enhanced mode (youtube-nocookie.com): nothing is stored until you play a video. Once you do, YouTube may store information on your device under its own policy.\n- **Links** to other sites (social media, payment services such as Venmo or PayPal, team stores, registration) take you to those sites, which use their own cookies.\n\n# Your choices\n\nThis site sets no optional cookies, so there is nothing to turn on or off here. You can block or delete cookies in your browser's settings at any time; blocking them on the sign-in page will stop you from signing in.\n\n# Changes and questions\n\nTeam Manager may update this policy as the platform changes; the latest version is always on this page. For questions about this club's site, contact the club using the details on its site."


def analytics_ids(info):
    """Visitor analytics a club turned on in Club Info (published pages only,
    never the preview): a Google Analytics measurement ID and a Meta Pixel
    ID, each a strict pattern so nothing typed reaches a script but an ID.
    Mirrors analyticsIds."""
    i = _obj(info)
    ga, pixel = _str(i.get("analytics_ga")), _str(i.get("analytics_pixel"))
    return {"ga": ga if GA_ID.fullmatch(ga) else "", "pixel": pixel if PIXEL_ID.fullmatch(pixel) else ""}


def _analytics_tags(info):
    ids = analytics_ids(info)
    ga, pixel = ids["ga"], ids["pixel"]
    out = []
    if ga:
        out.append(f'<script async src="https://www.googletagmanager.com/gtag/js?id={ga}"></script>')
        out.append('<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());'
                   f'gtag("config","{ga}");</script>')
    if pixel:
        out.append(
            '<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};'
            'if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;'
            's=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");'
            f'fbq("init","{pixel}");fbq("track","PageView");</script>'
        )
    return "".join(out)


def cookie_policy(info):
    """The cookie policy, saying which analytics the club turned on. Mirrors
    cookiePolicy."""
    ids = analytics_ids(info)
    if not ids["ga"] and not ids["pixel"]:
        return COOKIE_POLICY
    tools = "\n".join(line for line in ("- **Google Analytics** (Google): counts visits and the pages viewed. Google's privacy policy: policies.google.com/privacy." if ids["ga"] else "", "- **Meta Pixel** (Meta): measures visits, and the club may use it for Facebook and Instagram ads. Meta's privacy policy: facebook.com/privacy/policy." if ids["pixel"] else "") if line)
    return (COOKIE_POLICY.replace('This site does not use cookies for advertising, tracking, or analytics, and it does not sell or share your information with advertisers.', 'This club has turned on visitor analytics (listed below), which use cookies to count visits and see how the site is used. Team Manager itself does not sell or share your information with advertisers.', 1)
            .replace("- **Nothing by itself.** The pages you read here do not set cookies or save anything in your browser's storage.", '- **Analytics.** The tools listed under Analytics set cookies to count visits and see which pages are read.', 1)
            .replace('This site sets no optional cookies, so there is nothing to turn on or off here.', "You can block analytics cookies in your browser's settings, or with Google's opt-out add-on (tools.google.com/dlpage/gaoptout) for Google Analytics and your Facebook ad settings for the Meta Pixel.", 1)
            .replace("# Your choices", "# Analytics\n\n" + tools + "\n\n# Your choices", 1))


def _one_line(value):
    """A Club Info text on one line: its lines trimmed of spaces and tabs,
    blank ones dropped, joined with commas. Mirrors oneLine."""
    lines = (re.sub(r"^[ \t]+|[ \t]+$", "", line) for line in re.split(r"\r\n|\r|\n", _str(value)))
    return ", ".join(line for line in lines if line)


def privacy_policy(info):
    """The privacy policy, ending with the club's email and mailing address
    (else street address) when Club Info has them. Mirrors privacyPolicy."""
    info = _obj(info)
    contacts = []
    if _one_line(info.get("email")):
        contacts.append("- **Email:** " + _one_line(info.get("email")))
    address = _one_line(info.get("mailing_address")) or _one_line(info.get("street_address"))
    if address:
        contacts.append("- **Mail:** " + address)
    return PRIVACY_POLICY + ("\n\n" + "\n".join(contacts) if contacts else "")


def _legal_text(info, key):
    if key == "cookies":
        return cookie_policy(info)
    if key == "privacy":
        return privacy_policy(info)
    return _str(_obj(info).get(key))


def _has_legal(info, key):
    return bool(NOT_BLANK.search(_legal_text(info, key)))


def legal_pages(info):
    """The page each legal text gets, at legal/<key>/ (page paths are one
    segment, so no club page can collide). Not in the nav."""
    return [
        {
            "page_id": f"legal-{key}",
            "title": label,
            "path": f"legal/{key}",
            "showInNav": False,
            "blocks": [{"id": f"legal-{key}", "type": "legal", "props": {"key": key}}],
        }
        for key, label in LEGAL_LINKS
        if _has_legal(info, key)
    ]


def _legal(block, p, ctx):
    label = dict(LEGAL_LINKS).get(_str(p.get("key")))
    if not label:
        return ""
    text = _markdown(_legal_text(ctx.get("info"), p["key"]))
    return _section(block, [], f'<div class="sb-narrow"><h1>{label}</h1>{text}</div>')


RENDERERS["legal"] = _legal


def club_tags(site, info):
    info = _obj(info)
    return {"name": _str(_obj(site).get("name")), **{k: _str(info.get(k)) for k in CLUB_INFO_KEYS if k not in LEGAL_KEYS}}


def _fill_tags(value, tags):
    if isinstance(value, str):
        return CLUB_TAG.sub(lambda m: tags[m.group(1)] if m.group(1) in tags else m.group(0), value)
    if isinstance(value, list):
        return [_fill_tags(v, tags) for v in value]
    if isinstance(value, dict):
        return {k: _fill_tags(v, tags) for k, v in value.items()}
    return value


def _layout_classes(block_type, p, theme):
    """A block's layout classes: its own Layout choice, else the site's."""
    classes = []
    # Text alignment (Content's content_align; blocks from before it keep
    # their Layout layout_align), else the site's.
    if block_type != "hero":
        own = p.get("content_align") if p.get("content_align") in LAYOUT_ALIGN else p.get("layout_align")
        align = own if own in LAYOUT_ALIGN else theme["block_align"]
        if align != "left":
            classes.append(f"sb-lay-{align}")
    spacing = p.get("layout_spacing") if p.get("layout_spacing") in LAYOUT_SPACING else theme["block_spacing"]
    if spacing != "normal":
        classes.append(f"sb-lay-sp-{spacing}")
    if p.get("layout_span") in LAYOUT_SPANS:
        classes.append(f"sb-span-{p['layout_span']}")
    return classes


SPAN_SIXTHS = {"2-3": 4, "1-2": 3, "1-3": 2}


def _rows(rendered, opening=("", "")):
    """Blocks with a Block width share a row (`sb-row`) of columns
    (`sb-col`): the first that fit start the columns; each later one stacks
    under the column of its width with the fewest blocks (leftmost on a
    tie); none of its width starts a new row. `opening`: what goes around the
    first row (_opening_row). Mirrors rows."""
    out, cols, used, line_done = [], None, 0, False

    def close():
        if cols:
            before, after = ("", "") if out else opening
            out.append(before + '<div class="sb-row">\n' + "\n".join(
                f'<div class="sb-col sb-span-{c["span"]}">\n' + "\n".join(c["blocks"]) + "\n</div>" for c in cols) + "\n</div>" + after)

    for b, html in rendered:
        span = _obj(b.get("props")).get("layout_span")
        if span not in LAYOUT_SPANS:
            close()
            cols = None
            out.append(html)
            continue
        if cols and not line_done and used + SPAN_SIXTHS[span] <= 6:
            cols.append({"span": span, "blocks": [html]})
            used += SPAN_SIXTHS[span]
            continue
        col = None
        if cols:
            line_done = True
            for c in cols:
                if c["span"] == span and (col is None or len(c["blocks"]) < len(col["blocks"])):
                    col = c
        if col:
            col["blocks"].append(html)
            continue
        close()
        cols, used, line_done = [{"span": span, "blocks": [html]}], SPAN_SIXTHS[span], False
    close()
    return "\n".join(out)


# The block's own Card color (`card_color`): the cards' fill, and words that
# read on it (site.css "Words on cards").
CARD_COLORS = {
    "page": ("var(--sb-bg)", "var(--sb-text)"),
    "accent": ("var(--sb-primary)", "var(--sb-band-text)"),
    "secondary": ("var(--sb-secondary, var(--sb-primary))", "var(--sb-on-secondary)"),
}


def _card_color(p):
    """(classes, style) for the Card color. Mirrors cardColor."""
    color = _str(p.get("card_color"))
    hex_color = _str(p.get("card_color_hex"))
    if color == "custom" and HEX_COLOR.fullmatch(hex_color):
        fill, words = hex_color, _words_on(hex_color)
    elif color in CARD_COLORS:
        fill, words = CARD_COLORS[color]
    else:
        return [], ""
    return ["sb-cards-own"], f"--sb-card:{fill};--sb-card-text:{words};--sb-card-pad:20px"


def _panel(p, theme):
    """(classes, style) for a block's Background panel: a color or photo box,
    optional border and rounded corners. Only listed values, a hex color,
    or a safe URL get in."""
    if p.get("layout_bg_on") is not True:
        return [], ""
    classes, style = ["sb-lay-panel"], ""
    if p.get("layout_bg_kind") == "photo":
        url = _css_url(p.get("layout_bg_photo"))
        if url:
            classes.append("sb-lay-panel-photo")
            style = f"background-image:linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.45)),url('{esc(url)}')"
    elif p.get("layout_bg_color") == "custom" and HEX_COLOR.fullmatch(_str(p.get("layout_bg_hex"))):
        classes.append("sb-lay-panel-custom")
        style = f"--sb-panel-bg:{p['layout_bg_hex']}"
        # Words that read on it, when the page's own wouldn't.
        if theme and abs(_brightness(p["layout_bg_hex"]) - _brightness(theme["text"])) < 100000:
            classes.append("sb-lay-panel-words")
            style += f";--sb-panel-text:{_words_on(p['layout_bg_hex'])}"
    else:
        kind = p["layout_bg_color"] if p.get("layout_bg_color") in ("accent", "secondary") else "light"
        classes.append(f"sb-lay-panel-{kind}")
    if p.get("layout_border") is True:
        classes.append("sb-lay-panel-border")
    if p.get("layout_rounded") is True:
        classes.append("sb-lay-panel-rounded")
        if p.get("layout_radius") in ("small", "large"):
            classes.append(f"sb-lay-panel-r-{p['layout_radius']}")
    return classes, style


def _boxed(block_type, p, theme):
    """Website Style's boxed blocks (block_box "on"): every block but the Hero
    gets a bordered, rounded light panel with its heading in a title bar
    (block_box_bar), unless the block set its own Background (layout_bg_on
    true or false). Mirrors boxed."""
    if not theme or theme.get("block_box") != "on" or block_type == "hero" or "layout_bg_on" in p:
        return p
    return {**p, "layout_bg_on": True, "layout_border": True, "layout_rounded": True, "layout_bar": theme["block_box_bar"]}


def render_block(block, ctx):
    block = _obj(block)
    block_type = _str(block.get("type"))
    if block_type not in RENDERERS:
        return ""
    props = _obj(block.get("props"))
    if ctx.get("tags"):
        props = _fill_tags(props, ctx["tags"])
    props = _boxed(block_type, props, ctx.get("theme"))
    head = _is_headed(block_type, props, ctx)
    props = {**props, "page_head": head}  # _block_heading leaves it to _headed
    layout = _layout_classes(_drawn_as(block_type, props), props, ctx["theme"]) if ctx.get("theme") else []
    panel, panel_style = _panel(props, ctx.get("theme"))
    card_classes, card_style = _card_color(props)
    panel_style = ";".join(s for s in (panel_style, card_style) if s)
    # The Hero (retired) keeps its own heading.
    size = props.get("heading_size")
    bar = ""
    if _bar_on(props) and block_type != "hero" and _str(props.get("heading")):
        tag = "h3" if size == "small" else "h1" if size in ("large", "xlarge") else "h2"
        bar = f'<div class="sb-bar sb-bar-{props["layout_bar"]}"{_bar_style(props)}>{_heading(tag, props.get("heading"))}</div>'
    info = {"id": _str(block.get("id")), "type": block_type, "layout": layout + panel + card_classes, "panel_style": panel_style, "bar": bar}
    html = RENDERERS[block_type](info, props, ctx)
    return _headed(html, props, ctx) if head else html


def sort_pages(pages):
    return sorted(_list(pages), key=lambda p: (_num(p.get("order")), _str(p.get("path"))))


# A page with `link` (https) is only a menu item opening that site in a new
# tab; nothing is published for it.
EXTERNAL_LINK = re.compile("https://[^ \t\n\r\f\"'<>]+")


# Table of contents (`toc`, on unless "off"): links to headed blocks once a
# page has TOC_MIN. A left column on wide screens with the top header, else a
# bar above the content.
TOC_MIN = 3


def _toc_text(block, tags):
    props = _fill_tags(_obj(block.get("props")), tags) if tags else _obj(block.get("props"))
    return TRIM.sub("", _str(props.get("heading")))


def _toc_id(block):
    return f"sb-{_str(block.get('id'))}"


def _toc_nav(blocks, tags):
    return (
        '<nav class="sb-toc" aria-label="On this page"><p class="sb-toc-title">On this page</p><ul>'
        + "".join(f'<li><a href="#{esc(_toc_id(b))}">{esc(_toc_text(b, tags))}</a></li>' for b in blocks)
        + "</ul></nav>"
    )


def _body_attrs(theme, toc):
    """<body>'s class (menu layout, fixed header, row gap, page background,
    table of contents) and the background picture as a CSS variable. Mirrors bodyAttrs."""
    classes = [f"sb-nav-{theme['nav']}"]
    if header_fixed(theme):
        classes.append("sb-header-fixed")
    if theme["block_gap"]:
        classes.append(f"sb-gap-{theme['block_gap']}")
    if theme["bg_gradient"] == "on":
        classes.append("sb-bg-gradient")
    if theme["bg_image"]:
        classes += ["sb-bg-img", f"sb-bg-img-{theme['bg_image_place']}"]
        if theme["bg_image_fade"]:
            classes.append(f"sb-bg-img-{theme['bg_image_fade']}")
    if toc and theme["nav"] == "top":
        classes.append("sb-has-toc")
    style = f" style=\"--sb-bg-image:url('{esc(theme['bg_image'])}')\"" if theme["bg_image"] else ""
    return f'class="{" ".join(classes)}"{style}'


def header_fixed(theme):
    """Whether the header stays put while the page scrolls (site.css
    .sb-header-fixed). The side menu's sidebar always does."""
    if theme["nav"] == "side":
        return False
    return theme["header_fixed"] == "on" or (theme["header_fixed"] == "" and theme["nav"] == "split")


def external_link(page):
    link = _str(_obj(page).get("link")).strip(" \t")
    return link if EXTERNAL_LINK.fullmatch(link) else ""


def nav_items(pages, page, base_path):
    """The menu: shown pages in order. A divider is a line or label; a child
    page goes in a sub-menu under the page or label before it (or stands
    alone without one). Mirrors navItems."""
    out = []
    group = None  # {"parent", "children", "active"}

    def flush():
        nonlocal group
        if group is None:
            return
        if group["children"]:
            active = " sb-has-active" if group["active"] else ""
            out.append(f'<div class="sb-nav-group{active}">{group.get("heading") or group["parent"]}<div class="sb-nav-sub">{"".join(group["children"])}</div></div>')
        else:
            out.append(group["parent"])
        group = None

    for p in sort_pages(pages):
        if p.get("showInNav") is False:
            continue
        if p.get("divider") is True:
            flush()
            label = _str(p.get("title"))
            if not label:
                out.append('<span class="sb-nav-divider" role="separator"></span>')
                continue
            # A label is a menu heading: sub-pages after it open under it.
            group = {"parent": f'<span class="sb-nav-divider sb-nav-label">{esc(label)}</span>',
                     "heading": f'<a class="sb-nav-heading" tabindex="0">{esc(label)}</a>', "children": [], "active": False}
            continue
        current = _str(p.get("page_id")) == _str(page.get("page_id"))
        link = external_link(p)
        href = esc(link) + '" target="_blank" rel="noopener' if link else esc(page_href(base_path, p))
        active = ' class="sb-active"' if current else ""
        a = f'<a href="{href}" data-page-id="{esc(p.get("page_id"))}"{active}>{esc(_str(p.get("title")) or "Untitled")}</a>'
        if p.get("child") is True and group is not None:
            group["children"].append(a)
            if current:
                group["active"] = True
            continue
        flush()
        group = {"parent": a, "children": [], "active": current}
    flush()
    return out


def page_href(base_path, page):
    path = _str(page.get("path"))
    return base_path + (f"{path}/" if path else "")


def resolve_theme(theme):
    theme = _obj(theme)

    def color(key):
        return theme[key] if HEX_COLOR.fullmatch(_str(theme.get(key))) else DEFAULT_THEME[key]

    # Also "modern", the default until 2026-12 (FONT_PAIRS).
    fonts = theme["fonts"] if _str(theme.get("fonts")) in FONT_PAIRS else DEFAULT_THEME["fonts"]
    nav = theme["nav"] if _str(theme.get("nav")) in NAV_LAYOUTS else DEFAULT_THEME["nav"]
    resolved = {"primary": color("primary"), "background": color("background"), "text": color("text"), "fonts": fonts, "nav": nav}
    for key, _var in EXTRA_COLORS:
        resolved[key] = theme[key] if HEX_COLOR.fullmatch(_str(theme.get(key))) else ""
    for key, _var, choices, default in STYLE_VARS:
        value = _str(theme.get(key))
        ok = (value in STYLE_COLORS or HEX_COLOR.fullmatch(value)) if choices == "color" else value in choices
        resolved[key] = value if ok else default
    for key, choices in LAYOUT_DEFAULTS.items():
        resolved[key] = _str(theme.get(key)) if _str(theme.get(key)) in choices else choices[0]
    resolved["header_style"] = theme["header_style"] if _str(theme.get("header_style")) in HEADER_STYLES else HEADER_STYLES[0]
    resolved["header_logo_size"] = theme["header_logo_size"] if _str(theme.get("header_logo_size")) in LOGO_SIZES else LOGO_SIZES[0]
    resolved["header_tagline"] = _str(theme.get("header_tagline"))
    resolved["header_custom"] = "on" if theme.get("header_custom") == "on" else ""
    def header_color(key, named, fallback):
        value = _str(theme.get(key))
        return value if value in named or HEX_COLOR.fullmatch(value) else fallback

    resolved["header_bg"] = header_color("header_bg", HEADER_BGS, "page")
    resolved["header_text"] = header_color("header_text", HEADER_TEXTS, "auto")
    # The footer's colors take the header's choices.
    resolved["footer_bg"] = header_color("footer_bg", HEADER_BGS, "page")
    resolved["footer_text"] = header_color("footer_text", HEADER_TEXTS, "auto")
    for key, choices in {**HEADER_SETTINGS, **PAGE_BG_SETTINGS}.items():
        value = _str(theme.get(key))
        resolved[key] = value if value in choices else choices[0]
    bg_image = _css_url(theme.get("bg_image"))
    resolved["bg_image"] = "" if bg_image == "#" else bg_image
    for key in FOOTER_OPTIONS:
        resolved[key] = "on" if theme.get(key) == "on" else ""
    for key in ("heading_font", "body_font"):
        resolved[key] = theme[key] if _str(theme.get(key)) in FONTS else ""
    return resolved


PICKED_COLORS = (
    ("tag_game_color", "--sb-tag-game-text", ""),
    ("tag_result_color", "--sb-tag-result-text", ""),
    ("tag_practice_color", "--sb-tag-practice-text", ""),
    ("tag_event_color", "--sb-tag-event-text", ""),
    ("tag_news_color", "--sb-tag-news-text", ""),
    ("button_color", "--sb-button-text", "button_text_color"),
    ("filter_color", "--sb-filter-text", "filter_text_color"),
)
WORDS_FOR = {"text": "var(--sb-bg)", "accent": "var(--sb-band-text)", "secondary": "var(--sb-on-secondary)", "white": "#141414"}


def style_vars(theme):
    """The text-style CSS variables a resolved theme sets (only changed ones),
    after the optional extra colors that are set."""
    out = [f";{var}:{theme[key]}" for key, var in EXTRA_COLORS if theme.get(key)]
    for key, var, choices, default in STYLE_VARS:
        value = theme[key]
        if value == default:
            continue
        css = (STYLE_COLORS.get(value) or value) if choices == "color" else choices[value]
        out.append(f";{var}:{css}")
    # Words that read on each color picked for a tag, the buttons and the
    # team filter, unless their own text color is picked.
    for key, var, text_key in PICKED_COLORS:
        value = theme[key]
        if value == "auto" or (text_key and (value == "accent" or theme[text_key] != "auto")):
            continue
        words = WORDS_FOR.get(value) or _words_on(value)
        out.append(f";{var}:{words}" if text_key else f";{var}:var(--sb-tag-text, {words})")
    return "".join(out)


def _header(theme, site_name, logo, base_path, nav, top_sign_in=""):
    img = f'<img class="sb-logo" src="{esc(logo)}" alt="">' if logo else ""
    menu = top_sign_in + (
        '<button type="button" class="sb-menu-button" aria-controls="sb-nav" aria-expanded="false">Menu</button>'
        f'<nav class="sb-nav" id="sb-nav">{nav}</nav></div></header>'
    )
    # The club's own header settings (HEADER_SETTINGS), as classes site.css reads.
    if theme["header_custom"] == "on":
        tagline = f'<span class="sb-tagline">{esc(theme["header_tagline"])}</span>' if theme["header_tagline"] else ""
        filled = theme["header_bg"] != "page"
        bg = HEADER_BGS.get(theme["header_bg"], theme["header_bg"])
        auto = (WORDS_FOR.get(theme["header_bg"]) or _words_on(theme["header_bg"])) if filled and theme["header_bg"] != "light" else ""
        text = auto if theme["header_text"] == "auto" else HEADER_TEXTS.get(theme["header_text"], theme["header_text"])
        css_vars = ";".join(v for v in (bg and f"--sb-hdr-bg:{bg}", text and f"--sb-hdr-text:{text}") if v)
        style = f' style="{esc(css_vars)}"' if css_vars else ""
        classes = " ".join([
            "sb-header sb-hdr",
            *(["sb-hdr-filled"] if filled else []),
            f'sb-hdr-title-{theme["header_title_size"]}',
            f'sb-hdr-{theme["header_title_align"]}',
            f'sb-hdr-icon-{theme["header_icon_size"]}',
            f'sb-hdr-links-{theme["header_links"]}',
            *(["sb-hdr-corner"] if theme["header_icon_place"] == "corner" else []),
        ])
        return (
            f'<header class="{classes}"{style}><div class="sb-inner"><a class="sb-brand" href="{esc(base_path)}">{img if theme["header_icon"] == "on" else ""}'
            f'<span class="sb-brand-text"><span class="sb-brand-name">{esc(site_name)}</span>{tagline}</span></a>' + menu
        )
    if theme["header_style"] == "banner" and theme["nav"] != "side":
        tagline = f'<span class="sb-tagline">{esc(theme["header_tagline"])}</span>' if theme["header_tagline"] else ""
        return (
            f'<header class="sb-header sb-header-banner sb-logo-{theme["header_logo_size"]}"><div class="sb-inner">'
            f'<a class="sb-brand" href="{esc(base_path)}">{img}'
            f'<span class="sb-brand-text"><span class="sb-brand-name">{esc(site_name)}</span>{tagline}</span></a>' + menu
        )
    return f'<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="{esc(base_path)}">{img}{esc(site_name)}</a>' + menu


def _footer(theme, site_name, year, info, base_path):
    info = _obj(info)
    extras = ""
    if theme["footer_contact"]:
        email, phone = _str(info.get("email")), _str(info.get("phone"))
        links = (f'<a href="mailto:{esc(email.strip())}">{esc(email)}</a>' if email else "") + (
            f'<a href="tel:{esc(NOT_PHONE_CHAR.sub("", phone))}">{esc(phone)}</a>' if phone else ""
        )
        extras += f'<span class="sb-footer-contact">{links}</span>' if links else ""
    if theme["footer_socials"]:
        links = "".join(
            _social_link(url, label, key)
            for url, label, key in ((safe_url(info.get(key)), label, key) for key, label in SOCIAL_LINKS)
            if url and url != "#"
        )
        extras += f'<span class="sb-socials">{links}</span>' if links else ""
    legal = "".join(
        f'<a href="{esc(page_href(base_path, {"path": f"legal/{key}"}))}">{label}</a>' for key, label in LEGAL_LINKS if _has_legal(info, key)
    )
    extras += f'<span class="sb-footer-legal">{legal}</span>' if legal else ""
    copyright = f"&copy; {year} {esc(site_name)}"
    # Its colors (footer_bg/footer_text, as the header's). Mirrors footer.
    filled = theme["footer_bg"] != "page"
    bg = HEADER_BGS.get(theme["footer_bg"], theme["footer_bg"])
    auto = (WORDS_FOR.get(theme["footer_bg"]) or _words_on(theme["footer_bg"])) if filled and theme["footer_bg"] != "light" else ""
    text = auto if theme["footer_text"] == "auto" else HEADER_TEXTS.get(theme["footer_text"], theme["footer_text"])
    style_vars = ";".join(v for v in (bg and f"--sb-ftr-bg:{bg}", text and f"--sb-ftr-text:{text}") if v)
    open_tag = (f'<footer class="sb-footer sb-ftr{" sb-ftr-filled" if filled else ""}" style="{esc(style_vars)}">'
                if style_vars else '<footer class="sb-footer">')
    if not extras:
        return f'{open_tag}<div class="sb-inner">{copyright}</div></footer>'
    return f'{open_tag}<div class="sb-inner sb-footer-full"><span>{copyright}</span>{extras}</div></footer>'


def render_page(site, pages, page, ctx):
    """ctx: {"base_path", "css_href" | "inline_css", "preview", "year", "today", "sign_in_url", "info", "news", "staff", "schedule", "teams", "players", "locations", "albums"}"""
    site = _obj(site)
    page = _obj(page)
    theme = resolve_theme(site.get("theme"))
    pair = font_stacks(theme)
    base_path = ctx["base_path"]
    site_name = _str(site.get("name")) or "Untitled site"
    page_title = _str(page.get("title")) or "Untitled"
    title = f"{page_title} | {site_name}" if _str(page.get("path")) else site_name
    description = _str(page.get("description")) or _str(site.get("description"))
    # The club icon: beside the name in the header, and the browser-tab icon.
    logo = "" if safe_url(site.get("logo")) == "#" else safe_url(site.get("logo"))
    fonts_url = (
        "https://fonts.googleapis.com/css2?"
        + "&".join(f"family={f.replace(' ', '+')}:wght@400;600;700" for f in page_families(theme, pair))
        + "&display=swap"
    )

    nav_links = nav_items(pages, page, base_path)
    # Families and staff sign in on the editor's origin (see "Two origins").
    # Where it shows and its words: Website Style's Sign-in link settings.
    sign_in = safe_url(ctx.get("sign_in_url"))
    has_sign_in = bool(sign_in) and sign_in != "#"
    place = theme["header_signin"]

    # An account icon before the words (header_signin_icon "on"), or alone
    # ("only": the words become the link's label for screen readers).
    def sign_in_link(cls):
        words = esc(SIGNIN_LABELS[theme["header_signin_label"]])
        icon = theme["header_signin_icon"]
        if not icon:
            return f'<a class="{cls}" href="{esc(sign_in)}">{words}</a>'
        account = '<span class="sb-account" aria-hidden="true"></span>'
        if icon == "only":
            return (f'<a class="{cls} sb-signin-icon sb-signin-only" href="{esc(sign_in)}" aria-label="{words}" '
                    f'title="{words}">{account}</a>')
        return f'<a class="{cls} sb-signin-icon" href="{esc(sign_in)}">{account}{words}</a>'

    split = theme["nav"] == "split"
    if has_sign_in and place != "hidden" and not (split and place == "header"):
        nav_links.append(sign_in_link("sb-signin"))
    top_sign_in = sign_in_link("sb-signin sb-signin-top") if has_sign_in and split and place in ("header", "both") else ""
    nav = "".join(nav_links)

    ctx = dict(ctx, tags=club_tags(site, ctx.get("info")), theme=theme)
    # The table of contents: every block with a heading, once there are
    # TOC_MIN of them; each gets an id to link to.
    # What the first block opens: a banner's place. Not on pages with a title
    # band, or legal and album pages.
    path = _str(page.get("path"))
    opens = "home" if not path else "" if theme["page_title"] or "/" in path else "page"
    if not _row_can_open([_obj(b) for b in _list(page.get("blocks"))]):
        opens = ""
    rendered = [(_obj(b), html) for b, html in ((b, render_block(b, dict(ctx, opens="" if i else opens))) for i, b in enumerate(_list(page.get("blocks")))) if html]
    first = rendered[0][1] if rendered else ""
    opening = ("", "")
    if first.startswith('<section class="sb-block sb-content sb-banner-lead'):
        opening = _opening_row(_obj(rendered[0][0].get("props")), dict(ctx, opens=opens))
    entries = [] if theme["toc"] == "off" else [b for b, html in rendered if html.startswith("<section ") and _toc_text(b, ctx["tags"])]
    toc = len(entries) >= TOC_MIN
    main = _rows(
        ((b, html.replace("<section ", f'<section id="{esc(_toc_id(b))}" ', 1) if toc and any(e is b for e in entries) else html)
        for b, html in rendered),
        opening,
    )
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
        f"--sb-heading-font:{pair['heading']};--sb-body-font:{pair['body']}{_look_vars(theme)}{style_vars(theme)}}}</style>",
        f"<script>{SITE_SCRIPT}</script>",
        None if ctx.get("preview") else _analytics_tags(ctx.get("info")) or None,
        "</head>",
        f"<body {_body_attrs(theme, toc)}>",
        _header(theme, site_name, logo, base_path, nav, top_sign_in),
        # Header + side menu: the page and footer in one box that scrolls on
        # its own, so the header and sidebar stay put (site.css .sb-page).
        '<div class="sb-page">' if split else None,
        # The page title band (`page_title`): every page but Home; legal and
        # album pages (paths with a "/") have their own title.
        f'<div class="sb-page-title sb-page-title-{theme["page_title"]}"><div class="sb-inner"><h1>{esc(page_title)}</h1></div></div>'
        if theme["page_title"] and _str(page.get("path")) and "/" not in _str(page.get("path"))
        else None,
        '<div class="sb-toc-wrap">' if toc else None,
        _toc_nav(entries, ctx["tags"]) if toc else None,
        "<main>",
        main,
        "</main>",
        "</div>" if toc else None,
        _footer(theme, site_name, ctx["year"], ctx.get("info"), base_path),
        "</div>" if split else None,
        "</body>",
        "</html>",
    ]
    return "\n".join(line for line in lines if line is not None) + "\n"
