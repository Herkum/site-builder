// A reason, and the name typed out, before an action that can't be undone.
// COPY of frontend/src/components/platform/Shared.jsx,
// the app uses this one since 2027-01-01; the original stays until Platform
// Admin's step 6: change both; tests/drift.test.js compares them.
import { useState } from "react";
import { Modal } from "../../frontend/src/components/ui.js";
import { sameName } from "./names.js";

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
