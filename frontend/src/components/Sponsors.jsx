import { useState } from "react";
import { api } from "../api.js";
import { money, toCents, toDollars } from "../registration.js";
import { sponsorActive } from "../render/render.js";
import { MAX_BENEFITS, MAX_LEVELS, MESSAGE_MAX, clubLevels, eventUsage, levelOf, levelStatus } from "../sponsors.js";
import { dateRange, formatDate, replaceIn, todayIso } from "./ClubSections.jsx";
import { Modal } from "./Modal.jsx";
import RecordSection from "./RecordSection.jsx";

// The Sponsors action: the club's levels (what each offers, at what price,
// and the limits the site enforces), then the sponsors by level.

// "Up to 3 events · message 300 characters", from a level's limits.
function limitsText(level) {
  const parts = [];
  if (Number.isInteger(level.event_limit)) parts.push(level.event_limit ? `${level.event_limit} event${level.event_limit === 1 ? "" : "s"}` : "No events");
  if (Number.isInteger(level.message_limit)) parts.push(level.message_limit ? `message up to ${level.message_limit} characters` : "no message");
  return parts.join(" · ");
}

// A level as the editor's draft: text boxes hold strings.
const toDraft = (level) => ({
  name: level.name || "",
  price: level.price_cents === undefined || level.price_cents === null ? "" : toDollars(level.price_cents) || "0",
  description: level.description || "",
  benefits: (level.benefits || []).join("\n"),
  event_limit: Number.isInteger(level.event_limit) ? String(level.event_limit) : "",
  message_limit: Number.isInteger(level.message_limit) ? String(level.message_limit) : "",
  start_date: level.start_date || "",
  end_date: level.end_date || "",
});

// "Jan 1 – Jun 30, 2027", "From Jan 1, 2027", "Until …", or "".
function whenText(start, end) {
  if (start && end) return dateRange(start, end);
  if (start) return `From ${formatDate(start)}`;
  if (end) return `Until ${formatDate(end)}`;
  return "";
}

// A draft back to what the sponsors Lambda takes; throws on bad input.
function fromDraft(draft) {
  const name = draft.name.trim();
  const level = { name };
  if (draft.price.trim()) level.price_cents = toCents(draft.price, `${name || "A level"}'s price`);
  if (draft.description.trim()) level.description = draft.description.trim();
  const benefits = draft.benefits.split("\n").map((b) => b.trim()).filter(Boolean);
  if (benefits.length > MAX_BENEFITS) throw new Error(`${name}: up to ${MAX_BENEFITS} benefits.`);
  if (benefits.length) level.benefits = benefits;
  for (const [field, label, top] of [
    ["event_limit", "sponsor events", 100],
    ["message_limit", "message length", MESSAGE_MAX],
  ]) {
    const text = draft[field].trim();
    if (!text) continue;
    if (!/^\d+$/.test(text) || Number(text) > top) throw new Error(`${name || "A level"}: ${label} must be a whole number from 0 to ${top}, or empty for no limit.`);
    level[field] = Number(text);
  }
  if (draft.start_date && draft.end_date && draft.end_date < draft.start_date) throw new Error(`${name || "A level"}: the end date can't be before the start date.`);
  if (draft.start_date) level.start_date = draft.start_date;
  if (draft.end_date) level.end_date = draft.end_date;
  return level;
}

