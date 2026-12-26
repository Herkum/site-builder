import { useEffect, useState } from "react";
import { api } from "../api.js";
import { money, personName, priceText, statusClass, statusLabel, termLines } from "../registration.js";
import { formatDate } from "./ClubSections.jsx";
import { Modal } from "./Modal.jsx";
import { DonationPick, cartHref } from "./Cart.jsx";
import { addRegistration, changeCart, useCart } from "../cart.js";

// Parents' Registration (registrations Lambda). A program may have waivers
// to sign, questions to answer and a discount code; once submitted, the fee
// goes in the family's cart (Cart.jsx), to pay with anything else at once;
// unpaid, it's billed when the club accepts. PayModal pays one by itself: a
// donation with a free program, or any fee on a backend without the cart.

// One entry per child (the family has a player row per team).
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
  const [answers, setAnswers] = useState({});
  const [signed, setSigned] = useState({}); // waiver_id -> { agreed, signed_name }
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState(null); // { code, discount_cents, fee_cents } for this division
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const discount = applied && applied.division_id === division.division_id ? applied : null;

  async function applyCode() {
    setError("");
    try {
      const result = await api.checkCode(siteId, { code, program_id: program.program_id, division_id: division.division_id, family_id: familyId });
      setApplied({ ...result, division_id: division.division_id });
    } catch (e) {
      setApplied(null);
      setError(e.message);
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = {
        program_id: program.program_id, division_id: division.division_id, family_id: familyId, note, answers,
        waivers: (program.waivers || []).map((w) => ({ waiver_id: w.waiver_id, ...(signed[w.waiver_id] || {}) })),
        ...(code.trim() ? { code: code.trim() } : {}),
      };
      onDone(await api.register(siteId, playerId === "new" ? { ...body, child } : { ...body, player_id: playerId }), program);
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
        {(division.schedule || program.schedule) && <span>{division.schedule || program.schedule}</span>}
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
        {(program.questions || []).map((q) => (
          <label className="field" key={q.question_id}>
            {q.label}
            {q.required ? " *" : " (optional)"}
            {q.kind === "text" ? (
              <input value={answers[q.question_id] || ""} maxLength={500} onChange={(e) => setAnswers({ ...answers, [q.question_id]: e.target.value })} />
            ) : (
              <select value={answers[q.question_id] || ""} onChange={(e) => setAnswers({ ...answers, [q.question_id]: e.target.value })}>
                <option value="">Choose…</option>
                {(q.kind === "yes_no" ? [["yes", "Yes"], ["no", "No"]] : q.options.map((o) => [o, o])).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            )}
          </label>
        ))}
        <label className="field">
          Note for the club (optional)
          <textarea rows={2} maxLength={500} value={note} placeholder="e.g. Plays up a year, needs a size M jersey" onChange={(e) => setNote(e.target.value)} />
        </label>
        {(program.waivers || []).map((w) => {
          const s = signed[w.waiver_id] || {};
          const set = (patch) => setSigned({ ...signed, [w.waiver_id]: { ...s, ...patch } });
          return (
            <fieldset className="reg-waiver" key={w.waiver_id}>
              <legend>{w.title}</legend>
              <div className="reg-waiver-text" tabIndex={0}>{w.text}</div>
              <label className="check-row">
                <input type="checkbox" checked={!!s.agreed} onChange={(e) => set({ agreed: e.target.checked })} />
                I have read and agree to “{w.title}”.
              </label>
              <label className="field">
                Type your full name to sign
                <input value={s.signed_name || ""} maxLength={100} onChange={(e) => set({ signed_name: e.target.value })} />
              </label>
            </fieldset>
          );
        })}
        {division.fee_cents > 0 && (
          <div className="field">
            Discount code (optional)
            <div className="reg-code">
              <input value={code} maxLength={20} onChange={(e) => { setCode(e.target.value.toUpperCase()); setApplied(null); }} />
              <button type="button" className="btn btn-sm" disabled={!code.trim()} onClick={applyCode}>Apply</button>
            </div>
          </div>
        )}
      </div>
      <div className="reg-cost">
        <div className="reg-line">
          <span>Registration fee</span>
          <strong>{discount ? <><s className="muted">{money(discount.list_fee_cents)}</s> {money(discount.fee_cents)}</> : money(division.fee_cents)}</strong>
        </div>
        {discount && (
          <div className="reg-line">
            <span>Code {discount.code}</span>
            <strong>−{money(discount.discount_cents)}</strong>
          </div>
        )}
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
            <strong>{money((discount ? discount.fee_cents : division.fee_cents) + division.monthly_cents * division.months)}</strong>
          </div>
        )}
      </div>
      <PaymentTerms fees={{ ...division, fee_cents: discount ? discount.fee_cents : division.fee_cents }} terms={data.terms} />
      <p className="muted small">
        {division.full
          ? "It's full: you'll join the waitlist, and the club will let you know if a spot opens."
          : data.online
            ? data.cart
              ? "The club reviews each registration. The registration fee goes in your cart, to pay now or later."
              : "The club reviews each registration. You can pay the registration fee right after you submit, or later from Billing."
            : "The club reviews each registration. The registration fee is billed when the club accepts it."}
      </p>
    </Modal>
  );
}

