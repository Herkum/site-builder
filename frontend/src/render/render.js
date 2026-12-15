// Turns a site's pages into static HTML.
//
// This file and backend/functions/publish/renderer.py are ports of each
// other: the editor preview renders with this one, publishing renders with
// the Python one, and backend/tests/test_renderer_parity.py fails if their
// output for the same input ever differs. Change both together.

export const FONT_PAIRS = {
  modern: {
    label: "Modern",
    families: ["Inter"],
    heading: "'Inter', system-ui, sans-serif",
    body: "'Inter', system-ui, sans-serif",
  },
  classic: {
    label: "Classic",
    families: ["Playfair Display", "Source Serif 4"],
    heading: "'Playfair Display', Georgia, serif",
    body: "'Source Serif 4', Georgia, serif",
  },
  friendly: {
    label: "Friendly",
    families: ["Poppins", "Nunito"],
    heading: "'Poppins', system-ui, sans-serif",
    body: "'Nunito', system-ui, sans-serif",
  },
  technical: {
    label: "Technical",
    families: ["Space Grotesk", "IBM Plex Sans"],
    heading: "'Space Grotesk', system-ui, sans-serif",
    body: "'IBM Plex Sans', system-ui, sans-serif",
  },
};

export const DEFAULT_THEME = {
  primary: "#2f5bea",
  background: "#ffffff",
  text: "#1d2330",
  fonts: "modern",
  nav: "top",
};

// Where the site's page links go: a header bar across the top, or a
// sidebar down the left (which falls back to the top bar on phones).
// "split": the header across the top (bar or banner) and the page links
// down a left sidebar under it.
export const NAV_LAYOUTS = { top: "Top header", side: "Left sidebar", split: "Header and left sidebar" };

// Header & footer (Website Style). The defaults - the "bar" header and no
// footer extras - render exactly the original header and footer. The banner
// (a large logo, the name, and a tagline above the page links) applies with
// the top header only; the sidebar layout keeps its own. The footer can add
// the club's email and phone and its social links, from Club Info. Mirrors
// renderer.py (parity).
export const HEADER_STYLES = ["bar", "banner"];
export const LOGO_SIZES = ["m", "s", "l"];
const FOOTER_OPTIONS = ["footer_contact", "footer_socials"];
// Header settings, one by one (Website Style > Header). They take over once
// a club edits its header there (header_custom "on"); until then the bar or
// banner above renders exactly as it always has. Each list's first value is
// its default. The Sign-in link's place ("" = in the page links; "header" /
// "both" put it in the top band of "Header + side menu") and words apply
// either way. Mirrors renderer.py (parity).
export const HEADER_SETTINGS = {
  header_title_size: ["s", "m", "l", "xl"],
  header_title_align: ["left", "center"],
  header_icon: ["on", "off"],
  header_icon_size: ["s", "m", "l"],
  // With a centered title, the icon beside it or at the left edge.
  header_icon_place: ["title", "corner"],
  header_links: ["beside", "below"],
  header_signin: ["", "header", "both", "hidden"],
  header_signin_label: ["in", "up", "both"],
  // Keep the header in place while the page scrolls: "" is the layout's own
  // way (Header + side menu yes, the top header no).
  header_fixed: ["", "on", "off"],
  toc: ["", "off"],
};
export const SIGNIN_LABELS = { in: "Sign in", up: "Sign up", both: "Sign in / Sign up" };
// The header's background and text color: a site color or a hex color.
// "page" is no fill (the original look); "auto" text is the site's text
// color on the page or light fill, white on any other.
export const HEADER_BGS = {
  page: "",
  light: "var(--sb-surface, color-mix(in srgb, var(--sb-text) 5%, var(--sb-bg)))",
  accent: "var(--sb-primary)",
  secondary: "var(--sb-secondary, var(--sb-primary))",
};
export const HEADER_TEXTS = { auto: "", text: "var(--sb-text)", white: "#fff", accent: "var(--sb-primary)", secondary: "var(--sb-secondary, var(--sb-primary))" };

// Website Style's text styles: [theme key, CSS variable, choices, default].
// Choices map to CSS values (or "color": text/accent/a hex color). The
// default writes nothing, and site.css falls back to the original look, so
// sites that never set these render exactly as before. Only these values
// can reach the page, never what was typed. Mirrors renderer.py (parity).
// A text style's font: the site's heading font (unset), its body font, or
// any one of FONTS (filled in below, once FONTS exists). Mirrors renderer.py.
const FONT_CHOICES = { heading: "", body: "var(--sb-body-font)" };
// The one heading size scale (headings and the site title; site.css's
// .sb-hdr-title-* use the same sizes).
const HEADING_SCALE = { s: "1rem", m: "1.2rem", l: "clamp(1.6rem, 3.5vw, 2.25rem)", xl: "clamp(2.25rem, 6vw, 3.75rem)" };
// The text styles that can pick a font (their fonts load with the page's).
const FONT_KEYS = ["h1_font", "h2_font", "h3_font", "title_font"];

export const STYLE_VARS = [
  ["body_size", "--sb-body-size", { s: "1rem", m: "", l: "1.125rem", xl: "1.25rem" }, "m"],
  ["h1_size", "--sb-h1-size", { s: "clamp(1.9rem, 5vw, 3rem)", m: "", l: "clamp(2.6rem, 7vw, 4.5rem)", xl: "clamp(3rem, 8.5vw, 5.5rem)" }, "m"],
  ["h2_size", "--sb-h2-size", { s: "clamp(1.35rem, 3vw, 1.85rem)", m: "", l: "clamp(1.85rem, 4.2vw, 2.75rem)", xl: "clamp(2.1rem, 5vw, 3.25rem)" }, "m"],
  ["h3_size", "--sb-h3-size", { s: "1.05rem", m: "", l: "1.4rem", xl: "1.6rem" }, "m"],
  ["h1_weight", "--sb-h1-weight", { regular: "400", semibold: "600", bold: "" }, "bold"],
  ["h2_weight", "--sb-h2-weight", { regular: "400", semibold: "600", bold: "" }, "bold"],
  ["h3_weight", "--sb-h3-weight", { regular: "400", semibold: "600", bold: "" }, "bold"],
  ["h1_font", "--sb-h1-font", FONT_CHOICES, "heading"],
  ["h2_font", "--sb-h2-font", FONT_CHOICES, "heading"],
  ["h3_font", "--sb-h3-font", FONT_CHOICES, "heading"],
  ["h1_case", "--sb-h1-case", { normal: "", upper: "uppercase" }, "normal"],
  ["h2_case", "--sb-h2-case", { normal: "", upper: "uppercase" }, "normal"],
  ["h3_case", "--sb-h3-case", { normal: "", upper: "uppercase" }, "normal"],
  ["heading_spacing", "--sb-heading-spacing", { tight: "-0.02em", normal: "", wide: "0.06em" }, "normal"],
  // Each heading's own letter spacing (unset: heading_spacing above, the
  // older one setting for all of them), and the site title's.
  // One size scale for every heading (and the site title): the same choice
  // is the same size on each. Defaults are each heading's original size on
  // it (H1 xl, H2 l, H3 m). The older h*_size above still applies where it
  // was set, until one of these is.
  ["h1_scale", "--sb-h1-scale", HEADING_SCALE, "xl"],
  ["h2_scale", "--sb-h2-scale", HEADING_SCALE, "l"],
  ["h3_scale", "--sb-h3-scale", HEADING_SCALE, "m"],
  ["h1_spacing", "--sb-h1-spacing", { tight: "-0.02em", normal: "", wide: "0.06em" }, "normal"],
  ["h2_spacing", "--sb-h2-spacing", { tight: "-0.02em", normal: "", wide: "0.06em" }, "normal"],
  ["h3_spacing", "--sb-h3-spacing", { tight: "-0.02em", normal: "", wide: "0.06em" }, "normal"],
  ["title_spacing", "--sb-title-spacing", { tight: "-0.02em", normal: "", wide: "0.06em" }, "normal"],
  ["h1_color", "--sb-h1-color", "color", "text"],
  ["h2_color", "--sb-h2-color", "color", "text"],
  ["h3_color", "--sb-h3-color", "color", "text"],
  ["link_color", "--sb-link-color", "color", "accent"],
  ["link_underline", "--sb-link-decoration", { always: "", hover: "none" }, "always"],
  ["button_color", "--sb-button-color", "color", "accent"],
  ["button_shape", "--sb-button-radius", { pill: "", rounded: "8px", square: "0" }, "pill"],
  ["button_case", "--sb-button-case", { normal: "", upper: "uppercase" }, "normal"],
  // "auto": the site's Text on primary color (white until it's set).
  ["button_text_color", "--sb-button-text", "color", "auto"],
  // Schedule & News pills, one color per kind ("auto": site.css's own), and
  // the team filter's selected button.
  ["tag_game_color", "--sb-tag-game", "color", "auto"],
  ["tag_result_color", "--sb-tag-result", "color", "auto"],
  ["tag_practice_color", "--sb-tag-practice", "color", "auto"],
  ["tag_event_color", "--sb-tag-event", "color", "auto"],
  ["tag_news_color", "--sb-tag-news", "color", "auto"],
  ["tag_text_color", "--sb-tag-text", "color", "auto"],
  // The site title (the club name in the header); "auto" color: the
  // header's own text color.
  ["title_weight", "--sb-title-weight", { regular: "400", semibold: "600", bold: "" }, "bold"],
  ["title_font", "--sb-title-font", FONT_CHOICES, "heading"],
  ["title_case", "--sb-title-case", { normal: "", upper: "uppercase" }, "normal"],
  ["title_color", "--sb-title-color", "color", "auto"],
  // "auto": the same as the site's buttons.
  ["filter_color", "--sb-filter-color", "color", "auto"],
  ["filter_text_color", "--sb-filter-text", "color", "auto"],
];
// Named colors a color setting may use besides a hex color ("white" is the
// buttons' text color until it's changed).
const STYLE_COLORS = { text: "var(--sb-text)", accent: "var(--sb-primary)", secondary: "var(--sb-secondary, var(--sb-primary))", white: "#fff" };

// Two optional site colors beside the accent, background, and text:
// secondary (card details: titles, numbers, tags, date tiles, calendar
// marks, social icons) and surface, the card color (cards and light
// panels). Unset (""), site.css falls back to the accent and a light tint,
// so sites without them look as they always have.
// on_primary: the text on primary- and secondary-colored things (buttons,
// tags, date tiles, the selected filter); unset, white.
export const EXTRA_COLORS = [
  ["secondary", "--sb-secondary"],
  ["surface", "--sb-surface"],
  ["on_primary", "--sb-on-primary"],
];

// Block layout: site defaults (Website Style) and each block's own Layout
// override (props layout_*; "" = the site default). A section gets a class
// only when it differs from the original look, so existing pages render as
// before. The Hero keeps its own alignment and the Image its own width.
export const LAYOUT_DEFAULTS = {
  block_align: ["left", "center"],
  block_width: ["normal", "narrow", "wide"],
  block_spacing: ["normal", "compact", "roomy"],
  block_position: ["center", "left", "right"],
};
const LAYOUT_ALIGN = ["left", "center", "right"];
const BLOCK_POSITIONS = ["left", "center", "right"];
const LAYOUT_WIDTH = ["narrow", "normal", "wide"];
const LAYOUT_SPACING = ["compact", "normal", "roomy"];
const LAYOUT_BACKGROUND = ["light", "accent"];
const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);

// Website Style's Heading font and Body font: Google Fonts the club can
// pick one by one (each has the 400/600/700 weights pages request, or
// Google refuses the whole stylesheet). Unset, the FONT_PAIRS pair applies,
// exactly as before. Mirrors renderer.py (parity).
export const FONTS = {
  "inter": { label: "Inter", family: "Inter", stack: "'Inter', system-ui, sans-serif" },
  "roboto": { label: "Roboto", family: "Roboto", stack: "'Roboto', system-ui, sans-serif" },
  "open-sans": { label: "Open Sans", family: "Open Sans", stack: "'Open Sans', system-ui, sans-serif" },
  "montserrat": { label: "Montserrat", family: "Montserrat", stack: "'Montserrat', system-ui, sans-serif" },
  "poppins": { label: "Poppins", family: "Poppins", stack: "'Poppins', system-ui, sans-serif" },
  "nunito": { label: "Nunito", family: "Nunito", stack: "'Nunito', system-ui, sans-serif" },
  "raleway": { label: "Raleway", family: "Raleway", stack: "'Raleway', system-ui, sans-serif" },
  "work-sans": { label: "Work Sans", family: "Work Sans", stack: "'Work Sans', system-ui, sans-serif" },
  "dm-sans": { label: "DM Sans", family: "DM Sans", stack: "'DM Sans', system-ui, sans-serif" },
  "rubik": { label: "Rubik", family: "Rubik", stack: "'Rubik', system-ui, sans-serif" },
  "barlow": { label: "Barlow", family: "Barlow", stack: "'Barlow', system-ui, sans-serif" },
  "archivo": { label: "Archivo", family: "Archivo", stack: "'Archivo', system-ui, sans-serif" },
  "ibm-plex-sans": { label: "IBM Plex Sans", family: "IBM Plex Sans", stack: "'IBM Plex Sans', system-ui, sans-serif" },
  "space-grotesk": { label: "Space Grotesk", family: "Space Grotesk", stack: "'Space Grotesk', system-ui, sans-serif" },
  "oswald": { label: "Oswald", family: "Oswald", stack: "'Oswald', Impact, system-ui, sans-serif" },
  "playfair-display": { label: "Playfair Display", family: "Playfair Display", stack: "'Playfair Display', Georgia, serif" },
  "source-serif-4": { label: "Source Serif 4", family: "Source Serif 4", stack: "'Source Serif 4', Georgia, serif" },
  "lora": { label: "Lora", family: "Lora", stack: "'Lora', Georgia, serif" },
};

// The page's fonts: { families, heading, body } from the chosen fonts, or
// the FONT_PAIRS pair where none is chosen.
for (const [key, font] of Object.entries(FONTS)) FONT_CHOICES[key] = font.stack;

// Every family the page loads: its heading and body fonts, then any other
// font a text style picked.
function pageFamilies(theme, pair) {
  const families = [...pair.families];
  for (const key of FONT_KEYS) {
    const family = own(FONTS, str(theme[key])) ? FONTS[theme[key]].family : "";
    if (family && !families.includes(family)) families.push(family);
  }
  return families;
}

export function fontStacks(theme) {
  const pair = FONT_PAIRS[theme.fonts];
  const heading = own(FONTS, theme.heading_font) ? FONTS[theme.heading_font] : null;
  const body = own(FONTS, theme.body_font) ? FONTS[theme.body_font] : null;
  if (!heading && !body) return pair;
  const families = [];
  for (const [font, fallback] of [
    [heading, pair.families[0]],
    [body, pair.families[pair.families.length - 1]],
  ]) {
    const family = font ? font.family : fallback;
    if (!families.includes(family)) families.push(family);
  }
  return { families, heading: heading ? heading.stack : pair.heading, body: body ? body.stack : pair.body };
}


// The one script on every published page. It runs in <head> and listens on
// document, so it needs no DOM yet, and it tags <html> with sb-js so things
// only hide when the script can bring them back.
// - Phone-width menu (below 720px): the page links hide behind a Menu
//   button, as basketball-website's initNavToggle does.
// - Schedule team filter: shows one team's rows (data-team) and hides
//   months left empty.
// - News & Events popups: [data-dialog] opens that <dialog>; its close
//   button or a click outside it closes it (Esc is the browser's).
// - Schedule List / Calendar switch: shows that block's pane
//   ([data-view-pane]); the other is hidden only once this has run.
// - News and Schedule paging: the pager's buttons show one page of the
//   list before it ([data-page], counting only rows the team filter
//   left; it re-pages from 1 when the filter changes). Without this
//   every row shows.
// - Schedule calendar: one month at a time, with ‹ › and the arrow keys
//   ([data-cal-hidden]); without this every month shows.
// - Sponsor Spotlight: shows one random sponsor per visit
//   ([data-spotlight]); without this, the first.
const SITE_SCRIPT = `(function () {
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
  // Schedule calendar: one month at a time ([data-cal-hidden] on the
  // others), changed with its ‹ › buttons or the arrow keys.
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
})();`;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const IMAGE_WIDTHS = ["full", "wide", "narrow"];

