// COPY of frontend/src/render/render.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Renders a site's pages to static HTML. A port of
// backend/functions/publish/renderer.py: test_renderer_parity.py requires
// identical output, so change both together.

import { SPORT_ART } from "./sportArt.js";

const SAFE_SCHEME_RE = /^(https?:|mailto:|tel:)/i;
const BLANK_LINE_RE = /\n\s*\n/;
const WORD_CHAR_RE = /^[A-Za-z0-9]$/;
const WHITESPACE_RE = /[ \t\n\r]+/;
const ISO_DATE_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const YEAR_MONTH_RE = /^(\d{4})-(\d{2})/;
const CLOCK_RE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const UP_TO_3_DIGITS_RE = /^[0-9]{1,3}$/;
const LOWER_LETTER_RE = /[a-z]/;
const ONE_TO_99_RE = /^[1-9][0-9]?$/;
const UP_TO_2_DIGITS_RE = /^[0-9]{1,2}$/;
const ITEM_ID_RE = /^[a-f0-9]{12}$/;
const BLANK_RE = /^[ \t\n\r\f]*$/;
const GA_ID_RE = /^G-[A-Z0-9]{4,12}$/;
const PIXEL_ID_RE = /^[0-9]{6,20}$/;
const NEWLINE_RE = /\r\n|\r|\n/;
const NOT_BLANK_RE = /[^ \t\n\r\f]/;
const HTTPS_LINK_RE = /^https:\/\/[^ \t\n\r\f"'<>]+$/;

// `fit` scales the big heading sizes (--sb-fit): 1 suits Athletic's narrow
// letters; wider fonts are drawn smaller. "modern" is the retired default,
// which saved themes carry whether or not anyone picked it (resolveTheme).
export const FONT_PAIRS = {
  athletic: {
    label: "Athletic",
    families: ["Barlow Condensed", "Barlow"],
    heading: "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif",
    body: "'Barlow', system-ui, sans-serif",
  },
  clean: {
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
  fonts: "athletic",
  nav: "top",
};

// Where the page links go: a top bar, a left sidebar (top bar on phones), or
// "split": the header on top and the links in a sidebar under it.
export const NAV_LAYOUTS = { top: "Top header", side: "Left sidebar", split: "Header and left sidebar" };

// Header & footer. Defaults (the "bar" header, no footer extras) render the
// original. The banner (logo, name, tagline) is top-header only. The footer
// can add Club Info's contacts and social links.
export const HEADER_STYLES = ["bar", "banner"];
export const LOGO_SIZES = ["m", "s", "l"];
const FOOTER_OPTIONS = ["footer_contact", "footer_socials"];
// Header settings (Website Style > Header), used once header_custom is "on";
// until then the bar or banner renders as always. Each list's first value is
// its default. The Sign-in link's place and words apply either way.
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
  header_signin_icon: ["", "on", "only"],
  // Keep the header in place while the page scrolls: "" is the layout's own
  // way (Header + side menu yes, the top header no).
  header_fixed: ["", "on", "off"],
  toc: ["", "off"],
  // A band across the top of every page but Home with the page's title.
  page_title: ["", "accent", "page", "text", "secondary", "light", "on_primary"],
};
// Page background (Website Style's Colors): a gradient down the page color,
// and an uploaded picture (`bg_image`) filling the page or large at the left.
export const PAGE_BG_SETTINGS = { bg_gradient: ["", "on"], bg_image_place: ["cover", "left"], bg_image_fade: ["", "soft"] };
export const SIGNIN_LABELS = { in: "Sign in", up: "Sign up", both: "Sign in / Sign up" };
// Header background and text: a site color or hex. "page" = no fill; "auto"
// text = the text color on page/light, white otherwise.
export const HEADER_BGS = {
  page: "",
  light: "var(--sb-surface, color-mix(in srgb, var(--sb-text) 5%, var(--sb-bg)))",
  accent: "var(--sb-primary)",
  secondary: "var(--sb-secondary, var(--sb-primary))",
};
export const HEADER_TEXTS = { auto: "", text: "var(--sb-text)", white: "#fff", accent: "var(--sb-primary)", secondary: "var(--sb-secondary, var(--sb-primary))" };

// Text styles: [theme key, CSS variable, choices, default]. The default
// writes nothing (site.css falls back to the original look), and only listed
// values reach the page. A text style's font: the heading font (unset), the
// body font, or any of FONTS (added below).
const FONT_CHOICES = { heading: "", body: "var(--sb-body-font)" };
// The one heading size scale (headings and the site title; site.css's
// .sb-hdr-title-* use the same sizes).
const HEADING_SCALE = { s: "1rem", m: "1.2rem", l: "clamp(1.6rem, 3.5vw, 2.25rem)", xl: "clamp(2.25rem, 6vw, 3.75rem)" };
// The text styles that can pick a font (their fonts load with the page's).
const FONT_KEYS = ["h1_font", "h2_font", "h3_font", "title_font"];

// Button effects as box-shadows (button_effect).
const BUTTON_EFFECTS = {
  none: "",
  groove: "inset 0 0 0 1px rgba(0,0,0,.35),inset 0 0 0 3px rgba(255,255,255,.3),inset 0 0 0 4px rgba(0,0,0,.35)",
  outset: "inset 3px 3px 0 rgba(255,255,255,.5),inset -3px -3px 0 rgba(0,0,0,.5),0 3px 0 rgba(0,0,0,.5)",
  shadow: "inset 3px 3px 0 rgba(255,255,255,.5),inset -3px -3px 0 rgba(0,0,0,.5),0 3px 0 rgba(0,0,0,.5),0 10px 18px rgba(0,0,0,.45)",
};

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
  // Per-heading letter spacing (unset: heading_spacing) and one size scale
  // shared by headings and the site title. Defaults are each heading's
  // original size (H1 xl, H2 l, H3 m); an older h*_size applies until a scale
  // is set.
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
  ["button_shape", "--sb-button-radius", { soft: "", round: "999px", rounded: "8px", square: "0" }, "soft"],
  ["button_case", "--sb-button-case", { normal: "", upper: "uppercase" }, "normal"],
  // A carved line, a raised edge (light top left, dark bottom right, a
  // dark lip under it), or the
  // raised edge with a drop shadow.
  ["button_effect", "--sb-button-effect", BUTTON_EFFECTS, "none"],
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

// Optional colors: secondary (card details) and surface (cards); unset,
// site.css uses the accent and a light tint. on_primary: text on
// primary/secondary things; unset, white.
export const EXTRA_COLORS = [
  ["secondary", "--sb-secondary"],
  ["surface", "--sb-surface"],
  ["on_primary", "--sb-on-primary"],
];

// Block layout: site defaults and each block's layout_* override ("" =
// default). Classes only for non-default choices. The Hero keeps its own
// alignment.
export const LAYOUT_DEFAULTS = {
  block_align: ["left", "center", "right"],
  block_spacing: ["normal", "compact", "roomy"],
  block_box: ["", "on"],
  block_box_bar: ["black", "accent", "secondary"],
  // The gap between blocks sharing a row (`sb-gap-*` on <body>).
  block_gap: ["", "s", "m", "l"],
};
const LAYOUT_ALIGN = new Set(["left", "center", "right"]);
// The retired Content width (layout_width) is ignored, except that an old
// Image block that had one set no longer uses its own width.
const LAYOUT_WIDTH = new Set(["narrow", "normal", "wide"]);
const LAYOUT_SPACING = new Set(["compact", "normal", "roomy"]);
// Block width (layout_span): a share of the 1080px column, "" = all of it.
const LAYOUT_SPANS = new Set(["2-3", "1-2", "1-3"]);
// A Background panel's title bar colors (`layout_bar`).
const LAYOUT_BARS = new Set(["black", "accent", "secondary", "custom"]);
const own = (o, key) => Object.hasOwn(o, key);

// Heading and Body fonts, picked one by one (each has the 400/600/700 weights
// pages request, or Google refuses the stylesheet). Unset: the FONT_PAIRS
// pair.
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
  "barlow-condensed": { label: "Barlow Condensed", family: "Barlow Condensed", stack: "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif" },
  "archivo": { label: "Archivo", family: "Archivo", stack: "'Archivo', system-ui, sans-serif" },
  "ibm-plex-sans": { label: "IBM Plex Sans", family: "IBM Plex Sans", stack: "'IBM Plex Sans', system-ui, sans-serif" },
  "space-grotesk": { label: "Space Grotesk", family: "Space Grotesk", stack: "'Space Grotesk', system-ui, sans-serif" },
  "oswald": { label: "Oswald", family: "Oswald", stack: "'Oswald', Impact, system-ui, sans-serif" },
  "playfair-display": { label: "Playfair Display", family: "Playfair Display", stack: "'Playfair Display', Georgia, serif" },
  "source-serif-4": { label: "Source Serif 4", family: "Source Serif 4", stack: "'Source Serif 4', Georgia, serif" },
  "lora": { label: "Lora", family: "Lora", stack: "'Lora', Georgia, serif" },
};

// A color's brightness (0 to 255000) and words that read on it. Mirrors
// _brightness and _words_on.
function brightness(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return r * 299 + g * 587 + b * 114;
}
export const wordsOn = (hex) => (brightness(hex) >= 126000 ? "#141414" : "#ffffff");

// The banner's colors: words on the primary color, and an accent for its
// button, ball and next game: the secondary color when it stands out from
// the primary, else the words' own color. Also words on the secondary color,
// and the headings' --sb-fit.
function lookVars(theme) {
  const text = theme.on_primary || wordsOn(theme.primary);
  const stands = theme.secondary && Math.abs(brightness(theme.secondary) - brightness(theme.primary)) >= 60000;
  const [accent, accentText] = stands ? [theme.secondary, wordsOn(theme.secondary)] : [text, theme.primary];
  const narrow = (theme.heading_font || (theme.fonts === "athletic" ? "barlow-condensed" : "")) === "barlow-condensed";
  const fit = narrow ? "" : ";--sb-fit:0.78";
  const secondaryText = theme.secondary ? wordsOn(theme.secondary) : text;
  // Links and other words in the primary color, when it is too close to the
  // page's own color to read.
  const ink = Math.abs(brightness(theme.primary) - brightness(theme.background)) < 75000 ? ";--sb-ink:var(--sb-text)" : "";
  // A Card color makes cards of people and highlights; on a dark page the
  // footer is the page's color, darker.
  const cards = theme.surface ? ";--sb-card-pad:20px;--sb-card-ink:var(--sb-text)" : "";
  const dark = brightness(theme.background) < 90000;
  const foot =
    (dark ? ";--sb-foot:color-mix(in srgb, #000 32%, var(--sb-bg))" : "") +
    // And with no color to accent it, the next game is a deeper shade.
    (dark && !stands ? ";--sb-next-bg:color-mix(in srgb, #000 58%, var(--sb-primary));--sb-next-text:#ffffff" : "");
  return `;--sb-band-text:${text};--sb-on-secondary:${secondaryText};--sb-accent:${accent};--sb-accent-text:${accentText}${ink}${cards}${foot}${fit}`;
}

// The club's sport (Club Info) drawn as its playing surface.
function sportArt(info) {
  const sport = str(obj(info).sport);
  const art = SPORT_ART[own(SPORT_ART, sport) ? sport : ""];
  const ball = art.ball ? `<circle class="sb-art-ball" cx="${art.ball[0]}" cy="${art.ball[1]}" r="13"></circle>` : "";
  return (
    '<svg class="sb-art" viewBox="0 0 1200 520" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">' +
    `<path class="sb-art-shade" d="${art.shade}"></path><path class="sb-art-line" d="${art.line}"></path>${ball}</svg>`
  );
}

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
  const headingFont = own(FONTS, theme.heading_font) ? FONTS[theme.heading_font] : null;
  const body = own(FONTS, theme.body_font) ? FONTS[theme.body_font] : null;
  if (!headingFont && !body) return pair;
  const families = [];
  for (const [font, fallback] of [
    [headingFont, pair.families[0]],
    [body, pair.families.at(-1)],
  ]) {
    const family = font ? font.family : fallback;
    if (!families.includes(family)) families.push(family);
  }
  return { families, heading: headingFont ? headingFont.stack : pair.heading, body: body ? body.stack : pair.body };
}


// The one script on every published page. It runs in <head>, listens on
// document, and adds sb-js to <html>, so things hide only when it can show
// them again:
// - phone menu (below 720px), as basketball-website's initNavToggle
// - team filter: one team's rows (data-team), hiding emptied months
// - popups: [data-dialog] opens that <dialog>; close button or outside click
//   closes
// - List / Calendar switch ([data-view-pane])
// - paging ([data-page]), counting only rows the team filter left, back to
//   page 1 when it changes
// - calendar: one month at a time with ‹ › and arrow keys ([data-cal-hidden])
// - Sponsor Spotlight: one random sponsor per visit ([data-spotlight])
// - carousels: ‹ › buttons ([data-carousel-go]) and moving on one item every
//   N ms ([data-carousel])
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
})();`;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const IMAGE_WIDTHS = new Set(["full", "wide", "narrow"]);

// An Image block's picture size: small or medium caps it (for headshots and
// logos); unset (Large) fills the block's width.
const IMAGE_SIZES = new Set(["small", "medium"]);
// Image alignment: where the picture, or each row of photos, sits
// (`sb-imgal-*`); unset keeps the original look.
const IMAGE_ALIGNS = new Set(["left", "center", "right"]);

// An old Image block's own width (narrow / wide / full), unless it had a
// Content width set. Mirrors _image_own_width.
function imageOwnWidth(p) {
  return IMAGE_WIDTHS.has(p.width) && !LAYOUT_WIDTH.has(p.layout_width) ? p.width : "";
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
  if (SAFE_SCHEME_RE.test(url) || url.startsWith("/") || url.startsWith("#")) return url;
  return "#";
}

// For url('...') inside a style attribute. HTML-escaping alone isn't enough
// there: the parser decodes &#39; back to ' before CSS sees it, so the
// characters that could end the url() are percent-encoded instead.
function cssUrl(value) {
  return safeUrl(value).replace(
    /[\s'"()\\]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
  );
}

function paragraphs(value) {
  return str(value)
    .replace(/\r\n/g, "\n")
    .split(BLANK_LINE_RE)
    .map((p) => p.trim())
    .filter((p) => p)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// Markdown for block text (Content, Features cards, old Text/CTA; not Custom
// HTML or club data): paragraphs (single newline = <br>), # to ### as h2-h4,
// - * + and 1. lists, > quotes, ``` code, --- rules; **bold**,
// *italic*/_italic_, ~~strike~~, `code`, [text](url) via safeUrl, backslash
// escapes. Everything else is escaped. ASCII-only classes so Python and JS
// agree.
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
const mdWord = (ch) => WORD_CHAR_RE.test(ch);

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
        html = `<code>${esc(s.slice(i + 1, j)).replace(/\n/g, " ")}</code>`;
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
    start = next;
    i = next;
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
      out.push(`<pre class="sb-md"><code>${esc(lines.slice(i + 1, j).join("\n"))}</code></pre>`);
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
      out.push(`<blockquote class="sb-md">${markdown(inner.join("\n"), depth + 1)}</blockquote>`);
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
          items[items.length - 1] += `\n${mdStrip(lines[i])}`;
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
    out.push(`<p>${mdInline(para.join("\n"))}</p>`);
  }
  return out.join("");
}

