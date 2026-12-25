import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { money } from "../registration.js";
import { ACTIONS, WORKSPACES, workspaceHref } from "../workspaces.js";

// Tasks (the tasks Lambda): what needs someone's action, worked out from
// club data on every load. A task goes away once it's done; there's nothing
// to dismiss. Each kind shows only to roles that can act on it (admins and
// Club Managers: families and registrations; admins and Accounting: money).
const GROUPS = [
  { kind: "family_approval", title: "Families to approve", action: "parents", hint: "Joined online. Until approved they can only register and pay." },
  { kind: "registration_review", title: "Registrations to review", action: "registration", hint: "Accept, waitlist or decline." },
  { kind: "waitlist_spot", title: "Waitlisted with room now", action: "registration", hint: "Their division has open spots." },
  { kind: "refund", title: "Refunds to decide", action: "billing", hint: "Paid at registration, then declined or withdrawn. Refund it, or leave it as credit." },
  { kind: "overdue", title: "Overdue balances", action: "billing", hint: "Charges past their due date." },
];

function when(ms) {
  return ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
}

// Links open through the person's first role that has the screen (a Club
// Manager who is also Accounting reaches Billing as Accounting).
export default function Tasks({ siteId, roles }) {
  const linkTo = (action) => {
    const role = roles.find((r) => WORKSPACES[r]?.actions.includes(action));
    return role ? workspaceHref(siteId, role, action) : null;
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(() => api.getTasks(siteId).then(setData, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  async function approve(task) {
    setBusy(task.id);
    setError("");
    try {
      await api.updateFamily(siteId, task.family_id, { approval: "approved", family_revision: task.family_revision });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  if (!data) return error ? <p className="error-text">{error}</p> : <p className="muted">Loading…</p>;
  const groups = GROUPS.map((g) => ({ ...g, tasks: data.tasks.filter((t) => t.kind === g.kind) })).filter((g) => g.tasks.length);

  return (
    <div className="record-section tasks">
      <div className="dashboard-heading">
        <div>
          <h1>Tasks</h1>
          <p className="muted">What needs action. Each item goes away once it's done.</p>
        </div>
        <div className="heading-actions">
          <button className="btn" onClick={load}>Refresh</button>
        </div>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {!groups.length && <div className="empty-state">Nothing needs your attention right now.</div>}
      {groups.map((g) => (
        <section key={g.kind} className="task-group">
          <div className="task-group-head">
            <h3>
              {g.title} <span className="message-unread">{g.tasks.length}</span>
            </h3>
            {linkTo(g.action) && (
              <a className="btn btn-sm" href={linkTo(g.action)}>
                Open {ACTIONS[g.action].label}
              </a>
            )}
          </div>
          <p className="muted small">{g.hint}</p>
          <ul className="task-list">
            {g.tasks.map((t) => (
              <li key={g.kind + t.id} className="task-row">
                <div>
                  <strong>{t.title}</strong>
                  {t.family && <span className="muted"> · {t.family}</span>}
                  {t.detail && <div className="muted small">{t.detail}</div>}
                </div>
                <div className="task-meta">
                  {t.pending_family && <span className="pill pill-warn">Family not approved</span>}
                  {t.spots != null && <span className="pill">{t.spots} open</span>}
                  {t.amount_cents != null && <strong>{money(t.amount_cents)}</strong>}
                  {t.at > 0 && <span className="muted small">{when(t.at)}</span>}
                  {t.kind === "family_approval" && (
                    <button className="btn btn-sm btn-primary" disabled={busy === t.id} onClick={() => approve(t)}>
                      {busy === t.id ? "Approving…" : "Approve"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
