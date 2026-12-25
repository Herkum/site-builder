import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { STATUSES, overrideDollars, personName, priceText, statusClass, statusLabel, toCents, toDollars } from "../registration.js";
import { teamLabel } from "../teams.js";
import RecordSection from "./RecordSection.jsx";
import { SeasonsSection, familyGuardians, formatDate, replaceIn } from "./ClubSections.jsx";

// Admins' Registration section (registrations Lambda): the programs families
// register for, their registrations to review (accept puts the child on the
// division's team), and seasons. Accepting posts the registration fee to
// the family's Billing ledger; payments are recorded in Billing, and the
// Billing column shows each fee's status from there.
const FEE_LABELS = { paid: "Paid", partial: "Partly paid", due: "Billed", overdue: "Overdue" };
const FEE_CLASS = { paid: "pill pill-live", partial: "pill", due: "pill", overdue: "pill pill-danger" };
const VIEWS = [
  ["programs", "Programs"],
  ["registrations", "Registrations"],
  ["discounts", "Discount codes"],
  ["seasons", "Seasons"],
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
const ACTIVE = ["pending", "accepted", "waitlisted"];

const isoDay = (ms) => (ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "");

// No overlap in who writes what: canManage (admins, Club Managers) edits
// everything but fees; canSetFees (admins, Accounting) edits fees. Each sees
// the other's fields read-only.
const optionLabel = (options) => (v) => options.find(([value]) => value === v)?.[1] || "—";
const locked = (field, display = (v) => v || "—") => ({ ...field, readOnly: true, display });

function ProgramsView({ club, setClub, canSetFees, canManage }) {
  const { site, seasons = [], teams = [], programs = [], registrations = [], families = [] } = club;
  const familyOptions = families.map((f) => [f.family_id, f.parent?.name || f.parent?.email || "Family"])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const seasonName = (id) => seasons.find((s) => s.season_id === id)?.name || "—";
  const counts = (id) => registrations.filter((r) => r.program_id === id && ACTIVE.includes(r.status)).length;
  const feeLock = canSetFees ? {} : { readOnly: true, display: (v) => (v ? `$${v}` : "—") };
  // Everything but fees, for those who don't manage Registration (Accounting).
  const lock = (field, display) => (canManage ? field : locked(field, display));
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
    waivers: p.waivers || [],
    questions: (p.questions || []).map((q) => ({ ...q, options: (q.options || []).join("\n") })),
    donation_on: !!p.donation?.on,
    donation_amounts: (p.donation?.amounts || []).map((a) => toDollars(a)).join(", "),
    donation_message: p.donation?.message || "",
    invite_only: !!p.invite_only,
    invited_families: p.invited_families || [],
    invited_teams: p.invited_teams || [],
  }));
  // Donations: only for clubs marked non-profit in Club Info.
  const nonprofit = site.info?.nonprofit === "on";
  const dollars = (text, what) => (String(text ?? "").trim() === "" ? "" : toCents(text, what));
  const teamOptions = [["", "No team (a camp or clinic)"], ...teams.map((t) => [t.team_id, teamLabel(t)])];

  return (
    <RecordSection
      title="Programs"
      intro="What families register for: a program in a season, with divisions to choose from. A division with a team puts accepted children on that team's roster."
      items={items}
      rowKey={(p) => p.program_id}
      columns={[
        { label: "Program", render: (p) => <><strong>{p.name}</strong>{p.invite_only && <span className="pill">Invite only</span>}</> },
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
        lock({ name: "name", label: "Program name", placeholder: "e.g. Spring club teams" }),
        lock({ name: "season_id", label: "Season", type: "select", half: true, options: [["", "No season"], ...seasons.map((s) => [s.season_id, s.name])] }, seasonName),
        lock({ name: "status", label: "Status", type: "select", half: true, options: PROGRAM_STATUSES }, optionLabel(PROGRAM_STATUSES)),
        lock({ name: "registration_opens", label: "Registration opens", type: "date", half: true, hint: "Blank = the season's date (or now)." }, (v) => formatDate(v) || "—"),
        lock({ name: "registration_closes", label: "Registration closes", type: "date", half: true, hint: "Blank = the season's date (or no end)." }, (v) => formatDate(v) || "—"),
        { name: "fee", label: "Registration fee ($)", placeholder: "e.g. 150", half: true, hint: "Paid once when registering.", ...feeLock },
        { name: "monthly", label: "Monthly fee ($)", placeholder: "e.g. 90", half: true, ...feeLock },
        { name: "months", label: "Months", type: "number", min: 0, placeholder: "Until they withdraw", half: true, hint: "How many monthly payments. Blank = every month until they withdraw.", ...feeLock },
        lock({ name: "invite_only", label: "Who can register", type: "checkbox", text: "Invite only (not on the website)",
          hint: "Only invited families see it, and they get an email while it's open." }, (v) => (v ? "Invite only" : "Every family")),
        lock({ name: "invited_teams", label: "Invite families on these teams", type: "checklist", options: teams.map((t) => [t.team_id, teamLabel(t)]),
          showIf: (v) => v.invite_only }, (v) => (v?.length ? `${v.length} team(s)` : "—")),
        lock({ name: "invited_families", label: "Invite these families", type: "checklist", options: familyOptions,
          showIf: (v) => v.invite_only }, (v) => (v?.length ? `${v.length} family(ies)` : "—")),
        lock({ name: "location", label: "Location", placeholder: "e.g. Northside Fieldhouse" }),
        lock({ name: "summary", label: "Description", type: "textarea", placeholder: "What's included, practice times, what to bring" }),
        {
          name: "divisions",
          label: "Divisions",
          type: "list",
          itemLabel: "Division",
          addLabel: "Add division",
          collapsible: true,
          fixed: !canManage,
          itemTitle: (d) => [d.name, d.fee && `$${d.fee}`, d.monthly && `$${d.monthly}/mo`].filter(Boolean).join(" · "),
          newItem: { division_id: "", name: "", team_id: "", fee: "", monthly: "", capacity: "", schedule: "" },
          fields: [
            lock({ name: "name", label: "Division", placeholder: "e.g. 12U Boys", half: true }),
            lock({ name: "team_id", label: "Team", type: "select", options: teamOptions, half: true }, optionLabel(teamOptions)),
            { name: "fee", label: "Registration fee ($)", placeholder: "Program's", half: true, hint: "Blank = the program's fee.", ...feeLock },
            { name: "monthly", label: "Monthly fee ($)", placeholder: "Program's", half: true, hint: "Blank = the program's monthly fee.", ...feeLock },
            lock({ name: "capacity", label: "Capacity", type: "number", min: 0, placeholder: "No limit", half: true, hint: "Once this many are accepted, new registrations join the waitlist." }, (v) => v || "No limit"),
            lock({ name: "schedule", label: "Schedule", placeholder: "e.g. Mon & Wed · 5:30–7 PM" }),
          ],
        },
        {
          name: "waivers",
          label: "Waivers",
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
          label: "Questions",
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
        lock({
          name: "donation_on",
          label: "Donation",
          type: "checkbox",
          text: "Ask for a donation when families pay at registration",
          disabled: !nonprofit,
          hint: nonprofit ? "Optional for families, paid only at checkout, never billed." : "Turn on “Non-profit” in Club Info first.",
        }, (v) => (v ? "Asks for a donation" : "No donation ask")),
        lock({ name: "donation_amounts", label: "Suggested amounts ($)", placeholder: "e.g. 25, 50, 100", half: true, showIf: (v) => v.donation_on }),
        lock({ name: "donation_message", label: "Message", placeholder: "e.g. Help a family that can't afford fees", half: true, showIf: (v) => v.donation_on }),
      ]}
      newRecord={{ name: "", season_id: seasons[0]?.season_id || "", status: "draft", registration_opens: "", registration_closes: "", location: "", summary: "", divisions: [], waivers: [], questions: [], donation_on: false, donation_amounts: "", donation_message: "", invite_only: false, invited_families: [], invited_teams: [] }}
      addLabel="Program"
      emptyText="No programs yet. Add one, give it divisions, then set it to Open."
      canAdd={canManage}
      canDelete={(p) => canManage && !registrations.some((r) => r.program_id === p.program_id)}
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
        const amounts = values.donation_amounts.split(",").map((a) => a.trim()).filter(Boolean).map((a) => toCents(a, "Suggested donation"));
        const body = {
          name, season_id, status, registration_opens, registration_closes, location, summary, divisions,
          waivers: values.waivers.map(({ waiver_id, title, text }) => ({ waiver_id, title, text })),
          questions: values.questions.map(({ question_id, label, kind, options, required }) => ({
            question_id, label, kind, required: !!required,
            options: kind === "choice" ? String(options || "").split("\n").map((o) => o.trim()).filter(Boolean) : [],
          })),
          donation: { on: !!values.donation_on && nonprofit, amounts, message: values.donation_message },
          invite_only: !!values.invite_only,
          invited_families: values.invited_families || [],
          invited_teams: values.invited_teams || [],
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

// canManage: admins and Club Managers (accept, waitlist, decline, move,
// notes); Accounting only sets fees.
function RegistrationsView({ club, setClub, canManage, canSetFees }) {
  const { site, programs = [], registrations = [], families = [], players = [], teams = [] } = club;
  const [program, setProgram] = useState("");
  const [status, setStatus] = useState("active");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // registration_id -> its live fee charge in Billing (status, paid_cents).
  // From Billing: each registration's fee charge, and which were paid at
  // registration. Club Managers can't read Billing (billingOff).
  const [charges, setCharges] = useState({});
  const [prepaid, setPrepaid] = useState(new Set());
  const [billingOff, setBillingOff] = useState(false);
  const loadCharges = useCallback(
    () =>
      api.getBilling(site.site_id).then(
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
    [site.site_id]
  );
  useEffect(() => {
    loadCharges();
  }, [loadCharges]);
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
  const keep = ({ players: changed = [], family, ...saved }) => {
    loadCharges(); // accepting or moving a child may bill (or re-bill) the fee
    return setClub((c) => {
      const nextFamilies = family ? replaceIn(c.families || [], "family_id", family) : c.families || [];
      let nextPlayers = changed.reduce((list, p) => replaceIn(list, "player_id", p), c.players);
      if (family || changed.length) nextPlayers = nextPlayers.map((p) => ({ ...p, guardians: familyGuardians(nextFamilies, p.player_id) }));
      return { ...c, families: nextFamilies, players: nextPlayers, registrations: replaceIn(c.registrations || [], "registration_id", saved) };
    });
  };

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
            label: "Billing",
            render: (r) => {
              const charge = charges[r.registration_id];
              if (billingOff) return <span className="muted small">{r.discount_code ? `Code ${r.discount_code}` : "—"}</span>;
              if (!charge && prepaid.has(r.registration_id)) {
                return <span className="pill pill-live">{ACTIVE.includes(r.status) ? "Paid ahead" : "Paid ahead · refund?"}</span>;
              }
              if (charge) return <span className={FEE_CLASS[charge.status] || "pill"}>{FEE_LABELS[charge.status] || "Billed"}</span>;
              if (!r.fee_cents) return <span className="muted small">—</span>;
              return <span className="muted small">{r.status === "accepted" ? "Not in Billing" : "Billed when accepted"}</span>;
            },
          },
        ]}
        rowActions={(r) =>
          canManage && ["pending", "waitlisted"].includes(r.status) && (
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
                { name: "division_id", label: "Division", type: "select", options: divisionOptions(r.program_id), half: true, readOnly: !canManage,
                  display: () => (division(r) || {}).name || "—" },
                canManage
                  ? { name: "status", label: "Status", type: "select", options: STATUSES, half: true,
                      hint: "Accepted puts the child on the division's team. Declining later leaves the roster alone." }
                  : locked({ name: "status", label: "Status", half: true, hint: "Club admins and managers accept, waitlist and decline." }, optionLabel(STATUSES)),
                // Once billed, the fee changes in Billing (void and re-bill).
                charges[r.registration_id] || !canSetFees
                  ? { name: "fee", label: "Registration fee ($)", half: true, readOnly: true,
                      display: () =>
                        charges[r.registration_id]
                          ? `${toDollars(r.fee_cents) || "0"} (in Billing: ${FEE_LABELS[charges[r.registration_id].status] || "billed"})`
                          : toDollars(r.fee_cents) || "0" }
                  : { name: "fee", label: "Registration fee ($)", half: true, hint: "Posted to the family's Billing when accepted." },
                canSetFees
                  ? { name: "monthly", label: "Monthly fee ($)", half: true, hint: "Not billed automatically yet: bill it in Billing." }
                  : { name: "monthly", label: "Monthly fee ($)", half: true, readOnly: true, display: () => toDollars(r.monthly_cents) || "0" },
                ...(r.discount_code
                  ? [{ name: "discount", label: "Discount code", readOnly: true, half: true,
                       display: () => `${r.discount_code}: −$${toDollars(r.discount_cents) || "0"} off $${toDollars(r.list_fee_cents) || "0"}` }]
                  : []),
                ...(prepaid.has(r.registration_id)
                  ? [{ name: "prepaid", label: "Paid at registration", readOnly: true, half: true,
                       display: () => (ACTIVE.includes(r.status) ? "Yes: covers the fee once accepted" : "Yes: credit on the family's account (refund it in Billing)") }]
                  : []),
                { name: "note", label: "Family's note", readOnly: true },
                ...((r.answers || []).length
                  ? [{ name: "answers", label: "Answers", readOnly: true,
                       display: () => (
                         <ul className="reg-answers">
                           {r.answers.map((a) => <li key={a.question_id}><strong>{a.label}:</strong> {a.value === "yes" ? "Yes" : a.value === "no" ? "No" : a.value || "—"}</li>)}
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
                  : programById[r.program_id]?.waivers?.length
                    ? [{ name: "waivers", label: "Waivers signed", readOnly: true, display: () => "None (entered by staff): ask the family to sign" }]
                    : []),
                canManage
                  ? { name: "admin_note", label: "Admin note (not shown to the family)", type: "textarea" }
                  : locked({ name: "admin_note", label: "Admin note (not shown to the family)" }),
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
        canAdd={canManage}
        canDelete={() => canManage}
        emptyText={registrations.length ? "No registrations match." : "No registrations yet. Families register from their portal once a program is Open."}
        deleteMessage={(r) => `${personName(r)}'s registration will be deleted. Decline keeps a record instead.`}
        onSave={async (values, r) => {
          if (r) {
            const { division_id, status: next, admin_note, fee, monthly } = values;
            const fees = division_id === r.division_id
              ? {
                  ...(charges[r.registration_id] || !canSetFees ? {} : { fee_cents: toCents(fee, "Registration fee") }),
                  ...(canSetFees ? { monthly_cents: toCents(monthly, "Monthly fee") } : {}),
                }
              : {}; // a new division brings its own fees
            keep(await api.updateRegistration(site.site_id, r.registration_id, {
              division_id, status: next, admin_note, ...fees, revision: r.revision,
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

// Discount codes (admins and Accounting; Club Managers read them): a percent
// or an amount off the registration fee, for some programs or all, with an
// end date and limits. A used code can't be deleted, only turned off.
function DiscountsView({ club, setClub, canSetFees }) {
  const { site, programs = [], discounts = [] } = club;
  const programName = (id) => programs.find((p) => p.program_id === id)?.name || "Deleted program";
  const items = discounts.map((d) => ({
    ...d,
    amount: d.kind === "percent" ? String(d.percent || "") : toDollars(d.amount_cents),
    max_uses: d.max_uses ? String(d.max_uses) : "",
    per_family: d.per_family ? String(d.per_family) : "",
    applies: d.applies?.length ? d.applies : ["registration"],
  }));
  const APPLIES = { registration: "Registration fees", bills: "Family bills (a credit in Billing)" };
  const off = (d) => (d.kind === "percent" ? `${d.percent}% off` : `$${toDollars(d.amount_cents)} off`);
  return (
    <RecordSection
      title="Discount codes"
      intro="Families enter a code when they register (off the registration fee, not monthly fees), or on their Billing statement (a credit off what they owe), as each code allows."
      items={[...items].sort((a, b) => a.code.localeCompare(b.code))}
      rowKey={(d) => d.code}
      columns={[
        { label: "Code", render: (d) => <strong>{d.code}</strong> },
        { label: "Discount", render: off },
        { label: "Programs", render: (d) => (d.program_ids?.length ? d.program_ids.map(programName).join(", ") : "All") },
        { label: "Works on", render: (d) => d.applies.map((a) => (a === "bills" ? "Bills" : "Registration")).join(", ") },
        { label: "Used", render: (d) => `${d.uses || 0}${d.max_uses ? ` of ${d.max_uses}` : ""}` },
        { label: "Ends", render: (d) => (d.expires ? formatDate(d.expires) : "—") },
        { label: "Status", render: (d) => <span className={d.active ? "pill pill-live" : "pill"}>{d.active ? "On" : "Off"}</span> },
      ]}
      fields={(d) => [
        d
          ? { name: "code", label: "Code", readOnly: true, half: true }
          : { name: "code", label: "Code", placeholder: "e.g. SIBLING10", half: true, hint: "3-20 letters, digits or dashes. Families type it (any case)." },
        { name: "active", type: "checkbox", text: "On (families can use it)", half: true },
        { name: "kind", label: "Discount", type: "select", options: [["percent", "Percent off"], ["amount", "Amount off"]], half: true },
        { name: "amount", label: "Percent or dollars off", placeholder: "e.g. 10", half: true },
        { name: "applies", label: "Works on", type: "checklist", options: Object.entries(APPLIES), hint: "Tick at least one." },
        { name: "program_ids", label: "Programs", type: "checklist", options: programs.map((p) => [p.program_id, p.name]), hint: "Registration only. None ticked: every program." },
        { name: "expires", label: "Last day", type: "date", half: true, hint: "Blank = no end." },
        { name: "max_uses", label: "Total uses", type: "number", min: 0, placeholder: "No limit", half: true },
        { name: "per_family", label: "Uses per family", type: "number", min: 0, placeholder: "No limit", half: true },
        { name: "note", label: "Note (staff only)", placeholder: "e.g. Siblings after the first" },
      ]}
      newRecord={{ code: "", active: true, kind: "percent", amount: "", program_ids: [], expires: "", max_uses: "", per_family: "", note: "", applies: ["registration"] }}
      addLabel="Code"
      emptyText={canSetFees ? "No discount codes yet." : "No discount codes yet. Admins and Accounting add them."}
      canAdd={canSetFees}
      canEdit={() => canSetFees}
      canDelete={(d) => canSetFees && !d.uses}
      deleteMessage={(d) => `${d.code} will be deleted.`}
      onSave={async (values, d) => {
        const amount = values.kind === "percent" ? { percent: Number(values.amount) || 0 } : { amount_cents: toCents(values.amount, "Amount off") };
        const body = {
          kind: values.kind, ...amount, program_ids: values.program_ids || [], expires: values.expires,
          max_uses: Number(values.max_uses) || 0, per_family: Number(values.per_family) || 0, active: values.active === true, note: values.note,
          applies: values.applies || [],
        };
        const saved = d ? await api.updateDiscount(site.site_id, d.code, body) : await api.createDiscount(site.site_id, { ...body, code: values.code });
        setClub((c) => ({ ...c, discounts: replaceIn(c.discounts || [], "code", saved) }));
      }}
      onDelete={async (d) => {
        await api.deleteDiscount(site.site_id, d.code);
        setClub((c) => ({ ...c, discounts: (c.discounts || []).filter((x) => x.code !== d.code) }));
      }}
    />
  );
}

export default function RegistrationAdmin({ club, setClub, canManage = true, canSetFees = true }) {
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
      {view === "registrations" && <RegistrationsView club={forForm} setClub={setClub} canManage={canManage} canSetFees={canSetFees} />}
      {view === "programs" && <ProgramsView club={club} setClub={setClub} canSetFees={canSetFees} canManage={canManage} />}
      {view === "discounts" && <DiscountsView club={club} setClub={setClub} canSetFees={canSetFees} />}
      {view === "seasons" && <SeasonsSection club={club} setClub={setClub} readOnly={!canManage} />}
    </section>
  );
}
