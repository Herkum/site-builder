// COPY of frontend/src/components/RegistrationAdmin.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import {
  ACTIVE_REGISTRATIONS, CHARGE_CLASS, DIVISIONS, REGISTRATION_STATUSES, api, dateRange, divisionAge,
  divisionOptions, familyGuardians, formatDate, lastFirst, personName, priceText, replaceIn, statusClass,
  statusLabel, teamLabel, teamsFor, toCents, toDollars, todayIso,
} from "../../../frontend/src/common.js";
import { BandTabs, IconButton, IconLabel, Modal, NoteIcon, RecordSection, WithTooltip, some } from "../../../frontend/src/components/ui.js";
import { SeasonsSection } from "./ClubSections.jsx";

// Admins' Registration section (registrations Lambda): the programs families
// register for, their registrations to review (accept puts the child on the
// division's team), and seasons. Accepting posts the registration fee to
// the family's Billing ledger; payments are recorded in Billing, and the
// Billing column shows each fee's status from there.
const FEE_LABELS = { paid: "Paid", partial: "Partly paid", due: "Billed", overdue: "Overdue" };
// A program's form, in tabs, with how many each has.
const count = (list) => (list?.length ? ` (${list.length})` : "");
const programTabs = (v, nonprofit) => [
  ["program", "Program"],
  ["waivers", `Waivers${count(v.waivers)}`],
  ["questions", `Questions${count(v.questions)}`],
  ...(nonprofit ? [["donations", `Donations${v.donation_on ? " (on)" : ""}`]] : []),
];
const QUESTION_KINDS = [
  ["text", "Text"],
  ["choice", "Pick one"],
  ["yes_no", "Yes / No"],
];
const PROGRAM_STATUSES = [
  ["draft", "Draft (hidden from families)"],
  ["open", "Open (families can register)"],
  ["closed", "Closed"],
];
// Older programs set capacity and schedule by division: what the program's
// own boxes start with. Capacities add up only when every division has one.
const oldSchedule = (divisions) => {
  const set = divisions.filter((d) => d.schedule);
  return new Set(set.map((d) => d.schedule)).size === 1 && set.length === divisions.length
    ? set[0].schedule
    : set.map((d) => `${d.name}: ${d.schedule}`).join("; ").slice(0, 200);
};
const oldCapacity = (divisions) => (divisions.length && divisions.every((d) => Number(d.capacity) > 0) ? divisions.reduce((sum, d) => sum + Number(d.capacity), 0) : 0);
const shortList = (names) =>
  names.length > 3 ? <WithTooltip className="clip" label={names.join(", ")}>{`${names.slice(0, 2).join(", ")} +${names.length - 2}`}</WithTooltip>
    : <span className="clip">{names.join(", ") || "—"}</span>;
const byAge = (names) => [...names].sort((a, b) => (divisionAge(a) ?? 99) - (divisionAge(b) ?? 99));
const NO_TEAM = "none";

const isoDay = (ms) => (ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "");

// Who writes what (decided 2026-12-26): canManage (admins, Club Managers)
// edits everything but fees; canSetFees (admins only) edits fees; canDecide
// (those two and Accounting) accepts, waitlists, declines and keeps notes.
// Each sees the rest read-only.
const optionLabel = (options) => (v) => options.find(([value]) => value === v)?.[1] || "—";
const locked = (field, display = (v) => v || "—") => ({ ...field, readOnly: true, display });

// When a program takes registrations, from it or its season.
function programWindow(p, seasons) {
  const season = seasons.find((s) => s.season_id === p.season_id) || {};
  const opens = p.registration_opens || season.registration_opens;
  const closes = p.registration_closes || season.registration_closes;
  if (opens && closes) return dateRange(opens, closes);
  return opens || closes ? `${formatDate(opens) || "Now"} – ${formatDate(closes) || "No end"}` : "Any time";
}

// A program as the form edits it: fees in dollars, numbers as text and
// divisions as their names (`divisionName`).
function programItem(p, divisionName) {
  const kept = (p.divisions || []).filter(divisionName);
  return {
    ...p,
    listed: byAge((p.divisions || []).map((d) => d.name)),
    fee: toDollars(p.fee_cents),
    monthly: toDollars(p.monthly_cents),
    months: p.months ? String(p.months) : "",
    capacity: String((p.capacity ?? oldCapacity(kept)) || ""),
    schedule: p.schedule ?? oldSchedule(kept),
    divisions: byAge([...new Set(kept.map(divisionName))]),
    waivers: p.waivers || [],
    questions: (p.questions || []).map((q) => ({ ...q, options: (q.options || []).join("\n") })),
    donation_on: !!p.donation?.on,
    donation_amounts: (p.donation?.amounts || []).map((a) => toDollars(a)).join(", "),
    donation_message: p.donation?.message || "",
    invite_only: !!p.invite_only,
    invited_families: p.invited_families || [],
    invited_teams: p.invited_teams || [],
  };
}

function programColumns(seasons, seasonName, counts) {
  return [
    {
      label: "Program",
      lead: true,
      render: (p) => (
        <span className="game-name">
          <strong>{p.name}</strong>
          {p.summary ? <NoteIcon text={p.summary} /> : null}
          {p.schedule ? <IconLabel className="grid-icon" icon="clock" label={p.schedule} /> : null}
          {p.invite_only ? <IconLabel className="grid-icon" icon="lock" label="Invite only: not on the website" /> : null}
        </span>
      ),
    },
    { label: "Season", render: (p) => <span className="clip">{seasonName(p.season_id)}</span> },
    { label: "Status", render: (p) => <span className={p.status === "open" ? "pill pill-live" : "pill"}>{PROGRAM_STATUSES.find(([s]) => s === p.status)?.[1].split(" (")[0]}</span> },
    {
      label: "Registration",
      render: (p) => <span className="one-line">{programWindow(p, seasons)}</span>,
    },
    { label: "Fees", named: true, render: (p) => <span className="one-line">{priceText(p, true)}</span> },
    { label: "Divisions", named: true, render: (p) => shortList(p.listed) },
    { label: "Capacity", named: true, render: (p) => p.capacity || "No limit" },
    { label: "Registered", named: true, render: (p) => counts(p.program_id) },
  ];
}

