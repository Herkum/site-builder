// COPY of frontend/src/components/platform/Shared.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useState } from "react";
import { CLUB_STATUS, formatDate } from "../../frontend/src/common.js";
import { ConfirmModal, IconButton, NoteIcon } from "../../frontend/src/components/ui.js";
import { METHODS } from "./platform.js";
// Shared with other components (common/frontend), re-exported for these screens.
export { ReasonModal, TypeName } from "../../common/frontend/confirm.jsx";
export { PlanTags } from "../../common/frontend/plans.jsx";

// Pieces Platform's tabs share.

export function PurchaseStatus({ p }) {
  if (p.refund) return <span className="game-name"><span className="pill">Refunded</span><NoteIcon text={p.refund.reason} /></span>;
  if (p.kind === "grant") return <span className="pill">{p.used_site_id ? "Used" : "Not used yet"}</span>;
  if (p.status === "declined") return <span className="game-name"><span className="pill">Declined</span><NoteIcon text={p.decline?.reason} /></span>;
  if (p.status === "pending") return <span className="pill pill-warn">Waiting for approval</span>;
  if (p.status === "open") return <span className="pill pill-warn">Approved, not paid</span>;
  if (p.status === "expired") return <span className="pill">Approval ran out</span>;
  return <span className="pill pill-live">{p.method ? `Paid (${METHODS[p.method] || p.method})` : "Paid"}</span>;
}

export function PaidThrough({ c }) {
  if (!c.subscription || c.subscription === "unpaid") return <span className="muted">—</span>;
  const [label, cls] = CLUB_STATUS[c.subscription] || ["", "pill"];
  return (
    <span className="game-name">
      {c.paid_through ? <span className="one-line">{formatDate(c.paid_through)}</span> : null}
      {c.subscription !== "paid" ? <span className={`one-line ${cls}`} title={label}>{label.split(":")[0]}</span> : null}
      {c.subscription_canceled ? <><span className="pill">Canceled</span><NoteIcon text={c.subscription_canceled.reason} /></> : null}
    </span>
  );
}

// Disable or Enable, on the row itself. Disabling asks first and says what
// happens; nothing else about it changes. `onSet(active)` saves.
export function SaleSwitch({ name, active, disabling, onSet }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function set(next) {
    setBusy(true);
    setError("");
    try {
      await onSet(next);
      setAsking(false);
    } catch (e) {
      setError(e.message);
      setAsking(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    // The row opens on a click: not on one in this dialog.
    // biome-ignore lint/a11y/useKeyWithClickEvents: only stops the click there
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops the click there
    <span onClick={(e) => e.stopPropagation()}>
      <IconButton icon={active ? "eye-off" : "eye"} label={`${active ? "Disable" : "Enable"} ${name}`} disabled={busy} onClick={() => (active ? setAsking(true) : set(true))} />
      {asking ? <ConfirmModal title={`${active ? "Disable" : "Enable"} ${name}?`} confirmLabel={active ? "Disable" : "Enable"} message={active ? disabling : "It's offered again."}
          busy={busy} error={error} onConfirm={() => set(!active)} onClose={() => setAsking(false)} /> : null}
    </span>
  );
}
