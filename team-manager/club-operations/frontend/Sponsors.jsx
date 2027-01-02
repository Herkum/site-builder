// COPY of frontend/src/components/Sponsors.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import {
  MAX_BENEFITS, MAX_LEVELS, MAX_SPONSOR_MESSAGE, api, clubLevels, dateRange, eventUsage, formatDate,
  levelLabel, levelOf, levelStatus, money, replaceIn, toCents, toDollars, todayIso, withLevelDates,
} from "../../../frontend/src/common.js";
import { BandTabs, IconButton, IconTile, RecordSection, some } from "../../../frontend/src/components/ui.js";
import { sponsorActive } from "../../web-builder/frontend/render/render.js";

const DIGITS_RE = /^\d+$/;
const HTTP_PREFIX_RE = /^https?:\/\//;

// The Sponsors action, two tabs: the sponsors by level, and the levels (what
// each offers, at what price, and the limits the site enforces).

// A level's limit in its column: "3", "None", or "No limit".
const limitText = (limit) => (Number.isInteger(limit) ? limit || "None" : "No limit");

// Benefits for the Levels table: without the ones its Events and Message
// columns say already ("2 sponsored events", "Your message (up to 500
// characters)"). The website and the form have them all.
const IN_COLUMNS = /\bsponsor(ed)? events?\b|\byour message\b|\bcharacters\b/i;
const tableBenefits = (level) => (level.benefits || []).filter((b) => !IN_COLUMNS.test(b));