// When each fee is due, and by when the club must receive it (the club's
// payment terms).
function PaymentTerms({ fees, terms }) {
  const lines = termLines(fees, terms);
  if (!lines.length) return null;
  const dated = lines.some((l) => l.received);
  return (
    <section className="reg-terms">
      <h3>Payment terms</h3>
      <table>
        <thead>
          <tr><th>Fee</th><th>Due</th>{dated && <th>Received by</th>}</tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.fee}><td>{l.fee}</td><td>{l.due}</td>{dated && <td>{l.received || "—"}</td>}</tr>
          ))}
        </tbody>
      </table>
      {fees.monthly_cents > 0 && (
        <p className="muted small">
          Monthly fees start the month your child is accepted, or when the season starts if that&apos;s later, and are added to Billing on the due day.
        </p>
      )}
    </section>
  );
}

// Pay a registration now: its fee, plus a donation when a non-profit club's
// program asks for one (paid only here, never billed). Goes to the online
// checkout; "Later" leaves the fee to be billed when the club accepts.
function PayModal({ siteId, registration, program, onClose }) {
  const donation = program?.donation;
  const fee = registration.fee_cents || 0;
  const [gift, setGift] = useState(0); // null while what's typed isn't an amount
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = fee + gift;

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const checkout = await api.startRegistrationCheckout(siteId, registration.registration_id, gift);
      window.location.hash = checkout.checkout_url;
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={fee ? "Pay the registration fee" : "Make a donation"}
      onClose={onClose}
      footer={
        <>
          {error && <span className="modal-footer-error">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>{fee ? "Pay later" : "No thanks"}</button>
          <button className="btn btn-primary" onClick={pay} disabled={busy || gift === null || total < 100}>
            {busy ? "Opening checkout…" : `Pay ${money(total)}`}
          </button>
        </>
      }
    >
      <div className="reg-cost">
        {fee > 0 && (
          <div className="reg-line">
            <span>{personName(registration)} · registration fee</span>
            <strong>{money(fee)}</strong>
          </div>
        )}
        {gift > 0 && (
          <div className="reg-line">
            <span>Donation</span>
            <strong>{money(gift)}</strong>
          </div>
        )}
      </div>
      {donation && <DonationPick donation={donation} onChange={setGift} />}
      <p className="muted small">If the club declines the registration, the fee stays as credit on your family's account until the club refunds it.</p>
    </Modal>
  );
}

const programStatus = (program) =>
  program.state === "open" ? "Open" : program.state === "upcoming" ? `Opens ${formatDate(program.registration_opens)}` : "Closed";

