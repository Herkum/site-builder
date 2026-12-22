import { useEffect, useState } from "react";
import { api } from "../api.js";
import { money, personName, priceText, statusClass, statusLabel } from "../registration.js";
import { formatDate } from "./ClubSections.jsx";
import { Modal } from "./Modal.jsx";

// Parents' Registration (registrations Lambda): the club's open
// programs, registering a child (one they have or a new one), and their
// registrations, which they may withdraw until the club accepts. No
// payment here yet: the club records the fee and marks it paid.
// One entry per child: the family lists a row per team they play on.
function uniqueChildren(children) {
  const seen = new Map();
  for (const c of children) {
    const key = `${c.family_id}|${personName(c).toLowerCase()}`;
    const known = seen.get(key);
    if (known) known.teams.push(c.team);
    else seen.set(key, { ...c, teams: [c.team] });
  }
  return [...seen.values()];
}

// Pending, waitlisted and accepted registrations count; withdrawn and
// declined ones free the division up again.
const ACTIVE = ["pending", "waitlisted", "accepted"];
const isActive = (r) => ACTIVE.includes(r.status);
const isChild = (r, c) => r.family_id === c.family_id && (r.player_id === c.player_id || personName(r).toLowerCase() === personName(c).toLowerCase());
const taken = (registrations, divisionId, c) => registrations.some((r) => isActive(r) && r.division_id === divisionId && isChild(r, c));

