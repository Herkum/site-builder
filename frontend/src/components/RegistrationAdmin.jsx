import { useState } from "react";
import { api } from "../api.js";
import { STATUSES, overrideDollars, personName, priceText, statusClass, statusLabel, toCents, toDollars } from "../registration.js";
import { teamLabel } from "../teams.js";
import RecordSection from "./RecordSection.jsx";
import { SeasonsSection, familyGuardians, formatDate, replaceIn } from "./ClubSections.jsx";

// Admins' Registration section (registrations Lambda): the programs families
// register for, their registrations to review (accept puts the child on the
// division's team), and seasons. No payments yet: fees are recorded and
// marked paid by hand.
const VIEWS = [
  ["programs", "Programs"],
  ["registrations", "Registrations"],
  ["seasons", "Seasons"],
];
const PROGRAM_STATUSES = [
  ["draft", "Draft (hidden from families)"],
  ["open", "Open (families can register)"],
  ["closed", "Closed"],
];
const ACTIVE = ["pending", "accepted", "waitlisted"];

const isoDay = (ms) => (ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "");

function ProgramsView({ club, setClub }) {
  const { site, seasons = [], teams = [], programs = [], registrations = [] } = club;
  const seasonName = (id) => seasons.find((s) => s.season_id === id)?.name || "—";
  const counts = (id) => registrations.filter((r) => r.program_id === id && ACTIVE.includes(r.status)).length;
  // The form edits fees in dollars (a division's blank = the program's) and
  // numbers as text.
  const items = programs.map((p) => ({
    ...p,
    fee: toDollars(p.fee_cents),
    monthly: toDollars(p.monthly_cents),
    months: p.months ? String(p.months) : "",
    divisions: (p.divisions || []).map((d) => ({
      ...d,
      fee: overrideDollars(d.fee_cents),
      monthly: overrideDollars(d.monthly_cents),
      capacity: d.capacity ? String(d.capacity) : "",
    })),
  }));
  const dollars = (text, what) => (String(text ?? "").trim() === "" ? "" : toCents(text, what));
  const teamOptions = [["", "No team (a camp or clinic)"], ...teams.map((t) => [t.team_id, teamLabel(t)])];

  return (
    <RecordSection
      title="Programs"
      intro="What families register for: a program in a season, with divisions to choose from. A division with a team puts accepted children on that team's roster."
      items={items}
      rowKey={(p) => p.program_id}
      columns={[
        { label: "Program", render: (p) => <strong>{p.name}</strong> },
        { label: "Season", render: (p) => seasonName(p.season_id) },
        { label: "Status", render: (p) => <span className={p.status === "open" ? "pill pill-live" : "pill"}>{PROGRAM_STATUSES.find(([s]) => s === p.status)?.[1].split(" (")[0]}</span> },
        {
          label: "Registration",
          render: (p) => {
            const season = seasons.find((s) => s.season_id === p.season_id) || {};
            const opens = p.registration_opens || season.registration_opens;
            const closes = p.registration_closes || season.registration_closes;
            return opens || closes ? `${formatDate(opens) || "Now"} – ${formatDate(closes) || "No end"}` : "Any time";
          },
        },
        { label: "Fees", render: (p) => priceText(p, true) },
        { label: "Divisions", render: (p) => p.divisions.length },
        { label: "Registered", render: (p) => counts(p.program_id) },
      ]}
      fields={() => [
        { name: "name", label: "Program name", placeholder: "e.g. Spring club teams" },
        { name: "season_id", label: "Season", type: "select", half: true, options: [["", "No season"], ...seasons.map((s) => [s.season_id, s.name])] },
        { name: "status", label: "Status", type: "select", half: true, options: PROGRAM_STATUSES },
        { name: "registration_opens", label: "Registration opens", type: "date", half: true, hint: "Blank = the season's date (or now)." },
        { name: "registration_closes", label: "Registration closes", type: "date", half: true, hint: "Blank = the season's date (or no end)." },
        { name: "fee", label: "Registration fee ($)", placeholder: "e.g. 150", half: true, hint: "Paid once when registering." },
        { name: "monthly", label: "Monthly fee ($)", placeholder: "e.g. 90", half: true },
        { name: "months", label: "Months", type: "number", min: 0, placeholder: "Until they withdraw", half: true, hint: "How many monthly payments. Blank = every month until they withdraw." },
        { name: "location", label: "Location", placeholder: "e.g. Northside Fieldhouse" },
        { name: "summary", label: "Description", type: "textarea", placeholder: "What's included, practice times, what to bring" },
        {
          name: "divisions",
          label: "Divisions",
          type: "list",
          itemLabel: "Division",
          addLabel: "Add division",
          collapsible: true,
          itemTitle: (d) => [d.name, d.fee && `$${d.fee}`, d.monthly && `$${d.monthly}/mo`].filter(Boolean).join(" · "),
          newItem: { division_id: "", name: "", team_id: "", fee: "", monthly: "", capacity: "", schedule: "" },
          fields: [
            { name: "name", label: "Division", placeholder: "e.g. 12U Boys", half: true },
            { name: "team_id", label: "Team", type: "select", options: teamOptions, half: true },
            { name: "fee", label: "Registration fee ($)", placeholder: "Program's", half: true, hint: "Blank = the program's fee." },
            { name: "monthly", label: "Monthly fee ($)", placeholder: "Program's", half: true, hint: "Blank = the program's monthly fee." },
            { name: "capacity", label: "Capacity", type: "number", min: 0, placeholder: "No limit", half: true, hint: "Once this many are accepted, new registrations join the waitlist." },
            { name: "schedule", label: "Schedule", placeholder: "e.g. Mon & Wed · 5:30–7 PM" },
          ],
        },
      ]}
      newRecord={{ name: "", season_id: seasons[0]?.season_id || "", status: "draft", registration_opens: "", registration_closes: "", location: "", summary: "", divisions: [] }}
      addLabel="Program"
      emptyText="No programs yet. Add one, give it divisions, then set it to Open."
      canDelete={(p) => !registrations.some((r) => r.program_id === p.program_id)}
      deleteMessage={(p) => `“${p.name}” will be deleted.`}
      onSave={async (values, program) => {
        const { name, season_id, status, registration_opens, registration_closes, location, summary } = values;
        const divisions = values.divisions.map(({ division_id, name: division, team_id, fee, monthly, capacity, schedule }) => ({
          division_id,
          name: division,
          team_id,
          schedule,
          fee_cents: dollars(fee, division || "Division"),
          monthly_cents: dollars(monthly, division || "Division"),
          capacity: Number(capacity) || 0,
        }));
        const body = {
          name, season_id, status, registration_opens, registration_closes, location, summary, divisions,
          fee_cents: toCents(values.fee, "Registration fee"),
          monthly_cents: toCents(values.monthly, "Monthly fee"),
          months: Number(values.months) || 0,
        };
        const saved = program ? await api.updateProgram(site.site_id, program.program_id, body) : await api.createProgram(site.site_id, body);
        setClub((c) => ({ ...c, programs: replaceIn(c.programs || [], "program_id", saved) }));
      }}
      onDelete={async (program) => {
        await api.deleteProgram(site.site_id, program.program_id);
        setClub((c) => ({ ...c, programs: (c.programs || []).filter((p) => p.program_id !== program.program_id) }));
      }}
    />
  );
}