// The selected program: per child, their active registrations and the
// divisions still open to them (several per program, each once).
function ProgramProfile({ siteId, program, data, setData, onRegister, onPay }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cart = useCart(siteId);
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
                    <span>{division?.schedule || program.schedule || ""}</span>
                    <div className="reg-price">
                      <strong>{priceText(r, true)}</strong>
                      <span className="muted small">
                        {r.paid_ahead
                          ? "Paid"
                          : r.fee_cents
                            ? r.status === "accepted"
                              ? "Registration fee: see Billing"
                              : data.cart && r.pay_now ? "Or billed when the club accepts" : "Billed when the club accepts"
                            : ""}
                        {r.discount_code ? ` · code ${r.discount_code}` : ""}
                      </span>
                    </div>
                    <span className="reg-actions">
                      <span className={statusClass(r.status)}>{statusLabel(r.status)}</span>
                      {r.pay_now && r.fee_cents > 0 && data.cart ? (
                        cart.registrations.includes(r.registration_id)
                          ? <a className="btn btn-sm" href={cartHref(siteId)}>In your cart</a>
                          : <button className="btn btn-sm btn-primary" onClick={() => changeCart(siteId, (c) => addRegistration(c, r.registration_id))}>Add to cart</button>
                      ) : r.pay_now && (
                        <button className="btn btn-sm btn-primary" onClick={() => onPay({ registration: r, program })}>
                          {r.fee_cents ? "Pay now" : "Donate"}
                        </button>
                      )}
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
                  <span>{[d.team, d.schedule || program.schedule].filter(Boolean).join(" · ")}</span>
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

// `onFamilyChanged`: a child added here changed the family (its revision and
// children), so the portal reloads it before My Family or Players save.
export default function Registration({ siteId, onFamilyChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [registering, setRegistering] = useState(null);
  const [paying, setPaying] = useState(null); // { registration, program }
  const [notice, setNotice] = useState("");
  const cart = useCart(siteId);

  useEffect(() => {
    api.getMyRegistrations(siteId).then(setData, (e) => setError(e.message));
  }, [siteId]);

  function done({ players, ...saved }, program) {
    // Offer to pay right away (the fee, and a donation if asked).
    const payable = data.online && (saved.fee_cents > 0 || !!program?.donation);
    const row = { ...saved, pay_now: payable, paid_ahead: false };
    setData((d) => ({
      ...d,
      registrations: [...d.registrations, row],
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
    // A waitlisted child's fee waits too: "Add to cart" is there for it.
    if (payable && data.cart && saved.fee_cents > 0) {
      if (saved.status !== "waitlisted") changeCart(siteId, (c) => addRegistration(c, saved.registration_id));
    } else if (payable) setPaying({ registration: row, program });
    if (players?.length) onFamilyChanged?.();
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
      <p className="muted">
        Register your children for the club's programs. The club reviews each registration
        {data.online ? data.cart ? "; fees go in your cart, so you can pay for everything at once." : "; you can pay the fee when you register or later from Billing." : "; the fee is billed when it's accepted."}
      </p>
      {notice && (
        <p className="reg-notice" role="status">
          {notice}
          {data.cart && cart.registrations.length > 0 && <> <a href={cartHref(siteId)}>Go to your cart</a></>}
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
          <ProgramProfile key={program.program_id} siteId={siteId} program={program} data={data} setData={setData} onRegister={setRegistering} onPay={setPaying} />
        ) : (
          <p className="muted">
            {search ? "No programs match this search." : shownView === "mine" ? "No registrations yet. Pick an open program to register a child." : "No programs are open for registration right now."}
          </p>
        )}
      </div>
      {registering && <RegisterModal siteId={siteId} data={data} {...registering} onClose={() => setRegistering(null)} onDone={done} />}
      {paying && <PayModal siteId={siteId} {...paying} onClose={() => setPaying(null)} />}
    </div>
  );
}