// An Image block's picture size: small or medium caps it (for headshots and
// logos); unset (Large) fills the block's width.
const IMAGE_SIZES = ["small", "medium"];
// Image alignment: where the picture, or each row of photos, sits
// (`sb-imgal-*`); unset keeps the original look.
const IMAGE_ALIGNS = ["left", "center", "right"];

// An Image block's own width (narrow / wide / full), from before it took the
// standard Layout width like every other block; a Layout width replaces it.
// Mirrors _image_own_width in renderer.py.
function imageOwnWidth(p) {
  return IMAGE_WIDTHS.includes(p.width) && !LAYOUT_WIDTH.includes(p.layout_width) ? p.width : "";
}

// Block props come from user-edited JSON, so anything that isn't the
// expected type is treated as empty rather than stringified.
function str(value) {
  return typeof value === "string" ? value : "";
}

function num(value) {
  return typeof value === "number" ? value : 0;
}

function obj(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function list(value) {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function esc(value) {
  return str(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(value) {
  const url = str(value).trim();
  if (!url) return "";
  if (/^(https?:|mailto:|tel:)/i.test(url) || url.startsWith("/") || url.startsWith("#")) return url;
  return "#";
}

// For url('...') inside a style attribute. HTML-escaping alone isn't enough
// there: the parser decodes &#39; back to ' before CSS sees it, so the
// characters that could end the url() are percent-encoded instead.
function cssUrl(value) {
  return safeUrl(value).replace(
    /[\s'"()\\]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")
  );
}

function paragraphs(value) {
  return str(value)
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// Markdown in block text (the Content block, Features cards, and the older
// Text and Call to action blocks; not the Custom HTML block, and not club
// data like news): a small, safe subset, the same in both renderers.
// Blocks: paragraphs (a single line break stays a <br>, as before), # to
// ### headings (h2 to h4, under the block's own heading), - * + and 1.
// lists, > quotes, ``` code, and --- rules. Inline: **bold**, *italic* or
// _italic_, ~~strike~~, `code`, [text](url) links (through safeUrl), and
// backslash escapes. No raw HTML: everything else is escaped. ASCII-only
// character classes, so Python and JS agree.
const MD_HEADING = /^(#{1,6})[ \t]+(.*)$/;
const MD_RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const MD_BULLET = /^ {0,3}[-*+][ \t]+(.*)$/;
const MD_NUMBER = /^ {0,3}([0-9]{1,9})[.)][ \t]+(.*)$/;
const MD_QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const MD_FENCE = /^ {0,3}```/;
const MD_LINK = /\[([^\]\n]+)\]\(([^ \t\n()]*)\)/y;
const MD_PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
const MD_DELIMS = ["**", "__", "~~", "*", "_"];
const MD_TAGS = { "**": "strong", __: "strong", "~~": "del", "*": "em", _: "em" };

const mdStrip = (s) => s.replace(/^[ \t]+|[ \t]+$/g, "");
const mdWord = (ch) => /^[A-Za-z0-9]$/.test(ch);

// Where an emphasis run opened just before `start` closes, or -1: not after
// a space or a backslash, a single * or _ not part of a double, and _ not
// inside a word.
function mdClose(s, start, delim) {
  let j = s.indexOf(delim, start);
  while (j !== -1) {
    const before = s.slice(j - 1, j);
    const after = s.slice(j + delim.length, j + delim.length + 1);
    if (
      j > start &&
      ![" ", "\t", "\n", "\\"].includes(before) &&
      (delim.length === 2 || (before !== delim && after !== delim)) &&
      (delim[0] !== "_" || !mdWord(after))
    ) {
      return j;
    }
    j = s.indexOf(delim, j + 1);
  }
  return -1;
}

function mdInline(s, links = true) {
  const out = [];
  let i = 0;
  let start = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    let html = null;
    let next = i;
    if (ch === "\\" && i + 1 < n && MD_PUNCT.includes(s[i + 1])) {
      html = esc(s[i + 1]);
      next = i + 2;
    } else if (ch === "`") {
      const j = s.indexOf("`", i + 1);
      if (j > i + 1) {
        html = "<code>" + esc(s.slice(i + 1, j)).replace(/\n/g, " ") + "</code>";
        next = j + 1;
      }
    } else if (ch === "[" && links) {
      MD_LINK.lastIndex = i;
      const m = MD_LINK.exec(s);
      if (m) {
        html = `<a href="${esc(safeUrl(m[2]) || "#")}">${mdInline(m[1], false)}</a>`;
        next = i + m[0].length;
      }
    } else if ("*_~".includes(ch)) {
      for (const delim of MD_DELIMS) {
        const after = s.slice(i + delim.length, i + delim.length + 1);
        if (!s.startsWith(delim, i) || ["", " ", "\t", "\n"].includes(after)) continue;
        if (delim[0] === "_" && mdWord(s.slice(i - 1, i))) continue;
        const j = mdClose(s, i + delim.length, delim);
        if (j !== -1) {
          const tag = MD_TAGS[delim];
          html = `<${tag}>${mdInline(s.slice(i + delim.length, j), links)}</${tag}>`;
          next = j + delim.length;
          break;
        }
      }
    }
    if (html === null) {
      i += 1;
      continue;
    }
    out.push(esc(s.slice(start, i)).replace(/\n/g, "<br>") + html);
    i = start = next;
  }
  out.push(esc(s.slice(start)).replace(/\n/g, "<br>"));
  return out.join("");
}

function mdStartsBlock(line, depth) {
  return (
    MD_FENCE.test(line) ||
    MD_HEADING.test(line) ||
    MD_RULE.test(line) ||
    MD_BULLET.test(line) ||
    MD_NUMBER.test(line) ||
    (depth < 3 && MD_QUOTE.test(line))
  );
}

function markdown(value, depth = 0) {
  const lines = str(value).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i];
    if (!mdStrip(line)) {
      i += 1;
      continue;
    }
    if (MD_FENCE.test(line)) {
      let j = i + 1;
      while (j < n && !MD_FENCE.test(lines[j])) j += 1;
      out.push('<pre class="sb-md"><code>' + esc(lines.slice(i + 1, j).join("\n")) + "</code></pre>");
      i = j + 1;
      continue;
    }
    const h = MD_HEADING.exec(line);
    if (h) {
      const text = mdStrip(h[2]);
      const tag = `h${Math.min(h[1].length + 1, 4)}`;
      out.push(text ? `<${tag}>${mdInline(text)}</${tag}>` : "");
      i += 1;
      continue;
    }
    if (MD_RULE.test(line)) {
      out.push('<hr class="sb-md">');
      i += 1;
      continue;
    }
    if (depth < 3 && MD_QUOTE.test(line)) {
      const inner = [];
      while (i < n && MD_QUOTE.test(lines[i])) {
        inner.push(MD_QUOTE.exec(lines[i])[1]);
        i += 1;
      }
      out.push('<blockquote class="sb-md">' + markdown(inner.join("\n"), depth + 1) + "</blockquote>");
      continue;
    }
    const bullet = MD_BULLET.exec(line);
    const number = MD_NUMBER.exec(line);
    if (bullet || number) {
      const items = [];
      while (i < n) {
        const m = (bullet ? MD_BULLET : MD_NUMBER).exec(lines[i]);
        if (m) items.push(bullet ? m[1] : m[2]);
        else if (mdStrip(lines[i]) && [" ", "\t"].includes(lines[i].slice(0, 1)) && !mdStartsBlock(lines[i], depth)) {
          items[items.length - 1] += "\n" + mdStrip(lines[i]);
        } else break;
        i += 1;
      }
      const first = number ? Number(number[1]) : 1;
      const tag = bullet ? "ul" : "ol";
      const attr = first !== 1 ? ` start="${first}"` : "";
      out.push(`<${tag} class="sb-md"${attr}>${items.map((item) => `<li>${mdInline(mdStrip(item))}</li>`).join("")}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < n && mdStrip(lines[i]) && !(para.length && mdStartsBlock(lines[i], depth))) {
      para.push(mdStrip(lines[i]));
      i += 1;
    }
    out.push("<p>" + mdInline(para.join("\n")) + "</p>");
  }
  return out.join("");
}

function heading(tag, value) {
  return str(value) ? `<${tag}>${esc(value)}</${tag}>` : "";
}

// A block's own heading at its Heading size: small h3, large the page's h1,
// else (unset) h2. The Content block has its own (with the older xlarge).
function blockHeading(p) {
  return heading(p.heading_size === "small" ? "h3" : p.heading_size === "large" ? "h1" : "h2", p.heading);
}

function button(text, url) {
  if (!str(text)) return "";
  return `<a class="sb-button" href="${esc(safeUrl(url) || "#")}">${esc(text)}</a>`;
}

function placeholder(ctx, label) {
  return ctx.preview ? `<div class="sb-placeholder">${esc(label)}</div>` : "";
}

function section(block, classes, inner, extra = "") {
  const cls = ["sb-block", `sb-${block.type}`, ...classes, ...(block.layout || [])].join(" ");
  const panel = block.panelStyle ? ` style="${block.panelStyle}"` : "";
  return `<section class="${cls}" data-block-id="${esc(block.id)}"${extra}><div class="sb-inner"${panel}>${inner}</div></section>`;
}

// Staff on the Contact block. ctx.staff is the club's Staff rows; only
// people marked show_on_site (with a name) appear, and their sign-in email
// only with show_email.

const STAFF_FILTERS = ["all", "coaches", "admins"];

// A staff member's roles: `roles`, or the single `role` older rows have.
function staffRoles(m) {
  return Array.isArray(m.roles) ? m.roles.filter((r) => typeof r === "string") : [str(m.role)];
}

// Shown when a staff member has no title: Coach over Club admin; other
// roles (site builder, content editor) aren't public titles.
function roleTitle(m) {
  const roles = staffRoles(m);
  return roles.includes("coach") ? "Coach" : roles.includes("admin") ? "Club admin" : "";
}

// The Staff block: people from the Staff table who chose to be on the site,
// as photo cards, a compact list, or a table, with the fields the block
// picks. Their email shows only with show_email, whatever the block says.
const STAFF_LAYOUTS = ["cards", "list", "list2", "table"];
const STAFF_FIELDS = ["photo", "title", "bio", "phone", "email"];

function staffPeople(staff, which) {
  return (
    list(staff)
      .filter(
        (m) =>
          m.show_on_site === true &&
          str(m.name) &&
          (which === "all" || staffRoles(m).includes(which === "coaches" ? "coach" : "admin"))
      )
      // Admins first, then by name (stable, like Python's sort).
      .sort((a, b) => {
        const rank = (m) => (staffRoles(m).includes("admin") ? 0 : 1);
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        return str(a.name) < str(b.name) ? -1 : str(a.name) > str(b.name) ? 1 : 0;
      })
  );
}

function staffLinks(m, fields) {
  const links = [];
  if (fields.includes("email") && m.show_email === true && str(m.email)) links.push(`<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>`);
  if (fields.includes("phone") && str(m.phone)) links.push(`<a href="tel:${esc(m.phone.replace(/[^0-9+]/g, ""))}">${esc(m.phone)}</a>`);
  return links;
}

function staffPhoto(m, cls) {
  const photo = safeUrl(m.photo);
  return photo && photo !== "#" ? `<img class="${cls}" src="${esc(photo)}" alt="" loading="lazy">` : "";
}

function staffCards(people, fields) {
  const cards = people.map((m) => {
    const image = fields.includes("photo") ? staffPhoto(m, "sb-person-photo") : "";
    const title = fields.includes("title") ? str(m.title) || roleTitle(m) : "";
    const links = staffLinks(m, fields);
    const contact = links.length ? `<p class="sb-person-contact">${links.join("")}</p>` : "";
    return (
      `<div class="sb-person">${image}<div class="sb-person-text">${heading("h3", m.name)}` +
      (title ? `<p class="sb-person-title">${esc(title)}</p>` : "") +
      `${fields.includes("bio") ? paragraphs(m.bio) : ""}${contact}</div></div>`
    );
  });
  return cards.length ? `<div class="sb-people">${cards.join("")}</div>` : "";
}

// Contact block: the club's email, phone, street address (a Google Maps
// link), mailing address, and social links, all from Club Info (ctx.info).
// `show` (a list) picks which; blocks from before it show email, phone,
// and the mailing address as they always did. Older blocks' own email,
// phone, and address, and a "map" choice, are ignored. Staff now have their
// own block; a Contact block's old `staff` list still renders.
const CONTACT_SHOW = ["email", "phone", "street", "address", "socials"];
const CONTACT_LAYOUTS = ["list", "cards", "inline"];
const SOCIAL_LINKS = [
  ["website", "Website"],
  ["instagram", "Instagram"],
  ["x", "X"],
  ["facebook", "Facebook"],
  ["tiktok", "TikTok"],
  ["youtube", "YouTube"],
  ["threads", "Threads"],
];

// A social link: an icon (site.css draws it from the key) with the site's
// name as its tooltip and its name for screen readers.
function socialLink([url, label, key]) {
  return `<a class="sb-social sb-social-${key}" href="${esc(url)}" title="${label}" aria-label="${label}"></a>`;
}

// Schedule. Games, practices, and events are club data (the Schedule
// table), passed in as ctx.schedule, with ctx.teams for team names. Like
// News, what's "upcoming" is decided by ctx.today. Modelled on
// basketball-website's schedule page: a month-grouped table with a team
// filter (wired up by SITE_SCRIPT), vs/at matchups, and W/L results.
//
// The kinds render differently: games are matchups with scores; events
// are informational (a name, optional end date for multi-day events,
// details, a "More info" link) and may be for every team (no team_id);
// practices are just a time and place.

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SCHEDULE_LAYOUTS = ["table", "cards", "compact"];
const SCHEDULE_SHOW = ["upcoming", "results", "all"];

// A real calendar date, or null. Years below 1000 are refused because
// Date.UTC maps 0-99 to 1900-1999.
function parseDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000) return null;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, mo, d, weekday: t.getUTCDay() };
}

// Schedule Calendar view: month grids (Sunday first) of the same rows the
// list shows, every month from the first row's to the last's, beside the
// list with a List / Calendar switch (SITE_SCRIPT). One month shows at a
// time - today's, or the nearest end - with ‹ › buttons and the arrow keys
// (SITE_SCRIPT); without the script they all show. The team filter hides
// rows, not months, so the months stay in step.
const SCHEDULE_CALENDAR = ["list", "calendar"];

// Rows ({g}) by date, then start time ("HH:MM" sorts as text; no time first).
// Mirrors _by_date_time in renderer.py.
function byDateTime(a, b) {
  const x = str(a.g.date);
  const y = str(b.g.date);
  if (x !== y) return x < y ? -1 : 1;
  const s = str(a.g.time);
  const t = str(b.g.time);
  return s < t ? -1 : s > t ? 1 : 0;
}

// `popup` (Schedule & News): {dialog(g), tag(g)}. Each item is then just its
// start time, team, and tag, and opens its popup (rendered by the caller).
function calendar(rows, teamLabel, showTeam, today, popup = null) {
  const byDay = new Map();
  const sorted = [...rows].sort(byDateTime);
  for (const { g } of sorted) {
    if (!byDay.has(g.date)) byDay.set(g.date, []);
    byDay.get(g.date).push(g);
  }
  if (!sorted.length) return "";
  const first = sorted[0].date;
  const last = sorted[sorted.length - 1].date;
  const months = [];
  for (let y = first.y, mo = first.mo; y * 12 + mo <= last.y * 12 + last.mo; mo === 12 ? ((mo = 1), y++) : mo++) months.push([y, mo]);
  const now = /^(\d{4})-(\d{2})/.exec(str(today));
  const start = now ? Math.max(0, Math.min(months.length - 1, Number(now[1]) * 12 + Number(now[2]) - (first.y * 12 + first.mo))) : 0;
  const kindClass = (g) => (g.kind === "event" ? "sb-kind-event" : g.kind === "practice" ? "sb-kind-practice" : g.kind === "news" ? "sb-kind-news" : "");
  const html = months
    .map(([y, mo], i) => {
      let busy = false;
      const lead = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
      const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const cells = Array(lead).fill('<div class="sb-cal-pad" aria-hidden="true"></div>');
      for (let day = 1; day <= days; day++) {
        const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const items = (byDay.get(iso) || [])
          .map(
            (g) =>
              `<li class="${kindClass(g)}"` +
              (showTeam ? ` data-team="${esc(str(g.team_id) || "*")}"` : "") +
              ">" +
              (popup
                ? `<a class="sb-cal-link" href="#${esc(popup.dialog(g))}" data-dialog="${esc(popup.dialog(g))}">` +
                  (clock(g.time) ? `<span class="sb-cal-time">${esc(clock(g.time))}</span>` : "") +
                  (teamLabel(g) ? `<span class="sb-cal-team">${esc(teamLabel(g))}</span>` : "") +
                  popup.tag(g) +
                  "</a>"
                : `<span class="sb-cal-time">${esc(timeLabel(g))}</span> ` + esc((showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g))) +
              "</li>"
          )
          .join("");
        if (items) busy = true;
        const weekday = WEEKDAYS[(lead + day - 1) % 7];
        cells.push(
          `<div class="sb-cal-day${items ? " sb-cal-busy" : ""}"><span class="sb-cal-date">` +
            `<span class="sb-cal-dow">${weekday} </span>${day}</span>` +
            (items ? `<ul class="sb-cal-items">${items}</ul>` : "") +
            "</div>"
        );
      }
      const head = WEEKDAYS.map((d) => `<span>${d}</span>`).join("");
      return (
        `<div class="sb-cal-month"${i === start ? "" : " data-cal-hidden"}><div class="sb-cal-nav">` +
        `<button type="button" data-cal-go="-1" aria-label="Previous month"${i === 0 ? " disabled" : ""}>‹</button>` +
        `<h3 class="sb-month">${LONG_MONTHS[mo - 1]} ${y}</h3>` +
        `<button type="button" data-cal-go="1" aria-label="Next month"${i === months.length - 1 ? " disabled" : ""}>›</button></div>` +
        `<div class="sb-cal-head" aria-hidden="true">${head}</div><div class="sb-cal-grid">${cells.join("")}</div>` +
        (busy ? "" : '<p class="sb-cal-none">Nothing this month.</p>') +
        "</div>"
      );
    })
    .join("");
  return `<div class="sb-cal" tabindex="0" aria-label="Calendar. Use the arrow keys to change the month.">${html}</div>`;
}

// Schedule "Days ahead": upcoming rows no later than today + N days.
const SCHEDULE_DAYS = [7, 14, 30, 60, 90];

// Content block heading sizes besides the default (medium, h2).
const CONTENT_HEADING_SIZES = ["small", "large", "xlarge"];
// The Content block's sponsor (`sponsor_on`): a random current sponsor from
// one level (`sponsor_level`, empty = any), on the left or right of the
// content (`sponsor_side`), taking 1/4, 1/3, 2/5, or 1/2 of the width
// (`sponsor_width`). Phones stack it under the content.
const SPONSOR_SIDES = ["left", "right"];
const SPONSOR_WIDTHS = ["25", "33", "40", "50"];

function contentSponsor(p, ctx) {
  if (p.sponsor_on !== true) return "";
  const level = str(p.sponsor_level);
  const sponsors = liveSponsors(ctx, level ? [level] : null);
  if (!sponsors.length) return placeholder(ctx, level ? `No current sponsors at the ${level} level.` : "No current sponsors.");
  // Each card is marked as sponsored, so visitors can tell it from the
  // club's own content.
  return spotlight(sponsors, true) + "</div>";
}

// "Black (14U)": a team's name and its division, wherever the website names
// a team (as the editor's teamLabel does).
const TRIM_RE = /^[ \t\n\r\f]+|[ \t\n\r\f]+$/g;
function teamName(t) {
  const division = str(obj(t).division).replace(TRIM_RE, "");
  return division ? `${str(obj(t).name)} (${division})` : str(obj(t).name);
}

// The team filter: a button per team, or a drop-down once there are more
// than TEAM_BUTTONS_MAX teams. SITE_SCRIPT runs both; without it they stay
// hidden and every row shows.
const TEAM_BUTTONS_MAX = 3;
function teamFilter(teams) {
  if (teams.length > TEAM_BUTTONS_MAX) {
    return (
      '<div class="sb-team-filter sb-team-filter-select"><label><span>Team</span>' +
      '<select class="sb-team-select" aria-label="Show one team"><option value="">All teams</option>' +
      teams.map((t) => `<option value="${esc(t.team_id)}">${esc(teamName(t) || "Team")}</option>`).join("") +
      "</select></label></div>"
    );
  }
  return (
    '<div class="sb-team-filter" role="group" aria-label="Show one team">' +
    '<button type="button" data-filter="" aria-pressed="true">All teams</button>' +
    teams.map((t) => `<button type="button" data-filter="${esc(t.team_id)}" aria-pressed="false">${esc(teamName(t) || "Team")}</button>`).join("") +
    "</div>"
  );
}

// Schedule paging: rows per page when "How many" is All.
const SCHEDULE_PAGE_SIZE = 10;

// iso + days as YYYY-MM-DD, or "" for a date that doesn't parse.
function addDays(iso, days) {
  const d = parseDate(iso);
  if (!d) return "";
  return new Date(Date.UTC(d.y, d.mo - 1, d.d + days)).toISOString().slice(0, 10);
}

// Story rows in the Schedule & News block's table and calendar have kind
// "news": not games either.
function isGame(g) {
  return g.kind !== "practice" && g.kind !== "event" && g.kind !== "news";
}

// A multi-day event's last day, if it has a real one after its first.
function eventEnd(g) {
  if (g.kind !== "event" || !(str(g.end_date) > str(g.date))) return null;
  return parseDate(g.end_date);
}

// Past once its last day is before today (an event runs to its end date).
function schedulePast(g, today) {
  const end = eventEnd(g);
  return (end ? g.end_date : str(g.date)) < today;
}

// "18:00" -> "6:00 PM". Times from before time pickers were free text and
// pass through unchanged.
function clock(value) {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(str(value));
  if (!m) return str(value);
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? "AM" : "PM"}`;
}

// "5:30 PM – 7:00 PM" for a practice or event with an end time; otherwise
// just the start.
function timeLabel(g) {
  const start = clock(g.time);
  const end = g.kind === "practice" || g.kind === "event" ? clock(g.end_time) : "";
  return start && end ? `${start} – ${end}` : start;
}

function dayLabel(date) {
  return `${WEEKDAYS[date.weekday]}, ${MONTHS[date.mo - 1]} ${date.d}`;
}

// A row's date, MM/DD/YYYY, through a multi-day event's last day.
function numericWhen(g) {
  return eventEnd(g) ? `${numericDate(g.date)} – ${numericDate(g.end_date)}` : numericDate(g.date);
}

function whenLabel(g, date) {
  const end = eventEnd(g);
  return end ? `${dayLabel(date)} – ${dayLabel(end)}` : dayLabel(date);
}

function mapsUrl(address) {
  try {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address);
  } catch {
    return ""; // a lone surrogate can't be encoded
  }
}

function matchup(g) {
  if (g.kind === "practice") return "Practice";
  if (g.kind === "event") return str(g.title) || "Event";
  if (g.kind === "news") return str(g.title) || "News";
  return (g.home_away === "away" ? "at " : "vs ") + str(g.opponent);
}

function gameResult(g) {
  const score = /^[0-9]{1,3}$/;
  if (!isGame(g)) return "";
  if (!score.test(str(g.our_score)) || !score.test(str(g.opponent_score))) return "";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  const [cls, label] = us > them ? ["win", "W"] : us < them ? ["loss", "L"] : ["tie", "T"];
  return `<span class="sb-result sb-result-${cls}">${label} ${us}–${them}</span>`;
}

// Saved venues (ctx.locations) by id.
function placesById(locations) {
  return new Map(list(locations).map((v) => [str(v.location_id), v]));
}

// A row's venue: its saved location if it has one, else the free text
// rows had before saved locations.
function place(g, places) {
  const saved = str(g.location_id) ? places.get(str(g.location_id)) : undefined;
  return saved ? { name: str(saved.name), address: str(saved.address) } : { name: str(g.location), address: str(g.address) };
}

// Photo albums (ctx.albums). Each album with photos gets its own published
// page at <basePath>photos/<album_id>/ (written by the publish Lambda), and
// news stories, games, and events link to one by album_id.
const ALBUM_ID = /^[A-Za-z0-9-]{1,64}$/;

// An album's items that can show: a usable src, and not a video that's
// still being converted (or failed to; `status`, set by the albums Lambda).
function albumPhotos(album) {
  return list(album.photos).filter((photo) => !str(photo.status) && safeUrl(photo.src) && safeUrl(photo.src) !== "#");
}

// What a grid shows for an album item: its preview (the scaled-down copy
// the editor made: a thumbnail, or a video's still frame), else the image
// itself. A video without a still frame has nothing to show.
function mediaThumb(photo) {
  const preview = safeUrl(photo.preview);
  if (preview && preview !== "#") return preview;
  return photo.type === "video" ? "" : safeUrl(photo.src);
}

// "5 photos · 1 video"
function mediaCount(photos) {
  const videos = photos.filter((photo) => photo.type === "video").length;
  const images = photos.length - videos;
  return [
    images ? `${images} photo${images === 1 ? "" : "s"}` : "",
    videos ? `${videos} video${videos === 1 ? "" : "s"}` : "",
  ].filter((part) => part).join(" · ");
}

// Albums that have a page: a usable id and at least one photo.
function albumsById(albums) {
  return new Map(
    list(albums)
      .filter((a) => ALBUM_ID.test(str(a.album_id)) && albumPhotos(a).length)
      .map((a) => [a.album_id, a])
  );
}

function albumHref(basePath, albumId) {
  return `${str(basePath)}photos/${albumId}/`;
}

// "Photos (12)" for a row (story, game, or event) linked to an album.
function photosLink(row, albums, basePath, cls) {
  const album = str(row.album_id) ? albums.get(str(row.album_id)) : undefined;
  if (!album) return "";
  return `<a class="${cls}" href="${esc(albumHref(basePath, album.album_id))}">Photos (${albumPhotos(album).length})</a>`;
}

function gameLocation(g, places) {
  const home = isGame(g) && g.home_away !== "away" && g.home_away !== "neutral";
  const venue = place(g, places);
  const name = venue.name || (home ? "Home" : "");
  const url = venue.address ? mapsUrl(venue.address) : "";
  if (url) return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name || venue.address)}</a>`;
  return esc(name);
}