function programFields({ lock, seasons, seasonName, feeLock, teams, familyOptions, canManage, nonprofit }) {
  return (p) => [
      lock({ name: "name", label: "Program name", placeholder: "e.g. Spring club teams", half: true }),
      lock({ name: "season_id", label: "Season", type: "select", half: true, options: [["", "No season"], ...seasons.map((s) => [s.season_id, s.name])] }, seasonName),
      lock({ name: "divisions", label: "Divisions", type: "checklist", chips: true, options: divisionOptions(...(p?.divisions || [])),
        hint: "What families choose from when they register. Pick at least one." }, (v) => (v?.length ? v.join(", ") : "—")),
      lock({ name: "status", label: "Status", type: "select", half: true, options: PROGRAM_STATUSES }, optionLabel(PROGRAM_STATUSES)),
      lock({ name: "capacity", label: "Capacity", type: "number", min: 0, placeholder: "No limit", half: true, hint: "For the whole program. Once this many are accepted, new registrations join the waitlist." }, (v) => v || "No limit"),
      lock({ name: "registration_opens", label: "Registration opens", type: "date", half: true, hint: "Blank = the season's date (or now)." }, (v) => formatDate(v) || "—"),
      lock({ name: "registration_closes", label: "Registration closes", type: "date", half: true, hint: "Blank = the season's date (or no end)." }, (v) => formatDate(v) || "—"),
      { name: "fee", label: "Registration fee ($)", placeholder: "e.g. 150", half: true, hint: "Paid once when registering.", ...feeLock },
      { name: "monthly", label: "Monthly fee ($)", placeholder: "e.g. 90", half: true, ...feeLock },
      { name: "months", label: "Months", type: "number", min: 0, placeholder: "Until they withdraw", half: true, hint: "How many monthly payments. Blank = every month until they withdraw.", ...feeLock },
      lock({ name: "schedule", label: "Schedule", placeholder: "e.g. Mon & Wed · 5:30–7 PM", half: true }),
      lock({ name: "location", label: "Location", placeholder: "e.g. Northside Fieldhouse", half: true }),
      lock({ name: "invite_only", label: "Who can register", type: "checkbox", text: "Invite only (not on the website)", half: true,
        hint: "Only invited families see it, and they get an email while it's open." }, (v) => (v ? "Invite only" : "Every family")),
      lock({ name: "invited_teams", label: "Invite families on these teams", type: "checklist", options: teams.map((t) => [t.team_id, teamLabel(t)]),
        showIf: (v) => v.invite_only }, (v) => (v?.length ? `${v.length} team(s)` : "—")),
      lock({ name: "invited_families", label: "Invite these families", type: "checklist", options: familyOptions,
        showIf: (v) => v.invite_only }, (v) => (v?.length ? `${v.length} family(ies)` : "—")),
      lock({ name: "summary", label: "Description", type: "textarea", rows: 2, placeholder: "What's included, what to bring" }),
      {
        name: "waivers",
        tab: "waivers",
        label: "Families sign these when they register",
        hint: "Families read each one, tick “I agree” and type their name when they register. The registration keeps who signed, when, and which version.",
        type: "list",
        itemLabel: "Waiver",
        addLabel: "Add waiver",
        collapsible: true,
        fixed: !canManage,
        max: 5,
        itemTitle: (w) => w.title,
        newItem: { waiver_id: "", title: "", text: "" },
        fields: [
          lock({ name: "title", label: "Title", placeholder: "e.g. Liability waiver" }),
          lock({ name: "text", label: "Text", type: "textarea", rows: 6, placeholder: "The full waiver families agree to" }, (v) => v || "—"),
        ],
      },
      {
        name: "questions",
        tab: "questions",
        label: "Asked on the registration form",
        hint: "Asked on the registration form, e.g. shirt size or allergies. Answers show on each registration.",
        type: "list",
        itemLabel: "Question",
        addLabel: "Add question",
        collapsible: true,
        fixed: !canManage,
        max: 10,
        itemTitle: (q) => q.label,
        newItem: { question_id: "", label: "", kind: "text", options: "", required: false },
        fields: [
          lock({ name: "label", label: "Question", placeholder: "e.g. Shirt size", half: true }),
          lock({ name: "kind", label: "Answer", type: "select", options: QUESTION_KINDS, half: true }, optionLabel(QUESTION_KINDS)),
          lock({ name: "options", label: "Choices (one per line)", type: "textarea", rows: 3, showIf: (q) => q.kind === "choice" }),
          lock({ name: "required", type: "checkbox", text: "Required" }, (v) => (v ? "Required" : "Optional")),
        ],
      },
      ...(nonprofit ? [
        lock({
          name: "donation_on",
          tab: "donations",
          type: "checkbox",
          text: "Ask for a donation when families pay at registration",
          hint: "Optional for families, paid only at checkout, never billed.",
        }, (v) => (v ? "Asks for a donation" : "No donation ask")),
        lock({ name: "donation_amounts", tab: "donations", label: "Suggested amounts ($)", placeholder: "e.g. 25, 50, 100", half: true, showIf: (v) => v.donation_on }),
        lock({ name: "donation_message", tab: "donations", label: "Message", placeholder: "e.g. Help a family that can't afford fees", half: true, showIf: (v) => v.donation_on }),
      ] : []),
  ];
}

