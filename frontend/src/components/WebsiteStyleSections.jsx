import { useEffect, useId, useRef, useState } from "react";
import { contrastRatio, luminance } from "../common.js";
import { ChoiceIcon, ColorInput, ColorSelect, FieldList, InfoTip, TipLabel } from "./ui.js";
import { wordsOn, FONTS, STYLE_VARS, fontStacks, headerFixed } from "../render/render.js";

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const HEADING_SCALE_RE = /^h[123]_scale$/;
const TYPED_KEY_RE = /^[a-z0-9]$/i;

// Website Style sections. Every choice is one of the renderers' listed values
// (STYLE_VARS / LAYOUT_DEFAULTS), so nothing typed reaches the CSS.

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
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <button key={v} type="button" role="radio" aria-checked={v === value} aria-label={text} data-tip={text} className={v === value ? "choice on" : "choice"} onClick={() => onChange(v)}>
          <ChoiceIcon kind={icon(v)} />
        </button>
      ))}
    </div>
  );
}

// Letter spacing for the site title and each heading.
const LETTER_SPACINGS = [
  ["tight", "Tight"],
  ["normal", "Normal"],
  ["wide", "Wide"],
];
// The headings' own letter spacings; the older heading_spacing (one value
// for all of them) is what each shows until it's set.
const HEADING_SPACING_KEYS = ["h1_spacing", "h2_spacing", "h3_spacing"];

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
  // The club name in every page's header (not a heading on the page). Its
  // size is the header's header_title_size; the rest are style vars.
  {
    title: "Site title",
    sample: "Site Title",
    tag: "title",
    settings: [
      ["header_title_size", "Size", SIZES],
      ["title_weight", "Weight", WEIGHTS],
      ["title_font", "Font", FONT_ROLES],
      ["title_case", "Case", CASES],
      ["title_spacing", "Letter spacing", LETTER_SPACINGS],
      // Its default is the header's text color ("Default (header text)").
      ["title_color", "Color", "titlecolor"],
    ],
  },
  {
    title: "H1 heading",
    sample: "Header One",
    tag: "h1",
    settings: [
      ["h1_scale", "Size", SIZES],
      ["h1_weight", "Weight", WEIGHTS],
      ["h1_font", "Font", FONT_ROLES],
      ["h1_case", "Case", CASES],
      ["h1_spacing", "Letter spacing", LETTER_SPACINGS],
      ["h1_color", "Color", "color"],
    ],
  },
  {
    title: "Section heading (H2)",
    sample: "Header Two",
    tag: "h2",
    settings: [
      ["h2_scale", "Size", SIZES],
      ["h2_weight", "Weight", WEIGHTS],
      ["h2_font", "Font", FONT_ROLES],
      ["h2_case", "Case", CASES],
      ["h2_spacing", "Letter spacing", LETTER_SPACINGS],
      ["h2_color", "Color", "color"],
    ],
  },
  {
    title: "Sub-heading (H3)",
    sample: "Header Three",
    tag: "h3",
    settings: [
      ["h3_scale", "Size", SIZES],
      ["h3_weight", "Weight", WEIGHTS],
      ["h3_font", "Font", FONT_ROLES],
      ["h3_case", "Case", CASES],
      ["h3_spacing", "Letter spacing", LETTER_SPACINGS],
      ["h3_color", "Color", "color"],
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
      ["button_text_color", "Text color", "ontext"],
      [
        "button_shape",
        "Shape",
        [
          ["soft", "Soft corners"],
          ["rounded", "Rounded"],
          ["round", "Pill"],
          ["square", "Square"],
        ],
      ],
      ["button_case", "Case", CASES],
      [
        "button_effect",
        "Effect",
        [
          ["none", "None"],
          ["groove", "Groove"],
          ["outset", "Outset"],
          ["shadow", "Outset Shadow"],
        ],
      ],
    ],
  },
  // The Schedule & News block's kind pills, each its own color
  // ("tagcolor": Automatic is site.css's default for that kind).
  {
    title: "Schedule & News tags",
    sample: "tags",
    tag: "tags",
    settings: [
      ["tag_game_color", "Game", "tagcolor"],
      ["tag_result_color", "Result", "tagcolor"],
      ["tag_practice_color", "Practice", "tagcolor"],
      ["tag_event_color", "Event", "tagcolor"],
      ["tag_news_color", "News", "tagcolor"],
      ["tag_text_color", "Text color", "ontext"],
    ],
  },
  {
    title: "Team filter",
    sample: "filter",
    tag: "filter",
    settings: [
      ["filter_color", "Color", "filtercolor"],
      ["filter_text_color", "Text color", "filtercolor"],
    ],
  },
];

// Each pill's color when it's left Automatic (as site.css draws it).
function tagDefaults(theme) {
  const mix = (n) => mixHex(theme.text, theme.background, n) || `color-mix(in srgb, ${theme.text} ${n}%, ${theme.background})`;
  return {
    tag_game_color: theme.primary,
    // Result, Practice and News: soft tints whose words are the text color.
    tag_result_color: mix(22),
    tag_practice_color: mix(10),
    tag_event_color: theme.secondary || theme.primary,
    tag_news_color: mix(14),
  };
}
const TAG_LABELS = [
  ["tag_game_color", "Game"],
  ["tag_result_color", "Result"],
  ["tag_practice_color", "Practice"],
  ["tag_event_color", "Event"],
  ["tag_news_color", "News"],
];
// The site's Text on primary color (until it's set, near-black on a light
// primary, else white, as render.js wordsOn), and a text
// color setting that follows it unless it's set ("auto").
const onPrimaryOf = (theme) => theme.on_primary || wordsOn(theme.primary);
// The words on a color picked for it (as the renderers' wordsFor).
const wordsFor = (value, theme) => (!value || value === "auto" || value === "accent" ? onPrimaryOf(theme) : wordsOn(colorOf(value, theme)));
const textOn = (key, theme, on = "") => (!theme[key] || theme[key] === "auto" ? wordsFor(on, theme) : colorOf(theme[key], theme));