function RegistrationsView({ club, setClub }) {
  const { site, programs = [], registrations = [], families = [], players = [], teams = [] } = club;
  const [program, setProgram] = useState("");
  const [status, setStatus] = useState("active");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const programById = Object.fromEntries(programs.map((p) => [p.program_id, p]));
  const division = (r) => (programById[r.program_id]?.divisions || []).find((d) => d.division_id === r.division_id);
  const familyName = (id) => {
    const parent = families.find((f) => f.family_id === id)?.parent || {};
    return parent.name || parent.email || "—";
  };
  const shown = registrations
    .filter((r) => (!program || r.program_id === program) && (status === "active" ? ACTIVE.includes(r.status) : !status || r.status === status))
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));

  // A saved registration, with any roster rows and family it changed.
  const keep = ({ players: changed = [], family, ...saved }) =>
    setClub((c) => {
      const nextFamilies = family ? replaceIn(c.families || [], "family_id", family) : c.families || [];
      let nextPlayers = changed.reduce((list, p) => replaceIn(list, "player_id", p), c.players);
      if (family || changed.length) nextPlayers = nextPlayers.map((p) => ({ ...p, guardians: familyGuardians(nextFamilies, p.player_id) }));
      return { ...c, families: nextFamilies, players: nextPlayers, registrations: replaceIn(c.registrations || [], "registration_id", saved) };
    });

  async function quick(r, fields) {
    setBusy(r.registration_id);
    setError("");
    try {
      keep(await api.updateRegistration(site.site_id, r.registration_id, { ...fields, revision: r.revision }));
    } catch (e) {
      setError(`${personName(r)}: ${e.message}`);
    } finally {
      setBusy("");
    }
  }

  const childrenOf = (familyId) => {
    const ids = families.find((f) => f.family_id === familyId)?.player_ids || [];
    return players
      .filter((p) => ids.includes(p.player_id))
      .map((p) => [p.player_id, `${personName(p)} · ${teamLabel(teams.find((t) => t.team_id === p.team_id) || { name: "No team" })}`]);
  };
  const divisionOptions = (programId) => {
    const p = programById[programId];
    return (p?.divisions || []).map((d) => [
      d.division_id,
      `${d.name} · ${priceText({ fee_cents: d.fee_cents ?? p.fee_cents, monthly_cents: d.monthly_cents ?? p.monthly_cents, months: p.months }, true)}`,
    ]);
  };

  return (
    <>
      <RecordSection
        title="Registrations"
        intro="Review each registration: Accept puts the child on the division's team. Fees are recorded here; mark them paid when you're paid."
        toolbar={
          <>
            <label className="inline-field">
              Program
              <select value={program} onChange={(e) => setProgram(e.target.value)}>
                <option value="">All programs</option>
                {programs.map((p) => (
                  <option key={p.program_id} value={p.program_id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-field">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">Pending, accepted, waitlisted</option>
                <option value="">All</option>
                {STATUSES.map(([s, label]) => (
                  <option key={s} value={s}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
        items={shown}
        rowKey={(r) => r.registration_id}
        compact
        columns={[
          {
            label: "Child",
            render: (r) => (
              <>
                <strong>{personName(r)}</strong>
                {r.birth_date && <div className="muted small">Born {formatDate(r.birth_date)}</div>}
              </>
            ),
          },
          { label: "Family", render: (r) => familyName(r.family_id) },
          {
            label: "Program",
            render: (r) => (
              <>
                {programById[r.program_id]?.name || "Deleted program"}
                <div className="muted small">{division(r)?.name || "Removed division"}</div>
              </>
            ),
          },
          { label: "Submitted", render: (r) => formatDate(isoDay(r.created_at)) },
          { label: "Status", render: (r) => <span className={statusClass(r.status)}>{statusLabel(r.status)}</span> },
          { label: "Fees", render: (r) => priceText(r, true) },
          {
            label: "Paid",
            render: (r) =>
              r.fee_cents ? (
                <label className="checkbox small" title={r.paid ? `Marked paid by ${r.paid_by} on ${formatDate(isoDay(r.paid_at))}` : ""}>
                  <input type="checkbox" checked={r.paid === true} disabled={busy === r.registration_id} onChange={(e) => quick(r, { paid: e.target.checked })} />
                  {r.paid ? "Paid" : "Unpaid"}
                </label>
              ) : (
                <span className="muted small">—</span>
              ),
          },
        ]}
        rowActions={(r) =>
          ["pending", "waitlisted"].includes(r.status) && (
            <>
              <button className="btn btn-sm btn-primary" disabled={busy === r.registration_id} onClick={() => quick(r, { status: "accepted" })}>
                Accept
              </button>
              {r.status === "pending" && (
                <button className="btn btn-sm" disabled={busy === r.registration_id} onClick={() => quick(r, { status: "waitlisted" })}>
                  Waitlist
                </button>
              )}
              <button className="btn btn-sm btn-ghost danger-text" disabled={busy === r.registration_id} onClick={() => quick(r, { status: "declined" })}>
                Decline
              </button>
            </>
          )
        }
        fields={(r, values) =>
          r
            ? [
                { name: "child", label: "Child", readOnly: true, display: () => personName(r), half: true },
                { name: "family", label: "Family", readOnly: true, display: () => familyName(r.family_id), half: true },
                { name: "program", label: "Program", readOnly: true, display: () => programById[r.program_id]?.name || "Deleted program" },
                { name: "division_id", label: "Division", type: "select", options: divisionOptions(r.program_id), half: true },
                { name: "status", label: "Status", type: "select", options: STATUSES, half: true, hint: "Accepted puts the child on the division's team. Declining later leaves the roster alone." },
                { name: "fee", label: "Registration fee ($)", half: true },
                { name: "monthly", label: "Monthly fee ($)", half: true },
                { name: "paid", label: "Registration fee", type: "checkbox", text: "Paid", half: true, hint: "Monthly payments will be tracked in Billing." },
                { name: "note", label: "Family's note", readOnly: true },
                { name: "admin_note", label: "Admin note (not shown to the family)", type: "textarea" },
              ]
            : [
                { name: "family_id", label: "Family", type: "select", half: true, options: [["", "Choose a family"], ...families.map((f) => [f.family_id, familyName(f.family_id)])] },
                { name: "player_id", label: "Child", type: "select", half: true, options: [["", "Choose a child"], ...childrenOf(values?.family_id)], hint: "Add a new child in Parents first." },
                { name: "program_id", label: "Program", type: "select", half: true, options: [["", "Choose a program"], ...programs.map((p) => [p.program_id, p.name])] },
                { name: "division_id", label: "Division", type: "select", half: true, options: [["", "Choose a division"], ...divisionOptions(values?.program_id)] },
                { name: "note", label: "Note", type: "textarea" },
              ]
        }
        newRecord={{ family_id: "", player_id: "", program_id: "", division_id: "", note: "" }}
        addLabel="Registration"
        emptyText={registrations.length ? "No registrations match." : "No registrations yet. Families register from their portal once a program is Open."}
        deleteMessage={(r) => `${personName(r)}'s registration will be deleted. Decline keeps a record instead.`}
        onSave={async (values, r) => {
          if (r) {
            const { division_id, status: next, paid, admin_note, fee, monthly } = values;
            const fees = division_id === r.division_id
              ? { fee_cents: toCents(fee, "Registration fee"), monthly_cents: toCents(monthly, "Monthly fee") }
              : {}; // a new division brings its own fees
            keep(await api.updateRegistration(site.site_id, r.registration_id, {
              division_id, status: next, paid, admin_note, ...fees, revision: r.revision,
            }));
          } else {
            const { family_id, player_id, program_id, division_id, note } = values;
            const valid = (options, value) => options.some(([v]) => v && v === value);
            if (!valid(childrenOf(family_id), player_id) || !valid(divisionOptions(program_id), division_id)) {
              throw new Error("Choose a family, one of its children, a program, and a division.");
            }
            keep(await api.createRegistration(site.site_id, { family_id, player_id, program_id, division_id, note }));
          }
        }}
        onDelete={async (r) => {
          await api.deleteRegistration(site.site_id, r.registration_id);
          setClub((c) => ({ ...c, registrations: (c.registrations || []).filter((x) => x.registration_id !== r.registration_id) }));
        }}
      />
      {error && <p className="error-text">{error}</p>}
    </>
  );
}

export default function RegistrationAdmin({ club, setClub }) {
  const [view, setView] = useState("programs");
  // The edit form takes fees in dollars.
  const forForm = {
    ...club,
    registrations: (club.registrations || []).map((r) => ({ ...r, fee: toDollars(r.fee_cents), monthly: toDollars(r.monthly_cents) })),
  };
  return (
    <section className="registration-admin">
      <div className="segmented" role="tablist" aria-label="Registration">
        {VIEWS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={view === key} className={view === key ? "active" : ""} onClick={() => setView(key)}>
            {label}
            {key === "registrations" && ` (${(club.registrations || []).filter((r) => r.status === "pending").length} pending)`}
          </button>
        ))}
      </div>
      {view === "registrations" && <RegistrationsView club={forForm} setClub={setClub} />}
      {view === "programs" && <ProgramsView club={club} setClub={setClub} />}
      {view === "seasons" && <SeasonsSection club={club} setClub={setClub} />}
    </section>
  );
}
