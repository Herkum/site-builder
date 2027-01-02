// COPY of frontend/src/components/Tasks.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import { ACTIONS, WORKSPACES, api, lastFirst, money, workspaceHref } from "../../../frontend/src/common.js";
import { DateCell, IconButton, RecordSection, some, usePages } from "../../../frontend/src/components/ui.js";

// Tasks (the tasks Lambda): what needs someone's action, worked out from
// club data on every load. A task goes away once it's done; there's nothing
// to dismiss. Each kind shows only to roles that can act on it (admins and
// Club Managers: families and registrations; admins and Accounting: money).
// In this order; a row opens the screen where it's done.
const KINDS = [
  { kind: "family_approval", label: "Approve family", plural: "Families to approve", action: "parents", hint: "Joined online. Until approved they can only register and pay." },
  { kind: "team_photo", label: "Approve team photo", plural: "Team photos to approve", action: "teams", hint: "A Team Parent's photo. It goes on the website once approved." },
  { kind: "sponsor_review", label: "Approve sponsor post", plural: "Sponsor posts to approve", action: "sponsors", hint: "What a Sponsor sent: name, logo and link, their message, or an event. Nothing shows before it's approved." },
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

  async function approve(task, decision = "approve") {
    setBusy(task.id);
    setError("");
    try {
      if (task.kind === "team_photo") await api.updateTeam(siteId, task.team_id, { photo_review: decision });
      else if (task.kind === "sponsor_review") await api.reviewSponsor(siteId, task.sponsor_id, { part: task.part, event_id: task.event_id, decision });
      else await api.updateFamily(siteId, task.family_id, { approval: "approved", family_revision: task.family_revision });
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
              {t.pending_family ? <span className="pill pill-warn">Family not approved</span> : null}
              {t.spots !== null && t.spots !== undefined && <span className="pill">{t.spots} open</span>}
            </span>
          ),
        },
        { label: "Amount", num: true, render: (t) => (t.amount_cents !== null && t.amount_cents !== undefined ? <strong>{money(t.amount_cents)}</strong> : "—") },
      ]}
      rowActions={(t) => {
        const action = kindOf(t)?.action;
        const href = linkTo(action);
        return (
          <>
            {t.kind === "family_approval" && <IconButton icon="check" label="Approve" disabled={!!busy} onClick={() => approve(t)} />}
            {t.kind === "team_photo" && (
              <>
                <a className="btn btn-sm" href={t.photo} target="_blank" rel="noreferrer">View photo</a>
                <IconButton icon="check" label="Approve" disabled={!!busy} onClick={() => approve(t)} />
                <IconButton icon="x" label="Reject" className="danger" disabled={!!busy} onClick={() => approve(t, "reject")} />
              </>
            )}
            {t.kind === "sponsor_review" && (
              <>
                {t.photo ? <a className="btn btn-sm" href={t.photo} target="_blank" rel="noreferrer">View logo</a> : null}
                <IconButton icon="check" label="Approve" disabled={!!busy} onClick={() => approve(t)} />
                <IconButton icon="x" label="Reject" className="danger" disabled={!!busy} onClick={() => approve(t, "reject")} />
              </>
            )}
            {href && <IconButton icon="open" label={`Open ${ACTIONS[action].label}`} onClick={() => { window.location.hash = href; }} />}
          </>
        );
      }}
    />
  );
}
