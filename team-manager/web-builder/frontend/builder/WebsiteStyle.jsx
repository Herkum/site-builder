// COPY of frontend/src/components/builder/WebsiteStyle.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";
import { ColorInput, Icon, InfoTip, TipLabel } from "../../../../frontend/src/components/ui.js";
import { DEFAULT_THEME, FONT_PAIRS, HEADER_SETTINGS, LAYOUT_DEFAULTS, PAGE_BG_SETTINGS, STYLE_VARS, resolveTheme, wordsOn } from "../render/render.js";
import { BlockLayoutDefaults, ColorSchemes, FontPickers, HeaderFooter, PageBackground, TextStyles } from "../WebsiteStyleSections.jsx";
import { defaultSurface, useFontPreviewCss } from "../websiteStyle.js";

// A Website style box that folds to its title (with its tooltip).
function FoldBox({ title, tip, open, onToggle, children }) {
  return (
    <section className={open ? "style-section stack" : "style-section stack folded"}>
      <div className="label-with-tip">
        <button type="button" className="style-section-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="settings-caret" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          <h2>{title}</h2>
        </button>
        <InfoTip>{tip}</InfoTip>
      </div>
      {open ? children : null}
    </section>
  );
}

// The site colors as numbered rows beside a sample page with the same
// numbers; hovering a row lights its parts.
const SITE_COLORS = [
  ["primary", "Primary", "Buttons, links, the selected menu item, and filled headers."],
  ["background", "Background", "The page behind everything."],
  ["text", "Text", "Headings and paragraphs."],
  ["secondary", "Secondary", "The banner's button and next game, Event tags, and social icons.", "the primary color", "Use primary"],
  ["surface", "Card color", "Cards, and blocks with a Light background.", "a light tint", "Light tint"],
  ["on_primary", "Text on primary", "Words on the primary color: the banner, buttons, tags, the selected team filter, and filled headers.", "white, or near-black on a light primary", "Automatic"],
];

function SiteColors({ theme, setTheme, open, onToggle }) {
  const [focus, setFocus] = useState(null);
  const num = Object.fromEntries(SITE_COLORS.map(([key], i) => [key, i + 1]));
  const n = (key) => (
    <i className="cm-num" aria-hidden="true">
      {num[key]}
    </i>
  );
  const accent = theme.primary;
  const secondary = theme.secondary || theme.primary;
  const surface = theme.surface || defaultSurface(theme);
  const onPrimary = theme.on_primary || wordsOn(theme.primary);
  return (
    <FoldBox
      title="Colors"
      tip="Six colors make up the site. Headings, links, buttons, the header, and tags can each use another one in Text and Header."
      open={open}
      onToggle={onToggle}
    >
      <div className="site-colors">
        <div className="site-color-rows">
          {SITE_COLORS.map(([key, label, use, fallbackLabel, resetText]) => {
            const optional = !!fallbackLabel;
            const value = theme[key];
            const fallback = key === "secondary" ? theme.primary : key === "on_primary" ? wordsOn(theme.primary) : defaultSurface(theme);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing)
              <div
                key={key}
                className={focus === key ? "site-color-row on" : "site-color-row"}
                onMouseEnter={() => setFocus(key)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(key)}
                onBlur={() => setFocus(null)}
              >
                <span className="cm-num" aria-hidden="true">
                  {num[key]}
                </span>
                <span className="site-color-text">
                  {/* What it's for, as a tooltip, so the rows stay short. */}
                  <TipLabel hint={`${use}${optional && !value ? ` Not set: uses ${fallbackLabel}.` : ""}`}>
                    <strong>{label}</strong>
                  </TipLabel>
                  {/* Under the description, so the row keeps its shape. */}
                  {optional && value ? <button type="button" className="link-button" onClick={() => setTheme({ [key]: "" })}>
                      {resetText}
                    </button> : null}
                </span>
                <ColorInput value={value || fallback} label={label} onChange={(v) => setTheme({ [key]: v })} />
              </div>
            );
          })}
        </div>
        {/* The sample page: each part tagged with the color that draws it. */}
        <div className="color-map" data-focus={focus || undefined} style={{ background: theme.background, color: theme.text }} aria-hidden="true">
          <span className="cm-bg-num">{n("background")}</span>
          <div className="cm-nav">
            <span data-c="text">Home</span>
            <span data-c="primary" style={{ color: accent }}>
              Schedule {n("primary")}
            </span>
            <span data-c="text">News</span>
          </div>
          <div className="cm-heading" data-c="text">
            Upcoming games {n("text")}
          </div>
          <p>
            <span data-c="text">Practices run Tuesdays at the main gym.</span>{" "}
            <span data-c="primary" style={{ color: accent, textDecoration: "underline" }}>
              Read more
            </span>
          </p>
          {/* Fill and words on layers of their own, so each lights up alone. */}
          <span className="cm-button">
            <span className="cm-fill" data-c="primary" style={{ background: accent }} />
            <span data-c="on_primary" style={{ color: onPrimary }}>
              Register
            </span>{" "}
            {n("primary")} {n("on_primary")}
          </span>
          <div className="cm-card">
            {/* Its own layer, so it fades and lights up apart from what's on it. */}
            <span className="cm-card-bg" data-c="surface" style={{ background: surface }} />
            {n("surface")}
            <span className="cm-date">
              <span className="cm-fill" data-c="secondary" style={{ background: secondary }} />
              <span data-c="secondary" style={{ color: wordsOn(secondary) }}>
                DEC 16
              </span>
            </span>
            {n("secondary")}
            <span>
              <strong data-c="text">
                vs Eagles
              </strong>
              <small data-c="text">6:00 PM · Main Gym</small>
            </span>
          </div>
        </div>
      </div>
    </FoldBox>
  );
}

