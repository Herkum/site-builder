import { useState } from "react";
import { ColorInput } from "../Fields.jsx";
import { InfoTip, TipLabel } from "../InfoTip.jsx";
import { DEFAULT_THEME, HEADER_SETTINGS, LAYOUT_DEFAULTS, PAGE_BG_SETTINGS, STYLE_VARS, resolveTheme } from "../../render/render.js";
import { BlockLayoutDefaults, ColorSchemes, FontPickers, HeaderFooter, PageBackground, TextStyles, defaultSurface } from "../WebsiteStyleSections.jsx";

// A Website Style box that folds to its title (with its tooltip).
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
      {open && children}
    </section>
  );
}

// The site colors as numbered rows beside a sample page with the same
// numbers; hovering a row lights its parts.
const SITE_COLORS = [
  ["primary", "Primary", "Buttons, links, the selected menu item, and filled headers."],
  ["background", "Background", "The page behind everything."],
  ["text", "Text", "Headings and paragraphs."],
  ["secondary", "Secondary", "Details on cards: titles, date tiles, tags, and social icons.", "the primary color", "Use primary"],
  ["surface", "Card color", "Cards, and blocks with a Light background.", "a light tint", "Light tint"],
  ["on_primary", "Text on primary", "Words on primary and secondary colors: buttons, tags, date tiles, the selected team filter, and filled headers.", "white", "Use white"],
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
  const onPrimary = theme.on_primary || "#ffffff";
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
            const fallback = key === "secondary" ? theme.primary : key === "on_primary" ? "#ffffff" : defaultSurface(theme);
            return (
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
                  {optional && value && (
                    <button type="button" className="link-button" onClick={() => setTheme({ [key]: "" })}>
                      {resetText}
                    </button>
                  )}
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
              <span data-c="on_primary" style={{ color: onPrimary }}>
                DEC 16
              </span>
            </span>
            <span>
              <strong data-c="secondary" style={{ color: secondary }}>
                vs Eagles {n("secondary")}
              </strong>
              <small data-c="text">6:00 PM · Main Gym</small>
            </span>
          </div>
        </div>
      </div>
    </FoldBox>
  );
}

// The settings each tab's "Reset this tab" clears (the site title's size,
// stored with the header's, belongs to Text).
const TAB_KEYS = {
  colors: [
    "primary", "background", "text", "secondary", "surface", "on_primary", "fonts", "heading_font", "body_font",
    ...Object.keys(PAGE_BG_SETTINGS), "bg_image",
  ],
  header: [
    "nav", "header_style", "header_logo_size", "header_tagline", "header_custom", "header_bg", "header_text",
    "footer_contact", "footer_socials", "footer_bg", "footer_text", ...Object.keys(HEADER_SETTINGS).filter((k) => k !== "header_title_size"),
  ],
  blocks: Object.keys(LAYOUT_DEFAULTS),
  text: [...STYLE_VARS.map(([key]) => key), "header_title_size"],
};
const TAB_RESET_TEXT = {
  colors: "the six colors, the fonts, and the page background",
  header: "the header, menu, and footer",
  blocks: "the block layout defaults",
  text: "the site title, headings, text, links, buttons, tags, and team filter",
};

// Website Style's groups, as tabs: [key, tab label, full name].
const STYLE_GROUPS = [
  ["colors", "Colors", "Colors & fonts"],
  ["header", "Header", "Header & footer"],
  ["blocks", "Blocks", "Block layout"],
  ["text", "Text", "Text styles"],
];

// Website Style (Web Builder's second mode): site-wide look and settings
// beside the live preview. Drafts until Publish.
export default function WebsiteStyle({ site, theme, setTheme, updateSite }) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [group, setGroup] = useState("colors");
  // The Colors tab's boxes: Colors starts open, Fonts folded.
  const [openBoxes, setOpenBoxes] = useState(() => new Set(["colors"]));
  const toggleBox = (id) =>
    setOpenBoxes((was) => {
      const next = new Set(was);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  // "Start from a look" shows only for a site whose colors were never
  // changed, and again after "Reset all style settings"; using a look hides it.
  const [showLooks, setShowLooks] = useState(() => theme.primary === DEFAULT_THEME.primary && !theme.secondary);
  return (
    <div className="website-style-inner">
      <div className="dashboard-heading">
        <div>
          <h2>Website Style</h2>
          <p className="muted small">
            The look of every page, shown in the preview as you change it.
            Changes go live when you Publish.
          </p>
        </div>
      </div>

      <div className="tabs style-tabs" role="tablist" aria-label="Website Style">
        {STYLE_GROUPS.map(([key, label, full]) => (
          <button
            key={key}
            role="tab"
            id={`style-tab-${key}`}
            aria-controls="style-group"
            aria-selected={group === key}
            title={full}
            className={group === key ? "active" : ""}
            onClick={() => {
              setGroup(key);
              setConfirmReset(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="style-sections" role="tabpanel" id="style-group" aria-labelledby={`style-tab-${group}`}>
        {group === "colors" && (
          <>
            {showLooks && <ColorSchemes theme={theme} setTheme={setTheme} open onUsed={() => setShowLooks(false)} />}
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
        {group === "header" && <HeaderFooter site={site} theme={theme} setTheme={setTheme} />}
        {group === "blocks" && <BlockLayoutDefaults theme={theme} setTheme={setTheme} />}
        {group === "text" && <TextStyles theme={theme} setTheme={setTheme} />}
      </div>

      {/* "Reset this tab" on every tab; resetting everything only on Colors.
          confirmReset: "tab" or "all" while it asks. */}
      <div className="style-reset">
        {confirmReset ? (
          <>
            <span className="small">
              {confirmReset === "all"
                ? "Reset the colors, fonts, header and footer, block layout, and text styles to the defaults?"
                : `Reset ${TAB_RESET_TEXT[group]} to the defaults?`}{" "}
              (Not published until you Publish.)
            </span>
            <button
              className="btn btn-sm btn-danger-outline"
              onClick={() => {
                if (confirmReset === "all") {
                  updateSite({ theme: { ...DEFAULT_THEME } }, null);
                } else {
                  const defaults = resolveTheme({});
                  updateSite({ theme: { ...theme, ...Object.fromEntries(TAB_KEYS[group].map((k) => [k, defaults[k]])) } }, null);
                }
                if (confirmReset === "all" || group === "colors") setShowLooks(true);
                setConfirmReset(false);
              }}
            >
              Reset
            </button>
            <button className="btn btn-sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-sm" onClick={() => setConfirmReset("tab")}>
              Reset this tab
            </button>
            {group === "colors" && (
              <button className="btn btn-sm btn-ghost" onClick={() => setConfirmReset("all")}>
                Reset all style settings
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