// Saves a program from the form and puts it in the club.
async function saveProgram({ site, programs, setClub, setNotice, canManage, canSetFees, nonprofit, divisionName }, values, program) {
    const { name, season_id, status, registration_opens, registration_closes, location, schedule, summary } = values;
    // Divisions are only names: a picked one keeps its id (registrations
    // point to it) and team, and an older one's own fees go (for who may
    // set fees); its own capacity and schedule go below.
    const before = programs.find((p) => p.program_id === program?.program_id)?.divisions || [];
    const plain = ({ fee_cents, monthly_cents, ...d }) => (canSetFees ? d : { ...d, fee_cents, monthly_cents });
    const divisions = canManage
      ? byAge(values.divisions).map((divName) => plain({ ...(before.find((d) => d.name === divName) || before.find((d) => divisionName(d) === divName) || { division_id: "" }), name: divName }))
      : before.map(plain);
    const amounts = values.donation_amounts.split(",").map((a) => a.trim()).filter(Boolean).map((a) => toCents(a, "Suggested donation"));
    const body = {
      name, season_id, status, registration_opens, registration_closes, location, summary, divisions,
      ...(canManage ? { schedule, capacity: Number(values.capacity) || 0 } : {}),
      waivers: values.waivers.map(({ waiver_id, title, text }) => ({ waiver_id, title, text })),
      questions: values.questions.map(({ question_id, label, kind, options, required }) => ({
        question_id, label, kind, required: !!required,
        options: kind === "choice" ? String(options || "").split("\n").map((o) => o.trim()).filter(Boolean) : [],
      })),
      ...(nonprofit ? { donation: { on: !!values.donation_on, amounts, message: values.donation_message } } : {}),
      invite_only: !!values.invite_only,
      invited_families: values.invited_families || [],
      invited_teams: values.invited_teams || [],
      fee_cents: toCents(values.fee, "Registration fee"),
      monthly_cents: toCents(values.monthly, "Monthly fee"),
      months: Number(values.months) || 0,
    };
    let saved = program ? await api.updateProgram(site.site_id, program.program_id, body) : await api.createProgram(site.site_id, body);
    // Only once the program holds them (an older server doesn't keep them).
    if (canManage && saved.capacity !== undefined && saved.divisions.some((d) => Number(d.capacity) || d.schedule)) {
      saved = await api.updateProgram(site.site_id, saved.program_id, { divisions: saved.divisions.map((d) => ({ ...d, capacity: 0, schedule: "" })) });
    }
    setClub((c) => ({ ...c, programs: replaceIn(c.programs || [], "program_id", saved) }));
    // A server from before programs had these drops them.
    setNotice(canManage && saved.capacity === undefined && (body.capacity || schedule)
      ? `${saved.name} is saved, but not its capacity or schedule: the server needs this update deployed first.` : "");
}

function ProgramsView({ club, setClub, canSetFees, canManage, tabs }) {
  const { site, seasons = [], teams = [], programs = [], registrations = [], families = [] } = club;
  const familyOptions = families.map((f) => [f.family_id, f.parent?.name || f.parent?.email || "Family"])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const seasonName = (id) => seasons.find((s) => s.season_id === id)?.name || "—";
  const counts = (id) => registrations.filter((r) => r.program_id === id && ACTIVE_REGISTRATIONS.includes(r.status)).length;
  const feeLock = canSetFees ? {} : { readOnly: true, display: (v) => (v ? `$${v}` : "—") };
  // Everything but fees, for those who don't manage Registration.
  const lock = (field, display) => (canManage ? field : locked(field, display));
  // The form edits fees in dollars, numbers as text and divisions as their
  // names.
  // What saving a program makes of an older division outside the list: as it
  // is while children are registered in it (the server won't drop it), else
  // its age ("12U Girls" -> "12U"), else gone ("High School").
  const divisionName = (d) => {
    if (DIVISIONS.includes(d.name) || registrations.some((r) => r.division_id === d.division_id)) return d.name;
    const level = `${divisionAge(d.name)}U`;
    return DIVISIONS.includes(level) ? level : "";
  };
  const items = programs.map((p) => programItem(p, divisionName));
  // Donations: only for clubs marked non-profit in Club Info (no tab, and
  // nothing saved, otherwise).
  const nonprofit = site.info?.nonprofit === "on";
  const [notice, setNotice] = useState("");

  return (
    <RecordSection
      title="Programs"
      intro="What families register for: a program in a season, with divisions to choose from. Accepting a player asks which team they join. A closed program is gray."
      band={{ site, note: `${some(programs.filter((p) => p.status === "open").length, "program")} open.`, below: tabs, notice: notice && <p className="error-text" role="alert">{notice}</p> }}
      listTitle="Programs"
      compact
      rowOpens
      rowClass={(p) => (p.status === "closed" ? "past" : "")}
      formTabs={(v) => programTabs(v, nonprofit)}
      items={items}
      rowKey={(p) => p.program_id}
      columns={programColumns(seasons, seasonName, counts)}
      fields={programFields({ lock, seasons, seasonName, feeLock, teams, familyOptions, canManage, nonprofit })}
      newRecord={{ name: "", season_id: seasons[0]?.season_id || "", status: "draft", registration_opens: "", registration_closes: "", location: "", schedule: "", capacity: "", summary: "", divisions: [], waivers: [], questions: [], donation_on: false, donation_amounts: "", donation_message: "", invite_only: false, invited_families: [], invited_teams: [] }}
      addLabel="Program"
      emptyText="No programs yet. Add one, give it divisions, then set it to Open."
      canAdd={canManage}
      canEdit={() => canManage || canSetFees} // Accounting reads programs in the table
      canDelete={(p) => canManage && !registrations.some((r) => r.program_id === p.program_id)}
      deleteMessage={(p) => `“${p.name}” will be deleted.`}
      onSave={(values, program) => saveProgram({ site, programs, setClub, setNotice, canManage, canSetFees, nonprofit, divisionName }, values, program)}
      onDelete={async (program) => {
        await api.deleteProgram(site.site_id, program.program_id);
        setClub((c) => ({ ...c, programs: (c.programs || []).filter((p) => p.program_id !== program.program_id) }));
      }}
    />
  );
}

