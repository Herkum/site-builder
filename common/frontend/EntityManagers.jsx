// COPY of frontend/src/components/EntityManagers.jsx,
// the app uses this one since 2027-01-01; the original stays until Club
// Manager's step 6: change both; tests/drift.test.js compares them.
import { useState } from "react";
import { ENTITY_KINDS, lastFirst } from "../../frontend/src/common.js";
import { ConfirmModal, IconButton, Modal } from "../../frontend/src/components/ui.js";

// Club Managers belong to the entity (sites/entities.py; decided
// 2026-12-28): each is Club Manager and Admin of every club it has, now and
// later. Platform Admins (Platform › Management) and the entity's own Club
// Managers (My Clubs › Organizations) add and remove them; the last one stays.

const nameOf = (m) => (m.name ? lastFirst(m) : "—");

// An entity's Club Managers and clubs. `onAdd({email, name})` and
// `onRemove(email)` save and return the entity.
export function EntityManagers({ entity, title, clubs, me, onAdd, onRemove, onClose }) {
  const [shown, setShown] = useState(entity);
  const [values, setValues] = useState({ email: "", name: "" });
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const managers = shown.managers || [];

  async function run(work) {
    setBusy(true);
    setError("");
    try {
      setShown(await work());
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function add(e) {
    e.preventDefault();
    if (await run(() => onAdd({ email: values.email.trim(), name: values.name.trim() }))) setValues({ email: "", name: "" });
  }

  return (
    <Modal title={title || shown.name} onClose={onClose} wide busy={busy}
      footer={
        <>
          {error && !removing ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </>
      }>
      {shown.note ? <p className="muted">{shown.note}</p> : null}
      <p className="muted small">Club Managers are Club Manager and Admin of every club below, and of any club added later. They're emailed, and so are each club's Admins.</p>
      <table className="home-table home-table-compact">
        <thead><tr><th>Club Manager</th><th>Email</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {managers.length ? managers.map((m) => (
            <tr key={m.email}>
              <td><strong>{nameOf(m)}</strong>{m.email === me ? <span className="muted"> (you)</span> : null}</td>
              <td><span className="clip">{m.email}</span></td>
              <td className="row-actions">
                <IconButton icon="trash" className="danger" disabled={busy || managers.length < 2}
                  label={managers.length < 2 ? "The last Club Manager stays: add another first" : `Remove ${m.email} as Club Manager`}
                  onClick={() => { setError(""); setRemoving(m); }} />
              </td>
            </tr>
          )) : <tr><td colSpan={3} className="muted">No Club Manager yet.</td></tr>}
        </tbody>
      </table>
      <form className="entity-manager-add" onSubmit={add}>
        <label className="field">
          <span>Email they sign in with</span>
          <input type="email" value={values.email} maxLength={254} onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))} />
        </label>
        <label className="field">
          <span>Name (optional)</span>
          <input value={values.name} maxLength={100} onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !values.email.trim()}>{busy ? "Saving…" : "+ Club Manager"}</button>
      </form>
      <h3 className="entity-clubs-title">Clubs</h3>
      {clubs.length ? (
        <ul className="entity-clubs">{clubs.map((c) => <li key={c.site_id}><strong>{c.name}</strong> <span className="muted">/{c.slug}/</span></li>)}</ul>
      ) : <p className="muted">No clubs yet.</p>}
      {removing ? (
        <ConfirmModal title="Remove this Club Manager?" confirmLabel="Remove" busy={busy} error={error}
          message={`${removing.name || removing.email} will no longer be Club Manager or Admin of ${shown.name}'s clubs. Other roles they have there stay.`}
          onConfirm={async () => { if (await run(() => onRemove(removing.email))) setRemoving(null); }} onClose={() => setRemoving(null)} />
      ) : null}
    </Modal>
  );
}

// Who a new club belongs to: one of the person's organizations, or a new one
// (name and type). `value`: {entity_id} or {name, kind}.
export function EntityPicker({ mine, value, onChange, kinds = ENTITY_KINDS }) {
  const picked = value.entity_id || "";
  return (
    <div className="plan-entity">
      <p className="plan-entity-note muted small">Who the club belongs to (required): a business, school or non-profit. Its Club Managers manage all of its clubs.</p>
      {mine?.length ? (
        <label className="field">
          <span>Organization</span>
          <select value={picked || "new"} onChange={(e) => onChange(e.target.value === "new" ? { name: "", kind: "" } : { entity_id: e.target.value })}>
            {mine.map((e) => <option key={e.entity_id} value={e.entity_id}>{e.name} · {kinds[e.kind] || e.kind}</option>)}
            <option value="new">A new organization…</option>
          </select>
        </label>
      ) : null}
      {picked ? null : (
        <>
          <label className="field">
            <span>{mine?.length ? "New organization" : "Organization"}</span>
            <input value={value.name || ""} maxLength={100} required aria-required="true" placeholder="e.g. Lincoln High School" onChange={(e) => onChange({ ...value, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Type</span>
            <select value={value.kind || ""} required aria-required="true" onChange={(e) => onChange({ ...value, kind: e.target.value })}>
              <option value="">Pick one</option>
              {Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
        </>
      )}
    </div>
  );
}

