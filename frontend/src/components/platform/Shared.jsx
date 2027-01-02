import { useState } from "react";
import { CLUB_STATUS, formatDate, planTags } from "../../common.js";
import { ConfirmModal, IconButton, Modal, NoteIcon } from "../ui.js";
import { METHODS, sameName } from "./platform.js";

// Pieces Platform's tabs share.

// A reason, then an action the person affected is emailed about. `name`: it
// has to be typed out too, for what can't be undone.
export function ReasonModal({ title, children, label, confirm, name, busy, error, onSave, onClose }) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const ready = reason.trim() && (!name || sameName(typed, name));
  return (
    <Modal title={title} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || !ready} onClick={() => onSave(reason, typed)}>{busy ? "Working…" : confirm}</button>
        </>
      }>
      {children}
      <label className="field">
        <span>{label}</span>
        {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
        <textarea rows={3} value={reason} maxLength={500} autoFocus onChange={(e) => setReason(e.target.value)} />
      </label>
      {name ? <TypeName name={name} value={typed} onChange={setTyped} /> : null}
    </Modal>
  );
}

export function TypeName({ name, value, onChange }) {
  return (
    <label className="field">
      <span>Type <strong className="type-name">{name}</strong> to confirm</span>
      <input value={value} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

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

// What a bundle (or a club's plan) includes, as small tags (Bundles, Management).
export function PlanTags({ limits, integrations }) {
  return <span className="plan-tags">{planTags(limits, integrations).map((t) => <span key={t} className="pill">{t}</span>)}</span>;
}
