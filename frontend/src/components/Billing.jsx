import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { toCents } from "../registration.js";
import { teamLabel } from "../teams.js";
import { formatDate, todayIso } from "./ClubSections.jsx";
import { Modal } from "./Modal.jsx";
import { IconButton } from "./Icons.jsx";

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
          <span>Type</span>
          <select value={values.kind} onChange={(e) => set({ kind: e.target.value })}>
            <option value="charge">Charge (a family owes)</option>
            <option value="payment">Payment received</option>
            <option value="credit">Credit (discount, scholarship, adjustment)</option>
            <option value="donation">Donation (a gift; not part of the balance)</option>
            <option value="refund">Refund (money given back; at most the family's credit)</option>
          </select>
        </label>
        {charge && (
          <label className="field half">
            <span>Bill</span>
            <select value={values.target} onChange={(e) => set({ target: e.target.value })}>
              <option value="team">Everyone on a team (one per player)</option>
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
            <span>Due date (optional)</span>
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

function EntriesTable({ entries, familyName, onVoid, onReceipt, showFamily = true }) {
  if (!entries.length) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="table-wrap">
      <table className="record-table record-table-compact">
        <thead>
          <tr>
            <th>Date</th>
            {showFamily && <th>Family</th>}
            <th>What</th>
            <th className="num">Amount</th>
            <th>Status</th>
            {(onVoid || onReceipt) && <th />}
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.entry_id} className={e.voided_at ? "row-disabled" : ""}>
              <td>{formatDate(e.date)}</td>
              {showFamily && <td>{familyName(e.family_id, e)}</td>}
              <td>
                {entryText(e)}
                {e.kind === "charge" && e.due_date && <div className="muted small">Due {formatDate(e.due_date)}</div>}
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
              {(onVoid || onReceipt) && (
                <td className="row-actions">
                  {onReceipt && !e.voided_at && RECEIPTS.includes(e.kind) && (
                    <button className="btn btn-sm btn-ghost" onClick={() => onReceipt(e)}>Receipt</button>
                  )}
                  {onVoid && !e.voided_at && e.kind !== "failed" && (
                    <button className="btn btn-sm btn-ghost" onClick={() => onVoid(e)}>Void</button>
                  )}
                </td>
              )}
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
    <Modal title={family.name} onClose={onClose} wide>
      <div className="billing-family-summary">
        <div>
          <span className="muted small">Balance</span>
          <strong>{dollars(family.balance_cents)}</strong> <span className={cls}>{status}</span>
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
      </div>
      {family.children.length > 0 && <p className="muted small">Children: {family.children.map((c) => c.name).join(", ")}</p>}
      <div className="heading-actions billing-family-actions">
        <button className="btn btn-sm" onClick={() => onAdd("charge")}>+ Charge</button>
        <button className="btn btn-sm" onClick={() => onAdd("payment")}>+ Payment</button>
        <button className="btn btn-sm" onClick={() => onAdd("credit")}>+ Credit</button>
        {family.balance_cents < 0 && <button className="btn btn-sm" onClick={() => onAdd("refund")}>+ Refund</button>}
      </div>
      <EntriesTable entries={entries} onVoid={onVoid} onReceipt={onReceipt} showFamily={false} />
    </Modal>
  );
}

export default function Billing({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("families");
  const [search, setSearch] = useState("");
  const [owing, setOwing] = useState("");
  const [kind, setKind] = useState("");
  const [adding, setAdding] = useState(null); // { kind, family_id } | {}
  const [voiding, setVoiding] = useState(null);
  const [openFamily, setOpenFamily] = useState(null);
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState(null);

  const load = useCallback(() => api.getBilling(siteId).then(setData, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!data) return <p className="muted">Loading…</p>;

  // Gifts and store orders from the public site have no family: the giver.
  const familyName = (id, e) => id
    ? data.families.find((f) => f.family_id === id)?.name || "Deleted family"
    : `${e?.donor_name || e?.donor_email || "Someone"} (online)`;
  const family = openFamily && data.families.find((f) => f.family_id === openFamily);
  const q = search.trim().toLowerCase();
  const families = data.families.filter(
    (f) =>
      (!q || f.name.toLowerCase().includes(q) || f.children.some((c) => c.name.toLowerCase().includes(q))) &&
      (!owing || (owing === "overdue" ? f.overdue_cents > 0 : f.balance_cents > 0))
  );
  const all = [...data.entries, ...(data.failed || [])].sort((a, b) => (a.date === b.date ? (b.created_at || 0) - (a.created_at || 0) : a.date < b.date ? 1 : -1));
  const entries = all.filter((e) => (!kind || e.kind === kind) && (!q || familyName(e.family_id, e).toLowerCase().includes(q)));
  const { totals } = data;

  function exportCsv() {
    downloadCsv(`billing-${data.today}.csv`, [
      ["Date", "Family", "Type", "Child", "Description", "Method", "Reference", "Amount", "Due", "Status", "Voided", "Void reason", "Note"],
      ...entries.map((e) => [
        e.date,
        familyName(e.family_id, e),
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

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Billing</h1>
          <p className="muted">
            Bill families, record what they pay, and see who owes. Families pay the club directly (Club Info's payment methods) and you
            record it here{data.online ? ", or pay online from their statement (shown as Card payments)" : ""}.
          </p>
          {data.online?.test_mode && (
            <p className="billing-test-banner">
              Online payments are in <strong>test mode</strong>: parents can try paying with test cards, no money moves, and those
              payments show here with &ldquo;Test mode&rdquo; in the reference. Void them when you're done testing.
            </p>
          )}
        </div>
        <div className="heading-actions">
          <button className="btn" onClick={() => setAdding({ kind: "payment" })}>Record payment</button>
          <button className="btn btn-primary" onClick={() => setAdding({ kind: "charge" })}>+ New bill</button>
        </div>
      </div>

      <div className="billing-totals">
        <div className="billing-total">
          <span className="muted small">Outstanding</span>
          <strong>{dollars(totals.outstanding_cents)}</strong>
        </div>
        <div className={totals.overdue_cents ? "billing-total overdue" : "billing-total"}>
          <span className="muted small">Overdue</span>
          <strong>{dollars(totals.overdue_cents)}</strong>
        </div>
        <div className="billing-total">
          <span className="muted small">Received this month</span>
          <strong>{dollars(totals.received_month_cents)}</strong>
        </div>
        <div className="billing-total">
          <span className="muted small">Credit on account</span>
          <strong>{dollars(totals.credit_cents)}</strong>
        </div>
        {totals.sales_month_cents > 0 && (
          <div className="billing-total">
            <span className="muted small">Store sales this month</span>
            <strong>{dollars(totals.sales_month_cents)}</strong>
          </div>
        )}
        {totals.donations_month_cents > 0 && (
          <div className="billing-total">
            <span className="muted small">Donations this month</span>
            <strong>{dollars(totals.donations_month_cents)}</strong>
          </div>
        )}
      </div>

      {notice && <p className="muted small">{notice}</p>}

      <div className="record-toolbar">
        <div className="segmented" role="tablist" aria-label="Billing">
          {[["families", "Families"], ["activity", "Activity"], ["recurring", "Recurring & reminders"]].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={view === key} className={view === key ? "active" : ""} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
        {view !== "recurring" && (
          <input type="search" placeholder={view === "families" ? "Search families or children" : "Search families"} value={search}
            onChange={(e) => setSearch(e.target.value)} />
        )}
        {view === "recurring" ? null : view === "families" ? (
          <select aria-label="Balance" value={owing} onChange={(e) => setOwing(e.target.value)}>
            <option value="">All families</option>
            <option value="owing">Owes money</option>
            <option value="overdue">Overdue</option>
          </select>
        ) : (
          <>
            <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All entries</option>
              <option value="charge">Charges</option>
              <option value="payment">Payments</option>
              <option value="credit">Credits</option>
              <option value="donation">Donations</option>
              <option value="sale">Store sales</option>
              <option value="failed">Declined and stopped</option>
            </select>
            <button className="btn btn-sm" onClick={exportCsv} disabled={!entries.length}>Export CSV</button>
          </>
        )}
      </div>

      {view === "recurring" ? (
        <RecurringPanel siteId={siteId} data={data} onChanged={load} />
      ) : view === "families" ? (
        data.families.length === 0 ? (
          <div className="empty-state"><p>No families yet. Add them in Parents first.</p></div>
        ) : (
          <div className="table-wrap">
            <table className="record-table">
              <thead>
                <tr>
                  <th>Family</th>
                  <th>Children</th>
                  <th className="num">Billed</th>
                  <th className="num">Paid</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {families.map((f) => {
                  const [status, cls] = balanceStatus(f);
                  return (
                    <tr key={f.family_id} className="clickable" onClick={() => setOpenFamily(f.family_id)}>
                      <td><strong>{f.name}</strong></td>
                      <td className="muted">{f.children.map((c) => c.name).join(", ") || "—"}</td>
                      <td className="num">{dollars(f.billed_cents)}</td>
                      <td className="num">{dollars(f.received_cents)}</td>
                      <td className="num"><strong>{dollars(f.balance_cents)}</strong></td>
                      <td>
                        <span className={cls}>{status}</span>
                        {f.overdue_cents > 0 && <div className="muted small">{dollars(f.overdue_cents)} overdue</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <EntriesTable entries={entries} familyName={familyName} onVoid={setVoiding} onReceipt={setReceipt} />
      )}
      {receipt && <ReceiptModal club={data.club} who={familyName(receipt.family_id, receipt)} entry={receipt} onClose={() => setReceipt(null)} />}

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
            setNotice(
              (n > 1 ? `Added ${n} charges.` : "Saved.") +
                (result.skipped.length ? ` Not billed (no family yet): ${result.skipped.join(", ")}.` : "")
            );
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
    </div>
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
  const backHash = give ? `#/club/${siteId}/give` : billingHash(siteId);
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
      {payment.items?.length > 0 && (
        <div className="reg-cost">
          {payment.items.map((i) => (
            <div className="reg-line" key={i.item_id}>
              <span>{i.quantity} × {i.name}</span>
              <strong>{dollars(i.price_cents * i.quantity)}</strong>
            </div>
          ))}
        </div>
      )}
      {payment.donation_cents > 0 && (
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
          <a className="btn" href={backHash}>{give ? "Back" : "Back to Billing"}</a>
        </>
      )}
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
      {step === "paid" && (
        <p className="billing-paid-banner">
          Payment received{data.online?.test_mode ? " (test mode: no money moved)" : ""}. It's on your statement below.{" "}
          <a href={billingHash(siteId)}>Dismiss</a>
        </p>
      )}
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
            <EntriesTable entries={f.entries} showFamily={false} onReceipt={(e) => setReceipt({ ...e, who: f.name })} />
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
function RecurringPanel({ siteId, data, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [settings, setSettings] = useState(data.settings || { overdue_reminders: "", every_days: 14 });
  const [message, setMessage] = useState("");
  const teamName = (id) => teamLabel(data.teams.find((t) => t.team_id === id) || { name: "Deleted team" });
  const familyName = (id) => data.families.find((f) => f.family_id === id)?.name || "Deleted family";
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
  return (
    <div className="billing-recurring">
      <div className="dashboard-heading">
        <div>
          <h2>Recurring bills</h2>
          <p className="muted small">Billed automatically each month on the day you pick (one charge per player for a team).</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Recurring bill</button>
      </div>
      {data.schedules.length === 0 ? <p className="muted">None yet.</p> : (
        <table className="record-table record-table-compact">
          <thead><tr><th>Bill</th><th>Who</th><th className="num">Amount</th><th>When</th><th /></tr></thead>
          <tbody>
            {data.schedules.map((s) => (
              <tr key={s.schedule_id} className={s.active ? "" : "row-disabled"}>
                <td>{s.description}{!s.active && <span className="pill">Paused</span>}</td>
                <td>{s.all ? "Every family" : s.team_id ? `${teamName(s.team_id)} (each player)` : familyName(s.family_id)}</td>
                <td className="num">{dollars(s.amount_cents)}</td>
                <td className="muted small">Day {s.day} from {s.start_month}{s.end_month ? ` to ${s.end_month}` : ""}{s.due_days ? `, due ${s.due_days} days later` : ""}</td>
                <td className="row-actions"><IconButton icon="edit" label="Edit" onClick={() => setEditing(s)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Overdue reminders</h2>
      <div className="billing-reminders">
        <label className="field">
          <span>Email families with an overdue amount</span>
          <select value={settings.overdue_reminders} onChange={(e) => saveSettings({ ...settings, overdue_reminders: e.target.value })}>
            <option value="">Off</option>
            <option value="on">On</option>
          </select>
        </label>
        <label className="field">
          <span>At most every</span>
          <select value={settings.every_days} onChange={(e) => saveSettings({ ...settings, every_days: Number(e.target.value) })}>
            {[7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
        {message && <span className="muted small">{message}</span>}
      </div>
      {editing && <ScheduleModal siteId={siteId} data={data} schedule={editing} onClose={() => setEditing(null)}
        onDone={() => { setEditing(null); onChanged(); }} />}
    </div>
  );
}

function ScheduleModal({ siteId, data, schedule, onDone, onClose }) {
  const existing = !!schedule.schedule_id;
  const [v, setV] = useState({
    description: schedule.description || "", amount: schedule.amount_cents ? String(schedule.amount_cents / 100) : "",
    target: schedule.all ? "all" : schedule.family_id ? "family" : "team", team_id: schedule.team_id || "", family_id: schedule.family_id || "",
    day: schedule.day || 1, due_days: schedule.due_days || 0, start_month: schedule.start_month || todayIso().slice(0, 7),
    end_month: schedule.end_month || "", active: schedule.active !== false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { description: v.description, amount_cents: toCents(v.amount, "Amount"), day: Number(v.day), due_days: Number(v.due_days),
        start_month: v.start_month, end_month: v.end_month, active: v.active,
        ...(v.target === "all" ? { all: true } : v.target === "family" ? { family_id: v.family_id } : { team_id: v.team_id }) };
      await api.saveBillSchedule(siteId, schedule.schedule_id, body);
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await api.deleteBillSchedule(siteId, schedule.schedule_id);
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={existing ? "Recurring bill" : "New recurring bill"} onClose={onClose}
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          {existing && <IconButton icon="trash" label="Delete recurring bill" className="danger outline" disabled={busy} onClick={remove} />}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }>
      <div className="field-grid">
        <label className="field half"><span>What it's for</span><input value={v.description} maxLength={200} placeholder="Monthly dues" onChange={(e) => set({ description: e.target.value })} /></label>
        <label className="field half"><span>Amount</span><input value={v.amount} inputMode="decimal" placeholder="$" onChange={(e) => set({ amount: e.target.value })} /></label>
        <label className="field half">
          <span>Bill</span>
          <select value={v.target} onChange={(e) => set({ target: e.target.value })}>
            <option value="team">Everyone on a team (one per player)</option>
            <option value="family">One family</option>
            <option value="all">Every family</option>
          </select>
        </label>
        {v.target === "team" && (
          <label className="field half"><span>Team</span>
            <select value={v.team_id} onChange={(e) => set({ team_id: e.target.value })}>
              <option value="">Choose a team</option>
              {data.teams.map((t) => <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>)}
            </select>
          </label>
        )}
        {v.target === "family" && (
          <label className="field half"><span>Family</span>
            <select value={v.family_id} onChange={(e) => set({ family_id: e.target.value })}>
              <option value="">Choose a family</option>
              {data.families.map((f) => <option key={f.family_id} value={f.family_id}>{f.name}</option>)}
            </select>
          </label>
        )}
        <label className="field half"><span>Day of the month (1-28)</span><input type="number" min={1} max={28} value={v.day} onChange={(e) => set({ day: e.target.value })} /></label>
        <label className="field half"><span>Due (days later; 0 = no due date)</span><input type="number" min={0} max={60} value={v.due_days} onChange={(e) => set({ due_days: e.target.value })} /></label>
        <label className="field half"><span>First month</span><input type="month" value={v.start_month} onChange={(e) => set({ start_month: e.target.value })} /></label>
        <label className="field half"><span>Last month (blank = no end)</span><input type="month" value={v.end_month} onChange={(e) => set({ end_month: e.target.value })} /></label>
        <label className="field half check-field"><input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.target.checked })} /> <span>Active</span></label>
      </div>
    </Modal>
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
