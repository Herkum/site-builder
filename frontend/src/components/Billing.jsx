import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { ordinal, toCents } from "../registration.js";
import { PERIODS, attention, periodDates, revenue } from "../revenue.js";
import { teamLabel } from "../teams.js";
import { lastFirst } from "../mail.js";
import { DateCell, NoteIcon, formatDate, todayIso } from "./ClubSections.jsx";
import { Modal } from "./Modal.jsx";
import { IconButton } from "./Icons.jsx";
import { InfoTip, TipLabel } from "./InfoTip.jsx";
import { BandTabs, some } from "./HomeLook.jsx";
import { usePages } from "./Pager.jsx";
import RecordSection, { useFit } from "./RecordSection.jsx";
import { storeHash } from "./StoreOrder.jsx";
import { cartHref } from "./Cart.jsx";
import { finishCart } from "../cart.js";
import { pullCart } from "../cartSync.js";

// Billing (the billing Lambda). Admins and Accounting bill families (one,
// a team's, or every family), record payments the club received, give
// credits, and void mistakes (amounts never change). Parents see their
// family's statement (FamilyBilling) and, when the club has a payment
// provider, pay online: a checkout opens at the provider's URL (the mock's
// is MockCheckout below, `.../billing/pay/<id>`) and comes back to
// `.../billing/paid/<id>`. Balances and statuses come from the Lambda.

// Donations are gifts: listed and totalled, but outside the balance.
const KIND_LABELS = { charge: "Charge", payment: "Payment", credit: "Credit", donation: "Donation", sale: "Store sale", refund: "Refund" };
// Entries with a method and reference (money in, or back out).
const RECEIVED = ["payment", "donation", "sale", "refund"];
// Entries with a receipt to print.
const RECEIPTS = ["payment", "donation", "sale", "refund"];
const METHOD_LABELS = {
  check: "Check",
  cash: "Cash",
  venmo: "Venmo",
  zelle: "Zelle",
  paypal: "PayPal",
  cashapp: "Cash App",
  card: "Card",
  bank: "Bank transfer",
  other: "Other",
};
const STATUS_LABELS = { paid: "Paid", partial: "Partly paid", due: "Due", overdue: "Overdue" };
const STATUS_CLASS = { paid: "pill pill-live", partial: "pill", due: "pill", overdue: "pill pill-danger" };