function heading(tag, value) {
  return str(value) ? `<${tag}>${esc(value)}</${tag}>` : "";
}

// A block's own heading at its Heading size: small h3, large the page's h1,
// else (unset) h2. The Content block has its own (with the older xlarge).
function blockHeading(p) {
  if (barOn(p) || p.page_head === true) return "";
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
  const panelAttr = block.panelStyle ? ` style="${block.panelStyle}"` : "";
  return `<section class="${cls}" data-block-id="${esc(block.id)}"${extra}><div class="sb-inner"${panelAttr}>${block.bar || ""}${inner}</div></section>`;
}

// A Background panel's title bar (`layout_bar`): the block's heading, at its
// Heading size, in a colored strip across the top of the panel (renderBlock);
// blockHeading then leaves it out. Mirrors _bar_on.
function barOn(p) {
  return p.layout_bg_on === true && LAYOUT_BARS.has(p.layout_bar) && (p.layout_bar !== "custom" || HEX_COLOR.test(str(p.layout_bar_hex)));
}

// A custom title bar's color (`layout_bar_hex`) and words that read on it:
// near-black on a light color, else white. Mirrors _bar_style.
function barStyle(p) {
  if (p.layout_bar !== "custom") return "";
  const hex = str(p.layout_bar_hex);
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const text = r * 299 + g * 587 + b * 114 >= 150000 ? "#141414" : "#fff";
  return ` style="--sb-bar-bg:${hex};--sb-bar-text:${text}"`;
}

// Staff on the Contact block. ctx.staff is the club's Staff rows; only
// people marked show_on_site (with a name) appear, and their sign-in email
// only with show_email.

const STAFF_FILTERS = new Set(["all", "coaches", "admins"]);

// A staff member's roles: `roles`, or the single `role` older rows have.
function staffRoles(m) {
  return Array.isArray(m.roles) ? m.roles.filter((r) => typeof r === "string") : [str(m.role)];
}

// Shown when a staff member has no title: Coach over Club admin; other
// roles (Team Manager, content editor) aren't public titles.
function roleTitle(m) {
  const roles = staffRoles(m);
  return roles.includes("coach") ? "Coach" : roles.includes("admin") ? "Club admin" : "";
}

// The Staff block: people from the Staff table who chose to be on the site,
// as photo cards, a compact list, or a table, with the fields the block
// picks. Their email shows only with show_email, whatever the block says.
const STAFF_LAYOUTS = new Set(["cards", "list", "list2", "table"]);
const STAFF_FIELDS = new Set(["photo", "title", "bio", "phone", "email"]);

// Scorekeepers keep score; they aren't public staff unless they hold
// another role.
function scorekeeperOnly(m) {
  const roles = staffRoles(m);
  return roles.length > 0 && roles.every((r) => r === "scorekeeper");
}

