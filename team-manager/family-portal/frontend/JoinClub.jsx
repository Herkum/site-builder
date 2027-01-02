// COPY of frontend/src/components/JoinClub.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import { MAX_JOIN_CHILDREN, RELATIONSHIPS, api, logout, workspaceHref } from "../../../frontend/src/common.js";
import { IconButton } from "../../../frontend/src/components/ui.js";

// Joining a club online (family Lambda, /family/join): someone signed in with
// an email the club doesn't have yet adds their family (them as the parent,
// their children on no team) and goes on to Registration. The family waits
// for the club's approval (Parents) before anything but Registration and
// paying for it opens.
const blankChild = () => ({ first_name: "", last_name: "", birth_date: "" });

export default function JoinClub({ siteId, email, club }) {
  const [parent, setParent] = useState({ name: "", relationship: "", phone: "" });
  const [children, setChildren] = useState([blankChild()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setChild = (index, patch) => setChildren((list) => list.map((c, i) => (i === index ? { ...c, ...patch } : c)));

  async function join(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.joinClub(siteId, { parent, children });
      window.location.replace(workspaceHref(siteId, "parent", "registration"));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="centered-page">
      <form className="login-card join-card" onSubmit={join}>
        {club.logo ? <img className="join-logo" src={club.logo} alt="" /> : null}
        <h1>Join {club.club || "the club"}</h1>
        <p>
          You're signed in as <strong>{email}</strong>. Add your family to register your children. The club reviews every
          registration and approves new families before messages and team features open.
        </p>
        <fieldset className="join-section">
          <legend>You</legend>
          <label className="field">
            Your name
            <input value={parent.name} maxLength={100} required autoComplete="name" onChange={(e) => setParent({ ...parent, name: e.target.value })} />
          </label>
          <div className="field-grid">
            <label className="field half">
              Relationship (optional)
              <select value={parent.relationship} onChange={(e) => setParent({ ...parent, relationship: e.target.value })}>
                <option value="">Choose…</option>
                {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="field half">
              Phone (optional)
              <input value={parent.phone} maxLength={40} type="tel" autoComplete="tel" onChange={(e) => setParent({ ...parent, phone: e.target.value })} />
            </label>
          </div>
        </fieldset>
        <fieldset className="join-section">
          <legend>Your children</legend>
          {children.map((c, i) => (
            <div className="field-grid join-child"
              // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id, and one made from the row would change as it's typed in
              key={i}>
              <label className="field half">
                First name
                <input value={c.first_name} maxLength={50} required onChange={(e) => setChild(i, { first_name: e.target.value })} />
              </label>
              <label className="field half">
                Last name
                <input value={c.last_name} maxLength={50} onChange={(e) => setChild(i, { last_name: e.target.value })} />
              </label>
              <label className="field half">
                Birth date
                <input type="date" value={c.birth_date} required onChange={(e) => setChild(i, { birth_date: e.target.value })} />
              </label>
              {children.length > 1 && (
                <IconButton icon="trash" label="Remove child" className="danger outline join-remove" onClick={() => setChildren((list) => list.filter((_, j) => j !== i))} />
              )}
            </div>
          ))}
          {children.length < MAX_JOIN_CHILDREN && (
            <button type="button" className="btn btn-sm" onClick={() => setChildren((list) => [...list, blankChild()])}>
              + Add another child
            </button>
          )}
        </fieldset>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
          {busy ? "Adding your family…" : "Join and register"}
        </button>
        <p className="small">
          Not you, or is the club expecting a different email?{" "}
          <button type="button" className="link-button" onClick={logout}>Sign out</button>
        </p>
      </form>
    </div>
  );
}