// The team filter's selected button until it's set: the buttons' colors.
const filterDefault = (key, theme) =>
  key === "filter_color" ? colorOf(theme.button_color || "accent", theme) : !theme.filter_color || theme.filter_color === "auto" ? textOn("button_text_color", theme, theme.button_color) : wordsFor(theme.filter_color, theme);
const filterColor = (key, theme) => (!theme[key] || theme[key] === "auto" ? filterDefault(key, theme) : colorOf(theme[key], theme));
// Result, Practice and News left at their default: a soft tint with words in the
// text color (site.css), not the tags' own text color.
const softTag = (key, theme) => ["tag_result_color", "tag_practice_color", "tag_news_color"].includes(key) && (!theme[key] || theme[key] === "auto");
const tagColor = (key, theme) => (!theme[key] || theme[key] === "auto" ? tagDefaults(theme)[key] : colorOf(theme[key], theme));

const VAR_FOR = Object.fromEntries(STYLE_VARS.map(([key, cssVar, choices]) => [key, { cssVar, choices }]));

// The CSS a setting writes (as the renderers do), for the samples here.
function cssValue(key, value, theme) {
  const { choices } = VAR_FOR[key];
  if (choices === "color") return colorOf(value, theme);
  return choices[value];
}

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

// The standard color picker (Fields.jsx ColorSelect): each choice with a
// swatch of what it is here, and Custom with a color picker beside it.
function ColorChoice({ value, theme, onChange, label = "Color", named = null }) {
  // [value, label, swatch]: the shared list, or a caller's own (the header's).
  const choices = named || colorOptions(theme);
  const current = choices.find(([v]) => v === value);
  const custom = !current;
  const isHex = (c) => HEX_COLOR_RE.test(c || "");
  // Custom starts from the color that was showing.
  const start = isHex(current?.[2]) ? current[2] : theme.text;
  return (
    <span className="color-choice">
      {/* Custom opens the color picker; the drop-down then shows its color. */}
      <ColorSelect
        field={{ label, options: [...choices, ["custom", "Custom", custom ? value : null]] }}
        value={custom ? "custom" : value}
        onChange={onChange}
        onCustom={onChange}
        customColor={custom ? value : start}
      />
    </span>
  );
}

// A text style's font as CSS: the site's heading font, its body font, or
// one of FONTS (as the renderers' FONT_CHOICES).
const fontOf = (key, pair) => (key === "body" ? pair.body : Object.hasOwn(FONTS, key || "") ? FONTS[key].stack : pair.heading);

// The headings' one size scale, scaled to fit this panel (the renderers'
// HEADING_SCALE): the same size choice is the same size on each.
const HEADING_SAMPLE = { s: "0.95rem", m: "1.1rem", l: "1.5rem", xl: "1.95rem" };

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
      fontFamily: fontOf(theme[`h${n}_font`], pair),
      fontSize: HEADING_SAMPLE[theme[`h${n}_scale`]] || HEADING_SAMPLE.m,
      fontWeight: css(`h${n}_weight`, "700"),
      textTransform: css(`h${n}_case`, "none"),
      letterSpacing: css("heading_spacing", "normal"),
      color: css(`h${n}_color`, theme.text),
      lineHeight: 1.15,
    };
  } else if (row.tag === "p") {
    style = { fontFamily: pair.body, fontSize: SAMPLE_SIZES.p[theme.body_size], color: theme.text };
  } else if (row.tag === "title") {
    const [bg, headerText] = headerColors(theme);
    const sizes = HEADING_SAMPLE;
    const size = (theme.header_custom === "on" ? theme : { ...theme, ...headerSeed(theme) }).header_title_size;
    return (
      <div className="style-sample" style={{ background: bg }}>
        <span
          style={{
            fontFamily: fontOf(theme.title_font, pair),
            fontSize: sizes[size] || sizes.s,
            fontWeight: css("title_weight", "700"),
            textTransform: css("title_case", "none"),
            color: !theme.title_color || theme.title_color === "auto" ? headerText : colorOf(theme.title_color, theme),
          }}
        >
          {row.sample}
        </span>
      </div>
    );
  } else if (row.tag === "tags") {
    const pill = { display: "inline-block", marginRight: 6, padding: "1px 8px", borderRadius: 3, fontSize: 12, fontWeight: 600 };
    return (
      <div className="style-sample" style={{ background: theme.background }}>
        {TAG_LABELS.map(([key, label]) => (
          <span key={key} style={{ ...pill, background: tagColor(key, theme), color: softTag(key, theme) ? theme.text : textOn("tag_text_color", theme, tagColor(key, theme)) }}>
            {label}
          </span>
        ))}
      </div>
    );
  } else if (row.tag === "filter") {
    const chip = { display: "inline-block", marginRight: 6, padding: "4px 12px", borderRadius: 6, fontSize: 13, fontFamily: pair.body };
    return (
      <div className="style-sample" style={{ background: theme.background }}>
        <span style={{ ...chip, background: filterColor("filter_color", theme), color: filterColor("filter_text_color", theme) }}>All teams</span>
        <span style={{ ...chip, border: `1px solid color-mix(in srgb, ${theme.text} 38%, transparent)`, color: theme.text }}>U12 Black</span>
      </div>
    );
  } else if (row.tag === "a") {
    style = { fontFamily: pair.body, color: css("link_color", theme.primary), textDecoration: theme.link_underline === "hover" ? "none" : "underline" };
  } else {
    style = {
      fontFamily: pair.body,
      display: "inline-block",
      padding: "8px 20px",
      borderRadius: css("button_shape", "6px"),
      background: css("button_color", theme.primary),
      color: textOn("button_text_color", theme, theme.button_color),
      fontWeight: 600,
      textTransform: css("button_case", "none"),
      boxShadow: css("button_effect", "none"),
    };
  }
  return (
    <div className="style-sample" style={{ background: theme.background }}>
      <span style={style}>{row.sample}</span>
    </div>
  );
}