// A level as the editor's draft: text boxes hold strings.
const toDraft = (level) => ({
  name: level.name || "",
  period: level.period || "",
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
  if (draft.period.trim()) level.period = draft.period.trim();
  if (draft.price.trim()) level.price_cents = toCents(draft.price, `${name || "A level"}'s price`);
  if (draft.description.trim()) level.description = draft.description.trim();
  const benefits = draft.benefits.split("\n").map((b) => b.trim()).filter(Boolean);
  if (benefits.length > MAX_BENEFITS) throw new Error(`${name}: up to ${MAX_BENEFITS} benefits.`);
  if (benefits.length) level.benefits = benefits;
  for (const [field, label, top] of [
    ["event_limit", "sponsor events", 100],
    ["message_limit", "message length", MAX_SPONSOR_MESSAGE],
  ]) {
    const text = draft[field].trim();
    if (!text) continue;
    if (!DIGITS_RE.test(text) || Number(text) > top) throw new Error(`${name || "A level"}: ${label} must be a whole number from 0 to ${top}, or empty for no limit.`);
    level[field] = Number(text);
  }
  if (draft.start_date && draft.end_date && draft.end_date < draft.start_date) throw new Error(`${name || "A level"}: the end date can't be before the start date.`);
  if (draft.start_date) level.start_date = draft.start_date;
  if (draft.end_date) level.end_date = draft.end_date;
  return level;
}

// The same day a year on, for next season's copy of a level ("" stays "").
function nextYear(iso) {
  if (!iso) return "";
  const day = iso.slice(5) === "02-29" ? "02-28" : iso.slice(5);
  return `${Number(iso.slice(0, 4)) + 1}-${day}`;
}

const DATE_COLUMNS = (startsLater, today) => [
  {
    label: "Starts",
    named: true,
    render: (x) => (
      <>
        <span className="one-line">{x.start_date ? formatDate(x.start_date) : "—"}</span> {x.start_date > today && <span className="pill pill-warn">{startsLater}</span>}
      </>
    ),
  },
  {
    label: "Ends",
    named: true,
    render: (x) => (
      <>
        <span className="one-line">{x.end_date ? formatDate(x.end_date) : "—"}</span> {x.end_date && x.end_date < today && <span className="pill">Ended</span>}
      </>
    ),
  },
];

// The Levels tab: top level first; drag to reorder. The API takes the whole
// list each time.
function LevelsList({ club, setClub, tabs }) {
  const levels = clubLevels(club);
  const [moveError, setMoveError] = useState("");
  const items = levels.map((level) => ({ ...toDraft(level), level }));
  const inUse = (level) => (club.sponsors || []).filter((s) => levelOf(club, s)?.level_id === level.level_id).length;
  // `sponsors`: the ones that followed their level's new name or dates.
  async function save(next) {
    const { sponsor_tiers, sponsor_levels, sponsors: moved = [] } = await api.setSponsorLevels(club.site.site_id, next);
    // A backend from before timeframes drops a second level of the same name.
    const dropped = sponsor_levels.length < next.length;
    setClub((c) => ({ ...c, sponsor_tiers, sponsor_levels, sponsors: moved.reduce((all, s) => replaceIn(all, "sponsor_id", s), c.sponsors || []) }));
    if (dropped) throw new Error("The backend needs the latest deploy before a level name can be used twice, so this one wasn't saved.");
  }
  return (
    <RecordSection
      title="Levels"
      intro="What each level offers and costs, and the dates it covers. A sponsor stops showing after its end date. To sell next season ahead of time, copy a level and give the copy its own dates. Sponsors blocks list sponsors in this order, top level first; drag ☰ to reorder. Price, description, and benefits are your club's record. The website enforces the two limits."
      band={{ site: club.site, note: `${some(levels.length, "level")}, top level first.`, below: tabs }}
      listTitle="Sponsor levels"
      items={items}
      rowKey={(d) => d.level.level_id}
      rowOpens
      canMove={() => true}
      onMove={(dragged, target) => {
        const next = levels.filter((l) => l !== dragged.level);
        next.splice(levels.indexOf(target.level), 0, dragged.level);
        return save(next);
      }}
      columns={[
        {
          label: "Level",
          lead: true,
          render: (d) => (
            <>
              <strong>{d.name}</strong>
              {d.period ? <span className="level-period">{d.period}</span> : null}
              {d.description ? <span className="game-notes level-description">{d.description}</span> : null}
              {tableBenefits(d.level).length > 0 && (
                <ul className="game-notes level-benefits">
                  {tableBenefits(d.level).map((b, i) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
                      key={i}>{b}</li>
                  ))}
                </ul>
              )}
            </>
          ),
        },
        { label: "Price", named: true, render: ({ level }) => (level.price_cents === undefined ? "—" : money(level.price_cents)) },
        ...DATE_COLUMNS("Upcoming", todayIso()),
        { label: "Events", named: true, render: ({ level }) => <span className="one-line">{limitText(level.event_limit)}</span> },
        {
          label: "Message",
          named: "Message (characters)",
          hint: "The longest message a sponsor at this level may have, in characters.",
          render: ({ level }) => <span className="one-line">{limitText(level.message_limit)}</span>,
        },
        { label: "Sponsors", named: true, render: (d) => inUse(d.level) },
      ]}
      fields={() => [
        {
          name: "name",
          label: "Level name",
          type: "text",
          placeholder: "e.g. Gold",
          half: true,
          hint: "Its sponsors move to a new name with it. A block set to show only some levels needs the new one ticked in the Web Builder.",
        },
        {
          name: "period",
          label: "Timeframe",
          type: "text",
          placeholder: "e.g. 2026–27 season",
          half: true,
          hint: "Tells customers which dates they're buying. Use the same level name twice, each with its own timeframe, to sell the next one ahead.",
        },
        { name: "start_date", label: "Starts", type: "date", half: true, hint: "Its sponsors show on the website from this day. Empty: right away." },
        { name: "end_date", label: "Ends", type: "date", half: true, hint: "The last day. After it, its sponsors stop showing and it's no longer offered on the website. Empty: no end." },
        { name: "price", label: "Price ($)", type: "text", placeholder: "e.g. 750" },
        { name: "event_limit", label: "Sponsor events", type: "number", min: 0, placeholder: "No limit", half: true, hint: "How many sponsor events a sponsor at this level gets during its sponsorship." },
        { name: "message_limit", label: "Message length", type: "number", min: 0, placeholder: "No limit", half: true, hint: "How many characters a sponsor's message may be." },
        { name: "description", label: "What's offered", type: "textarea", rows: 2, placeholder: "A sentence about this level" },
        { name: "benefits", label: "Benefits (one per line)", type: "textarea", rows: 4, placeholder: "Logo on the gym banner\n2 social media posts" },
      ]}
      newRecord={toDraft({})}
      addLabel="Level"
      duplicate={{
        label: "Copy for another timeframe",
        values: (d) => ({ ...toDraft(d.level), period: "", start_date: nextYear(d.start_date), end_date: nextYear(d.end_date), after: d.level.level_id }),
      }}
      emptyText="No levels yet."
      canAdd={levels.length < MAX_LEVELS}
      rowActions={({ level }) => {
        const at = levels.indexOf(level);
        const to = (place) => {
          const next = levels.filter((l) => l !== level);
          next.splice(place, 0, level);
          setMoveError("");
          save(next).catch((e) => setMoveError(e.message));
        };
        // Phones only, where rows can't be dragged.
        return (
          <>
            <IconButton icon="chevron" className="touch-move up" label="Move up" disabled={at === 0} onClick={() => to(at - 1)} />
            <IconButton icon="chevron" className="touch-move" label="Move down" disabled={at === levels.length - 1} onClick={() => to(at + 1)} />
          </>
        );
      }}
      footer={moveError && <p className="error-text">{moveError}</p>}
      deleteMessage={(d) =>
        inUse(d.level)
          ? `“${levelLabel(d.level)}” has ${some(inUse(d.level), "sponsor")}. They keep its dates until you give them another level.`
          : `“${levelLabel(d.level)}” will be removed.`
      }
      onSave={(values, record) => {
        const level = fromDraft(values);
        if (!level.name) throw new Error("Give the level a name.");
        const key = (l) => JSON.stringify([l.name.toLowerCase(), (l.period || "").toLowerCase(), l.start_date || "", l.end_date || ""]);
        if (levels.some((l) => l.level_id !== record?.level.level_id && key(l) === key(level)))
          throw new Error(`There's already a ${level.name} level for this timeframe. Give this one other dates or another timeframe.`);
        if (record) return save(levels.map((l) => (l.level_id === record.level.level_id ? { ...level, level_id: l.level_id } : l)));
        const at = levels.findIndex((l) => l.level_id === values.after);
        return save(at < 0 ? [...levels, level] : [...levels.slice(0, at + 1), level, ...levels.slice(at + 1)]);
      }}
      onDelete={(record) => save(levels.filter((l) => l.level_id !== record.level.level_id))}
    />
  );
}

