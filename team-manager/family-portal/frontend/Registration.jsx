// COPY of frontend/src/components/Registration.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useState } from "react";
import {
  ACTIVE_REGISTRATIONS, addRegistration, api, changeCart, dateRange, formatDate, lastFirst, money, personName,
  priceText, statusClass, statusLabel, termLines, useCart,
} from "../../../frontend/src/common.js";
import { BandTabs, ConfirmModal, IconButton, Modal, NoteIcon, RecordSection, some, usePages } from "../../../frontend/src/components/ui.js";
import { DonationPick } from "./Cart.jsx";
import { cartHref } from "./cartData.js";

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

const isActive = (r) => ACTIVE_REGISTRATIONS.includes(r.status);
const isChild = (r, c) => r.family_id === c.family_id && (r.player_id === c.player_id || personName(r).toLowerCase() === personName(c).toLowerCase());
const taken = (registrations, divisionId, c) => registrations.some((r) => isActive(r) && r.division_id === divisionId && isChild(r, c));

// Registers a child (one of the family's, or a new one) for one of the
// program's divisions they aren't registered in yet.
const submitLabel = (busy, division) => (busy ? "Submitting…" : division.full ? "Join the waitlist" : "Submit registration");

function registerNote(division, data) {
  if (division.full) return "It's full: you'll join the waitlist, and the club will let you know if a spot opens.";
  if (!data.online) return "The club reviews each registration. The registration fee is billed when the club accepts it.";
  return data.cart
    ? "The club reviews each registration. The registration fee goes in your cart, to pay now or later."
    : "The club reviews each registration. You can pay the registration fee right after you submit, or later from Billing.";
}

// Which family (when there are several) and child: one of theirs, or a new one.
function ChildPicker({ data, familyId, setFamilyId, mine, playerId, setPlayerId, child, setChild }) {
  return (
    <>
    {data.families.length > 1 ? (
      <label className="field">
        Family
        <select
          value={familyId}
          onChange={(e) => {
            setFamilyId(e.target.value);
            setPlayerId("");
          }}
        >
          {data.families.map((f) => (
            <option key={f.family_id} value={f.family_id}>
              {f.name || "Family"}
            </option>
          ))}
        </select>
      </label>
    ) : null}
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
    {playerId === "new" ? (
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
    ) : null}
    </>
  );
}

function QuestionFields({ questions, answers, setAnswers }) {
  return questions.map((q) => (
    // biome-ignore lint/a11y/noLabelWithoutControl: the label holds an input or a select, picked by the question's kind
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
  ));
}

// Each waiver: its text, "I agree", and a typed name.
function WaiverFields({ waivers, signed, setSigned }) {
  return waivers.map((w) => {
    const s = signed[w.waiver_id] || {};
    const set = (patch) => setSigned({ ...signed, [w.waiver_id]: { ...s, ...patch } });
    return (
      <fieldset className="reg-waiver" key={w.waiver_id}>
        <legend>{w.title}</legend>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable on purpose: keyboard users scroll it or read its tooltip */}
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
  });
}

function CostLines({ division, discount }) {
  return (
    <div className="reg-cost">
      <div className="reg-line">
        <span>Registration fee</span>
        <strong>{discount ? <><s className="muted">{money(discount.list_fee_cents)}</s> {money(discount.fee_cents)}</> : money(division.fee_cents)}</strong>
      </div>
      {discount ? <div className="reg-line">
          <span>Code {discount.code}</span>
          <strong>−{money(discount.discount_cents)}</strong>
        </div> : null}
      {division.monthly_cents > 0 ? (
        <div className="reg-line">
          <span>Monthly fee</span>
          <strong>
            {money(division.monthly_cents)}/month{division.months ? ` × ${division.months}` : ""}
          </strong>
        </div>
      ) : null}
      {division.monthly_cents > 0 && division.months > 0 ? (
        <div className="reg-line">
          <span>Total</span>
          <strong>{money((discount ? discount.fee_cents : division.fee_cents) + division.monthly_cents * division.months)}</strong>
        </div>
      ) : null}
    </div>
  );
}