// A game's tags as pills (or the single `title` label games had before
// tags). Practices and events have none.
function gameLabel(g) {
  if (!isGame(g)) return "";
  const tags = Array.isArray(g.tags) ? g.tags.filter((t) => typeof t === "string" && t) : [];
  const labels = tags.length ? tags : str(g.title) ? [g.title] : [];
  return labels.map((t) => ` <span class="sb-game-label">${esc(t)}</span>`).join("");
}

function gameNotes(g) {
  return g.kind !== "event" && str(g.notes) ? `<div class="sb-game-notes">${esc(g.notes)}</div>` : "";
}

function eventLink(g) {
  const url = g.kind === "event" ? safeUrl(g.link) : "";
  return url && url !== "#" ? `<a class="sb-game-link" href="${esc(url)}" target="_blank" rel="noopener">More info</a>` : "";
}

// Events' details: in full in the table, the first paragraph on cards
// (clamped by CSS).
function eventDetails(g, full) {
  if ((g.kind !== "event" && g.kind !== "news") || !str(g.details)) return "";
  if (full) return `<div class="sb-game-details">${paragraphs(g.details)}</div>`;
  const first = str(g.details).replace(/\r\n/g, "\n").split(/\n\s*\n/)[0].trim();
  return first ? `<p class="sb-game-details">${esc(first)}</p>` : "";
}

// pageNo: each row's page number when the list is paged.
function renderSchedule(rows, layout, teamLabel, showTeam, places, photos, pageNo = null) {
  // Club-wide events (no team) match every team in the filter.
  const teamAttr = (g) => (showTeam ? ` data-team="${esc(str(g.team_id) || "*")}"` : "");
  const pageAttrAt = (i) => (pageNo ? pageAttr(pageNo[i]) : "");
  const kindClass = (g) => (g.kind === "event" ? " sb-kind-event" : g.kind === "practice" ? " sb-kind-practice" : g.kind === "news" ? " sb-kind-news" : "");
  if (layout === "cards") {
    const cards = rows.map(({ g, date }, i) => {
      const end = eventEnd(g);
      const meta = [end ? `Through ${dayLabel(end)}` : "", esc(timeLabel(g)), gameLocation(g, places)].filter((part) => part).join(" · ");
      return (
        `<div class="sb-game-card${kindClass(g)}"${teamAttr(g)}${pageAttrAt(i)}>` +
        `<div class="sb-game-date"><span>${WEEKDAYS[date.weekday]}</span><strong>${date.d}</strong><span>${MONTHS[date.mo - 1]}</span></div>` +
        `<div class="sb-game-text">` +
        (showTeam && teamLabel(g) ? `<p class="sb-game-team">${esc(teamLabel(g))}</p>` : "") +
        `<p class="sb-game-matchup">${esc(matchup(g))}${gameLabel(g)}</p>` +
        (meta ? `<p class="sb-game-meta">${meta}</p>` : "") +
        eventDetails(g, false) +
        gameResult(g) +
        eventLink(g) +
        photos(g) +
        `</div></div>`
      );
    });
    return `<div class="sb-game-grid">${cards.join("")}</div>`;
  }
  if (layout === "compact") {
    const items = rows.map(({ g, date }, i) => {
      const when = [whenLabel(g, date), timeLabel(g)].filter((part) => part).join(" · ");
      const who = (showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g);
      return (
        `<li class="${kindClass(g).trim()}"${teamAttr(g)}${pageAttrAt(i)}><span class="sb-game-when">${esc(when)}</span>` +
        `<span class="sb-game-matchup">${esc(who)}${gameLabel(g)}</span>${gameResult(g)}${eventLink(g)}${photos(g)}</li>`
      );
    });
    return `<ul class="sb-game-list">${items.join("")}</ul>`;
  }
  // Table: one per month (by first day), like basketball-website's list.
  const hasResults = rows.some(({ g }) => gameResult(g));
  const head =
    '<thead><tr><th class="sb-col-event">Event</th><th class="sb-col-date">Date</th><th class="sb-col-time">Time</th>' +
    (showTeam ? '<th class="sb-col-team">Team</th>' : "") +
    '<th class="sb-col-place">Location</th>' +
    (hasResults ? '<th class="sb-col-result">Result</th>' : "") +
    "</tr></thead>";
  const months = [];
  rows.forEach((row, i) => {
    const key = `${row.date.y}-${row.date.mo}`;
    if (!months.length || months[months.length - 1].key !== key) months.push({ key, date: row.date, rows: [] });
    months[months.length - 1].rows.push({ ...row, i });
  });
  return months
    .map((month) => {
      const body = month.rows
        .map(
          ({ g, date, i }) =>
            `<tr class="${kindClass(g).trim()}"${teamAttr(g)}${pageAttrAt(i)}>` +
            `<td class="sb-col-event"><span class="sb-game-matchup">${esc(matchup(g))}</span>${gameLabel(g)}${gameNotes(g)}${eventDetails(g, true)}${eventLink(g)}${photos(g)}</td>` +
            `<td class="sb-col-date">${esc(numericWhen(g))}</td><td class="sb-col-time">${esc(timeLabel(g))}</td>` +
            (showTeam ? `<td class="sb-col-team">${esc(teamLabel(g))}</td>` : "") +
            `<td class="sb-col-place">${gameLocation(g, places)}</td>` +
            (hasResults ? `<td class="sb-col-result">${gameResult(g)}</td>` : "") +
            "</tr>"
        )
        .join("");
      // A month whose rows are all past page 1 starts hidden too.
      const hidden = pageNo && pageNo[month.rows[0].i] > 1 ? " data-page-hidden" : "";
      return (
        `<div class="sb-month-group"${hidden}><h3 class="sb-month">${LONG_MONTHS[month.date.mo - 1]} ${month.date.y}</h3>` +
        `<div class="sb-table-wrap"><table class="sb-schedule">${head}<tbody>${body}</tbody></table></div></div>`
      );
    })
    .join("");
}

// Roster. Players are club data (ctx.players). Only the public fields
// below are ever read, so contact details can't reach a page, and a birth
// date only when marked public; height and weight show only when the
// block opts in.

const ROSTER_LAYOUTS = ["table", "cards"];

function playerName(p) {
  return [str(p.first_name), str(p.last_name)].filter((part) => part).join(" ");
}

