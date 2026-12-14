import { useEffect, useId, useRef, useState } from "react";
import { FONTS, STYLE_VARS, fontStacks } from "../render/render.js";
import { ChoiceIcon, ColorSelect } from "./Fields.jsx";
import { InfoTip, TipLabel } from "./InfoTip.jsx";

// Website Style sections for text styles and block layout. Every choice is
// one of the renderers' listed values (STYLE_VARS / LAYOUT_DEFAULTS in
// render.js), so what's saved here can only become those CSS values.

const SIZES = [
  ["s", "Small"],
  ["m", "Medium"],
  ["l", "Large"],
  ["xl", "Extra large"],
];
const WEIGHTS = [
  ["regular", "Regular"],
  ["semibold", "Semi-bold"],
  ["bold", "Bold"],
];
// Sizes and weights show as icon buttons (Fields.jsx ChoiceIcon), the name as each one's tooltip.
const ICON_SETS = new Map([
  [SIZES, (v) => `size-${v}`],
  [WEIGHTS, (v) => `weight-${v}`],
]);

function IconChoices({ label, options, value, icon, onChange }) {
  return (
    <div className="choices choices-icons" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} aria-label={text} data-tip={text} className={v === value ? "choice on" : "choice"} onClick={() => onChange(v)}>
          <ChoiceIcon kind={icon(v)} />
        </button>
      ))}
    </div>
  );
}

const FONT_ROLES = [
  ["heading", "Heading font"],
  ["body", "Body font"],
];
const CASES = [
  ["normal", "Normal"],
  ["upper", "UPPERCASE"],
];

// Each row: what it styles, a sample, and its settings ([key, label, options | "color"]).
const TEXT_ROWS = [
  {
    title: "Page title (H1)",
    sample: "Welcome to the club",
    tag: "h1",
    settings: [
      ["h1_size", "Size", SIZES],
      ["h1_weight", "Weight", WEIGHTS],
      ["h1_font", "Font", FONT_ROLES],
      ["h1_case", "Case", CASES],
      ["h1_color", "Color", "color"],
    ],
  },
  {
    title: "Section heading (H2)",
    sample: "Upcoming games",
    tag: "h2",
    settings: [
      ["h2_size", "Size", SIZES],
      ["h2_weight", "Weight", WEIGHTS],
      ["h2_font", "Font", FONT_ROLES],
      ["h2_case", "Case", CASES],
      ["h2_color", "Color", "color"],
    ],
  },
  {
    title: "Sub-heading (H3)",
    sample: "Practice schedule",
    tag: "h3",
    settings: [
      ["h3_size", "Size", SIZES],
      ["h3_weight", "Weight", WEIGHTS],
      ["h3_font", "Font", FONT_ROLES],
      ["h3_case", "Case", CASES],
      ["h3_color", "Color", "color"],
    ],
  },
  {
    title: "All headings",
    settings: [
      [
        "heading_spacing",
        "Letter spacing",
        [
          ["tight", "Tight"],
          ["normal", "Normal"],
          ["wide", "Wide"],
        ],
      ],
    ],
  },
  { title: "Body text", sample: "Practices run Tuesdays and Thursdays.", tag: "p", settings: [["body_size", "Size", SIZES]] },
  {
    title: "Links",
    sample: "Read the full story",
    tag: "a",
    settings: [
      ["link_color", "Color", "color"],
      [
        "link_underline",
        "Underline",
        [
          ["always", "Always"],
          ["hover", "On hover"],
        ],
      ],
    ],
  },
  {
    title: "Buttons",
    sample: "Register now",
    tag: "button",
    settings: [
      ["button_color", "Color", "color"],
      ["button_text_color", "Text color", "color"],
      [
        "button_shape",
        "Shape",
        [
          ["pill", "Pill"],
          ["rounded", "Rounded"],
          ["square", "Square"],
        ],
      ],
      ["button_case", "Case", CASES],
    ],
  },
];

const VAR_FOR = Object.fromEntries(STYLE_VARS.map(([key, cssVar, choices]) => [key, { cssVar, choices }]));