// canManage: admins and Club Managers (move, add, delete); canDecide also
// Accounting (accept, waitlist, decline, notes); canSetFees: admins.
// From Billing: each registration's live fee charge (status, paid_cents),
// and which were paid at registration. Club Managers can't read Billing
// (billingOff).
function useCharges(siteId) {
  const [charges, setCharges] = useState({});
  const [prepaid, setPrepaid] = useState(new Set());
  const [billingOff, setBillingOff] = useState(false);
  const loadCharges = useCallback(
    () =>
      api.getBilling(siteId).then(
        (data) => {
          const live = data.entries.filter((e) => e.registration_id && !e.voided_at);
          setCharges(Object.fromEntries(live.filter((e) => e.kind === "charge").map((e) => [e.registration_id, e])));
          setPrepaid(new Set(live.filter((e) => e.kind === "payment").map((e) => e.registration_id)));
        },
        () => {
          setCharges({});
          setBillingOff(true);
        }
      ),
    [siteId]
  );
  useEffect(() => {
    loadCharges();
  }, [loadCharges]);
  return { charges, prepaid, billingOff, loadCharges };
}

// A registration's fee as Billing has it.
function BillingCell({ r, charges, prepaid, billingOff }) {
  const charge = charges[r.registration_id];
  if (billingOff) return <span className="muted small">{r.discount_code ? `Code ${r.discount_code}` : "—"}</span>;
  if (!charge && prepaid.has(r.registration_id)) {
    return <span className="pill pill-live">{ACTIVE_REGISTRATIONS.includes(r.status) ? "Paid ahead" : "Paid ahead · refund?"}</span>;
  }
  if (charge) return <span className={CHARGE_CLASS[charge.status] || "pill"}>{FEE_LABELS[charge.status] || "Billed"}</span>;
  if (!r.fee_cents) return <span className="muted small">—</span>;
  return r.status === "accepted" ? <span className="muted small one-line">Not in Billing</span> : <WithTooltip className="muted small one-line" label="Billed when accepted">On accept</WithTooltip>;
}

function registrationColumns(x) {
  return [
    {
      label: "Child",
      lead: true,
      render: (r) => (
        <span className="game-name">
          <strong>{lastFirst({ name: personName(r) })}</strong>
          {r.birth_date ? <IconLabel className="grid-icon" icon="calendar" label={`Born ${formatDate(r.birth_date)}`} /> : null}
          {r.note ? <NoteIcon text={r.note} /> : null}
        </span>
      ),
    },
    { label: "Family", render: (r) => <span className="clip">{x.familyName(r.family_id)}</span> },
    {
      label: "Program",
      render: (r) => <span className="clip">{x.programById[r.program_id]?.name || "Deleted program"}</span>,
    },
    { label: "Division", render: (r) => <span className="clip">{x.division(r)?.name || "Removed division"}</span> },
    { label: "Submitted", named: true, render: (r) => <span className="one-line">{formatDate(isoDay(r.created_at))}</span> },
    { label: "Status", render: (r) => <span className={statusClass(r.status)}>{statusLabel(r.status)}</span> },
    { label: "Fees", named: true, render: (r) => <span className="one-line">{priceText(r, true)}</span> },
    {
      label: "Billing",
      render: (r) => <BillingCell r={r} charges={x.charges} prepaid={x.prepaid} billingOff={x.billingOff} />,
    },
  ];
}

function DecideButtons({ r, busy, accept, quick }) {
  return (
    <>
      <button type="button" className="btn btn-sm btn-primary" disabled={busy === r.registration_id} onClick={() => accept(r)}>
        Accept
      </button>
      {r.status === "pending" ? (
        <IconButton icon="clock" label="Waitlist" disabled={busy === r.registration_id} onClick={() => quick(r, { status: "waitlisted" })} />
      ) : null}
      <IconButton icon="x" label="Decline" className="danger" disabled={busy === r.registration_id} onClick={() => quick(r, { status: "declined" })} />
    </>
  );
}

const answerText = (value) => ({ yes: "Yes", no: "No" }[value] || value || "—");

