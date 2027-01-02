// COPY of frontend/src/components/platform/Purchases.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useState } from "react";
import { CUSTOM_PLAN, api, dollars, formatDate, planSummary, priceParts } from "../../frontend/src/common.js";
import { Modal } from "../../frontend/src/components/ui.js";
import { PurchaseStatus, ReasonModal } from "./Shared.jsx";
import { METHODS, clubState, day, moment, paidWith, purchaseWhat, refundText, waitingFor } from "./platform.js";

// A purchase for Platform Admins (the sites Lambda's /platform/purchases),
// opened from Management: its Tasks, a pending organization's row, an
// organization's or a club's purchases. There is no Purchases tab (since
// 2026-12-31). What changes a purchase is in its dialog, not on a row.
// Refunding is the hardest: a reason and the club's name typed out (decided
// 2026-12-30).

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

const APPROVED_DAYS = 14; // plans.APPROVED_MS: an approved purchase waits this long to be paid
const lower = (text) => String(text || "").toLowerCase();

// What was asked for, in a sentence.
function requestText(p) {
  const club = p.club || "the club";
  if (p.kind === "club") return `A new club, ${club}${p.clubs > 1 ? `, in a bundle of ${p.clubs} clubs` : ""}`;
  if (p.kind === "year") return `Another year for ${club}${p.clubs > 1 ? ` and its bundle (${p.clubs} clubs)` : ""}`;
  if (p.kind === "more") return `${p.add_clubs} more ${p.add_clubs === 1 ? "club" : "clubs"} for ${club}'s bundle, for the rest of its paid year`;
  if (p.kind === "change") return `Move ${club} from the ${p.from_plan?.name || "?"} bundle to ${p.plan?.name || "?"}, for the rest of its paid year`;
  if (p.kind === "addon") return `${p.quantity || 1} × ${p.addon?.name || "add-on"} for ${club}, for the rest of its paid year`;
  return purchaseWhat(p);
}

// What happens next, while it waits.
function nextText(p) {
  const made = p.kind === "club" ? " The club is made only once it's paid." : "";
  if (p.status === "pending") return `Approving emails ${p.email}, who then has ${APPROVED_DAYS} days to pay by card. Declining emails them your reason.${made}`;
  if (p.status === "open" && p.approved_at) {
    const until = day(Number(p.approved_at) + APPROVED_DAYS * 24 * 3600 * 1000);
    return `Waiting for ${p.email} to pay by card, until ${until}. Or record a check or cash payment.${made}`;
  }
  return "";
}

// Who it's for: the organization the buyer named (new or theirs), or the club's.
function orgFor(p, { entities = [], clubs = [] }) {
  const club = clubs.find((c) => c.site_id === p.site_id);
  const id = p.entity?.entity_id || club?.entity_id;
  const entity = id ? entities.find((e) => e.entity_id === id) : null;
  if (entity) return { entity, clubs: clubs.filter((c) => c.entity_id === entity.entity_id) };
  return p.entity?.name ? { named: p.entity } : null;
}

// One tab's details (the tab names it).
function Part({ children }) {
  return <dl className="detail-list purchase-part">{children}</dl>;
}

function OrgPart({ p, context }) {
  const kinds = context.kinds || {};
  const org = orgFor(p, context);
  if (!org) return <Part><dt>Name</dt><dd className="muted">None named</dd></Part>;
  if (org.named) {
    return (
      <Part>
        <dt>Name</dt><dd>{org.named.name} <span className="pill pill-warn">New</span></dd>
        <dt>Type</dt><dd>{kinds[org.named.kind] || org.named.kind || "—"}</dd>
        <dt>When paid</dt><dd>Made then, with {p.email} as its Club Manager (or theirs of that name and type, if they have one)</dd>
      </Part>
    );
  }
  const { entity, clubs } = org;
  return (
    <Part>
      <dt>Name</dt><dd>{entity.name}</dd>
      <dt>Type</dt><dd>{kinds[entity.kind] || entity.kind}</dd>
      <dt>Club Managers</dt><dd>{entity.managers?.length ? entity.managers.map((m) => (m.name ? `${m.name} (${m.email})` : m.email)).join("; ") : <span className="muted">None yet</span>}</dd>
      <dt>Clubs</dt><dd>{clubs.length ? clubs.map((c) => c.name).sort((x, y) => x.localeCompare(y)).join(", ") : <span className="muted">None yet</span>}</dd>
      {entity.note ? <><dt>Note</dt><dd>{entity.note}</dd></> : null}
      {entity.created_at ? <><dt>Since</dt><dd>{day(entity.created_at)}</dd></> : null}
    </Part>
  );
}

