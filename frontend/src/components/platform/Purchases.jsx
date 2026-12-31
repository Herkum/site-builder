import { useEffect, useState } from "react";
import { api, dollars, formatDate } from "../../common.js";
import { Icon, IconButton, Modal, RecordSection, some, usePages } from "../ui.js";
import { PurchaseStatus, ReasonModal } from "./Shared.jsx";
import { METHODS, day, moment, paidWith, purchaseWhat, refundText, waitingFor } from "./platform.js";

// Platform › Purchases (the sites Lambda's /platform/purchases): everything
// clubs bought, newest first. Free set-ups are no longer given here
// (2026-12-30); ones given before still work. A row opens the purchase; what
// changes it is in there, not on the row. Refunding is the hardest: a reason
// and the club's name typed out (decided 2026-12-30).

// Paid by check or cash: the club is made (or gets what was bought) now.
function MarkPaid({ purchase: p, busy, error, onSave, onClose }) {
  const [method, setMethod] = useState("check");
  const [reference, setReference] = useState("");
  const then = { club: "The club is made now, with them as its Club Manager and Admin.", more: `The bundle takes ${p.add_clubs} more clubs now.`,
    change: `The club moves to the ${p.plan?.name} bundle now.`, addon: `${p.addon?.name} goes on the club now.` }[p.kind] || "The year is added to the club now.";
  return (
    <Modal title={`${p.club}: paid by check or cash`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onSave({ action: "paid", method, reference })}>Mark {dollars(p.amount_cents)} paid</button>
        </>
      }>
      <p>From {p.email}. {then} They're emailed a receipt.</p>
      <label className="field">
        <span>Paid by</span>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          {Object.entries(METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Check number or note (optional)</span>
        <input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
      </label>
    </Modal>
  );
}

function PurchaseDetail({ purchase: p, busy, error, onApprove, ask, onClose }) {
  const waiting = waitingFor(p);
  const refundable = p.status === "paid" && !p.refund;
  return (
    <Modal title={`${p.club || "Purchase"}: ${dollars(p.amount_cents)}`} onClose={onClose} wide busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {waiting ? <button type="button" className="btn" disabled={busy} onClick={() => ask("decline")}>Decline…</button> : null}
          {waiting ? <button type="button" className={p.status === "open" ? "btn btn-primary" : "btn"} disabled={busy} onClick={() => ask("paid")}>Paid by check or cash…</button> : null}
          {p.status === "pending" ? <button type="button" className="btn btn-primary" disabled={busy} onClick={onApprove}>Approve</button> : null}
        </>
      }>
      <dl className="detail-list">
        <dt>Status</dt><dd><PurchaseStatus p={p} /></dd>
        <dt>Bought</dt><dd>{purchaseWhat(p)}</dd>
        <dt>By</dt><dd>{p.email}</dd>
        {p.discount ? <><dt>Discount</dt><dd>{p.discount.code}: {dollars(p.discount.cents)} off {dollars(p.discount.list_cents)}</dd></> : null}
        {p.addons?.length ? <><dt>Renewed with it</dt><dd>{p.addons.map((a) => `${a.quantity} × ${a.name} (${dollars(a.cents)})`).join(", ")}</dd></> : null}
        <dt>Started</dt><dd>{moment(p.created_at)}</dd>
        {p.approved_at ? <><dt>Approved</dt><dd>{moment(p.approved_at)}{p.approved_by ? ` by ${p.approved_by}` : ""}</dd></> : null}
        {p.paid_at ? <><dt>Paid</dt><dd>{moment(p.paid_at)}, {paidWith(p)}{p.paid_by ? `, recorded by ${p.paid_by}` : ""}</dd></> : null}
        {p.through ? <><dt>Covers</dt><dd>{p.starts ? `${formatDate(p.starts)} – ` : "Through "}{formatDate(p.through)}</dd></> : null}
        {p.decline ? <><dt>Declined</dt><dd>{moment(p.decline.at)} by {p.decline.by}: {p.decline.reason}</dd></> : null}
        {p.refund ? <><dt>Refunded</dt><dd>{dollars(p.refund.amount_cents)}, {moment(p.refund.at)} by {p.refund.by}: {p.refund.reason}</dd></> : null}
        <dt>Reference</dt><dd className="muted small">{p.purchase_id}</dd>
      </dl>
      {refundable ? (
        <details className="danger-zone">
          <summary>Refund this purchase</summary>
          <p className="small">{refundText(p)} The buyer is emailed why. It can't be undone.</p>
          <button type="button" className="btn btn-danger-outline" onClick={() => ask("refund")}>Refund {dollars(p.amount_cents)}…</button>
        </details>
      ) : null}
    </Modal>
  );
}

const SHOW = {
  "": ["Everything", () => true],
  waiting: ["Waiting", waitingFor],
  paid: ["Paid", (p) => p.status === "paid" && !p.refund],
  refunded: ["Refunded or declined", (p) => p.refund || p.status === "declined"],
};
const newest = (a, b) => Number(b.paid_at || b.created_at || 0) - Number(a.paid_at || a.created_at || 0);
const same = (a, b) => a.purchase_id === b.purchase_id && a.email === b.email;

