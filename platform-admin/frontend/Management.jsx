// COPY of frontend/src/components/platform/Management.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useCallback, useEffect, useState } from "react";
import { api, formatDate, lastFirst } from "../../frontend/src/common.js";
import { ConfirmModal, Icon, IconButton, Modal, NoteIcon, RecordSection, some, usePages } from "../../frontend/src/components/ui.js";
import { EntityManagers } from "../../frontend/src/components/EntityManagers.jsx";
import { WebsiteVisits } from "../../frontend/src/components/UsagePanels.jsx";
import ClubSettings from "./ClubSettings.jsx";
import { PurchaseReview, PurchaseTable } from "./Purchases.jsx";
import { PaidThrough, PlanTags, ReasonModal } from "./Shared.jsx";
import Tasks from "./Tasks.jsx";
import { LOG_ACTIONS, OLD_BACKEND, clubState, day, entityLabel, moment, newest, samePurchase, waitingFor } from "./platform.js";

// Platform › Management: pending tasks and a summary (Tasks.jsx, a third of
// the width), beside every organization (an entity, sites/entities.py) with
// its clubs under it. The organization's row edits it and its Club Managers,
// who run all of its clubs; a club opens to everything about it. What takes
// something away from a club is inside, never on the list. A new club bought
// and not yet paid (waiting for approval or payment) is a Pending row under
// its organization, or under a Pending organization the purchase names;
// it opens the purchase (no Purchases tab since 2026-12-31).

const NO_ENTITY = ""; // clubs from before every club had one
const managerNames = (e) => (e.managers || []).map((m) => (m.name ? lastFirst(m) : m.email)).join("; ");

const SHOW = {
  "": ["All", () => true],
  pending: ["Pending", (c) => Boolean(c.pending) || (c.approval === "pending" && !c.takedown)],
  due: ["Renewal due or ended", (c) => !c.pending && ["due", "grace", "stopped", "no_year"].includes(c.subscription)],
  down: ["Taken down", (c) => Boolean(c.takedown)],
};

// A new club's purchase not paid yet, as a row: `entity_id` its organization's,
// or `new:<name>` for one the buyer named that isn't made yet.
const plainName = (text) => String(text || "").trim().toLowerCase();
function pendingRows(purchases, entities) {
  return purchases.filter((p) => p.kind === "club" && waitingFor(p)).map((p) => {
    const named = p.entity || {};
    const known = named.entity_id ? entities.find((e) => e.entity_id === named.entity_id) : null;
    return {
      pending: p,
      key: `pending-${p.email}-${p.purchase_id}`,
      name: p.club || "New club",
      slug: p.slug,
      plan: p.plan,
      entity_id: known ? known.entity_id : `new:${plainName(named.name)}`,
      newEntity: known ? null : { name: named.name || "Not named yet", kind: named.kind, email: p.email },
    };
  });
}

// Clubs by organization A-Z (those with none last); organizations with no
// club yet get a line of their own, unless only some clubs are shown.
function listRows({ clubs, entities, kinds, words, show, pending }) {
  const entityOf = (r) => r.newEntity || entities.find((e) => e.entity_id === r.entity_id);
  const text = (e) => (e ? [e.name, e.note, kinds[e.kind], e.email, ...(e.managers || []).flatMap((m) => [m.name, m.email])] : []);
  const matches = (parts) => !words || parts.join(" ").toLowerCase().includes(words);
  const rows = [...clubs, ...pending].filter((c) => SHOW[show][1](c)
    && matches([c.name, c.slug, c.created_by, c.pending?.email, ...text(entityOf(c)), ...(c.managers || []).flatMap((m) => [m.name, m.email])]));
  if (!show) rows.push(...entities.filter((e) => !rows.some((c) => c.entity_id === e.entity_id) && matches(text(e))).map((e) => ({ empty: true, entity_id: e.entity_id })));
  const order = (r) => plainName(entityOf(r)?.name) || "\uffff";
  return rows.sort((a, b) => order(a).localeCompare(order(b)) || String(a.entity_id || "").localeCompare(String(b.entity_id || "")) || (a.name || "").localeCompare(b.name || ""));
}