function hasNumber(p) {
  return /^[0-9]{1,3}$/.test(str(p.number));
}

// A player's birth date, only if marked public (the publish Lambda also
// drops it otherwise; the editor preview has every field).
function birthDate(p) {
  return p.birth_date_public === true ? formatDate(p.birth_date) : "";
}

// Grade and weight are whole numbers now; older free text shows as is.
function withUnit(value, [before, after]) {
  value = str(value);
  return /^[0-9]{1,3}$/.test(value) ? `${before}${value}${after}` : value;
}

// Numbered players first, by number, then by last and first name.
function sortRoster(players) {
  return players.sort((a, b) => {
    if (hasNumber(a) !== hasNumber(b)) return hasNumber(a) ? -1 : 1;
    if (hasNumber(a) && Number(a.number) !== Number(b.number)) return Number(a.number) - Number(b.number);
    for (const field of ["last_name", "first_name"]) {
      if (str(a[field]) < str(b[field])) return -1;
      if (str(a[field]) > str(b[field])) return 1;
    }
    return 0;
  });
}

// News & Events. Stories are club data (the News table, ctx.news);
// events come from the schedule (ctx.schedule entries of kind "event"),
// so an event is entered once and shows on both blocks. ctx.today
// (YYYY-MM-DD) decides what's current, the same way basketball-website's
// isNewsActive does: a story shows from its date until its optional end
// date, an event until its last day. Because published pages are static,
// "today" is the day of the last publish.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NEWS_LAYOUTS = ["list", "cards", "featured", "compact"];

function formatDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : "";
}

// Events soonest first, news newest first (sorts are stable in both
// languages, so ties keep their input order).
function currentPosts(posts, schedule, today, locations) {
  const places = placesById(locations);
  const events = list(schedule)
    .filter((g) => g.kind === "event" && parseDate(g.date) && !schedulePast(g, today))
    .map((g) => ({
      post_id: g.game_id,
      kind: "event",
      title: g.title,
      date: g.date,
      end_date: eventEnd(g) ? g.end_date : "",
      time: timeLabel(g),
      location: place(g, places).name,
      body: g.details,
      link: g.link,
      image: "",
      album_id: g.album_id,
    }))
    .sort((a, b) => (str(a.date) < str(b.date) ? -1 : str(a.date) > str(b.date) ? 1 : 0));
  // Stories are never tagged as events, whatever an old row says.
  const news = list(posts)
    .filter((p) => str(p.date) && str(p.date) <= today && (!str(p.end_date) || str(p.end_date) >= today))
    .map((p) => ({ ...p, kind: "news" }))
    .sort((a, b) => (str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0));
  return { events, news };
}

// "Events & news" as one list: closest to today first, on either side (an
// event already under way counts as today). A tie puts the event first;
// otherwise each list keeps its own order. Mirrors renderer.py.
export function byToday(events, news, today) {
  const day = (iso) => {
    const d = parseDate(iso);
    return d ? Date.UTC(d.y, d.mo - 1, d.d) / 86400000 : null;
  };
  const now = day(today);
  const away = (post) => {
    const d = day(post.date);
    if (now === null || d === null) return 1e9;
    return Math.max(0, post.kind === "event" ? d - now : now - d);
  };
  return [...events, ...news]
    .map((post, i) => ({ post, i, away: away(post), later: post.kind === "event" ? 0 : 1 }))
    .sort((a, b) => a.away - b.away || a.later - b.later || a.i - b.i)
    .map((row) => row.post);
}

const NEWS_PAGE_SIZE = 6;

// Schedule & News block (`feed`): games, results, practices, and events
// from ctx.schedule and current stories from ctx.news, picked by `types`,
// in one of six layouts. Mirrors renderer.py (parity).
export const FEED_TYPES = ["games", "results", "practices", "events", "news"];
export const FEED_DEFAULT_TYPES = ["games", "events", "news"];
export const FEED_LAYOUTS = ["list", "cards", "featured", "compact", "table", "calendar"];

// items ({date, upcoming}): upcoming ones first, soonest first (one
// already under way, like a multi-day event, comes before the rest), then
// past ones, newest first; an item without a date goes last in its group,
// and ties keep their input order. Mirrors upcoming_first in renderer.py.
function upcomingFirst(items) {
  const day = (iso) => {
    const d = parseDate(iso);
    return d ? Date.UTC(d.y, d.mo - 1, d.d) / 86400000 : null;
  };
  const key = (it) => {
    const d = day(it.date);
    if (d === null) return 1e9;
    return it.upcoming ? d : -d;
  };
  return items
    .map((it, i) => ({ it, i, key: key(it), later: it.upcoming ? 0 : 1 }))
    .sort((a, b) => a.later - b.later || a.key - b.key || a.i - b.i)
    .map((row) => row.it);
}

// Back / forward buttons for a paged list of `size` per page (SITE_SCRIPT
// runs them; without it every item shows).
function pager(pages, size, back = "‹ Newer", forward = "Older ›") {
  if (pages < 2) return "";
  return (
    `<div class="sb-pager" data-pages="${pages}" data-page="1" data-size="${size}">` +
    `<button type="button" data-page-go="-1" disabled>${back}</button>` +
    `<span class="sb-pager-status">Page 1 of ${pages}</span>` +
    `<button type="button" data-page-go="1">${forward}</button></div>`
  );
}

// A paged item's data-page attributes; only page 1 shows at first.
function pageAttr(n) {
  return ` data-page="${n}"` + (n > 1 ? " data-page-hidden" : "");
}

// MM/DD/YYYY: how Schedule & News shows every date.
function numericDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

// Each item reads title, then this line (its tag, the date through an
// event's last day, and the time), then postWhere's location.
function postWhen(post, withTag = true) {
  return `<p class="sb-post-meta">${withTag ? postTag(post) : ""}${esc(postWhenText(post))}</p>`;
}

function postWhenText(post) {
  let when = numericDate(post.date);
  if (post.kind === "event" && str(post.end_date) && post.end_date !== post.date) when += ` – ${numericDate(post.end_date)}`;
  return [when, str(post.time)].filter((part) => part).join(" · ");
}

// Schedule & News posts made from games and practices carry their own tag.
// Each kind's pill has its own class (and color, Website Style's tag_*_color).
function postTag(post) {
  if (post.kind === "event") return '<span class="sb-post-tag sb-tag-event">Event</span>';
  return str(post.tag) ? `<span class="sb-post-tag sb-tag-${esc(post.tag_kind)}">${esc(post.tag)}</span>` : "";
}

function postWhere(post) {
  return str(post.location) ? `<p class="sb-post-where">${esc(post.location)}</p>` : "";
}

// A game's tags and score on a Schedule & News post (markup built by the
// renderer, never typed); stories have none.
function postExtra(post) {
  return str(post.extra) ? `<span class="sb-post-extra">${post.extra}</span>` : "";
}

function postImage(post) {
  const src = safeUrl(post.image);
  return src && src !== "#" ? `<img class="sb-post-photo" src="${esc(src)}" alt="" loading="lazy">` : "";
}

function postId(post) {
  return `news-${esc(post.post_id)}`;
}

// The first paragraph; CSS clamps it to a few lines (rather than cutting
// characters here, where JS and Python count emoji differently).
function excerpt(post) {
  const first = firstParagraph(post);
  return first ? `<p class="sb-post-excerpt">${esc(first)}</p>` : "";
}

function firstParagraph(post) {
  return str(post.body).replace(/\r\n/g, "\n").split(/\n\s*\n/)[0].trim();
}

// Cards and headlines link to the story's full version on the "Link to"
// page (a List block there gives each story an id). The link is on the
// title and CSS stretches it over the whole card, so a Photos link can sit
// in the card too (links can't nest).
// Cards and rows open the item's popup (dialog: its id; SITE_SCRIPT opens
// it). Without JavaScript the link goes to the story on the "Link to" page
// (a List block there gives each story an id), or nowhere. The link is on
// the title and CSS stretches it over the whole card, so a Photos link can
// sit in the card too (links can't nest).
function postTitle(post, moreUrl, dialog = "") {
  const base = safeUrl(moreUrl);
  const href = base && base !== "#" ? `${esc(base)}#${postId(post)}` : "";
  if (dialog) return `<a class="sb-post-link" href="${href || "#" + esc(dialog)}" data-dialog="${esc(dialog)}">${esc(post.title)}</a>`;
  return href ? `<a class="sb-post-link" href="${href}">${esc(post.title)}</a>` : esc(post.title);
}

// The popup for one story or event: the whole item, and its album (up to
// 12 thumbnails, which load when it opens, and a link to the album).
function postDialog(post, dialog, albums, basePath) {
  const link = safeUrl(post.link);
  const more = link && link !== "#" ? `<p><a class="sb-button" href="${esc(link)}">More info</a></p>` : "";
  const album = str(post.album_id) ? albums.get(str(post.album_id)) : undefined;
  let strip = "";
  if (album) {
    const items = albumPhotos(album);
    const thumbs = items
      .map(mediaThumb)
      .filter((t) => t)
      .slice(0, 12)
      .map((thumb) => `<img src="${esc(thumb)}" alt="" loading="lazy">`)
      .join("");
    strip =
      `<div class="sb-dialog-album"><h3>${esc(str(album.title) || "Photos")}</h3>` +
      (thumbs ? `<div class="sb-dialog-thumbs">${thumbs}</div>` : "") +
      `<a href="${esc(albumHref(basePath, album.album_id))}">View the album (${mediaCount(items)})</a></div>`;
  }
  return (
    `<dialog class="sb-post-dialog" id="${esc(dialog)}" aria-labelledby="${esc(dialog)}-title"><div class="sb-dialog-inner">` +
    '<button type="button" class="sb-dialog-close" data-close aria-label="Close">×</button>' +
    `${postImage(post)}<h2 id="${esc(dialog)}-title">${esc(post.title)}</h2>${postExtra(post)}` +
    (str(post.team) ? `<p class="sb-post-where">${esc(post.team)}</p>` : "") +
    postWhen(post) +
    (typeof post.place_html === "string" ? (post.place_html ? `<p class="sb-post-where">${post.place_html}</p>` : "") : postWhere(post)) +
    `${paragraphs(post.body)}${more}${strip}</div></dialog>`
  );
}

function postCard(post, moreUrl, photos, cls, dialog = "", page = "") {
  const title = str(post.title) ? `<h3>${postTitle(post, moreUrl, dialog)}</h3>` : "";
  return `<div class="${cls}"${page}>${postImage(post)}<div class="sb-post-text">${title}${postExtra(post)}${postWhen(post)}${postWhere(post)}${excerpt(post)}${photos(post)}</div></div>`;
}

// dialog(post): the id of the post's popup (cards, featured, compact);
// page(post): its data-page attributes when the list is paged.
function renderPosts(posts, layout, moreUrl, photos, dialog, page = () => "") {
  // A list whose items open popups (Schedule & News): the title with its tag,
  // the date and time under it, and the place; the rest is in the popup.
  if (layout === "list" && posts.length && dialog(posts[0])) {
    return posts
      .map(
        (p) =>
          `<article class="sb-post sb-post-brief" id="${postId(p)}"${page(p)}>${postImage(p)}<div class="sb-post-text">` +
          `<h3 class="sb-post-head">${postTitle(p, moreUrl, dialog(p))}${postTag(p)}</h3>${postExtra(p)}${postWhen(p, false)}${postWhere(p)}${excerpt(p)}${photos(p)}</div></article>`
      )
      .join("");
  }
  if (layout === "list") {
    return posts
      .map(
        (p) =>
          `<article class="sb-post" id="${postId(p)}"${page(p)}>${postImage(p)}<div class="sb-post-text">` +
          `${heading("h3", p.title)}${postExtra(p)}${postWhen(p)}${postWhere(p)}${paragraphs(p.body)}${photos(p)}</div></article>`
      )
      .join("");
  }
  if (layout === "compact") {
    const rows = posts.map(
      // One line: the title (cut short to fit), its tags, the date and time,
      // and a snippet of its text in the space left (the place is in the
      // popup); the row opens the popup.
      (p) =>
        `<li${page(p)}><div class="sb-post-row"><span class="sb-post-head"><span class="sb-post-title">${postTitle(p, moreUrl, dialog(p))}</span>` +
        `${postTag(p)}${postExtra(p)}<span class="sb-post-at">${esc(postWhenText(p))}</span></span>` +
        `<span class="sb-post-snippet">${esc(firstParagraph(p))}</span>${photos(p)}</div></li>`
    );
    return `<ul class="sb-post-compact">${rows.join("")}</ul>`;
  }
  let rest = posts;
  let lead = "";
  if (layout === "featured") {
    lead = postCard(posts[0], moreUrl, photos, "sb-post-card sb-post-lead", dialog(posts[0]), page(posts[0]));
    rest = posts.slice(1);
  }
  const grid = rest.length ? `<div class="sb-post-grid">${rest.map((p) => postCard(p, moreUrl, photos, "sb-post-card", dialog(p), page(p))).join("")}</div>` : "";
  return lead + grid;
}

// Custom HTML block: the club's own HTML, filtered to safe markup. Kept:
// the tags in HTML_TAGS with only the attributes in HTML_ATTRS (links and
// images through safeUrl, numbers as digits); unknown tags are dropped but
// their text kept; HTML_DROP tags go with everything inside them. No
// class/style/id/on* attributes, so nothing can run or restyle the page.
// Stray end tags are dropped and open ones closed, so a mistake can't break
// the page around it. Mirrors sanitize_html in renderer.py exactly (parity).
const HTML_MAX = 20000;
const HTML_TAGS = new Set(["p", "br", "hr", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "blockquote",
  "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "span", "div", "code", "pre", "figure",
  "figcaption"]);
const HTML_VOID = new Set(["br", "hr", "img"]);
const HTML_DROP = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "textarea", "title", "svg", "math",
  "form", "select", "button", "head"]);
const HTML_ATTRS = { a: ["href", "title"], img: ["src", "alt", "width", "height", "title"], td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"], ol: ["start"] };
const HTML_URL_ATTRS = ["href", "src"];
const HTML_NUMBER_ATTRS = ["width", "height", "colspan", "rowspan", "start"];
const HTML_TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[ \t\n\r\f]+[^ \t\n\r\f/>"'=]+(?:[ \t\n\r\f]*=[ \t\n\r\f]*(?:"[^"]*"|'[^']*'|[^ \t\n\r\f"'=<>`]+))?)*)[ \t\n\r\f]*(\/?)>/y;
const HTML_ATTR = /([^ \t\n\r\f/>"'=]+)(?:[ \t\n\r\f]*=[ \t\n\r\f]*(?:"([^"]*)"|'([^']*)'|([^ \t\n\r\f"'=<>`]+)))?/g;
const HTML_ENTITY = /&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});)/g;
const HTML_DIGITS = /^[0-9]{1,4}$/;