// Dollars with cents, and negatives for money in: "$1,050.00", "-$20.00".
export function dollars(cents) {
  const n = Number(cents) || 0;
  const text = Math.abs(n / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return n < 0 ? `-${text}` : text;
}

function signed(entry) {
  return entry.kind === "charge" || entry.kind === "refund" ? entry.amount_cents : -entry.amount_cents;
}

// A payment that didn't happen (billing Lambda, _failed_tries): the card said
// no, or it was already paid. Beside the entries, part of no balance.
const OUTCOMES = { declined: "Declined", stopped: "Stopped" };

function entryText(entry) {
  if (entry.kind === "failed") {
    return ["Online payment", entry.description !== "Online payment" && entry.description, entry.player_name, entry.last4 && `card ···· ${entry.last4}`]
      .filter(Boolean).join(" · ");
  }
  if (RECEIVED.includes(entry.kind)) {
    const how = METHOD_LABELS[entry.method] || "Payment";
    const label = entry.kind === "donation"
      ? `${entry.purpose === "support" ? "Support payment" : "Donation"} (not part of the balance)`
      : entry.kind === "sale" ? "Store sale" : entry.kind === "refund" ? "Refund" : "Payment";
    return [`${label} · ${how}`, entry.reference, entry.kind === "donation" ? "" : entry.description, entry.player_name,
      entry.kind === "sale" && entry.note ? `Note: ${entry.note}` : ""].filter(Boolean).join(" · ");
  }
  return [entry.description, entry.player_name].filter(Boolean).join(" · ");
}

function balanceStatus(row) {
  if (row.overdue_cents > 0) return ["Overdue", "pill pill-danger"];
  if (row.balance_cents > 0) return ["Owes", "pill"];
  if (row.balance_cents < 0) return ["Credit", "pill pill-live"];
  return ["Paid up", "pill pill-live"];
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(name, rows) {
  const blob = new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// One new entry. `preset`: { kind, family_id } from a family's statement.
function EntryModal({ siteId, data, preset, onDone, onClose }) {
  const [values, setValues] = useState({
    kind: preset?.kind || "charge",
    target: preset?.family_id ? "family" : "team",
    family_id: preset?.family_id || "",
    player_id: "",
    team_id: "",
    description: "",
    amount: "",
    date: todayIso(),
    due_date: "",
    method: "check",
    reference: "",
    note: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const charge = values.kind === "charge";
  const target = charge ? values.target : "family";
  const players = data.families.flatMap((f) => f.children.map((c) => ({ ...c, family: f.name })));
  const sortedTeams = [...data.teams].sort((a, b) => (a.order || 0) - (b.order || 0));

  async function save() {
    setBusy(true);
    setError("");
    try {
      const amount_cents = toCents(values.amount, "Amount");
      const body = { kind: values.kind, amount_cents, date: values.date, description: values.description, note: values.note };
      if (target === "family") body.family_id = values.family_id;
      if (target === "player") body.player_id = values.player_id;
      if (target === "team") body.team_id = values.team_id;
      if (target === "all") body.all = true;
      if (charge) body.due_date = values.due_date;
      if (RECEIVED.includes(values.kind)) Object.assign(body, { method: values.method, reference: values.reference });
      onDone(await api.addBillingEntry(siteId, body));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={charge ? "New bill" : values.kind === "payment" ? "Record a payment" : values.kind === "donation" ? "Record a donation"
        : values.kind === "refund" ? "Record a refund" : "Give a credit"}
      onClose={onClose}
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <div className="field-grid">
        <label className="field half">
          <TipLabel hint="A charge is what a family owes; a credit is a discount, scholarship or adjustment. A donation is a gift, not part of the balance. A refund gives money back, at most the family's credit.">Type</TipLabel>
          <select value={values.kind} onChange={(e) => set({ kind: e.target.value })}>
            <option value="charge">Charge</option>
            <option value="payment">Payment received</option>
            <option value="credit">Credit</option>
            <option value="donation">Donation</option>
            <option value="refund">Refund</option>
          </select>
        </label>
        {charge && (
          <label className="field half">
            <span>Bill</span>
            <select value={values.target} onChange={(e) => set({ target: e.target.value })}>
              <option value="team">Everyone on a team</option>
              <option value="player">One player</option>
              <option value="family">One family</option>
              <option value="all">Every family</option>
            </select>
          </label>
        )}
        {target === "family" && (
          <label className="field half">
            <span>Family</span>
            <select value={values.family_id} onChange={(e) => set({ family_id: e.target.value })}>
              <option value="">Choose a family</option>
              {data.families.map((f) => (
                <option key={f.family_id} value={f.family_id}>{f.name}</option>
              ))}
            </select>
          </label>
        )}
        {target === "player" && (
          <label className="field half">
            <span>Player</span>
            <select value={values.player_id} onChange={(e) => set({ player_id: e.target.value })}>
              <option value="">Choose a player</option>
              {players.map((p) => (
                <option key={p.player_id} value={p.player_id}>{`${p.name} (${p.family})`}</option>
              ))}
            </select>
          </label>
        )}
        {target === "team" && (
          <label className="field half">
            <span>Team</span>
            <select value={values.team_id} onChange={(e) => set({ team_id: e.target.value })}>
              <option value="">Choose a team</option>
              {sortedTeams.map((t) => (
                <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>
              ))}
            </select>
          </label>
        )}
        <label className="field half">
          <span>{charge ? "Amount each ($)" : "Amount ($)"}</span>
          <input inputMode="decimal" value={values.amount} placeholder="e.g. 120 or 85.50" onChange={(e) => set({ amount: e.target.value })} />
        </label>
        <label className="field half">
          <span>Date</span>
          <input type="date" value={values.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        {charge && (
          <label className="field half">
            <span>Received by (optional)</span>
            <input type="date" value={values.due_date} onChange={(e) => set({ due_date: e.target.value })} />
          </label>
        )}
        {RECEIVED.includes(values.kind) && (
          <>
            <label className="field half">
              <span>Paid by</span>
              <select value={values.method} onChange={(e) => set({ method: e.target.value })}>
                {data.methods.map((m) => (
                  <option key={m} value={m}>{METHOD_LABELS[m] || m}</option>
                ))}
              </select>
            </label>
            <label className="field half">
              <span>Reference (optional)</span>
              <input value={values.reference} maxLength={100} placeholder="e.g. Check #1021" onChange={(e) => set({ reference: e.target.value })} />
            </label>
          </>
        )}
      </div>
      <label className="field">
        <span>{RECEIVED.includes(values.kind) ? "Description (optional)" : "What it's for"}</span>
        <input
          value={values.description}
          maxLength={200}
          placeholder={charge ? "e.g. Spring uniform" : values.kind === "credit" ? "e.g. Sibling discount" : ""}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      <label className="field">
        <span>Internal note (families don't see it)</span>
        <textarea rows={2} maxLength={1000} value={values.note} onChange={(e) => set({ note: e.target.value })} />
      </label>
    </Modal>
  );
}

function VoidModal({ siteId, entry, onDone, onClose }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      onDone(await api.updateBillingEntry(siteId, entry.entry_id, { void: true, reason }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Void ${KIND_LABELS[entry.kind].toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !reason.trim()}>{busy ? "Voiding…" : "Void"}</button>
        </>
      }
    >
      <p>
        {entryText(entry)}: <strong>{dollars(entry.amount_cents)}</strong> on {formatDate(entry.date)}. Voided entries stay on record but
        no longer count. To change an amount, void it and enter it again.
      </p>
      <label className="field">
        <span>Why</span>
        <input value={reason} maxLength={200} placeholder="e.g. Entered twice, check bounced" onChange={(e) => setReason(e.target.value)} />
      </label>
    </Modal>
  );
}

// The club's ledger, a line an entry: notes, and why one was voided or a
// card declined, are behind the note icon.
function entryColumns(familyName) {
  // A store order: what to hand out comes first; the card is in the note.
  const order = (e) => (e.kind === "sale" ? String(e.description || "").replace(/^Store: /, "") : "");
  const what = (e) => {
    if (order(e)) return order(e);
    const parts = e.kind === "failed" ? [e.description !== "Online payment" && e.description, e.player_name, e.last4 && `card ···· ${e.last4}`]
      : RECEIVED.includes(e.kind) ? [!(e.reference || "").startsWith(METHOD_LABELS[e.method]) && METHOD_LABELS[e.method], e.reference, e.description, e.player_name]
        : [e.description, e.player_name];
    return parts.filter(Boolean).join(" · ") || "—";
  };
  const notes = (e) => [...(e.kind === "sale" ? [order(e), e.reference] : []), e.note && `Note: ${e.note}`, e.voided_at && `Voided: ${e.void_reason}`, e.kind === "failed" && e.reason].filter(Boolean).join("\n");
  const type = (e) => (e.kind === "failed" ? "Online payment" : e.kind === "donation" && e.purpose === "support" ? "Support payment" : KIND_LABELS[e.kind]);
  return [
    { label: "Date", render: (e) => <DateCell date={e.date} /> },
    ...(familyName ? [{ label: "Family", lead: true, render: (e) => <span className="game-name"><strong>{familyName(e.family_id, e)}</strong></span> }] : []),
    { label: "Type", hint: "Donations and store sales aren't part of a family's balance.", render: (e) => <span className="one-line">{type(e)}</span> },
    { label: "What", render: (e) => <span className="game-name"><span className="clip">{what(e)}</span>{notes(e) && <NoteIcon text={notes(e)} />}</span> },
    { label: "Received by", named: true, hint: "Overdue after this day.", render: (e) => <span className="one-line">{e.kind === "charge" && e.due_date ? formatDate(e.due_date) : "—"}</span> },
    { label: "Amount", num: true, render: (e) => (e.kind === "failed" ? <s className="muted" title="Not charged">{dollars(e.amount_cents)}</s> : dollars(signed(e))) },
    {
      label: "Status",
      render: (e) =>
        e.kind === "failed" ? <span className={e.outcome === "declined" ? "pill pill-danger" : "pill pill-warn"}>{OUTCOMES[e.outcome] || "Not paid"}</span>
          : e.voided_at ? <span className="pill">Voided</span>
            : e.kind === "charge" ? <span className={STATUS_CLASS[e.status] || "pill"}>{STATUS_LABELS[e.status] || ""}</span>
              : "—",
    },
  ];
}
const EntryActions = ({ entry: e, onVoid, onReceipt }) => (
  <>
    {!e.voided_at && RECEIPTS.includes(e.kind) && <IconButton icon="file" label="Receipt" onClick={() => onReceipt(e)} />}
    {!e.voided_at && e.kind !== "failed" && <IconButton icon="x" label="Void" className="danger" onClick={() => onVoid(e)} />}
  </>
);

// One family's entries, in its window.
function FamilyEntries({ entries, onVoid, onReceipt }) {
  const fitted = useFit();
  const columns = entryColumns();
  if (!entries.length) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="billing-entries">
      <table ref={fitted} className="home-table home-table-compact">
        <thead>
          <tr>
            {columns.map((c) => <th key={c.label} className={c.num ? "num" : undefined}>{c.hint ? <TipLabel hint={c.hint}>{c.label}</TipLabel> : c.label}</th>)}
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.entry_id} className={e.voided_at ? "past" : ""}>
              {columns.map((c) => <td key={c.label} className={c.num ? "num" : ""}>{c.render(e)}</td>)}
              <td className="home-table-actions"><div className="home-list-actions"><EntryActions entry={e} onVoid={onVoid} onReceipt={onReceipt} /></div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A family's own statement (parents).
function EntriesTable({ entries, onReceipt }) {
  if (!entries.length) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="table-wrap">
      <table className="record-table record-table-compact">
        <thead>
          <tr>
            <th>Date</th>
            <th>What</th>
            <th className="num">Amount</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.entry_id} className={e.voided_at ? "row-disabled" : ""}>
              <td>{formatDate(e.date)}</td>
              <td>
                {entryText(e)}
                {e.kind === "charge" && e.due_date && <div className="muted small">To be received by {formatDate(e.due_date)}</div>}
                {e.note && <div className="muted small">Note: {e.note}</div>}
                {e.voided_at && <div className="muted small">Voided: {e.void_reason}</div>}
                {e.kind === "failed" && <div className="muted small">{e.reason}</div>}
              </td>
              <td className="num">{e.kind === "failed" ? <s className="muted" title="Not charged">{dollars(e.amount_cents)}</s> : dollars(signed(e))}</td>
              <td>
                {e.kind === "failed" ? (
                  <span className={e.outcome === "declined" ? "pill pill-danger" : "pill pill-warn"}>{OUTCOMES[e.outcome] || "Not paid"}</span>
                ) : e.voided_at ? (
                  <span className="pill">Voided</span>
                ) : e.kind === "charge" ? (
                  <span className={STATUS_CLASS[e.status] || "pill"}>{STATUS_LABELS[e.status] || ""}</span>
                ) : (
                  <span className="pill">{KIND_LABELS[e.kind]}</span>
                )}
              </td>
              <td className="row-actions">
                {!e.voided_at && RECEIPTS.includes(e.kind) && (
                  <button className="btn btn-sm btn-ghost" onClick={() => onReceipt(e)}>Receipt</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FamilyModal({ family, entries, onAdd, onVoid, onReceipt, onClose }) {
  const [status, cls] = balanceStatus(family);
  return (
    <Modal title={family.name} onClose={onClose} wide className="modal-statement">
      <div className="billing-family-summary">
        <div>
          <span className="muted small">Balance</span>
          <span className="game-name"><strong>{dollars(family.balance_cents)}</strong> <span className={cls}>{status}</span></span>
        </div>
        <div>
          <span className="muted small">Billed</span>
          {dollars(family.billed_cents)}
        </div>
        <div>
          <span className="muted small">Paid and credited</span>
          {dollars(family.received_cents)}
        </div>
        {family.overdue_cents > 0 && (
          <div>
            <span className="muted small">Overdue</span>
            {dollars(family.overdue_cents)}
          </div>
        )}
        {family.children.length > 0 && (
          <div>
            <span className="muted small">Children</span>
            {family.children.map((c) => c.name).join(", ")}
          </div>
        )}
      </div>
      <div className="heading-actions billing-family-actions">
        <button className="btn btn-sm" onClick={() => onAdd("charge")}>+ Charge</button>
        <button className="btn btn-sm" onClick={() => onAdd("payment")}>+ Payment</button>
        <button className="btn btn-sm" onClick={() => onAdd("credit")}>+ Credit</button>
        {family.balance_cents < 0 && <button className="btn btn-sm" onClick={() => onAdd("refund")}>+ Refund</button>}
      </div>
      <FamilyEntries entries={entries} onVoid={onVoid} onReceipt={onReceipt} />
    </Modal>
  );
}

// What needs attention: overdue first, then declined cards, bills a month
// old with no received-by date, and what must be received this week.
const NEEDS = {
  overdue: ["Overdue", "pill pill-danger", (r) => `${some(r.days, "day")} late`],
  declined: ["Card declined", "pill pill-danger", (r) => (r.days ? `${some(r.days, "day")} ago` : "Today")],
  unpaid: ["Unpaid", "pill pill-warn", (r) => `Billed ${some(r.days, "day")} ago`],
  soon: ["Due soon", "pill", (r) => (r.days ? `In ${some(r.days, "day")}` : "Today")],
};
const needsColumns = (familyName) => [
  { label: "Date", hint: "When it had to be received; for a declined card, the day it was tried.", render: (r) => <DateCell date={r.date} /> },
  { label: "Family", lead: true, render: (r) => <span className="game-name"><strong>{familyName(r.family_id)}</strong></span> },
  { label: "Why", render: (r) => <span className={NEEDS[r.kind][1]}>{NEEDS[r.kind][0]}</span> },
  { label: "When", render: (r) => <span className="one-line">{NEEDS[r.kind][2](r)}</span> },
  { label: "What", render: (r) => <span className="clip">{r.what.filter(Boolean).join(", ") || "—"}</span> },
  { label: "Amount", num: true, render: (r) => <strong>{dollars(r.amount_cents)}</strong> },
];

const revenueColumns = (total) => [
  { label: "From", lead: true, render: (r) => <span className="game-name"><strong>{r.name}</strong></span> },
  { label: "Type", render: (r) => r.type },
  { label: "Billed", num: true, render: (r) => (r.billed_cents ? dollars(r.billed_cents) : "—") },
  { label: "Credits", num: true, hint: "Discounts, scholarships and adjustments used on these bills.", render: (r) => (r.credited_cents ? dollars(r.credited_cents) : "—") },
  { label: "Received", num: true, hint: "A family's payment covers its oldest bill first, so it counts for that bill's program.", render: (r) => <strong>{dollars(r.received_cents)}</strong> },
  { label: "Share", num: true, render: (r) => (total > 0 && r.received_cents > 0 ? `${Math.round((r.received_cents / total) * 100)}%` : "—") },
  { label: "Still owed", num: true, hint: "As of today, whatever the period.", render: (r) => (r.owed_cents ? dollars(r.owed_cents) : "—") },
];

function Figures({ figures }) {
  return (
    <div className="billing-totals">
      {figures.map(([label, cents, late]) => (
        <div key={label} className={late ? "billing-total overdue" : "billing-total"}>
          <span className="muted small">{label}</span>
          <strong>{dollars(cents)}</strong>
        </div>
      ))}
    </div>
  );
}

// Admins' and Accounting's Billing, in Home's look. It opens on what needs
// attention. Families in lists are
// last name first; receipts and the CSV keep the name as it's written.
export default function Billing({ club }) {
  const siteId = club.site.site_id;
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api.getBilling(siteId).then(
        (d) => setData({ ...d, families: d.families.map((f) => ({ ...f, written: f.name, name: lastFirst(f) })).sort((a, b) => a.name.localeCompare(b.name)) }),
        (e) => setError(e.message)
      ),
    [siteId]
  );
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!data) return <p className="muted">Loading…</p>;
  return <BillingScreen club={club} data={data} load={load} />;
}

const cartLines = (cart) => [...cart.lines.map((l) => l.label), ...cart.items.map(orderLine)];
const changedOn = (cart) => new Date(cart.updated_at).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function BillingScreen({ club, data, load }) {
  const { site, programs = [], registrations = [] } = club;
  const siteId = site.site_id;
  const [view, setView] = useState("attention");
  const [search, setSearch] = useState("");
  const [owing, setOwing] = useState("owing");
  const [need, setNeed] = useState("");
  const [period, setPeriod] = useState("year");
  const [kind, setKind] = useState("");
  const [adding, setAdding] = useState(null); // { kind, family_id } | {}
  const [voiding, setVoiding] = useState(null);
  const [openFamily, setOpenFamily] = useState(null);
  const [openCart, setOpenCart] = useState(null);
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState(null);

  // Gifts and store orders from the public site have no family: the giver.
  const nameOf = (field) => (id, e) => id
    ? data.families.find((f) => f.family_id === id)?.[field] || "Deleted family"
    : `${e?.donor_name || e?.donor_email || "Someone"} (online)`;
  const familyName = nameOf("name");
  const written = nameOf("written");
  const family = openFamily && data.families.find((f) => f.family_id === openFamily);
  const q = search.trim().toLowerCase();
  const found = (...names) => !q || names.some((name) => name.toLowerCase().includes(q));
  const families = data.families.filter(
    (f) => found(f.name, f.written, ...f.children.map((c) => c.name)) && (!owing || (owing === "overdue" ? f.overdue_cents > 0 : owing === "credit" ? f.balance_cents < 0 : f.balance_cents > 0))
  );
  const all = [...data.entries, ...(data.failed || [])].sort((a, b) => (a.date === b.date ? (b.created_at || 0) - (a.created_at || 0) : a.date < b.date ? 1 : -1));
  const entries = all.filter((e) => (!kind || e.kind === kind) && found(familyName(e.family_id, e), written(e.family_id, e)));
  const { totals } = data;
  const allNeeds = attention(data.entries, data.failed || [], data.today);
  const needs = allNeeds.filter((r) => !need || r.kind === need);
  const sources = revenue(data.entries, { programs, registrations, schedules: data.schedules }, periodDates(period, data.today));
  const sum = (field) => sources.reduce((n, r) => n + r[field], 0);
  const [needRows, needPager] = usePages(needs, need);
  const [familyRows, familyPager] = usePages(families, `${owing}|${q}`);
  const carts = (data.carts || []).filter((c) => found(c.name, lastFirst(c), c.email));
  const [cartRows, cartPager] = usePages(carts, q);
  const [entryRows, entryPager] = usePages(entries, `${kind}|${q}`);
  const terms = data.settings || {};
  const noTerms = !terms.received_day && !terms.fee_days && programs.some((p) => p.status !== "draft" && [p, ...(p.divisions || [])].some((x) => x.fee_cents > 0 || x.monthly_cents > 0));

  function exportRevenue() {
    downloadCsv(`revenue-${period}-${data.today}.csv`, [
      ["From", "Type", "Billed", "Credits", "Received", "Still owed"],
      ...sources.map((r) => [r.name, r.type, ...["billed_cents", "credited_cents", "received_cents", "owed_cents"].map((k) => (r[k] / 100).toFixed(2))]),
    ]);
  }

  function exportCsv() {
    downloadCsv(`billing-${data.today}.csv`, [
      ["Date", "Family", "Type", "Child", "Description", "Method", "Reference", "Amount", "Received by", "Status", "Voided", "Void reason", "Note"],
      ...entries.map((e) => [
        e.date,
        written(e.family_id, e),
        e.kind === "failed" ? "Payment not made" : KIND_LABELS[e.kind],
        e.player_name || "",
        e.description || "",
        RECEIVED.includes(e.kind) ? METHOD_LABELS[e.method] || e.method : "",
        e.reference || "",
        e.kind === "failed" ? "" : (signed(e) / 100).toFixed(2), // blank, so a column still adds up
        e.due_date || "",
        e.kind === "failed" ? `${OUTCOMES[e.outcome] || "Not paid"} (${dollars(e.amount_cents)} not charged): ${e.reason}` : e.voided_at ? "voided" : e.kind === "charge" ? STATUS_LABELS[e.status] || "" : "",
        e.voided_at ? "yes" : "",
        e.void_reason || "",
        e.note || "",
      ]),
    ]);
  }

  const owe = data.families.filter((f) => f.balance_cents > 0).length;
  const changeView = (next) => {
    setView(next);
    setSearch("");
    setNotice("");
  };
  const figures = [
    ["Outstanding", totals.outstanding_cents],
    ["Overdue", totals.overdue_cents, totals.overdue_cents > 0],
    ["Received this month", totals.received_month_cents],
    ["Credit on account", totals.credit_cents],
    ...(totals.sales_month_cents > 0 ? [["Store sales this month", totals.sales_month_cents]] : []),
    ...(totals.donations_month_cents > 0 ? [["Donations this month", totals.donations_month_cents]] : []),
  ];
  const band = {
    site,
    note: owe ? `${some(owe, "family owes", "families owe")} money.` : "Everyone is paid up.",
    actions: view !== "recurring" && (
      <>
        <button className="home-band-button" onClick={() => setAdding({ kind: "payment" })}>+ Payment</button>
        <button className="home-band-button solid" onClick={() => setAdding({ kind: "charge" })}>+ Bill</button>
      </>
    ),
    below: (
      <BandTabs label="Billing" value={view} onChange={changeView} tabs={[
        ["attention", "Needs attention", "bell", allNeeds.length],
        ["families", "Families", "users", owe ? `${owe} owe` : null],
        ...(data.carts && data.online ? [["carts", "Carts", "cart", data.carts.length || null]] : []),
        ["activity", "Activity", "card", null],
        ["revenue", "Revenue", "chart", null],
        ["recurring", "Recurring & terms", "calendar", null],
      ]} />
    ),
    notice: (
      <>
        {data.online?.test_mode && (
          <p className="billing-test-banner">
            Online payments are in <strong>test mode</strong>: no money moves.{" "}
            <InfoTip>Parents can try paying with test cards. Those payments show here with “Test mode” in the reference: void them when you&apos;re done testing.</InfoTip>
          </p>
        )}
        {noTerms && view === "attention" && (
          <p className="billing-test-banner">
            Fees have no received-by date, so they never become overdue.{" "}
            <button className="btn btn-sm" onClick={() => changeView("recurring")}>Set payment terms</button>
          </p>
        )}
        {view === "attention" && <Figures figures={figures} />}
        {view === "revenue" && (
          <Figures figures={[["Received", sum("received_cents")], ["Billed", sum("billed_cents")], ["Credits", sum("credited_cents")], ["Still owed", sum("owed_cents")]]} />
        )}
        {notice && <p className="muted" role="status">{notice}</p>}
      </>
    ),
  };
  const shared = {
    title: "Billing",
    intro: `Bill families, record what they pay, and see who owes. Families pay the club directly (Club Info's payment methods) and you record it here${data.online ? ", or pay online from their statement (shown as Card payments)" : ""}.`,
    band,
    compact: true,
  };
  const readOnly = { canAdd: false, canEdit: () => false, canDelete: () => false };
  const searchBox = <input type="search" aria-label="Search" placeholder={{ families: "Family or child", carts: "Name or email" }[view] || "Family"} value={search} onChange={(e) => setSearch(e.target.value)} />;

  return (
    <>
      {view === "carts" && (
        <RecordSection
          {...shared}
          {...readOnly}
          listTitle="Carts"
          toolbar={<div className="list-filters">{searchBox}</div>}
          items={cartRows}
          rowKey={(c) => c.email}
          onOpen={setOpenCart}
          emptyText={q ? "No carts match." : "Nobody has anything in a cart."}
          footer={cartPager}
          columns={[
            { label: "Person", lead: true, render: (c) => <strong>{lastFirst(c)}</strong> },
            { label: "In the cart", hint: "What they picked and haven't paid for. Only what could be paid for today.", render: (c) => <span className="clip">{cartLines(c).join("; ")}</span> },
            { label: "Total", num: true, render: (c) => <strong>{dollars(c.total_cents)}</strong> },
            { label: "Last changed", render: (c) => <span className="one-line">{changedOn(c)}</span> },
          ]}
        />
      )}
      {openCart && (
        <Modal title={`${lastFirst(openCart)}: cart`} onClose={() => setOpenCart(null)}>
          <OrderLines items={openCart.items} lines={openCart.lines} />
          <div className="reg-line cart-total">
            <span>Total</span>
            <strong>{dollars(openCart.total_cents)}</strong>
          </div>
          <p className="muted small">{openCart.email} · Last changed {changedOn(openCart)}</p>
        </Modal>
      )}
      {view === "attention" && (
        <RecordSection
          {...shared}
          {...readOnly}
          listTitle="Needs attention"
          toolbar={
            <div className="list-filters">
              <select aria-label="Show" value={need} onChange={(e) => setNeed(e.target.value)}>
                <option value="">Everything</option>
                {Object.entries(NEEDS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
          }
          items={needRows}
          rowKey={(r) => r.key}
          onOpen={(r) => setOpenFamily(r.family_id)}
          emptyText="Nothing needs attention right now."
          columns={needsColumns(familyName)}
          rowActions={(r) => <IconButton icon="card" label="Record a payment" onClick={() => setAdding({ kind: "payment", family_id: r.family_id })} />}
          footer={needPager}
        />
      )}
      {view === "revenue" && (
        <RecordSection
          {...shared}
          {...readOnly}
          listTitle="Revenue"
          toolbar={
            <div className="list-filters">
              <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
                {PERIODS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <IconButton icon="download" label="Download this table (CSV)" onClick={exportRevenue} disabled={!sources.length} />
            </div>
          }
          items={sources}
          rowKey={(r) => r.key}
          emptyText="Nothing billed or received in this period."
          columns={revenueColumns(sum("received_cents"))}
        />
      )}
      {view === "families" && (
        <RecordSection
          {...shared}
          {...readOnly}
          listTitle="Families"
          toolbar={
            <div className="list-filters">
              <select aria-label="Balance" value={owing} onChange={(e) => setOwing(e.target.value)}>
                <option value="owing">Owes money</option>
                <option value="overdue">Overdue</option>
                <option value="credit">Has credit</option>
                <option value="">All families</option>
              </select>
              {searchBox}
            </div>
          }
          items={familyRows}
          footer={familyPager}
          rowKey={(f) => f.family_id}
          onOpen={(f) => setOpenFamily(f.family_id)}
          emptyText={data.families.length ? (owing === "owing" && !q ? "Everyone is paid up." : "No families match.") : "No families yet. Add them in Parents first."}
          columns={[
            { label: "Family", lead: true, render: (f) => <span className="game-name"><strong>{f.name}</strong></span> },
            { label: "Children", render: (f) => <span className="clip">{f.children.map((c) => c.name).join(", ") || "—"}</span> },
            { label: "Billed", named: true, num: true, render: (f) => dollars(f.billed_cents) },
            { label: "Paid", named: true, num: true, render: (f) => dollars(f.received_cents) },
            { label: "Overdue", named: true, num: true, render: (f) => (f.overdue_cents > 0 ? dollars(f.overdue_cents) : "—") },
            { label: "Balance", named: true, num: true, render: (f) => <strong>{dollars(f.balance_cents)}</strong> },
            {
              label: "Status",
              render: (f) => {
                const [status, cls] = balanceStatus(f);
                return <span className={cls}>{status}</span>;
              },
            },
          ]}
          rowActions={(f) => <IconButton icon="card" label="Record a payment" onClick={() => setAdding({ kind: "payment", family_id: f.family_id })} />}
        />
      )}
      {view === "activity" && (
        <RecordSection
          {...shared}
          {...readOnly}
          listTitle="Activity"
          toolbar={
            <div className="list-filters">
              <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">All entries</option>
                <option value="charge">Charges</option>
                <option value="payment">Payments</option>
                <option value="credit">Credits</option>
                <option value="refund">Refunds</option>
                <option value="donation">Donations</option>
                <option value="sale">Store sales</option>
                <option value="failed">Declined and stopped</option>
              </select>
              {searchBox}
              <IconButton icon="download" label="Download these entries (CSV)" onClick={exportCsv} disabled={!entries.length} />
            </div>
          }
          items={entryRows}
          footer={entryPager}
          rowKey={(e) => e.entry_id}
          rowClass={(e) => (e.voided_at ? "past" : "")}
          emptyText={all.length ? "No entries match." : "Nothing billed or paid yet."}
          columns={entryColumns(familyName)}
          rowActions={(e) => <EntryActions entry={e} onVoid={setVoiding} onReceipt={setReceipt} />}
        />
      )}
      {view === "recurring" && <RecurringBills siteId={siteId} data={data} shared={shared} onChanged={load} />}

      {receipt && <ReceiptModal club={data.club} who={written(receipt.family_id, receipt)} entry={receipt} onClose={() => setReceipt(null)} />}
      {family && (
        <FamilyModal
          family={family}
          entries={all.filter((e) => e.family_id === family.family_id)}
          onAdd={(k) => setAdding({ kind: k, family_id: family.family_id })}
          onVoid={setVoiding}
          onReceipt={setReceipt}
          onClose={() => setOpenFamily(null)}
        />
      )}
      {adding && (
        <EntryModal
          siteId={siteId}
          data={data}
          preset={adding}
          onClose={() => setAdding(null)}
          onDone={(result) => {
            setAdding(null);
            const n = result.entries.length;
            setNotice([n > 1 && `Added ${n} charges.`, result.skipped.length > 0 && `Not billed (no family yet): ${result.skipped.join(", ")}.`]
              .filter(Boolean).join(" "));
            load();
          }}
        />
      )}
      {voiding && (
        <VoidModal
          siteId={siteId}
          entry={voiding}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            load();
          }}
        />
      )}
    </>
  );
}

// Venmo, Cash App and PayPal links from the account name only (as the
// Payments block builds them, render.js PAYMENT_NAMES).
const PAY_LINKS = {
  venmo: [/^@?([A-Za-z0-9_-]{5,30})$/, (n) => `https://account.venmo.com/pay?recipients=${n}`, (n) => `@${n}`],
  cashapp: [/^[$]?([A-Za-z][A-Za-z0-9_]{0,19})$/, (n) => `https://cash.app/$${n}`, (n) => `$${n}`],
  paypal: [/^(?:paypal[.]me\/)?([A-Za-z0-9]{1,20})$/, (n) => `https://paypal.me/${n}`, (n) => `paypal.me/${n}`],
};
const PAY_KINDS = { venmo: "Venmo", paypal: "PayPal", zelle: "Zelle", cashapp: "Cash App", check: "Check", link: "Pay online" };

function HowToPay({ data }) {
  if (!data.payments.length) return null;
  return (
    <section className="billing-how">
      <h2>How to pay {data.club}</h2>
      <ul>
        {data.payments.map((m, i) => {
          const link = PAY_LINKS[m.kind];
          const found = link && link[0].exec(m.account || "");
          let detail = m.account || "";
          if (found) {
            detail = (
              <a href={link[1](found[1])} target="_blank" rel="noreferrer">
                {link[2](found[1])}
              </a>
            );
          } else if (m.kind === "zelle") {
            detail = `Send to ${m.account} with Zelle in your bank's app.`;
          } else if (m.kind === "check") {
            detail = [m.account && `Payable to ${m.account}`, data.mailing_address && `mail to ${data.mailing_address}`].filter(Boolean).join(", ");
          } else if (m.kind === "link" && /^https:\/\//.test(m.url || "")) {
            detail = (
              <a href={m.url} target="_blank" rel="noreferrer">
                {m.label || "Pay online"}
              </a>
            );
          }
          return (
            <li key={i}>
              <strong>{(m.kind === "link" && m.label) || PAY_KINDS[m.kind] || m.kind}</strong>: {detail}
              {m.note && <span className="muted"> ({m.note})</span>}
            </li>
          );
        })}
      </ul>
      <p className="muted small">Payments go to the club directly. They show here once the club records them.</p>
    </section>
  );
}

// `.../billing/pay/<id>` (the mock checkout) or `.../billing/paid/<id>`
// (back from a checkout), from the hash.
function useCheckoutHash() {
  const read = () => window.location.hash.match(/\/billing\/(pay|paid)\/([\w-]+)/);
  const [match, setMatch] = useState(read);
  useEffect(() => {
    const onChange = () => setMatch(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return match ? { step: match[1], paymentId: match[2] } : null;
}

const billingHash = (siteId, rest = "") => `#/sites/${siteId}/parent/billing${rest}`;

// Pay all or part of a family's balance online: opens a checkout and goes to
// the provider's page (the mock's test checkout, or Stripe's later).
function PayOnlineModal({ siteId, family, online, onClose }) {
  const [amount, setAmount] = useState(String(family.balance_cents / 100));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    setBusy(true);
    setError("");
    try {
      const checkout = await api.startCheckout(siteId, family.family_id, toCents(amount, "Amount"));
      window.location.hash = checkout.checkout_url;
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Pay online"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={start}>Continue to payment</button>
        </>
      }
    >
      {online.test_mode && <p className="billing-test-banner">Test mode: no money moves. Use a test card on the next screen.</p>}
      <label className="field">
        <span>Amount ($)</span>
        <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <p className="muted small">Your balance is {dollars(family.balance_cents)}. Pay all of it or part.</p>
      {error && <p className="error-text">{error}</p>}
    </Modal>
  );
}

const orderLine = (i) => `${i.quantity} × ${i.name}${i.size || i.color ? ` (${[i.size, i.color].filter(Boolean).join(", ")})` : ""}`;

// What a checkout pays for: a cart's registrations (`lines`) and store items.
export function OrderLines({ items, lines = [] }) {
  return (
    <div className="reg-cost">
      {lines.map((l, n) => (
        <div className="reg-line" key={n}>
          <span>{l.label}</span>
          <strong>{dollars(l.amount_cents)}</strong>
        </div>
      ))}
      {items.map((i) => (
        <div className="reg-line" key={[i.item_id, i.size, i.color].join("|")}>
          <span>{orderLine(i)}</span>
          <strong>{dollars(i.price_cents * i.quantity)}</strong>
        </div>
      ))}
    </div>
  );
}

// The mock provider's checkout, standing in for Stripe's hosted page: takes
// only test card numbers (a real one is refused by the Lambda, never stored).
// The mock provider's test checkout. `give`: a gift or store order from the
// public site (Give.jsx), with its own routes and return page.
export function MockCheckout({ siteId, paymentId, give = false }) {
  const [payment, setPayment] = useState(null);
  const [card, setCard] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paidHash = give ? `#/club/${siteId}/give/paid/${paymentId}` : billingHash(siteId, `/paid/${paymentId}`);
  const backHash = payment?.cart ? cartHref(siteId) : !give ? billingHash(siteId) : payment?.gift === "store" ? storeHash(siteId) : `#/club/${siteId}/give`;
  useEffect(() => {
    (give ? api.getGiveCheckout : api.getCheckout)(siteId, paymentId).then(setPayment, (e) => setError(e.message));
  }, [siteId, paymentId, give]);
  // Already paid (a reload after paying): on to the paid page.
  useEffect(() => {
    if (payment?.status === "paid") window.location.hash = paidHash;
  }, [payment, paidHash]);
  if (!payment || payment.status === "paid") return error ? <div className="empty-state"><p>{error}</p></div> : <p className="muted">Loading…</p>;
  async function pay() {
    setBusy(true);
    setError("");
    try {
      await (give ? api.payGiveCheckout : api.payCheckout)(siteId, paymentId, card);
      window.location.hash = paidHash;
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  const open = payment.status === "open";
  return (
    <div className="record-section billing-checkout">
      <p className="billing-test-banner">
        <strong>Test mode.</strong> This is a practice checkout: no money moves. Never enter a real card number.
      </p>
      <h1>Pay {payment.club}</h1>
      <p className="muted">{[payment.family_name, payment.player_name, payment.gift && payment.description].filter(Boolean).join(" · ")}</p>
      {(payment.items?.length > 0 || payment.lines?.length > 0) && <OrderLines items={payment.items || []} lines={payment.lines} />}
      {payment.donation_cents > 0 && !payment.cart && (
        <div className="reg-cost">
          {payment.fee_cents > 0 && (
            <div className="reg-line">
              <span>{payment.description || "Registration"}</span>
              <strong>{dollars(payment.fee_cents)}</strong>
            </div>
          )}
          <div className="reg-line">
            <span>Donation</span>
            <strong>{dollars(payment.donation_cents)}</strong>
          </div>
        </div>
      )}
      <p className="billing-checkout-amount">{dollars(payment.amount_cents)}</p>
      {open ? (
        <>
          <label className="field">
            <span>Test card number</span>
            <input type="text" inputMode="numeric" autoComplete="off" placeholder="4242 4242 4242 4242" value={card} onChange={(e) => setCard(e.target.value)} />
          </label>
          {error && <p className="error-text">{error}</p>}
          <div className="billing-checkout-actions">
            <a className="btn" href={backHash}>Cancel</a>
            <button className="btn btn-primary" disabled={busy || !card.trim()} onClick={pay}>
              Pay {dollars(payment.amount_cents)}
            </button>
          </div>
          {payment.online?.test_cards && (
            <details className="billing-test-cards">
              <summary>Test card numbers</summary>
              <ul>
                {payment.online.test_cards.map((c) => (
                  <li key={c.number}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCard(c.number.replace(/(\d{4})(?=\d)/g, "$1 "))}>
                      {c.number.replace(/(\d{4})(?=\d)/g, "$1 ")}
                    </button>{" "}
                    <span className="muted small">{c.result}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <>
          <p className="error-text">
            {payment.status === "expired" ? "This checkout expired." : payment.error || "This checkout was closed."} Start again.
          </p>
          <a className="btn" href={backHash}>{payment.cart ? "Back to your cart" : give ? "Back" : "Back to Billing"}</a>
        </>
      )}
    </div>
  );
}

// Back from a checkout: what was paid. A paid cart is emptied.
function PaidBanner({ siteId, paymentId, testMode }) {
  const [payment, setPayment] = useState(null);
  useEffect(() => {
    api.getCheckout(siteId, paymentId).then((p) => {
      setPayment(p);
      if (p.status === "paid") {
        finishCart(siteId, paymentId);
        pullCart(siteId); // anything added on another device since
      }
    }, () => {});
  }, [siteId, paymentId]);
  if (payment?.status !== "paid") return null;
  return (
    <div className="billing-paid-banner">
      Payment received{testMode ? " (test mode: no money moved)" : ""}.{" "}
      {!payment.cart ? "It's on your statement below." : payment.items?.length ? "Store items aren't on your statement: your receipt is in your email." : "It's on your statement below."}{" "}
      <a href={billingHash(siteId)}>Dismiss</a>
      {payment.cart && <OrderLines items={payment.items || []} lines={payment.lines} />}
    </div>
  );
}

export function FamilyBilling({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const checkout = useCheckoutHash();
  const step = checkout?.step;
  useEffect(() => {
    if (step !== "pay") api.getFamilyBilling(siteId).then(setData, (e) => setError(e.message));
  }, [siteId, step]);
  if (step === "pay") return <MockCheckout siteId={siteId} paymentId={checkout.paymentId} />;
  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!data) return <p className="muted">Loading…</p>;

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Billing</h1>
          <p className="muted">What your family owes the club, and what you've paid.</p>
        </div>
      </div>
      {step === "paid" && <PaidBanner key={checkout.paymentId} siteId={siteId} paymentId={checkout.paymentId} testMode={data.online?.test_mode} />}
      {data.families.map((f) => {
        const [status, cls] = balanceStatus(f);
        return (
          <section key={f.family_id} className="billing-statement">
            {data.families.length > 1 && <h2>{f.name}</h2>}
            <div className="billing-totals">
              <div className={f.overdue_cents ? "billing-total overdue" : "billing-total"}>
                <span className="muted small">Balance</span>
                <strong>{dollars(f.balance_cents)}</strong>
                <span className={cls}>{status}</span>
                {data.online && f.balance_cents >= 100 && (
                  <button className="btn btn-primary btn-sm" onClick={() => setPaying(f)}>
                    Pay online{data.online.test_mode ? " (test)" : ""}
                  </button>
                )}
              </div>
              {f.overdue_cents > 0 && (
                <div className="billing-total overdue">
                  <span className="muted small">Overdue</span>
                  <strong>{dollars(f.overdue_cents)}</strong>
                </div>
              )}
              <div className="billing-total">
                <span className="muted small">Billed</span>
                <strong>{dollars(f.billed_cents)}</strong>
              </div>
              <div className="billing-total">
                <span className="muted small">Paid and credited</span>
                <strong>{dollars(f.received_cents)}</strong>
              </div>
            </div>
            <EntriesTable entries={f.entries} onReceipt={(e) => setReceipt({ ...e, who: f.name })} />
            <BillCode siteId={siteId} family={f} onUsed={() => api.getFamilyBilling(siteId).then(setData)} />
          </section>
        );
      })}
      <HowToPay data={data} />
      {paying && <PayOnlineModal siteId={siteId} family={paying} online={data.online} onClose={() => setPaying(null)} />}
      {receipt && <ReceiptModal club={data.club} who={receipt.who} entry={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

// A printable receipt (Print or Save as PDF from the browser's dialog).
function ReceiptModal({ club, who, entry, onClose }) {
  const refund = entry.kind === "refund";
  return (
    <Modal title="Receipt" onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        </>
      }>
      <div className="receipt">
        <h2>{club || "Club"}</h2>
        <p className="muted">{refund ? "Refund receipt" : "Payment receipt"}</p>
        <dl>
          <div><dt>Date</dt><dd>{formatDate(entry.date)}</dd></div>
          <div><dt>{refund ? "Refunded to" : "Received from"}</dt><dd>{who}</dd></div>
          <div><dt>For</dt><dd>{entry.description || KIND_LABELS[entry.kind]}{entry.player_name ? ` · ${entry.player_name}` : ""}</dd></div>
          {entry.method && <div><dt>Method</dt><dd>{METHOD_LABELS[entry.method] || entry.method}{entry.reference ? ` · ${entry.reference}` : ""}</dd></div>}
          <div><dt>Amount</dt><dd><strong>{dollars(entry.amount_cents)}</strong></dd></div>
        </dl>
        <p className="muted small">Receipt {entry.entry_id.slice(0, 8)}</p>
      </div>
    </Modal>
  );
}

// Recurring bills and overdue reminders (admins, Accounting).
const monthField = (name, label, more = {}) => ({
  name, label, half: true, ...more,
  control: (value, onChange) => <input type="month" aria-label={label} value={value || ""} onChange={(e) => onChange(e.target.value)} />,
});
const monthText = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" });

function RecurringBills({ siteId, data, shared, onChanged }) {
  const [settings, setSettings] = useState(data.settings || { overdue_reminders: "", every_days: 14 });
  const [termsMessage, setTermsMessage] = useState("");
  const [message, setMessage] = useState("");
  const teamName = (id) => teamLabel(data.teams.find((t) => t.team_id === id) || { name: "Deleted team" });
  const familyName = (id) => data.families.find((f) => f.family_id === id)?.name || "Deleted family";
  const items = data.schedules.map((s) => ({
    ...s,
    amount: String(s.amount_cents / 100),
    target: s.all ? "all" : s.family_id ? "family" : "team",
    status: s.active ? "on" : "paused",
    day: String(s.day),
    due_days: String(s.due_days || 0),
  }));
  async function saveSettings(next) {
    setSettings(next);
    setMessage("");
    try {
      setSettings(await api.saveBillingSettings(siteId, next));
      setMessage("Saved.");
    } catch (e) {
      setMessage(e.message);
    }
  }
  async function saveTerms(patch) {
    const next = { ...settings, ...patch };
    // The received-by day can't come before the due day.
    if (next.received_day && next.received_day < next.due_day) next.received_day = next.due_day;
    setTermsMessage("");
    try {
      const saved = await api.saveBillingSettings(siteId, next);
      if (saved.due_day === undefined) return setTermsMessage("Not saved: the server needs this update deployed first.");
      setSettings(saved);
      setTermsMessage("Saved.");
      onChanged();
    } catch (e) {
      setTermsMessage(e.message);
    }
    return undefined;
  }
  const days = (from) => Array.from({ length: 29 - from }, (_, i) => i + from);
  return (
    <RecordSection
      {...shared}
      listTitle="Recurring bills"
      rowOpens
      addLabel="Recurring bill"
      items={items}
      rowKey={(s) => s.schedule_id}
      rowClass={(s) => (s.active ? "" : "past")}
      emptyText="No recurring bills yet. One is billed by itself each month, on the day you pick."
      columns={[
        { label: "Bill", lead: true, render: (s) => <span className="game-name"><strong>{s.description}</strong></span> },
        { label: "Who", render: (s) => <span className="clip">{s.all ? "Every family" : s.team_id ? teamName(s.team_id) : familyName(s.family_id)}</span> },
        { label: "Amount", num: true, hint: "Each player's, for a team.", render: (s) => dollars(s.amount_cents) },
        { label: "Day", named: true, render: (s) => s.day },
        { label: "Received by", named: true, render: (s) => <span className="one-line">{Number(s.due_days) ? `${some(Number(s.due_days), "day")} later` : "—"}</span> },
        { label: "First month", named: true, render: (s) => <span className="one-line">{monthText(s.start_month)}</span> },
        { label: "Last month", named: true, render: (s) => <span className="one-line">{s.end_month ? monthText(s.end_month) : "—"}</span> },
        { label: "Status", render: (s) => <span className={s.active ? "pill pill-live" : "pill"}>{s.active ? "On" : "Paused"}</span> },
      ]}
      fields={() => [
        { name: "description", label: "What it's for", placeholder: "e.g. Monthly dues", half: true },
        { name: "status", label: "Status", type: "select", options: [["on", "On"], ["paused", "Paused"]], half: true },
        { name: "target", label: "Bill", type: "select", half: true,
          options: [["team", "Everyone on a team"], ["family", "One family"], ["all", "Every family"]] },
        { name: "team_id", label: "Team", type: "select", half: true, showIf: (v) => v.target === "team",
          options: [["", "Choose a team"], ...data.teams.map((t) => [t.team_id, teamLabel(t)])] },
        { name: "family_id", label: "Family", type: "select", half: true, showIf: (v) => v.target === "family",
          options: [["", "Choose a family"], ...data.families.map((f) => [f.family_id, f.name])] },
        { name: "amount", label: "Amount ($)", placeholder: "e.g. 50", half: true },
        { name: "day", label: "Day of the month", type: "number", min: 1, max: 28, half: true, hint: "1 to 28." },
        { name: "due_days", label: "Received within (days)", type: "number", min: 0, max: 60, half: true, hint: "Overdue after that. 0 = no date." },
        monthField("start_month", "First month"),
        monthField("end_month", "Last month", { hint: "Blank = no end." }),
      ]}
      newRecord={{ description: "", status: "on", target: "team", team_id: "", family_id: "", amount: "", day: "1", due_days: "0", start_month: todayIso().slice(0, 7), end_month: "" }}
      deleteMessage={(s) => `“${s.description}” will stop and be deleted. Bills it already made stay.`}
      onSave={async (v, s) => {
        await api.saveBillSchedule(siteId, s?.schedule_id, {
          description: v.description, amount_cents: toCents(v.amount, "Amount"), day: Number(v.day), due_days: Number(v.due_days) || 0,
          start_month: v.start_month, end_month: v.end_month, active: v.status === "on",
          ...(v.target === "all" ? { all: true } : v.target === "family" ? { family_id: v.family_id } : { team_id: v.team_id }),
        });
        await onChanged();
      }}
      onDelete={async (s) => {
        await api.deleteBillSchedule(siteId, s.schedule_id);
        await onChanged();
      }}
      footer={
        <>
        <section className="home-needs">
          <header>
            <h2 className="billing-reminder-title">
              Payment terms <InfoTip>For every program&apos;s fees. Families see them when they register. The registration fee's days count from the day the club accepts. A fee not received by its date is overdue. Bills already made keep their dates.</InfoTip>
            </h2>
            <div className="list-filters billing-terms">
              {termsMessage && <span className="muted small" role="status">{termsMessage}</span>}
              <label className="inline-field">
                Monthly fees due
                <select value={settings.due_day || 1} onChange={(e) => saveTerms({ due_day: Number(e.target.value) })}>
                  {days(1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
                </select>
              </label>
              <label className="inline-field">
                Received by
                <select value={settings.received_day || 0} onChange={(e) => saveTerms({ received_day: Number(e.target.value) })}>
                  <option value={0}>No date</option>
                  {days(settings.due_day || 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
                </select>
              </label>
              <label className="inline-field">
                Registration fee within
                <select value={settings.fee_days || 0} onChange={(e) => saveTerms({ fee_days: Number(e.target.value) })}>
                  <option value={0}>No date</option>
                  {[3, 5, 7, 10, 14, 21, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
                </select>
              </label>
            </div>
          </header>
        </section>
        <section className="home-needs">
          <header>
            <h2 className="billing-reminder-title">Overdue reminders <InfoTip>Emails each family with an overdue amount, at most this often.</InfoTip></h2>
            <div className="list-filters">
              {message && <span className="muted small" role="status">{message}</span>}
              <select aria-label="Overdue reminders" value={settings.overdue_reminders} onChange={(e) => saveSettings({ ...settings, overdue_reminders: e.target.value })}>
                <option value="">Off</option>
                <option value="on">On</option>
              </select>
              {settings.overdue_reminders === "on" && (
                <select aria-label="At most every" value={settings.every_days} onChange={(e) => saveSettings({ ...settings, every_days: Number(e.target.value) })}>
                  {[7, 14, 30].map((d) => <option key={d} value={d}>Every {d} days</option>)}
                </select>
              )}
            </div>
          </header>
        </section>
        </>
      }
    />
  );
}

// A discount code for the family's bills (a credit on the statement).
function BillCode({ siteId, family, onUsed }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [check, setCheck] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (family.balance_cents <= 0) return null;
  if (!open) return <button className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>Have a discount code?</button>;
  async function run(apply) {
    setBusy(true);
    setError("");
    try {
      const result = await api.applyBillCode(siteId, { family_id: family.family_id, code, ...(apply ? {} : { check: true }) });
      if (apply) {
        setOpen(false);
        setCheck(null);
        setCode("");
        onUsed();
      } else setCheck(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="billing-code">
      <input aria-label="Discount code" placeholder="Code" value={code} onChange={(e) => { setCode(e.target.value); setCheck(null); }} />
      {check ? (
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(true)}>Apply {dollars(check.off_cents)} off</button>
      ) : (
        <button className="btn btn-sm" disabled={busy || !code.trim()} onClick={() => run(false)}>Check</button>
      )}
      {error && <span className="error-text">{error}</span>}
    </div>
  );
}