// The colors most clubs pick from; any other goes in the box under them.
const CLUB_COLORS = [
  ["Green", "#0f3d2e"],
  ["Navy", "#14315c"],
  ["Royal blue", "#1d4ed8"],
  ["Red", "#c8102e"],
  ["Maroon", "#6d1a2b"],
  ["Black", "#1c1c22"],
];
const HIGHLIGHT_COLORS = [
  ["Yellow", "#f4c430"],
  ["Orange", "#f58220"],
  ["Sky blue", "#8fd3ff"],
  ["Lime", "#c9f26b"],
  ["Red", "#e03131"],
  ["Silver", "#c3cad4"],
];

function Swatches({ label, hint, colors, value, onChange, children }) {
  return (
    <div className="style-choice">
      <TipLabel hint={hint}>
        <strong>{label}</strong>
      </TipLabel>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {colors.map(([name, color]) => (
          // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={value === color}
            aria-label={name}
            title={name}
            className={value === color ? "swatch on" : "swatch"}
            style={{ background: color }}
            onClick={() => onChange(color)}
          />
        ))}
      </div>
      <div className="swatch-other">
        <span className="muted">Or your exact color</span>
        <ColorInput value={value} label={label} onChange={onChange} />
      </div>
      {children}
    </div>
  );
}

// The headline choices: each a pair of fonts, picked by how it looks.
function HeadlineFonts({ theme, setTheme }) {
  useFontPreviewCss();
  // Fonts picked one by one (Fonts, in Fine-tune) aren't any of these.
  const custom = !!(theme.heading_font || theme.body_font);
  return (
    <div className="style-choice">
      <strong>Headline font</strong>
      <div className="font-choices" role="radiogroup" aria-label="Headline font">
        {Object.entries(FONT_PAIRS).map(([key, pair]) => {
          const on = !custom && theme.fonts === key;
          return (
            // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={on}
              className={on ? "font-choice on" : "font-choice"}
              onClick={() => setTheme({ fonts: key, heading_font: "", body_font: "" })}
            >
              <span className="font-choice-sample" style={{ fontFamily: pair.heading }}>
                Game day
              </span>
              <span className="muted">{pair.label}</span>
            </button>
          );
        })}
      </div>
      {custom && <p className="muted small">This site uses fonts picked one by one in Fine-tune colors and text. Choosing one here replaces them.</p>}
    </div>
  );
}

const HEADER_KEYS = ["nav", "header_style", "header_logo_size", "header_tagline", "header_custom", "header_bg", "header_text", ...Object.keys(HEADER_SETTINGS).filter((k) => k !== "header_title_size")];
// What each screen's Reset clears (the site title's size, stored with the
// header's, belongs to Text), and how it says so.
const RESETS = {
  header: [HEADER_KEYS, "the header and menu"],
  footer: [["footer_contact", "footer_socials", "footer_bg", "footer_text"], "the footer"],
  colors: [
    ["primary", "background", "text", "secondary", "surface", "on_primary", "fonts", "heading_font", "body_font", ...Object.keys(PAGE_BG_SETTINGS), "bg_image"],
    "the six colors, the fonts, and the page background",
  ],
  text: [[...STYLE_VARS.map(([key]) => key), "header_title_size"], "the site title, headings, text, links, buttons, tags, and team filter"],
  blocks: [Object.keys(LAYOUT_DEFAULTS), "the block layout defaults"],
};

// The screens behind Website style's first one, as its rows list them.
const SCREENS = {
  looks: "Ready-made looks",
  header: "Header and menu",
  footer: "Footer",
  tune: "Fine-tune colors and text",
};
// Fine-tune's tabs.
const TUNE_TABS = [
  ["colors", "Colors"],
  ["text", "Text"],
  ["blocks", "Blocks"],
];