// Text between tags: entities kept, a bare & or < > escaped.
function htmlText(text) {
  return text.replace(HTML_ENTITY, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// A few common entities decoded, so esc() doesn't double them (others stay
// as text, e.g. &#106;avascript: never becomes a scheme).
function htmlAttrValue(raw) {
  return raw.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// </name, ASCII letters in either case (no Unicode case folding, which
// differs between Python and JS).
function htmlClose(name) {
  return new RegExp("</" + [...name].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join(""), "g");
}

export function sanitizeHtml(value) {
  // Code points, as Python slices them.
  const source = Array.from(str(value)).slice(0, HTML_MAX).join("");
  const out = [];
  const stack = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const lt = source.indexOf("<", i);
    if (lt === -1) {
      out.push(htmlText(source.slice(i)));
      break;
    }
    out.push(htmlText(source.slice(i, lt)));
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (source.startsWith("<!", lt) || source.startsWith("<?", lt)) {
      const end = source.indexOf(">", lt);
      i = end === -1 ? n : end + 1;
      continue;
    }
    HTML_TAG.lastIndex = lt;
    const m = HTML_TAG.exec(source);
    if (!m) {
      out.push("&lt;");
      i = lt + 1;
      continue;
    }
    i = HTML_TAG.lastIndex;
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (HTML_DROP.has(name)) {
      if (!closing) {
        const close = htmlClose(name);
        close.lastIndex = i;
        const end = close.exec(source);
        if (!end) {
          i = n;
        } else {
          const gt = source.indexOf(">", end.index);
          i = gt === -1 ? n : gt + 1;
        }
      }
      continue;
    }
    if (!HTML_TAGS.has(name)) continue;
    if (closing) {
      if (stack.includes(name)) {
        while (stack.length) {
          const top = stack.pop();
          out.push(`</${top}>`);
          if (top === name) break;
        }
      }
      continue;
    }
    const attrs = [];
    const allowed = HTML_ATTRS[name] || [];
    const seen = new Set();
    for (const a of m[3].matchAll(HTML_ATTR)) {
      const key = a[1].toLowerCase();
      if (!allowed.includes(key) || seen.has(key)) continue;
      seen.add(key);
      const raw = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] || "";
      let attrValue = htmlAttrValue(raw);
      if (HTML_URL_ATTRS.includes(key)) {
        attrValue = safeUrl(attrValue);
        if (!attrValue) continue;
      } else if (HTML_NUMBER_ATTRS.includes(key) && !HTML_DIGITS.test(attrValue)) {
        continue;
      }
      attrs.push(` ${key}="${esc(attrValue)}"`);
    }
    if (name === "img" && !attrs.some((a) => a.startsWith(' src="'))) continue;
    out.push(`<${name}${attrs.join("")}>`);
    if (!HTML_VOID.has(name)) stack.push(name);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join("");
}

// Video block: a YouTube video. Only the 11-character video ID is taken
// from the link (watch, youtu.be, shorts, live, embed), plus a start time;
// the player URL is built here on YouTube's privacy-enhanced domain, so a
// link can never embed anything else. Mirrors renderer.py (parity).
const YOUTUBE_URL =
  /^[ \t\n\r\f]*https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#][^ \t\n\r\f]*)?[ \t\n\r\f]*$/;
const YOUTUBE_START = /[?&#](?:t|start)=([0-9]{1,6})/;
const VIDEO_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

export function youtubeEmbed(value) {
  const url = str(value);
  const m = YOUTUBE_URL.exec(url);
  if (!m) return "";
  const start = YOUTUBE_START.exec(url);
  return `https://www.youtube-nocookie.com/embed/${m[1]}` + (start ? `?start=${Number(start[1])}` : "");
}

// The block type a block is drawn as (Photos draws as an older block), so
// layout exceptions like the Image's own width apply.
function drawnAs(type, p) {
  if (type === "photos") return own(PHOTO_SOURCES, str(p.source)) ? PHOTO_SOURCES[str(p.source)] : "gallery";
  if (type === "image" && own(PHOTO_SOURCES, str(p.source))) return PHOTO_SOURCES[str(p.source)];
  return type;
}

// Photos block: one block for photos uploaded into it (the Gallery), one
// album's photos, or all albums as cards. It renders exactly as the older
// gallery / album / albums blocks do (same classes, same HTML), so pages
// using those keep their look and editing one turns it into this block.
const PHOTO_SOURCES = { upload: "gallery", album: "album", albums: "albums" };

// Sponsors (ctx.sponsors, ctx.sponsor_tiers), as basketball-website shows
// them: by the club's tiers in order (unknown tiers last, under "Other
// sponsors"), or one Spotlight sponsor, picked at random by SITE_SCRIPT on
// each visit (without it, the first).
const SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];

// Payments block: the ways to pay the club from Club Info's payment methods
// (ctx.info.payments, checked and normalized by the sites Lambda), all of
// them or those for one purpose. The platform takes no money; each card
// says where to send it and links to the service when it has a link.
const PAYMENT_KINDS = { venmo: "Venmo", paypal: "PayPal", zelle: "Zelle", cashapp: "Cash App", check: "Check", link: "Pay online" };
const PAYMENT_PURPOSES = ["support", "donation"];
const PAYMENT_LAYOUTS = ["cards", "list"];
const PAYMENT_QR_KINDS = ["venmo", "paypal", "zelle", "cashapp"];
const PAYMENT_EXAMPLES = [
  { kind: "venmo", account: "YourClub", note: "Put your player's name in the memo." },
  { kind: "zelle", account: "treasurer@yourclub.org" },
  { kind: "check", account: "Your Club Inc." },
  { kind: "link", label: "Donate by card", url: "/" },
];
// Services with a standard payment link: only the name is saved (the sites
// Lambda checks it), and the link is built here from it, so a name can't
// point anywhere else. (Zelle has none: payments start in the payer's bank.)
const PAYMENT_NAMES = {
  venmo: [/^@?([A-Za-z0-9_-]{5,30})$/, "https://account.venmo.com/pay?recipients={}", "@{}"],
  cashapp: [/^[$]?([A-Za-z][A-Za-z0-9_]{0,19})$/, "https://cash.app/${}", "${}"],
  paypal: [/^(?:paypal[.]me\/)?([A-Za-z0-9]{1,20})$/, "https://paypal.me/{}", "paypal.me/{}"],
};

function paymentDetail(m, info) {
  const kind = m.kind;
  const account = str(m.account);
  if (Object.hasOwn(PAYMENT_NAMES, kind)) {
    const [pattern, url, shown] = PAYMENT_NAMES[kind];
    const found = pattern.exec(account);
    if (!found) return "";
    const name = found[1];
    return `<a href="${esc(url.replace("{}", () => name))}" target="_blank" rel="noopener">${esc(shown.replace("{}", () => name))}</a>`;
  }
  if (kind === "zelle") {
    // Zelle's own link (the one its QR code opens), when the club gave it.
    const url = safeUrl(m.url);
    const link = url.startsWith("https://") ? ` <a href="${esc(url)}" target="_blank" rel="noopener">Open Zelle</a>` : "";
    return (account ? `Send to <strong>${esc(account)}</strong> with Zelle in your bank's app.` : "") + link;
  }
  if (kind === "check") {
    // Checks go to the club's mailing address (Club Info).
    const mail = str(obj(info).mailing_address);
    return (
      (account ? `Make checks payable to <strong>${esc(account)}</strong>` : "") +
      (mail ? `</p><p class="sb-pay-account">Mail to:<br>${esc(mail).replace(/\n/g, "<br>")}` : "")
    );
  }
  const url = safeUrl(m.url);
  return url && url !== "#" ? `<a href="${esc(url)}" target="_blank" rel="noopener">Pay online</a>` : "";
}

function paymentCard(m, info) {
  const kind = m.kind;
  const title = (kind === "link" ? str(m.label) : "") || PAYMENT_KINDS[kind];
  const detail = paymentDetail(m, info);
  // The app's QR code (an uploaded image), to scan with a phone.
  const qr = PAYMENT_QR_KINDS.includes(kind) ? safeUrl(m.qr) : "";
  return (
    `<div class="sb-pay-method sb-pay-${kind}"><h3>${esc(title)}</h3>` +
    (detail ? `<p class="sb-pay-account">${detail}</p>` : "") +
    (str(m.note) ? `<p class="sb-pay-note">${esc(m.note)}</p>` : "") +
    (qr.startsWith("https://") ? `<img class="sb-pay-qr" src="${esc(qr)}" alt="${PAYMENT_KINDS[kind]} QR code" loading="lazy">` : "") +
    "</div>"
  );
}

const SPONSOR_LAYOUTS = ["tiers", "cards", "spotlight"];

// A sponsor shows from its start_date through its end_date (either may be
// empty); a date that isn't a real one counts as empty.
export function sponsorActive(s, today) {
  const start = parseDate(s.start_date) ? str(s.start_date) : "";
  const end = parseDate(s.end_date) ? str(s.end_date) : "";
  return (!start || start <= today) && (!end || today <= end);
}

// A block's chosen levels (a list of names), or null for every level.
function sponsorLevels(value) {
  const levels = Array.isArray(value) ? value.filter((v) => typeof v === "string" && v) : [];
  return levels.length ? levels : null;
}

// Named sponsors showing today, in their order; only those at `levels`
// when given.
function liveSponsors(ctx, levels = null) {
  const today = str(ctx.today);
  return list(ctx.sponsors)
    .filter((s) => str(s.name) && sponsorActive(s, today) && (levels === null || levels.includes(str(s.tier))))
    .sort((a, b) => num(a.order) - num(b.order) || (str(a.name) < str(b.name) ? -1 : str(a.name) > str(b.name) ? 1 : 0));
}

// Every sponsor as a Spotlight card, the first shown: SITE_SCRIPT shows one
// at random on each visit.
function spotlight(sponsors, marked = false) {
  const cards = sponsors.map((s, i) => sponsorCard(s, "sb-sponsor-spotlight", str(s.tier), i > 0, marked)).join("");
  return `<div class="sb-spotlight" data-spotlight>${cards}`;
}

// `marked` adds a "Sponsored" line at the bottom of the card.
function sponsorCard(s, cls, tier = "", hidden = false, marked = false) {
  const logo = safeUrl(s.logo);
  const image = logo && logo !== "#" ? `<img class="sb-sponsor-logo" src="${esc(logo)}" alt="" loading="lazy">` : "";
  const site = safeUrl(s.website);
  const link = site && site !== "#" ? `<a class="sb-sponsor-link" href="${esc(site)}" rel="noopener">Visit website →</a>` : "";
  return (
    `<div class="${cls}"${hidden ? " hidden" : ""}>${image}<div class="sb-sponsor-text">` +
    (tier ? `<span class="sb-sponsor-tier">${esc(tier)}</span>` : "") +
    `<h3>${esc(s.name)}</h3>` +
    (str(s.kind) ? `<p class="sb-sponsor-kind">${esc(s.kind)}</p>` : "") +
    link +
    "</div>" +
    (marked ? '<p class="sb-sponsored-label">Sponsored</p>' : "") +
    "</div>"
  );
}

const RENDERERS = {
  hero(block, p) {
    const image = cssUrl(p.image);
    const classes = [`sb-align-${p.align === "left" ? "left" : "center"}`];
    if (image) classes.push("sb-has-image");
    let inner = `<h1>${esc(p.heading)}</h1>`;
    if (str(p.subheading)) inner += `<p class="sb-lead">${esc(p.subheading)}</p>`;
    inner += button(p.buttonText, p.buttonUrl);
    const style = image ? ` style="background-image:url('${esc(image)}')"` : "";
    return section(block, classes, inner, style);
  },

  text(block, p) {
    return section(block, [], `<div class="sb-narrow">${blockHeading(p)}${markdown(p.body)}</div>`);
  },

  // Image: one picture, or (`source`: upload / album / albums) the photos a
  // Photos block shows, drawn exactly as it draws them.
  image(block, p, ctx) {
    const aligned = IMAGE_ALIGNS.includes(p.image_align) ? [`sb-imgal-${p.image_align}`] : [];
    if (own(PHOTO_SOURCES, str(p.source))) {
      const kind = PHOTO_SOURCES[str(p.source)];
      return RENDERERS[kind]({ ...block, type: kind, layout: [...(block.layout || []), ...aligned] }, p, ctx);
    }
    const src = safeUrl(p.src);
    const ownWidth = imageOwnWidth(p);
    const classes = [
      ...(ownWidth ? [`sb-width-${ownWidth}`] : []),
      ...(IMAGE_SIZES.includes(p.image_size) ? [`sb-img-${p.image_size}`] : []),
      ...aligned,
    ];
    if (!src) {
      const empty = placeholder(ctx, "Add an image");
      return empty ? section(block, classes, empty) : "";
    }
    const caption = str(p.caption) ? `<figcaption>${esc(p.caption)}</figcaption>` : "";
    const figure = `<figure class="sb-figure"><img src="${esc(src)}" alt="${esc(p.alt)}" loading="lazy">${caption}</figure>`;
    return section(block, classes, figure);
  },

  features(block, p) {
    // Collapsible unless turned off: a card with a title and text shows its
    // title and opens to its text (<details>, so no script is needed).
    const fold = p.collapse !== false;
    const card = (item) => {
      const title = heading("h3", item.title);
      const text = markdown(item.text);
      if (fold && title && text) return `<details class="sb-card sb-card-fold"><summary>${title}</summary>${text}</details>`;
      return `<div class="sb-card">${title}${text}</div>`;
    };
    const cards = list(p.items).map(card).join("");
    return section(block, [], `${blockHeading(p)}<div class="${fold ? "sb-grid sb-grid-fold" : "sb-grid"}">${cards}</div>`);
  },

  gallery(block, p, ctx) {
    const images = list(p.images)
      .filter((item) => safeUrl(item.src))
      .map((item) => `<img src="${esc(safeUrl(item.src))}" alt="${esc(item.alt)}" loading="lazy">`)
      .join("");
    const body = images ? `<div class="sb-gallery">${images}</div>` : placeholder(ctx, "Add some photos");
    return section(block, [], blockHeading(p) + body);
  },

  cta(block, p) {
    return section(block, [], blockHeading(p) + markdown(p.text) + button(p.buttonText, p.buttonUrl));
  },

  contact(block, p, ctx) {
    const info = obj(ctx.info);
    const shown = Array.isArray(p.show) ? p.show.filter((v) => CONTACT_SHOW.includes(v)) : ["email", "phone", "address"];
    // Always Club Info's; what older blocks typed in is ignored.
    const email = str(info.email);
    const phone = str(info.phone);
    const street = str(info.street_address);
    const address = str(info.mailing_address);
    const lines = (text) => esc(text.replace(/\r\n/g, "\n")).replace(/\n/g, "<br>");
    const rows = [];
    if (shown.includes("email") && email) {
      rows.push(`<li><span>Email</span><a href="mailto:${esc(email.trim())}">${esc(email)}</a></li>`);
    }
    if (shown.includes("phone") && phone) {
      rows.push(`<li><span>Phone</span><a href="tel:${esc(phone.replace(/[^0-9+]/g, ""))}">${esc(phone)}</a></li>`);
    }
    if (shown.includes("street") && street) {
      const url = mapsUrl(street);
      const text = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${lines(street)}</a>` : lines(street);
      rows.push(`<li><span>Street address</span><div>${text}</div></li>`);
    }
    if (shown.includes("address") && address) {
      rows.push(`<li><span>Mailing address</span><div>${lines(address)}</div></li>`);
    }
    const layout = CONTACT_LAYOUTS.includes(p.layout) ? p.layout : "list";
    const cls = layout === "list" ? "sb-contact" : `sb-contact sb-contact-${layout}`;
    const details = rows.length ? `<ul class="${cls}">${rows.join("")}</ul>` : "";
    let socials = "";
    if (shown.includes("socials")) {
      const links = SOCIAL_LINKS.map(([key, label]) => [safeUrl(info[key]), label, key])
        .filter(([url]) => url && url !== "#")
        .map(socialLink);
      socials = links.length ? `<p class="sb-socials">${links.join("")}</p>` : "";
    }
    const which = STAFF_FILTERS.includes(p.staff) ? p.staff : "";
    let people = which ? staffCards(staffPeople(ctx.staff, which), STAFF_FIELDS) : "";
    if (which && !people) people = placeholder(ctx, "No staff to show yet: turn on “Show on the website” in the Staff tab.");
    return section(block, [], `<div class="sb-narrow">${blockHeading(p)}${details}${socials}</div>${people}`);
  },
  // Content block: a heading (large = the page title, h1; else h2), text,
  // an optional button, and an optional background photo, every part
  // optional. Alignment, spacing, and a background tint come from the
  // block's Layout. It replaces the older hero / text / cta blocks, which
  // still render for pages that have them.
  content(block, p, ctx) {
    const image = cssUrl(p.image);
    const size = CONTENT_HEADING_SIZES.includes(p.heading_size) ? p.heading_size : "";
    const large = size === "large" || size === "xlarge";
    const text = markdown(p.text);
    const head = heading(large ? "h1" : size === "small" ? "h3" : "h2", p.heading);
    const rest =
      (text ? `<div class="sb-content-text">${text}</div>` : "") +
      // The "Show a button" toggle; blocks from before it show one when it has text.
      (p.show_button !== false ? button(p.buttonText, p.buttonUrl) : "");
    const inner = head + rest;
    const sponsor = contentSponsor(p, ctx);
    if (!inner && !image && !sponsor) {
      const empty = placeholder(ctx, "Add a heading or some text.");
      return empty ? section(block, [], empty) : "";
    }
    const classes = [...(large ? ["sb-content-large"] : []), ...(size === "xlarge" ? ["sb-content-xlarge"] : []), ...(image ? ["sb-has-image"] : [])];
    const style = image ? ` style="background-image:url('${esc(image)}')"` : "";
    let body = `<div class="sb-content-body">${inner}</div>`;
    if (sponsor) {
      const side = SPONSOR_SIDES.includes(p.sponsor_side) ? p.sponsor_side : "right";
      const width = SPONSOR_WIDTHS.includes(p.sponsor_width) ? p.sponsor_width : "33";
      classes.push(`sb-split-${side}`, `sb-split-${width}`);
      // The heading runs the block's full width; the text and button share
      // the row under it with the sponsor.
      body =
        (head ? `<div class="sb-content-body sb-content-head">${head}</div>` : "") +
        `<div class="sb-content-split"><div class="sb-content-body">${rest}</div><aside class="sb-content-sponsor">${sponsor}</aside></div>`;
    }
    return section(block, classes, body, style);
  },
  legal(block, p, ctx) {
    const labels = Object.fromEntries(LEGAL_LINKS);
    const key = str(p.key);
    if (!Object.hasOwn(labels, key)) return "";
    const label = labels[key];
    return section(block, [], `<div class="sb-narrow"><h1>${label}</h1>${markdown(obj(ctx.info)[key])}</div>`);
  },
  payments(block, p, ctx) {
    const info = obj(ctx.info);
    const purpose = PAYMENT_PURPOSES.includes(p.purpose) ? p.purpose : "";
    const layout = PAYMENT_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    let methods = list(info.payments).filter(
      (m) => typeof m.kind === "string" && Object.hasOwn(PAYMENT_KINDS, m.kind) && (!purpose || (Array.isArray(m.purposes) && m.purposes.includes(purpose)))
    );
    // Nothing to show: the editor preview draws dimmed examples so the
    // layout can be judged; published pages skip the block.
    const example = !methods.length;
    if (example) {
      if (!ctx.preview) return "";
      methods = PAYMENT_EXAMPLES;
    }
    const cards = methods.map((m) => paymentCard(m, info)).join("");
    const cls = `sb-pay sb-pay-${layout}` + (example ? " sb-pay-example" : "");
    return section(block, [], blockHeading(p) + `<div class="${cls}">${cards}</div>`);
  },
  sponsors(block, p, ctx) {
    const tiers = Array.isArray(ctx.sponsor_tiers) ? ctx.sponsor_tiers.filter((t) => typeof t === "string" && t) : SPONSOR_TIERS;
    // `levels`: only sponsors at these levels (every level when empty).
    const levels = sponsorLevels(p.levels);
    const sponsors = liveSponsors(ctx, levels);
    const layout = SPONSOR_LAYOUTS.includes(p.layout) ? p.layout : "tiers";
    const shownTiers = levels ? tiers.filter((t) => levels.includes(t)) : tiers;
    let body;
    if (!sponsors.length) {
      body = '<p class="sb-post-empty">No sponsors listed yet.</p>';
    } else if (layout === "spotlight") {
      const name = str(obj(ctx.tags).name);
      const thanks = name ? `<p class="sb-sponsor-thanks">Thank you for supporting ${esc(name)}.</p>` : "";
      const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
      body = `${spotlight(sponsors)}${thanks}</div>${more}`;
    } else if (layout === "cards") {
      // One grid of cards, each with its level; no level headings.
      body = '<div class="sb-sponsor-grid">' + sponsors.map((s) => sponsorCard(s, "sb-sponsor", str(s.tier))).join("") + "</div>";
    } else {
      const tiers = shownTiers;
      const groups = tiers.map((tier) => [tier, sponsors.filter((s) => str(s.tier) === tier)]);
      groups.push(["Other sponsors", sponsors.filter((s) => !tiers.includes(str(s.tier)))]);
      body = groups
        .filter(([, group]) => group.length)
        .map(
          ([tier, group]) =>
            `<h3 class="sb-sponsor-group">${esc(tier)}</h3><div class="sb-sponsor-grid">` +
            group.map((s) => sponsorCard(s, "sb-sponsor")).join("") +
            "</div>"
        )
        .join("");
    }
    return section(block, [], blockHeading(p) + body);
  },
  photos(block, p, ctx) {
    const kind = own(PHOTO_SOURCES, str(p.source)) ? PHOTO_SOURCES[str(p.source)] : "gallery";
    return RENDERERS[kind]({ ...block, type: kind }, p, ctx);
  },
  staff(block, p, ctx) {
    const which = STAFF_FILTERS.includes(p.which) ? p.which : "all";
    const layout = STAFF_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    const fields = Array.isArray(p.fields) ? p.fields.filter((f) => STAFF_FIELDS.includes(f)) : [...STAFF_FIELDS];
    const people = staffPeople(ctx.staff, which);
    if (!people.length) {
      const empty = placeholder(ctx, "No staff to show yet: turn on “Show on the website” in Edit Access.");
      return empty ? section(block, [], blockHeading(p) + empty) : "";
    }
    let body;
    if (layout === "cards") {
      body = staffCards(people, fields);
    } else if (layout === "list" || layout === "list2") {
      // The compact list, in one column or (list2) two, one on phones.
      const items = people.map((m) => {
        const image = fields.includes("photo") ? staffPhoto(m, "sb-staff-avatar") : "";
        const title = fields.includes("title") ? str(m.title) || roleTitle(m) : "";
        const links = staffLinks(m, fields);
        return (
          `<li>${image}<div><strong>${esc(m.name)}</strong>` +
          (title ? `<span class="sb-staff-title">${esc(title)}</span>` : "") +
          (links.length ? `<span class="sb-staff-links">${links.join("")}</span>` : "") +
          (fields.includes("bio") ? paragraphs(m.bio) : "") +
          "</div></li>"
        );
      });
      body = `<ul class="sb-staff-list${layout === "list2" ? " sb-staff-list-2" : ""}">${items.join("")}</ul>`;
    } else {
      const cols = [
        ["title", "Role"],
        ["phone", "Phone"],
        ["email", "Email"],
      ].filter(([key]) => fields.includes(key));
      const head = "<th>Name</th>" + cols.map(([, label]) => `<th>${label}</th>`).join("");
      const rows = people.map((m) => {
        const cells = [`<td>${esc(m.name)}</td>`];
        for (const [key] of cols) {
          cells.push(key === "title" ? `<td>${esc(str(m.title) || roleTitle(m))}</td>` : `<td>${staffLinks(m, [key]).join("")}</td>`);
        }
        return `<tr>${cells.join("")}</tr>`;
      });
      body = `<div class="sb-table-wrap"><table class="sb-staff-table"><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
    }
    return section(block, [], blockHeading(p) + body);
  },
  news(block, p, ctx) {
    const layout = NEWS_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    const show = ["news", "events"].includes(p.show) ? p.show : "both";
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    const current = currentPosts(ctx.news, ctx.schedule, str(ctx.today), ctx.locations);
    const events = current.events;
    // News always pages, never one endless list: "How many" per page for
    // blocks that still have one, else NEWS_PAGE_SIZE. Only current stories
    // show (from "Goes up" to "Comes down"); past ones never do. Events go
    // by themselves once their day has passed.
    const news = current.news;
    const pageSize = limit || NEWS_PAGE_SIZE;
    const albums = albumsById(ctx.albums);
    const photos = (post) => photosLink(post, albums, ctx.basePath, "sb-post-photos");
    // Every layout but List (which shows the whole item) opens a popup.
    const dialog = (post) => (layout === "list" ? "" : `sb-dlg-${block.id}-${str(post.post_id)}`);
    // Events & news: one list, closest to today first, paged like news.
    const groups = [];
    if (show === "both") groups.push(["News", byToday(events, news, str(ctx.today))]);
    else groups.push(show === "events" ? ["Upcoming events", events] : ["News", news]);
    const filled = groups
      .map(([label, posts]) => [label, pageSize && label === "News" ? posts : limit ? posts.slice(0, limit) : posts])
      .filter(([, posts]) => posts.length);
    const renderGroup = (label, posts) => {
      if (!(pageSize && label === "News")) {
        return `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog)}</div>`;
      }
      const page = (post) => {
        const n = Math.floor(posts.indexOf(post) / pageSize) + 1;
        return ` data-page="${n}"` + (n > 1 ? " data-page-hidden" : "");
      };
      const pages = Math.ceil(posts.length / pageSize);
      return `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog, page)}</div>` + pager(pages, pageSize);
    };
    let body = filled
      .map(([label, posts]) => (filled.length > 1 ? `<h3 class="sb-post-group">${label}</h3>` : "") + renderGroup(label, posts))
      .join("");
    if (layout !== "list") {
      body += filled.flatMap(([, posts]) => posts.map((post) => postDialog(post, dialog(post), albums, ctx.basePath))).join("");
    }
    if (!body) body = `<p class="sb-post-empty">${show === "events" ? "No upcoming events." : "No news right now."}</p>`;
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], blockHeading(p) + body + more);
  },
  schedule(block, p, ctx) {
    const layout = SCHEDULE_LAYOUTS.includes(p.layout) ? p.layout : "table";
    const show = SCHEDULE_SHOW.includes(p.show) ? p.show : "upcoming";
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    const today = str(ctx.today);
    const team = str(p.team);
    const teams = new Map(list(ctx.teams).map((t) => [str(t.team_id), t]));
    const teamLabel = (g) => (str(g.team_id) ? teamName(teams.get(str(g.team_id))) : g.kind === "event" ? "All teams" : "");

    // A one-team block also shows the club-wide events.
    let rows = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team || (g.kind === "event" && !str(g.team_id))));
    if (show === "upcoming") rows = rows.filter(({ g }) => !schedulePast(g, today));
    if (show === "results") rows = rows.filter(({ g }) => schedulePast(g, today));
    const days = SCHEDULE_DAYS.map(String).includes(str(p.days)) ? Number(p.days) : 0;
    const cutoff = days && show !== "results" ? addDays(today, days) : "";
    if (cutoff) rows = rows.filter(({ g }) => g.date <= cutoff);
    rows.sort((a, b) => (a.g.date < b.g.date ? -1 : a.g.date > b.g.date ? 1 : 0));
    if (show === "results") rows.reverse();
    // Paging: every row, "How many" per page; otherwise "How many" is a cap.
    const pageSize = p.paging === "on" ? limit || SCHEDULE_PAGE_SIZE : 0;
    if (limit && !pageSize) rows = rows.slice(0, limit);
    const pages = pageSize ? Math.ceil(rows.length / pageSize) : 0;
    const pageNo = pages > 1 ? rows.map((_, i) => Math.floor(i / pageSize) + 1) : null;

    // The team filter appears when the block shows every team and more
    // than one is on it; without JavaScript every row just stays visible.
    const showTeam = !team;
    const present = new Set(rows.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => str(t.team_id) && present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter = showTeam && filterTeams.length > 1 ? teamFilter(filterTeams) : "";

    const empty = { upcoming: "Nothing scheduled right now.", results: "No results yet.", all: "Nothing on the schedule yet." }[show];
    let body = rows.length
      ? renderSchedule(rows, layout, teamLabel, showTeam, placesById(ctx.locations), (g) =>
          photosLink(g, albumsById(ctx.albums), ctx.basePath, "sb-game-link"), pageNo
        )
      : `<p class="sb-post-empty">${empty}</p>`;
    if (pageNo) {
      const [back, forward] = show === "results" ? ["‹ Newer", "Older ›"] : ["‹ Earlier", "Later ›"];
      body = `<div class="sb-paged">${body}</div>` + pager(pages, pageSize, back, forward);
    }
    const first = SCHEDULE_CALENDAR.includes(p.calendar) ? p.calendar : "";
    if (first && rows.length) {
      const pane = (view, html) => `<div class="sb-view" data-view-pane="${view}"${first === view ? "" : " data-view-hidden"}>${html}</div>`;
      const toggle =
        '<div class="sb-view-toggle" role="group" aria-label="View">' +
        [
          ["list", "List"],
          ["calendar", "Calendar"],
        ]
          .map(([view, label]) => `<button type="button" data-view="${view}" aria-pressed="${first === view ? "true" : "false"}">${label}</button>`)
          .join("") +
        "</div>";
      body = toggle + pane("list", body) + pane("calendar", calendar(rows, teamLabel, showTeam, ctx.today));
    }
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], blockHeading(p) + filter + body + more);
  },
  // Schedule & News: the club's games, results, practices, events, and
  // stories (`types`), for one team or all (club-wide events and stories
  // always show). Table and Calendar go by date (newest first when only
  // past items show); the other layouts closest to today first. Every
  // layout pages except the calendar.
  feed(block, p, ctx) {
    const layout = FEED_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    const types = Array.isArray(p.types) ? FEED_TYPES.filter((t) => p.types.includes(t)) : FEED_DEFAULT_TYPES;
    const today = str(ctx.today);
    const team = str(p.team);
    const teams = new Map(list(ctx.teams).map((t) => [str(t.team_id), t]));
    const teamLabel = (g) => (str(g.team_id) ? teamName(teams.get(str(g.team_id))) : g.kind === "event" ? "All teams" : "");
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    const days = SCHEDULE_DAYS.map(String).includes(str(p.days)) ? Number(p.days) : 0;
    const cutoff = days ? addDays(today, days) : "";
    const kindOf = (g) => {
      const past = schedulePast(g, today);
      if (g.kind === "practice") return past ? "" : "practices";
      if (g.kind === "event") return past ? "" : "events";
      return past ? "results" : "games";
    };
    const rows = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team || (g.kind === "event" && !str(g.team_id))))
      .filter(({ g }) => types.includes(kindOf(g)) && (!cutoff || kindOf(g) === "results" || g.date <= cutoff))
      .sort(byDateTime);
    const stories = types.includes("news") ? currentPosts(ctx.news, [], today, ctx.locations).news : [];
    const upcomingTypes = types.some((t) => t === "games" || t === "practices" || t === "events");

    // The team filter: a block for every team with more than one on it.
    const showTeam = !team;
    const filterOn = showTeam && p.team_filter !== "off";
    const present = new Set(rows.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => str(t.team_id) && present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter = filterOn && filterTeams.length > 1 ? teamFilter(filterTeams) : "";

    const albums = albumsById(ctx.albums);
    const places = placesById(ctx.locations);
    // Table and Calendar: stories as rows of their own kind.
    const dated = [
      ...rows,
      ...stories
        .map((post) => ({ g: { kind: "news", game_id: post.post_id, title: post.title, date: post.date, details: post.body, album_id: post.album_id }, date: parseDate(post.date) }))
        .filter(({ date }) => date),
    ].sort(byDateTime);
    if (!upcomingTypes) dated.reverse();
    // Games, practices, and events as posts beside the stories.
    const toPost = ({ g }) => ({
      post_id: g.game_id,
      kind: g.kind === "event" ? "event" : "",
      tag: g.kind === "event" ? "" : g.kind === "practice" ? "Practice" : schedulePast(g, today) ? "Result" : "Game",
      tag_kind: g.kind === "event" ? "" : g.kind === "practice" ? "practice" : schedulePast(g, today) ? "result" : "game",
      title: (showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g),
      date: g.date,
      end_date: eventEnd(g) ? g.end_date : "",
      time: timeLabel(g),
      location: place(g, places).name,
      body: g.kind === "event" ? g.details : g.notes,
      link: g.kind === "event" ? g.link : "",
      image: "",
      album_id: g.album_id,
      extra: gameLabel(g) + gameResult(g),
      // For the popup: the place with its map link (renderer-built markup),
      // and the team when the title leaves it out (a one-team block).
      place_html: gameLocation(g, places),
      team: showTeam ? "" : teamLabel(g),
    });
    // The calendar: each item is its start time, team, and tag, and opens a
    // popup with everything (rendered after the calendar).
    const storyById = new Map(stories.map((post) => [str(post.post_id), post]));
    const asPost = (g) => (g.kind === "news" ? { ...obj(storyById.get(str(g.game_id))), tag: "News", tag_kind: "news" } : toPost({ g }));
    const calDialog = (g) => `sb-dlg-${block.id}-cal-${str(g.game_id)}`;
    const calendarView = () =>
      calendar(dated, teamLabel, showTeam, ctx.today, { dialog: calDialog, tag: (g) => postTag(asPost(g)) }) +
      dated.map(({ g }) => postDialog(asPost(g), calDialog(g), albums, ctx.basePath)).join("");
    const empty = '<p class="sb-post-empty">Nothing to show right now.</p>';
    let body;
    if (layout === "calendar") {
      body = dated.length ? calendarView() : empty;
    } else if (layout === "table") {
      // Upcoming rows first, soonest first, then past ones, newest first.
      const ordered = upcomingFirst(
        dated.map((row) => ({ row, date: row.g.date, upcoming: row.g.kind !== "news" && !schedulePast(row.g, today) }))
      ).map((it) => it.row);
      const pageSize = limit || SCHEDULE_PAGE_SIZE;
      const pages = Math.ceil(ordered.length / pageSize);
      const pageNo = pages > 1 ? ordered.map((_, i) => Math.floor(i / pageSize) + 1) : null;
      body = ordered.length
        ? renderSchedule(ordered, "table", teamLabel, showTeam, places, (g) => photosLink(g, albums, ctx.basePath, "sb-game-link"), pageNo)
        : empty;
      if (pageNo) body = `<div class="sb-paged">${body}</div>` + pager(pages, pageSize, "‹ Previous", "Next ›");
    } else {
      const items = upcomingFirst(
        [
          ...rows.map((row) => ({ post: toPost(row), date: row.g.date, upcoming: kindOf(row.g) !== "results", team: str(row.g.team_id) || "*" })),
          ...stories.map((post) => ({ post: { ...post, tag: "News", tag_kind: "news" }, date: str(post.date), upcoming: false, team: "*" })),
        ]
      );
      const posts = items.map((it) => it.post);
      const pageSize = limit || NEWS_PAGE_SIZE;
      const pages = Math.ceil(posts.length / pageSize);
      const attrs = (post) => {
        const i = posts.indexOf(post);
        return (filterOn ? ` data-team="${esc(items[i].team)}"` : "") + (pages > 1 ? pageAttr(Math.floor(i / pageSize) + 1) : "");
      };
      const dialog = (post) => `sb-dlg-${block.id}-${str(post.post_id)}`;
      const photos = (post) => photosLink(post, albums, ctx.basePath, "sb-post-photos");
      body = posts.length
        ? `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog, attrs)}</div>` +
          pager(pages, pageSize, "‹ Previous", "Next ›") +
          posts.map((post) => postDialog(post, dialog(post), albums, ctx.basePath)).join("")
        : empty;
    }
    // A List / Calendar switch beside the list layouts (`calendar`: which first).
    const first = layout !== "calendar" && SCHEDULE_CALENDAR.includes(p.calendar) ? p.calendar : "";
    if (first && dated.length) {
      const pane = (view, html) => `<div class="sb-view" data-view-pane="${view}"${first === view ? "" : " data-view-hidden"}>${html}</div>`;
      const toggle =
        '<div class="sb-view-toggle" role="group" aria-label="View">' +
        [
          ["list", "List"],
          ["calendar", "Calendar"],
        ]
          .map(([view, label]) => `<button type="button" data-view="${view}" aria-pressed="${first === view ? "true" : "false"}">${label}</button>`)
          .join("") +
        "</div>";
      body = toggle + pane("list", body) + pane("calendar", calendarView());
    }
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], blockHeading(p) + filter + body + more);
  },
  // Every album with photos, newest first, each linking to its own page.
  albums(block, p, ctx) {
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    let albums = [...albumsById(ctx.albums).values()].sort((a, b) =>
      str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0
    );
    if (limit) albums = albums.slice(0, limit);
    const cards = albums.map((a) => {
      const photos = albumPhotos(a);
      const meta = [formatDate(a.date), mediaCount(photos)].filter((part) => part).join(" · ");
      const cover = photos.map(mediaThumb).find((src) => src);
      return (
        `<a class="sb-album-card" href="${esc(albumHref(ctx.basePath, a.album_id))}">` +
        (cover
          ? `<img class="sb-album-cover" src="${esc(cover)}" alt="" loading="lazy">`
          : '<div class="sb-album-cover sb-album-nocover"></div>') +
        `<div class="sb-album-text"><h3>${esc(str(a.title) || "Photos")}</h3><p class="sb-post-meta">${esc(meta)}</p></div></a>`
      );
    });
    const body = cards.length ? `<div class="sb-album-grid">${cards.join("")}</div>` : '<p class="sb-post-empty">No photo albums yet.</p>';
    return section(block, [], blockHeading(p) + body);
  },
  // One album's photos: the page each album gets, or a block on any page.
  album(block, p, ctx) {
    const album = albumsById(ctx.albums).get(str(p.album));
    if (!album) {
      const empty = placeholder(ctx, "Choose a photo album that has photos.");
      return empty ? section(block, [], empty) : "";
    }
    const date = formatDate(album.date);
    // Grids load the previews; a photo opens in full, a video plays in place
    // (with its still frame as the poster until then).
    const photos = albumPhotos(album)
      .map((photo) => {
        const src = esc(safeUrl(photo.src));
        const thumb = esc(mediaThumb(photo));
        const caption = str(photo.caption) ? `<figcaption>${esc(photo.caption)}</figcaption>` : "";
        if (photo.type === "video") {
          const poster = thumb ? ` poster="${thumb}"` : "";
          return (
            `<figure class="sb-album-photo sb-album-video"><video src="${src}"${poster} controls playsinline preload="${thumb ? "none" : "metadata"}"></video>` +
            `${caption}</figure>`
          );
        }
        return `<figure class="sb-album-photo"><a href="${src}" target="_blank" rel="noopener"><img src="${thumb}" alt="${esc(photo.caption)}" loading="lazy"></a>${caption}</figure>`;
      })
      .join("");
    return section(
      block,
      [],
      `<h2>${esc(str(album.title) || "Photos")}</h2>` +
        (date ? `<p class="sb-post-meta">${esc(date)}</p>` : "") +
        paragraphs(album.description) +
        `<div class="sb-album-photos">${photos}</div>`
    );
  },
  video(block, p, ctx) {
    const src = youtubeEmbed(p.url);
    if (!src) {
      const empty = placeholder(ctx, "Paste a YouTube link.");
      return empty ? section(block, [], blockHeading(p) + empty) : "";
    }
    const title = str(p.heading) || "YouTube video";
    const caption = str(p.caption) ? `<p class="sb-video-caption">${esc(p.caption)}</p>` : "";
    // The editor's preview is a sandboxed frame with no origin, where
    // YouTube's player won't load (it needs to know the site), so the
    // preview shows the video's thumbnail instead. Published pages play it.
    const id = src.slice(src.indexOf("/embed/") + 7, src.indexOf("/embed/") + 18);
    const player = ctx.preview
      ? `<div class="sb-video sb-video-preview"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="">` +
        '<span class="sb-video-play" aria-hidden="true"></span><span class="sb-video-note">Plays on the published site</span></div>'
      : `<div class="sb-video"><iframe src="${esc(src)}" title="${esc(title)}" loading="lazy" allow="${VIDEO_ALLOW}" ` +
        'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>';
    return section(block, [], blockHeading(p) + player + caption);
  },
  html(block, p, ctx) {
    const content = sanitizeHtml(p.html);
    if (/^[ \t\n\r\f]*$/.test(content)) {
      const empty = placeholder(ctx, "Add some HTML.");
      return empty ? section(block, [], empty) : "";
    }
    return section(block, [], `<div class="sb-rich">${content}</div>`);
  },
  // One or more teams' rosters, in the order picked (props.teams; older
  // blocks have one props.team). With two or more, each team's roster has
  // its name above it.
  roster(block, p, ctx) {
    const layout = ROSTER_LAYOUTS.includes(p.layout) ? p.layout : "table";
    const showSize = p.size === "show";
    const teams = rosterTeams(p);
    if (!teams.length) {
      const empty = placeholder(ctx, "Choose the teams for this roster.");
      return empty ? section(block, [], blockHeading(p) + empty) : "";
    }
    const names = new Map(list(ctx.teams).map((t) => [str(t.team_id), teamName(t)]));
    const rosterOf = (team, i) =>
      rosterBody(
        sortRoster(list(ctx.players).filter((x) => str(x.team_id) === team && playerName(x))),
        layout,
        showSize,
        `sb-dlg-${block.id}-${i}`
      );
    const body =
      teams.length === 1
        ? rosterOf(teams[0], 0)
        : teams
            .map((team, i) => {
              const name = names.get(team) || "";
              return `<div class="sb-roster-team">${name ? `<h3 class="sb-roster-team-name">${esc(name)}</h3>` : ""}${rosterOf(team, i)}</div>`;
            })
            .join("");
    return section(block, [], blockHeading(p) + body);
  },
};