function staffPeople(staff, which) {
  return (
    list(staff)
      .filter(
        (m) =>
          m.show_on_site === true &&
          str(m.name) &&
          !scorekeeperOnly(m) &&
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

// The 800px preview of an uploaded photo when it has one (`<field>_preview`;
// cards and avatars), else the photo.
function smallPhoto(row, field) {
  const preview = safeUrl(row[`${field}_preview`]);
  return preview && preview !== "#" ? preview : safeUrl(row[field]);
}

function staffPhoto(m, cls) {
  const photo = smallPhoto(m, "photo");
  return photo && photo !== "#" ? `<img class="${cls}" src="${esc(photo)}" alt="" loading="lazy">` : "";
}

// Someone with no photo: the first letters of their first and last names.
function initials(name) {
  const words = str(name).split(WHITESPACE_RE).filter((w) => w);
  const letters = (words.length > 1 ? [words[0], words.at(-1)] : words).map((w) => Array.from(w)[0]);
  return letters.join("").replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

// A staff member's photo, else their initials in its place.
function staffImage(m, cls) {
  return staffPhoto(m, cls) || `<div class="${cls} sb-person-initials" aria-hidden="true">${esc(initials(m.name))}</div>`;
}

function staffCards(people, fields) {
  const cards = people.map((m) => {
    const image = fields.includes("photo") ? staffImage(m, "sb-person-photo") : "";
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

// Contact block: Club Info's email, phone, street address (Maps link),
// mailing address, and social links (ctx.info). `show` picks which; blocks
// from before it show email, phone, and mailing address. A block's own old
// contact fields are ignored; its old `staff` list still renders.
const CONTACT_SHOW = new Set(["email", "phone", "street", "address", "socials"]);
const CONTACT_LAYOUTS = new Set(["list", "cards", "inline"]);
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

// Schedule (ctx.schedule, ctx.teams; upcoming by ctx.today): a month-grouped
// table with a team filter, vs/at matchups, W/L results. Events may run
// several days and be club-wide (no team_id).

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SCHEDULE_LAYOUTS = new Set(["table", "cards", "compact"]);
const SCHEDULE_SHOW = new Set(["upcoming", "results", "all"]);

// A real calendar date, or null. Years below 1000 are refused because
// Date.UTC maps 0-99 to 1900-1999.
function parseDate(iso) {
  const m = ISO_DATE_RE.exec(str(iso));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000) return null;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, mo, d, weekday: t.getUTCDay() };
}

// Calendar view: Sunday-first month grids of the list's rows, every month
// from the first row's to the last's, behind a List / Calendar switch. One
// month shows at a time (today's or the nearest end) with ‹ › and arrow keys;
// without the script all show. The team filter hides rows, not months.
const SCHEDULE_CALENDAR = new Set(["list", "calendar"]);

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
function calendar(gameRows, teamLabel, showTeam, today, popup = null) {
  const byDay = new Map();
  const sorted = [...gameRows].sort(byDateTime);
  for (const { g } of sorted) {
    if (!byDay.has(g.date)) byDay.set(g.date, []);
    byDay.get(g.date).push(g);
  }
  if (!sorted.length) return "";
  const first = sorted[0].date;
  const last = sorted.at(-1).date;
  const months = [];
  for (let at = first.y * 12 + first.mo - 1; at <= last.y * 12 + last.mo - 1; at++) months.push([Math.floor(at / 12), (at % 12) + 1]);
  const now = YEAR_MONTH_RE.exec(str(today));
  const start = now ? Math.max(0, Math.min(months.length - 1, Number(now[1]) * 12 + Number(now[2]) - (first.y * 12 + first.mo))) : 0;
  const kindClass = (g) => (g.kind === "event" ? "sb-kind-event" : g.kind === "practice" ? "sb-kind-practice" : g.kind === "news" ? "sb-kind-news" : "");
  const html = months
    .map(([y, mo], i) => {
      let busy = false;
      const lead = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
      const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const cells = new Array(lead).fill('<div class="sb-cal-pad" aria-hidden="true"></div>');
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
                : `<span class="sb-cal-time">${esc(timeLabel(g))}</span> ${esc((showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g))}`) +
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
const CONTENT_HEADING_SIZES = new Set(["small", "large", "xlarge"]);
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
  const m = CLOCK_RE.exec(str(value));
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
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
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
  const score = UP_TO_3_DIGITS_RE;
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

// Photo albums (ctx.albums): each with photos gets a page at
// <basePath>photos/<album_id>/ (written by the publish Lambda); stories,
// games, and events link one by album_id.
const ALBUM_ID = /^[A-Za-z0-9-]{1,64}$/;

// An album's items that can show: a usable src, and not a video that's
// still being converted (or failed to; `status`, set by the albums Lambda).
function albumPhotos(album) {
  return list(album.photos).filter((photo) => !str(photo.status) && safeUrl(photo.src) && safeUrl(photo.src) !== "#");
}

// What a grid shows for an album item: its preview, else the image; a video
// without a still has nothing.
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

// A game's, event's, story's or album's labels (`tags`) as pills; for a game
// without any, the single `title` label games had before. Practices have none.
function labelPills(g) {
  if (g.kind === "practice") return "";
  const tags = Array.isArray(g.tags) ? g.tags.filter((t) => typeof t === "string" && t) : [];
  const labels = tags.length ? tags : isGame(g) && str(g.title) ? [g.title] : [];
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
  const first = str(g.details).replace(/\r\n/g, "\n").split(BLANK_LINE_RE)[0].trim();
  return first ? `<p class="sb-game-details">${esc(first)}</p>` : "";
}

// pageNo: each row's page number when the list is paged.
function renderSchedule(entries, layout, teamLabel, showTeam, places, photos, pageNo = null) {
  // Club-wide events (no team) match every team in the filter.
  const teamAttr = (g) => (showTeam ? ` data-team="${esc(str(g.team_id) || "*")}"` : "");
  const pageAttrAt = (i) => (pageNo ? pageAttr(pageNo[i]) : "");
  const kindClass = (g) => (g.kind === "event" ? " sb-kind-event" : g.kind === "practice" ? " sb-kind-practice" : g.kind === "news" ? " sb-kind-news" : "");
  if (layout === "cards") {
    const cards = entries.map(({ g, date }, i) => {
      const end = eventEnd(g);
      const meta = [end ? `Through ${dayLabel(end)}` : "", esc(timeLabel(g)), gameLocation(g, places)].filter((part) => part).join(" · ");
      return (
        `<div class="sb-game-card${kindClass(g)}"${teamAttr(g)}${pageAttrAt(i)}>` +
        `<div class="sb-game-date"><span>${WEEKDAYS[date.weekday]}</span><strong>${date.d}</strong><span>${MONTHS[date.mo - 1]}</span></div>` +
        `<div class="sb-game-text">` +
        (showTeam && teamLabel(g) ? `<p class="sb-game-team">${esc(teamLabel(g))}</p>` : "") +
        `<p class="sb-game-matchup">${esc(matchup(g))}${labelPills(g)}</p>` +
        (meta ? `<p class="sb-game-meta">${meta}</p>` : "") +
        eventDetails(g, false) +
        gameResult(g) +
        eventLink(g) +
        photos(g) +
        "</div></div>"
      );
    });
    return `<div class="sb-game-grid">${cards.join("")}</div>`;
  }
  if (layout === "compact") {
    const items = entries.map(({ g, date }, i) => {
      const when = [whenLabel(g, date), timeLabel(g)].filter((part) => part).join(" · ");
      const who = (showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g);
      return (
        `<li class="${kindClass(g).trim()}"${teamAttr(g)}${pageAttrAt(i)}><span class="sb-game-when">${esc(when)}</span>` +
        `<span class="sb-game-matchup">${esc(who)}${labelPills(g)}</span>${gameResult(g)}${eventLink(g)}${photos(g)}</li>`
      );
    });
    return `<ul class="sb-game-list">${items.join("")}</ul>`;
  }
  // Table: one per month (by first day), like basketball-website's list.
  const hasResults = entries.some(({ g }) => gameResult(g));
  const head =
    '<thead><tr><th class="sb-col-event">Event</th><th class="sb-col-date">Date</th><th class="sb-col-time">Time</th>' +
    (showTeam ? '<th class="sb-col-team">Team</th>' : "") +
    '<th class="sb-col-place">Location</th>' +
    (hasResults ? '<th class="sb-col-result">Result</th>' : "") +
    "</tr></thead>";
  const months = [];
  entries.forEach((row, i) => {
    const key = `${row.date.y}-${row.date.mo}`;
    if (!months.length || months.at(-1).key !== key) months.push({ key, date: row.date, rows: [] });
    months.at(-1).rows.push({ ...row, i });
  });
  return months
    .map((month) => {
      const body = month.rows
        .map(
          ({ g, i }) =>
            `<tr class="${kindClass(g).trim()}"${teamAttr(g)}${pageAttrAt(i)}>` +
            `<td class="sb-col-event"><span class="sb-game-matchup">${esc(matchup(g))}</span>${labelPills(g)}${gameNotes(g)}${eventDetails(g, true)}${eventLink(g)}${photos(g)}</td>` +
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

// Roster (ctx.players): only the public fields below are read, a birth date
// only when marked public, height and weight only when the block opts in.

const ROSTER_LAYOUTS = new Set(["table", "cards"]);

function playerName(p) {
  return [str(p.first_name), str(p.last_name)].filter((part) => part).join(" ");
}

function hasNumber(p) {
  return UP_TO_3_DIGITS_RE.test(str(p.number));
}

// A player's birth date, only if marked public (the publish Lambda also
// drops it otherwise; the editor preview has every field).
function birthDate(p) {
  return p.birth_date_public === true ? formatDate(p.birth_date) : "";
}

// Grade and weight are whole numbers now; older free text shows as is.
function withUnit(value, [before, after]) {
  value = str(value);
  return UP_TO_3_DIGITS_RE.test(value) ? `${before}${value}${after}` : value;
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

// News & Events: stories (ctx.news) and schedule events, current by ctx.today
// (on published pages, the last publish day): a story from its date to its
// optional end date, an event until its last day.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NEWS_LAYOUTS = new Set(["list", "cards", "featured", "compact"]);

function formatDate(iso) {
  const m = ISO_DATE_RE.exec(str(iso));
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
      place_html: gameLocation(g, places),
      body: g.details,
      link: g.link,
      image: "",
      album_id: g.album_id,
      extra: labelPills(g),
    }))
    .sort((a, b) => (str(a.date) < str(b.date) ? -1 : str(a.date) > str(b.date) ? 1 : 0));
  // Stories are never events, and the renderer-built markup posts have
  // (`extra`, `place_html`) is never a row's own.
  const news = list(posts)
    .filter((p) => str(p.date) && str(p.date) <= today && (!str(p.end_date) || str(p.end_date) >= today))
    .map((p) => ({ ...p, kind: "news", extra: labelPills({ ...p, kind: "news" }), place_html: undefined }))
    .sort((a, b) => (str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0));
  return { events, news };
}

// "Events & news" as one list: closest to today first on either side (an
// event under way counts as today); ties put the event first. Mirrors
// by_today.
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

// Schedule & News (`feed`): games, results, practices, events, and current
// stories, picked by `types`, in six layouts.
export const FEED_TYPES = ["games", "results", "practices", "events", "news"];
export const FEED_DEFAULT_TYPES = ["games", "events", "news"];
export const FEED_LAYOUTS = ["list", "cards", "featured", "compact", "table", "calendar"];

// items ({date, upcoming}): upcoming first, soonest first (one under way
// first), then past, newest first; undated last in their group; ties keep
// input order. Mirrors upcoming_first.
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
  return ` data-page="${n}"${n > 1 ? " data-page-hidden" : ""}`;
}

// MM/DD/YYYY: how Schedule & News shows every date.
function numericDate(iso) {
  const m = ISO_DATE_RE.exec(str(iso));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

// Each item reads title, then this line (its tag, the date through an
// event's last day, and the time), then postWhere's location.
function postWhen(post, withTag = true, dated = false) {
  const text = postWhenText(post, dated);
  const tag = withTag ? postTag(post) : "";
  return tag || text ? `<p class="sb-post-meta">${tag}${esc(text)}</p>` : "";
}

// What's ahead reads "Sat, Mar 13"; stories and results, "Mar 13, 2027".
// `dated`: beside a date block (postDate), only the last day and the time.
function postWhenText(post, dated = false) {
  const past = str(post.tag_kind) === "news" || str(post.tag_kind) === "result" || post.kind === "news";
  const day = (iso) => {
    const date = parseDate(iso);
    return !date ? "" : past ? formatDate(iso) : dayLabel(date);
  };
  const last = post.kind === "event" && str(post.end_date) && post.end_date !== post.date ? day(post.end_date) : "";
  const when = dated ? (last ? `Through ${last}` : "") : day(post.date) + (last ? ` – ${last}` : "");
  return [when, str(post.time)].filter((part) => part).join(" · ");
}

// A game's, practice's or event's date as a block: day, number, month.
function postDate(post) {
  const date = post.kind === "event" || ["game", "practice", "result"].includes(post.tag_kind) ? parseDate(post.date) : null;
  return date
    ? `<div class="sb-date"><span>${WEEKDAYS[date.weekday]}</span><strong>${date.d}</strong><span>${MONTHS[date.mo - 1]}</span></div>`
    : "";
}

// Schedule & News posts made from games and practices carry their own tag.
// Each kind's pill has its own class (and color, Website Style's tag_*_color).
function postTag(post) {
  if (post.kind === "event") return '<span class="sb-post-tag sb-tag-event">Event</span>';
  return str(post.tag) ? `<span class="sb-post-tag sb-tag-${esc(post.tag_kind)}">${esc(post.tag)}</span>` : "";
}

function where(html) {
  return html ? `<p class="sb-post-where">${html}</p>` : "";
}

// Its place: a link to Google Maps when it has an address (place_html, built
// by gameLocation, never typed), else the name.
function postWhere(post) {
  const linked = typeof post.place_html === "string" && post.place_html.startsWith("<a ");
  return where(linked ? post.place_html : esc(post.location));
}

// A post's labels, and a game's score (markup built by the renderer, never
// typed).
function postExtra(post) {
  return str(post.extra) ? `<span class="sb-post-extra">${post.extra}</span>` : "";
}

// The popup (full) shows the photo itself; lists and cards its preview.
function postImage(post, full = false) {
  const src = full ? safeUrl(post.image) : smallPhoto(post, "image");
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
  return str(post.body).replace(/\r\n/g, "\n").split(BLANK_LINE_RE)[0].trim();
}

// The title opens the item's popup (SITE_SCRIPT). Without JS it links to the
// story on the "Link to" page, or nowhere. CSS stretches the link over the
// card, so a Photos link can sit inside (links can't nest).
function postTitle(post, moreUrl, dialog = "") {
  const base = safeUrl(moreUrl);
  const href = base && base !== "#" ? `${esc(base)}#${postId(post)}` : "";
  if (dialog) return `<a class="sb-post-link" href="${href || `#${esc(dialog)}`}" data-dialog="${esc(dialog)}">${esc(post.title)}</a>`;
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
    `${postImage(post, true)}<h2 id="${esc(dialog)}-title">${esc(post.title)}</h2>${postExtra(post)}` +
    where(esc(post.team)) +
    postWhen(post) +
    // Schedule & News posts bring their place with a map link (place_html,
    // renderer-built); others show their location as text.
    (typeof post.place_html === "string" ? where(post.place_html) : postWhere(post)) +
    `${paragraphs(post.body)}${typeof post.sponsor_html === "string" ? post.sponsor_html : ""}${more}${strip}</div></dialog>`
  );
}

// art: the sport's drawing, for a leading story with no photo.
function postCard(post, moreUrl, photos, cls, dialog = "", page = "", art = "") {
  const title = str(post.title) ? `<h3>${postTitle(post, moreUrl, dialog)}</h3>` : "";
  const date = postDate(post);
  const image = postImage(post) || (art && !date ? `<div class="sb-post-photo sb-post-art">${art}</div>` : "");
  return `<div class="${cls}"${page}>${image}<div class="sb-post-text">${date}${title}${postExtra(post)}${postWhen(post, true, !!date)}${postWhere(post)}${excerpt(post)}${photos(post)}</div></div>`;
}

// dialog(post): the id of the post's popup (cards, featured, compact);
// page(post): its data-page attributes when the list is paged.
function renderPosts(posts, layout, moreUrl, photos, dialog, page = () => "", art = "") {
  // A list whose items open popups (Schedule & News): the title with its tag,
  // the date and time under it, and the place; the rest is in the popup.
  if (layout === "list" && posts.length && dialog(posts[0])) {
    return posts
      .map(
        (p) =>
          `<article class="sb-post sb-post-brief" id="${postId(p)}"${page(p)}>${postImage(p) || postDate(p)}<div class="sb-post-text">` +
          `<h3 class="sb-post-head">${postTitle(p, moreUrl, dialog(p))}${postTag(p)}</h3>${postExtra(p)}${postWhen(p, false, !postImage(p) && !!postDate(p))}${postWhere(p)}${excerpt(p)}${photos(p)}</div></article>`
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
    const items = posts.map(
      // A line: title (wrapping when narrow), tags, date and time, and a
      // text snippet in the space left; the row opens the popup.
      (p) =>
        `<li${page(p)}><div class="sb-post-row"><span class="sb-post-head"><span class="sb-post-title">${postTitle(p, moreUrl, dialog(p))}</span>` +
        `${postTag(p)}${postExtra(p)}<span class="sb-post-at">${esc(postWhenText(p))}</span></span>` +
        `<span class="sb-post-snippet">${esc(firstParagraph(p))}</span>${photos(p)}</div></li>`
    );
    return `<ul class="sb-post-compact">${items.join("")}</ul>`;
  }
  let rest = posts;
  let lead = "";
  if (layout === "featured") {
    lead = postCard(posts[0], moreUrl, photos, "sb-post-card sb-post-lead", dialog(posts[0]), page(posts[0]), art);
    rest = posts.slice(1);
  }
  const grid = rest.length ? `<div class="sb-post-grid">${rest.map((p) => postCard(p, moreUrl, photos, "sb-post-card", dialog(p), page(p))).join("")}</div>` : "";
  return lead + grid;
}

// Custom HTML, filtered to safe markup: HTML_TAGS with only HTML_ATTRS (URLs
// via safeUrl, numbers as digits); unknown tags dropped but their text kept;
// HTML_DROP tags dropped with their contents; stray end tags dropped, open
// ones closed. Mirrors sanitize_html exactly.
const HTML_MAX = 20000;
const HTML_TAGS = new Set(["p", "br", "hr", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "blockquote",
  "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "span", "div", "code", "pre", "figure",
  "figcaption"]);
const HTML_VOID = new Set(["br", "hr", "img"]);
const HTML_DROP = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "textarea", "title", "svg", "math",
  "form", "select", "button", "head"]);
const HTML_ATTRS = { a: ["href", "title"], img: ["src", "alt", "width", "height", "title"], td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"], ol: ["start"] };
const HTML_URL_ATTRS = new Set(["href", "src"]);
const HTML_NUMBER_ATTRS = new Set(["width", "height", "colspan", "rowspan", "start"]);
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
  return new RegExp(`</${[...name].map((c) => (LOWER_LETTER_RE.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join("")}`, "g");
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
      if (HTML_URL_ATTRS.has(key)) {
        attrValue = safeUrl(attrValue);
        if (!attrValue) continue;
      } else if (HTML_NUMBER_ATTRS.has(key) && !HTML_DIGITS.test(attrValue)) {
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

// Video block: only the 11-character YouTube ID (from watch, youtu.be,
// shorts, live, embed links) and a start time are taken; the player URL is
// built here on youtube-nocookie.com, so a link can't embed anything else.
const YOUTUBE_URL =
  /^[ \t\n\r\f]*https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#][^ \t\n\r\f]*)?[ \t\n\r\f]*$/;
const YOUTUBE_START = /[?&#](?:t|start)=([0-9]{1,6})/;
const VIDEO_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

// { id, src }: the video ID and the privacy-enhanced embed URL for a YouTube
// link, or empty strings. Mirrors youtube_video in renderer.py.
function youtubeVideo(value) {
  const url = str(value);
  const m = YOUTUBE_URL.exec(url);
  if (!m) return { id: "", src: "" };
  const start = YOUTUBE_START.exec(url);
  return { id: m[1], src: `https://www.youtube-nocookie.com/embed/${m[1]}${start ? `?start=${Number(start[1])}` : ""}` };
}

// An Images block's uploaded pictures, as the grid draws them.
function galleryItems(p) {
  return list(p.images)
    .filter((item) => safeUrl(item.src))
    .map((item) => `<img src="${esc(safeUrl(item.src))}" alt="${esc(item.alt)}" loading="lazy">`);
}

// One album photo or video: grids load the preview; a photo opens in full,
// a video plays in place (with its still frame as the poster until then).
function albumItem(photo) {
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
  return `<figure class="sb-album-photo"><a href="${src}" target="_blank" rel="noopener" data-lightbox><img src="${thumb}" alt="${esc(photo.caption)}" loading="lazy"></a>${caption}</figure>`;
}

function albumLabels(album) {
  return postExtra({ extra: labelPills({ kind: "album", tags: album.tags }) });
}

// Every album with photos (newest first, `limit` of them), as cards that
// link to each album's page.
function albumCards(p, ctx) {
  const limit = ONE_TO_99_RE.test(str(p.limit)) ? Number(p.limit) : 0;
  let albums = [...albumsById(ctx.albums).values()].sort((a, b) => (str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0));
  if (limit) albums = albums.slice(0, limit);
  return albums.map((a) => {
    const photos = albumPhotos(a);
    const meta = [formatDate(a.date), mediaCount(photos)].filter((part) => part).join(" · ");
    const cover = photos.map(mediaThumb).find((src) => src);
    return (
      `<a class="sb-album-card" href="${esc(albumHref(ctx.basePath, a.album_id))}">` +
      (cover ? `<img class="sb-album-cover" src="${esc(cover)}" alt="" loading="lazy">` : '<div class="sb-album-cover sb-album-nocover"></div>') +
      `<div class="sb-album-text"><h3>${esc(str(a.title) || "Photos")}</h3>${albumLabels(a)}<p class="sb-post-meta">${esc(meta)}</p></div></a>`
    );
  });
}

// What an Images & Photos `display` shows: the uploads, the album's photos,
// or the album cards (none when there's nothing, so the usual grid draws
// its own empty message).
function photoItems(kind, p, ctx) {
  if (kind === "gallery") return galleryItems(p);
  if (kind === "albums") return albumCards(p, ctx);
  const album = albumsById(ctx.albums).get(str(p.album));
  return album ? albumPhotos(album).map(albumItem) : [];
}

// Above the pictures: the album's title, labels, date, and description, else the
// block's heading.
function photoHead(kind, p, ctx) {
  if (kind !== "album") return blockHeading(p);
  const album = albumsById(ctx.albums).get(str(p.album));
  const date = formatDate(album.date);
  return `<h2>${esc(str(album.title) || "Photos")}</h2>${albumLabels(album)}${date ? `<p class="sb-post-meta">${esc(date)}</p>` : ""}${paragraphs(album.description)}`;
}

// The pictures as a `fit` grid (columns for wide screens and phones) or a
// carousel (`auto` moves on too, every `seconds`), with the `arrows`
// (Scrolling) controls. Mirrors _photo_display.
function photoDisplay(display, items, p) {
  if (display === "fit") {
    return `<div class="sb-photo-fit sb-fit-${fitColumns(items.length, 6)} sb-fit-p${fitColumns(items.length, 3)}">${items.join("")}</div>`;
  }
  const controls = own(CAROUSEL_CONTROLS, str(p.arrows)) ? CAROUSEL_CONTROLS[str(p.arrows)] : CAROUSEL_CONTROLS[""];
  return carousel("sb-photo-carousel", items.join(""), display === "auto" ? carouselMs(p.seconds, IMAGE_CAROUSEL_MS) : 0, ...controls);
}

// Images & Photos Scrolling (`arrows`): [‹ ›, dots]. Unset = ‹ › (blocks
// from before it); "off" = swiping or scrolling only.
const CAROUSEL_CONTROLS = { "": [true, false], off: [false, false], dots: [false, true], both: [true, true] };
// The Sponsors carousel's: unset = none (blocks from before it), "on" = ‹ ›.
const SPONSOR_CONTROLS = { "": [false, false], on: [true, false], dots: [false, true], both: [true, true] };

// A moving carousel's `seconds` per move (whole seconds, CAROUSEL_SECONDS),
// else `fallback` ms. Mirrors _carousel_ms.
const CAROUSEL_SECONDS = [2, 60];
function carouselMs(seconds, fallback) {
  const s = str(seconds);
  const n = UP_TO_2_DIGITS_RE.test(s) ? Number(s) : 0;
  return n >= CAROUSEL_SECONDS[0] && n <= CAROUSEL_SECONDS[1] ? n * 1000 : fallback;
}

// A carousel: one row SITE_SCRIPT moves on every `ms` (0 = only by hand),
// with ‹ › buttons when `arrows` and dots under it when `dots` (both shown
// once SITE_SCRIPT runs; it makes the dots). Mirrors _carousel.
function carousel(cls, items, ms, arrows, dots = false) {
  const go = (dir, side, label, mark) =>
    arrows ? `<button type="button" class="sb-carousel-go sb-carousel-${side}" data-carousel-go="${dir}" aria-label="${label}">${mark}</button>` : "";
  return (
    `<div class="sb-carousel ${cls}${dots ? " sb-carousel-dotted" : ""}"${ms ? ` data-carousel="${ms}"` : ""}>` +
    go(-1, "prev", "Previous", "‹") +
    `<div class="sb-carousel-track">${items}</div>` +
    go(1, "next", "Next", "›") +
    (dots ? '<div class="sb-carousel-dots"></div>' : "") +
    "</div>"
  );
}

// The type a block is drawn as (Photos, and an Image with a photo `source`,
// draw as an older block), so layout exceptions apply. Mirrors _drawn_as.
export function drawnAs(type, p) {
  if (type !== "photos" && type !== "image") return type;
  if (type === "image" && singleUpload(p)) return "image";
  if (own(PHOTO_SOURCES, str(p.source))) return PHOTO_SOURCES[str(p.source)];
  return type === "photos" ? "gallery" : type;
}

// Photo sources, drawn exactly as the older gallery / album / albums blocks.
const PHOTO_SOURCES = { upload: "gallery", album: "album", albums: "albums" };

// Images & Photos `display`: unset = show all (the grid, `tile_size` s/l
// for smaller or bigger tiles), `fit` (a square grid whose rows come out
// even), `carousel` (moved by hand), `auto` (also moves on every 5 seconds,
// or `seconds`).
const IMAGE_DISPLAYS = new Set(["fit", "carousel", "auto"]);
const TILE_SIZES = new Set(["s", "l"]);
const IMAGE_CAROUSEL_MS = 5000;

// The one uploaded image of an Images block shown in full (unset display):
// drawn as the single picture. Mirrors _single_upload.
function singleUpload(p) {
  if (str(p.source) !== "upload" || IMAGE_DISPLAYS.has(p.display)) return null;
  const images = list(p.images).filter((item) => safeUrl(item.src));
  return images.length === 1 ? images[0] : null;
}

// Columns for a `fit` grid of n squares: up to max, at least about the
// square root (so it stays wide), with the fewest empty spots in the last
// row, the most columns on a tie. Mirrors _fit_columns.
function fitColumns(n, max) {
  if (n <= 1) return 1;
  const least = Math.min(max, n, Math.ceil(Math.sqrt(n)));
  let best = Math.min(max, n);
  for (let c = best; c >= Math.max(2, least); c--) {
    if (Math.ceil(n / c) * c - n < Math.ceil(n / best) * best - n) best = c;
  }
  return best;
}

// Sponsors (ctx.sponsors, ctx.sponsor_tiers): by tier in order (unknown tiers
// last, "Other sponsors"), one grid, or a Spotlight (random per visit via
// SITE_SCRIPT; the first without it).
const SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];

// Payments block: Club Info's payment methods (normalized by the sites
// Lambda), all or one purpose. No money goes through us; each card says where
// to pay.
const PAYMENT_KINDS = { venmo: "Venmo", paypal: "PayPal", zelle: "Zelle", cashapp: "Cash App", check: "Check", link: "Pay online" };
const PAYMENT_PURPOSES = new Set(["support", "donation"]);
const PAYMENT_LAYOUTS = new Set(["cards", "list"]);
// The club's store (Club Info `store`, items `on`): a Buy button each to the
// sign-in link + /store/<item_id>; buyers sign in and pay online.
const STORE_LAYOUTS = new Set(["cards", "list"]);
const PAYMENT_QR_KINDS = new Set(["venmo", "paypal", "zelle", "cashapp"]);
const PAYMENT_EXAMPLES = [
  { kind: "venmo", account: "YourClub", note: "Put your player's name in the memo." },
  { kind: "zelle", account: "treasurer@yourclub.org" },
  { kind: "check", account: "Your Club Inc." },
  { kind: "link", label: "Donate by card", url: "/" },
];
// Services with a standard link: only the name is stored and the link is
// built here, so it can't point elsewhere. (Zelle has none.)
const PAYMENT_NAMES = {
  venmo: [/^@?([A-Za-z0-9_-]{5,30})$/, "https://account.venmo.com/pay?recipients={}", "@{}"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: "${}" is the placeholder filled with the account name, as in renderer.py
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
  const qr = PAYMENT_QR_KINDS.has(kind) ? safeUrl(m.qr) : "";
  return (
    `<div class="sb-pay-method sb-pay-${kind}"><h3>${esc(title)}</h3>` +
    (detail ? `<p class="sb-pay-account">${detail}</p>` : "") +
    (str(m.note) ? `<p class="sb-pay-note">${esc(m.note)}</p>` : "") +
    (qr.startsWith("https://") ? `<img class="sb-pay-qr" src="${esc(qr)}" alt="${PAYMENT_KINDS[kind]} QR code" loading="lazy">` : "") +
    "</div>"
  );
}

const SPONSOR_LAYOUTS = new Set(["tiers", "cards", "spotlight", "carousel"]);
// A Sponsors carousel moves on one sponsor every 15 seconds.
const SPONSOR_CAROUSEL_MS = 15000;
// What each sponsor card shows besides its logo (`show`); unset = all.
const SPONSOR_SHOW = ["tier", "name", "kind", "message"];
// How tall logos may be (`logo_size`, `sb-logo-*`); unset = small (96px).
const SPONSOR_LOGO_SIZES = new Set(["m", "l"]);
function sponsorShow(p) {
  return Array.isArray(p.show) ? p.show.filter((x) => SPONSOR_SHOW.includes(x)) : SPONSOR_SHOW;
}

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
function spotlight(sponsors, show = SPONSOR_SHOW) {
  const cards = sponsors.map((s, i) => sponsorCard(s, "sb-sponsor-spotlight", str(s.tier), i > 0, show)).join("");
  return `<div class="sb-spotlight" data-spotlight>${cards}`;
}

// "Sponsored by" for an event linked to a sponsor showing today (its name
// links to its website when it has one); else "".
function sponsoredBy(g, sponsors) {
  const sponsor = g.kind === "event" && str(g.sponsor_id) ? sponsors.get(str(g.sponsor_id)) : undefined;
  if (!sponsor) return "";
  const site = safeUrl(sponsor.website);
  const name = site && site !== "#" ? `<a href="${esc(site)}" rel="noopener">${esc(sponsor.name)}</a>` : esc(sponsor.name);
  return `<p class="sb-post-sponsor">Sponsored by ${name}</p>`;
}

// `show` picks the card's level, name, description, and message. The logo links to
// the website when there is one (the name does when there's no logo).
function sponsorCard(s, cls, tier = "", hidden = false, show = SPONSOR_SHOW) {
  const logo = safeUrl(s.logo);
  const site = safeUrl(s.website);
  const hasSite = site && site !== "#";
  let image = logo && logo !== "#" ? `<img class="sb-sponsor-logo" src="${esc(logo)}" alt="" loading="lazy">` : "";
  if (image && hasSite) image = `<a class="sb-sponsor-logo-link" href="${esc(site)}" rel="noopener" aria-label="${esc(str(s.name) || "Sponsor website")}">${image}</a>`;
  const name = !image && hasSite ? `<a href="${esc(site)}" rel="noopener">${esc(s.name)}</a>` : esc(s.name);
  const message = show.includes("message") ? paragraphs(s.message) : "";
  const text =
    (show.includes("tier") && tier ? `<span class="sb-sponsor-tier">${esc(tier)}</span>` : "") +
    (show.includes("name") || !image ? `<h3>${name}</h3>` : "") +
    (show.includes("kind") && str(s.kind) ? `<p class="sb-sponsor-kind">${esc(s.kind)}</p>` : "") +
    (message ? `<div class="sb-sponsor-message">${message}</div>` : "");
  return `<div class="${cls}"${hidden ? " hidden" : ""}>${image}${text ? `<div class="sb-sponsor-text">${text}</div>` : ""}</div>`;
}

// Sponsor packages ("Become a sponsor"): the club's levels with details
// (ctx.sponsor_levels) that haven't ended on `today`: next season's are there
// to buy ahead (every level without a today), as cards or a list. `levels`
// limits which; `show` picks dates (the level's `period` and its
// start_date/end_date), price, description, benefits (unset = all). The dates
// show whatever `show` says on a level that hasn't started, or whose name is
// there twice: customers need to know which one they're buying. A button per package
// (`buttonText`/`buttonUrl`, tags filled, so mailto:{{club.email}} works);
// `note` Markdown under them. Nothing to show: the preview says so;
// published pages skip the block.
const PACKAGE_LAYOUTS = new Set(["cards", "list"]);
const PACKAGE_SHOW = ["dates", "price", "description", "benefits"];

// Whole cents as "$1,500" or "$1,500.50"; "" unless a whole number 0 or more.
export function packagePrice(value) {
  if (!Number.isInteger(value) || value < 0) return "";
  const dollars = String(Math.floor(value / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = value % 100;
  return cents ? `$${dollars}.${String(cents).padStart(2, "0")}` : `$${dollars}`;
}

// The club's levels in tier order (`sponsor_tiers`, else the defaults), each
// with its `sponsor_levels` details (every one of that name, for different
// dates), or just its name.
export function clubLevels(tiers, levels) {
  const names = Array.isArray(tiers) ? tiers.filter((t) => typeof t === "string" && t) : SPONSOR_TIERS;
  const details = new Map();
  for (const lv of list(levels)) {
    const name = str(lv.name);
    if (name) details.set(name, [...(details.get(name) || []), lv]);
  }
  return [...new Set(names)].flatMap((name) => details.get(name) || [{ name }]);
}

// Named levels that haven't ended on `today` (all when today is empty), in
// order. One that hasn't started is there to buy ahead.

export function offeredLevels(levels, today) {
  const offered = (lv) => {
    const end = parseDate(lv.end_date) ? str(lv.end_date) : "";
    return !today || !end || today <= end;
  };
  return list(levels).filter((lv) => str(lv.name) && offered(lv));
}

function levelUpcoming(level, today) {
  const start = parseDate(level.start_date) ? str(level.start_date) : "";
  return !!(today && start && today < start);
}

// "2026-27 season · Sep 1, 2026 – Jun 30, 2027", from what it has.
function packageWhen(level) {
  const [start, end] = [formatDate(level.start_date), formatDate(level.end_date)];
  const dates = start && end ? `${start} – ${end}` : start ? `From ${start}` : end ? `Until ${end}` : "";
  return [str(level.period), dates].filter(Boolean).join(" · ");
}

// Registration (`registration`): the club's programs (ctx.programs,
// common.public_programs: open or closed, dates resolved) as cards or a
// list, each with its state on `today` (open / opens <date> / closed), and a
// Register button to the club's sign-in link (ctx.signInUrl) plus
// "/register" while open: the editor opens Registration there, or the Join
// form for a family the club doesn't have yet.
// `include` "all" adds closed ones (unset: open and upcoming); `show` picks
// season, dates, price, divisions, summary, location (unset = all).
const REGISTRATION_LAYOUTS = new Set(["cards", "list"]);
const REGISTRATION_SHOW = ["season", "dates", "price", "divisions", "summary", "location"];

// "open", "upcoming" or "closed" on `today`.
export function programState(program, today) {
  const opens = str(program.opens);
  const closes = str(program.closes);
  if (program.status !== "open" || (closes && today && today > closes)) return "closed";
  if (opens && today && today < opens) return "upcoming";
  return "open";
}

function programPrice(fee, monthly, months) {
  const parts = [];
  if (packagePrice(fee) && fee) parts.push(`${packagePrice(fee)} registration`);
  if (packagePrice(monthly) && monthly) {
    const times = Number.isInteger(months) && months > 0 ? ` for ${months} months` : "";
    parts.push(`${packagePrice(monthly)}/month${times}`);
  }
  return parts.join(" + ");
}

function programCard(program, state, show, register) {
  const closes = formatDate(program.closes);
  const when = {
    open: `Registration open${closes ? ` until ${closes}` : ""}`,
    upcoming: `Registration opens ${formatDate(program.opens) || "soon"}`,
    closed: "Registration closed",
  }[state];
  const meta = [["season", "season"], ["location", "location"], ["schedule", "divisions"]]
    .filter(([k, choice]) => show.includes(choice) && str(program[k])).map(([k]) => str(program[k]));
  const price = show.includes("price") ? programPrice(program.fee_cents, program.monthly_cents, program.months) : "";
  const divisions = [];
  for (const d of list(program.divisions)) {
    const ownPrice = programPrice(d.fee_cents, d.monthly_cents, program.months);
    const bits = [str(d.name), str(d.schedule)].concat(show.includes("price") && ownPrice && ownPrice !== price ? [ownPrice] : []);
    const text = bits.filter((b) => b).join(" · ");
    if (text) divisions.push(`<li>${esc(text)}</li>`);
  }
  const summary = show.includes("summary") ? paragraphs(program.summary) : "";
  const cta = state === "open" && register[1] ? button(register[0], register[1]) : "";
  return (
    `<div class="sb-program sb-program-${state}"><h3>${esc(program.name)}</h3>` +
    (meta.length ? `<p class="sb-program-meta">${esc(meta.join(" · "))}</p>` : "") +
    (show.includes("dates") ? `<p class="sb-program-when">${esc(when)}</p>` : "") +
    (price ? `<p class="sb-program-price">${esc(price)}</p>` : "") +
    (summary ? `<div class="sb-program-summary">${summary}</div>` : "") +
    (show.includes("divisions") && divisions.length ? `<ul class="sb-program-divisions">${divisions.join("")}</ul>` : "") +
    (cta ? `<p class="sb-program-cta">${cta}</p>` : "") +
    "</div>"
  );
}

// `online: "on"`: a Buy button on each level with a price, to the club's
// sign-in link + /sponsor/<level_id> (Give.jsx; levels saved before ids
// have none and get no button).
const LEVEL_ID = /^[0-9a-f-]{36}$/;

function sponsorPackage(level, show, buy = "", label = "Buy") {
  const when = show.includes("dates") ? packageWhen(level) : "";
  const price = show.includes("price") ? packagePrice(level.price_cents) : "";
  const benefits = Array.isArray(level.benefits) ? level.benefits.filter((b) => typeof b === "string" && b) : [];
  const description = show.includes("description") ? paragraphs(level.description) : "";
  return (
    `<div class="sb-package"><h3>${esc(level.name)}</h3>` +
    (when ? `<p class="sb-package-when">${esc(when)}</p>` : "") +
    (price ? `<p class="sb-package-price">${esc(price)}</p>` : "") +
    (description ? `<div class="sb-package-desc">${description}</div>` : "") +
    (show.includes("benefits") && benefits.length ? `<ul class="sb-package-benefits">${benefits.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : "") +
    (buy && packagePrice(level.price_cents) && LEVEL_ID.test(str(level.level_id)) ? `<p class="sb-package-buy">${button(label, `${buy}/sponsor/${str(level.level_id)}`)}</p>` : "") +
    "</div>"
  );
}


// Content as a banner: the club's color, its sport drawn at the right, and
// its next game underneath. `banner` "on", or unset for a block
// with a heading that opens a page (ctx.opens: "home" or "page", smaller).
// The plain Background panel gives way to it; any other look of the club's
// own (another panel color, a photo, a title bar, a Small heading) doesn't.
export function isBanner(p, ctx) {
  if (p.banner === "off" || (p.layout_bg_on === true && !plainPanel(p))) return false;
  const opens = !!ctx.opens;
  if (p.banner === "on") return opens || !LAYOUT_SPANS.has(p.layout_span);
  return opens && p.heading_size !== "small" && !!str(p.heading);
}
function plainPanel(p) {
  return p.layout_bg_kind !== "photo" && !["accent", "secondary", "custom"].includes(p.layout_bg_color) && !barOn(p);
}

// As round as the block's Border settings (Slightly, Very; else site.css's).
function bannerRound(p) {
  return p.layout_bg_on === true && p.layout_rounded === true && ["small", "large"].includes(p.layout_radius) ? [`sb-banner-r-${p.layout_radius}`] : [];
}

// Its own spacing, and left-aligned unless the block's Text alignment says
// so. In a column (the row that opens a page), only its words: the row is the
// banner (openingRow).
function banner(block, p, classes, inner, ctx) {
  const align = LAYOUT_ALIGN.has(p.content_align) && p.content_align !== "left" ? [`sb-lay-${p.content_align}`] : [];
  const column = LAYOUT_SPANS.has(p.layout_span);
  const small = ctx.opens === "page" ? ["sb-banner-page"] : [];
  const cls = ["sb-block", "sb-content", ...(column ? ["sb-banner-lead"] : ["sb-banner", ...small, ...bannerRound(p)]), ...classes, ...align].join(" ");
  const words = `<div class="sb-inner"><div class="sb-content-body">${inner}</div></div>`;
  return (
    `<section class="${cls}" data-block-id="${esc(block.id)}">` +
    (column ? words : `<div class="sb-banner-main">${sportArt(ctx.info)}${words}</div>${bannerGame(p, ctx)}`) +
    "</section>"
  );
}
const bannerGame = (p, ctx) => (p.next_game === "off" || ctx.opens === "page" ? "" : nextGame(ctx));

// Whether the row that opens a page can be its banner: one line of short
// blocks, not a main column and sidebar with more stacked under them.
const BANNER_NEIGHBORS = new Set(["content", "image", "photos", "sponsors", "video"]);
function rowCanOpen(blocks) {
  const run = [];
  for (const b of blocks) {
    const span = obj(b.props).layout_span;
    if (!LAYOUT_SPANS.has(span)) break;
    run.push([str(b.type), span]);
  }
  let used = 0;
  const line = [];
  for (const [type, span] of run) {
    if (used + SPAN_SIXTHS[span] > 6) break;
    used += SPAN_SIXTHS[span];
    line.push([type, span]);
  }
  return line.every(([type]) => BANNER_NEIGHBORS.has(type)) && !run.slice(line.length).some(([, span]) => line.some((l) => l[1] === span));
}

// [before, after] the row that opens a page with a banner's words in it.
function openingRow(p, ctx) {
  const small = [ctx.opens === "page" ? " sb-banner-page" : "", ...bannerRound(p).map((c) => ` ${c}`)].join("");
  return [`<div class="sb-banner sb-banner-row${small}"><div class="sb-banner-main">${sportArt(ctx.info)}\n`, `\n</div>${bannerGame(p, ctx)}</div>`];
}

// Another block with a heading that opens a page (not Home): the heading in
// the small banner, across the top of the block.
function isHeaded(type, p, ctx) {
  return (
    ctx.opens === "page" && !["content", "hero", "html", "legal"].includes(type) && p.banner !== "off" && !LAYOUT_SPANS.has(p.layout_span) &&
    p.heading_size !== "small" && !!str(p.heading).replace(TRIM_RE, "") && (p.layout_bg_on !== true || plainPanel(p))
  );
}
function headed(html, p, ctx) {
  if (!html.startsWith('<section class="sb-block ')) return html;
  const at = html.indexOf(">") + 1;
  return (
    html.slice(0, at).replace("sb-block ", "sb-block sb-headed ") +
    `<div class="${["sb-banner sb-banner-page", ...bannerRound(p)].join(" ")}"><div class="sb-banner-main">${sportArt(ctx.info)}<div class="sb-inner">${heading(p.heading_size === "large" ? "h1" : "h2", p.heading)}</div></div></div>` +
    html.slice(at)
  );
}

function nextGame(ctx) {
  const today = str(ctx.today);
  const next = list(ctx.schedule)
    .map((row) => ({ g: row, date: parseDate(row.date) }))
    .filter(({ g: game, date: day }) => day && isGame(game) && !schedulePast(game, today))
    .sort(byDateTime)[0];
  if (!next) return "";
  const { g, date } = next;
  const team = teamName(list(ctx.teams).find((t) => str(t.team_id) === str(g.team_id)));
  const when = [dayLabel(date), timeLabel(g)].filter((part) => part).join(" · ");
  const location = gameLocation(g, placesById(ctx.locations));
  return (
    `<div class="sb-next"><div class="sb-inner"><strong>Next game</strong><span class="sb-next-who">${esc((team ? `${team} ` : "") + matchup(g))}</span>` +
    `<span>${esc(when)}</span>${location ? `<span>${location}</span>` : ""}</div></div>`
  );
}

const RENDERERS = {
  // An older club's opening block: the banner too, unless it has a photo.
  hero(block, p, ctx) {
    const image = cssUrl(p.image);
    const classes = [`sb-align-${p.align === "left" ? "left" : "center"}`];
    if (image) classes.push("sb-has-image");
    let inner = `<h1>${esc(p.heading)}</h1>`;
    if (str(p.subheading)) inner += `<p class="sb-lead">${esc(p.subheading)}</p>`;
    inner += button(p.buttonText, p.buttonUrl);
    if (!image && isBanner({ ...p, heading_size: "large" }, ctx)) return banner(block, p, ["sb-content-large"], inner, ctx);
    const style = image ? ` style="background-image:url('${esc(image)}')"` : "";
    return section(block, classes, inner, style);
  },

  text(block, p) {
    return section(block, [], `<div class="sb-narrow">${blockHeading(p)}${markdown(p.body)}</div>`);
  },

  // Image: one picture, or (`source`: upload / album / albums) the photos a
  // Photos block shows, drawn exactly as it draws them.
  image(block, p, ctx) {
    const aligned = IMAGE_ALIGNS.has(p.image_align) ? [`sb-imgal-${p.image_align}`] : [];
    const kind = drawnAs("image", p);
    if (kind !== "image") {
      const display = IMAGE_DISPLAYS.has(p.display) ? p.display : "";
      const items = display ? photoItems(kind, p, ctx) : [];
      if (items.length) return section({ ...block, type: kind }, aligned, photoHead(kind, p, ctx) + photoDisplay(display, items, p));
      const tiles = !display && TILE_SIZES.has(p.tile_size) ? [`sb-tiles-${p.tile_size}`] : [];
      return RENDERERS[kind]({ ...block, type: kind, layout: [...(block.layout || []), ...aligned, ...tiles] }, p, ctx);
    }
    const single = singleUpload(p);
    if (single) p = { ...p, src: single.src, alt: single.alt };
    const src = safeUrl(p.src);
    const ownWidth = imageOwnWidth(p);
    const classes = [
      ...(ownWidth ? [`sb-width-${ownWidth}`] : []),
      ...(IMAGE_SIZES.has(p.image_size) ? [`sb-img-${p.image_size}`] : []),
      ...aligned,
    ];
    if (!src) {
      const empty = placeholder(ctx, "Add an image");
      return empty ? section(block, classes, empty) : "";
    }
    const caption = str(p.caption) ? `<figcaption>${esc(p.caption)}</figcaption>` : "";
    const figure = `<figure class="sb-figure"><img src="${esc(src)}" alt="${esc(p.alt)}" loading="lazy">${caption}</figure>`;
    // An upload has a Heading, however many pictures there are.
    return section(block, classes, (single ? blockHeading(p) : "") + figure);
  },

  features(block, p) {
    // `fold`: a card with a title and text shows its title and opens to its
    // text (<details>, so no script is needed). The old `collapse`, on by
    // default, is ignored.
    const fold = p.fold === true;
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
    const images = galleryItems(p).join("");
    const body = images ? `<div class="sb-gallery">${images}</div>` : placeholder(ctx, "Add some photos");
    return section(block, [], blockHeading(p) + body);
  },

  cta(block, p) {
    return section(block, [], blockHeading(p) + markdown(p.text) + button(p.buttonText, p.buttonUrl));
  },

  contact(block, p, ctx) {
    const info = obj(ctx.info);
    const shown = Array.isArray(p.show) ? p.show.filter((v) => CONTACT_SHOW.has(v)) : ["email", "phone", "address"];
    // Always Club Info's; what older blocks typed in is ignored.
    const email = str(info.email);
    const phone = str(info.phone);
    const street = str(info.street_address);
    const address = str(info.mailing_address);
    const lines = (text) => esc(text.replace(/\r\n/g, "\n")).replace(/\n/g, "<br>");
    const items = [];
    if (shown.includes("email") && email) {
      items.push(`<li><span>Email</span><a href="mailto:${esc(email.trim())}">${esc(email)}</a></li>`);
    }
    if (shown.includes("phone") && phone) {
      items.push(`<li><span>Phone</span><a href="tel:${esc(phone.replace(/[^0-9+]/g, ""))}">${esc(phone)}</a></li>`);
    }
    // One line for both when they're the same place.
    const same = shown.includes("street") && shown.includes("address") && street.trim() === address.trim();
    if (shown.includes("street") && street) {
      const url = mapsUrl(street);
      const text = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${lines(street)}</a>` : lines(street);
      items.push(`<li><span>${same ? "Address" : "Street address"}</span><div>${text}</div></li>`);
    }
    if (shown.includes("address") && address && !same) {
      items.push(`<li><span>Mailing address</span><div>${lines(address)}</div></li>`);
    }
    const layout = CONTACT_LAYOUTS.has(p.layout) ? p.layout : "list";
    const cls = layout === "list" ? "sb-contact" : `sb-contact sb-contact-${layout}`;
    const details = items.length ? `<ul class="${cls}">${items.join("")}</ul>` : "";
    let socials = "";
    if (shown.includes("socials")) {
      const links = SOCIAL_LINKS.map(([key, label]) => [safeUrl(info[key]), label, key])
        .filter(([url]) => url && url !== "#")
        .map(socialLink);
      socials = links.length ? `<p class="sb-socials">${links.join("")}</p>` : "";
    }
    return section(block, [], `<div class="sb-narrow">${blockHeading(p)}${details}${socials}</div>`);
  },
  // Content block: heading (small h3, medium h2, large/xlarge h1), Markdown
  // text, and button, all optional. Replaces hero / text / cta, which still
  // render.
  content(block, p, ctx) {
    const size = CONTENT_HEADING_SIZES.has(p.heading_size) ? p.heading_size : "";
    const large = size === "large" || size === "xlarge";
    const text = markdown(p.text);
    const head = barOn(p) ? "" : heading(large ? "h1" : size === "small" ? "h3" : "h2", p.heading);
    const rest =
      (text ? `<div class="sb-content-text">${text}</div>` : "") +
      // The "Show a button" toggle; blocks from before it show one when it has text.
      (p.show_button !== false ? button(p.buttonText, p.buttonUrl) : "");
    const inner = head + rest;
    if (!inner && !(barOn(p) && str(p.heading))) {
      const empty = placeholder(ctx, "Add a heading or some text.");
      return empty ? section(block, [], empty) : "";
    }
    const classes = [...(large ? ["sb-content-large"] : []), ...(size === "xlarge" ? ["sb-content-xlarge"] : [])];
    if (inner && isBanner(p, ctx)) return banner(block, p, classes, inner, ctx);
    return section(block, classes, inner ? `<div class="sb-content-body">${inner}</div>` : "");
  },
  legal(block, p, ctx) {
    const labels = Object.fromEntries(LEGAL_LINKS);
    const key = str(p.key);
    if (!Object.hasOwn(labels, key)) return "";
    const label = labels[key];
    return section(block, [], `<div class="sb-narrow"><h1>${label}</h1>${markdown(legalText(ctx.info, key))}</div>`);
  },
  payments(block, p, ctx) {
    const info = obj(ctx.info);
    const purpose = PAYMENT_PURPOSES.has(p.purpose) ? p.purpose : "";
    const layout = PAYMENT_LAYOUTS.has(p.layout) ? p.layout : "cards";
    let methods = list(info.payments).filter(
      (m) => typeof m.kind === "string" && Object.hasOwn(PAYMENT_KINDS, m.kind) && (!purpose || (Array.isArray(m.purposes) && m.purposes.includes(purpose)))
    );
    // `online`: a button to give online (signed in: the club's sign-in link
    // + /give, with the purpose).
    const signIn = p.online === "on" ? safeUrl(ctx.signInUrl) : "";
    const give = signIn ? `<p class="sb-pay-online">${button(str(p.buttonText) || "Give online", `${signIn}/give${purpose ? `/${purpose}` : ""}`)}</p>` : "";
    // Nothing to show: the editor preview draws dimmed examples so the
    // layout can be judged; published pages skip the block.
    const example = !methods.length && !give;
    if (example) {
      if (!ctx.preview) return "";
      methods = PAYMENT_EXAMPLES;
    }
    const cards = methods.map((m) => paymentCard(m, info)).join("");
    const cls = `sb-pay sb-pay-${layout}${example ? " sb-pay-example" : ""}`;
    return section(block, [], blockHeading(p) + (cards ? `<div class="${cls}">${cards}</div>` : "") + give);
  },
  store(block, p, ctx) {
    const options = (i) => {
      const parts = [["Sizes", i.sizes], ["Colors", i.colors]].flatMap(([title, names]) => {
        const shown = (Array.isArray(names) ? names : []).filter((v) => typeof v === "string" && v);
        return shown.length ? [`${title}: ${shown.join(", ")}`] : [];
      });
      return parts.length ? `<p class="sb-store-options">${esc(parts.join(" · "))}</p>` : "";
    };
    const items = list(obj(ctx.info).store).filter((i) => i.on === "on" && sponsorActive(i, str(ctx.today)) && str(i.name) && ITEM_ID_RE.test(str(i.item_id)));
    if (!items.length) {
      if (!ctx.preview) return "";
      return section(block, [], blockHeading(p) + placeholder(ctx, "No store items for sale. Add them in Transactions › Store."));
    }
    const layout = STORE_LAYOUTS.has(p.layout) ? p.layout : "cards";
    const signIn = safeUrl(ctx.signInUrl);
    const label = str(p.buttonText) || "Buy";
    const cards = items.map((i) => {
      const image = safeUrl(i.image);
      const price = packagePrice(i.price_cents);
      return `<div class="sb-store-item">`
        + (image.startsWith("https://") ? `<img class="sb-store-img" src="${esc(image)}" alt="" loading="lazy">` : "")
        + `<h3>${esc(i.name)}</h3>`
        + (price ? `<p class="sb-store-price">${price}</p>` : "")
        + (str(i.description) ? `<p class="sb-store-desc">${esc(i.description)}</p>` : "")
        + options(i)
        + (signIn ? `<p class="sb-store-buy">${button(label, `${signIn}/store/${i.item_id}`)}</p>` : "")
        + "</div>";
    }).join("");
    const noteHtml = markdown(str(p.note));
    const note = noteHtml ? `<div class="sb-store-note">${noteHtml}</div>` : "";
    return section(block, [], `${blockHeading(p)}<div class="sb-store-items sb-store-${layout}">${cards}</div>${note}`);
  },
  registration(block, p, ctx) {
    const today = str(ctx.today);
    const everything = p.include === "all";
    const items = [];
    for (const program of list(ctx.programs)) {
      const state = programState(program, today);
      if (str(program.name) && (everything || state !== "closed")) items.push([program, state]);
    }
    const layout = REGISTRATION_LAYOUTS.has(p.layout) ? p.layout : "cards";
    const show = Array.isArray(p.show) ? p.show.filter((x) => REGISTRATION_SHOW.includes(x)) : REGISTRATION_SHOW;
    if (!items.length) {
      if (!ctx.preview) return "";
      return section(block, [], blockHeading(p) + placeholder(ctx, "No programs open for registration. Set a program to Open in Registration."));
    }
    const signIn = safeUrl(ctx.signInUrl);
    const register = [str(p.buttonText) || "Register", signIn ? `${signIn}/register` : ""];
    const cards = items.map(([program, state]) => programCard(program, state, show, register)).join("");
    const noteHtml = markdown(str(p.note));
    const note = noteHtml ? `<div class="sb-program-note">${noteHtml}</div>` : "";
    return section(block, [], `${blockHeading(p)}<div class="sb-programs sb-programs-${layout}">${cards}</div>${note}`);
  },
  packages(block, p, ctx) {
    let levels = offeredLevels(clubLevels(ctx.sponsor_tiers, ctx.sponsor_levels), str(ctx.today));
    const chosen = sponsorLevels(p.levels);
    if (chosen) levels = levels.filter((lv) => chosen.includes(str(lv.name)));
    const layout = PACKAGE_LAYOUTS.has(p.layout) ? p.layout : "cards";
    const show = Array.isArray(p.show) ? p.show.filter((x) => PACKAGE_SHOW.includes(x)) : PACKAGE_SHOW;
    if (!levels.length) {
      if (!ctx.preview) return "";
      return section(block, [], blockHeading(p) + placeholder(ctx, "No sponsor levels to offer. Check the levels and their dates under Sponsors."));
    }
    const noteHtml = markdown(str(p.note));
    const note = noteHtml ? `<div class="sb-package-note">${noteHtml}</div>` : "";
    const twice = (lv) => levels.filter((other) => str(other.name) === str(lv.name)).length > 1;
    const buy = p.online === "on" ? safeUrl(ctx.signInUrl) : "";
    const label = str(p.buyText) || "Buy";
    const cards = levels.map((lv) => sponsorPackage(lv, levelUpcoming(lv, str(ctx.today)) || twice(lv) ? ["dates", ...show] : show, buy, label)).join("");
    // One button for the whole block, under the packages.
    const ctaHtml = button(p.buttonText, p.buttonUrl);
    const cta = ctaHtml ? `<div class="sb-packages-cta">${ctaHtml}</div>` : "";
    return section(block, [], `${blockHeading(p)}<div class="sb-packages sb-packages-${layout}">${cards}</div>${cta}${note}`);
  },
  sponsors(block, p, ctx) {
    const tiers = Array.isArray(ctx.sponsor_tiers) ? ctx.sponsor_tiers.filter((t) => typeof t === "string" && t) : SPONSOR_TIERS;
    // `levels`: only sponsors at these levels (every level when empty).
    const levels = sponsorLevels(p.levels);
    const sponsors = liveSponsors(ctx, levels);
    const layout = SPONSOR_LAYOUTS.has(p.layout) ? p.layout : "tiers";
    const shownTiers = levels ? tiers.filter((t) => levels.includes(t)) : tiers;
    const show = sponsorShow(p);
    // The text under the sponsors (`thanks`, Markdown, tags filled); blocks
    // from before it say thanks under a Spotlight only.
    const name = str(obj(ctx.tags).name);
    const thanksText = typeof p.thanks === "string" ? p.thanks : layout === "spotlight" && name ? `Thank you for supporting ${name}.` : "";
    const thanksHtml = markdown(thanksText);
    const thanks = thanksHtml ? `<div class="sb-sponsor-thanks">${thanksHtml}</div>` : "";
    const classes = SPONSOR_LOGO_SIZES.has(p.logo_size) ? [`sb-logo-${p.logo_size}`] : [];
    let body;
    if (!sponsors.length) {
      body = '<p class="sb-post-empty">No sponsors listed yet.</p>';
    } else if (layout === "spotlight") {
      const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
      body = `${spotlight(sponsors, show)}${thanks}</div>${more}`;
    } else if (layout === "carousel") {
      // One row of cards that SITE_SCRIPT moves along (without it, a row to
      // scroll by hand), with the Scrolling (`arrows`) controls.
      const cards = sponsors.map((s) => sponsorCard(s, "sb-sponsor", str(s.tier), false, show)).join("");
      const controls = own(SPONSOR_CONTROLS, str(p.arrows)) ? SPONSOR_CONTROLS[str(p.arrows)] : SPONSOR_CONTROLS[""];
      body = carousel("sb-sponsor-carousel", cards, carouselMs(p.seconds, SPONSOR_CAROUSEL_MS), ...controls) + thanks;
    } else if (layout === "cards") {
      // One grid of cards, each with its level; no level headings.
      body = `<div class="sb-sponsor-grid">${sponsors.map((s) => sponsorCard(s, "sb-sponsor", str(s.tier), false, show)).join("")}</div>${thanks}`;
    } else {
      const tierNames = shownTiers;
      const groups = tierNames.map((tier) => [tier, sponsors.filter((s) => str(s.tier) === tier)]);
      groups.push(["Other sponsors", sponsors.filter((s) => !tierNames.includes(str(s.tier)))]);
      body = groups
        .filter(([, group]) => group.length)
        .map(
          ([tier, group]) =>
            `<h3 class="sb-sponsor-group">${esc(tier)}</h3><div class="sb-sponsor-grid">` +
            group.map((s) => sponsorCard(s, "sb-sponsor", "", false, show)).join("") +
            "</div>"
        )
        .join("") + thanks;
    }
    return section(block, classes, blockHeading(p) + body);
  },
  photos(block, p, ctx) {
    const kind = drawnAs("photos", p);
    return RENDERERS[kind]({ ...block, type: kind }, p, ctx);
  },
  staff(block, p, ctx) {
    const which = STAFF_FILTERS.has(p.which) ? p.which : "all";
    const layout = STAFF_LAYOUTS.has(p.layout) ? p.layout : "cards";
    const fields = Array.isArray(p.fields) ? p.fields.filter((f) => STAFF_FIELDS.has(f)) : [...STAFF_FIELDS];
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
        const image = fields.includes("photo") ? staffImage(m, "sb-staff-avatar") : "";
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
      const head = `<th>Name</th>${cols.map(([, label]) => `<th>${label}</th>`).join("")}`;
      const items = people.map((m) => {
        const cells = [`<td>${esc(m.name)}</td>`];
        for (const [key] of cols) {
          cells.push(key === "title" ? `<td>${esc(str(m.title) || roleTitle(m))}</td>` : `<td>${staffLinks(m, [key]).join("")}</td>`);
        }
        return `<tr>${cells.join("")}</tr>`;
      });
      body = `<div class="sb-table-wrap"><table class="sb-staff-table"><thead><tr>${head}</tr></thead><tbody>${items.join("")}</tbody></table></div>`;
    }
    return section(block, [], blockHeading(p) + body);
  },
  news(block, p, ctx) {
    const layout = NEWS_LAYOUTS.has(p.layout) ? p.layout : "cards";
    const show = ["news", "events"].includes(p.show) ? p.show : "both";
    const limit = ONE_TO_99_RE.test(str(p.limit)) ? Number(p.limit) : 0;
    const current = currentPosts(ctx.news, ctx.schedule, str(ctx.today), ctx.locations);
    const events = current.events;
    // News always pages (an old "How many", else NEWS_PAGE_SIZE) and shows
    // only current stories; events drop off after their day.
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
        return `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog, undefined, sportArt(ctx.info))}</div>`;
      }
      const page = (post) => {
        const n = Math.floor(posts.indexOf(post) / pageSize) + 1;
        return ` data-page="${n}"${n > 1 ? " data-page-hidden" : ""}`;
      };
      const pages = Math.ceil(posts.length / pageSize);
      return `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog, page, sportArt(ctx.info))}</div>${pager(pages, pageSize)}`;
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
    const layout = SCHEDULE_LAYOUTS.has(p.layout) ? p.layout : "table";
    const show = SCHEDULE_SHOW.has(p.show) ? p.show : "upcoming";
    const limit = ONE_TO_99_RE.test(str(p.limit)) ? Number(p.limit) : 0;
    const today = str(ctx.today);
    const team = str(p.team);
    const teams = new Map(list(ctx.teams).map((t) => [str(t.team_id), t]));
    const teamLabel = (g) => (str(g.team_id) ? teamName(teams.get(str(g.team_id))) : g.kind === "event" ? "All teams" : "");

    // A one-team block also shows the club-wide events.
    let items = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team || (g.kind === "event" && !str(g.team_id))));
    if (show === "upcoming") items = items.filter(({ g }) => !schedulePast(g, today));
    if (show === "results") items = items.filter(({ g }) => schedulePast(g, today));
    const days = SCHEDULE_DAYS.map(String).includes(str(p.days)) ? Number(p.days) : 0;
    const cutoff = days && show !== "results" ? addDays(today, days) : "";
    if (cutoff) items = items.filter(({ g }) => g.date <= cutoff);
    items.sort((a, b) => (a.g.date < b.g.date ? -1 : a.g.date > b.g.date ? 1 : 0));
    if (show === "results") items.reverse();
    // Paging: every row, "How many" per page; otherwise "How many" is a cap.
    const pageSize = p.paging === "on" ? limit || SCHEDULE_PAGE_SIZE : 0;
    if (limit && !pageSize) items = items.slice(0, limit);
    const pages = pageSize ? Math.ceil(items.length / pageSize) : 0;
    const pageNo = pages > 1 ? items.map((_, i) => Math.floor(i / pageSize) + 1) : null;

    // The team filter appears when the block shows every team and more
    // than one is on it; without JavaScript every row just stays visible.
    const showTeam = !team;
    const present = new Set(items.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => str(t.team_id) && present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter = showTeam && filterTeams.length > 1 ? teamFilter(filterTeams) : "";

    const empty = { upcoming: "Nothing scheduled right now.", results: "No results yet.", all: "Nothing on the schedule yet." }[show];
    let body = items.length
      ? renderSchedule(items, layout, teamLabel, showTeam, placesById(ctx.locations), (g) =>
          photosLink(g, albumsById(ctx.albums), ctx.basePath, "sb-game-link"), pageNo
        )
      : `<p class="sb-post-empty">${empty}</p>`;
    if (pageNo) {
      const [back, forward] = show === "results" ? ["‹ Newer", "Older ›"] : ["‹ Earlier", "Later ›"];
      body = `<div class="sb-paged">${body}</div>${pager(pages, pageSize, back, forward)}`;
    }
    const first = SCHEDULE_CALENDAR.has(p.calendar) ? p.calendar : "";
    if (first && items.length) {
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
      body = toggle + pane("list", body) + pane("calendar", calendar(items, teamLabel, showTeam, ctx.today));
    }
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], blockHeading(p) + filter + body + more);
  },
  // Schedule & News for one team or all (club-wide events and stories always
  // show). Table and Calendar go by date (newest first when only past items
  // show); all but the calendar page.
  feed(block, p, ctx) {
    const layout = FEED_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    const types = Array.isArray(p.types) ? FEED_TYPES.filter((t) => p.types.includes(t)) : FEED_DEFAULT_TYPES;
    const today = str(ctx.today);
    const team = str(p.team);
    const teams = new Map(list(ctx.teams).map((t) => [str(t.team_id), t]));
    const teamLabel = (g) => (str(g.team_id) ? teamName(teams.get(str(g.team_id))) : g.kind === "event" ? "All teams" : "");
    const limit = ONE_TO_99_RE.test(str(p.limit)) ? Number(p.limit) : 0;
    const days = SCHEDULE_DAYS.map(String).includes(str(p.days)) ? Number(p.days) : 0;
    const cutoff = days ? addDays(today, days) : "";
    const kindOf = (g) => {
      const past = schedulePast(g, today);
      if (g.kind === "practice") return past ? "" : "practices";
      if (g.kind === "event") return past ? "" : "events";
      return past ? "results" : "games";
    };
    const entries = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team || (g.kind === "event" && !str(g.team_id))))
      .filter(({ g }) => types.includes(kindOf(g)) && (!cutoff || kindOf(g) === "results" || g.date <= cutoff))
      .sort(byDateTime);
    const stories = types.includes("news") ? currentPosts(ctx.news, [], today, ctx.locations).news : [];
    const upcomingTypes = types.some((t) => t === "games" || t === "practices" || t === "events");

    // The team filter: a block for every team with more than one on it.
    const showTeam = !team;
    const filterOn = showTeam && p.team_filter !== "off";
    const present = new Set(entries.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => str(t.team_id) && present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter = filterOn && filterTeams.length > 1 ? teamFilter(filterTeams) : "";

    const albums = albumsById(ctx.albums);
    const places = placesById(ctx.locations);
    // Sponsors showing today, for "Sponsored by" in a sponsor's event popup.
    const sponsors = new Map(liveSponsors(ctx).map((s) => [str(s.sponsor_id), s]));
    // Table and Calendar: stories as rows of their own kind.
    const dated = [
      ...entries,
      ...stories
        .map((post) => ({ g: { kind: "news", game_id: post.post_id, title: post.title, date: post.date, details: post.body, album_id: post.album_id, tags: post.tags }, date: parseDate(post.date) }))
        .filter(({ date }) => date),
    ].sort(byDateTime);
    if (!upcomingTypes) dated.reverse();
    // Games, practices, and events as posts beside the stories.
    const toPost = ({ g }) => {
      const label = teamLabel(g);
      const tag = g.kind === "event" ? "" : g.kind === "practice" ? "Practice" : schedulePast(g, today) ? "Result" : { home: "Home", away: "Away" }[str(g.home_away)] || "Game";
      return {
        post_id: g.game_id,
        kind: g.kind === "event" ? "event" : "",
        tag,
        tag_kind: ["Home", "Away"].includes(tag) ? "game" : tag.toLowerCase(),
        title: (showTeam && label ? `${label}: ` : "") + matchup(g),
        date: g.date,
        end_date: eventEnd(g) ? g.end_date : "",
        time: timeLabel(g),
        location: place(g, places).name,
        body: g.kind === "event" ? g.details : g.notes,
        link: g.kind === "event" ? g.link : "",
        image: "",
        album_id: g.album_id,
        extra: labelPills(g) + gameResult(g),
        // The place with its map link (renderer-built markup), and for the
        // popup the team when the title leaves it out (a one-team block).
        place_html: gameLocation(g, places),
        team: showTeam ? "" : label,
        sponsor_html: sponsoredBy(g, sponsors),
      };
    };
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
      if (pageNo) body = `<div class="sb-paged">${body}</div>${pager(pages, pageSize, "‹ Previous", "Next ›")}`;
    } else {
      const items = upcomingFirst(
        [
          ...entries.map((row) => ({ post: toPost(row), date: row.g.date, upcoming: kindOf(row.g) !== "results", team: str(row.g.team_id) || "*" })),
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
        ? `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos, dialog, attrs, sportArt(ctx.info))}</div>` +
          pager(pages, pageSize, "‹ Previous", "Next ›") +
          posts.map((post) => postDialog(post, dialog(post), albums, ctx.basePath)).join("")
        : empty;
    }
    // A List / Calendar switch beside the list layouts (`calendar`: which first).
    const first = layout !== "calendar" && SCHEDULE_CALENDAR.has(p.calendar) ? p.calendar : "";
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
    // The "Show a button" switch; blocks from before it show one when it has text.
    const more = p.show_button !== false && str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], blockHeading(p) + filter + body + more);
  },
  // Every album with photos, newest first, each linking to its own page.
  albums(block, p, ctx) {
    const cards = albumCards(p, ctx);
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
    const photos = albumPhotos(album).map(albumItem).join("");
    return section(block, [], `${photoHead("album", p, ctx)}<div class="sb-album-photos">${photos}</div>`);
  },
  video(block, p, ctx) {
    const { id, src } = youtubeVideo(p.url);
    if (!src) {
      const empty = placeholder(ctx, "Paste a YouTube link.");
      return empty ? section(block, [], blockHeading(p) + empty) : "";
    }
    const title = str(p.heading) || "YouTube video";
    const caption = str(p.caption) ? `<p class="sb-video-caption">${esc(p.caption)}</p>` : "";
    // YouTube won't play in the origin-less preview frame, so the preview
    // shows the thumbnail.
    const player = ctx.preview
      ? `<div class="sb-video sb-video-preview"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="">` +
        '<span class="sb-video-play" aria-hidden="true"></span><span class="sb-video-note">Plays on the published site</span></div>'
      : `<div class="sb-video"><iframe src="${esc(src)}" title="${esc(title)}" loading="lazy" allow="${VIDEO_ALLOW}" ` +
        'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>';
    return section(block, [], blockHeading(p) + player + caption);
  },
  html(block, p, ctx) {
    const content = sanitizeHtml(p.html);
    if (BLANK_RE.test(content)) {
      const empty = placeholder(ctx, "Add some HTML.");
      return empty ? section(block, [], empty) : "";
    }
    return section(block, [], `<div class="sb-rich">${content}</div>`);
  },
  // Teams' rosters in the order picked (props.teams; older blocks have
  // props.team), each under its name when there are two or more.
  roster(block, p, ctx) {
    const layout = ROSTER_LAYOUTS.has(p.layout) ? p.layout : "table";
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

// A player's photo (or their number, else initials, on a tint), number, and details line,
// shared by roster cards and the table's popups.
function playerParts(x, showSize) {
  const photo = smallPhoto(x, "photo");
  const image =
    photo && photo !== "#"
      ? `<img class="sb-player-photo" src="${esc(photo)}" alt="" loading="lazy">`
      : `<div class="sb-player-photo sb-player-nophoto">${esc(hasNumber(x) ? x.number : initials(playerName(x)))}</div>`;
  const sizes = showSize ? [str(x.height), withUnit(x.weight, ["", " lb"])] : [];
  const born = birthDate(x) ? `Born ${birthDate(x)}` : "";
  const meta = [str(x.position), withUnit(x.grade, ["Grade ", ""]), born, ...sizes].filter((part) => part);
  return {
    image,
    number: hasNumber(x) ? `<p class="sb-player-number">#${esc(x.number)}</p>` : "",
    meta: meta.length ? `<p class="sb-player-meta">${esc(meta.join(" · "))}</p>` : "",
  };
}

// One team's players as a table or cards; in the table each name opens a
// popup (dialog ids start with `ids`). Mirrors _roster_body.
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
    const items = players.map(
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
    body = `<div class="sb-table-wrap"><table class="sb-roster">${head}<tbody>${items.join("")}</tbody></table></div>${dialogs.join("")}`;
  }
  return body;
}

// {{club.*}} tags: filled from Club Info and the name before escaping and URL
// checks, so they can't bypass either. Unknown tags stay as typed.
const CLUB_TAG = /\{\{\s*club\.([a-z_]+)\s*\}\}/g;
export const CLUB_INFO_KEYS = ["email", "phone", "street_address", "mailing_address", "website", "instagram", "x", "facebook", "tiktok", "youtube", "threads", "terms"];
// Legal pages, each published at legal/<key>/ (legalPages) and linked from
// the footer. Not tags. Terms: Markdown in Club Info (when set). The privacy
// and cookie policies are the platform's own (PRIVACY_POLICY, COOKIE_POLICY),
// on every site.
const LEGAL_LINKS = [
  ["privacy", "Privacy policy"],
  ["terms", "Terms"],
  ["cookies", "Cookie policy"],
];
const LEGAL_KEYS = new Set(LEGAL_LINKS.map(([key]) => key));

// Team Manager's privacy policy, the same on every site (Markdown), with the
// club's contact details added (privacyPolicy). Mirrors PRIVACY_POLICY in
// renderer.py. Have counsel review changes (docs/legal.md).
export const PRIVACY_POLICY = "Last updated: December 29, 2026\n\nThis site is built and hosted with Team Manager, a platform for youth sports clubs. This policy explains what information is collected through this site and the club's member portal, how it is used, and the choices you have. Team Manager writes and keeps it up to date, and it is the same on every club's site.\n\n# The short version\n\nThe club decides what it collects about its members and uses it to run the club. Team Manager hosts the site and the portal for the club. Neither sells your information or shares it with advertisers.\n\n# What is collected\n\n- **Accounts.** Signing in to the member portal needs an account: an email address and a password, or a Google sign-in.\n- **Family and player details** entered by a parent or the club: names, birth dates, contact details, teams, and roster details such as number and position.\n- **Photos and documents.** Player, staff and club photos, and documents (such as forms) added for a player or family.\n- **Messages and sign-ups** in the portal: team messages, announcements and volunteer sign-ups.\n- **Registrations and payments**: the programs a child is registered for, signed waivers, answers to the club's questions, charges and payments. Card details are handled by a payment provider; only the last four digits of a card are kept.\n- **Email and text choices**, including any agreement to receive texts.\n- **Activity records**: who changed what, and when documents were viewed or changed, to keep information safe.\n- **Visits to this site.** The hosting service records each page request: the page, the time, the browser, and the internet address it came from. These records are only counted into visit totals for the club and Team Manager, then deleted.\n\n# Children's information\n\nInformation about children is entered by their parents or guardians, or by the club. A child under 13 can sign in only after a parent allows it. A child's birth date, email, phone and documents never appear on the public site and are never shown to other families. The roster details and photos the club chooses to publish (such as name, number, position and photo) do appear on the public site.\n\n# How it is used\n\n- To run the club: teams, schedules, registration, billing, volunteering and messages between coaches and families.\n- To show the club's public site: the teams, rosters, schedules, news, staff and sponsors the club publishes.\n- To send account emails (such as invitations, registration updates and receipts), and club updates or texts you agreed to receive.\n\nIt is never used for advertising.\n\n# Who can see it\n\n- **Club staff** see what their role needs: for example, a coach sees the rosters and family contacts of their own teams.\n- **Other families** on a team see only the contacts shared with the team, never hidden contacts or private player details.\n- **Service providers** that run the platform (hosting, email, text messages, payments) use it only to provide those services.\n- It may be disclosed when the law requires it.\n\n# Cookies and analytics\n\nThe Cookie policy, linked at the foot of every page, explains what is stored on your device and lists any visitor analytics the club has turned on.\n\n# Your choices\n\n- Update your own contact details and email and text choices in the club's member portal.\n- Stop club update emails with the unsubscribe link in any of them, and texts by replying STOP.\n- Ask the club to correct or delete your family's information.\n\n# How long it is kept\n\nInformation is kept while the club uses Team Manager. Team messages are deleted 90 days after the team's season ends. Deleted documents, and earlier versions of replaced ones, are kept for 30 days, then erased. Records of visits to this site are deleted after 30 days. When a club leaves Team Manager its information is deleted, except a record of who deleted it.\n\n# Security\n\nInformation travels over encrypted connections. Documents are stored privately and opened only through short-lived links, for people allowed to see them.\n\n# Changes and questions\n\nTeam Manager may update this policy as the platform changes; the latest version is always on this page. For questions about your information, or to correct or delete it, contact the club.";

// Team Manager's cookie policy, the same on every site (Markdown). Mirrors
// COOKIE_POLICY in renderer.py.
const COOKIE_POLICY = "Last updated: December 19, 2026\n\nThis site is built and hosted with Team Manager. This policy explains how cookies and similar technologies are used when you visit it. Team Manager writes and keeps it up to date, and it is the same on every club's site.\n\n# The short version\n\nThis site does not use cookies for advertising, tracking, or analytics, and it does not sell or share your information with advertisers.\n\n# What this site stores on your device\n\n- **Nothing by itself.** The pages you read here do not set cookies or save anything in your browser's storage.\n- **Signing in.** The Sign in link opens Team Manager's sign-in page, a separate site. Signing in there uses cookies that are strictly necessary to keep you signed in and protect your account, never for tracking. After you sign in, your session is kept only until you close that browser tab.\n\n# Content from other services\n\nSome parts of a page come from other services, which follow their own policies:\n\n- **Fonts** load from Google Fonts. Google receives your device's IP address to deliver them but does not set cookies for this.\n- **YouTube videos** use YouTube's privacy-enhanced mode (youtube-nocookie.com): nothing is stored until you play a video. Once you do, YouTube may store information on your device under its own policy.\n- **Links** to other sites (social media, payment services such as Venmo or PayPal, team stores, registration) take you to those sites, which use their own cookies.\n\n# Your choices\n\nThis site sets no optional cookies, so there is nothing to turn on or off here. You can block or delete cookies in your browser's settings at any time; blocking them on the sign-in page will stop you from signing in.\n\n# Changes and questions\n\nTeam Manager may update this policy as the platform changes; the latest version is always on this page. For questions about this club's site, contact the club using the details on its site.";

// Visitor analytics a club turned on in Club Info (published pages only,
// never the preview): a Google Analytics measurement ID and a Meta Pixel
// ID, each a strict pattern so nothing typed reaches a script but an ID.
// Mirrors analytics_ids.
export function analyticsIds(info) {
  const i = obj(info);
  return {
    ga: GA_ID_RE.test(str(i.analytics_ga)) ? str(i.analytics_ga) : "",
    pixel: PIXEL_ID_RE.test(str(i.analytics_pixel)) ? str(i.analytics_pixel) : "",
  };
}

function analyticsTags(info) {
  const { ga, pixel } = analyticsIds(info);
  const out = [];
  if (ga) {
    out.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${ga}"></script>`);
    out.push(`<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());gtag("config","${ga}");</script>`);
  }
  if (pixel) {
    out.push(
      '<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};' +
        'if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;' +
        's=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");' +
        `fbq("init","${pixel}");fbq("track","PageView");</script>`
    );
  }
  return out.join("");
}

// The cookie policy, saying which analytics the club turned on. Mirrors
// cookie_policy.
function cookiePolicy(info) {
  const { ga, pixel } = analyticsIds(info);
  if (!ga && !pixel) return COOKIE_POLICY;
  const tools = [ga ? "- **Google Analytics** (Google): counts visits and the pages viewed. Google's privacy policy: policies.google.com/privacy." : "", pixel ? "- **Meta Pixel** (Meta): measures visits, and the club may use it for Facebook and Instagram ads. Meta's privacy policy: facebook.com/privacy/policy." : ""].filter((line) => line).join("\n");
  return COOKIE_POLICY.replace("This site does not use cookies for advertising, tracking, or analytics, and it does not sell or share your information with advertisers.", "This club has turned on visitor analytics (listed below), which use cookies to count visits and see how the site is used. Team Manager itself does not sell or share your information with advertisers.")
    .replace("- **Nothing by itself.** The pages you read here do not set cookies or save anything in your browser's storage.", "- **Analytics.** The tools listed under Analytics set cookies to count visits and see which pages are read.")
    .replace("This site sets no optional cookies, so there is nothing to turn on or off here.", "You can block analytics cookies in your browser's settings, or with Google's opt-out add-on (tools.google.com/dlpage/gaoptout) for Google Analytics and your Facebook ad settings for the Meta Pixel.")
    .replace("# Your choices", `# Analytics\n\n${tools}\n\n# Your choices`);
}

// A Club Info text on one line: its lines trimmed of spaces and tabs, blank
// ones dropped, joined with commas. Mirrors _one_line.
const oneLine = (value) =>
  str(value)
    .split(NEWLINE_RE)
    .map((line) => line.replace(/^[ \t]+|[ \t]+$/g, ""))
    .filter((line) => line)
    .join(", ");

// The privacy policy, ending with the club's email and mailing address (else
// street address) when Club Info has them. Mirrors privacy_policy.
function privacyPolicy(info) {
  info = obj(info);
  const contacts = [];
  if (oneLine(info.email)) contacts.push(`- **Email:** ${oneLine(info.email)}`);
  const address = oneLine(info.mailing_address) || oneLine(info.street_address);
  if (address) contacts.push(`- **Mail:** ${address}`);
  return PRIVACY_POLICY + (contacts.length ? `\n\n${contacts.join("\n")}` : "");
}

const legalText = (info, key) => (key === "cookies" ? cookiePolicy(info) : key === "privacy" ? privacyPolicy(info) : str(obj(info)[key]));
const hasLegal = (info, key) => NOT_BLANK_RE.test(legalText(info, key));

// Each album with photos gets a page at photos/<album_id>/, not in the nav.
// Mirrors album_pages (publishing); the editor's preview shows them when an
// album link is clicked.
export function albumPages(albums) {
  return [...albumsById(albums)].map(([id, album]) => ({
    page_id: `album-${id}`,
    title: str(album.title) || "Photos",
    path: `photos/${id}`,
    showInNav: false,
    blocks: [{ id: "album", type: "album", props: { album: id } }],
  }));
}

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
    ...Object.fromEntries(CLUB_INFO_KEYS.filter((k) => !LEGAL_KEYS.has(k)).map((k) => [k, str(info[k])])),
  };
}

function fillTags(value, tags) {
  if (typeof value === "string") {
    return value.replace(CLUB_TAG, (match, key) => (Object.hasOwn(tags, key) ? tags[key] : match));
  }
  if (Array.isArray(value)) return value.map((v) => fillTags(v, tags));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillTags(v, tags)]));
  return value;
}

// [classes, style] for a block's Background panel: a color or photo box,
// optional border and rounded corners. Only listed values, a hex color, or a
// safe URL get in.
function panel(p, theme) {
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
    // Words that read on it, when the page's own wouldn't.
    if (theme && Math.abs(brightness(p.layout_bg_hex) - brightness(theme.text)) < 100000) {
      classes.push("sb-lay-panel-words");
      style += `;--sb-panel-text:${wordsOn(p.layout_bg_hex)}`;
    }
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

// The block's own Card color (`card_color`) as [classes, style]: the cards'
// fill, and words that read on it (site.css "Words on cards").
const CARD_COLORS = {
  page: ["var(--sb-bg)", "var(--sb-text)"],
  accent: ["var(--sb-primary)", "var(--sb-band-text)"],
  secondary: ["var(--sb-secondary, var(--sb-primary))", "var(--sb-on-secondary)"],
};
function cardColor(p) {
  const hex = p.card_color === "custom" && HEX_COLOR.test(str(p.card_color_hex)) ? p.card_color_hex : "";
  const colors = hex ? [hex, wordsOn(hex)] : own(CARD_COLORS, str(p.card_color)) ? CARD_COLORS[p.card_color] : null;
  return colors ? [["sb-cards-own"], `--sb-card:${colors[0]};--sb-card-text:${colors[1]};--sb-card-pad:20px`] : [[], ""];
}

// A block's layout classes: its own Layout choice, else the site's.
function layoutClasses(type, p, theme) {
  const classes = [];
  // Text alignment (Content's content_align; blocks from before it keep
  // their Layout layout_align), else the site's.
  if (type !== "hero") {
    const ownAlign = LAYOUT_ALIGN.has(p.content_align) ? p.content_align : p.layout_align;
    const align = LAYOUT_ALIGN.has(ownAlign) ? ownAlign : theme.block_align;
    if (align !== "left") classes.push(`sb-lay-${align}`);
  }
  const spacing = LAYOUT_SPACING.has(p.layout_spacing) ? p.layout_spacing : theme.block_spacing;
  if (spacing !== "normal") classes.push(`sb-lay-sp-${spacing}`);
  if (LAYOUT_SPANS.has(p.layout_span)) classes.push(`sb-span-${p.layout_span}`);
  return classes;
}

// Blocks with a Block width share a row (`sb-row`) of columns (`sb-col`):
// the first that fit start the columns; each later one stacks under the
// column of its width with the fewest blocks (leftmost on a tie); none of
// its width starts a new row. Mirrors _rows.
const SPAN_SIXTHS = { "2-3": 4, "1-2": 3, "1-3": 2 };

// `opening`: what goes around the first row (openingRow).
function rows(rendered, opening = ["", ""]) {
  const out = [];
  let cols = null;
  let used = 0;
  let lineDone = false;
  const close = () => {
    const [before, after] = out.length ? ["", ""] : opening;
    if (cols) out.push(`${before}<div class="sb-row">\n${cols.map((c) => `<div class="sb-col sb-span-${c.span}">\n${c.blocks.join("\n")}\n</div>`).join("\n")}\n</div>${after}`);
    cols = null;
  };
  for (const [block, html] of rendered) {
    const span = obj(block.props).layout_span;
    if (!LAYOUT_SPANS.has(span)) {
      close();
      out.push(html);
      continue;
    }
    if (cols && !lineDone && used + SPAN_SIXTHS[span] <= 6) {
      cols.push({ span, blocks: [html] });
      used += SPAN_SIXTHS[span];
      continue;
    }
    let col = null;
    if (cols) {
      lineDone = true;
      for (const c of cols) if (c.span === span && (!col || c.blocks.length < col.blocks.length)) col = c;
    }
    if (col) {
      col.blocks.push(html);
      continue;
    }
    close();
    cols = [{ span, blocks: [html] }];
    used = SPAN_SIXTHS[span];
    lineDone = false;
  }
  close();
  return out.join("\n");
}

// Website Style's boxed blocks (block_box "on"): every block but the Hero
// gets a bordered, rounded light panel with its heading in a title bar
// (block_box_bar), unless the block set its own Background (layout_bg_on
// true or false). Mirrors _boxed.
function boxed(type, p, theme) {
  if (theme?.block_box !== "on" || type === "hero" || own(p, "layout_bg_on")) return p;
  return { ...p, layout_bg_on: true, layout_border: true, layout_rounded: true, layout_bar: theme.block_box_bar };
}

export function renderBlock(block, ctx) {
  block = obj(block);
  const type = str(block.type);
  if (!Object.hasOwn(RENDERERS, type)) return "";
  const blockProps = boxed(type, ctx.tags ? fillTags(obj(block.props), ctx.tags) : obj(block.props), ctx.theme);
  const head = isHeaded(type, blockProps, ctx);
  const props = { ...blockProps, page_head: head }; // blockHeading leaves it to headed()
  const layout = ctx.theme ? layoutClasses(drawnAs(type, props), props, ctx.theme) : [];
  const [panelClasses, panelOnly] = panel(props, ctx.theme);
  const [cardClasses, cardStyle] = cardColor(props);
  const panelStyle = [panelOnly, cardStyle].filter(Boolean).join(";");
  // The Hero (retired) keeps its own heading.
  const size = props.heading_size;
  const bar =
    barOn(props) && type !== "hero" && str(props.heading)
      ? `<div class="sb-bar sb-bar-${props.layout_bar}"${barStyle(props)}>${heading(size === "small" ? "h3" : size === "large" || size === "xlarge" ? "h1" : "h2", props.heading)}</div>`
      : "";
  const html = RENDERERS[type]({ id: str(block.id), type, layout: [...layout, ...panelClasses, ...cardClasses], panelStyle, bar }, props, ctx);
  return head ? headed(html, props, ctx) : html;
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

// The menu: shown pages in order. A divider is a line or label; a child page
// goes in a sub-menu under the page before it (or stands alone without one).
// Mirrors nav_items.
function navItems(pages, page, basePath) {
  const out = [];
  let group = null; // { parent, children, active }
  const flush = () => {
    if (!group) return;
    out.push(
      group.children.length
        ? `<div class="sb-nav-group${group.active ? " sb-has-active" : ""}">${group.heading || group.parent}<div class="sb-nav-sub">${group.children.join("")}</div></div>`
        : group.parent
    );
    group = null;
  };
  for (const p of sortPages(pages)) {
    if (p.showInNav === false) continue;
    if (p.divider === true) {
      flush();
      const label = str(p.title);
      if (!label) {
        out.push('<span class="sb-nav-divider" role="separator"></span>');
        continue;
      }
      // A label is a menu heading: sub-pages after it open under it (a
      // focusable link to nowhere, so the drop-down opens on focus too).
      group = { parent: `<span class="sb-nav-divider sb-nav-label">${esc(label)}</span>`, heading: `<a class="sb-nav-heading" tabindex="0">${esc(label)}</a>`, children: [], active: false };
      continue;
    }
    const current = str(p.page_id) === str(page.page_id);
    const link = externalLink(p);
    const href = link ? `${esc(link)}" target="_blank" rel="noopener` : esc(pageHref(basePath, p));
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

// Table of contents (`toc`, on unless "off"): links to headed blocks once a
// page has TOC_MIN. A left column on wide screens with the top header, else a
// bar above the content.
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

// <body>'s classes (menu layout, fixed header, row gap, page background)
// and the background picture as a CSS variable. Mirrors _body_attrs.
function bodyAttrs(theme, toc) {
  const classes = [`sb-nav-${theme.nav}`];
  if (headerFixed(theme)) classes.push("sb-header-fixed");
  if (theme.block_gap) classes.push(`sb-gap-${theme.block_gap}`);
  if (theme.bg_gradient === "on") classes.push("sb-bg-gradient");
  if (theme.bg_image) {
    classes.push("sb-bg-img", `sb-bg-img-${theme.bg_image_place}`);
    if (theme.bg_image_fade) classes.push(`sb-bg-img-${theme.bg_image_fade}`);
  }
  // The top header lines up with the blocks beside the table of contents.
  if (toc && theme.nav === "top") classes.push("sb-has-toc");
  const style = theme.bg_image ? ` style="--sb-bg-image:url('${esc(theme.bg_image)}')"` : "";
  return `class="${classes.join(" ")}"${style}`;
}

// Whether the header stays put while the page scrolls (.sb-header-fixed);
// the side menu's sidebar always does.
export function headerFixed(theme) {
  if (theme.nav === "side") return false;
  return theme.header_fixed === "on" || (theme.header_fixed === "" && theme.nav === "split");
}

// A page with `link` (https) is only a menu item opening that site in a new
// tab; nothing is published for it.
export function externalLink(page) {
  const link = str(obj(page).link).replace(/^[ \t]+|[ \t]+$/g, "");
  return HTTPS_LINK_RE.test(link) ? link : "";
}

export function pageHref(basePath, page) {
  const path = str(page.path);
  return basePath + (path ? `${path}/` : "");
}

export function resolveTheme(theme) {
  theme = obj(theme);
  const color = (key) => (HEX_COLOR.test(str(theme[key])) ? theme[key] : DEFAULT_THEME[key]);
  // Also "modern", the default until 2026-12 (FONT_PAIRS).
  const fonts = Object.hasOwn(FONT_PAIRS, str(theme.fonts)) ? theme.fonts : DEFAULT_THEME.fonts;
  const nav = Object.hasOwn(NAV_LAYOUTS, str(theme.nav)) ? theme.nav : DEFAULT_THEME.nav;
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
    resolved[key] = choices.includes(str(theme[key])) ? str(theme[key]) : choices[0];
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
  // The footer's colors take the header's choices.
  resolved.footer_bg = headerColor("footer_bg", HEADER_BGS, "page");
  resolved.footer_text = headerColor("footer_text", HEADER_TEXTS, "auto");
  for (const [key, choices] of Object.entries({ ...HEADER_SETTINGS, ...PAGE_BG_SETTINGS })) {
    const value = str(theme[key]);
    resolved[key] = choices.includes(value) ? value : choices[0];
  }
  const bgImage = cssUrl(theme.bg_image);
  resolved.bg_image = bgImage === "#" ? "" : bgImage;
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
    // Words that read on each color picked for a tag, the buttons and the
    // team filter, unless their own text color is picked.
    PICKED_COLORS.filter(([key, , textKey]) => theme[key] !== "auto" && !(textKey && theme[key] === "accent") && (!textKey || theme[textKey] === "auto"))
      .map(([key, cssVar, textKey]) => `;${cssVar}:${textKey ? wordsFor(theme[key]) : `var(--sb-tag-text, ${wordsFor(theme[key])})`}`)
      .join("")
  );
}

const PICKED_COLORS = [
  ["tag_game_color", "--sb-tag-game-text"],
  ["tag_result_color", "--sb-tag-result-text"],
  ["tag_practice_color", "--sb-tag-practice-text"],
  ["tag_event_color", "--sb-tag-event-text"],
  ["tag_news_color", "--sb-tag-news-text"],
  ["button_color", "--sb-button-text", "button_text_color"],
  ["filter_color", "--sb-filter-text", "filter_text_color"],
];
const WORDS_FOR = { text: "var(--sb-bg)", accent: "var(--sb-band-text)", secondary: "var(--sb-on-secondary)", white: "#141414" };
const wordsFor = (value) => WORDS_FOR[value] || wordsOn(value);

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
    const auto = filled && theme.header_bg !== "light" ? wordsFor(theme.header_bg) : "";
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
  return `<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="${esc(basePath)}">${img}${esc(siteName)}</a>${menu}`;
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
  // Its colors (footer_bg/footer_text, as the header's): `sb-ftr` once
  // either is set, `sb-ftr-filled` with a fill; "auto" text is white on
  // Primary, Secondary, or a custom fill.
  const filled = theme.footer_bg !== "page";
  const bg = own(HEADER_BGS, theme.footer_bg) ? HEADER_BGS[theme.footer_bg] : theme.footer_bg;
  const auto = filled && theme.footer_bg !== "light" ? wordsFor(theme.footer_bg) : "";
  const text = theme.footer_text === "auto" ? auto : own(HEADER_TEXTS, theme.footer_text) ? HEADER_TEXTS[theme.footer_text] : theme.footer_text;
  const vars = [bg && `--sb-ftr-bg:${bg}`, text && `--sb-ftr-text:${text}`].filter(Boolean).join(";");
  const open = vars ? `<footer class="sb-footer sb-ftr${filled ? " sb-ftr-filled" : ""}" style="${esc(vars)}">` : '<footer class="sb-footer">';
  if (!extras) return `${open}<div class="sb-inner">${copyright}</div></footer>`;
  return `${open}<div class="sb-inner sb-footer-full"><span>${copyright}</span>${extras}</div></footer>`;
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
  const signinPlace = theme.header_signin;
  // An account icon before the words (header_signin_icon "on"), or alone
  // ("only": the words become the link's label for screen readers).
  const signInLink = (cls) => {
    const words = esc(SIGNIN_LABELS[theme.header_signin_label]);
    const icon = theme.header_signin_icon;
    if (!icon) return `<a class="${cls}" href="${esc(signIn)}">${words}</a>`;
    const account = '<span class="sb-account" aria-hidden="true"></span>';
    return icon === "only"
      ? `<a class="${cls} sb-signin-icon sb-signin-only" href="${esc(signIn)}" aria-label="${words}" title="${words}">${account}</a>`
      : `<a class="${cls} sb-signin-icon" href="${esc(signIn)}">${account}${words}</a>`;
  };
  const split = theme.nav === "split";
  if (hasSignIn && signinPlace !== "hidden" && !(split && signinPlace === "header")) navLinks.push(signInLink("sb-signin"));
  const topSignIn = hasSignIn && split && (signinPlace === "header" || signinPlace === "both") ? signInLink("sb-signin sb-signin-top") : "";
  const nav = navLinks.join("");

  ctx = { ...ctx, tags: clubTags(site, ctx.info), theme };
  // The table of contents: every block with a heading, once there are
  // TOC_MIN of them; each gets an id to link to.
  // What the first block opens: a banner's place. Not on pages with a title
  // band, or legal and album pages.
  const kind = !str(page.path) ? "home" : theme.page_title || str(page.path).includes("/") ? "" : "page";
  const opens = rowCanOpen(list(page.blocks).map((b) => obj(b))) ? kind : "";
  const rendered = list(page.blocks)
    .map((block, i) => [obj(block), renderBlock(block, { ...ctx, opens: i === 0 ? opens : "" })])
    .filter(([, html]) => html);
  const first = rendered.length > 0 ? rendered[0][1] : "";
  const opening = first.startsWith('<section class="sb-block sb-content sb-banner-lead') ? openingRow(obj(rendered[0][0].props), { ...ctx, opens }) : undefined;
  const entries = theme.toc === "off" ? [] : rendered.filter(([block, html]) => html.startsWith("<section ") && tocText(block, ctx.tags));
  const toc = entries.length >= TOC_MIN;
  let main = rows(
    rendered.map(([block, html]) => [block, toc && entries.some(([b]) => b === block) ? html.replace("<section ", `<section id="${esc(tocId(block))}" `) : html]),
    opening
  );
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
      `--sb-heading-font:${pair.heading};--sb-body-font:${pair.body}${lookVars(theme)}${styleVars(theme)}}</style>`,
    `<script>${SITE_SCRIPT}</script>`,
    ctx.preview ? null : analyticsTags(ctx.info) || null,
    "</head>",
    `<body ${bodyAttrs(theme, toc)}>`,
    header(theme, siteName, logo, ctx.basePath, nav, topSignIn),
    // Header + side menu: the page and footer in one box that scrolls on its
    // own, so the header and sidebar stay put (site.css .sb-page).
    split ? '<div class="sb-page">' : null,
    // The page title band (`page_title`): every page but Home; legal and
    // album pages (paths with a "/") have their own title.
    theme.page_title && str(page.path) && !str(page.path).includes("/")
      ? `<div class="sb-page-title sb-page-title-${theme.page_title}"><div class="sb-inner"><h1>${esc(pageTitle)}</h1></div></div>`
      : null,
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
  return `${lines.filter((line) => line !== null).join("\n")}\n`;
}