// Each row folds to its title and sample; click to open its settings. A
// row with a hard-to-read setting shows a red dot (even when it's closed).
export function TextStyles({ theme, setTheme }) {
  const [open, setOpen] = useState(() => new Set());
  useFontPreviewCss();
  const toggle = (title) =>
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  // The site title's size lives with the header's settings (headerSeed:
  // the first change there keeps the old bar or banner's look).
  const legacySpacing = theme.heading_spacing || "normal";
  const valueFor = (key) => {
    if (key === "header_title_size" && theme.header_custom !== "on") return headerSeed(theme)[key];
    if (HEADING_SPACING_KEYS.includes(key) && (!theme[key] || theme[key] === "normal")) return legacySpacing;
    return theme[key];
  };
  const setValue = (key, v) => {
    if (key === "header_title_size" && theme.header_custom !== "on") return setTheme({ ...headerSeed(theme), header_custom: "on", [key]: v });
    // A heading's size on the shared scale replaces its older own size.
    if (HEADING_SCALE_RE.test(key)) return setTheme({ [key]: v, [key.replace("_scale", "_size")]: "m" });
    // The first heading set on its own: the older all-headings spacing moves
    // onto each heading (so the others look the same) and is cleared.
    if (HEADING_SPACING_KEYS.includes(key) && legacySpacing !== "normal") {
      return setTheme({ ...Object.fromEntries(HEADING_SPACING_KEYS.map((k) => [k, valueFor(k)])), heading_spacing: "normal", [key]: v });
    }
    return setTheme({ [key]: v });
  };
  return (
    <section className="style-section style-section-wide stack">
      <div className="label-with-tip">
        <h2>Text styles</h2>
        <InfoTip>How the site title, headings, text, links, and buttons look on every page. Sizes shrink on phones.</InfoTip>
      </div>
      {TEXT_ROWS.map((row) => {
        const isOpen = open.has(row.title);
        return (
        <div key={row.title} className={isOpen ? "text-style-row open" : "text-style-row"}>
          <button type="button" className="text-style-head" aria-expanded={isOpen} onClick={() => toggle(row.title)}>
            <span className="text-style-title">
              <span className="settings-caret" aria-hidden="true">
                {isOpen ? "▾" : "▸"}
              </span>
              <strong>{row.title}</strong>
            </span>
            <Sample row={row} theme={theme} />
          </button>
          {isOpen && (
          <div className="text-style-settings">
            {row.settings.map((setting) => (
              <TextStyleSetting key={setting[0]} row={row} setting={setting} theme={theme} setTheme={setTheme} valueFor={valueFor} setValue={setValue} />
            ))}
          </div>
          )}
        </div>
        );
      })}
    </section>
  );
}

// Color choices whose unset value is "auto" (a color worked out from others).
const AUTO_COLORS = new Set(["tagcolor", "filtercolor", "titlecolor", "ontext"]);

// The named colors a Text styles color setting offers.
function namedColors(options, key, theme) {
  if (options === "tagcolor") return colorOptions(theme, "", tagDefaults(theme)[key]);
  if (options === "filtercolor") {
    return key === "filter_text_color"
      ? colorOptions(theme, "", filterDefault(key, theme), "Text color", "Page text")
      : colorOptions(theme, "", filterDefault(key, theme), "Button color");
  }
  if (options === "ontext") return colorOptions(theme, "", onPrimaryOf(theme), "Text color", "Page text");
  if (options === "titlecolor") return colorOptions(theme, "", headerColors(theme)[1], "Header color");
  return colorOptions(theme);
}

