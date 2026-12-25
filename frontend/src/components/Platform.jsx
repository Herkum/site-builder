import { useEffect, useState } from "react";
import { api } from "../api.js";
import { Modal } from "./Modal.jsx";

const day = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

// Platform admins (Terraform `platform_admins`; the sites Lambda's
// /platform routes): every club, newest waiting first. Approve a new club
// (it can't publish until then), take a site down (unpublished, publishing
// refused; the club's admins get the reason), or restore it.
export default function Platform() {
  const [clubs, setClubs] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [takingDown, setTakingDown] = useState(null);
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");

  useEffect(() => {
    api.getPlatformClubs().then((d) => setClubs(d.clubs), (e) => setError(e.message === "not found" ? "Only platform admins can open this page." : e.message));
  }, []);

  async function act(club, body) {
    setBusy(club.site_id);
    setError("");
    try {
      const saved = await api.platformAction(club.site_id, body);
      setClubs((all) => all.map((c) => (c.site_id === saved.site_id ? saved : c)));
      setTakingDown(null);
      setReason("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  const words = filter.trim().toLowerCase();
  const shown = (clubs || []).filter((c) => !words || [c.name, c.slug, c.created_by].join(" ").toLowerCase().includes(words));
  const state = (c) => (c.takedown ? ["Taken down", "pill pill-danger"] : c.approval === "pending" ? ["Waiting for approval", "pill pill-warn"]
    : c.published_at ? ["Live", "pill pill-live"] : ["Draft", "pill"]);

  return (
    <div className="dashboard">
      <header className="topbar">
        <div className="brand">
          <div className="logo-mark small" aria-hidden="true" />
          Site Builder · Platform
        </div>
        <div className="topbar-right">
          <a className="btn btn-ghost" href="#/">Home</a>
        </div>
      </header>
      <main className="dashboard-main">
        <div className="dashboard-heading">
          <div>
            <h1>Clubs</h1>
            <p className="muted">Approve new clubs before they can publish; take down a site that breaks the rules (the club's admins are emailed the reason).</p>
          </div>
          <input className="access-search" type="search" value={filter} placeholder="Search name, address, creator" aria-label="Search clubs"
            onChange={(e) => setFilter(e.target.value)} />
        </div>
        {error && <p className="error-text">{error}</p>}
        {!clubs && !error && <p className="muted">Loading…</p>}
        {clubs && (
          <table className="record-table">
            <thead>
              <tr><th>Club</th><th>Created</th><th>State</th><th /></tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const [label, cls] = state(c);
                return (
                  <tr key={c.site_id}>
                    <td><strong>{c.name}</strong><div className="muted small">/{c.slug}/</div></td>
                    <td>{day(c.created_at)}<div className="muted small">{c.created_by}</div></td>
                    <td>
                      <span className={cls}>{label}</span>
                      {c.takedown && <div className="muted small">{c.takedown.reason}</div>}
                    </td>
                    <td className="row-actions">
                      {c.approval === "pending" && (
                        <button className="btn btn-sm btn-primary" disabled={busy === c.site_id} onClick={() => act(c, { action: "approve" })}>Approve</button>
                      )}
                      {c.takedown ? (
                        <button className="btn btn-sm" disabled={busy === c.site_id} onClick={() => act(c, { action: "restore" })}>Restore</button>
                      ) : (
                        <button className="btn btn-sm btn-ghost danger-text" disabled={busy === c.site_id} onClick={() => setTakingDown(c)}>Take down</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </main>
      {takingDown && (
        <Modal title={`Take down ${takingDown.name}?`} onClose={() => setTakingDown(null)}
          footer={
            <>
              <button className="btn" onClick={() => setTakingDown(null)}>Cancel</button>
              <button className="btn btn-danger" disabled={!reason.trim() || busy === takingDown.site_id} onClick={() => act(takingDown, { action: "takedown", reason })}>
                Take down
              </button>
            </>
          }>
          <p>The published site is removed at once and the club can't publish until you restore it. Its data stays.</p>
          <label className="field">
            <span>Reason (emailed to the club's admins)</span>
            <textarea rows={3} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
        </Modal>
      )}
    </div>
  );
}