// Resetting one screen (`which`, a RESETS key) or, without it, everything.
function ResetStyle({ which, theme, updateSite }) {
  const [asking, setAsking] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the question when the section changes
  useEffect(() => setAsking(false), [which]);
  if (!asking) {
    return (
      <div className="style-reset">
        <button type="button" className="btn btn-sm" onClick={() => setAsking(true)}>
          {which ? "Reset these settings" : "Reset all style settings"}
        </button>
      </div>
    );
  }
  function reset() {
    const defaults = resolveTheme({});
    updateSite({ theme: which ? { ...theme, ...Object.fromEntries(RESETS[which][0].map((k) => [k, defaults[k]])) } : { ...DEFAULT_THEME } }, null);
    setAsking(false);
  }
  return (
    <div className="style-reset">
      <span className="small">
        Reset {which ? RESETS[which][1] : "the colors, fonts, header and footer, block layout, and text styles"} to the defaults? (Not live until you
        Publish.)
      </span>
      <button type="button" className="btn btn-sm btn-danger-outline" onClick={reset}>
        Reset
      </button>
      <button type="button" className="btn btn-sm" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  );
}

// Website style (Web Builder's second mode), beside the live preview: two
// club colors and a headline font, then the finer settings on screens of
// their own. Drafts until Publish.
export default function WebsiteStyle({ site, theme, setTheme, updateSite }) {
  const [screen, setScreen] = useState(null); // a SCREENS key, or the first one
  const [tab, setTab] = useState("colors");
  const [openBoxes, setOpenBoxes] = useState(() => new Set(["colors"]));
  const top = useRef(null);
  // Ready-made looks are only for a site with no style of its own: never
  // given colors, or after "Reset all style settings".
  const unstyled = theme.primary === DEFAULT_THEME.primary && !theme.secondary;
  const shown = screen === "looks" && !unstyled ? null : screen;
  const toggleBox = (id) =>
    setOpenBoxes((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const go = (next) => {
    setScreen(next);
    top.current?.closest(".panel")?.scrollTo(0, 0);
  };

  if (!shown) {
    return (
      <div className="style-main" ref={top}>
        <div>
          <h2>Website style</h2>
          <p className="muted">Two club colors and a headline font restyle every page.</p>
        </div>
        {/* Words on it go back to picking their own color, so they stay readable. */}
        <Swatches
          label="Club color"
          hint="The banner, buttons, links, and the team filter."
          colors={CLUB_COLORS}
          value={theme.primary}
          onChange={(primary) => setTheme({ primary, on_primary: "" })}
        />
        <Swatches
          label="Highlight color"
          hint="The banner's button and next game, Event tags, and social icons."
          colors={HIGHLIGHT_COLORS}
          value={theme.secondary}
          onChange={(secondary) => setTheme({ secondary })}
        >
          {theme.secondary ? <button type="button" className="link-button" onClick={() => setTheme({ secondary: "" })}>
              Don't use one
            </button> : null}
        </Swatches>
        <HeadlineFonts theme={theme} setTheme={setTheme} />
        <div className="style-rows">
          {Object.entries(SCREENS).filter(([key]) => key !== "looks" || unstyled).map(([key, label]) => (
            <button key={key} type="button" onClick={() => go(key)}>
              {label}
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </div>
        <ResetStyle theme={theme} updateSite={updateSite} />
      </div>
    );
  }

  return (
    <div ref={top}>
      <button type="button" className="style-back" onClick={() => go(null)}>
        <Icon name="chevron" size={18} />
        Website style
      </button>
      <h2 className="style-screen-title">{SCREENS[shown]}</h2>
      {shown === "tune" && (
        <div className="tabs style-tabs" role="tablist" aria-label={SCREENS.tune}>
          {TUNE_TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="style-sections">
        {shown === "looks" && <ColorSchemes theme={theme} setTheme={setTheme} onUsed={() => go(null)} />}
        {shown === "header" && <HeaderFooter key="header" show={["header", "menu"]} site={site} theme={theme} setTheme={setTheme} />}
        {shown === "footer" && <HeaderFooter key="footer" show={["footer"]} site={site} theme={theme} setTheme={setTheme} />}
        {shown === "tune" && tab === "colors" && (
          <>
            <SiteColors theme={theme} setTheme={setTheme} open={openBoxes.has("colors")} onToggle={() => toggleBox("colors")} />
            <FoldBox
              title="Fonts"
              tip="The site's two fonts. The site title and each heading use the heading font unless you pick another for them in Text."
              open={openBoxes.has("fonts")}
              onToggle={() => toggleBox("fonts")}
            >
              <FontPickers theme={theme} setTheme={setTheme} />
            </FoldBox>
            <FoldBox
              title="Page background"
              tip="Behind every page: a gradient of the Background color, and a picture such as your logo."
              open={openBoxes.has("pagebg")}
              onToggle={() => toggleBox("pagebg")}
            >
              <PageBackground theme={theme} setTheme={setTheme} />
            </FoldBox>
          </>
        )}
        {shown === "tune" && tab === "text" && <TextStyles theme={theme} setTheme={setTheme} />}
        {shown === "tune" && tab === "blocks" && <BlockLayoutDefaults theme={theme} setTheme={setTheme} />}
      </div>
      {shown !== "looks" && <ResetStyle which={shown === "tune" ? tab : shown} theme={theme} updateSite={updateSite} />}
    </div>
  );
}