// One setting in a Text styles row: a font, icon choices, a color, or a list.
function TextStyleSetting({ row, setting: [key, label, options], theme, setTheme, valueFor, setValue }) {
  if (options === FONT_ROLES) {
    // The site's heading or body font (they follow Colors & fonts), or any font.
    return (
      <FontSelect
        label={label}
        value={theme[key] || "heading"}
        extra={[
          ["heading", "Heading default", fontStacks(theme).heading],
          ["body", "Body default", fontStacks(theme).body],
        ]}
        onChange={(v) => setTheme({ [key]: v })}
      />
    );
  }
  if (ICON_SETS.has(options)) {
    return (
      <div className="field">
        <span>{label}</span>
        <IconChoices label={`${row.title} ${label.toLowerCase()}`} options={options} value={valueFor(key)} icon={ICON_SETS.get(options)} onChange={(v) => setValue(key, v)} />
      </div>
    );
  }
  if (options === "color" || AUTO_COLORS.has(options)) {
    // Not a <label>: it would pass clicks to the drop-down's first button.
    return (
      <div className="field">
        <span>{label}</span>
        <ColorChoice
          value={AUTO_COLORS.has(options) && !theme[key] ? "auto" : theme[key]}
          theme={theme}
          label={`${row.title} ${label.toLowerCase()}`}
          named={namedColors(options, key, theme)}
          onChange={(v) => setTheme({ [key]: v })}
        />
      </div>
    );
  }
  return (
    <label className="field">
      <span>{label}</span>
      <select value={valueFor(key)} onChange={(e) => setValue(key, e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

// The fonts a theme uses now, as FONTS keys: the chosen ones, or its pair's.
function fontKey(family) {
  return Object.keys(FONTS).find((k) => FONTS[k].family === family) || "inter";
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

// A font drop-down drawn in its own fonts (native <select> can't style
// options on Macs and phones): a listbox with arrows, Home/End, Enter/Space,
// Esc, type-to-jump. `extra`: choices before the fonts as [key, label, stack]
// ("Heading font", "Body font").
function FontSelect({ label, value, onChange, extra = [], hint = "" }) {
  const info = Object.fromEntries([
    ...extra.map(([key, text, stack]) => [key, { label: text, stack }]),
    ...Object.entries(FONTS),
  ]);
  const keys = Object.keys(info);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const box = useRef(null);
  const list = useRef(null);
  const id = useId();

  useEffect(() => {
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    if (open) document.addEventListener("mousedown", close);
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
    } else if (TYPED_KEY_RE.test(e.key)) {
      // Type to jump: the next font starting with that letter.
      const from = keys.slice(i + 1).concat(keys.slice(0, i + 1));
      const hit = from.find((k) => info[k].label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (hit) setActive(hit);
    }
  }

  return (
    <div className="field font-select" ref={box}>
      <span id={`${id}-label`} className="label-with-tip">
        <span>{label}</span>
        {hint ? <InfoTip>{hint}</InfoTip> : null}
      </span>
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
        <span id={`${id}-value`} style={{ fontFamily: info[value]?.stack }}>
          {info[value]?.label}
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      {open ? 
        <ul
          ref={list}
          className="font-select-list"
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a full ARIA listbox: the keys are handled on the list (aria-activedescendant)
          role="listbox"
          tabIndex={-1}
          aria-labelledby={`${id}-label`}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onListKey}
          onBlur={(e) => !box.current?.contains(e.relatedTarget) && setOpen(false)}
        >
          {keys.map((key) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the click is a backdrop or bubbled from buttons inside; keys work on those
            // biome-ignore lint/a11y/useFocusableInteractive: a full ARIA listbox: the keys are handled on the list (aria-activedescendant)
            <li
              key={key}
              id={`${id}-${key}`}
              data-key={key}
              // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a full ARIA listbox: the keys are handled on the list (aria-activedescendant)
              role="option"
              aria-selected={key === value}
              className={[key === active ? "active" : "", key === value ? "selected" : "", extra.length && key === extra.at(-1)[0] ? "font-select-split" : ""].join(" ")}
              style={{ fontFamily: info[key].stack }}
              onMouseEnter={() => setActive(key)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(key)}
            >
              {info[key].label}
              {key === value && <span aria-hidden="true"> ✓</span>}
            </li>
          ))}
        </ul> : null}
    </div>
  );
}

// The site's two fonts as numbered rows beside a sample page tagged with the
// same numbers; hovering a row lights its parts. Parts with their own font
// show it, untagged.
export function FontPickers({ theme, setTheme }) {
  const stacks = fontStacks(theme);
  const heading = theme.heading_font || fontKey(stacks.families[0]);
  const body = theme.body_font || fontKey(stacks.families.at(-1));
  const [focus, setFocus] = useState(null);
  useFontPreviewCss();
  // Which of the two a text style's font is (or "other": one of its own).
  const role = (key) => (theme[key] === "body" ? "body" : Object.hasOwn(FONTS, theme[key] || "") ? "other" : "heading");
  const n = (r) =>
    r === "other" ? null : (
      <i className="cm-num" aria-hidden="true">
        {r === "heading" ? 1 : 2}
      </i>
    );
  const part = (key, cls, text) => {
    const r = role(key);
    return (
      <span className={cls} data-f={r} style={{ fontFamily: fontOf(theme[key], stacks) }}>
        {text} {n(r)}
      </span>
    );
  };
  const bodyFont = { fontFamily: stacks.body };
  // Choosing one pins both, so the other doesn't drift with the old pair.
  const rows = [
    ["heading", "Heading font", heading, (v) => setTheme({ heading_font: v, body_font: body }), "The site title and headings, unless a text style picks another."],
    ["body", "Body font", body, (v) => setTheme({ heading_font: heading, body_font: v }), "Paragraphs, the menu, buttons, and other text."],
  ];
  return (
    <div className="site-fonts">
      {rows.map(([key, label, value, change, hint], i) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing)
        <div
          key={key}
          className={focus === key ? "site-font-row on" : "site-font-row"}
          onMouseEnter={() => setFocus(key)}
          onMouseLeave={() => setFocus(null)}
          onFocus={() => setFocus(key)}
          onBlur={() => setFocus(null)}
        >
          <span className="cm-num" aria-hidden="true">
            {i + 1}
          </span>
          <FontSelect label={label} value={value} onChange={change} hint={hint} />
        </div>
      ))}
      {/* The sample page: each part in its real font, tagged 1 or 2. */}
      <div className="font-map" data-focus={focus || undefined} style={{ background: theme.background, color: theme.text }} aria-hidden="true">
        <div className="fm-top">
          {part("title_font", "fm-title", "Club name")}
          <span className="fm-nav" data-f="body" style={bodyFont}>
            Home · Schedule · News {n("body")}
          </span>
        </div>
        {part("h1_font", "fm-h1", "Upcoming games")}
        {part("h2_font", "fm-h2", "This week")}
        <span className="fm-p" data-f="body" style={bodyFont}>
          Practices run Tuesdays at the main gym. {n("body")}
        </span>
        <span className="fm-button" data-f="body" style={{ ...bodyFont, background: theme.primary, color: onPrimaryOf(theme) }}>
          Register
        </span>
        <span className="fm-card" style={{ background: theme.surface || defaultSurface(theme) }}>
          {part("h3_font", "fm-h3", "vs Eagles")}
          <small data-f="body" style={bodyFont}>
            6:00 PM · Main Gym
          </small>
        </span>
      </div>
    </div>
  );
}

// The contrast "Your club colors" aims for (WCAG large text). Colors a club
// picks itself get no warning.
const CONTRAST_LABEL = 3;
const isHex = (c) => HEX_COLOR_RE.test(c || "");

// `pct`% of a over b, as site.css's color-mix draws it.
function mixHex(a, b, pct) {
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

// The header's fill and text (theme header_bg / header_text, or the older
// banner's accent with white).
function headerColors(theme) {
  if (theme.header_custom !== "on") {
    return theme.header_style === "banner" && theme.nav !== "side" ? [theme.primary, onPrimaryOf(theme)] : [theme.background, theme.text];
  }
  const bgs = { page: theme.background, light: theme.surface || mixHex(theme.text, theme.background, 5), accent: theme.primary, secondary: theme.secondary || theme.primary };
  const bg = bgs[theme.header_bg] ?? theme.header_bg;
  const auto = theme.header_bg === "page" || theme.header_bg === "light" ? theme.text : wordsFor(theme.header_bg, theme);
  return [bg, theme.header_text === "auto" ? auto : colorOf(theme.header_text, theme)];
}

// The color a choice draws with; "secondary" is the accent until it's set.
const colorOf = (value, theme) =>
  value === "text" ? theme.text : value === "accent" ? theme.primary : value === "secondary" ? theme.secondary || theme.primary : value === "white" ? "#ffffff" : value;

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

// Colors, page, and a picked look's colors and fonts live in ColorSchemes;
// nothing changes until "Use these colors".
function ClubColors({ draft, setDraft, setTheme, onUsed }) {
  const { colors, third, page, scheme } = draft;
  const setThird = (v) => setDraft((d) => ({ ...d, third: v }));
  const setPage = (v) => setDraft((d) => ({ ...d, page: v }));
  const look = clubPalette(third ? colors : colors.slice(0, 2), page);
  const set = (i, v) => setDraft((d) => ({ ...d, colors: d.colors.map((c, j) => (j === i ? v : c)) }));
  const onPrimary = look.on_primary || wordsOn(look.primary);
  return (
    <div className="club-colors">
      <div className="label-with-tip">
        <strong>{scheme ? "Adjust these colors, or use them" : "Or start from your club colors"}</strong>
        <InfoTip>
          Enter your club's colors and we'll build a readable look from them: a near-white becomes the page, a near-black the text,
          and the colorful ones the primary and secondary. Some may be darkened a little so words on them stay readable.
        </InfoTip>
      </div>
      <div className="club-colors-inputs">
        {(third ? [0, 1, 2] : [0, 1]).map((i) => (
          <ColorInput key={i} value={colors[i]} label={`Club color ${i + 1}`} onChange={(v) => set(i, v)} />
        ))}
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setThird(!third)}>
          {third ? "− Third color" : "+ Third color"}
        </button>
      </div>
      <div className="field club-colors-page">
        <TipLabel hint="Light: a white page with dark text. Dark: a dark page with light text.">Page</TipLabel>
        <Segmented
          label="Page"
          options={[
            ["light", "Light"],
            ["dark", "Dark"],
          ]}
          value={page}
          onChange={setPage}
        />
      </div>
      {/* The look these make, before it's used. */}
      <div className="club-colors-preview" style={{ background: look.background, color: look.text }} role="img" aria-label="Preview of the look">
        <span className="club-colors-heading">Upcoming games</span>
        <span className="club-colors-row">
          <span className="club-colors-button" style={{ background: look.primary, color: onPrimary }}>
            Register
          </span>
          <span className="club-colors-tile" style={{ background: look.secondary, color: wordsOn(look.secondary) }}>
            DEC 16
          </span>
          <span className="club-colors-card" style={{ background: look.surface }}>
            Card
          </span>
        </span>
      </div>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => {
          setTheme(scheme ? { ...look, heading_font: scheme.heading_font, body_font: scheme.body_font } : look);
          onUsed?.();
        }}
      >
        Use these colors{scheme ? " and fonts" : ""}
      </button>
    </div>
  );
}

// Start from a look: one click sets colors and fonts (one undo step). Folds
// to its title; "Use these colors" folds it (onUsed).
export function ColorSchemes({ theme, setTheme, open = true, onToggle, onUsed }) {
  useFontPreviewCss();
  // The club colors being worked on (see ClubColors); a look fills them in.
  const [draft, setDraft] = useState(() => ({
    colors: [theme.primary, theme.secondary || "#ffffff", theme.background],
    third: true,
    page: luminance(theme.background) < 0.2 ? "dark" : "light",
    scheme: null,
  }));
  const pick = (scheme) =>
    setDraft({
      colors: [...scheme.colors],
      third: true,
      page: "light",
      scheme,
    });
  const current = draft.scheme;
  return (
    <section className={open ? "style-section stack" : "style-section stack folded"}>
      <div className="label-with-tip">
        {onToggle ? (
          <button type="button" className="style-section-toggle" aria-expanded={open} onClick={onToggle}>
            <span className="settings-caret" aria-hidden="true">
              {open ? "▾" : "▸"}
            </span>
            <h2>Start from a look</h2>
          </button>
        ) : (
          <h2>Start from a look</h2>
        )}
        <InfoTip>Click a look to fill in the colors below, adjust them if you like, then click Use these colors.</InfoTip>
      </div>
      {open ? <>
      <div className="choices scheme-choices" role="radiogroup" aria-label="Ready-made looks">
        {COLOR_SCHEMES.map((scheme) => (
          // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
          <button
            key={scheme.name}
            type="button"
            role="radio"
            aria-checked={scheme === current}
            className={scheme === current ? "choice on" : "choice"}
            // Named only as its tooltip (the cards are just the colors).
            title={scheme.name}
            aria-label={scheme.name}
            // A look fills in the club colors below; "Use these colors"
            // applies them (with its fonts).
            onClick={() => pick(scheme)}
          >
            {/* Its three colors, and its heading font. */}
            <span className="scheme-swatch" aria-hidden="true">
              {scheme.colors.map((color) => (
                <span key={color} className="scheme-stripe" style={{ background: color }} />
              ))}
              <span className="scheme-aa" style={{ fontFamily: FONTS[scheme.heading_font].stack }}>
                Aa
              </span>
            </span>
          </button>
        ))}
      </div>
      <ClubColors draft={draft} setDraft={setDraft} setTheme={setTheme} onUsed={onUsed} />
      </> : null}
    </section>
  );
}

export const ALIGN_LABELS = { left: "Left", center: "Centered", right: "Right" };
export const SPACING_LABELS = { compact: "Compact", normal: "Normal", roomy: "Roomy" };
// Block width (layout_span): the block's share of a row; "" = Full width.
export const SPAN_LABELS = { "": "Full width", "2-3": "2/3", "1-2": "1/2", "1-3": "1/3" };

// The same icon rows as a block's own Layout (blockLayoutFields): label on
// the left, icons on the right, each one's name as its tooltip.
const BLOCK_GAPS = [
  ["", "None"],
  ["s", "Small"],
  ["m", "Medium"],
  ["l", "Large"],
];

export function BlockLayoutDefaults({ theme, setTheme }) {
  const row = (key, label, labels, values, icon, hint) => (
    <div className="field">
      <TipLabel hint={hint}>{label}</TipLabel>
      <IconChoices label={label} options={values.map((v) => [v, labels[v]])} value={theme[key]} icon={icon} onChange={(v) => setTheme({ [key]: v })} />
    </div>
  );
  return (
    <section className="style-section stack">
      <div className="label-with-tip">
        <h2>Block layout</h2>
        <InfoTip>The default for every block. Each block can override these in its own Layout settings (Pages &amp; Blocks).</InfoTip>
      </div>
      <div className="field-grid visual">
        {row("block_align", "Text alignment", ALIGN_LABELS, ["left", "center", "right"], (v) => `align-${v}`,
          "How each block's heading, text, and buttons line up. A block can set its own in its Content section.")}
        {row("block_spacing", "Spacing", SPACING_LABELS, ["compact", "normal", "roomy"], (v) => `spacing-${v}`,
          "The space above and below each block. A block can set its own in its Layout.")}
      </div>
      <div className="field">
        <TipLabel hint="The space between blocks that share a row (Block width 1/3, 1/2, 2/3).">Gap between side-by-side blocks</TipLabel>
        <Segmented label="Gap between side-by-side blocks" options={BLOCK_GAPS} value={theme.block_gap || ""} onChange={(v) => setTheme({ block_gap: v })} />
      </div>
      <div className="field">
        <TipLabel hint="Every block (but the old Hero) sits in a bordered box with its heading in a colored title bar. A block that sets its own Background keeps it.">Boxed blocks</TipLabel>
        <Segmented label="Boxed blocks" options={[["", "Off"], ["on", "On"]]} value={theme.block_box || ""} onChange={(v) => setTheme({ block_box: v })} />
      </div>
      {theme.block_box === "on" && (
        <div className="field">
          <TipLabel hint="The title bar's color. Words turn white or near-black to stay readable.">Title bar color</TipLabel>
          <Segmented label="Title bar color" options={[["black", "Black"], ["accent", "Accent"], ["secondary", "Secondary"]]}
            value={theme.block_box_bar || "black"} onChange={(v) => setTheme({ block_box_bar: v })} />
        </div>
      )}
    </section>
  );
}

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

// Header & footer: menu layout (nav), the header's settings, the Sign-in
// link, and the footer's Club Info extras.
const MENU_LAYOUTS = [
  ["top", "Top header", "Club name and page links across the top"],
  ["side", "Side menu", "Page links down the left on wider screens"],
  ["split", "Header + side menu", "Header across the top, page links down the left"],
];
// The header's colors (HEADER_BGS / HEADER_TEXTS in the renderers), each
// with a swatch of what it is on this site.
const lightTint = (theme) => theme.surface || `color-mix(in srgb, ${theme.text} 5%, ${theme.background})`;
// Named as on the Colors tab: the page's Background (no fill), the Card
// color, Primary, and Secondary.
const headerBgs = (theme) => [
  ["page", "Background", theme.background],
  ["light", "Card color", lightTint(theme)],
  ["accent", "Primary", theme.primary],
  ["secondary", "Secondary", theme.secondary || theme.primary],
];
// Default: the text color on page/light, else whichever reads on it.
const headerTexts = (theme, bg) => [
  ["auto", "Default", bg === "page" || bg === "light" ? theme.text : wordsFor(bg, theme)],
  ["text", "Text", theme.text],
  ["white", "White", "#ffffff"],
  ["accent", "Primary", theme.primary],
  ["secondary", "Secondary", theme.secondary || theme.primary],
];
const SIZE3 = [
  ["s", "Small"],
  ["m", "Medium"],
  ["l", "Large"],
];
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
const SIGNIN_ICON_CHOICES = [
  ["", "Words"],
  ["on", "Icon + words"],
  ["only", "Icon only"],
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
    : { header_bg: "page", header_text: "auto", header_title_size: "m", header_title_align: "left", header_icon: "on", header_icon_size: "s", header_links: "beside", header_icon_place: "title" };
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
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? "choice on" : "choice"} onClick={() => onChange(v)}>
          <span className="choice-title">{text}</span>
        </button>
      ))}
    </div>
  );
}