// Sponsors and their levels, a tab each.
export function SponsorsSection(props) {
  const { club } = props;
  const [view, setView] = useState("sponsors");
  const tabs = (
    <BandTabs
      label="Sponsors and levels"
      tabs={[["sponsors", "Sponsors", "star", (club.sponsors || []).length], ["levels", "Levels", "shield", clubLevels(club).length]]}
      value={view}
      onChange={setView}
    />
  );
  return view === "levels" ? <LevelsList {...props} tabs={tabs} /> : <SponsorsList {...props} tabs={tabs} />;
}

// Dropped on `target`: takes its place. Only the moved sponsor's order
// changes (between its neighbours), unless they're too close and the tier
// is renumbered.
async function moveSponsor(sorted, rank, save, dragged, target) {
  const tier = sorted.filter((s) => rank(s) === rank(dragged) && s !== dragged);
  const at = tier.indexOf(target) + (sorted.indexOf(dragged) < sorted.indexOf(target) ? 1 : 0);
  const before = tier[at - 1]?.order;
  const after = tier[at]?.order;
  let order;
  if (before === undefined && after === undefined) return;
  if (before === undefined) order = after - 1000;
  else if (after === undefined) order = before + 1000;
  else if (after - before >= 2) order = Math.floor((before + after) / 2);
  if (order !== undefined) {
    await save(dragged, { order });
    return;
  }
  const next = [...tier.slice(0, at), dragged, ...tier.slice(at)];
  for (const [i, s] of next.entries()) {
    if (s.order !== (i + 1) * 1000) await save(s, { order: (i + 1) * 1000 });
  }
}