// A registration's form: what staff may change, the rest read only.
function editFields(x, r, values) {
  return [
    { name: "child", label: "Child", readOnly: true, display: () => personName(r), half: true },
    { name: "family", label: "Family", readOnly: true, display: () => x.familyName(r.family_id), half: true },
    { name: "program", label: "Program", readOnly: true, display: () => x.programById[r.program_id]?.name || "Deleted program" },
    { name: "division_id", label: "Division", type: "select", options: x.optionsFor(r.program_id), half: true, readOnly: !x.canManage,
      display: () => x.division(r)?.name || "—" },
    x.canDecide
      ? { name: "status", label: "Status", type: "select", options: REGISTRATION_STATUSES, half: true,
          hint: "Accepting puts the child on the team you pick. Declining later leaves the roster alone." }
      : locked({ name: "status", label: "Status", half: true, hint: "Club Managers and Accounting accept, waitlist and decline." }, optionLabel(REGISTRATION_STATUSES)),
    ...(x.canDecide && x.needsTeam(r, values || r)
      ? [{ name: "join_team", label: "Team they join", type: "select", options: x.withTeam(x.teamChoices(r, (values || r).division_id)) }]
      : []),
    // Once billed, the fee changes in Billing (void and re-bill).
    x.charges[r.registration_id] || !x.canSetFees
      ? { name: "fee", label: "Registration fee ($)", half: true, readOnly: true,
          display: () =>
            x.charges[r.registration_id]
              ? `${toDollars(r.fee_cents) || "0"} (in Billing: ${FEE_LABELS[x.charges[r.registration_id].status] || "billed"})`
              : toDollars(r.fee_cents) || "0" }
      : { name: "fee", label: "Registration fee ($)", half: true, hint: "Posted to the family's Billing when accepted." },
    x.canSetFees
      ? { name: "monthly", label: "Monthly fee ($)", half: true, hint: "Not billed automatically yet: bill it in Billing." }
      : { name: "monthly", label: "Monthly fee ($)", half: true, readOnly: true, display: () => toDollars(r.monthly_cents) || "0" },
    ...(r.discount_code
      ? [{ name: "discount", label: "Discount code", readOnly: true, half: true,
           display: () => `${r.discount_code}: −$${toDollars(r.discount_cents) || "0"} off $${toDollars(r.list_fee_cents) || "0"}` }]
      : []),
    ...(x.prepaid.has(r.registration_id)
      ? [{ name: "prepaid", label: "Paid at registration", readOnly: true, half: true,
           display: () => (ACTIVE_REGISTRATIONS.includes(r.status) ? "Yes: covers the fee once accepted" : "Yes: credit on the family's account (refund it in Billing)") }]
      : []),
    { name: "note", label: "Family's note", readOnly: true },
    ...((r.answers || []).length
      ? [{ name: "answers", label: "Answers", readOnly: true,
           display: () => (
             <ul className="reg-answers">
               {r.answers.map((a) => <li key={a.question_id}><strong>{a.label}:</strong> {answerText(a.value)}</li>)}
             </ul>
           ) }]
      : []),
    ...((r.waivers || []).length
      ? [{ name: "waivers", label: "Waivers signed", readOnly: true,
           display: () => (
             <ul className="reg-answers">
               {r.waivers.map((w) => <li key={w.waiver_id}>{w.title}: signed “{w.signed_name}” on {formatDate(isoDay(w.signed_at))}</li>)}
             </ul>
           ) }]
      : x.programById[r.program_id]?.waivers?.length
        ? [{ name: "waivers", label: "Waivers signed", readOnly: true, display: () => "None (entered by staff): ask the family to sign" }]
        : []),
    x.canDecide
      ? { name: "admin_note", label: "Admin note (not shown to the family)", type: "textarea" }
      : locked({ name: "admin_note", label: "Admin note (not shown to the family)" }),
  ];
}

// Staff entering a registration for a family.
function newFields(x, values) {
  return [
    { name: "family_id", label: "Family", type: "select", half: true, options: [["", "Choose a family"], ...x.families.map((f) => [f.family_id, x.familyName(f.family_id)])] },
    { name: "player_id", label: "Child", type: "select", half: true, options: [["", "Choose a child"], ...x.childrenOf(values?.family_id)], hint: "Add a new child in Parents first." },
    { name: "program_id", label: "Program", type: "select", half: true, options: [["", "Choose a program"], ...x.programs.map((p) => [p.program_id, p.name])] },
    { name: "division_id", label: "Division", type: "select", half: true, options: [["", "Choose a division"], ...x.optionsFor(values?.program_id)] },
    { name: "note", label: "Note", type: "textarea" },
  ];
}

async function saveRegistration(x, values, r) {
  if (r) {
    const { division_id, status: next, admin_note, fee, monthly, join_team } = values;
    const pick = x.needsTeam(r, values);
    if (pick && !join_team) throw new Error("Choose the team they join.");
    const team = pick ? x.teamBody(join_team) : {};
    const fees = division_id === r.division_id
      ? {
          ...(x.charges[r.registration_id] || !x.canSetFees ? {} : { fee_cents: toCents(fee, "Registration fee") }),
          ...(x.canSetFees ? { monthly_cents: toCents(monthly, "Monthly fee") } : {}),
        }
      : {}; // a new division brings its own fees
    x.placed(r, await api.updateRegistration(x.site.site_id, r.registration_id, {
      division_id, status: next, admin_note, ...fees, ...team, revision: r.revision,
    }), team.team_id);
  } else {
    const { family_id, player_id, program_id, division_id, note } = values;
    const valid = (options, value) => options.some(([v]) => v && v === value);
    if (!valid(x.childrenOf(family_id), player_id) || !valid(x.optionsFor(program_id), division_id)) {
      throw new Error("Choose a family, one of its children, a program, and a division.");
    }
    x.keep(await api.createRegistration(x.site.site_id, { family_id, player_id, program_id, division_id, note }));
  }
}