// The CSS a setting writes (as the renderers do), for the samples here.
function cssValue(key, value, theme) {
  const { choices } = VAR_FOR[key];
  if (choices === "color") return colorOf(value, theme);
  return choices[value];
}

// The standard color picker (Fields.jsx ColorSelect): each site color with
// a swatch of what it is here, and Custom with a color picker beside it.
// White is offered for the buttons' text only (its default).
function ColorChoice({ value, theme, onChange, white = false, label = "Color", named = null }) {
  // [value, label, swatch]: the site colors, or a caller's own list (the header's).
  const choices = named || [
    ...(white ? [["white", "White", "#ffffff"]] : []),
    ["text", "Text color", theme.text],
    ["accent", "Accent color", theme.primary],
    ["secondary", "Secondary color", theme.secondary || theme.primary],
  ];
  const current = choices.find(([v]) => v === value);
  const custom = !current;
  const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || "");
  // Custom starts from the color that was showing.
  const start = isHex(current?.[2]) ? current[2] : theme.text;
  return (
    <span className="color-choice">
      <ColorSelect
        field={{ label, options: [...choices, ["custom", "Custom", custom ? value : null]] }}
        value={custom ? "custom" : value}
        onChange={(v) => onChange(v === "custom" ? (custom ? value : start) : v)}
      />
      {custom && <input type="color" value={value} aria-label={`${label}: custom`} onChange={(e) => onChange(e.target.value)} />}
    </span>
  );
}

// Sample sizes for each choice, scaled to fit this panel (the site's real
// sizes are larger and shrink on phones).
const SAMPLE_SIZES = {
  h1: { s: "1.6rem", m: "1.9rem", l: "2.3rem", xl: "2.6rem" },
  h2: { s: "1.25rem", m: "1.45rem", l: "1.7rem", xl: "1.95rem" },
  h3: { s: "1rem", m: "1.1rem", l: "1.3rem", xl: "1.45rem" },
  p: { s: "0.95rem", m: "1rem", l: "1.08rem", xl: "1.18rem" },
};

// A sample of one row's element, styled with this theme's choices.
function Sample({ row, theme }) {
  if (!row.sample) return null;
  const pair = fontStacks(theme);
  const css = (key, fallback) => cssValue(key, theme[key], theme) || fallback;
  let style;
  if (row.tag.startsWith("h")) {
    const n = row.tag[1];
    style = {
      fontFamily: theme[`h${n}_font`] === "body" ? pair.body : pair.heading,
      fontSize: SAMPLE_SIZES[row.tag][theme[`h${n}_size`]],
      fontWeight: css(`h${n}_weight`, "700"),
      textTransform: css(`h${n}_case`, "none"),
      letterSpacing: css("heading_spacing", "normal"),
      color: css(`h${n}_color`, theme.text),
      lineHeight: 1.15,
    };
  } else if (row.tag === "p") {
    style = { fontFamily: pair.body, fontSize: SAMPLE_SIZES.p[theme.body_size], color: theme.text };
  } else if (row.tag === "a") {
    style = { fontFamily: pair.body, color: css("link_color", theme.primary), textDecoration: theme.link_underline === "hover" ? "none" : "underline" };
  } else {
    style = {
      fontFamily: pair.body,
      display: "inline-block",
      padding: "8px 20px",
      borderRadius: css("button_shape", "999px"),
      background: css("button_color", theme.primary),
      color: css("button_text_color", "#fff"),
      fontWeight: 600,
      textTransform: css("button_case", "none"),
    };
  }
  return (
    <div className="style-sample" style={{ background: theme.background }}>
      <span style={style}>{row.sample}</span>
    </div>
  );
}