// The page title band (page_title): off, or a band in one of the six site
// colors (Colors tab), each with a swatch.
const pageTitleBands = (theme) => [
  ["", "None", "none"],
  ["accent", "Primary", theme.primary],
  ["page", "Background", theme.background],
  ["text", "Text", theme.text],
  ["secondary", "Secondary", theme.secondary || theme.primary],
  ["light", "Card color", lightTint(theme)],
  ["on_primary", "Text on primary", onPrimaryOf(theme)],
];

// Page background (PAGE_BG_SETTINGS + bg_image), on the Colors tab: a
// gradient and a picture behind every page.
const PAGE_BG_FIELDS = [
  {
    name: "bg_gradient",
    label: "Color",
    type: "select",
    options: [
      ["", "Flat: the Background color"],
      ["on", "Gradient: darker toward the bottom"],
    ],
  },
  { name: "bg_image", label: "Picture", type: "image", hint: "Shows behind every page, under the blocks, e.g. your logo large at the left." },
  {
    name: "bg_image_place",
    label: "Place",
    type: "select",
    options: [
      ["cover", "Fill the page"],
      ["left", "Large at the left (hidden on phones)"],
    ],
    half: true,
    showIf: (t) => !!t.bg_image,
  },
  {
    name: "bg_image_fade",
    label: "Strength",
    type: "select",
    options: [
      ["", "Full"],
      ["soft", "Faded"],
    ],
    half: true,
    showIf: (t) => !!t.bg_image,
  },
];