function RegFilters({ programs, program, setProgram, status, setStatus }) {
  return (
    <div className="list-filters">
        <select aria-label="Program" value={program} onChange={(e) => setProgram(e.target.value)}>
          <option value="">All programs</option>
          {programs.map((p) => (
            <option key={p.program_id} value={p.program_id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="wide" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">Pending, accepted, waitlisted</option>
          <option value="">All</option>
          {REGISTRATION_STATUSES.map(([s, label]) => (
            <option key={s} value={s}>
              {label}
            </option>
          ))}
        </select>
    </div>
  );
}

// Accept: which team the child joins.
function AcceptModal({ asking, setAsking, x, quick }) {
  return (
<Modal
      title={`Accept ${personName(asking.r)}`}
      onClose={() => setAsking(null)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setAsking(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!asking.picked}
            onClick={() => {
              setAsking(null);
              void quick(asking.r, { status: "accepted", ...x.teamBody(asking.picked) });
            }}>
            Accept
          </button>
        </>
      }
    >
      <label className="field">
        {`Team they join (${x.division(asking.r)?.name})`}
        {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
        <select autoFocus value={asking.picked} onChange={(e) => setAsking({ ...asking, picked: e.target.value })}>
          {x.withTeam(x.teamChoices(asking.r)).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
    </Modal>  );
}

function RegistrationsView({ club, setClub, canManage, canSetFees, canDecide = canManage, tabs }) {
  const { site, programs = [], registrations = [], families = [], players = [], teams = [] } = club;
  const [program, setProgram] = useState("");
  const [status, setStatus] = useState("active");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const { charges, prepaid, billingOff, loadCharges } = useCharges(site.site_id);
  const programById = Object.fromEntries(programs.map((p) => [p.program_id, p]));
  const division = (r) => (programById[r.program_id]?.divisions || []).find((d) => d.division_id === r.division_id);
  const familyName = (id) => {
    const parent = families.find((f) => f.family_id === id)?.parent || {};
    return parent.name || parent.email || "—";
  };
  const shown = registrations
    .filter((r) => (!program || r.program_id === program) && (status === "active" ? ACTIVE_REGISTRATIONS.includes(r.status) : !status || r.status === status))
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));

  // A saved registration, with any roster rows and family it changed.
  const keep = ({ players: changed = [], family, ...saved }) => {
    loadCharges(); // accepting or moving a child may bill (or re-bill) the fee
    return setClub((c) => {
      const nextFamilies = family ? replaceIn(c.families || [], "family_id", family) : c.families || [];
      let nextPlayers = changed.reduce((list, p) => replaceIn(list, "player_id", p), c.players);
      if (family || changed.length) nextPlayers = nextPlayers.map((p) => ({ ...p, guardians: familyGuardians(nextFamilies, p.player_id) }));
      return { ...c, families: nextFamilies, players: nextPlayers, registrations: replaceIn(c.registrations || [], "registration_id", saved) };
    });
  };

  // Accepting asks which team when the club has any of the division (or of
  // the same age): a camp's players join none.
  const [asking, setAsking] = useState(null); // { r, picked }
  const teamsOf = (r, divisionId) => {
    const p = programById[r.program_id];
    return teamsFor(p, (p?.divisions || []).find((d) => d.division_id === divisionId), teams);
  };
  const teamChoices = (r, divisionId = r.division_id) => teamsOf(r, divisionId).flat().map((t) => [t.team_id, teamLabel(t)]);
  const needsTeam = (r, v) => v.status === "accepted" && (r.status !== "accepted" || v.division_id !== r.division_id) && teamChoices(r, v.division_id).length > 0;
  const withTeam = (options) => [["", "Choose a team"], ...options, [NO_TEAM, "No team"]];
  const teamBody = (picked) => ({ team_id: picked === NO_TEAM ? "" : picked });
  const accept = (r) => {
    const [exact] = teamsOf(r, r.division_id);
    const set = exact.find((t) => t.team_id === division(r).team_id) || (exact.length === 1 ? exact[0] : null);
    return teamChoices(r).length ? setAsking({ r, picked: set?.team_id || "" }) : quick(r, { status: "accepted" });
  };

  async function quick(r, fields) {
    setBusy(r.registration_id);
    setError("");
    try {
      placed(r, await api.updateRegistration(site.site_id, r.registration_id, { ...fields, revision: r.revision }), fields.team_id);
    } catch (e) {
      setError(`${personName(r)}: ${e.message}`);
    } finally {
      setBusy("");
    }
  }

  // Keeps a save, and says so if the team picked wasn't used (a server from
  // before staff could pick one).
  function placed(r, saved, teamId) {
    keep(saved);
    if (teamId && !saved.roster_player_id) setError(`${personName(r)} is accepted, but not on the team yet: add the team in Parents, Children.`);
  }

  const childrenOf = (familyId) => {
    const ids = families.find((f) => f.family_id === familyId)?.player_ids || [];
    return players
      .filter((p) => ids.includes(p.player_id))
      .map((p) => [p.player_id, `${personName(p)} · ${teamLabel(teams.find((t) => t.team_id === p.team_id) || { name: "No team" })}`]);
  };
  const optionsFor = (programId) => {
    const p = programById[programId];
    return (p?.divisions || []).map((d) => [
      d.division_id,
      `${d.name} · ${priceText({ fee_cents: d.fee_cents ?? p.fee_cents, monthly_cents: d.monthly_cents ?? p.monthly_cents, months: p.months }, true)}`,
    ]);
  };

  const x = { site, programs, families, programById, division, familyName, charges, prepaid, billingOff, canManage, canDecide, canSetFees, needsTeam, teamChoices, withTeam, teamBody, childrenOf, optionsFor, placed, keep };

  return (
    <>
      <RecordSection
        title="Registrations"
        intro="Review each registration: Accept asks which team the child joins, if any. Fees are recorded here; mark them paid when you're paid."
        band={{ site, note: `${registrations.filter((r) => r.status === "pending").length} waiting for review.`, below: tabs,
          notice: error && <p className="error-text" role="alert">{error}</p> }}
        listTitle="Registrations"
        rowOpens
        rowClass={(r) => (ACTIVE_REGISTRATIONS.includes(r.status) ? "" : "past")}
        toolbar={<RegFilters programs={programs} program={program} setProgram={setProgram} status={status} setStatus={setStatus} />}
        items={shown}
        rowKey={(r) => r.registration_id}
        compact
        columns={registrationColumns(x)}
        rowActions={(r) => (canDecide && ["pending", "waitlisted"].includes(r.status) ? <DecideButtons r={r} busy={busy} accept={accept} quick={quick} /> : null)}
        fields={(r, values) => (r ? editFields(x, r, values) : newFields(x, values))}
        newRecord={{ family_id: "", player_id: "", program_id: "", division_id: "", note: "" }}
        addLabel="Registration"
        canAdd={canManage}
        canDelete={() => canManage}
        emptyText={registrations.length ? "No registrations match." : "No registrations yet. Families register from their portal once a program is Open."}
        deleteMessage={(r) => `${personName(r)}'s registration will be deleted. Decline keeps a record instead.`}
        onSave={(values, r) => saveRegistration(x, values, r)}
        onDelete={async (r) => {
          await api.deleteRegistration(site.site_id, r.registration_id);
          setClub((c) => ({ ...c, registrations: (c.registrations || []).filter((row) => row.registration_id !== r.registration_id) }));
        }}
      />
      {asking ? <AcceptModal asking={asking} setAsking={setAsking} x={x} quick={quick} /> : null}
    </>
  );
}

// A random code, easy to read out: no 0/O or 1/I/L.
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomCode(used) {
  while (true) {
    const letters = Array.from(crypto.getRandomValues(new Uint32Array(8)), (n) => CODE_LETTERS[n % CODE_LETTERS.length]).join("");
    const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    if (!used.includes(code)) return code;
  }
}

// Discount codes (admins and Accounting; Club Managers read them): a percent
// or an amount off one program's registration fee, families' bills, or both;
// for any family or just one; with an end date and limits. A used code can't
// be deleted, only turned off.
const WORKS_ON = [["registration", "A program's registration fee"], ["bills", "Family bills"], ["both", "The program and family bills"]];
function DiscountsView({ club, setClub, canSetFees, tabs }) {
  const { site, programs = [], discounts = [], families = [] } = club;
  const [notice, setNotice] = useState("");
  const programName = (id) => programs.find((p) => p.program_id === id)?.name || "Deleted program";
  const programNames = (ids) => ids.map(programName).join(", ");
  const familyName = (id) => {
    const parent = families.find((f) => f.family_id === id)?.parent;
    return parent ? lastFirst(parent) || parent.email || "Family" : "Deleted family";
  };
  const familyOptions = [["", "Any family"], ...families.map((f) => [f.family_id, familyName(f.family_id)]).sort((a, b) => a[1].localeCompare(b[1]))];
  const items = discounts.map((d) => {
    const applies = d.applies?.length ? d.applies : ["registration"];
    return {
      ...d,
      amount: d.kind === "percent" ? String(d.percent || "") : toDollars(d.amount_cents),
      max_uses: d.max_uses ? String(d.max_uses) : "",
      per_family: d.per_family ? String(d.per_family) : "",
      works_on: applies.length > 1 ? "both" : applies[0],
      program: (d.program_ids || []).join(","), // an older code may have several
      family_id: d.family_id || "",
      status: d.active ? "on" : "off",
    };
  });
  const ended = (d) => !d.active || (!!d.expires && d.expires < todayIso());
  const off = (d) => (d.kind === "percent" ? `${d.percent}% off` : `$${toDollars(d.amount_cents)} off`);
  return (
    <RecordSection
      title="Discount codes"
      intro="Families enter a code when they register (off the registration fee, not monthly fees), or on their Billing statement (a credit off what they owe), as each code allows. One that's off or ended is gray."
      band={{ site, note: `${some(discounts.filter((d) => !ended(d)).length, "code")} families can use.`, below: tabs, notice: notice && <p className="error-text" role="alert">{notice}</p> }}
      listTitle="Discount codes"
      compact
      rowOpens
      rowClass={(d) => (ended(d) ? "past" : "")}
      items={[...items].sort((a, b) => a.code.localeCompare(b.code))}
      rowKey={(d) => d.code}
      columns={[
        { label: "Code", lead: true, render: (d) => <span className="game-name"><strong>{d.code}</strong>{d.note ? <NoteIcon text={d.note} /> : null}</span> },
        { label: "Discount", render: off },
        {
          label: "Works on",
          render: (d) => (
            <span className="clip">
              {[d.works_on !== "bills" && (d.program ? programNames(d.program_ids) : "Every program"), d.works_on !== "registration" && "Bills"].filter(Boolean).join(" + ")}
            </span>
          ),
        },
        { label: "Family", render: (d) => <span className="clip">{d.family_id ? familyName(d.family_id) : "Any"}</span> },
        { label: "Used", named: true, render: (d) => <span className="one-line">{`${d.uses || 0}${d.max_uses ? ` of ${d.max_uses}` : ""}`}</span> },
        { label: "Ends", named: true, render: (d) => <span className="one-line">{d.expires ? formatDate(d.expires) : "—"}</span> },
        { label: "Status", render: (d) => <span className={d.active ? "pill pill-live" : "pill"}>{d.active ? "On" : "Off"}</span> },
      ]}
      fields={(d, values) => [
        d
          ? { name: "code", label: "Code", readOnly: true, half: true }
          : { name: "code", label: "Code", half: true, hint: "3-20 letters, digits or dashes. Families type it (any case).",
              control: (value, onChange) => (
                <span className="code-field">
                  <input aria-label="Code" value={value || ""} maxLength={20} placeholder="e.g. SIBLING10" onChange={(e) => onChange(e.target.value.toUpperCase())} />
                  <IconButton icon="shuffle" label="Make a random code" onClick={() => onChange(randomCode(discounts.map((x) => x.code)))} />
                </span>
              ) },
        { name: "status", label: "Status", type: "select", options: [["on", "On"], ["off", "Off"]], half: true, hint: "Families can use it while it's on." },
        { name: "kind", label: "Discount", type: "select", options: [["percent", "Percent off"], ["amount", "Amount off"]], half: true },
        { name: "amount", label: values?.kind === "amount" ? "Dollars off" : "Percent off", placeholder: "e.g. 10", half: true },
        { name: "works_on", label: "Works on", type: "select", options: WORKS_ON, half: true, hint: "On a bill, it's a credit in Billing." },
        { name: "program", label: "Program", type: "select", half: true, showIf: (v) => v.works_on !== "bills",
          options: [["", "Choose a program"], ...(d?.program.includes(",") ? [[d.program, programNames(d.program_ids)]] : []), ...programs.map((p) => [p.program_id, p.name])] },
        { name: "family_id", label: "Family", type: "select", half: true,
          options: d?.family_id && !families.some((f) => f.family_id === d.family_id) ? [...familyOptions, [d.family_id, "Deleted family"]] : familyOptions },
        { name: "expires", label: "Last day", type: "date", half: true, hint: "Blank = no end." },
        { name: "max_uses", label: "Total uses", type: "number", min: 0, placeholder: "No limit", half: true },
        { name: "per_family", label: "Uses per family", type: "number", min: 0, placeholder: "No limit", half: true },
        { name: "note", label: "Note (staff only)", placeholder: "e.g. Siblings after the first" },
      ]}
      newRecord={{ code: "", status: "on", kind: "percent", amount: "", works_on: "registration", program: "", family_id: "", expires: "", max_uses: "", per_family: "", note: "" }}
      addLabel="Code"
      emptyText={canSetFees ? "No discount codes yet." : "No discount codes yet. Admins and Accounting add them."}
      canAdd={canSetFees}
      canEdit={() => canSetFees}
      canDelete={(d) => canSetFees && !d.uses}
      deleteMessage={(d) => `${d.code} will be deleted.`}
      onSave={async (values, d) => {
        const active = values.status === "on";
        const registering = values.works_on !== "bills";
        if (registering && active && !values.program) throw new Error("Choose the program this code is for.");
        const amount = values.kind === "percent" ? { percent: Number(values.amount) || 0 } : { amount_cents: toCents(values.amount, "Amount off") };
        const body = {
          kind: values.kind, ...amount, program_ids: registering && values.program ? values.program.split(",") : [], expires: values.expires,
          max_uses: Number(values.max_uses) || 0, per_family: Number(values.per_family) || 0, active, note: values.note,
          applies: values.works_on === "both" ? ["registration", "bills"] : [values.works_on], family_id: values.family_id,
        };
        // A server from before codes could be for one family would let every
        // family use it: there, it's saved turned off.
        const held = active && !!values.family_id;
        const save = (b, code) => (code ? api.updateDiscount(site.site_id, code, b) : api.createDiscount(site.site_id, { ...b, code: values.code }));
        let saved = await save(held ? { ...body, active: false } : body, d?.code);
        const keeps = saved.family_id !== undefined;
        if (held && keeps) saved = await save(body, saved.code);
        setNotice(values.family_id && !keeps ? `${saved.code} is saved but off: codes for one family need this update deployed first.` : "");
        setClub((c) => ({ ...c, discounts: replaceIn(c.discounts || [], "code", saved) }));
      }}
      onDelete={async (d) => {
        await api.deleteDiscount(site.site_id, d.code);
        setClub((c) => ({ ...c, discounts: (c.discounts || []).filter((x) => x.code !== d.code) }));
      }}
    />
  );
}

export default function RegistrationAdmin({ club, setClub, canManage = true, canSetFees = true, canDecide = canManage, canCodes = canSetFees }) {
  const [view, setView] = useState("programs");
  // The edit form takes fees in dollars.
  const forForm = {
    ...club,
    registrations: (club.registrations || []).map((r) => ({ ...r, fee: toDollars(r.fee_cents), monthly: toDollars(r.monthly_cents) })),
  };
  const pending = (club.registrations || []).filter((r) => r.status === "pending").length;
  const tabs = (
    <BandTabs label="Registration" value={view} onChange={setView} tabs={[
      ["programs", "Programs", "clipboard", some((club.programs || []).length, "program")],
      ["registrations", "Registrations", "users", pending ? `${pending} pending` : some((club.registrations || []).length, "registration")],
      ["discounts", "Discount codes", "tag", some((club.discounts || []).length, "code")],
      ["seasons", "Seasons", "calendar", some((club.seasons || []).length, "season")],
    ]} />
  );
  return (
    <>
      {view === "registrations" && <RegistrationsView club={forForm} setClub={setClub} canManage={canManage} canSetFees={canSetFees} canDecide={canDecide} tabs={tabs} />}
      {view === "programs" && <ProgramsView club={club} setClub={setClub} canSetFees={canSetFees} canManage={canManage} tabs={tabs} />}
      {view === "discounts" && <DiscountsView club={club} setClub={setClub} canSetFees={canCodes} tabs={tabs} />}
      {view === "seasons" && <SeasonsSection club={club} setClub={setClub} readOnly={!canManage} tabs={tabs} />}
    </>
  );
}