// A Roster block's teams, in order, each once.
function rosterTeams(p) {
  const ids = Array.isArray(p.teams) ? p.teams : [p.team];
  const out = [];
  for (const id of ids) {
    const team = str(id);
    if (team && !out.includes(team)) out.push(team);
  }
  return out;
}

// A player's photo (or their number on a tint), number, and details line,
// shared by roster cards and the table's popups.
function playerParts(x, showSize) {
  const photo = safeUrl(x.photo);
  const image =
    photo && photo !== "#"
      ? `<img class="sb-player-photo" src="${esc(photo)}" alt="" loading="lazy">`
      : `<div class="sb-player-photo sb-player-nophoto">${hasNumber(x) ? esc(x.number) : ""}</div>`;
  const sizes = showSize ? [str(x.height), withUnit(x.weight, ["", " lb"])] : [];
  const born = birthDate(x) ? `Born ${birthDate(x)}` : "";
  const meta = [str(x.position), withUnit(x.grade, ["Grade ", ""]), born, ...sizes].filter((part) => part);
  return {
    image,
    number: hasNumber(x) ? `<p class="sb-player-number">#${esc(x.number)}</p>` : "",
    meta: meta.length ? `<p class="sb-player-meta">${esc(meta.join(" · "))}</p>` : "",
  };
}

