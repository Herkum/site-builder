// COPY of frontend/src/components/websiteStyle.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect } from "react";
import { contrastRatio, luminance } from "../../../frontend/src/common.js";
import { FONTS } from "./render/render.js";

export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

// Every color drop-down's choices, in one order: the setting's default (if
// any), the site colors, white; ColorChoice adds Custom. [value, label,
// swatch]. `defaultText` replaces the default's label; `pageText` renames the
// text color where "Text color" is the default's name.
export function colorOptions(theme, defaultLabel = "", defaultSwatch = "", defaultText = "", pageText = "Text color") {
  const text = defaultText || (defaultLabel ? `Default (${defaultLabel})` : "Default");
  return [
    ...(defaultLabel || defaultSwatch ? [["auto", text, defaultSwatch]] : []),
    ["text", pageText, theme.text],
    ["accent", "Primary color", theme.primary],
    ["secondary", "Secondary color", theme.secondary || theme.primary],
    ["white", "White", "#ffffff"],
  ];
}

// The editor doesn't load the site's fonts, so the pickers load every choice
// in one Google Fonts <link> (unicode-range keeps downloads to what's drawn).
const ALL_FONTS_CSS =
  "https://fonts.googleapis.com/css2?" +
  Object.values(FONTS)
    .map((f) => `family=${f.family.replace(/ /g, "+")}:wght@400;600;700`)
    .join("&") +
  "&display=swap";

export function useFontPreviewCss() {
  useEffect(() => {
    // Reuse the <link> if there is one, but always set the full list: an
    // older one (e.g. left by a hot reload) may load only some fonts.
    let link = document.querySelector("#font-preview-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "font-preview-css";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== ALL_FONTS_CSS) link.href = ALL_FONTS_CSS;
  }, []);
}

// The contrast "Your club colors" aims for (WCAG large text). Colors a club
// picks itself get no warning.
const CONTRAST_LABEL = 3;

export const isHex = (c) => HEX_COLOR_RE.test(c || "");

// `pct`% of a over b, as site.css's color-mix draws it.
export function mixHex(a, b, pct) {
  if (!isHex(a) || !isHex(b)) return "";
  const channel = (hex, i) => Number.parseInt(hex.slice(i, i + 2), 16);
  return (
    "#" +
    [1, 3, 5]
      .map((i) => Math.round((channel(a, i) * pct + channel(b, i) * (100 - pct)) / 100))
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

// What the card color is until it's set: site.css's light tint (4% text on
// the background), as a hex color for the color picker.
export function defaultSurface(theme) {
  const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [t, b] = [rgb(theme.text), rgb(theme.background)];
  return `#${b.map((v, i) => Math.round(v + (t[i] - v) * 0.04).toString(16).padStart(2, "0")).join("")}`;
}

// Ready-made looks: three club colors and a font pair each; they only fill in
// "Your club colors" (clubPalette builds the look).
export const COLOR_SCHEMES = [
  { name: "Navy & Gold", colors: ["#0b1f4b", "#f2b705", "#ffffff"], heading_font: "oswald", body_font: "inter" },
  { name: "Red & Black", colors: ["#c8102e", "#111111", "#ffffff"], heading_font: "barlow", body_font: "barlow" },
  { name: "Green & White", colors: ["#15803d", "#ffffff", "#cbd5e1"], heading_font: "montserrat", body_font: "open-sans" },
  { name: "Orange & White", colors: ["#ea580c", "#ffffff", "#9ca3af"], heading_font: "oswald", body_font: "roboto" },
  { name: "Royal & Silver", colors: ["#1d4ed8", "#9ca3af", "#ffffff"], heading_font: "inter", body_font: "inter" },
  { name: "Teal & Black", colors: ["#0f766e", "#111111", "#ffffff"], heading_font: "rubik", body_font: "rubik" },
  { name: "Charcoal & Lime", colors: ["#374151", "#84cc16", "#ffffff"], heading_font: "space-grotesk", body_font: "dm-sans" },
  { name: "Black & White", colors: ["#111111", "#ffffff", "#6b7280"], heading_font: "archivo", body_font: "archivo" },
];

export function lighten(hex, amount) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
      .map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, "0"))
      .join("")
  );
}

