// COPY of frontend/src/components/platform/Tasks.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { dollars } from "../../frontend/src/common.js";
import { some } from "../../frontend/src/components/ui.js";
import { codeState, day, purchaseWhat } from "./platform.js";

// Platform › Management's first column: what needs a Platform Admin now,
// then a summary. Worked out from what the page loaded, never stored: a task
// goes away when it's done.

const due = (c) => ["due", "grace", "stopped", "no_year"].includes(c.subscription);

function tasksFor({ clubs, entities, purchases }) {
  const tasks = [];
  for (const p of purchases.filter((x) => x.status === "pending")) {
    tasks.push({ key: `p-${p.email}-${p.purchase_id}`, title: `${p.club || "New club"}: ${dollars(p.amount_cents)}`,
      text: `Purchase to approve · ${purchaseWhat(p)} · ${p.email} · ${day(p.created_at)}`, button: "Review", primary: true, purchase: p });
  }
  for (const c of clubs.filter((x) => x.approval === "pending" && !x.takedown)) {
    tasks.push({ key: `c-${c.site_id}`, title: c.name, text: "Club to approve · can't publish until approved", button: "Approve", primary: true, approve: c });
  }
  for (const p of purchases.filter((x) => x.status === "paid" && x.domain_error && !x.refund)) {
    tasks.push({ key: `d-${p.email}-${p.purchase_id}`, title: `${p.club}: domain not registered`, text: `${p.domain_name || "Domain"} · refund it or register it by hand`, button: "Open", purchase: p });
  }
  for (const p of purchases.filter((x) => x.status === "open" && x.approved_at)) {
    tasks.push({ key: `o-${p.email}-${p.purchase_id}`, title: `${p.club || "New club"}: ${dollars(p.amount_cents)}`,
      text: `Approved ${day(p.approved_at)}, not paid · ${p.email}`, button: "Open", purchase: p });
  }
  for (const e of entities.filter((x) => !x.managers?.length)) {
    tasks.push({ key: `e-${e.entity_id}`, title: e.name, text: "Organization with no Club Manager", button: "Add", managers: e });
  }
  const late = clubs.filter(due).length;
  if (late) tasks.push({ key: "due", title: `${some(late, "club")}: renewal due or ended`, text: "Due, in the 30-day grace period, or stopped", button: "Show", show: "due" });
  const down = clubs.filter((c) => c.takedown).length;
  if (down) tasks.push({ key: "down", title: `${some(down, "club")} taken down`, text: "Restore from the club when it's fixed", button: "Show", show: "down" });
  return tasks;
}

export default function Tasks({ clubs, entities, purchases, codes, onSale, loading, busy, onReview, onApprove, onManagers, onShow }) {
  const tasks = tasksFor({ clubs, entities, purchases });
  const paid = purchases.filter((p) => p.status === "paid" && !p.refund);
  const received = paid.reduce((t, p) => t + Number(p.amount_cents || 0), 0);
  // null until loaded; an older backend without codes leaves them out.
  const usable = codes ? codes.filter((c) => codeState(c) === "Usable").length : 0;
  const used = codes ? codes.filter((c) => Number(c.uses) > 0) : [];
  const uses = used.reduce((t, c) => t + Number(c.uses || 0), 0);
  const run = (t) => {
    if (t.purchase) onReview(t.purchase);
    else if (t.approve) onApprove(t.approve);
    else if (t.managers) onManagers(t.managers);
    else onShow(t.show);
  };
  return (
    <div className="platform-side">
      <section className="home-needs platform-tasks" aria-label="Pending tasks">
        <header><h2>Pending tasks</h2>{tasks.length ? <span className="pill pill-warn">{tasks.length}</span> : null}</header>
        {loading ? <p className="muted">Loading…</p> : null}
        {!loading && !tasks.length ? <p className="muted">Nothing pending.</p> : null}
        {tasks.length ? (
          <ul>
            {tasks.map((t) => (
              <li key={t.key}>
                <div>
                  <strong>{t.title}</strong>
                  <span>{t.text}</span>
                </div>
                <button type="button" className={t.primary ? "btn btn-primary" : "btn"} disabled={Boolean(t.approve && busy)} onClick={() => run(t)}>{t.button}</button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="home-needs platform-summary" aria-label="Summary">
        <header><h2>Summary</h2></header>
        <dl className="detail-list">
          <dt>Organizations</dt><dd>{entities.length}</dd>
          <dt>Clubs</dt><dd>{clubs.length}</dd>
          <dt>Live websites</dt><dd>{clubs.filter((c) => c.published_at && !c.takedown).length}</dd>
          <dt>Received</dt><dd>{loading ? "…" : `${dollars(received)} from ${some(paid.length, "paid purchase")}`}</dd>
          <dt>Active discount codes</dt><dd>{codes ? usable : "…"}</dd>
          <dt>Discount codes used</dt><dd>{codes ? `${used.length}${uses ? ` (${some(uses, "use")})` : ""}` : "…"}</dd>
          {loading || onSale ? null : <><dt>For sale</dt><dd>Nothing: clubs are free to set up</dd></>}
        </dl>
      </section>
    </div>
  );
}