// One team's players, as a table or cards. In the table each name opens a
// popup with the player's photo, details, and bio (dialog ids start with
// `ids`; SITE_SCRIPT opens them, as News & Events popups).
function rosterBody(players, layout, showSize, ids) {
  let body;
  if (!players.length) {
    body = '<p class="sb-post-empty">Roster coming soon.</p>';
  } else if (layout === "cards") {
    const cards = players.map((x) => {
      const { image, number, meta } = playerParts(x, showSize);
      return `<div class="sb-player">${image}<div class="sb-player-text">${number}<h3>${esc(playerName(x))}</h3>${meta}${paragraphs(x.bio)}</div></div>`;
    });
    body = `<div class="sb-roster-grid">${cards.join("")}</div>`;
  } else {
    // The Born column shows only when someone on the team has a public birth date.
    const showBorn = players.some((x) => birthDate(x));
    const head =
      "<thead><tr><th>#</th><th>Name</th><th>Position</th><th>Grade</th>" +
      (showBorn ? "<th>Born</th>" : "") +
      (showSize ? "<th>Height</th><th>Weight (lb)</th>" : "") +
      "</tr></thead>";
    const rows = players.map(
      (x, i) =>
        `<tr><td class="sb-roster-number">${hasNumber(x) ? esc(x.number) : ""}</td>` +
        `<td><a class="sb-player-link" href="#${esc(`${ids}-${i}`)}" data-dialog="${esc(`${ids}-${i}`)}">${esc(playerName(x))}</a></td>` +
        `<td>${esc(x.position)}</td><td>${esc(x.grade)}</td>` +
        (showBorn ? `<td>${esc(birthDate(x))}</td>` : "") +
        (showSize ? `<td>${esc(x.height)}</td><td>${esc(x.weight)}</td>` : "") +
        "</tr>"
    );
    const dialogs = players.map((x, i) => {
      const id = `${ids}-${i}`;
      const { image, number, meta } = playerParts(x, showSize);
      return (
        `<dialog class="sb-post-dialog sb-player-dialog" id="${esc(id)}" aria-labelledby="${esc(id)}-title"><div class="sb-dialog-inner">` +
        '<button type="button" class="sb-dialog-close" data-close aria-label="Close">×</button>' +
        `<div class="sb-player-detail">${image}<div class="sb-player-text">${number}` +
        `<h2 id="${esc(id)}-title">${esc(playerName(x))}</h2>${meta}${paragraphs(x.bio)}</div></div></div></dialog>`
      );
    });
    body = `<div class="sb-table-wrap"><table class="sb-roster">${head}<tbody>${rows.join("")}</tbody></table></div>${dialogs.join("")}`;
  }
  return body;
}

// Club info tags: {{club.email}}, {{club.instagram}}, ... in any block text
// or link, filled from the club's Club Info (ctx.info, live club data) and
// its name. Filled before escaping and URL checks, so a tag can't get round
// either. Unknown tags stay as typed, so a typo shows on the page.
const CLUB_TAG = /\{\{\s*club\.([a-z_]+)\s*\}\}/g;
export const CLUB_INFO_KEYS = ["email", "phone", "street_address", "mailing_address", "website", "instagram", "x", "facebook", "tiktok", "youtube", "threads", "privacy", "terms"];
// The club's privacy policy and terms: Markdown text in Club Info, each
// published as its own page (legalPages) and linked from every page's
// footer when set. Not tags: they're whole documents.
const LEGAL_LINKS = [
  ["privacy", "Privacy policy"],
  ["terms", "Terms"],
];
const LEGAL_KEYS = LEGAL_LINKS.map(([key]) => key);

const hasLegal = (info, key) => /[^ \t\n\r\f]/.test(str(obj(info)[key]));

// The page each legal text gets, at legal/<key>/ (page paths are one
// segment, so no club page can collide). Not in the nav.
export function legalPages(info) {
  return LEGAL_LINKS.filter(([key]) => hasLegal(info, key)).map(([key, label]) => ({
    page_id: `legal-${key}`,
    title: label,
    path: `legal/${key}`,
    showInNav: false,
    blocks: [{ id: `legal-${key}`, type: "legal", props: { key } }],
  }));
}

export function clubTags(site, info) {
  info = obj(info);
  return {
    name: str(obj(site).name),
    ...Object.fromEntries(CLUB_INFO_KEYS.filter((k) => !LEGAL_KEYS.includes(k)).map((k) => [k, str(info[k])])),
  };
}

function fillTags(value, tags) {
  if (typeof value === "string") {
    return value.replace(CLUB_TAG, (match, key) => (Object.prototype.hasOwnProperty.call(tags, key) ? tags[key] : match));
  }
  if (Array.isArray(value)) return value.map((v) => fillTags(v, tags));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillTags(v, tags)]));
  return value;
}

// [classes, style] for a block's Background panel (Layout): a colored or
// photo box around the content, with an optional border and rounded
// corners. Only listed values, a hex color, or a safe photo URL get in.
function panel(p) {
  if (p.layout_bg_on !== true) return [[], ""];
  const classes = ["sb-lay-panel"];
  let style = "";
  if (p.layout_bg_kind === "photo") {
    const url = cssUrl(p.layout_bg_photo);
    if (url) {
      classes.push("sb-lay-panel-photo");
      style = `background-image:linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.45)),url('${esc(url)}')`;
    }
  } else if (p.layout_bg_color === "custom" && HEX_COLOR.test(str(p.layout_bg_hex))) {
    classes.push("sb-lay-panel-custom");
    style = `--sb-panel-bg:${p.layout_bg_hex}`;
  } else {
    const kind = ["accent", "secondary"].includes(p.layout_bg_color) ? p.layout_bg_color : "light";
    classes.push(`sb-lay-panel-${kind}`);
  }
  if (p.layout_border === true) classes.push("sb-lay-panel-border");
  if (p.layout_rounded === true) {
    classes.push("sb-lay-panel-rounded");
    if (["small", "large"].includes(p.layout_radius)) classes.push(`sb-lay-panel-r-${p.layout_radius}`);
  }
  return [classes, style];
}

// A block's layout classes: its own Layout choice, else the site's.
function layoutClasses(type, p, theme) {
  const classes = [];
  // Text alignment (Content's content_align; blocks from before it keep
  // their Layout layout_align), else the site's.
  if (type !== "hero") {
    const own = LAYOUT_ALIGN.includes(p.content_align) ? p.content_align : p.layout_align;
    const align = LAYOUT_ALIGN.includes(own) ? own : theme.block_align;
    if (align !== "left") classes.push(`sb-lay-${align}`);
  }
  // Block alignment (Layout's layout_position, else the site's
  // block_position): the block's column moves left or right; centered, as
  // always, without a class.
  const position = BLOCK_POSITIONS.includes(p.layout_position) ? p.layout_position : theme.block_position;
  if (position !== "center") classes.push(`sb-pos-${position}`);
  if (type !== "image" || !imageOwnWidth(p)) {
    const width = LAYOUT_WIDTH.includes(p.layout_width) ? p.layout_width : theme.block_width;
    if (width !== "normal") classes.push(`sb-lay-w-${width}`);
  }
  const spacing = LAYOUT_SPACING.includes(p.layout_spacing) ? p.layout_spacing : theme.block_spacing;
  if (spacing !== "normal") classes.push(`sb-lay-sp-${spacing}`);
  if (LAYOUT_BACKGROUND.includes(p.layout_background)) classes.push(`sb-lay-bg-${p.layout_background}`);
  return classes;
}