function BuyerPart({ p, context }) {
  const email = lower(p.email);
  const runs = (context.clubs || []).filter((c) => (c.managers || []).some((m) => lower(m.email) === email));
  const theirs = (context.purchases || []).filter((x) => lower(x.email) === email && x.purchase_id !== p.purchase_id && x.kind !== "grant");
  const paid = theirs.filter((x) => x.status === "paid" && !x.refund);
  const spent = paid.reduce((t, x) => t + Number(x.amount_cents || 0), 0);
  const refunded = theirs.filter((x) => x.refund).length;
  const declined = theirs.filter((x) => x.status === "declined").length;
  return (
    <Part>
      <dt>Email</dt><dd>{p.email}</dd>
      <dt>Club Manager of</dt><dd>{runs.length ? runs.map((c) => c.name).join(", ") : <span className="muted">No clubs yet</span>}</dd>
      <dt>Before this</dt>
      <dd>
        {theirs.length ? `${paid.length} paid (${dollars(spent)})` : <span className="muted">No other purchases</span>}
        {refunded ? `, ${refunded} refunded` : ""}{declined ? `, ${declined} declined` : ""}
      </dd>
    </Part>
  );
}

function ClubPart({ p, context }) {
  const club = (context.clubs || []).find((c) => c.site_id === p.site_id);
  if (p.kind === "club") {
    return (
      <Part>
        <dt>Name</dt><dd>{p.club}</dd>
        <dt>Address</dt><dd>{p.slug ? `${p.slug} (held until it's paid or declined)` : "—"}</dd>
        {p.clubs > 1 ? <><dt>Bundle</dt><dd>{p.clubs} clubs: this one first, the rest set up later in My Clubs</dd></> : null}
      </Part>
    );
  }
  return (
    <Part>
      <dt>Name</dt><dd>{p.club || club?.name || "—"}</dd>
      {p.slug ? <><dt>Address</dt><dd>{p.slug}</dd></> : null}
      {club ? <><dt>Now</dt><dd><span className={clubState(club)[1]}>{clubState(club)[0]}</span>{club.plan?.name ? ` · ${club.plan.name}` : ""}</dd></> : null}
      {club?.paid_through ? <><dt>Paid through</dt><dd>{formatDate(club.paid_through)}</dd></> : null}
      {p.bundle_site_ids?.length > 1 ? <><dt>Bundle</dt><dd>{p.bundle_site_ids.length} clubs: {p.bundle_site_ids.map((id) => (context.clubs || []).find((c) => c.site_id === id)?.name).filter(Boolean).join(", ")}</dd></> : null}
    </Part>
  );
}

// The bill of sale, itemized: the bundle (or what was added), each thing it
// includes on its own line, add-ons, a subtotal and discount, the total last.
// Purchases keep no price per option: a pick-and-choose bundle's lines are
// priced from today's default prices only while they still add up to what
// was charged; otherwise, and in a preset bundle, each says Included.
function headLine(p) {
  if (p.kind === "addon") return `${p.quantity || 1} × ${p.addon?.name || "add-on"}${p.domain_name ? `: ${p.domain_name}` : ""}`;
  const name = p.plan?.plan_id === CUSTOM_PLAN ? "Pick and choose bundle" : `${p.plan?.name || "?"} bundle`;
  const head = { club: `${name}, first year`, year: `${name}, another year`, more: `${p.add_clubs} more ${p.add_clubs === 1 ? "club" : "clubs"} on the ${name}`,
    change: `Move from ${p.from_plan?.name || "?"} to the ${name}` }[p.kind] || name;
  return `${head}${p.clubs > 1 && p.kind !== "more" ? ` (${p.clubs} clubs)` : ""}`;
}