function RegisterModal({ siteId, data, program, onClose, onDone }) {
  const children = uniqueChildren(data.children);
  const [familyId, setFamilyId] = useState(data.families[0]?.family_id || "");
  const divisionsFor = (c) => program.divisions.filter((d) => !c || !taken(data.registrations, d.division_id, c));
  const mine = children.filter((c) => c.family_id === familyId && divisionsFor(c).length);
  const [picked, setPlayerId] = useState("");
  const playerId = picked === "new" || mine.some((c) => c.player_id === picked) ? picked : mine[0]?.player_id || "new";
  const divisions = divisionsFor(mine.find((c) => c.player_id === playerId));
  const [divisionId, setDivisionId] = useState("");
  const division = divisions.find((d) => d.division_id === divisionId) || divisions[0];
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
          {error ? <span className="modal-footer-error">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
            {submitLabel(busy, division)}
          </button>
        </>
      }
    >
      <div className="reg-summary">
        <strong>
          {program.name} · {division.name}
        </strong>
        {division.schedule || program.schedule ? <span>{division.schedule || program.schedule}</span> : null}
        {program.location ? <span>{program.location}</span> : null}
        {program.summary ? <span>{program.summary}</span> : null}
      </div>
      <div className="stack">
        <ChildPicker data={data} familyId={familyId} setFamilyId={setFamilyId} mine={mine} playerId={playerId} setPlayerId={setPlayerId} child={child} setChild={setChild} />
        {program.divisions.length > 1 && (
          <label className="field">
            Division
            <select value={division.division_id} onChange={(e) => setDivisionId(e.target.value)}>
              {divisions.map((d) => (
                <option key={d.division_id} value={d.division_id}>
                  {[d.name, d.team, programPrice({ divisions: program.divisions }).startsWith("From") && priceText(d, true), d.full && "full: waitlist"].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <QuestionFields questions={program.questions || []} answers={answers} setAnswers={setAnswers} />
        <label className="field">
          Note for the club (optional)
          <textarea rows={2} maxLength={500} value={note} placeholder="e.g. Plays up a year, needs a size M jersey" onChange={(e) => setNote(e.target.value)} />
        </label>
        <WaiverFields waivers={program.waivers || []} signed={signed} setSigned={setSigned} />
        {division.fee_cents > 0 ? (
          <div className="field">
            Discount code (optional)
            <div className="reg-code">
              <input value={code} maxLength={20} onChange={(e) => { setCode(e.target.value.toUpperCase()); setApplied(null); }} />
              <button type="button" className="btn btn-sm" disabled={!code.trim()} onClick={applyCode}>Apply</button>
            </div>
          </div>
        ) : null}
      </div>
      <CostLines division={division} discount={discount} />
      <PaymentTerms fees={{ ...division, fee_cents: discount ? discount.fee_cents : division.fee_cents }} terms={data.terms} />
      <p className="muted small">
        {registerNote(division, data)}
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
          {error ? <span className="modal-footer-error">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>{fee ? "Pay later" : "No thanks"}</button>
          <button type="button" className="btn btn-primary" onClick={pay} disabled={busy || gift === null || total < 100}>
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
      {donation ? <DonationPick donation={donation} onChange={setGift} /> : null}
      <p className="muted small">If the club declines the registration, the fee stays as credit on your family's account until the club refunds it.</p>
    </Modal>
  );
}

// "$150 + $90/mo", or "From …" when the divisions differ.
function programPrice(program) {
  const prices = [...new Set(program.divisions.map((d) => priceText(d, true)))];
  if (prices.length < 2) return prices[0] || "—";
  const cheapest = [...program.divisions].sort((a, b) => a.fee_cents - b.fee_cents || a.monthly_cents - b.monthly_cents)[0];
  return `From ${priceText(cheapest, true)}`;
}
const uniqueText = (values) => [...new Set(values.filter(Boolean))].join(", ");
const nameOf = (r) => lastFirst({ name: personName(r) });

// What's left to pay for a registration, in a word or two.
const paymentText = (r, inCart) =>
  r.paid_ahead ? "Paid" : !r.fee_cents || !isActive(r) ? "—" : inCart ? "In your cart" : r.status === "accepted" ? "See Billing" : "Billed when accepted";

function ProgramsTable({ shared, programs, q, setRegistering }) {
  const [rows, pager] = usePages(programs, q);
  return (
    <RecordSection
      {...shared}
      listTitle="Programs"
      items={rows}
      rowKey={(p) => p.program_id}
      rowClass={(p) => (p.state === "open" ? "" : "past")}
      onOpen={(p) => p.state === "open" && p.divisions.length && setRegistering(p)}
      emptyText={q ? "No programs match." : "No programs are open for registration right now."}
      footer={pager}
      columns={[
        {
          label: "Program", lead: true,
          render: (p) => <span className="game-name"><strong>{p.name}</strong>{p.summary || p.season ? <NoteIcon text={[p.season, p.summary].filter(Boolean).join("\n")} /> : null}</span>,
        },
        { label: "Dates", render: (p) => <span className="one-line">{dateRange(p.start_date, p.end_date)}</span> },
        { label: "Divisions", render: (p) => <span className="clip">{uniqueText(p.divisions.map((d) => (d.full ? `${d.name} (full)` : d.name))) || "—"}</span> },
        { label: "Schedule", render: (p) => <span className="clip">{uniqueText([p.schedule, ...p.divisions.map((d) => d.schedule)]) || "—"}</span> },
        { label: "Where", render: (p) => <span className="clip">{p.location || "—"}</span> },
        { label: "Price", num: true, hint: "For each child.", render: (p) => <span className="one-line">{programPrice(p)}</span> },
        {
          label: "Register by",
          render: (p) => p.state === "upcoming" ? <span className="one-line pill">Opens {formatDate(p.registration_opens)}</span>
            : <span className="one-line">{p.registration_closes ? formatDate(p.registration_closes) : "—"}</span>,
        },
      ]}
      rowActions={(p) => (p.state === "open" && p.divisions.length > 0 ? (
        <button type="button" className="btn btn-sm btn-primary" aria-label={`${p.divisions.every((d) => d.full) ? "Join the waitlist" : "Register"} for ${p.name}`} onClick={() => setRegistering(p)}>{p.divisions.every((d) => d.full) ? "Waitlist" : "Register"}</button>
      ) : null)}
    />
  );
}

// Pay, add to the cart, or withdraw a registration.
function MineActions({ r, data, cart, siteId, program, setPaying, askWithdraw }) {
  const inCart = cart.registrations.includes(r.registration_id);
  let pay = null;
  if (isActive(r) && r.pay_now) {
    if (r.fee_cents > 0 && data.cart) {
      pay = inCart ? null : <button type="button" className="btn btn-sm btn-primary" onClick={() => changeCart(siteId, (c) => addRegistration(c, r.registration_id))}>Add to cart</button>;
    } else {
      pay = <button type="button" className="btn btn-sm btn-primary" onClick={() => setPaying({ registration: r, program })}>{r.fee_cents ? "Pay now" : "Donate"}</button>;
    }
  }
  return (
    <>
      {pay}
      {["pending", "waitlisted"].includes(r.status) ? (
        <IconButton icon="trash" label="Withdraw" className="danger" onClick={() => askWithdraw(r)} />
      ) : null}
    </>
  );
}

function MineTable({ shared, registrations, q, data, cart, siteId, programOf, divisionOf, setPaying, askWithdraw }) {
  const [rows, pager] = usePages(registrations, q);
  return (
    <RecordSection
      {...shared}
      listTitle="My registrations"
      items={rows}
      rowKey={(r) => r.registration_id}
      rowClass={(r) => (isActive(r) ? "" : "past")}
      emptyText={q ? "No registrations match." : "No registrations yet. Pick an open program to register a child."}
      footer={pager}
      columns={[
        { label: "Child", lead: true, render: (r) => <span className="game-name"><strong>{nameOf(r)}</strong></span> },
        { label: "Program", render: (r) => <span className="clip">{programOf(r)?.name || "—"}</span> },
        { label: "Division", render: (r) => <span className="clip">{divisionOf(r)?.name || "—"}</span> },
        { label: "Schedule", render: (r) => <span className="clip">{divisionOf(r)?.schedule || programOf(r)?.schedule || "—"}</span> },
        { label: "Price", num: true, render: (r) => <span className="one-line" title={r.discount_code ? `Code ${r.discount_code}` : undefined}>{priceText(r, true)}</span> },
        { label: "Fee", hint: "The registration fee. Monthly fees are billed as they come due.", render: (r) => <span className="one-line">{paymentText(r, cart.registrations.includes(r.registration_id))}</span> },
        { label: "Status", render: (r) => <span className={statusClass(r.status)}>{statusLabel(r.status)}</span> },
      ]}
      rowActions={(r) => <MineActions r={r} data={data} cart={cart} siteId={siteId} program={programOf(r)} setPaying={setPaying} askWithdraw={askWithdraw} />}
    />
  );
}

// `onFamilyChanged`: a child added here changed the family (its revision and
// children), so the portal reloads it before My Family or Players save.
export default function Registration({ site, onFamilyChanged }) {
  const siteId = site.site_id;
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("");
  const [search, setSearch] = useState("");
  const [registering, setRegistering] = useState(null); // a program
  const [paying, setPaying] = useState(null); // { registration, program }
  const [withdrawing, setWithdrawing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState("");
  const [notice, setNotice] = useState("");
  const cart = useCart(siteId);

  useEffect(() => {
    api.getMyRegistrations(siteId).then(setData, (e) => setError(e.message));
  }, [siteId]);

  const programOf = (r) => data.programs.find((p) => p.program_id === r.program_id);
  const divisionOf = (r) => programOf(r)?.divisions.find((d) => d.division_id === r.division_id);
  const q = search.trim().toLowerCase();
  const found = (...texts) => !q || texts.filter(Boolean).join(" ").toLowerCase().includes(q);
  // Closed programs come only for registrations' names.
  const open = (data?.programs || []).filter((p) => p.state !== "closed");
  const mine = data ? data.registrations.filter(isActive) : [];
  const shownView = view || (open.length || !mine.length ? "open" : "mine");
  const programs = open.filter((p) => found(p.name, p.season, p.location));
  // Withdrawn and declined ones last, in gray.
  const registrations = data
    ? [...data.registrations].sort((a, b) => isActive(b) - isActive(a) || (b.created_at || 0) - (a.created_at || 0)).filter((r) => found(personName(r), programOf(r)?.name, divisionOf(r)?.name))
    : [];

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
    // A waitlisted child's fee waits too: the cart button is there for it.
    if (payable && data.cart && saved.fee_cents > 0) {
      if (saved.status !== "waitlisted") changeCart(siteId, (c) => addRegistration(c, saved.registration_id));
    } else if (payable) setPaying({ registration: row, program });
    if (players?.length) onFamilyChanged?.();
  }

  async function withdraw() {
    setBusy(true);
    setWithdrawError("");
    try {
      const saved = await api.withdrawRegistration(siteId, withdrawing.registration_id);
      setData((d) => ({ ...d, registrations: d.registrations.map((x) => (x.registration_id === saved.registration_id ? saved : x)) }));
      changeCart(siteId, (c) => ({ ...c, registrations: c.registrations.filter((id) => id !== saved.registration_id) }));
      setNotice(`${personName(saved)}'s registration was withdrawn.`);
      setWithdrawing(null);
    } catch (e) {
      setWithdrawError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const shared = {
    title: "Registration",
    intro: `Register your children for the club's programs. The club reviews each registration${
      data.online ? (data.cart ? "; fees go in your cart, so you can pay for everything at once." : "; you can pay the fee when you register or later from Billing.") : "; the fee is billed when it's accepted."}`,
    band: {
      site,
      note: open.some((p) => p.state === "open") ? `${some(open.filter((p) => p.state === "open").length, "program")} open.` : "No programs are open right now.",
      below: (
        <BandTabs label="Registration" value={shownView} onChange={(v) => { setView(v); setSearch(""); }}
          tabs={[["open", "Programs", "clipboard", open.length], ["mine", "My registrations", "users", mine.length]]} />
      ),
      notice: notice && (
        <p className="reg-notice" role="status">
          {notice}
          {data.cart && cart.registrations.length > 0 && <> <a href={cartHref(siteId)}>Go to your cart</a></>}
        </p>
      ),
    },
    compact: true,
    canAdd: false,
    canEdit: () => false,
    canDelete: () => false,
    toolbar: (
      <div className="list-filters">
        <input type="search" aria-label="Search" placeholder={shownView === "open" ? "Program, season or location" : "Child or program"} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
    ),
  };

  return (
    <>
      {shownView === "open" ? (
        <ProgramsTable shared={shared} programs={programs} q={q} setRegistering={setRegistering} />
      ) : (
        <MineTable shared={shared} registrations={registrations} q={q} data={data} cart={cart} siteId={siteId} programOf={programOf} divisionOf={divisionOf} setPaying={setPaying}
          askWithdraw={(r) => { setWithdrawError(""); setWithdrawing(r); }} />
      )}
      {registering ? <RegisterModal siteId={siteId} data={data} program={registering} onClose={() => setRegistering(null)} onDone={done} /> : null}
      {paying ? <PayModal siteId={siteId} {...paying} onClose={() => setPaying(null)} /> : null}
      {withdrawing ? <ConfirmModal title="Withdraw registration?" confirmLabel="Withdraw" busy={busy} error={withdrawError}
          message={`${personName(withdrawing)} will be taken off ${[programOf(withdrawing)?.name, divisionOf(withdrawing)?.name].filter(Boolean).join(", ") || "the program"}. You can register again while it's open.`}
          onConfirm={withdraw} onClose={() => setWithdrawing(null)} /> : null}
    </>
  );
}