export default function Purchases({ shared, search, band, words, org, clearOrg, onChanged }) {
  const [data, setData] = useState(null);
  const [show, setShow] = useState("");
  const [open, setOpen] = useState(null); // the purchase looked at
  const [asking, setAsking] = useState(""); // decline, paid or refund: its dialog
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getPlatformPurchases().then(setData, (e) => setError(e.message));
  }, []);
  const all = data?.purchases || [];
  // One organization's (from Management): for its clubs, or bought by its Club Managers.
  const ofOrg = (p) => !org || [p.site_id, p.used_site_id, ...(p.bundle_site_ids || [])].some((id) => id && org.sites.includes(id))
    || org.emails.includes(String(p.email || "").toLowerCase());
  const rows = all.filter((p) => ofOrg(p) && SHOW[show][1](p) && (!words || [p.email, p.club, p.slug, p.purchase_id, p.plan?.name].join(" ").toLowerCase().includes(words))).sort(newest);
  const [pageRows, pager] = usePages(rows, `${words}/${show}/${org?.name || ""}`, 25);
  async function run(work) {
    setBusy(true);
    setError("");
    try {
      const saved = await work();
      setAsking("");
      return saved;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function change(work) {
    const saved = await run(work);
    if (!saved) return;
    setData((d) => ({ ...d, purchases: d.purchases.map((p) => (same(p, saved) ? saved : p)) }));
    setOpen((p) => (p ? saved : p));
    onChanged?.();
  }
  const review = (p, body) => change(() => api.reviewPurchase(p, body));
  const ask = (what) => { setError(""); setAsking(what); };
  const paid = rows.filter((p) => p.status === "paid" && !p.refund);
  const kept = paid.reduce((t, p) => t + Number(p.amount_cents || 0), 0);
  const waiting = all.filter(waitingFor).length;
  const status = data ? `${waiting ? `${some(waiting, "purchase")} waiting. ` : ""}${dollars(kept)} from ${some(paid.length, "paid purchase")}${show || words ? " shown" : ""}.${
    data.plans_on_sale ? "" : " Nothing is on sale: clubs are free to set up."}` : "Loading…";
  const view = band(status);
  return (
    <>
      <RecordSection
        {...shared}
        toolbar={
          <div className="list-filters">
            <select value={show} aria-label="Show" onChange={(e) => setShow(e.target.value)}>
              {Object.entries(SHOW).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {search}
            {org ? <span className="tag">{org.name}<button type="button" aria-label={`Show every organization's purchases`} onClick={clearOrg}>×</button></span> : null}
          </div>
        }
        title="Purchases"
        intro="Everything clubs bought or renewed. Open one to approve it, record a check or cash, or refund it."
        band={{ ...view, notice: error && !open && !asking ? <p className="error-text" role="alert">{error}</p> : view.notice }}
        listTitle="Purchases"
        items={pageRows}
        onOpen={(p) => { setError(""); setOpen(p); }}
        rowKey={(p) => `${p.email}/${p.purchase_id}`}
        rowClass={(p) => (p.refund || p.status === "declined" ? "past" : "")}
        emptyText={!data ? "Loading…" : words || show ? "No purchases match." : "No purchases yet."}
        footer={pager}
        columns={[
          { label: "Club", lead: true, render: (p) => <span className="game-name"><strong>{p.club || "—"}</strong></span> },
          { label: "Bought", render: (p) => <span className="clip">{purchaseWhat(p)}</span> },
          { label: "By", render: (p) => <span className="clip">{p.email}</span> },
          { label: "Date", render: (p) => <span className="one-line" title={p.paid_at ? "Paid" : "Started, not paid"}>{day(p.paid_at || p.created_at)}</span> },
          { label: "Amount", num: true, render: (p) => dollars(p.amount_cents) },
          { label: "Status", render: (p) => <PurchaseStatus p={p} /> },
        ]}
        rowActions={(p) => (
          <>
            {p.status === "pending" ? <IconButton icon="clipboard" className="primary" label={`Review ${p.club}`} disabled={busy} onClick={(e) => { e.stopPropagation(); setError(""); setOpen(p); }} /> : null}
            <Icon name="open" size={18} />
          </>
        )}
      />
      {open ? <PurchaseDetail purchase={open} busy={busy} error={asking ? "" : error} ask={ask} onClose={() => setOpen(null)} onApprove={() => review(open, { action: "approve" })} /> : null}
      {asking === "refund" ? (
        <ReasonModal title={`Refund ${dollars(open.amount_cents)} to ${open.email}?`} label="Reason (emailed to the buyer)" confirm={`Refund ${dollars(open.amount_cents)}`} name={open.club}
          busy={busy} error={error} onClose={() => setAsking("")} onSave={(reason, typed) => change(() => api.refundPurchase(open, reason, typed))}>
          <p className="danger-note">{refundText(open)} It can't be undone.</p>
        </ReasonModal>
      ) : null}
      {asking === "decline" ? (
        <ReasonModal title={`Decline ${open.club}?`} label="Reason (emailed to the buyer)" confirm="Decline" busy={busy} error={error}
          onClose={() => setAsking("")} onSave={(reason) => review(open, { action: "decline", reason })}>
          <p>{open.email} isn't charged{open.kind === "club" ? ", and the address is let go" : ""}.</p>
        </ReasonModal>
      ) : null}
      {asking === "paid" ? <MarkPaid purchase={open} busy={busy} error={error} onClose={() => setAsking("")} onSave={(body) => review(open, body)} /> : null}
    </>
  );
}
