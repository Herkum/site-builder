import { bandColors } from "../common.js";
import { Icon } from "./Icons.jsx";
import { InfoTip } from "./InfoTip.jsx";

// Home's look for a club screen (Content, Sponsors): the band in the
// club's color, then white boxes (`home-needs`) as wide as it.

// The band: the screen's name, a line on how things stand (`note`; `tip`
// explains the screen; no title, no heading), its actions, and what's below (tabs, sponsor levels).
export function SectionBand({ site, title, note, tip, actions, children }) {
  return (
    <section className="home-band" style={bandColors(site.theme?.primary)}>
      <div className="home-inner">
        {title ? <div className="home-band-head">
          <div className="home-title">
            <h1>{title}</h1>
            {note || tip ? <div className="band-note">
                {note} {tip ? <InfoTip>{tip}</InfoTip> : null}
              </div> : null}
          </div>
          {actions ? <div className="home-band-actions">{actions}</div> : null}
        </div> : null}
        {children}
      </div>
    </section>
  );
}

// The band's tabs: [key, label, icon, count].
export function BandTabs({ label, tabs, value, onChange }) {
  if (tabs.length < 2) return null;
  // Each view draws its own copy of the tabs, so the focus goes to the new one's.
  function pick(key) {
    onChange(key);
    requestAnimationFrame(() => [...document.querySelectorAll('.band-tabs [aria-selected="true"]')].find((tab) => tab.offsetParent)?.focus());
  }
  return (
    <div className="band-tabs" role="tablist" aria-label={label}>
      {tabs.map(([key, name, icon, count]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => pick(key)}>
          <Icon name={icon} size={20} />
          <strong>{name}</strong>
          {count !== null && count !== undefined && <span className="band-tab-count">{count}</span>}
        </button>
      ))}
    </div>
  );
}

// "3 games", "1 game".
export const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