function sponsorColumns(club) {
  return [
    {
      label: "Sponsor",
      lead: true,
      render: (s) => (
        <span className="sponsor-cell">
          {s.logo ? <img className="home-list-media home-list-logo" src={s.logo} alt="" /> : <IconTile icon="star" />}
          <span>
            <strong>{s.name}</strong>
            {s.owner_email ? <span className={`pill${s.approval === "pending" ? " pill-warn" : ""}`}>{s.approval === "pending" ? "Bought online: waiting for approval (Tasks)" : "Bought online"}</span> : null}
            {s.message ? <span className="home-list-clip">{s.message}</span> : null}
          </span>
        </span>
      ),
    },
    ...DATE_COLUMNS("Not started", todayIso()),
    { label: "Events", named: true, render: (s) => eventUsage(club, s) || "—" },
    { label: "Website", render: (s) => (s.website ? <a href={s.website} target="_blank" rel="noreferrer">{s.website.replace(HTTP_PREFIX_RE, "")}</a> : "—") },
  ];
}

// ": <its dates>" for a level that has them.
function levelWhen(level) {
  const when = level && whenText(level.start_date, level.end_date);
  return when ? `: ${when}` : "";
}

// The Level choices: each level (with "upcoming" or "ended"), and the
// sponsor's old tier when it isn't a level any more.
function levelChoices(levels, today, sponsor) {
  return [
    ...levels.map((l) => {
      const status = levelStatus(l, today);
      return [l.level_id, status ? `${levelLabel(l)} (${status.toLowerCase()})` : levelLabel(l)];
    }),
    ...((sponsor && !sponsor.level) || !levels.length ? [["", sponsor?.tier ? `${sponsor.tier} (not a level)` : "No level"]] : []),
  ];
}

