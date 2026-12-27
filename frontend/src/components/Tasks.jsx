import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { lastFirst } from "../mail.js";
import { money } from "../registration.js";
import { ACTIONS, WORKSPACES, workspaceHref } from "../workspaces.js";
import { DateCell } from "./ClubSections.jsx";
import { some } from "./HomeLook.jsx";
import { IconButton } from "./Icons.jsx";
import { usePages } from "./Pager.jsx";
import RecordSection from "./RecordSection.jsx";

// Tasks (the tasks Lambda): what needs someone's action, worked out from
// club data on every load. A task goes away once it's done; there's nothing
// to dismiss. Each kind shows only to roles that can act on it (admins and
// Club Managers: families and registrations; admins and Accounting: money).
// In this order; a row opens the screen where it's done.
const KINDS = [
  { kind: "family_approval", label: "Approve family", plural: "Families to approve", action: "parents", hint: "Joined online. Until approved they can only register and pay." },
  { kind: "registration_review", label: "Review registration", plural: "Registrations to review", action: "registration", hint: "Accept, waitlist or decline." },
  { kind: "waitlist_spot", label: "Room on waitlist", plural: "Waitlisted with room now", action: "registration", hint: "Waitlisted, and their program has open spots." },
  { kind: "refund", label: "Decide refund", plural: "Refunds to decide", action: "billing", hint: "Paid at registration, then declined or withdrawn. Refund it, or leave it as credit." },
  { kind: "overdue", label: "Overdue balance", plural: "Overdue balances", action: "billing", hint: "Charges past their due date." },
];
const kindOf = (task) => KINDS.find((k) => k.kind === task.kind);
const isoDay = (ms) => (ms ? new Date(ms).toLocaleDateString("en-CA") : "");

// Links open through the person's first role that has the screen (a Club
// Manager who is also Accounting reaches Billing as Accounting).
export default function Tasks({ site, roles }) {
  const siteId = site.site_id;
  const linkTo = (action) => {
    const role = roles.find((r) => WORKSPACES[r]?.actions.includes(action));
    return role ? workspaceHref(siteId, role, action) : null;
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [kind, setKind] = useState("");

  const load = useCallback(() => api.getTasks(siteId).then((d) => { setData(d); setError(""); }, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  const tasks = KINDS.flatMap((k) => (data?.tasks || []).filter((t) => t.kind === k.kind));
  const shown = tasks.filter((t) => !kind || t.kind === kind);
  const [rows, pager] = usePages(shown, kind, 25);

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
  return (
    <RecordSection
      title="Tasks"
      intro="What needs action. Each task goes away once it's done."
      band={{
        site,
        note: tasks.length ? `${some(tasks.length, "thing needs", "things need")} your attention.` : "Nothing needs your attention right now.",
        notice: error && <p className="error-text" role="alert">{error}</p>,
      }}
      listTitle="To do"
      compact
      canAdd={false}
      canEdit={() => false}
      canDelete={() => false}
      toolbar={
        <div className="list-filters">
          <select aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Everything</option>
            {KINDS.filter((k) => k.kind === kind || tasks.some((t) => t.kind === k.kind)).map((k) => (
              <option key={k.kind} value={k.kind}>{k.plural} ({tasks.filter((t) => t.kind === k.kind).length})</option>
            ))}
          </select>
          <IconButton icon="refresh" label="Refresh" className="outline" onClick={load} />
        </div>
      }
      items={rows}
      rowKey={(t) => t.kind + t.id}
      onOpen={(t) => {
        const href = linkTo(kindOf(t)?.action);
        if (href) window.location.hash = href;
      }}
      emptyText="Nothing to do."
      footer={pager}
      columns={[
        { label: "Since", render: (t) => <DateCell date={isoDay(t.at)} /> },
        { label: "Task", render: (t) => <span className="one-line" title={kindOf(t)?.hint}>{kindOf(t)?.label}</span> },
        { label: "Who", lead: true, render: (t) => <span className="game-name"><strong>{lastFirst({ name: t.title })}</strong></span> },
        { label: "Family", render: (t) => <span className="clip">{t.family ? lastFirst({ name: t.family }) : "—"}</span> },
        {
          label: "Details",
          render: (t) => (
            <span className="game-name">
              <span className="clip">{t.detail || "—"}</span>
              {t.pending_family && <span className="pill pill-warn">Family not approved</span>}
              {t.spots != null && <span className="pill">{t.spots} open</span>}
            </span>
          ),
        },
        { label: "Amount", num: true, render: (t) => (t.amount_cents != null ? <strong>{money(t.amount_cents)}</strong> : "—") },
      ]}
      rowActions={(t) => {
        const action = kindOf(t)?.action;
        const href = linkTo(action);
        return (
          <>
            {t.kind === "family_approval" && <IconButton icon="check" label="Approve" disabled={!!busy} onClick={() => approve(t)} />}
            {href && <IconButton icon="open" label={`Open ${ACTIONS[action].label}`} onClick={() => { window.location.hash = href; }} />}
          </>
        );
      }}
    />
  );
}
