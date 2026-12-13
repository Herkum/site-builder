import { useEffect, useId, useRef, useState } from "react";
import { FONTS, STYLE_VARS, fontStacks } from "../render/render.js";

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
  if (choices === "color") return value === "text" ? theme.text : value === "accent" ? theme.primary : value;
  return choices[value];
}

function ColorChoice({ value, theme, onChange }) {
  const custom = value !== "text" && value !== "accent";
  return (
    <span className="color-choice">
      <select value={custom ? "custom" : value} onChange={(e) => onChange(e.target.value === "custom" ? theme.text : e.target.value)}>
        <option value="text">Text color</option>
        <option value="accent">Accent color</option>
        <option value="custom">Custom…</option>
      </select>
      {custom && <input type="color" value={value} aria-label="Custom color" onChange={(e) => onChange(e.target.value)} />}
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
      color: "#fff",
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
            {row.settings.map(([key, label, options]) => (
              <label key={key} className="field">
                <span>{label}</span>
                {options === "color" ? (
                  <ColorChoice value={theme[key]} theme={theme} onChange={(v) => setTheme({ [key]: v })} />
                ) : (
                  <select value={theme[key]} onChange={(e) => setTheme({ [key]: e.target.value })}>
                    {options.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
          </div>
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
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// The pairs of the site's colors that carry text, as the renderers draw
// them: body text on the background, the buttons' white text on the button
// color (site.css), and links on the background.
const CONTRAST_MIN = 4.5;
const colorOf = (value, theme) => (value === "text" ? theme.text : value === "accent" ? theme.primary : value);

// A note under the colors when one of those pairs is hard to read; nothing
// when they're all fine.
export function ContrastNotes({ theme }) {
  const low = [
    ["Text on the background", theme.text, theme.background],
    ["White button text on the button color", "#ffffff", colorOf(theme.button_color, theme)],
    ["Links on the background", colorOf(theme.link_color, theme), theme.background],
  ]
    .map(([label, a, b]) => [label, contrastRatio(a, b)])
    .filter(([, ratio]) => ratio < CONTRAST_MIN);
  if (!low.length) return null;
  return (
    <div className="contrast-note" role="note">
      <strong>Some text may be hard to read</strong>
      <ul>
        {low.map(([label, ratio]) => (
          <li key={label}>
            {label}: {ratio.toFixed(1)} : 1
          </li>
        ))}
      </ul>
      <span>Aim for at least {CONTRAST_MIN} : 1. Try a darker color, or a lighter background.</span>
    </div>
  );
}

export const ALIGN_LABELS = { left: "Left", center: "Centered", right: "Right" };
export const WIDTH_LABELS = { narrow: "Narrow", normal: "Normal", wide: "Wide", full: "Full width" };
export const SPACING_LABELS = { compact: "Compact", normal: "Normal", roomy: "Roomy" };

export function BlockLayoutDefaults({ theme, setTheme }) {
  const select = (key, labels, values) => (
    <select value={theme[key]} onChange={(e) => setTheme({ [key]: e.target.value })}>
      {values.map((v) => (
        <option key={v} value={v}>
          {labels[v]}
        </option>
      ))}
    </select>
  );
  return (
    <section className="style-section stack">
      <h2>Block layout</h2>
      <p className="muted small">
        The default for every block. Each block can override these in its own Layout settings (Pages &amp; Blocks).
      </p>
      <label className="field">
        <span>Content alignment</span>
        {select("block_align", ALIGN_LABELS, ["left", "center"])}
        <small>The Hero block keeps its own alignment.</small>
      </label>
      <label className="field">
        <span>Content width</span>
        {select("block_width", WIDTH_LABELS, ["narrow", "normal", "wide"])}
      </label>
      <label className="field">
        <span>Space between blocks</span>
        {select("block_spacing", SPACING_LABELS, ["compact", "normal", "roomy"])}
      </label>
    </section>
  );
}

// A block's own Layout fields (props layout_*), each starting at the site default.
export function blockLayoutFields(type, theme) {
  const site = (labels, key) => [["", `Site default (${labels[theme[key]]})`]];
  return [
    type !== "hero" && {
      name: "layout_align",
      label: "Content alignment",
      type: "select",
      options: [...site(ALIGN_LABELS, "block_align"), ...Object.entries(ALIGN_LABELS)],
      half: true,
    },
    type !== "image" && {
      name: "layout_width",
      label: "Content width",
      type: "select",
      options: [...site(WIDTH_LABELS, "block_width"), ...Object.entries(WIDTH_LABELS)],
      half: true,
    },
    {
      name: "layout_spacing",
      label: "Spacing",
      type: "select",
      options: [...site(SPACING_LABELS, "block_spacing"), ...Object.entries(SPACING_LABELS)],
      half: true,
    },
    // Background: a panel around the block's content (see _panel/panel()).
    { name: "layout_bg_on", label: "Background", type: "checkbox", text: "Use a background" },
    {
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
    {
      name: "layout_bg_color",
      label: "Color",
      type: "select",
      options: [
        ["light", "Light"],
        ["accent", "Accent color"],
        ["custom", "Custom…"],
      ],
      half: true,
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind !== "photo",
    },
    {
      name: "layout_bg_hex",
      label: "Custom color",
      type: "color",
      half: true,
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind !== "photo" && p.layout_bg_color === "custom",
    },
    {
      name: "layout_bg_photo",
      label: "Background photo",
      type: "image",
      hint: "Darkened a little so white text stays readable.",
      showIf: (p) => p.layout_bg_on === true && p.layout_bg_kind === "photo",
    },
    { name: "layout_border", label: "Border", type: "checkbox", text: "Show a border", half: true, showIf: (p) => p.layout_bg_on === true },
    {
      name: "layout_rounded",
      label: "Corners",
      type: "checkbox",
      text: "Round the corners",
      half: true,
      showIf: (p) => p.layout_bg_on === true,
    },
    // The older full-width background, only on blocks that use it.
    {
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