function LevelsEditor({ club, setClub, initial, onClose }) {
  const [drafts, setDrafts] = useState(initial.map(toDraft));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inUse = (name) => (club.sponsors || []).filter((s) => s.tier === name).length;
  const update = (i, fields) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, ...fields } : d)));
  const move = (i, d) => {
    const next = [...drafts];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setDrafts(next);
  };

  async function save() {
    setBusy(true);
    setError("");
    try {
      const levels = drafts.filter((d) => d.name.trim()).map(fromDraft);
      const { sponsor_tiers, sponsor_levels } = await api.setSponsorLevels(club.site.site_id, levels);
      setClub((c) => ({ ...c, sponsor_tiers, sponsor_levels }));
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Sponsor levels"
      wide
      onClose={onClose}
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save levels"}
          </button>
        </>
      }
    >
      <p className="muted small">
        Top level first: Sponsors blocks list sponsors in this order. Price, description, and benefits are your club&apos;s record of what each level offers.
        The website enforces the two limits: how many sponsor events a sponsor at this level gets during its sponsorship, and how long its message may be.
        Leave a limit empty for none. Start and end dates say when the level is offered; sponsors put at a level take its dates, which you can still change
        per sponsor.
      </p>
      <ol className="level-editor">
        {drafts.map((d, i) => (
          <li key={i} className="level-editor-item">
            <div className="level-editor-head">
              <label className="level-editor-name">
                <span>Level name</span>
                <input value={d.name} maxLength={60} onChange={(e) => update(i, { name: e.target.value })} placeholder="e.g. Gold" />
              </label>
              <label>
                <span>Price per season ($)</span>
                <input value={d.price} inputMode="decimal" onChange={(e) => update(i, { price: e.target.value })} placeholder="e.g. 750" />
              </label>
              <label>
                <span>Sponsor events</span>
                <input value={d.event_limit} inputMode="numeric" onChange={(e) => update(i, { event_limit: e.target.value })} placeholder="No limit" />
              </label>
              <label>
                <span>Message length</span>
                <input value={d.message_limit} inputMode="numeric" onChange={(e) => update(i, { message_limit: e.target.value })} placeholder="No limit" />
              </label>
              <div className="level-editor-tools">
                <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button className="icon-btn" title="Move down" disabled={i === drafts.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button
                  className="icon-btn"
                  title={inUse(initial[i]?.name) ? "Sponsors at this level will show under Other sponsors" : "Remove"}
                  onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            </div>
            <div className="level-editor-dates">
              <label>
                <span>Starts</span>
                <input type="date" value={d.start_date} onChange={(e) => update(i, { start_date: e.target.value })} />
              </label>
              <label>
                <span>Ends</span>
                <input type="date" value={d.end_date} onChange={(e) => update(i, { end_date: e.target.value })} />
              </label>
              <span className="muted small">When this level is offered, e.g. a season. Sponsors added at this level get these dates. Empty: no limit.</span>
            </div>
            <div className="level-editor-body">
              <label>
                <span>What&apos;s offered</span>
                <textarea rows={2} maxLength={1000} value={d.description} onChange={(e) => update(i, { description: e.target.value })} placeholder="A sentence about this level" />
              </label>
              <label>
                <span>Benefits (one per line)</span>
                <textarea rows={3} value={d.benefits} onChange={(e) => update(i, { benefits: e.target.value })} placeholder={"Logo on the gym banner\n2 social media posts"} />
              </label>
            </div>
          </li>
        ))}
      </ol>
      <button
        className="btn btn-sm"
        disabled={drafts.length >= MAX_LEVELS}
        onClick={() => setDrafts([...drafts, toDraft({ name: "" })])}
      >
        + Level
      </button>
      <p className="muted small">Renaming a level doesn&apos;t move its sponsors: change their level after saving.</p>
    </Modal>
  );
}