export function renderBlock(block, ctx) {
  block = obj(block);
  const type = str(block.type);
  if (!Object.prototype.hasOwnProperty.call(RENDERERS, type)) return "";
  const props = ctx.tags ? fillTags(obj(block.props), ctx.tags) : obj(block.props);
  const layout = ctx.theme ? layoutClasses(drawnAs(type, props), props, ctx.theme) : [];
  const [panelClasses, panelStyle] = panel(props);
  return RENDERERS[type]({ id: str(block.id), type, layout: [...layout, ...panelClasses], panelStyle }, props, ctx);
}

export function sortPages(pages) {
  return [...list(pages)].sort((a, b) => {
    const byOrder = num(a.order) - num(b.order);
    if (byOrder) return byOrder;
    const pa = str(a.path);
    const pb = str(b.path);
    return pa < pb ? -1 : pa > pb ? 1 : 0;
  });
}

// A page can be a link to another website (`link`: an https URL, like an
// outside store): only a menu item, which opens that website in a new tab.
// It isn't a page: publishing writes nothing for it.
// The menu: each shown page's link, in order. A divider page is a line (or
// its title as a small label); a child page goes in a sub-menu under the
// page before it (a drop-down in the top header, indented in a sidebar), or
// stays on its own when there's no page before it. Without dividers or
// children it's the original list of links. Mirrors nav_items in
// renderer.py (parity).
function navItems(pages, page, basePath) {
  const out = [];
  let group = null; // { parent, children, active }
  const flush = () => {
    if (!group) return;
    out.push(
      group.children.length
        ? `<div class="sb-nav-group${group.active ? " sb-has-active" : ""}">${group.parent}<div class="sb-nav-sub">${group.children.join("")}</div></div>`
        : group.parent
    );
    group = null;
  };
  for (const p of sortPages(pages)) {
    if (p.showInNav === false) continue;
    if (p.divider === true) {
      flush();
      const label = str(p.title);
      out.push(label ? `<span class="sb-nav-divider sb-nav-label">${esc(label)}</span>` : '<span class="sb-nav-divider" role="separator"></span>');
      continue;
    }
    const current = str(p.page_id) === str(page.page_id);
    const link = externalLink(p);
    const href = link ? esc(link) + '" target="_blank" rel="noopener' : esc(pageHref(basePath, p));
    const a = `<a href="${href}" data-page-id="${esc(p.page_id)}"${current ? ' class="sb-active"' : ""}>${esc(str(p.title) || "Untitled")}</a>`;
    if (p.child === true && group) {
      group.children.push(a);
      if (current) group.active = true;
      continue;
    }
    flush();
    group = { parent: a, children: [], active: current };
  }
  flush();
  return out;
}

// Whether the header stays put while the page scrolls (site.css
// .sb-header-fixed). The side menu's sidebar always does.
// Table of contents (Website Style's `toc`, on unless "off"): links to each
// block with a heading, once a page has TOC_MIN of them. With the top header
// it's a column on the left of wide screens; otherwise (and on phones) a bar
// along the top of the content. Mirrors toc_* in renderer.py.
const TOC_MIN = 3;
function tocText(block, tags) {
  const props = tags ? fillTags(obj(block.props), tags) : obj(block.props);
  return str(props.heading).replace(TRIM_RE, "");
}
function tocId(block) {
  return `sb-${str(block.id)}`;
}
function tocNav(blocks, tags) {
  return (
    '<nav class="sb-toc" aria-label="On this page"><p class="sb-toc-title">On this page</p><ul>' +
    blocks.map((block) => `<li><a href="#${esc(tocId(block))}">${esc(tocText(block, tags))}</a></li>`).join("") +
    "</ul></nav>"
  );
}

export function headerFixed(theme) {
  if (theme.nav === "side") return false;
  return theme.header_fixed === "on" || (theme.header_fixed === "" && theme.nav === "split");
}

export function externalLink(page) {
  const link = str(obj(page).link).replace(/^[ \t]+|[ \t]+$/g, "");
  return /^https:\/\/[^ \t\n\r\f"'<>]+$/.test(link) ? link : "";
}

export function pageHref(basePath, page) {
  const path = str(page.path);
  return basePath + (path ? `${path}/` : "");
}

export function resolveTheme(theme) {
  theme = obj(theme);
  const color = (key) => (HEX_COLOR.test(str(theme[key])) ? theme[key] : DEFAULT_THEME[key]);
  const fonts = Object.prototype.hasOwnProperty.call(FONT_PAIRS, str(theme.fonts)) ? theme.fonts : DEFAULT_THEME.fonts;
  const nav = Object.prototype.hasOwnProperty.call(NAV_LAYOUTS, str(theme.nav)) ? theme.nav : DEFAULT_THEME.nav;
  const resolved = { primary: color("primary"), background: color("background"), text: color("text"), fonts, nav };
  for (const [key] of EXTRA_COLORS) {
    resolved[key] = HEX_COLOR.test(str(theme[key])) ? theme[key] : "";
  }
  for (const [key, , choices, fallback] of STYLE_VARS) {
    const value = str(theme[key]);
    const ok = choices === "color" ? own(STYLE_COLORS, value) || HEX_COLOR.test(value) : own(choices, value);
    resolved[key] = ok ? value : fallback;
  }
  for (const [key, choices] of Object.entries(LAYOUT_DEFAULTS)) {
    resolved[key] = choices.includes(str(theme[key])) ? theme[key] : choices[0];
  }
  resolved.header_style = HEADER_STYLES.includes(str(theme.header_style)) ? theme.header_style : HEADER_STYLES[0];
  resolved.header_logo_size = LOGO_SIZES.includes(str(theme.header_logo_size)) ? theme.header_logo_size : LOGO_SIZES[0];
  resolved.header_tagline = str(theme.header_tagline);
  resolved.header_custom = theme.header_custom === "on" ? "on" : "";
  const headerColor = (key, named, fallback) => {
    const value = str(theme[key]);
    return own(named, value) || HEX_COLOR.test(value) ? value : fallback;
  };
  resolved.header_bg = headerColor("header_bg", HEADER_BGS, "page");
  resolved.header_text = headerColor("header_text", HEADER_TEXTS, "auto");
  for (const [key, choices] of Object.entries(HEADER_SETTINGS)) {
    const value = str(theme[key]);
    resolved[key] = choices.includes(value) ? value : choices[0];
  }
  for (const key of FOOTER_OPTIONS) {
    resolved[key] = theme[key] === "on" ? "on" : "";
  }
  for (const key of ["heading_font", "body_font"]) {
    resolved[key] = own(FONTS, str(theme[key])) ? theme[key] : "";
  }
  return resolved;
}

// The text-style CSS variables a resolved theme sets (only changed ones),
// after the optional extra colors that are set.
export function styleVars(theme) {
  const extra = EXTRA_COLORS.filter(([key]) => theme[key])
    .map(([key, cssVar]) => `;${cssVar}:${theme[key]}`)
    .join("");
  return (
    extra +
    STYLE_VARS.filter(([key, , , fallback]) => theme[key] !== fallback)
      .map(([key, cssVar, choices]) => `;${cssVar}:${choices === "color" ? STYLE_COLORS[theme[key]] || theme[key] : choices[theme[key]]}`)
      .join("") +
    // Result and Practice tags are soft (a tint, words in the text color)
    // until they're given a color; then their words are the tags' own.
    SOFT_TAGS.filter(([key]) => theme[key] !== "auto")
      .map(([, cssVar]) => `;${cssVar}:var(--sb-tag-text, var(--sb-on-primary, #fff))`)
      .join("")
  );
}

const SOFT_TAGS = [
  ["tag_result_color", "--sb-tag-result-text"],
  ["tag_practice_color", "--sb-tag-practice-text"],
];

// ctx: { basePath, cssHref | inlineCss, preview, year, today, news, staff, schedule, teams, players, locations, albums }
function header(theme, siteName, logo, basePath, nav, topSignIn) {
  const img = logo ? `<img class="sb-logo" src="${esc(logo)}" alt="">` : "";
  const menu =
    topSignIn +
    `<button type="button" class="sb-menu-button" aria-controls="sb-nav" aria-expanded="false">Menu</button>` +
    `<nav class="sb-nav" id="sb-nav">${nav}</nav></div></header>`;
  // The club's own header settings (HEADER_SETTINGS), as classes site.css reads.
  if (theme.header_custom === "on") {
    const tagline = theme.header_tagline ? `<span class="sb-tagline">${esc(theme.header_tagline)}</span>` : "";
    const filled = theme.header_bg !== "page";
    const bg = own(HEADER_BGS, theme.header_bg) ? HEADER_BGS[theme.header_bg] : theme.header_bg;
    const auto = filled && theme.header_bg !== "light" ? "var(--sb-on-primary, #fff)" : "";
    const text = theme.header_text === "auto" ? auto : own(HEADER_TEXTS, theme.header_text) ? HEADER_TEXTS[theme.header_text] : theme.header_text;
    const vars = [bg && `--sb-hdr-bg:${bg}`, text && `--sb-hdr-text:${text}`].filter(Boolean).join(";");
    const classes = [
      "sb-header sb-hdr",
      ...(filled ? ["sb-hdr-filled"] : []),
      `sb-hdr-title-${theme.header_title_size}`,
      `sb-hdr-${theme.header_title_align}`,
      `sb-hdr-icon-${theme.header_icon_size}`,
      `sb-hdr-links-${theme.header_links}`,
      ...(theme.header_icon_place === "corner" ? ["sb-hdr-corner"] : []),
    ].join(" ");
    return (
      `<header class="${classes}"${vars ? ` style="${esc(vars)}"` : ""}><div class="sb-inner"><a class="sb-brand" href="${esc(basePath)}">${theme.header_icon === "on" ? img : ""}` +
      `<span class="sb-brand-text"><span class="sb-brand-name">${esc(siteName)}</span>${tagline}</span></a>` +
      menu
    );
  }
  if (theme.header_style === "banner" && theme.nav !== "side") {
    const tagline = theme.header_tagline ? `<span class="sb-tagline">${esc(theme.header_tagline)}</span>` : "";
    return (
      `<header class="sb-header sb-header-banner sb-logo-${theme.header_logo_size}"><div class="sb-inner">` +
      `<a class="sb-brand" href="${esc(basePath)}">${img}` +
      `<span class="sb-brand-text"><span class="sb-brand-name">${esc(siteName)}</span>${tagline}</span></a>` +
      menu
    );
  }
  return `<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="${esc(basePath)}">${img}${esc(siteName)}</a>` + menu;
}

function footer(theme, siteName, year, info, basePath) {
  info = obj(info);
  let extras = "";
  if (theme.footer_contact) {
    const email = str(info.email);
    const phone = str(info.phone);
    const links =
      (email ? `<a href="mailto:${esc(email.trim())}">${esc(email)}</a>` : "") +
      (phone ? `<a href="tel:${esc(phone.replace(/[^0-9+]/g, ""))}">${esc(phone)}</a>` : "");
    extras += links ? `<span class="sb-footer-contact">${links}</span>` : "";
  }
  if (theme.footer_socials) {
    const links = SOCIAL_LINKS.map(([key, label]) => [safeUrl(info[key]), label, key])
      .filter(([url]) => url && url !== "#")
      .map(socialLink)
      .join("");
    extras += links ? `<span class="sb-socials">${links}</span>` : "";
  }
  const legal = LEGAL_LINKS.filter(([key]) => hasLegal(info, key))
    .map(([key, label]) => `<a href="${esc(pageHref(basePath, { path: `legal/${key}` }))}">${label}</a>`)
    .join("");
  extras += legal ? `<span class="sb-footer-legal">${legal}</span>` : "";
  const copyright = `&copy; ${year} ${esc(siteName)}`;
  if (!extras) return `<footer class="sb-footer"><div class="sb-inner">${copyright}</div></footer>`;
  return `<footer class="sb-footer"><div class="sb-inner sb-footer-full"><span>${copyright}</span>${extras}</div></footer>`;
}

export function renderPage(site, pages, page, ctx) {
  site = obj(site);
  page = obj(page);
  const theme = resolveTheme(site.theme);
  const pair = fontStacks(theme);
  const siteName = str(site.name) || "Untitled site";
  const pageTitle = str(page.title) || "Untitled";
  const title = str(page.path) ? `${pageTitle} | ${siteName}` : siteName;
  const description = str(page.description) || str(site.description);
  // The club icon: beside the name in the header, and the browser-tab icon.
  const logo = safeUrl(site.logo) === "#" ? "" : safeUrl(site.logo);
  const fontsUrl =
    "https://fonts.googleapis.com/css2?" +
    pageFamilies(theme, pair).map((f) => `family=${f.replace(/ /g, "+")}:wght@400;600;700`).join("&") +
    "&display=swap";

  const navLinks = navItems(pages, page, ctx.basePath);
  // Families and staff sign in on the editor's origin (see "Two origins").
  // Where it shows and its words: Website Style's Sign-in link settings.
  const signIn = safeUrl(ctx.signInUrl);
  const hasSignIn = signIn && signIn !== "#";
  const place = theme.header_signin;
  const signInLink = (cls) => `<a class="${cls}" href="${esc(signIn)}">${esc(SIGNIN_LABELS[theme.header_signin_label])}</a>`;
  const split = theme.nav === "split";
  if (hasSignIn && place !== "hidden" && !(split && place === "header")) navLinks.push(signInLink("sb-signin"));
  const topSignIn = hasSignIn && split && (place === "header" || place === "both") ? signInLink("sb-signin sb-signin-top") : "";
  const nav = navLinks.join("");

  ctx = { ...ctx, tags: clubTags(site, ctx.info), theme };
  // The table of contents: every block with a heading, once there are
  // TOC_MIN of them; each gets an id to link to.
  const rendered = list(page.blocks)
    .map((block) => [obj(block), renderBlock(block, ctx)])
    .filter(([, html]) => html);
  const entries = theme.toc === "off" ? [] : rendered.filter(([block, html]) => html.startsWith("<section ") && tocText(block, ctx.tags));
  const toc = entries.length >= TOC_MIN;
  let main = rendered
    .map(([block, html]) => (toc && entries.some(([b]) => b === block) ? html.replace("<section ", `<section id="${esc(tocId(block))}" `) : html))
    .join("\n");
  if (!main && ctx.preview) main = '<div class="sb-inner"><div class="sb-empty">This page has no blocks yet.</div></div>';

  const lines = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    description ? `<meta name="description" content="${esc(description)}">` : null,
    logo ? `<link rel="icon" href="${esc(logo)}">` : null,
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    `<link rel="stylesheet" href="${esc(fontsUrl)}">`,
    typeof ctx.inlineCss === "string"
      ? `<style>${ctx.inlineCss}</style>`
      : `<link rel="stylesheet" href="${esc(ctx.cssHref)}">`,
    `<style>:root{--sb-primary:${theme.primary};--sb-bg:${theme.background};--sb-text:${theme.text};` +
      `--sb-heading-font:${pair.heading};--sb-body-font:${pair.body}${styleVars(theme)}}</style>`,
    `<script>${SITE_SCRIPT}</script>`,
    "</head>",
    `<body class="sb-nav-${theme.nav}${headerFixed(theme) ? " sb-header-fixed" : ""}">`,
    header(theme, siteName, logo, ctx.basePath, nav, topSignIn),
    // Header + side menu: the page and footer in one box that scrolls on its
    // own, so the header and sidebar stay put (site.css .sb-page).
    split ? '<div class="sb-page">' : null,
    toc ? '<div class="sb-toc-wrap">' : null,
    toc ? tocNav(entries.map(([block]) => block), ctx.tags) : null,
    "<main>",
    main,
    "</main>",
    toc ? "</div>" : null,
    footer(theme, siteName, ctx.year, ctx.info, ctx.basePath),
    split ? "</div>" : null,
    "</body>",
    "</html>",
  ];
  return lines.filter((line) => line !== null).join("\n") + "\n";
}