function EntityForm({ entity, kinds, onSave, onClose }) {
  const [values, setValues] = useState(entity || { name: "", kind: "school", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave({ name: values.name, kind: values.kind, note: values.note || "" });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={entity ? `Edit ${entity.name}` : "Add an organization"} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Name</span>
          {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
          <input autoFocus value={values.name} maxLength={100} placeholder="e.g. Lincoln High School" onChange={set("name")} />
        </label>
        <label className="field">
          <span>Type</span>
          <select value={values.kind} onChange={set("kind")}>{Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        </label>
        <label className="field">
          <span>Note (only Platform Admins see it)</span>
          <textarea rows={2} value={values.note || ""} maxLength={500} onChange={set("note")} />
        </label>
        <div className="modal-footer flush">
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !values.name.trim()}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

// Which organization a club belongs to (its bundle's clubs move with it).
function PlaceClub({ club, entities, kinds, busy, error, onSave, onClose }) {
  const [entityId, setEntityId] = useState(club.entity_id || "");
  const picked = entities.find((e) => e.entity_id === entityId);
  const none = picked && !picked.managers?.length;
  return (
    <Modal title={`Move ${club.name}`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error error-text" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !entityId || none || entityId === club.entity_id} onClick={() => onSave(entityId)}>Move</button>
        </>
      }>
      <label className="field">
        <span>Organization</span>
        <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
          <option value="" disabled>Pick one</option>
          {entities.map((e) => <option key={e.entity_id} value={e.entity_id}>{entityLabel(e, kinds)}</option>)}
        </select>
      </label>
      <p className="muted">
        {none ? `${picked.name} has no Club Manager yet: add one first.`
          : `${club.bundle ? "Its bundle's other clubs move with it. " : ""}Its Club Managers are replaced by ${picked && entityId !== club.entity_id ? `${picked.name}'s: ${managerNames(picked)}` : "the new organization's"}.`}
      </p>
    </Modal>
  );
}

function ClubPurchases({ detail, onOpen }) {
  return (
    <>
      {detail.purchases.length ? <PurchaseTable purchases={detail.purchases} onOpen={onOpen} />
        : <p className="muted">No purchases: made before clubs were sold, or by a Platform Admin.</p>}
      {detail.codes.length ? <p className="muted small">Codes used: {detail.codes.map((c) => `${c.code} (${c.state === "gone" ? "deleted" : c.state})`).join(", ")}.</p> : null}
      {detail.purchases.length ? <p className="muted small">Open one to approve, record a check or cash, or refund it.</p> : null}
    </>
  );
}

// Everything an organization's clubs bought, or its Club Managers did.
function OrgPurchases({ entity, purchases, onOpen, onClose }) {
  return (
    <Modal title={`${entity.name}: purchases`} onClose={onClose} wide footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      {purchases.length ? <PurchaseTable purchases={purchases} onOpen={onOpen} club /> : <p className="muted">No purchases.</p>}
    </Modal>
  );
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const dated = (text) => (ISO_RE.test(text) ? formatDate(text) : text);
function ClubHistory({ log }) {
  if (!log?.length) return <p className="muted">Nothing yet. What Platform Admins change is recorded here from Dec 30, 2026.</p>;
  return (
    <table className="home-table home-table-compact change-table">
      <thead><tr><th>When</th><th>What</th><th>By</th></tr></thead>
      <tbody>
        {log.map((r) => (
          <tr key={`${r.at}-${r.action}`}>
            <td className="one-line">{moment(r.at)}</td>
            <td>
              <strong>{LOG_ACTIONS[r.action] || r.action}</strong>
              {(r.changes || []).map((c) => <div key={c.what} className="small">{c.what}: {dated(c.before)} → {dated(c.after)}</div>)}
              {r.reason ? <div className="muted small">{r.reason}</div> : null}
            </td>
            <td><span className="clip">{r.actor}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ClubOverview({ club, entity, kinds, detail, busy, act, ask }) {
  const bundle = detail?.bundle;
  return (
    <>
      <dl className="detail-list">
        <dt>Status</dt><dd><span className={clubState(club)[1]}>{clubState(club)[0]}</span>{club.takedown ? <div className="muted small">{club.takedown.reason}</div> : null}</dd>
        <dt>Address</dt><dd>/{club.slug}/</dd>
        <dt>Organization</dt><dd>{entityLabel(entity, kinds)}</dd>
        <dt>Bundle</dt><dd>{club.plan?.name || "None (no limits)"}{bundle ? ` · covers ${bundle.clubs} clubs: ${bundle.used.map((c) => c.name).join(", ")}` : ""}</dd>
        <dt>Paid through</dt><dd><PaidThrough c={club} /></dd>
        <dt>Club Managers</dt><dd>{club.managers?.map((m) => (m.name ? `${m.name} (${m.email})` : m.email)).join("; ") || "—"}</dd>
        <dt>Created</dt><dd>{day(club.created_at)}{club.created_by ? ` by ${club.created_by}` : ""}</dd>
      </dl>
      {club.approval === "pending" ? (
        <p className="approve-line"><button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(club, { action: "approve" })}>Approve</button> It can't publish its website until you do.</p>
      ) : null}
      <details className="danger-zone">
        <summary>Move, cancel or take down</summary>
        <ul>
          <li><button type="button" className="btn btn-sm" disabled={busy} onClick={() => ask("place")}>Move…</button> To another organization. Its Club Managers change.</li>
          {club.paid_through ? (club.subscription_canceled
            ? <li><button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(club, { action: "resume_subscription" })}>Allow renewing again</button> Its subscription was canceled.</li>
            : <li><button type="button" className="btn btn-sm btn-danger-outline" disabled={busy} onClick={() => ask("cancel")}>Cancel subscription…</button> It runs out and can't be renewed.</li>) : null}
          {club.takedown
            ? <li><button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(club, { action: "restore" })}>Restore</button> The club can publish its website again.</li>
            : <li><button type="button" className="btn btn-sm btn-danger-outline" disabled={busy} onClick={() => ask("takedown")}>Take down…</button> Its website goes offline until you restore it.</li>}
        </ul>
      </details>
      {detail?.visits ? <section><h3>Website visits</h3><WebsiteVisits visits={detail.visits} /></section> : null}
    </>
  );
}

const CLUB_TABS = [["overview", "Overview"], ["purchases", "Purchases"], ["settings", "Settings"], ["history", "History"]];

// One club: what it has, what it bought, its settings by hand, and what
// Platform Admins did to it.
function ClubDetail({ club, entities, kinds, busy, error, act, ask, onChanged, onReview, onClose }) {
  const [tab, setTab] = useState("overview");
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState("");
  const load = useCallback(() => api.getPlatformClub(club.site_id).then(setDetail, (e) => setFailed(e.message)), [club.site_id]);
  // Again when it's changed here: its history has a new line.
  useEffect(() => {
    void load();
  }, [load, club]);
  const entity = entities.find((e) => e.entity_id === club.entity_id);
  const problem = error || failed;
  return (
    <Modal title={club.name} onClose={onClose} wide className="modal-tabbed" busy={busy}
      footer={<>{problem ? <span className="modal-footer-error error-text" role="alert">{problem}</span> : null}<button type="button" className="btn" onClick={onClose}>Close</button></>}>
      <div className="tabs" role="tablist" aria-label={club.name}>
        {CLUB_TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {tab === "overview" ? <ClubOverview club={club} entity={entity} kinds={kinds} detail={detail} busy={busy} act={act} ask={ask} /> : null}
      {tab !== "overview" && !detail && !failed ? <p className="muted">Loading…</p> : null}
      {tab === "purchases" && detail ? <ClubPurchases detail={detail} onOpen={(p) => onReview(p, load)} /> : null}
      {tab === "settings" && detail && !detail.settings ? <p className="muted">{OLD_BACKEND}</p> : null}
      {tab === "settings" && detail?.settings ? <ClubSettings key={JSON.stringify(detail.settings)} club={club} settings={detail.settings} bundle={detail.bundle} onSaved={async () => { await onChanged(); setTab("history"); }} /> : null}
      {tab === "history" && detail ? <ClubHistory log={detail.log} /> : null}
    </Modal>
  );
}

function clubColumns(paying) {
  return [
    { label: "Name", lead: true, render: (c) => (
      <span className="game-name">
        <strong>{c.name}</strong>
        {c.url ? (
          // biome-ignore lint/a11y/useKeyWithClickEvents: only keeps the row from opening; the link itself takes keys
          <a className="icon-link" href={c.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${c.name}'s website`} title="Open the website"
            onClick={(e) => e.stopPropagation()}><Icon name="external" size={16} /></a>
        ) : null}
      </span>
    ) },
    ...(paying ? [{
      label: "Paid To",
      hint: "A year not renewed works 30 more days, then stops (offline, nobody in); a year after, the club is deleted.",
      render: (c) => <PaidThrough c={c} />,
    }] : []),
    { label: "Includes", render: (c) => (c.plan?.limits ? <PlanTags limits={c.plan.limits} /> : <span className="muted">No bundle</span>) },
    {
      label: "Visits",
      num: true,
      named: true,
      hint: "Page views on the club's website in the last 30 days (UTC days, counted each morning). A club's own domain isn't counted yet.",
      render: (c) => (c.visits ? <span className="one-line" title={`${c.visits.visitors.toLocaleString()} visits, through ${formatDate(c.visits.through)}`}>{c.visits.views.toLocaleString()}</span> : <span className="muted">—</span>),
    },
    {
      label: "Status",
      render: (c) => {
        if (c.pending) return <span className="one-line pill pill-warn">{c.pending.status === "pending" ? "Pending" : "Pending payment"}</span>;
        const [label, cls] = clubState(c);
        return <span className="game-name"><span className={`one-line ${cls}`}>{label}</span>{c.takedown ? <NoteIcon text={c.takedown.reason} /> : null}</span>;
      },
    },
  ];
}

// An organization over its clubs: who runs it, and its own buttons.
function EntityHead({ entity, count, onManagers, onPurchases, onEdit, onDelete }) {
  if (!entity) return "No organization";
  if (entity.email) {
    // Named by a buyer: made when the purchase is paid.
    return (
      <div className="entity-head">
        <div><strong>{entity.name}</strong> <span className="pill pill-warn">Pending</span></div>
      </div>
    );
  }
  return (
    <div className="entity-head">
      <div>
        <strong>{entity.name}</strong>
      </div>
      <div className="home-list-actions">
        <IconButton icon="card" label={`${entity.name}'s purchases`} onClick={onPurchases} />
        <IconButton icon="users" label={`${entity.name}'s Club Managers`} onClick={onManagers} />
        <IconButton icon="edit" label={`Edit ${entity.name}`} onClick={onEdit} />
        {count ? null : <IconButton icon="trash" className="danger" label={`Delete ${entity.name}`} onClick={onDelete} />}
      </div>
    </div>
  );
}

export default function Management({ shared, search, band, words, me, clubs, entities, kinds, setEntities, act, busy, error, setError, reload }) {
  const [show, setShow] = useState("");
  const [bought, setBought] = useState(null); // GET /platform/purchases
  const [reviewing, setReviewing] = useState(null); // {purchase, after}: its dialog
  const [orgOf, setOrgOf] = useState(null); // an organization whose purchases are shown
  const loadPurchases = useCallback(() => api.getPlatformPurchases().then(setBought, (e) => setError(e.message)), [setError]);
  useEffect(() => {
    void loadPurchases();
    const refresh = () => { void loadPurchases(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [loadPurchases]);
  const [codes, setCodes] = useState(null); // GET /platform/codes: the Summary's counts
  useEffect(() => {
    api.getPlatformCodes().then((d) => setCodes(d.codes || []), (e) => setError(e.message));
  }, [setError]);
  const [catalog, setCatalog] = useState(null); // GET /platform/plans: default prices, for itemized bills of sale
  useEffect(() => {
    api.getPlatformPlans().then(setCatalog, () => setCatalog({}));
  }, []);
  const purchases = bought?.purchases || [];
  const pending = pendingRows(purchases, entities);
  const review = (purchase, after) => { setError(""); setReviewing({ purchase, after }); };
  // A purchase changed: the list, the clubs (a paid one made a club) and whoever opened it.
  const reviewed = (saved) => {
    setBought((d) => (d ? { ...d, purchases: d.purchases.map((p) => (samePurchase(p, saved) ? saved : p)) } : d));
    void reload();
    void reviewing?.after?.();
  };
  const [viewing, setViewing] = useState(""); // a club's id
  const [asking, setAsking] = useState(""); // place, cancel or takedown: the viewed club's dialog
  const [managersOf, setManagersOf] = useState(null);
  const [editing, setEditing] = useState(null); // an organization, or {} for a new one
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const rows = listRows({ clubs, entities, kinds, words, show, pending });
  const [pageRows, pager] = usePages(rows, `${words}/${show}`, 10);
  const club = clubs.find((c) => c.site_id === viewing);
  const waiting = clubs.filter((c) => c.approval === "pending" && !c.takedown).length + pending.length;
  const paying = clubs.some((c) => c.subscription && c.subscription !== "unpaid");
  const entityOf = (r) => r.newEntity || entities.find((e) => e.entity_id === r.entity_id);
  const clubsOf = (e) => clubs.filter((c) => c.entity_id === e.entity_id);
  const ask = (what) => { setError(""); setAsking(what); };
  // An organization's: for its clubs, or bought by its Club Managers.
  const purchasesOf = (e) => {
    const sites = clubsOf(e).map((c) => c.site_id);
    const emails = (e.managers || []).map((m) => m.email.toLowerCase());
    return purchases.filter((p) => [p.site_id, p.used_site_id, ...(p.bundle_site_ids || [])].some((id) => id && sites.includes(id))
      || emails.includes(String(p.email || "").toLowerCase()) || p.entity?.entity_id === e.entity_id).sort(newest);
  };
  const done = async (body) => { if (await act(club, body)) setAsking(""); };
  const note = (
    <>
      {some(entities.length, "organization")}, {some(clubs.length, "club")}. {waiting ? `${some(waiting, "club")} pending.` : ""}
    </>
  );
  const view = band(note);
  return (
    <>
      <RecordSection
        {...shared}
        toolbar={
          <div className="list-filters">
            <select value={show} aria-label="Show" onChange={(e) => setShow(e.target.value)}>
              {Object.entries(SHOW).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {search}
          </div>
        }
        title="Management"
        intro="Pending tasks, then every organization (a business, school or non-profit) with its clubs. Its Club Managers are Club Manager and Admin of all of them. A Pending club is a purchase not paid yet: open it to approve or decline it. Open a club for its purchases, settings and history."
        band={{ ...view, notice: error && !club && !reviewing ? view.notice : null }}
        aside={
          <Tasks clubs={clubs} entities={entities} purchases={purchases} codes={codes} onSale={Boolean(bought?.plans_on_sale)} loading={!bought} busy={!!busy}
            onReview={(p) => review(p)} onApprove={(c) => void act(c, { action: "approve" })} onManagers={setManagersOf} onShow={setShow} />
        }
        listTitle="Organization/Club"
        listAction={<button type="button" className="btn btn-sm btn-primary list-add" onClick={() => setEditing({})}>Add Organization</button>}
        items={pageRows}
        rowKey={(r) => r.site_id || r.key || `empty-${r.entity_id}`}
        groupBy={(r) => r.entity_id || NO_ENTITY}
        groupHead={(r) => {
          const entity = entityOf(r);
          return <EntityHead entity={entity} count={entity ? clubsOf(entity).length : 0} onManagers={() => setManagersOf(entity)}
            onPurchases={() => setOrgOf(entity)} onEdit={() => setEditing(entity)}
            onDelete={() => { setDeleteError(""); setDeleting(entity); }} />;
        }}
        placeholder={(r) => (r.empty ? "No clubs yet. Move one here from the club, or its Club Manager buys one." : null)}
        onOpen={(c) => {
          if (c.pending) return review(c.pending);
          setError("");
          return setViewing(c.site_id);
        }}
        rowClass={(c) => (c.takedown ? "past" : "")}
        emptyText={words || show ? "Nothing matches." : "No clubs yet."}
        footer={pager}
        columns={clubColumns(paying)}
        rowActions={(c) => (
          <>
            {c.pending?.status === "pending" ? <IconButton icon="clipboard" className="primary" label={`Review ${c.name}`} onClick={(e) => { e.stopPropagation(); review(c.pending); }} /> : null}
            {!c.pending && c.approval === "pending" && !c.takedown ? <IconButton icon="check" className="primary" label={`Approve ${c.name}`} disabled={!!busy} onClick={(e) => { e.stopPropagation(); void act(c, { action: "approve" }); }} /> : null}
            <Icon name="open" size={18} />
          </>
        )}
      />
      {club ? <ClubDetail club={club} entities={entities} kinds={kinds} busy={!!busy} error={asking ? "" : error} act={act} ask={ask} onChanged={reload} onReview={review} onClose={() => { setError(""); setViewing(""); }} /> : null}
      {orgOf ? <OrgPurchases entity={orgOf} purchases={purchasesOf(orgOf)} onOpen={(p) => review(p)} onClose={() => setOrgOf(null)} /> : null}
      {reviewing ? <PurchaseReview key={`${reviewing.purchase.email}/${reviewing.purchase.purchase_id}`} purchase={reviewing.purchase} context={{ entities, clubs, kinds, purchases, prices: catalog?.prices, integrations: catalog?.integrations || {} }} onSaved={reviewed} onClose={() => setReviewing(null)} /> : null}
      {club && asking === "place" ? (
        <PlaceClub club={club} entities={entities} kinds={kinds} busy={!!busy} error={error} onClose={() => setAsking("")}
          onSave={async (entityId) => { await done({ action: "entity", entity_id: entityId }); void reload(); /* a bundle's other clubs moved too */ }} />
      ) : null}
      {club && asking === "cancel" ? (
        <ReasonModal title={`Cancel ${club.name}'s subscription?`} label="Reason (emailed to its Club Managers)" confirm="Cancel subscription" busy={!!busy} error={error}
          onClose={() => setAsking("")} onSave={(reason) => done({ action: "cancel_subscription", reason })}>
          <p>It can't be renewed. It keeps working until {formatDate(club.paid_through)}, then 30 more days, then stops; a year later it's deleted. You can allow renewing again.</p>
        </ReasonModal>
      ) : null}
      {club && asking === "takedown" ? (
        <ReasonModal title={`Take down ${club.name}?`} label="Reason (emailed to the club's Admins)" confirm="Take down" busy={!!busy} error={error}
          onClose={() => setAsking("")} onSave={(reason) => done({ action: "takedown", reason })}>
          <p>The published website is removed at once and the club can't publish until you restore it. Its data stays.</p>
        </ReasonModal>
      ) : null}
      {editing ? (
        <EntityForm entity={editing.entity_id ? editing : null} kinds={kinds} onClose={() => setEditing(null)}
          onSave={async (body) => {
            const saved = await api.saveEntity(body, editing.entity_id);
            setEntities((all) => (editing.entity_id ? all.map((e) => (e.entity_id === saved.entity_id ? saved : e)) : [...all, saved]));
            setEditing(null);
          }} />
      ) : null}
      {deleting ? (
        <ConfirmModal title={`Delete ${deleting.name}?`} message="It has no clubs. Deleting it can't be undone." error={deleteError} onClose={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await api.deleteEntity(deleting.entity_id);
              setEntities((all) => all.filter((e) => e.entity_id !== deleting.entity_id));
              setDeleting(null);
            } catch (e) {
              setDeleteError(e.message);
            }
          }} />
      ) : null}
      {managersOf ? (
        <EntityManagers entity={managersOf} title={entityLabel(managersOf, kinds)} me={me}
          clubs={clubsOf(managersOf).sort((x, y) => x.name.localeCompare(y.name))}
          onAdd={(body) => api.addEntityManager(managersOf.entity_id, body, true)}
          onRemove={(who) => api.removeEntityManager(managersOf.entity_id, who, true)}
          onClose={() => { setManagersOf(null); void reload(); }} />
      ) : null}
    </>
  );
}