// The sponsor form; the message's limit follows the level picked.
function sponsorFields(levels, today, byId, messageLimit) {
  return (sponsor, values) => {
    const limit = messageLimit(values?.level);
    const length = (values?.message || "").trim().length;
    return [
      { name: "name", label: "Sponsor name", type: "text" },
      {
        name: "level",
        label: "Level",
        type: "select",
        options: levelChoices(levels, today, sponsor),
        hint: `The sponsor shows on the website for its level's dates${levelWhen(byId(values?.level))}.`,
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
      ...(sponsor?.own_dates && values?.level === sponsor.level
        ? [{ name: "own_dates", type: "checkbox", text: `Keep the dates it had before: ${whenText(sponsor.start_date, sponsor.end_date)}`, hint: "From before dates moved to the levels. Without them it shows for as long as its level does." }]
        : []),
      { name: "logo", label: "Logo", type: "image", whole: true },
    ];
  };
}

// Searchable table by level then order; click to edit, drag ☰ to reorder
// within a level.
function SponsorsList({ club, setClub, tabs }) {
  const levels = clubLevels(club);
  const today = todayIso();
  // Where a new sponsor starts: a level that's on now, else the next one.
  const first = levels.find((l) => !levelStatus(l, today)) || levels.find((l) => levelStatus(l, today) === "Upcoming") || levels[0];
  const [query, setQuery] = useState("");
  const levelId = (s) => levelOf(club, s)?.level_id || "";
  const rank = (s) => (levelId(s) ? levels.findIndex((l) => l.level_id === levelId(s)) : levels.length);
  // With the dates it shows (its level's) and, for the form, `level`: its
  // level's id, or "" for a level that's gone. `own_dates`: it still has dates
  // of its own from before, that shorten its level's.
  const sorted = withLevelDates(club, club.sponsors).map((s) => {
    const level = levelOf(club, s);
    return { ...s, level: level?.level_id || "", own_dates: s.start_date !== (level?.start_date || "") || s.end_date !== (level?.end_date || "") };
  }).sort(
    (a, b) => rank(a) - rank(b) || (a.order || 0) - (b.order || 0) || (a.name || "").localeCompare(b.name || "")
  );
  const q = query.trim().toLowerCase();
  const shown = q ? sorted.filter((s) => [s.name, s.kind, s.tier, s.website, s.message].some((v) => (v || "").toLowerCase().includes(q))) : sorted;
  const siteId = club.site.site_id;
  const save = async (sponsor, body) => {
    const saved = await api.updateSponsor(siteId, sponsor.sponsor_id, body);
    setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
  };

  const move = (dragged, target) => moveSponsor(sorted, rank, save, dragged, target);

  const byId = (id) => levels.find((l) => l.level_id === id);
  // The message box's limit and hint follow the level picked in the form.
  const messageLimit = (id) => {
    const limit = byId(id)?.message_limit;
    return Number.isInteger(limit) ? limit : MAX_SPONSOR_MESSAGE;
  };

  return (
      <RecordSection
        title="Sponsors"
        intro="Businesses and families supporting the club, listed by level. Each shows on the website for its level's dates. Add a Sponsors block to a page to show them by level, or one at a time as a Spotlight; changes go live on their own. Sponsor events are added under Content › Events. Drag ☰ to reorder within a level; click a row to edit."
        toolbar={
          <>
            <input type="search" placeholder="Search sponsors" aria-label="Search sponsors" value={query} onChange={(e) => setQuery(e.target.value)} />
            {q && <span className="muted small">{shown.length} of {some(sorted.length, "sponsor")}</span>}
          </>
        }
        band={{
          site: club.site,
          note: `${some(sorted.length, "sponsor")}, ${sorted.filter((s) => sponsorActive(s, todayIso())).length} showing on the website now.`,
          below: tabs,
        }}
        listTitle="Sponsors by level"
        groupBy={(s) => (levelId(s) ? levelLabel(levelOf(club, s)) : `${s.tier || "No level"} (not a level)`)}
        items={shown}
        rowKey={(s) => s.sponsor_id}
        rowOpens
        // Reordering is within a level, and not while a search hides rows.
        canMove={q ? () => false : (dragged, target) => rank(dragged) === rank(target)}
        onMove={q ? undefined : move}
        columns={sponsorColumns(club)}
        fields={sponsorFields(levels, today, byId, messageLimit)}
        newRecord={{
          name: "",
          level: first?.level_id || "",
          kind: "",
          website: "",
          message: "",
          logo: "",
        }}
        addLabel="Sponsor"
        duplicate={{
          label: "Copy for another timeframe",
          // At the next timeframe of its level, when there is one.
          values: (s) => {
            const now = levelOf(club, s);
            const next =
              levels
                .filter((l) => now && l.name === now.name && (l.start_date || "") > (now.start_date || ""))
                .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || now;
            const { name, kind = "", website = "", message = "", logo = "" } = s;
            return { name, level: next?.level_id || "", kind, website, message, logo };
          },
        }}
        emptyText="No sponsors yet. Add a sponsor and Sponsors blocks on the website show them."
        deleteMessage={(s) => `“${s.name}” will be removed from the website.`}
        onSave={async (values, sponsor) => {
          const { name, level, kind, website, logo, message = "", own_dates } = values;
          const body = { name, ...(level ? { level_id: level, tier: byId(level)?.name || "" } : {}), kind, website, logo, message, ...(sponsor?.own_dates && !own_dates ? { start_date: "", end_date: "" } : {}) };
          const saved = sponsor ? await api.updateSponsor(siteId, sponsor.sponsor_id, body) : await api.createSponsor(siteId, body);
          setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
        }}
        onDelete={async (sponsor) => {
          await api.deleteSponsor(siteId, sponsor.sponsor_id);
          setClub((c) => ({ ...c, sponsors: c.sponsors.filter((s) => s.sponsor_id !== sponsor.sponsor_id) }));
        }}
      />
  );
}