function includedLines(p, prices, integrations, main) {
  const limits = p.kind === "addon" ? null : p.plan?.limits;
  if (!limits) return { lines: [], priced: false };
  if (!prices) return { lines: planSummary(limits, integrations).map((label) => ({ label })), priced: false };
  const parts = priceParts(limits, prices, integrations);
  const clubs = Math.max(1, Number(p.clubs) || 1);
  const priced = p.plan?.plan_id === CUSTOM_PLAN && ["club", "year"].includes(p.kind) && parts.cents * clubs === main && !parts.missing.length;
  return { lines: [...parts.lines, ...parts.missing].map((l) => ({ label: l.label, cents: priced ? l.cents * clubs : null })), priced };
}

function BillOfSale({ p, prices, integrations }) {
  const added = (p.addons || []).reduce((t, a) => t + Number(a.cents || 0), 0);
  const off = Number(p.discount?.cents || 0);
  const main = Number(p.code_on?.cents ?? p.discount?.list_cents ?? Number(p.amount_cents) + off - added);
  const { lines, priced } = includedLines(p, prices, integrations, main);
  const yearly = p.kind === "club" || p.kind === "year";
  const subtotal = main + added;
  return (
    <section className="bill-of-sale" aria-label="Bill of sale">
      <header>
        <h3>Bill of sale</h3>
        <span className="bill-date">{day(p.paid_at || p.created_at)}</span>
      </header>
      <dl className="detail-list bill-history">
        {p.through ? <><dt>Covers</dt><dd>{p.starts ? `${formatDate(p.starts)} – ` : "Through "}{formatDate(p.through)}</dd></> : yearly ? null : <><dt>Covers</dt><dd>The rest of the club's paid year</dd></>}
        {p.approved_at ? <><dt>Approved</dt><dd>{moment(p.approved_at)}{p.approved_by ? ` by ${p.approved_by}` : ""}</dd></> : null}
        {p.paid_at ? <><dt>Paid</dt><dd>{moment(p.paid_at)}, {paidWith(p)}{p.paid_by ? `, recorded by ${p.paid_by}` : ""}</dd></> : null}
        {p.decline ? <><dt>Declined</dt><dd>{moment(p.decline.at)} by {p.decline.by}: {p.decline.reason}</dd></> : null}
        {p.refund ? <><dt>Refunded</dt><dd>{dollars(p.refund.amount_cents)}, {moment(p.refund.at)} by {p.refund.by}: {p.refund.reason}</dd></> : null}
      </dl>
      {p.domain_error ? <p className="error-text small">Domain not registered: {p.domain_error}</p> : null}
      <table>
        <thead><tr><th>Item</th><th className="num">Amount</th></tr></thead>
        <tbody>
          <tr className="bill-head"><td>{headLine(p)}</td><td className="num">{priced ? "" : dollars(main)}</td></tr>
          {lines.map((l) => (
            <tr key={l.label} className="bill-item"><td>{l.label}</td><td className="num">{l.cents === null || l.cents === undefined ? <span className="muted">Included</span> : dollars(l.cents)}</td></tr>
          ))}
          {(p.addons || []).map((a) => (
            <tr key={a.addon_id || a.name} className="bill-head"><td>{a.quantity} × {a.name} (renewed with it)</td><td className="num">{dollars(a.cents)}</td></tr>
          ))}
          {p.discount ? (
            <>
              <tr className="bill-sub"><td>Subtotal</td><td className="num">{dollars(subtotal)}</td></tr>
              <tr><td>Discount code {p.discount.code}</td><td className="num">−{dollars(off)}</td></tr>
            </>
          ) : null}
        </tbody>
        <tfoot><tr><th>Total{yearly ? ", a year" : ""}</th><td className="num"><strong>{dollars(p.amount_cents)}</strong></td></tr></tfoot>
      </table>
    </section>
  );
}

const TABS = [["org", "Organization"], ["buyer", "Buyer"], ["club", "Club"]];

function PurchaseDetail({ purchase: p, context, busy, error, onApprove, ask, onClose }) {
  const waiting = waitingFor(p);
  const needsApproval = p.kind !== "addon" && p.plan?.plan_id === CUSTOM_PLAN && !p.approved_at;
  const refundable = p.status === "paid" && !p.refund;
  const next = nextText(p);
  const [tab, setTab] = useState("org");
  return (
    <Modal title={`${p.club || "Purchase"}: ${dollars(p.amount_cents)}`} onClose={onClose} wide busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {waiting ? <button type="button" className="btn" disabled={busy} onClick={() => ask("decline")}>Decline…</button> : null}
          {waiting && !needsApproval ? <button type="button" className={p.status === "open" ? "btn btn-primary" : "btn"} disabled={busy} onClick={() => ask("paid")}>Paid by check or cash…</button> : null}
          {p.status === "pending" ? <button type="button" className="btn btn-primary" disabled={busy} onClick={onApprove}>Approve</button> : null}
        </>
      }>
      <p className="purchase-ask"><strong>{requestText(p)}</strong></p>
      {next ? <p className="muted">{next}</p> : null}
      <div className="tabs" role="tablist" aria-label="About this purchase">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" className="purchase-tab">
        {tab === "org" ? <OrgPart p={p} context={context} /> : null}
        {tab === "buyer" ? <BuyerPart p={p} context={context} /> : null}
        {tab === "club" ? <ClubPart p={p} context={context} /> : null}
      </div>
      <BillOfSale p={p} prices={context.prices} integrations={context.integrations} />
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

// One purchase and what can be done to it. `onSaved(purchase)` after each
// change. `context` {entities, clubs, kinds, purchases, prices,
// integrations}: what Management loaded, for the organization, the buyer,
// the club and the bill of sale.
export function PurchaseReview({ purchase, context = {}, onSaved, onClose }) {
  const [p, setP] = useState(purchase);
  const [asking, setAsking] = useState(""); // decline, paid or refund: its dialog
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(work) {
    setBusy(true);
    setError("");
    try {
      const saved = await work();
      setAsking("");
      setP(saved);
      onSaved?.(saved);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const review = (body) => change(() => api.reviewPurchase(p, body));
  const ask = (what) => { setError(""); setAsking(what); };
  return (
    <>
      <PurchaseDetail purchase={p} context={context} busy={busy} error={asking ? "" : error} ask={ask} onClose={onClose} onApprove={() => review({ action: "approve" })} />
      {asking === "refund" ? (
        <ReasonModal title={`Refund ${dollars(p.amount_cents)} to ${p.email}?`} label="Reason (emailed to the buyer)" confirm={`Refund ${dollars(p.amount_cents)}`} name={p.club}
          busy={busy} error={error} onClose={() => setAsking("")} onSave={(reason, typed) => change(() => api.refundPurchase(p, reason, typed))}>
          <p className="danger-note">{refundText(p)} It can't be undone.</p>
        </ReasonModal>
      ) : null}
      {asking === "decline" ? (
        <ReasonModal title={`Decline ${p.club}?`} label="Reason (emailed to the buyer)" confirm="Decline" busy={busy} error={error}
          onClose={() => setAsking("")} onSave={(reason) => review({ action: "decline", reason })}>
          <p>{p.email} isn't charged{p.kind === "club" ? ", and the address is let go" : ""}.</p>
        </ReasonModal>
      ) : null}
      {asking === "paid" ? <MarkPaid purchase={p} busy={busy} error={error} onClose={() => setAsking("")} onSave={review} /> : null}
    </>
  );
}

// Purchases newest first; a row opens one (`onOpen`).
export function PurchaseTable({ purchases, onOpen, club = false }) {
  return (
    <table className="home-table home-table-compact">
      <thead><tr><th>Date</th>{club ? <th>Club</th> : null}<th>Bought</th><th>By</th><th className="num">Amount</th><th>Status</th></tr></thead>
      <tbody>
        {purchases.map((p) => (
          <tr key={`${p.email}/${p.purchase_id}`} className={p.kind === "grant" ? "" : "row-opens"} onClick={p.kind === "grant" ? undefined : () => onOpen(p)}>
            <td className="one-line">{day(p.paid_at || p.created_at)}</td>
            {club ? <td>{p.club || "—"}</td> : null}
            <td>{purchaseWhat(p)}{p.through ? <div className="muted small">Through {formatDate(p.through)}</div> : null}</td>
            <td><span className="clip">{p.email}</span></td>
            <td className="num">{p.kind === "grant" ? "Free" : dollars(p.amount_cents)}{p.discount ? <div className="muted small">{p.discount.code} −{dollars(p.discount.cents)}</div> : null}</td>
            <td><PurchaseStatus p={p} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