export function PageBackground({ theme, setTheme }) {
  const values = { bg_gradient: "", bg_image: "", bg_image_place: "cover", bg_image_fade: "", ...theme };
  return <FieldList fields={PAGE_BG_FIELDS} values={values} onChange={(next) => setTheme(Object.fromEntries(PAGE_BG_FIELDS.map((f) => [f.name, next[f.name] || ""])))} />;
}

// A labelled setting in Header & footer.
const settingRow = (label, control, hint) => (
  <div className="field">
    <TipLabel hint={hint}>{label}</TipLabel>
    {control}
  </div>
);

// The Header box: colors, title alignment, page title band, icon, tagline.
// `h`: the header settings shown (the old bar or banner's until changed).
function HeaderSettings({ site, theme, setTheme, h, setHeader }) {
  const layout = theme.nav;
  return (
    <>
      {/* The side menu shows the header across the top on phones, so its colors still apply there. */}
      {settingRow(
        "Background",
        <ColorChoice label="Header background" value={h.header_bg} theme={theme} named={headerBgs(theme)} onChange={(v) => setHeader({ header_bg: v })} />,
        "The header's fill: the page's Background (no fill), the Card color, Primary, Secondary, or your own." +
          (layout === "side" ? " With the side menu it shows on phones, where the menu becomes a header across the top." : ""),
      )}
      {settingRow(
        "Text color",
        <ColorChoice label="Header text color" value={h.header_text} theme={theme} named={headerTexts(theme, h.header_bg)} onChange={(v) => setHeader({ header_text: v })} />,
        "The club name, tagline, and menu links in the header. Default picks one that reads on the fill." +
          (layout === "side" ? " With the side menu it shows on phones." : ""),
      )}
      <div className="field-grid visual">
        {/* The title's size, font, and color are in Text > Site title. */}
        {settingRow(
          "Title alignment",
          <IconChoices label="Title alignment" options={TITLE_ALIGNS} value={h.header_title_align} icon={(v) => `align-${v}`} onChange={(v) => setHeader({ header_title_align: v })} />,
          "Where the club name sits in the header: on the left, or centered.",
        )}
        {settingRow(
          "Page title band",
          <ColorSelect
            field={{ label: "Page title band", options: pageTitleBands(theme) }}
            value={pageTitleBands(theme).some(([v]) => v === theme.page_title) ? theme.page_title : ""}
            onChange={(v) => setTheme({ page_title: v })}
          />,
          "A band under the header with the page's name, on every page but Home, in one of the site's six colors (Colors tab).",
        )}
        <div className="field">
          <span className="field-inline">
            <label className="checkbox switch">
              <input type="checkbox" checked={h.header_icon === "on"} onChange={(e) => setHeader({ header_icon: e.target.checked ? "on" : "off" })} />
              Club icon
              <InfoTip>The club's icon (from Club Info) beside its name, and how big.</InfoTip>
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
          settingRow("Icon position", <Segmented label="Icon position" options={ICON_PLACES} value={h.header_icon_place} onChange={(v) => setHeader({ header_icon_place: v })} />)}
      </div>
      <label className="field">
        <TipLabel hint="Under the club name. Leave empty for none.">Tagline</TipLabel>
        <input value={h.header_tagline} maxLength={120} placeholder="e.g. Play hard. Play together." onChange={(e) => setHeader({ header_tagline: e.target.value })} />
      </label>
    </>
  );
}