function SponsorLevels({ club, setClub }) {
  const levels = clubLevels(club);
  // null = closed; else the levels the editor starts from.
  const [editing, setEditing] = useState(null);
  const count = (name) => (club.sponsors || []).filter((s) => s.tier === name).length;
  return (
    <div className="sponsor-levels">
      <div className="sponsor-levels-head">
        <div>
          <h3>Levels</h3>
          <p className="muted small">What each level offers and costs. Sponsors blocks list sponsors by level, top first.</p>
        </div>
        <div className="sponsor-levels-actions">
          <button className="btn btn-sm btn-primary" onClick={() => setEditing(levels)}>
            Edit levels
          </button>
        </div>
      </div>
      <div className="level-cards">
        {levels.map((level) => (
          <div key={level.name} className={levelStatus(level, todayIso()) ? "level-card level-card-off" : "level-card"}>
            <span className="level-card-head">
              <strong>{level.name}</strong>
              {level.price_cents !== undefined && <span className="level-price">{money(level.price_cents)}</span>}
            </span>
            {(level.start_date || level.end_date) && (
              <span className="small">
                {whenText(level.start_date, level.end_date)}
                {levelStatus(level, todayIso()) && <span className="tag tag-stale"> {levelStatus(level, todayIso())}</span>}
              </span>
            )}
            {level.description && <span className="small">{level.description}</span>}
            {level.benefits?.length > 0 && (
              <ul>
                {level.benefits.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
            <span className="muted small">
              {[limitsText(level), `${count(level.name)} sponsor${count(level.name) === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
            </span>
          </div>
        ))}
        {!levels.length && <p className="muted small">No levels yet. Use Edit levels to add some.</p>}
      </div>
      {editing && <LevelsEditor club={club} setClub={setClub} initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// Searchable table by level then order; click to edit, drag ☰ to reorder
// within a level.
export function SponsorsSection({ club, setClub }) {
  const tiers = clubLevels(club).map((l) => l.name);
  const [query, setQuery] = useState("");
  const rank = (s) => (tiers.includes(s.tier) ? tiers.indexOf(s.tier) : tiers.length);
  const sorted = [...(club.sponsors || [])].sort(
    (a, b) => rank(a) - rank(b) || (a.order || 0) - (b.order || 0) || (a.name || "").localeCompare(b.name || "")
  );
  const q = query.trim().toLowerCase();
  const shown = q ? sorted.filter((s) => [s.name, s.kind, s.tier, s.website, s.message].some((v) => (v || "").toLowerCase().includes(q))) : sorted;
  const siteId = club.site.site_id;
  const save = async (sponsor, body) => {
    const saved = await api.updateSponsor(siteId, sponsor.sponsor_id, body);
    setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
  };

  // Dropped on `target`: takes its place. Only the moved sponsor's order
  // changes (between its neighbours), unless they're too close and the tier
  // is renumbered.
  async function move(dragged, target) {
    const tier = sorted.filter((s) => rank(s) === rank(dragged) && s !== dragged);
    const at = tier.indexOf(target) + (sorted.indexOf(dragged) < sorted.indexOf(target) ? 1 : 0);
    const before = tier[at - 1]?.order;
    const after = tier[at]?.order;
    let order;
    if (before === undefined && after === undefined) return;
    if (before === undefined) order = after - 1000;
    else if (after === undefined) order = before + 1000;
    else if (after - before >= 2) order = Math.floor((before + after) / 2);
    if (order !== undefined) return save(dragged, { order });
    const next = [...tier.slice(0, at), dragged, ...tier.slice(at)];
    for (const [i, s] of next.entries()) {
      if (s.order !== (i + 1) * 1000) await save(s, { order: (i + 1) * 1000 });
    }
  }

  // " Level dates: Jan 1 – Jun 30, 2027." for the date fields' hints.
  const levelHint = (tier) => {
    const level = levelOf(club, tier);
    const when = level ? whenText(level.start_date, level.end_date) : "";
    return when ? ` ${level.name} level dates: ${when}.` : "";
  };

  // The message box's limit and hint follow the level picked in the form.
  const messageLimit = (tier) => {
    const limit = levelOf(club, tier)?.message_limit;
    return Number.isInteger(limit) ? limit : MESSAGE_MAX;
  };

  return (
    <>
      <SponsorLevels club={club} setClub={setClub} />
      <RecordSection
        title="Sponsors"
        intro="Businesses and families supporting the club, listed by level. Add a Sponsors block to a page to show them by level, or one at a time as a Spotlight; changes go live on their own. Sponsor events are added under Edit Content › Events."
        toolbar={
          <>
            <input type="search" className="access-search" placeholder="Search sponsors" aria-label="Search sponsors" value={query} onChange={(e) => setQuery(e.target.value)} />
            <span className="muted small">
              {q ? `${shown.length} of ${sorted.length}` : sorted.length} sponsor{sorted.length === 1 ? "" : "s"}
              {!q && sorted.length > 1 ? " · Drag ☰ to reorder within a level · click a row to edit" : ""}
            </span>
          </>
        }
        items={shown}
        rowKey={(s) => s.sponsor_id}
        rowOpens
        // Reordering is within a level, and not while a search hides rows.
        canMove={q ? () => false : (dragged, target) => rank(dragged) === rank(target)}
        onMove={q ? undefined : move}
        columns={[
          {
            label: "Sponsor",
            render: (s) => (
              <span className="sponsor-cell">
                {s.logo && <img src={s.logo} alt="" />}
                <span>
                  <strong>{s.name}</strong>
                  {s.message && <span className="sponsor-cell-message muted small">{s.message}</span>}
                </span>
              </span>
            ),
          },
          {
            label: "Level",
            render: (s) => (tiers.includes(s.tier) ? <span className="tag">{s.tier}</span> : <span className="muted">{s.tier || "—"} (not a level)</span>),
          },
          { label: "Events", render: (s) => eventUsage(club, s) || <span className="muted">—</span> },
          {
            // When it shows on the website (start and end dates, either optional).
            label: "Dates",
            render: (s) => {
              const today = todayIso();
              const when = whenText(s.start_date, s.end_date) || "Always";
              const status = sponsorActive(s, today) ? "" : s.end_date && s.end_date < today ? "Ended" : "Not started";
              return (
                <span>
                  {when}
                  {status && <span className="tag tag-stale"> {status}</span>}
                </span>
              );
            },
          },
          { label: "Website", render: (s) => (s.website ? <a href={s.website} target="_blank" rel="noreferrer">{s.website.replace(/^https?:\/\//, "")}</a> : "—") },
        ]}
        fields={(sponsor, values) => {
          const limit = messageLimit(values?.tier ?? sponsor?.tier);
          const length = (values?.message || "").trim().length;
          return [
            { name: "name", label: "Sponsor name", type: "text", half: true },
            {
              name: "tier",
              label: "Level",
              type: "select",
              options: [
                ...clubLevels(club).map((l) => {
                  const status = levelStatus(l, todayIso());
                  return [l.name, status ? `${l.name} (${status.toLowerCase()})` : l.name];
                }),
                ...(sponsor?.tier && !tiers.includes(sponsor.tier) ? [[sponsor.tier, `${sponsor.tier} (not a level)`]] : []),
              ],
              half: true,
              hint: "Picking a level fills in its start and end dates, unless this sponsor's dates were changed by hand.",
            },
            { name: "kind", label: "Business", type: "text", placeholder: "e.g. Orthodontics · Thousand Oaks" },
            { name: "website", label: "Website", type: "url", placeholder: "https://…" },
            {
              name: "message",
              label: `Message (${length} of ${limit} characters${length > limit ? ": too long for this level" : ""})`,
              type: "textarea",
              rows: 3,
              placeholder: limit ? "e.g. Proud to support our players. Show your team shirt for 10% off!" : "This level doesn't include a message.",
              hint: "Shown on the sponsor's card in Sponsors blocks (plain text; a blank line starts a new paragraph). The limit comes from the level.",
            },
            { name: "start_date", label: "Start date", type: "date", half: true, hint: `Shows on the website from this day. Empty: right away.${levelHint(values?.tier ?? sponsor?.tier)}` },
            { name: "end_date", label: "End date", type: "date", half: true, hint: `Last day it shows. Empty: until removed.${levelHint(values?.tier ?? sponsor?.tier)}` },
            { name: "logo", label: "Logo", type: "image" },
          ];
        }}
        newRecord={{
          name: "",
          tier: tiers[0] || "",
          kind: "",
          website: "",
          message: "",
          start_date: levelOf(club, tiers[0])?.start_date || "",
          end_date: levelOf(club, tiers[0])?.end_date || "",
          logo: "",
        }}
        // A new level brings its dates, unless the sponsor's were set by
        // hand (anything but empty or the old level's dates).
        adjustValues={(next, previous) => {
          if (next.tier === previous.tier) return next;
          const from = levelOf(club, previous.tier) || {};
          const to = levelOf(club, next.tier) || {};
          const untouched = (field) => !previous[field] || previous[field] === (from[field] || "");
          if (!untouched("start_date") || !untouched("end_date")) return next;
          return { ...next, start_date: to.start_date || "", end_date: to.end_date || "" };
        }}
        addLabel="Sponsor"
        emptyText="No sponsors yet. Add a sponsor and Sponsors blocks on the website show them."
        deleteMessage={(s) => `“${s.name}” will be removed from the website.`}
        onSave={async (values, sponsor) => {
          const { name, tier, kind, website, logo, message = "", start_date, end_date } = values;
          const body = { name, tier, kind, website, logo, message, start_date: start_date || "", end_date: end_date || "" };
          const saved = sponsor ? await api.updateSponsor(siteId, sponsor.sponsor_id, body) : await api.createSponsor(siteId, body);
          setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
        }}
        onDelete={async (sponsor) => {
          await api.deleteSponsor(siteId, sponsor.sponsor_id);
          setClub((c) => ({ ...c, sponsors: c.sponsors.filter((s) => s.sponsor_id !== sponsor.sponsor_id) }));
        }}
      />
    </>
  );
}