export function TextStyles({ theme, setTheme }) {
  return (
    <section className="style-section style-section-wide stack">
      <h2>Text styles</h2>
      <p className="muted small">How headings, text, links, and buttons look on every page. Sizes shrink on phones.</p>
      {TEXT_ROWS.map((row) => (
        <div key={row.title} className="text-style-row">
          <div className="text-style-head">
            <strong>{row.title}</strong>
            <Sample row={row} theme={theme} />
          </div>
          <div className="text-style-settings">
            {row.settings.map(([key, label, options]) =>
              ICON_SETS.has(options) ? (
                <div key={key} className="field">
                  <span>{label}</span>
                  <IconChoices label={`${row.title} ${label.toLowerCase()}`} options={options} value={theme[key]} icon={ICON_SETS.get(options)} onChange={(v) => setTheme({ [key]: v })} />
                </div>
              ) : options === "color" ? (
                // Not a <label>: it would pass clicks to the drop-down's first button.
                <div key={key} className="field">
                  <span>{label}</span>
                  <ColorChoice value={theme[key]} theme={theme} label={`${row.title} ${label.toLowerCase()}`} white={key === "button_text_color"} onChange={(v) => setTheme({ [key]: v })} />
                </div>
              ) : (
                <label key={key} className="field">
                  <span>{label}</span>
                  <select value={theme[key]} onChange={(e) => setTheme({ [key]: e.target.value })}>
                    {options.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
              ),
            )}
          </div>
          {row.title === "Buttons" && <ContrastWarning theme={theme} />}
        </div>
      ))}
    </section>
  );
}

// The fonts a theme uses now, as FONTS keys: the chosen ones, or its pair's.
function fontKey(family) {
  return Object.keys(FONTS).find((k) => FONTS[k].family === family) || "inter";
}

// The editor doesn't load the site's fonts, so the pickers load every
// choice from Google Fonts (one <link>). Google's CSS uses unicode-range,
// so the browser only downloads the font files it actually draws.
const ALL_FONTS_CSS =
  "https://fonts.googleapis.com/css2?" +
  Object.values(FONTS)
    .map((f) => `family=${f.family.replace(/ /g, "+")}:wght@400;600;700`)
    .join("&") +
  "&display=swap";

function useFontPreviewCss() {
  useEffect(() => {
    // Reuse the <link> if there is one, but always set the full list: an
    // older one (e.g. left by a hot reload) may load only some fonts.
    let link = document.getElementById("font-preview-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "font-preview-css";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== ALL_FONTS_CSS) link.href = ALL_FONTS_CSS;
  }, []);
}

// A font drop-down whose button and options are drawn in their own fonts
// (a native <select> can't style options on Macs and phones). A listbox:
// arrows, Home/End, Enter/Space, Esc, and type-to-jump.
function FontSelect({ label, value, onChange }) {
  const keys = Object.keys(FONTS);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const box = useRef(null);
  const list = useRef(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-key="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function show() {
    setActive(value);
    setOpen(true);
    requestAnimationFrame(() => list.current?.focus());
  }

  function choose(key) {
    onChange(key);
    setOpen(false);
    box.current?.querySelector("button")?.focus();
  }

  function onListKey(e) {
    const i = keys.indexOf(active);
    const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      setActive(keys[Math.max(0, Math.min(keys.length - 1, move))]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (/^[a-z0-9]$/i.test(e.key)) {
      // Type to jump: the next font starting with that letter.
      const from = keys.slice(i + 1).concat(keys.slice(0, i + 1));
      const hit = from.find((k) => FONTS[k].label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (hit) setActive(hit);
    }
  }

  return (
    <div className="field font-select" ref={box}>
      <span id={`${id}-label`}>{label}</span>
      <button
        type="button"
        className="font-select-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
      >
        <span id={`${id}-value`} style={{ fontFamily: FONTS[value].stack }}>
          {FONTS[value].label}
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul
          ref={list}
          className="font-select-list"
          role="listbox"
          tabIndex={-1}
          aria-labelledby={`${id}-label`}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onListKey}
          onBlur={(e) => !box.current?.contains(e.relatedTarget) && setOpen(false)}
        >
          {keys.map((key) => (
            <li
              key={key}
              id={`${id}-${key}`}
              data-key={key}
              role="option"
              aria-selected={key === value}
              className={[key === active ? "active" : "", key === value ? "selected" : ""].join(" ")}
              style={{ fontFamily: FONTS[key].stack }}
              onMouseEnter={() => setActive(key)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(key)}
            >
              {FONTS[key].label}
              {key === value && <span aria-hidden="true"> ✓</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FontPickers({ theme, setTheme }) {
  const stacks = fontStacks(theme);
  const heading = theme.heading_font || fontKey(stacks.families[0]);
  const body = theme.body_font || fontKey(stacks.families[stacks.families.length - 1]);
  useFontPreviewCss();
  // Choosing one pins both, so the other doesn't drift with the old pair.
  return (
    <>
      <FontSelect label="Heading font" value={heading} onChange={(v) => setTheme({ heading_font: v, body_font: body })} />
      <FontSelect label="Body font" value={body} onChange={(v) => setTheme({ heading_font: heading, body_font: v })} />
      <div className="font-preview" style={{ background: theme.background, color: theme.text }} aria-label="Font preview">
        <div className="font-preview-heading" style={{ fontFamily: FONTS[heading].stack }}>
          Upcoming games &amp; results
        </div>
        <p style={{ fontFamily: FONTS[body].stack }}>
          Practices run Tuesdays and Thursdays at the main gym. Bring water, a ball, and your <strong>best effort</strong>.
        </p>
        <small className="muted">
          {FONTS[heading].label} / {FONTS[body].label}
        </small>
      </div>
    </>
  );
}

// Contrast between two #rrggbb colors, as WCAG measures it (1 to 21).
function luminance(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// Text that's hard to read: the site's text on its background, and the
// buttons' text color (white unless changed) on the button color (site.css). Clubs type in their
// team colors, and a yellow button with white text can't be read. Shows
// nothing while both are readable (4.5 : 1 or more, as WCAG asks).
const CONTRAST_MIN = 4.5;
export function ContrastWarning({ theme }) {
  const low = [
    ["Text on the background", theme.text, theme.background],
    ["Button text on the button color", colorOf(theme.button_text_color || "white", theme), colorOf(theme.button_color, theme)],
  ].filter(([, a, b]) => /^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) && contrastRatio(a, b) < CONTRAST_MIN);
  if (!low.length) return null;
  return (
    <div className="contrast-warning" role="note">
      <strong>Hard to read:</strong>{" "}
      {low.map(([label, a, b]) => `${label} (${contrastRatio(a, b).toFixed(1)} : 1)`).join("; ")}. Try a darker color or a lighter
      background (aim for 4.5 : 1).
    </div>
  );
}

// The color a choice draws with; "secondary" is the accent until it's set.
const colorOf = (value, theme) =>
  value === "text" ? theme.text : value === "accent" ? theme.primary : value === "secondary" ? theme.secondary || theme.primary : value === "white" ? "#ffffff" : value;

// What the card color is until it's set: site.css's light tint (4% text on
// the background), as a hex color for the color picker.
export function defaultSurface(theme) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [t, b] = [rgb(theme.text), rgb(theme.background)];
  return "#" + b.map((v, i) => Math.round(v + (t[i] - v) * 0.04).toString(16).padStart(2, "0")).join("");
}

// Ready-made looks: colors and a font pair that go together. Every accent
// keeps white button and banner text readable (4.5 : 1 or more).
export const COLOR_SCHEMES = [
  { name: "Classic blue", primary: "#2f5bea", background: "#ffffff", text: "#1d2330", heading_font: "inter", body_font: "inter" },
  { name: "Forest", primary: "#0f5132", background: "#ffffff", text: "#1c2a24", heading_font: "montserrat", body_font: "open-sans" },
  { name: "Navy", primary: "#12284a", background: "#fffdf5", text: "#1d2330", heading_font: "oswald", body_font: "inter" },
  { name: "Crimson", primary: "#b3261e", background: "#ffffff", text: "#2b2b2b", heading_font: "barlow", body_font: "barlow" },
  { name: "Royal purple", primary: "#5b2a86", background: "#ffffff", text: "#221a2b", heading_font: "poppins", body_font: "poppins" },
  { name: "Sunset orange", primary: "#c2410c", background: "#fafaf9", text: "#1c1917", heading_font: "rubik", body_font: "rubik" },
  { name: "Sky", primary: "#0369a1", background: "#f8fafc", text: "#0f172a", heading_font: "dm-sans", body_font: "dm-sans" },
  { name: "Black & white", primary: "#111827", background: "#ffffff", text: "#111827", heading_font: "archivo", body_font: "archivo" },
];
const SCHEME_KEYS = ["primary", "background", "text", "heading_font", "body_font"];

// A look's secondary color: its accent, this much lighter (mixed with
// white); its card color, a pale tint of the accent.
const SCHEME_SECONDARY_LIGHTEN = 0.25;
const SCHEME_SURFACE_LIGHTEN = 0.92;
export function lighten(hex, amount) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16))
      .map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, "0"))
      .join("")
  );
}
const schemeTheme = (scheme) => ({
  ...Object.fromEntries(SCHEME_KEYS.map((k) => [k, scheme[k]])),
  secondary: lighten(scheme.primary, SCHEME_SECONDARY_LIGHTEN),
  surface: lighten(scheme.primary, SCHEME_SURFACE_LIGHTEN),
});

// Start from a look: one click sets the colors and fonts (one undo step).
export function ColorSchemes({ theme, setTheme }) {
  useFontPreviewCss();
  const current = COLOR_SCHEMES.find((scheme) => ["primary", "background", "text"].every((k) => scheme[k].toLowerCase() === theme[k].toLowerCase()));
  return (
    <section className="style-section stack">
      <div className="label-with-tip">
        <h2>Start from a look</h2>
        <InfoTip>Sets the colors and fonts below; change any of them after.</InfoTip>
      </div>
      <div className="choices scheme-choices" role="radiogroup" aria-label="Ready-made looks">
        {COLOR_SCHEMES.map((scheme) => (
          <button
            key={scheme.name}
            type="button"
            role="radio"
            aria-checked={scheme === current}
            className={scheme === current ? "choice on" : "choice"}
            // A look sets its colors: the secondary a lighter shade of its
            // accent, and the card color a pale tint of it.
            onClick={() => setTheme(schemeTheme(scheme))}
          >
            <span className="scheme-swatch" aria-hidden="true" style={{ background: scheme.background, color: scheme.text }}>
              <span className="scheme-accent" style={{ background: scheme.primary }} />
              <span className="scheme-secondary" style={{ background: lighten(scheme.primary, SCHEME_SECONDARY_LIGHTEN) }} />
              <span style={{ fontFamily: FONTS[scheme.heading_font].stack }}>Aa</span>
            </span>
            <span className="choice-title">{scheme.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export const ALIGN_LABELS = { left: "Left", center: "Centered", right: "Right" };
export const WIDTH_LABELS = { narrow: "Narrow", normal: "Normal", wide: "Wide" };
export const SPACING_LABELS = { compact: "Compact", normal: "Normal", roomy: "Roomy" };

// The same icon rows as a block's own Layout (blockLayoutFields): label on
// the left, icons on the right, each one's name as its tooltip.
export function BlockLayoutDefaults({ theme, setTheme }) {
  const row = (key, label, labels, values, icon, hint) => (
    <div className="field">
      <TipLabel hint={hint}>{label}</TipLabel>
      <IconChoices label={label} options={values.map((v) => [v, labels[v]])} value={theme[key]} icon={icon} onChange={(v) => setTheme({ [key]: v })} />
    </div>
  );
  return (
    <section className="style-section stack">
      <h2>Block layout</h2>
      <p className="muted small">
        The default for every block. Each block can override these in its own Layout settings (Pages &amp; Blocks).
      </p>
      <div className="field-grid visual">
        {row("block_align", "Text alignment", ALIGN_LABELS, ["left", "center"], (v) => `align-${v}`,
          "How each block's heading, text, and buttons line up. A block can set its own in its Content section.")}
        {row("block_width", "Width", WIDTH_LABELS, ["narrow", "normal", "wide"], (v) => `width-${v}`)}
        {row("block_spacing", "Spacing", SPACING_LABELS, ["compact", "normal", "roomy"], (v) => `spacing-${v}`, "Space between blocks.")}
      </div>
    </section>
  );
}

// A block's own Layout fields (props layout_*), each starting at the site
// default. Alignment, width, and spacing are icon buttons (Fields.jsx
// ChoiceIcon), with the label as each one's tooltip.
export function blockLayoutFields(type, theme) {
  const site = (labels, key) => [["", `Site default (${labels[theme[key]]})`]];
  return [
    // Text alignment shows in the block's Content section (`content`); it
    // replaces the older Layout alignment (layout_align), which BlockSettings
    // shows here and clears on the first change.
    type !== "hero" && {
      content: true,
      name: "content_align",
      label: "Text alignment",
      hint: "How the heading, text, and buttons line up inside the block.",
      type: "select",
      options: [...site(ALIGN_LABELS, "block_align"), ...Object.entries(ALIGN_LABELS)],
      icons: { "": "default", left: "align-left", center: "align-center", right: "align-right" },
    },
    // Where the block itself sits: it moves when it's narrower than the page.
    {
      name: "layout_position",
      label: "Block alignment",
      hint: "Where the block sits on the page when it's narrower than the page (Narrow or Normal width).",
      type: "select",
      options: [
        ["left", "Left"],
        ["", "Centered"],
        ["right", "Right"],
      ],
      icons: { left: "block-left", "": "block-center", right: "block-right" },
    },
    type !== "image" && {
      name: "layout_width",
      label: "Width",
      type: "select",
      options: [...site(WIDTH_LABELS, "block_width"), ...Object.entries(WIDTH_LABELS)],
      icons: { "": "default", narrow: "width-narrow", normal: "width-normal", wide: "width-wide" },
    },
    {
      name: "layout_spacing",
      label: "Spacing",
      type: "select",
      options: [...site(SPACING_LABELS, "block_spacing"), ...Object.entries(SPACING_LABELS)],
      icons: { "": "default", compact: "spacing-compact", normal: "spacing-normal", roomy: "spacing-roomy" },
    },
    // Background: a panel around the block's content (see _panel/panel()).
    // These `background` fields show in the block's Content section, in a
    // Background box and a Border box, each switched on by its `toggle`.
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
      label: "Color",
      type: "colorselect",
      options: [
        ["light", "Light", theme.surface || `color-mix(in srgb, ${theme.text} 5%, ${theme.background})`],
        ["accent", "Accent color", theme.primary],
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
    // The older full-width background, only on blocks that use it.
    {
      background: "background",
      name: "layout_background",
      label: "Full-width background (old)",
      type: "select",
      options: [
        ["", "None"],
        ["light", "Light"],
        ["accent", "Accent color"],
      ],
      onlyIfSet: true,
    },
  ].filter(Boolean);
}

// Header & footer: where the page links go (the theme's nav: a top header,
// a side menu, or both), the header's look one setting at a time, the
// Sign-in link, and what the footer adds from Club Info.
const MENU_LAYOUTS = [
  ["top", "Top header", "Club name and page links across the top"],
  ["side", "Side menu", "Page links down the left on wider screens"],
  ["split", "Header + side menu", "Header across the top, page links down the left"],
];
// The header's colors (HEADER_BGS / HEADER_TEXTS in the renderers), each
// with a swatch of what it is on this site.
const lightTint = (theme) => theme.surface || `color-mix(in srgb, ${theme.text} 5%, ${theme.background})`;
const headerBgs = (theme) => [
  ["page", "Page color (no fill)", theme.background],
  ["light", "Light", lightTint(theme)],
  ["accent", "Accent color", theme.primary],
  ["secondary", "Secondary color", theme.secondary || theme.primary],
];
// "Automatic": the text color on the page or light fill, white on others.
const headerTexts = (theme, bg) => [
  ["auto", "Automatic", bg === "page" || bg === "light" ? theme.text : "#ffffff"],
  ["text", "Text color", theme.text],
  ["white", "White", "#ffffff"],
  ["accent", "Accent color", theme.primary],
  ["secondary", "Secondary color", theme.secondary || theme.primary],
];
const SIZE3 = [
  ["s", "Small"],
  ["m", "Medium"],
  ["l", "Large"],
];
const TITLE_ICONS = { s: "h-small", m: "h-medium", l: "h-large" };
const TITLE_ALIGNS = [
  ["left", "Left"],
  ["center", "Centered"],
];
const ICON_PLACES = [
  ["title", "With the title"],
  ["corner", "Left corner"],
];
const LINK_PLACES = [
  ["beside", "Beside the title"],
  ["below", "Below the title"],
];
const SIGNIN_LABEL_CHOICES = [
  ["in", "Sign in"],
  ["up", "Sign up"],
  ["both", "Sign in / Sign up"],
];

// The header settings a club has before it changes any: its old bar or
// banner, so the first change keeps everything else looking as it did.
function headerSeed(theme) {
  const banner = theme.header_style === "banner" && theme.nav !== "side";
  return banner
    ? { header_bg: "accent", header_text: "auto", header_title_size: "l", header_title_align: "left", header_icon: "on", header_icon_size: theme.header_logo_size, header_links: "below", header_icon_place: "title" }
    : { header_bg: "page", header_text: "auto", header_title_size: "s", header_title_align: "left", header_icon: "on", header_icon_size: "s", header_links: "beside", header_icon_place: "title" };
}

function HeaderPicture({ kind }) {
  return (
    <span className={`hdr-pic hdr-pic-${kind}`} aria-hidden="true">
      <span className="hdr-top">
        <i />
      </span>
      {kind === "split" && <span className="hdr-side" />}
      <span className="hdr-body">
        <i />
        <i />
      </span>
    </span>
  );
}

// A row of word buttons for a short choice.
function Segmented({ label, options, value, onChange }) {
  return (
    <div className="choices choices-segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? "choice on" : "choice"} onClick={() => onChange(v)}>
          <span className="choice-title">{text}</span>
        </button>
      ))}
    </div>
  );
}

export function HeaderFooter({ site, theme, setTheme }) {
  // Until a club changes its header here, its settings show (and start
  // from) its old bar or banner; the first change saves them all.
  const custom = theme.header_custom === "on";
  const h = custom ? theme : { ...theme, ...headerSeed(theme) };
  const setHeader = (patch) => setTheme(custom ? patch : { ...headerSeed(theme), header_custom: "on", ...patch });
  const layout = theme.nav;
  const signInPlaces =
    layout === "split"
      ? [
          ["", "Sidebar"],
          ["header", "Header"],
          ["both", "Both"],
          ["hidden", "Hidden"],
        ]
      : [
          ["", "Show"],
          ["hidden", "Hidden"],
        ];
  // "header"/"both" only mean something with Header + side menu.
  const signInPlace = layout !== "split" && theme.header_signin !== "hidden" ? "" : theme.header_signin;
  const switchField = (key, label) => (
    <label className="checkbox switch">
      <input type="checkbox" checked={theme[key] === "on"} onChange={(e) => setTheme({ [key]: e.target.checked ? "on" : "" })} />
      {label}
    </label>
  );
  const row = (label, control, hint) => (
    <div className="field">
      <TipLabel hint={hint}>{label}</TipLabel>
      {control}
    </div>
  );
  return (
    <section className="style-section stack">
      <h2>Header &amp; footer</h2>
      <div className="field">
        <TipLabel hint="Phones always get the club name and a Menu button.">Menu layout</TipLabel>
        <div className="choices choices-pictures header-choices" role="radiogroup" aria-label="Menu layout">
          {MENU_LAYOUTS.map(([kind, title, detail]) => (
            <button key={kind} type="button" role="radio" aria-checked={layout === kind} className={layout === kind ? "choice on" : "choice"} onClick={() => setTheme({ nav: kind })}>
              <HeaderPicture kind={kind} />
              <span className="choice-title">{title}</span>
              <span className="choice-detail">{detail}</span>
            </button>
          ))}
        </div>
      </div>

      <h3 className="style-subheading">Header</h3>
      {/* The side menu shows the header across the top on phones, so its colors still apply there. */}
      {row(
        "Background",
        <ColorChoice label="Header background" value={h.header_bg} theme={theme} named={headerBgs(theme)} onChange={(v) => setHeader({ header_bg: v })} />,
        layout === "side" ? "On phones, where the side menu becomes a header across the top. Wider screens keep the sidebar's own colors." : undefined,
      )}
      {row(
        "Text color",
        <ColorChoice label="Header text color" value={h.header_text} theme={theme} named={headerTexts(theme, h.header_bg)} onChange={(v) => setHeader({ header_text: v })} />,
        layout === "side" ? "On phones, where the side menu becomes a header across the top." : undefined,
      )}
      <div className="field-grid visual">
        {row("Title size", <IconChoices label="Title size" options={SIZE3} value={h.header_title_size} icon={(v) => TITLE_ICONS[v]} onChange={(v) => setHeader({ header_title_size: v })} />)}
        {row("Title alignment", <IconChoices label="Title alignment" options={TITLE_ALIGNS} value={h.header_title_align} icon={(v) => `align-${v}`} onChange={(v) => setHeader({ header_title_align: v })} />)}
        <div className="field">
          <span className="field-inline">
            <label className="checkbox switch">
              <input type="checkbox" checked={h.header_icon === "on"} onChange={(e) => setHeader({ header_icon: e.target.checked ? "on" : "off" })} />
              Club icon
            </label>
            {h.header_icon === "on" && (
              <span className="field-inline-extra">
                <IconChoices label="Icon size" options={SIZE3} value={h.header_icon_size} icon={(v) => `box-${v}`} onChange={(v) => setHeader({ header_icon_size: v })} />
              </span>
            )}
          </span>
          {h.header_icon === "on" && !site.logo && <small className="muted">This club has no icon yet: add one in Club Info.</small>}
        </div>
        {/* Only differs with a centered title (not in the side menu). */}
        {h.header_icon === "on" && h.header_title_align === "center" && layout !== "side" &&
          row("Icon position", <Segmented label="Icon position" options={ICON_PLACES} value={h.header_icon_place} onChange={(v) => setHeader({ header_icon_place: v })} />)}
      </div>
      <label className="field">
        <TipLabel hint="Under the club name. Leave empty for none.">Tagline</TipLabel>
        <input value={h.header_tagline} maxLength={120} placeholder="e.g. Play hard. Play together." onChange={(e) => setHeader({ header_tagline: e.target.value })} />
      </label>
      {layout === "top" && row("Page links", <Segmented label="Page links" options={LINK_PLACES} value={h.header_links} onChange={(v) => setHeader({ header_links: v })} />)}

      <h3 className="style-subheading">Sign-in link</h3>
      {row(
        "Where",
        <Segmented label="Sign-in link" options={signInPlaces} value={signInPlace} onChange={(v) => setTheme({ header_signin: v })} />,
        "For families and staff: it opens this club's sign-in page, which also offers creating an account.",
      )}
      {signInPlace !== "hidden" && row("Words", <Segmented label="Sign-in link words" options={SIGNIN_LABEL_CHOICES} value={theme.header_signin_label} onChange={(v) => setTheme({ header_signin_label: v })} />)}

      <h3 className="style-subheading">Footer</h3>
      <div className="field">
        <TipLabel hint="From Club Info. The footer always shows the © line, and the Privacy policy and Terms links when they're set in Club Info.">Shows</TipLabel>
        {switchField("footer_contact", "Contact email and phone")}
        {switchField("footer_socials", "Social links")}
      </div>
    </section>
  );
}