// `show`: which of its three boxes, the first one open.
export function HeaderFooter({ site, theme, setTheme, show = ["header", "menu", "footer"] }) {
  // Until a club changes its header here, its settings show (and start
  // from) its old bar or banner; the first change saves them all.
  const [openBoxes, setOpenBoxes] = useState(() => new Set([show[0]]));
  const toggleBox = (id) =>
    setOpenBoxes((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
  // Three folding boxes: header (open), menu, footer.
  const box = (id, title, children) => {
    if (!show.includes(id)) return null;
    const isOpen = openBoxes.has(id);
    return (
      <section className={isOpen ? "style-section stack" : "style-section stack folded"}>
        <button type="button" className="style-section-toggle" aria-expanded={isOpen} onClick={() => toggleBox(id)}>
          <span className="settings-caret" aria-hidden="true">
            {isOpen ? "▾" : "▸"}
          </span>
          <h2>{title}</h2>
        </button>
        {isOpen && children}
      </section>
    );
  };
  return (
    <>
    {box(
      "header",
      "Header",
      <HeaderSettings site={site} theme={theme} setTheme={setTheme} h={h} setHeader={setHeader} />,
    )}
    {box(
      "menu",
      "Menu",
      <>
      <div className="field">
        <TipLabel hint="Phones always get the club name and a Menu button.">Menu layout</TipLabel>
        <div className="choices choices-pictures header-choices" role="radiogroup" aria-label="Menu layout">
          {MENU_LAYOUTS.map(([kind, title]) => (
            // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
            <button key={kind} type="button" role="radio" aria-checked={layout === kind} className={layout === kind ? "choice on" : "choice"} onClick={() => setTheme({ nav: kind })}>
              <HeaderPicture kind={kind} />
              <span className="choice-title">{title}</span>
            </button>
          ))}
        </div>
      </div>
      {/* The header stays put while the page scrolls (the sidebar, when
          there is one, always scrolls on its own). */}
      {layout !== "side" && (
        <label className="checkbox switch">
          <input type="checkbox" checked={headerFixed(theme)} onChange={(e) => setTheme({ header_fixed: e.target.checked ? "on" : "off" })} />
          Keep the header in place when scrolling
        </label>
      )}
      <label className="checkbox switch">
        <input type="checkbox" checked={theme.toc !== "off"} onChange={(e) => setTheme({ toc: e.target.checked ? "" : "off" })} />
        Table of contents
        <InfoTip>
          On pages with three or more blocks that have a heading, links to each. With the top header it sits in a column on the left of wide
          screens; with a side menu, and on phones, it's a bar along the top of the page.
        </InfoTip>
      </label>
      {layout === "top" &&
        settingRow(
          "Page links",
          <Segmented label="Page links" options={LINK_PLACES} value={h.header_links} onChange={(v) => setHeader({ header_links: v })} />,
          "Where the menu's page links sit: beside the club name, or on their own row below it.",
        )}
      <h3 className="style-subheading">Sign-in link</h3>
      {settingRow(
        "Where",
        <Segmented label="Sign-in link" options={signInPlaces} value={signInPlace} onChange={(v) => setTheme({ header_signin: v })} />,
        "For families and staff: it opens this club's sign-in page, which also offers creating an account.",
      )}
      {signInPlace !== "hidden" &&
        settingRow(
          "Words",
          <Segmented label="Sign-in link words" options={SIGNIN_LABEL_CHOICES} value={theme.header_signin_label} onChange={(v) => setTheme({ header_signin_label: v })} />,
          "What the link says. Each one opens the same sign-in page, which also offers creating an account.",
        )}
      {signInPlace !== "hidden" &&
        settingRow(
          "Icon",
          <Segmented label="Sign-in link icon" options={SIGNIN_ICON_CHOICES} value={theme.header_signin_icon || ""} onChange={(v) => setTheme({ header_signin_icon: v })} />,
          "An account icon before the words, or the icon alone (the words stay for screen readers).",
        )}
      </>,
    )}
    {box(
      "footer",
      "Footer",
      <>
      {settingRow(
        "Background",
        <ColorChoice label="Footer background" value={theme.footer_bg || "page"} theme={theme} named={headerBgs(theme)} onChange={(v) => setTheme({ footer_bg: v === "page" ? "" : v })} />,
        "The footer's fill: the page's Background (no fill), the Card color, Primary, Secondary, or your own.",
      )}
      {settingRow(
        "Text color",
        <ColorChoice
          label="Footer text color"
          value={theme.footer_text || "auto"}
          theme={theme}
          named={headerTexts(theme, theme.footer_bg || "page")}
          onChange={(v) => setTheme({ footer_text: v === "auto" ? "" : v })}
        />,
        "The footer's words and links. Default picks one that reads on the fill.",
      )}
      <div className="field">
        <TipLabel hint="From Club Info. The footer always shows the © line and the Privacy policy and Cookie policy links (Site Builder's), and the Terms link when Club Info has terms.">Shows</TipLabel>
        {switchField("footer_contact", "Contact email and phone")}
        {switchField("footer_socials", "Social links")}
      </div>
      </>,
    )}
    </>
  );
}