// Darker or lighter in the same hue (HSL lightness), so a tweaked color keeps
// its character (yellow mixed with black turns olive).
function shade(hex, delta) {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  const L = Math.max(0, Math.min(1, l + delta));
  const q = L < 0.5 ? L * (1 + sat) : L + sat - L * sat;
  const p = 2 * L - q;
  const hue = (t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return `#${[hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
}

function chroma(hex) {
  const v = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return (Math.max(...v) - Math.min(...v)) / 255;
}

// A look's page and text colors from the club's near-white and near-black.
function pageColors(light, dark, page) {
  if (page === "dark") {
    const background = dark || "#1f2329";
    const choice = light || "#f3f4f6";
    return [background, contrastRatio(choice, background) >= 7 ? choice : "#f3f4f6"];
  }
  const background = light && luminance(light) > 0.85 ? light : "#ffffff";
  const choice = dark || "#1d2330";
  return [background, contrastRatio(choice, background) >= 7 ? choice : "#1d2330"];
}

// "Your club colors": two or three colors in, a readable look out. Near-white
// and near-black become page and text, colorful ones primary, secondary, and
// the Event tag, darkened where words wouldn't read. page: "light" or "dark".
export function clubPalette(colors, page = "light") {
  const all = colors.filter(isHex).map((hex) => hex.toLowerCase());
  const neutral = (hex) => chroma(hex) < 0.15;
  const light = all.find((hex) => neutral(hex) && luminance(hex) > 0.75);
  const dark = all.find((hex) => neutral(hex) && luminance(hex) < 0.2);
  // Greys in between (silver, grey) aren't a primary; they can be the secondary.
  const greys = all.filter((hex) => neutral(hex) && hex !== light && hex !== dark);
  const colorful = all.filter((hex) => !neutral(hex));
  const [background, text] = pageColors(light, dark, page);
  const readable = (fg, bg) => contrastRatio(fg, bg) >= CONTRAST_LABEL;
  // Nudge a color, keeping its hue, until `against` reads on it (or it
  // reads on `against`): darker by a light one, lighter by a dark one.
  const fit = (color, against) => {
    const lighter = luminance(against) < 0.4;
    for (let step = 1; !readable(against, color) && step <= 8; step++) color = shade(color, lighter ? 0.06 : -0.06);
    return color;
  };

  // Words on the primary: white if they read on it, else the page's dark
  // or light text, whichever reads; a mid tone is nudged until one does.
  let primary = colorful[0] || (page === "dark" ? light : dark) || greys[0] || "#2f5bea";
  const darkWords = page === "dark" ? background : text;
  const onPrimary = readable("#ffffff", primary) ? "#ffffff" : readable(darkWords, primary) ? darkWords : "#ffffff";
  primary = fit(primary, onPrimary);
  // Secondary: the second colorful color as it is (words on it turn dark or
  // white by themselves), else the club's black, a grey, or the primary shaded.
  const clubDark = dark && dark !== primary ? dark : "";
  const secondary = colorful[1] || clubDark || greys[0] || shade(primary, onPrimary === "#ffffff" ? -0.12 : 0.18);
  const look = {
    primary,
    secondary,
    background,
    text,
    surface: mixHex(page === "dark" ? "#ffffff" : primary, background, page === "dark" ? 7 : 8),
    on_primary: onPrimary === "#ffffff" ? "" : onPrimary,
    // Each look sets its own link color; "" goes back to the primary.
    link_color: readable(primary, background) ? "" : fit(primary, background),
  };
  // Tags go back to their defaults, but a third colorful color is Event's.
  for (const key of ["tag_game_color", "tag_result_color", "tag_practice_color", "tag_news_color"]) look[key] = "";
  look.tag_event_color = colorful[2] || "";
  return look;
}

export const ALIGN_LABELS = { left: "Left", center: "Centered", right: "Right" };

export const SPACING_LABELS = { compact: "Compact", normal: "Normal", roomy: "Roomy" };

// Block width (layout_span): the block's share of a row; "" = Full width.
export const SPAN_LABELS = { "": "Full width", "2-3": "2/3", "1-2": "1/2", "1-3": "1/3" };

// A block's Background box and Border box (the panel: _panel/panel()).
function backgroundFields(type, theme) {
  return [
    // Background panel (_panel/panel()): these `background` fields show in
    // the Content section as a Background box and a Border box, each switched
    // by its `toggle`.
    { background: "background", toggle: true, name: "layout_bg_on", label: "Background", type: "checkbox", text: "Background" },
    {
      background: "background",
      name: "layout_bg_kind",
      label: "Background type",
      type: "select",
      options: [
        ["color", "Color"],
        ["photo", "Photo"],
      ],
      half: true,
      showIf: (p) => p.layout_bg_on === true,
    },
    // Each color with a swatch of what it is on this site (Fields.jsx
    // ColorSelect); Custom adds a color picker beside it.
    {
      background: "background",
      name: "layout_bg_color",
      custom: "layout_bg_hex",
      label: "Color",
      type: "colorselect",
      options: [
        ["light", "Light", theme.surface || `color-mix(in srgb, ${theme.text} 5%, ${theme.background})`],
        ["accent", "Primary color", theme.primary],
        ["secondary", "Secondary color", theme.secondary || theme.primary],
        ["custom", "Custom", null],
      ],
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind !== "photo",
    },
    {
      background: "background",
      name: "layout_bg_hex",
      label: "Custom color",
      type: "color",
      inline: true,
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind !== "photo" && p.layout_bg_color === "custom",
    },
    {
      background: "background",
      name: "layout_bg_photo",
      label: "Background photo",
      type: "image",
      hint: "Darkened a little so white text stays readable.",
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind === "photo",
    },
    // The block's heading in a colored strip across the panel's top: a
    // color picker like the background's (Custom adds its own color). Custom
    // HTML has no heading to put there.
    type !== "html" && {
      background: "background",
      name: "layout_bar",
      custom: "layout_bar_hex",
      label: "Title bar",
      type: "colorselect",
      options: [
        ["", "None", "none"],
        ["black", "Black", "#141414"],
        ["accent", "Primary color", theme.primary],
        ["secondary", "Secondary color", theme.secondary || theme.primary],
        ["custom", "Custom", null],
      ],
      hint: "Puts the block's heading in a strip across the top of the background.",
      showIf: (p) => p.layout_bg_on === true,
    },
    {
      background: "background",
      name: "layout_bar_hex",
      label: "Title bar color",
      type: "color",
      inline: true,
      showIf: (p) => p.layout_bg_on === true && p.layout_bar === "custom",
    },
    { background: "border", toggle: true, name: "layout_border", label: "Border", type: "checkbox", text: "Border", showIf: (p) => p.layout_bg_on === true },
    // Rounded is part of the border; a block rounded before that rule keeps
    // the toggle so it can be turned off.
    {
      background: "border",
      name: "layout_rounded",
      label: "",
      type: "checkbox",
      text: "Rounded",
      showIf: (p) => p.layout_bg_on === true && (p.layout_border === true || p.layout_rounded === true),
    },
    // How round, beside the Rounded toggle; unset is medium (16px).
    {
      background: "border",
      name: "layout_radius",
      label: "Rounding",
      type: "select",
      inline: true,
      options: [
        ["small", "Slightly rounded"],
        ["", "Rounded"],
        ["large", "Very rounded"],
      ],
      icons: { small: "radius-small", "": "radius-medium", large: "radius-large" },
      showIf: (p) => p.layout_bg_on === true && p.layout_rounded === true,
    },
  ];
}

// A block's own Layout fields (layout_*), defaulting to the site's.
// Block width and spacing are icon buttons with the label as tooltip.
export function blockLayoutFields(type, theme) {
  const site = (labels, key) => [["", `Site default (${labels[theme[key]]})`]];
  return [
    // Text alignment shows in the Content section and replaces the older
    // layout_align (BlockSettings clears it on first change). Not on the
    // Image, whose caption is always centered.
    type !== "hero" && type !== "image" && {
      content: true,
      name: "content_align",
      label: "Text alignment",
      hint: "How the heading, text, and buttons line up inside the block.",
      type: "select",
      options: [...site(ALIGN_LABELS, "block_align"), ...Object.entries(ALIGN_LABELS)],
      icons: { "": "default", left: "align-left", center: "align-center", right: "align-right" },
    },
    // The block's share of a row: blocks with one sit side by side, left to
    // right (renderers' rows). Only per block, no site default.
    {
      name: "layout_span",
      label: "Block width",
      hint: "How much of a row the block takes. Blocks next to each other share a row, left to right, and the next one starts a new row when it doesn't fit. Phones show one block per row.",
      type: "select",
      options: Object.entries(SPAN_LABELS),
      icons: { "": "span-full", "2-3": "span-2-3", "1-2": "span-1-2", "1-3": "span-1-3" },
    },
    {
      name: "layout_spacing",
      label: "Spacing",
      type: "select",
      options: [...site(SPACING_LABELS, "block_spacing"), ...Object.entries(SPACING_LABELS)],
      icons: { "": "default", compact: "spacing-compact", normal: "spacing-normal", roomy: "spacing-roomy" },
    },
    ...backgroundFields(type, theme),
  ].filter(Boolean);
}

// Which blocks draw cards, by their settings: they get a Card color, beside
// the block's Background (renderers' cardColor).
const HAS_CARDS = {
  features: () => true,
  sponsors: () => true,
  store: () => true,
  packages: () => true,
  staff: (p) => (p.layout || "cards") === "cards",
  feed: (p) => ["cards", "featured"].includes(p.layout || "cards"),
  roster: (p) => p.layout === "cards",
  registration: (p) => p.layout !== "list",
  payments: (p) => p.layout !== "list",
};

export function cardFields(type, values, theme) {
  if (!HAS_CARDS[type]?.(values)) return [];
  // Unset: the site's Card color, or for blocks that are plain until there is
  // one, none.
  const plain = !theme.surface && (type === "features" || type === "staff");
  return [
    {
      name: "card_color",
      custom: "card_color_hex",
      label: "Card color",
      type: "colorselect",
      options: [
        ["", "Default", plain ? "none" : lightTint(theme)],
        ["page", "Background", theme.background],
        ["accent", "Primary color", theme.primary],
        ["secondary", "Secondary color", theme.secondary || theme.primary],
        ["custom", "Custom", null],
      ],
      hint: "The cards in this block. Their words turn dark or white to stay readable. Default is the site's Card color (Style).",
    },
    { name: "card_color_hex", label: "Custom card color", type: "color", inline: true, showIf: (p) => p.card_color === "custom" },
  ];
}

// The header's colors (HEADER_BGS / HEADER_TEXTS in the renderers), each
// with a swatch of what it is on this site.
export const lightTint = (theme) => theme.surface || `color-mix(in srgb, ${theme.text} 5%, ${theme.background})`;