// Registers a child (`preset`, or one picked here, or a new one) for one of
// the program's divisions (`division`, or one picked here).
function RegisterModal({ siteId, data, program, division: first, preset, onClose, onDone }) {
  const children = uniqueChildren(data.children);
  const [familyId, setFamilyId] = useState(preset?.family_id || data.families[0]?.family_id || "");
  const [divisionId, setDivisionId] = useState(first?.division_id || program.divisions[0]?.division_id || "");
  const division = program.divisions.find((d) => d.division_id === divisionId) || program.divisions[0];
  const mine = children.filter((c) => c.family_id === familyId && !taken(data.registrations, divisionId, c));
  const [playerId, setPlayerId] = useState(preset?.player_id || (first ? mine[0]?.player_id : "") || "new");
  const [child, setChild] = useState({ first_name: "", last_name: "", birth_date: "" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = { program_id: program.program_id, division_id: division.division_id, family_id: familyId, note };
      onDone(await api.register(siteId, playerId === "new" ? { ...body, child } : { ...body, player_id: playerId }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Register for ${program.name}`}
      onClose={onClose}
      footer={
        <>
          {error && <span className="modal-footer-error">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "Submitting…" : division.full ? "Join the waitlist" : "Submit registration"}
          </button>
        </>
      }
    >
      <div className="reg-summary">
        <strong>
          {program.name} · {division.name}
        </strong>
        {division.schedule && <span>{division.schedule}</span>}
        {program.location && <span>{program.location}</span>}
      </div>
      <div className="stack">
        {!first && program.divisions.length > 1 && (
          <label className="field">
            Division
            <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
              {program.divisions.map((d) => (
                <option key={d.division_id} value={d.division_id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {data.families.length > 1 && !preset && (
          <label className="field">
            Family
            <select
              value={familyId}
              onChange={(e) => {
                setFamilyId(e.target.value);
                setPlayerId("new");
              }}
            >
              {data.families.map((f) => (
                <option key={f.family_id} value={f.family_id}>
                  {f.name || "Family"}
                </option>
              ))}
            </select>
          </label>
        )}
        {!preset && (
        <label className="field">
          Child
          <select value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            {mine.map((c) => (
              <option key={c.player_id} value={c.player_id}>
                {personName(c)}
                {c.teams.filter(Boolean).length ? ` · ${c.teams.filter(Boolean).join(", ")}` : ""}
              </option>
            ))}
            <option value="new">Add a child…</option>
          </select>
        </label>
        )}
        {playerId === "new" && (
          <div className="field-grid">
            <label className="field half">
              First name
              <input value={child.first_name} maxLength={50} onChange={(e) => setChild({ ...child, first_name: e.target.value })} />
            </label>
            <label className="field half">
              Last name
              <input value={child.last_name} maxLength={50} onChange={(e) => setChild({ ...child, last_name: e.target.value })} />
            </label>
            <label className="field half">
              Birth date
              <input type="date" value={child.birth_date} onChange={(e) => setChild({ ...child, birth_date: e.target.value })} />
            </label>
          </div>
        )}
        <label className="field">
          Note for the club (optional)
          <textarea rows={2} maxLength={500} value={note} placeholder="e.g. Plays up a year, needs a size M jersey" onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <div className="reg-cost">
        <div className="reg-line">
          <span>Registration fee</span>
          <strong>{money(division.fee_cents)}</strong>
        </div>
        {division.monthly_cents > 0 && (
          <div className="reg-line">
            <span>Monthly fee</span>
            <strong>
              {money(division.monthly_cents)}/month{division.months ? ` × ${division.months}` : ""}
            </strong>
          </div>
        )}
        {division.monthly_cents > 0 && division.months > 0 && (
          <div className="reg-line">
            <span>Total</span>
            <strong>{money(division.fee_cents + division.monthly_cents * division.months)}</strong>
          </div>
        )}
      </div>
      <p className="muted small">
        {division.full
          ? "This division is full: you'll join the waitlist, and the club will let you know if a spot opens."
          : "The club reviews each registration. No payment is taken here; the club will tell you how to pay."}
      </p>
    </Modal>
  );
}

const programStatus = (program) =>
  program.state === "open" ? "Open" : program.state === "upcoming" ? `Opens ${formatDate(program.registration_opens)}` : "Closed";

// Parents' Registration, laid out like Players: programs in a directory
// (open ones, or the ones the family registered for), the selected one
// beside it with each child's registrations and the divisions they can
// still sign up for (a child may take several divisions, each once).
function ProgramProfile({ siteId, program, data, setData, onRegister }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const open = program.state === "open";
  const status = programStatus(program);
  const active = data.registrations.filter((r) => r.program_id === program.program_id && isActive(r));
  const children = uniqueChildren(data.children);
  // Registrations for a child the portal no longer lists still show.
  const others = active.filter((r) => !children.some((c) => isChild(r, c)));
  const groups = [
    ...children.map((c) => ({ key: c.player_id, child: c, name: personName(c), teams: c.teams.filter(Boolean), regs: active.filter((r) => isChild(r, c)) })),
    ...others.map((r) => ({ key: r.registration_id, name: personName(r), teams: [], regs: [r] })),
  ];

  async function withdraw(r) {
    setBusy(r.registration_id);
    setError("");
    try {
      const saved = await api.withdrawRegistration(siteId, r.registration_id);
      setData((d) => ({ ...d, registrations: d.registrations.map((x) => (x.registration_id === saved.registration_id ? saved : x)) }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  const price = (d) => (
    <div className="reg-price">
      <strong>{d.fee_cents || !d.monthly_cents ? money(d.fee_cents) : `${money(d.monthly_cents)}/month`}</strong>
      <span className="muted small">
        {d.fee_cents > 0 && d.monthly_cents > 0 && `+ ${money(d.monthly_cents)}/month${d.months ? ` × ${d.months}` : ""} · `}
        {d.full ? "Full · waitlist" : "Per player"}
      </span>
    </div>
  );

  return (
    <article className="player-profile">
      <div className="players-heading">
        <div>
          <h2>{program.name}</h2>
          <span className="muted">{program.season || "Program"}</span>
        </div>
        <span className={open ? "pill reg-open" : "pill"}>{status}</span>
      </div>
      <dl className="player-stats">
        <div><dt>Dates</dt><dd>{program.start_date || program.end_date ? `${formatDate(program.start_date)} – ${formatDate(program.end_date)}` : "—"}</dd></div>
        <div><dt>Location</dt><dd>{program.location || "—"}</dd></div>
        <div><dt>Register by</dt><dd>{program.registration_closes ? formatDate(program.registration_closes) : "—"}</dd></div>
        <div><dt>Divisions</dt><dd>{program.divisions.length}</dd></div>
      </dl>
      {program.summary && <p>{program.summary}</p>}
      <section>
        <div className="players-heading">
          <h3>Your registrations</h3>
          {open && program.divisions.length > 0 && (
            <button className="btn btn-sm" onClick={() => onRegister({ program })}>+ Register another child</button>
          )}
        </div>
        {groups.map((g) => {
          const available = open && g.child ? program.divisions.filter((d) => !g.regs.some((r) => r.division_id === d.division_id)) : [];
          if (!g.regs.length && !available.length) return null;
          return (
            <div className="reg-child" key={g.key}>
              <h4>
                {g.name}
                {g.teams.length > 0 && <span className="muted small"> · {g.teams.join(", ")}</span>}
              </h4>
              {g.regs.map((r) => {
                const division = program.divisions.find((d) => d.division_id === r.division_id);
                return (
                  <div className="reg-division reg-mine" key={r.registration_id}>
                    <strong>{division?.name || "Division"}</strong>
                    <span>{division?.schedule || ""}</span>
                    <div className="reg-price">
                      <strong>{priceText(r, true)}</strong>
                      <span className="muted small">{r.fee_cents ? (r.paid ? "Registration fee paid" : "Registration fee not paid yet") : ""}</span>
                    </div>
                    <span className="reg-actions">
                      <span className={statusClass(r.status)}>{statusLabel(r.status)}</span>
                      {r.status !== "accepted" && (
                        <button className="btn btn-sm btn-ghost" disabled={busy === r.registration_id} onClick={() => withdraw(r)}>
                          Withdraw
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {available.map((d) => (
                <div className="reg-division" key={d.division_id}>
                  <strong>{d.name}</strong>
                  <span>{[d.team, d.schedule].filter(Boolean).join(" · ")}</span>
                  {price(d)}
                  <button className="btn btn-primary btn-sm" aria-label={`Register ${g.name} for ${program.name} ${d.name}`}
                    onClick={() => onRegister({ program, division: d, preset: g.child })}>
                    {d.full ? "Waitlist" : "Register"}
                  </button>
                </div>
              ))}
            </div>
          );
        })}
        {!active.length && !open && <p className="muted small">{status === "Closed" ? "Registration is closed." : `Registration ${status.toLowerCase()}.`}</p>}
        {!groups.length && open && <p className="muted small">Register a child to get started.</p>}
        {error && <p className="error-text">{error}</p>}
      </section>
    </article>
  );
}

export default function Registration({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [registering, setRegistering] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api.getMyRegistrations(siteId).then(setData, (e) => setError(e.message));
  }, [siteId]);

  function done({ players, ...saved }) {
    setData((d) => ({
      ...d,
      registrations: [...d.registrations, saved],
      // A child added while registering is now one of the family's.
      children: [...d.children, ...(players || []).map((p) => ({ family_id: saved.family_id, player_id: p.player_id, first_name: p.first_name, last_name: p.last_name, team: "" }))],
    }));
    setNotice(
      saved.status === "waitlisted"
        ? `${personName(saved)} is on the waitlist. The club will let you know if a spot opens.`
        : `${personName(saved)}'s registration was sent. The club will review it.`
    );
    setRegistering(null);
    setSelected(saved.program_id);
  }

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const mineBy = (id) => data.registrations.filter((r) => r.program_id === id && isActive(r));
  const available = data.programs.filter((p) => p.state !== "closed");
  // Closed programs come only for registrations' names, so show them under
  // My registrations.
  const shownView = view || (available.length || !data.registrations.some(isActive) ? "open" : "mine");
  const programs = (shownView === "mine" ? data.programs.filter((p) => mineBy(p.program_id).length) : available)
    .filter((p) => [p.name, p.season, p.location].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const program = programs.find((p) => p.program_id === selected) || programs[0];

  return (
    <div className="players-page">
      <div className="players-heading">
        <h1>Registration</h1>
      </div>
      <p className="muted">Register your children for the club's programs. The club reviews each registration; no payment is taken here.</p>
      {notice && (
        <p className="reg-notice" role="status">
          {notice}
        </p>
      )}
      <div className="player-layout">
        <aside className="player-directory">
          <input type="search" aria-label="Search programs" placeholder="Program, season or location" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Show" value={shownView} onChange={(e) => setView(e.target.value)}>
            <option value="open">Open programs</option>
            <option value="mine">My registrations ({data.registrations.filter(isActive).length})</option>
          </select>
          <div className="player-list" aria-label="Programs">
            {programs.map((p) => {
              const count = mineBy(p.program_id).length;
              return (
                <button key={p.program_id} aria-pressed={program === p} onClick={() => setSelected(p.program_id)}>
                  <strong>{p.name}</strong>
                  <span>{[p.season, programStatus(p), count && `${count} registered`].filter(Boolean).join(" · ")}</span>
                </button>
              );
            })}
          </div>
        </aside>
        {program ? (
          <ProgramProfile key={program.program_id} siteId={siteId} program={program} data={data} setData={setData} onRegister={setRegistering} />
        ) : (
          <p className="muted">
            {search ? "No programs match this search." : shownView === "mine" ? "No registrations yet. Pick an open program to register a child." : "No programs are open for registration right now."}
          </p>
        )}
      </div>
      {registering && <RegisterModal siteId={siteId} data={data} {...registering} onClose={() => setRegistering(null)} onDone={done} />}
    </div>
  );
}
