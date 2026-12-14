import { useState } from "react";
import { DEFAULT_THEME } from "../../render/render.js";
import { TipLabel } from "../InfoTip.jsx";
import { BlockLayoutDefaults, ColorSchemes, ContrastWarning, FontPickers, HeaderFooter, TextStyles, contrastProblems, defaultSurface } from "../WebsiteStyleSections.jsx";

function ColorField({ label, value, onChange }) {
  return (
    <label className="field color-field">
      <span>{label}</span>
      <div>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <code>{value}</code>
      </div>
    </label>
  );
}

// One of the optional colors: unset ("") it shows what it falls back to,
// and once set it can go back to that.
function OptionalColorField({ label, hint, value, fallback, fallbackLabel, onChange }) {
  return (
    <div className="field color-field">
      <TipLabel hint={hint}>{label}</TipLabel>
      <div>
        <input type="color" value={value || fallback} aria-label={label} onChange={(e) => onChange(e.target.value)} />
        {value ? (
          <>
            <code>{value}</code>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange("")}>
              Use {fallbackLabel}
            </button>
          </>
        ) : (
          <span className="muted small">Not set: uses {fallbackLabel}</span>
        )}
      </div>
    </div>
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
            <section className="style-section stack">
              <h2>Your colors &amp; fonts</h2>
              <ColorField
                label="Accent color"
                value={theme.primary}
                onChange={(v) => setTheme({ primary: v })}
              />
              <ColorField
                label="Background"
                value={theme.background}
                onChange={(v) => setTheme({ background: v })}
              />
              <ColorField
                label="Text"
                value={theme.text}
                onChange={(v) => setTheme({ text: v })}
              />
              <ContrastWarning theme={theme} tab="colors" />
              <OptionalColorField
                label="Secondary color"
                hint="For the details on cards: titles, numbers, tags, game date tiles, calendar marks, and the social media icons. Headings, links, and buttons can use it too (Text styles)."
                value={theme.secondary}
                fallback={theme.primary}
                fallbackLabel="the accent color"
                onChange={(v) => setTheme({ secondary: v })}
              />
              <OptionalColorField
                label="Card color"
                hint="The background of cards (news, games, staff, players, features, contact) and of blocks with a Light background."
                value={theme.surface}
                fallback={defaultSurface(theme)}
                fallbackLabel="a light tint"
                onChange={(v) => setTheme({ surface: v })}
              />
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
