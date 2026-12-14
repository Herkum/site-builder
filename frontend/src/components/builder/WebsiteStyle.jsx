import { useState } from "react";
import { ColorInput } from "../Fields.jsx";
import { DEFAULT_THEME } from "../../render/render.js";
import { BlockLayoutDefaults, ColorSchemes, ContrastWarning, FontPickers, HeaderFooter, TextStyles, contrastProblems, defaultSurface } from "../WebsiteStyleSections.jsx";

// The site's five colors, each a numbered row saying where it's used, beside
// a small sample page with the same numbers on what each one colors.
// Hovering or focusing a row lights up its parts of the sample.
const SITE_COLORS = [
  ["primary", "Primary", "Buttons, links, the selected menu item, and filled headers."],
  ["background", "Background", "The page behind everything."],
  ["text", "Text", "Headings and paragraphs."],
  ["secondary", "Secondary", "Details on cards: titles, date tiles, tags, and social icons.", "the primary color"],
  ["surface", "Card color", "Cards, and blocks with a Light background.", "a light tint"],
  ["on_primary", "Text on primary", "Words on primary and secondary colors: buttons, tags, date tiles, the selected team filter, and filled headers.", "white"],
];

function SiteColors({ theme, setTheme }) {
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
    <section className="style-section stack">
      <h2>Colors</h2>
      <p className="muted small">
        Six colors make up the site. Headings, links, buttons, the header, and tags can each use another one in Text and Header.
      </p>
      <div className="site-colors">
        <div className="site-color-rows">
          {SITE_COLORS.map(([key, label, use, fallbackLabel]) => {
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
                  <strong>{label}</strong>
                  <small>
                    {use}
                    {optional && !value ? ` Not set: uses ${fallbackLabel}.` : ""}
                  </small>
                  {/* Under the description, so the row keeps its shape. */}
                  {optional && value && (
                    <button type="button" className="link-button" onClick={() => setTheme({ [key]: "" })}>
                      Use {fallbackLabel} instead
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
      <ContrastWarning theme={theme} tab="colors" />
    </section>
  );
}

// Website Style (Web Builder's second mode): the site's default look and
// other site-wide settings, in a side panel beside the live preview, so each
// change shows on the real pages. Drafts like page edits: they go live on
// Publish.
// Website Style's groups, as tabs: [key, tab label, full name].
const STYLE_GROUPS = [
  ["colors", "Colors", "Colors & fonts"],
  ["header", "Header", "Header & footer"],
  ["blocks", "Blocks", "Block layout"],
  ["text", "Text", "Text styles"],
];

export default function WebsiteStyle({ site, theme, setTheme, updateSite }) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [group, setGroup] = useState("colors");
  // Tabs with a hard-to-read pair turn red.
  const problems = new Set(contrastProblems(theme).map((p) => p.tab));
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
            title={problems.has(key) ? `${full}: some text is hard to read` : full}
            className={[group === key ? "active" : "", problems.has(key) ? "has-problem" : ""].join(" ").trim()}
            onClick={() => setGroup(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="style-sections" role="tabpanel" id="style-group" aria-labelledby={`style-tab-${group}`}>
        {group === "colors" && (
          <>
            <ColorSchemes theme={theme} setTheme={setTheme} />
            <SiteColors theme={theme} setTheme={setTheme} />
            <section className="style-section stack">
              <h2>Fonts</h2>
              <p className="muted small">
                The site's two fonts. The site title and each heading use the heading font unless you pick another for them in Text.
              </p>
              <FontPickers theme={theme} setTheme={setTheme} />
            </section>
          </>
        )}
        {group === "header" && <HeaderFooter site={site} theme={theme} setTheme={setTheme} />}
        {group === "blocks" && <BlockLayoutDefaults theme={theme} setTheme={setTheme} />}
        {group === "text" && <TextStyles theme={theme} setTheme={setTheme} />}
      </div>

      <div className="style-reset">
        {confirmReset ? (
          <>
            <span className="small">
              Reset the colors, fonts, header and footer, block layout, and text styles to the defaults? (Not published until you
              Publish.)
            </span>
            <button
              className="btn btn-sm btn-danger-outline"
              onClick={() => {
                updateSite({ theme: { ...DEFAULT_THEME } }, null);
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
          <button className="btn btn-sm" onClick={() => setConfirmReset(true)}>
            Reset all style settings
          </button>
        )}
      </div>
    </div>
  );
}
