import { useCallback, useEffect, useState } from "react";
import { ACTIONS, CLUB_STATUS, addsText, RETENTION_LABELS, WORKSPACES, api, formatDate, lastFirst, logout, perClub, planSummary, toCents, toDollars, todayIso } from "../common.js";
import { BandTabs, IconButton, Modal, NoteIcon, RecordSection, ScreenBar, some, usePages } from "./ui.js";
import { EntityManagers } from "./EntityManagers.jsx";
import { WebsiteVisits } from "./UsagePanels.jsx";

const day = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

// Platform admins (Terraform `platform_admins`; the sites Lambda's
// /platform routes): every club, newest waiting first. Approve a new club
// (it can't publish until then), take a site down (unpublished, publishing
// refused; the club's admins get the reason), or restore it. Club Managers
// belong to the entity (Platform › Entities): Club Manager and Admin of all its clubs.
const TABS = { clubs: "home", entities: "shield", plans: "layout", addons: "plus", codes: "tag", purchases: "card" };
const dollars = (cents) => `$${(Number(cents || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// A reason, then an action (a refund, canceling a subscription): the person
// affected is emailed it.
function ReasonModal({ title, text, label, confirm, danger, busy, error, onSave, onClose }) {
  const [reason, setReason] = useState("");
  return (
    <Modal title={title} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={busy || !reason.trim()} onClick={() => onSave(reason)}>{confirm}</button>
        </>
      }>
      <p>{text}</p>
      <label className="field">
        <span>{label}</span>
        {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
        <textarea rows={3} value={reason} maxLength={500} autoFocus onChange={(e) => setReason(e.target.value)} />
      </label>
    </Modal>
  );
}

const METHODS = { check: "Check", cash: "Cash" };
const waitingFor = (p) => p.status === "pending" || (p.status === "open" && p.approved_at);

function purchaseStatus(p) {
  if (p.refund) return <span className="game-name"><span className="pill">Refunded</span><NoteIcon text={p.refund.reason} /></span>;
  if (p.status === "declined") return <span className="game-name"><span className="pill">Declined</span><NoteIcon text={p.decline?.reason} /></span>;
  if (p.status === "pending") return <span className="pill pill-warn">Waiting for approval</span>;
  if (p.status === "open") return <span className="pill pill-warn">Approved, not paid</span>;
  if (p.status === "expired") return <span className="pill">Approval ran out</span>;
  return <span className="pill pill-live">{p.method ? `Paid (${METHODS[p.method] || p.method})` : "Paid"}</span>;
}

// Paid by check or cash: the club is made (or gets its year) now.
function MarkPaid({ purchase, busy, error, onSave, onClose }) {
  const [method, setMethod] = useState("check");
  const [reference, setReference] = useState("");
  return (
    <Modal title={`${purchase.club}: paid by check or cash`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onSave({ action: "paid", method, reference })}>Mark paid</button>
        </>
      }>
      <p>{dollars(purchase.amount_cents)} from {purchase.email}{purchase.plan?.name ? ` (${purchase.plan.name} plan)` : ""}. {{ club: "The club is made now, with them as its Club Manager and Admin.", more: `The bundle takes ${purchase.add_clubs} more clubs now.`,
          change: `The club moves to the ${purchase.plan?.name} plan now.` }[purchase.kind] || "The year is added to the club now."} They're emailed a receipt.</p>
      <label className="field">
        <span>Paid by</span>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          {Object.entries(METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Check number or note (optional)</span>
        <input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
      </label>
    </Modal>
  );
}

// Platform › Purchases (the sites Lambda's /platform/purchases and
// /platform/grants): every club bought or renewed, newest first, with
// refunds, and free set-ups ("grants": one club each, no payment).
// "New club · 3 clubs · Team", "2 more clubs · Team"
const purchaseWhat = (p) => `${p.kind === "more" ? `${p.add_clubs} more clubs` : p.kind === "change" ? `Plan change from ${p.from_plan?.name || "?"}`
  : p.kind === "addon" ? `${p.quantity || 1} × ${p.addon?.name || "add-on"}` : PURCHASE_KIND[p.kind] || p.kind}${p.clubs > 1 ? ` · ${p.clubs} clubs` : ""}${
  p.plan?.name ? ` · ${p.plan.name}` : ""}`;
function refundText(r) {
  if (r.kind === "change") return `${r.club}'s move from the ${r.from_plan?.name} plan, by ${r.email}. It goes back to the ${r.from_plan?.name} plan; its paid year stays.`;
  if (r.kind === "addon") return `${r.quantity || 1} × ${r.addon?.name} for ${r.club}, by ${r.email}. It comes off the club.`;
  if (r.kind === "more") return `${r.add_clubs} more clubs for ${r.club}'s bundle, by ${r.email}. The bundle loses those places (not clubs already set up).`;
  return `${r.club}'s ${r.kind === "year" ? "renewal" : "purchase"} by ${r.email}. The year it paid for is taken back if it's the club's latest.`;
}

function Purchases({ shared, band, words, setError, error }) {
  const [data, setData] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const [declining, setDeclining] = useState(null);
  const [marking, setMarking] = useState(null);
  const [granting, setGranting] = useState(false);
  const [grantEmail, setGrantEmail] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.getPlatformPurchases().then(setData, (e) => setError(e.message));
  }, [setError]);
  const rows = (data?.purchases || [])
    .filter((p) => !words || [p.email, p.club, p.slug, p.purchase_id].join(" ").toLowerCase().includes(words))
    .sort((a, b) => Number(b.paid_at || b.created_at || 0) - Number(a.paid_at || a.created_at || 0));
  const grants = (data?.grants || []).filter((g) => !words || [g.email, g.club].join(" ").toLowerCase().includes(words));
  const [pageRows, pager] = usePages(rows, words, 25);
  async function run(work) {
    setBusy(true);
    setError("");
    try {
      await work();
      setRefunding(null);
      setDeclining(null);
      setMarking(null);
      setGranting(false);
      setGrantEmail("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const total = rows.filter((p) => p.status === "paid" && !p.refund).reduce((t, p) => t + Number(p.amount_cents || 0), 0);
  const waiting = (data?.purchases || []).filter(waitingFor).length;
  const replace = (saved) => setData((d) => ({ ...d, purchases: d.purchases.map((p) => (p.purchase_id === saved.purchase_id && p.email === saved.email ? saved : p)) }));
  const review = (p, body) => run(async () => replace(await api.reviewPurchase(p, body)));
  const free = (
    <button type="button" className="home-band-button solid" onClick={() => { setError(""); setGranting(true); }}>+ Free set-up</button>
  );
  return (
    <>
      <RecordSection
        {...shared}
        title="Purchases"
        intro="Every club bought or renewed. Refunding takes back the year it paid for, when it's the club's latest; the buyer is emailed why."
        band={{ ...band(data ? `${waiting ? `${some(waiting, "purchase")} waiting for you. ` : ""}${some(rows.length, "purchase")}, ${dollars(total)} kept.${data.plans_on_sale ? ` ${some(data.plans_on_sale, "plan")} on sale (Plans).` : " No plan on sale: clubs are free to set up."}` : "Loading…"), actions: free }}
        listTitle="Purchases"
        items={pageRows}
        rowKey={(p) => `${p.email}/${p.purchase_id}`}
        rowClass={(p) => (p.refund || p.status === "declined" ? "past" : "")}
        emptyText={!data ? "Loading…" : words ? "No purchases match." : "No purchases yet."}
        footer={pager}
        columns={[
          { label: "Club", lead: true, render: (p) => <span className="game-name"><strong>{p.club || "—"}</strong></span> },
          { label: "Buyer", render: (p) => <span className="clip">{p.email}</span> },
          { label: "What", render: (p) => <span className="one-line">{purchaseWhat(p)}</span> },
          { label: "Paid", render: (p) => (p.paid_at || p.kind === "grant" ? <span className="one-line">{day(p.paid_at || p.created_at)}</span>
            : <span className="one-line muted" title={`Started ${day(p.created_at)}`}>Not yet</span>) },
          { label: "Year", render: (p) => <span className="one-line">{p.starts && p.through ? `${p.starts} – ${p.through}` : "—"}</span> },
          { label: "Amount", num: true, render: (p) => dollars(p.amount_cents) },
          { label: "Status", render: purchaseStatus },
        ]}
        rowActions={(p) => (
          <>
            {p.status === "pending" ? <button type="button" className="btn btn-sm btn-primary" disabled={busy} aria-label={`Approve ${p.club}`} onClick={() => { setError(""); void review(p, { action: "approve" }); }}>Approve</button> : null}
            {waitingFor(p) ? <IconButton icon="card" label="Paid by check or cash" onClick={() => { setError(""); setMarking(p); }} /> : null}
            {waitingFor(p) ? <IconButton icon="x" label="Decline" className="danger" onClick={() => { setError(""); setDeclining(p); }} /> : null}
            {p.status === "paid" && !p.refund ? <IconButton icon="undo" label="Refund" className="danger" onClick={() => { setError(""); setRefunding(p); }} /> : null}
          </>
        )}
      />
      {grants.length > 0 && (
        <RecordSection
          {...shared}
          title="Free set-ups"
          listTitle="Free set-ups"
          items={grants}
          rowKey={(g) => g.purchase_id}
          rowClass={(g) => (g.used_site_id ? "past" : "")}
          emptyText="None."
          columns={[
            { label: "Email", lead: true, render: (g) => <span className="clip">{g.email}</span> },
            { label: "Given", render: (g) => <span className="one-line">{day(g.created_at)}</span> },
            { label: "By", render: (g) => <span className="clip">{g.granted_by || "—"}</span> },
            { label: "Status", render: (g) => <span className={g.used_site_id ? "pill" : "pill pill-live"}>{g.used_site_id ? `Used: ${g.club || "a club"}` : "Not used yet"}</span> },
          ]}
        />
      )}
      {refunding ? <ReasonModal title={`Refund ${dollars(refunding.amount_cents)}?`} label="Reason (emailed to the buyer)" confirm="Refund" danger busy={busy} error={error}
          text={refundText(refunding)}
          onClose={() => setRefunding(null)}
          onSave={(reason) => run(async () => replace(await api.refundPurchase(refunding, reason)))} /> : null}
      {declining ? <ReasonModal title={`Decline ${declining.club}?`} label="Reason (emailed to the buyer)" confirm="Decline" danger busy={busy} error={error}
          text={`${declining.email} isn't charged${declining.kind === "club" ? ", and the address is let go" : ""}.`}
          onClose={() => setDeclining(null)} onSave={(reason) => review(declining, { action: "decline", reason })} /> : null}
      {marking ? <MarkPaid purchase={marking} busy={busy} error={error} onClose={() => setMarking(null)} onSave={(body) => review(marking, body)} /> : null}
      {granting ? <Modal title="Let someone set up a club free" onClose={() => setGranting(false)} busy={busy}>
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const saved = await api.grantFreeClub(grantEmail);
              setData((d) => ({ ...d, grants: [saved, ...(d.grants || [])] }));
            });
          }}>
            <label className="field">
              <span>Email they sign in with</span>
              {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
              <input type="email" autoFocus value={grantEmail} maxLength={254} onChange={(e) => setGrantEmail(e.target.value)} />
            </label>
            <p className="muted small">They can set up one club without paying, and become its Club Manager. They're emailed how.</p>
            <div className="modal-footer flush">
              {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
              <button type="button" className="btn" onClick={() => setGranting(false)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy || !grantEmail.trim()}>{busy ? "Saving…" : "Let them"}</button>
            </div>
          </form>
        </Modal> : null}
    </>
  );
}
// Platform › Plans (the sites Lambda's /platform/plans; sites/plans.py): what
// clubs can buy. A purchase keeps the plan as it was; a change reaches a club
// when it renews, at the new price. Plans are turned off, never deleted.
// One form, two columns: the plan, then what it includes.
function planFields(meta) {
  const retention = (meta?.retention_choices || []).map((d) => [String(d), RETENTION_LABELS[d] || `${d} days`]);
  return [
    { name: "name", label: "Name", type: "text", half: true, placeholder: "e.g. Club Pro" },
    { name: "price", label: "Price a year ($)", type: "text", half: true, placeholder: "500",
      hint: "For a range of clubs (Fewest clubs set): per club. Otherwise: for the whole plan." },
    { name: "active", label: "Status", type: "select", half: true, options: [["on", "Enabled"], ["", "Disabled"]],
      hint: "Disabled: not offered to buyers. Clubs on it keep it until they renew, on another plan. A plan nobody bought can be deleted instead." },
    { name: "approval", label: "Needs approval", type: "select", half: true, options: [["", "No: buyers pay by card"], ["on", "Yes: you approve first"]],
      hint: "Yes: a purchase waits for a Platform Admin (Purchases) before anything is charged. Approve it and they pay by card, or mark it paid by check or cash; the club is made once it's paid." },
    { name: "starts", label: "On sale from", type: "date", half: true, hint: "Empty: from now. Pacific time." },
    { name: "ends", label: "On sale until", type: "date", half: true, hint: "Empty: no end. The last day is included. Clubs on it renew on another plan after it." },
    { name: "clubs", label: "Clubs in the bundle (most)", type: "number", half: true, min: 1, max: 50, placeholder: "1",
      hint: "How many clubs one purchase covers. More than 1: the buyer sets up the rest in My Clubs, and they renew together." },
    { name: "clubs_min", label: "Fewest clubs", type: "number", half: true, min: 1, max: 49, placeholder: "Empty: exactly that many",
      hint: "Set it, and the bundle is a range: the buyer picks how many clubs (fewest to most) at checkout and at each renewal, the price is per club, and they can add clubs during the year for the rest of it.",
      showIf: (v) => Number(v.clubs) > 1 },
    { name: "retention_days", label: "Keep albums and messages", type: "select", half: true, options: retention,
      hint: "How long after a team's season ends its messages and team albums are kept." },
    { name: "description", label: "Description (buyers see it)", type: "textarea", rows: 2 },
    { name: "site_builder", label: "Website", type: "checkbox", half: true, text: "Web Builder (a public website)" },
    { name: "store", label: "Store", type: "checkbox", half: true, text: "Sell items on the website" },
    { name: "teams", label: "Teams", type: "number", half: true, min: 0, placeholder: "0", hint: "The most teams the club can have. 0: no limit." },
    { name: "families", label: "Families", type: "number", half: true, min: 0, placeholder: "0", hint: "The most families (accounts) the club can have, online joins included. 0: no limit." },
    { name: "albums", label: "Photo albums", type: "checkbox", half: true, text: "Website and team albums" },
    { name: "storage_gb", label: "Album space (GB)", type: "number", half: true, min: 0, placeholder: "0",
      hint: "Website and team albums together. 0: no limit.", showIf: (v) => v.albums },
    { name: "own_domain", label: "Own domain (coming soon)", type: "select", half: true, options: Object.entries(meta?.own_domain_choices || { "": "No" }),
      hint: "The website on the club's own domain instead of <address>.team-manager.us: one it owns (it adds a DNS record), one we register (the yearly fee is in the price), or the buyer picks. Recorded on the plan now; works once it's built." },
    { name: "integrations", label: "Integrations (coming soon)", type: "checklist",
      options: Object.entries(meta?.integrations || {}), hint: "Recorded on the plan now; each works once it's built." },
  ];
}
const planToForm = (p) => ({ ...p, ...p.limits, price: toDollars(p.price_cents), active: p.active ? "on" : "", approval: p.approval ? "on" : "",
  teams: p.limits?.teams ? String(p.limits.teams) : "", families: p.limits?.families ? String(p.limits.families) : "",
  storage_gb: p.limits?.storage_gb ? String(p.limits.storage_gb) : "", clubs: String(p.limits?.clubs || 1), clubs_min: p.limits?.clubs_min ? String(p.limits.clubs_min) : "", own_domain: typeof p.limits?.own_domain === "string" ? p.limits.own_domain : "", retention_days: String(p.limits?.retention_days || 90) });
// "On sale", "On sale until Mar 1, 2027", "Starts Mar 1, 2027", "Ended", "Disabled".
function planState(p) {
  if (!p.active) return "Disabled";
  if (p.on_sale) return p.ends ? `On sale until ${formatDate(p.ends)}` : "On sale";
  return p.starts && p.starts > todayIso() ? `Starts ${formatDate(p.starts)}` : "Ended";
}

function planBody(v) {
  return {
    name: v.name, description: v.description, price_cents: toCents(v.price, "Price"), active: v.active === "on", approval: v.approval === "on",
    starts: v.starts || "", ends: v.ends || "",
    limits: { site_builder: v.site_builder === true, teams: v.teams || "0", families: v.families || "0", store: v.store === true,
      albums: v.albums === true, storage_gb: v.albums ? v.storage_gb || "0" : "0", retention_days: v.retention_days, integrations: v.integrations || [], clubs: v.clubs || "1",
      clubs_min: Number(v.clubs) > 1 ? v.clubs_min || "0" : "0",
      own_domain: v.own_domain || "" },
  };
}

function Plans({ shared, band, words, setError }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.getPlatformPlans().then(setData, (e) => setError(e.message));
  }, [setError]);
  const plans = (data?.plans || []).filter((p) => !words || [p.name, p.description].join(" ").toLowerCase().includes(words));
  const onSale = (data?.plans || []).filter((p) => p.on_sale).length;
  async function save(values, plan) {
    const saved = await api.savePlan(planBody(values), plan?.plan_id);
    setData((d) => ({ ...d, plans: plan ? d.plans.map((p) => (p.plan_id === saved.plan_id ? { ...p, ...saved } : p)) : [...d.plans, saved] }));
    // The saved row has no on_sale or sold: the list works them out.
    api.getPlatformPlans().then(setData, () => null);
  }
  // Dragging a row puts it where it was dropped: buyers see plans in this order.
  async function move(dragged, target) {
    const list = (data?.plans || []).filter((p) => p !== dragged);
    list.splice(list.indexOf(target) + (data.plans.indexOf(dragged) < data.plans.indexOf(target) ? 1 : 0), 0, dragged);
    setData((d) => ({ ...d, plans: list }));
    try {
      setData(await api.orderPlans(list.map((p) => p.plan_id)));
    } catch (e) {
      setError(e.message);
      api.getPlatformPlans().then(setData, () => null);
    }
  }
  const defaults = data?.defaults || {};
  return (
    <RecordSection
      {...shared}
      canAdd={!!data}
      canEdit={() => true}
      title="Plans"
      intro="What clubs can buy, in the order buyers see them (drag ☰ to reorder). Each plan's limits are enforced. A club gets its plan's limits when it pays; changing a plan reaches its clubs when they renew, at the new price."
      band={band(data ? (onSale ? `${some(onSale, "plan")} on sale.` : "No plan on sale: clubs aren't sold, and anyone can set one up free.") : "Loading…")}
      listTitle="Plans"
      addLabel="Plan"
      items={plans}
      rowKey={(p) => p.plan_id}
      // Not while a search hides some.
      onMove={words ? undefined : move}
      rowClass={(p) => (p.active ? "" : "past")}
      emptyText={!data ? "Loading…" : words ? "No plans match." : "No plans yet. Add one to sell clubs on it."}
      fields={() => planFields(data)}
      newRecord={{ name: "", price: "", active: "on", approval: "", starts: "", ends: "", description: "", ...defaults, teams: "", families: "", storage_gb: "",
        retention_days: String(defaults.retention_days || 90), integrations: [], clubs: "1", own_domain: "" }}
      toForm={(p) => (p.plan_id ? planToForm(p) : p)}
      onSave={save}
      columns={[
        { label: "Plan", lead: true, render: (p) => <span className="game-name"><strong>{p.name}</strong>{p.description ? <NoteIcon text={p.description} /> : null}</span> },
        { label: "Price", num: true, render: (p) => `${dollars(p.price_cents)}${perClub(p) ? "/club" : ""}/yr` },
        { label: "Includes", render: (p) => <span className="clip">{planSummary(p.limits, data?.integrations).join(" · ")}</span> },
        { label: "Status", render: (p) => (
          <span className="game-name">
            <span className={p.on_sale ? "pill pill-live" : "pill"}>{planState(p)}</span>
            {p.approval ? <span className="pill pill-warn" title="Purchases wait for your approval">Approval</span> : null}
            {p.sold ? <span className="pill" title="Purchases on this plan: it can be disabled, not deleted">Sold {p.sold}</span> : null}
          </span>
        ) },
      ]}
      // A plan never bought can go; one that was is disabled instead.
      canDelete={(p) => !p.sold}
      deleteMessage={(p) => `${p.name} was never bought. Deleting it can't be undone.`}
      onDelete={async (p) => {
        await api.deletePlan(p.plan_id);
        setData((d) => ({ ...d, plans: d.plans.filter((x) => x.plan_id !== p.plan_id) }));
      }}
    />
  );
}

// Platform › Codes (sites/codes.py): a discount for one email, typed when
// buying or renewing, between two dates, on some plans or any.
const APPLIES = [["both", "New clubs and renewals"], ["club", "New clubs only"], ["year", "Renewals only"]];
function codeFields(record, plans) {
  return [
    ...(record ? [] : [{ name: "code", label: "Code", type: "text", half: true, placeholder: "e.g. SPRING20", hint: "3-30 letters, numbers and dashes. Can't be changed later." }]),
    { name: "email", label: "For (email)", type: "text", half: true, hint: "Only this person can use it, signed in with this email." },
    { name: "kind", label: "Discount", type: "select", half: true, options: [["percent", "Percent off"], ["amount", "Amount off"]] },
    { name: "percent", label: "Percent off", type: "number", half: true, min: 1, max: 99, showIf: (v) => v.kind === "percent" },
    { name: "amount", label: "Amount off ($)", type: "text", half: true, placeholder: "100", showIf: (v) => v.kind === "amount" },
    { name: "starts", label: "First day", type: "date", half: true },
    { name: "ends", label: "Last day", type: "date", half: true, hint: "Both days included (Pacific time). Only used at checkout." },
    { name: "applies", label: "Works on", type: "select", half: true, options: APPLIES },
    { name: "max_uses", label: "Uses", type: "number", half: true, min: 0, max: 1000, hint: "How many purchases it can take money off. 0: no limit." },
    { name: "plan_ids", label: "Plans", type: "checklist", options: plans.map((p) => [p.plan_id, p.name]), emptyText: "No plans yet.",
      hint: "None ticked: any plan." },
    { name: "active", label: "On", type: "select", half: true, options: [["on", "Yes"], ["", "No, turned off"]] },
    { name: "note", label: "Note (only you see it)", type: "text" },
  ];
}
const codeToForm = (c) => ({ ...c, percent: c.percent ? String(c.percent) : "", amount: toDollars(c.amount_cents), active: c.active ? "on" : "",
  max_uses: String(c.max_uses ?? 1), plan_ids: c.plan_ids || [] });
function codeBody(v) {
  return {
    code: v.code, email: v.email, kind: v.kind, starts: v.starts, ends: v.ends, applies: v.applies, plan_ids: v.plan_ids || [],
    max_uses: Number(v.max_uses || 0), active: v.active === "on", note: v.note,
    ...(v.kind === "percent" ? { percent: Number(v.percent) } : { amount_cents: toCents(v.amount, "Amount off") }),
  };
}
function codeOff(c) {
  return c.kind === "percent" ? `${c.percent}% off` : `${dollars(c.amount_cents)} off`;
}

function Codes({ shared, band, words, setError }) {
  const [codes, setCodes] = useState(null);
  const [plans, setPlans] = useState([]);
  useEffect(() => {
    api.getPlatformCodes().then((d) => setCodes(d.codes), (e) => setError(e.message));
    api.getPlatformPlans().then((d) => setPlans(d.plans), (e) => setError(e.message));
  }, [setError]);
  const shown = (codes || []).filter((c) => !words || [c.code, c.email, c.note].join(" ").toLowerCase().includes(words));
  const [rows, pager] = usePages(shown, words, 25);
  const planName = (id) => plans.find((p) => p.plan_id === id)?.name || "a plan no longer listed";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const live = (c) => c.active && c.starts <= today && today <= c.ends && !(c.max_uses && c.uses >= c.max_uses);
  async function save(values, code) {
    const saved = await api.saveCode(codeBody(values), code?.code);
    setCodes((all) => (code ? all.map((c) => (c.code === saved.code ? saved : c)) : [saved, ...all]));
  }
  return (
    <RecordSection
      {...shared}
      canAdd={!!codes}
      canEdit={() => true}
      title="Codes"
      intro="A discount on buying or renewing a club, for one person. They type it at checkout, between the first and last day. Codes are turned off, never deleted."
      band={band(codes ? `${some(codes.filter(live).length, "code")} usable today.` : "Loading…")}
      listTitle="Codes"
      addLabel="Code"
      items={rows}
      footer={pager}
      rowKey={(c) => c.code}
      rowClass={(c) => (live(c) ? "" : "past")}
      emptyText={!codes ? "Loading…" : words ? "No codes match." : "No codes yet."}
      fields={(record) => codeFields(record, plans)}
      newRecord={{ code: "", email: "", kind: "percent", percent: "", amount: "", starts: today, ends: today, applies: "both", max_uses: "1",
        plan_ids: [], active: "on", note: "" }}
      toForm={(c) => (c.created_at ? codeToForm(c) : c)}
      onSave={save}
      columns={[
        { label: "Code", lead: true, render: (c) => <span className="game-name"><strong>{c.code}</strong>{c.note ? <NoteIcon text={c.note} /> : null}</span> },
        { label: "For", render: (c) => <span className="clip">{c.email}</span> },
        { label: "Discount", render: (c) => <span className="one-line">{codeOff(c)}</span> },
        { label: "Dates", render: (c) => <span className="one-line">{c.starts === c.ends ? c.starts : `${c.starts} – ${c.ends}`}</span> },
        { label: "Works on", render: (c) => <span className="clip">{(APPLIES.find(([k]) => k === c.applies) || APPLIES[0])[1]}{c.plan_ids?.length ? ` · ${c.plan_ids.map(planName).join(", ")}` : ""}</span> },
        { label: "Used", num: true, render: (c) => (c.max_uses ? `${c.uses || 0} of ${c.max_uses}` : String(c.uses || 0)) },
        { label: "Status", render: (c) => <span className={live(c) ? "pill pill-live" : "pill"}>{live(c) ? "Usable" : c.active ? "Not today" : "Off"}</span> },
      ]}
    />
  );
}

// Platform › Add-ons (sites/addons.py): extras a club buys on top of its
// plan, for the rest of its year, renewed with it while still sold.
function addonFields(adds) {
  return [
    { name: "name", label: "Name", type: "text", half: true, placeholder: "e.g. More album space" },
    { name: "price", label: "Price ($ a year)", type: "text", half: true, placeholder: "50",
      hint: "Bought during the year: this × the days left / 365. Renews with the club's year." },
    ...Object.entries(adds).map(([key, label]) => ({ name: `add_${key}`, label: `Adds (${label})`, type: "number", half: true, min: 0, hint: "0: none." })),
    { name: "active", label: "On sale", type: "select", half: true, options: [["on", "Yes"], ["", "No, turned off"]] },
    { name: "approval", label: "Needs approval", type: "select", half: true, options: [["", "No"], ["on", "Yes: you approve each purchase"]] },
    { name: "description", label: "Description (buyers see it)", type: "textarea" },
  ];
}

function Addons({ shared, band, words, setError }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.getPlatformAddons().then(setData, (e) => setError(e.message));
  }, [setError]);
  const labels = data?.adds || {};
  const shown = (data?.addons || []).filter((a) => !words || [a.name, a.description].join(" ").toLowerCase().includes(words));
  async function save(values, addon) {
    const body = {
      name: values.name, description: values.description, price_cents: toCents(values.price, "Price"), active: values.active === "on",
      approval: values.approval === "on", adds: Object.fromEntries(Object.keys(labels).map((k) => [k, Number(values[`add_${k}`] || 0)])),
    };
    const saved = await api.saveAddon(body, addon?.addon_id);
    setData((d) => ({ ...d, addons: addon ? d.addons.map((a) => (a.addon_id === saved.addon_id ? saved : a)) : [...d.addons, saved] }));
  }
  return (
    <RecordSection
      {...shared}
      canAdd={!!data}
      canEdit={() => true}
      title="Add-ons"
      intro="Extras a club's Club Managers buy on top of its plan, such as more album space or families. Bought for the rest of the club's paid year, then renewed with it at the price then, while on sale. They add to the plan's limits (not to one with no limit). Turned off, never deleted."
      band={band(data ? `${some((data.addons || []).filter((a) => a.active).length, "add-on")} on sale.` : "Loading…")}
      listTitle="Add-ons"
      addLabel="Add-on"
      items={shown}
      rowKey={(a) => a.addon_id}
      rowClass={(a) => (a.active ? "" : "past")}
      emptyText={!data ? "Loading…" : words ? "No add-ons match." : "No add-ons yet."}
      fields={() => addonFields(labels)}
      newRecord={{ name: "", price: "", active: "on", approval: "", description: "", ...Object.fromEntries(Object.keys(labels).map((k) => [`add_${k}`, ""])) }}
      toForm={(a) => (a.addon_id ? { ...a, price: toDollars(a.price_cents), active: a.active ? "on" : "", approval: a.approval ? "on" : "",
        ...Object.fromEntries(Object.keys(labels).map((k) => [`add_${k}`, String(a.adds?.[k] || "")])) } : a)}
      onSave={save}
      columns={[
        { label: "Add-on", lead: true, render: (a) => <span className="game-name"><strong>{a.name}</strong>{a.description ? <NoteIcon text={a.description} /> : null}</span> },
        { label: "Price", num: true, render: (a) => `${dollars(a.price_cents)}/yr` },
        { label: "Adds", render: (a) => <span className="clip">{addsText(a.adds, labels)}</span> },
        { label: "Status", render: (a) => (
          <span className="game-name">
            <span className={a.active ? "pill pill-live" : "pill"}>{a.active ? "On sale" : "Off"}</span>
            {a.approval ? <span className="pill pill-warn" title="Purchases wait for your approval">Approval</span> : null}
          </span>
        ) },
      ]}
    />
  );
}

function clubState(c) {
  if (c.takedown) return ["Taken down", "pill pill-danger"];
  if (c.approval === "pending") return ["Waiting for approval", "pill pill-warn"];
  return c.published_at ? ["Live", "pill pill-live"] : ["Draft", "pill"];
}

function PaidThrough({ c }) {
  if (!c.subscription || c.subscription === "unpaid") return "—";
  const [label, cls] = CLUB_STATUS[c.subscription] || ["", "pill"];
  return (
    <span className="game-name">
      <span className="one-line">{c.paid_through}</span>
      {c.subscription !== "paid" ? <span className={`one-line ${cls}`} title={label}>{label.split(":")[0]}</span> : null}
      {c.subscription_canceled ? <><span className="pill">Canceled</span><NoteIcon text={c.subscription_canceled.reason} /></> : null}
    </span>
  );
}

function clubColumns(paying) {
  const state = clubState;
  return [
    { label: "Club", lead: true, render: (c) => <span className="game-name"><strong>{c.name}</strong></span> },
    { label: "Address", render: (c) => <span className="clip">/{c.slug}/</span> },
    { label: "Created by", render: (c) => <span className="clip">{c.created_by || "—"}</span> },
    { label: "Created", render: (c) => <span className="one-line">{day(c.created_at)}</span> },
    ...(paying ? [{
      label: "Paid through",
      hint: "A year not renewed works 30 more days, then stops (offline, nobody in); a year after, the club is deleted.",
      render: (c) => <PaidThrough c={c} />,
    }] : []),
    {
      label: "Visits",
      named: true,
      hint: "Page views on the club's website in the last 30 days (UTC days, counted each morning). A club's own domain isn't counted yet.",
      render: (c) => (c.visits ? <span className="one-line" title={`${c.visits.visitors.toLocaleString()} visits, through ${formatDate(c.visits.through)}`}>{c.visits.views.toLocaleString()}</span> : <span className="muted">—</span>),
    },
    {
      label: "Status",
      render: (c) => {
        const [label, cls] = state(c);
        return <span className="game-name"><span className={`one-line ${cls}`}>{label}</span>{c.takedown ? <NoteIcon text={c.takedown.reason} /> : null}</span>;
      },
    },
  ];
}

// A club's buttons: approve, the subscription, take down.
function ClubActions({ c, busy, act, setError, setCanceling, setTakingDown }) {
  return (
    <>
      {c.approval === "pending" ? (
        <button type="button" className="btn btn-sm btn-primary" aria-label={`Approve ${c.name}`} disabled={busy === c.site_id} onClick={() => act(c, { action: "approve" })}>Approve</button>
      ) : null}
      {c.paid_through ? c.subscription_canceled ? (
        <IconButton icon="refresh" label="Allow renewing again" disabled={busy === c.site_id} onClick={() => act(c, { action: "resume_subscription" })} />
      ) : (
        <IconButton icon="x" label="Cancel the subscription" className="danger" disabled={busy === c.site_id} onClick={() => { setError(""); setCanceling(c); }} />
      ) : null}
      {c.takedown ? (
        <IconButton icon="undo" label="Restore" disabled={busy === c.site_id} onClick={() => act(c, { action: "restore" })} />
      ) : (
        <IconButton icon="lock" label="Take down" className="danger" disabled={busy === c.site_id} onClick={() => { setError(""); setTakingDown(c); }} />
      )}
    </>
  );
}


// Who owns clubs (sites/entities.py): "Lincoln High · School".
function entityLabel(entity, kinds) {
  return entity ? `${entity.name} · ${kinds?.[entity.kind] || entity.kind}` : "No entity";
}

// Clubs by entity (A-Z, then those with none), as the table groups them.
function byEntity(clubs, entities) {
  const name = (c) => entities.find((e) => e.entity_id === c.entity_id)?.name.toLowerCase() || "\uffff";
  return [...clubs].sort((a, b) => name(a).localeCompare(name(b)));
}

// Clubs the search matches (name, address, creator, entity, Club Managers), by entity.
function matchingClubs(clubs, words, entities) {
  const entityName = (c) => entities.find((e) => e.entity_id === c.entity_id)?.name || "";
  const text = (c) => [c.name, c.slug, c.created_by, entityName(c), ...(c.managers || []).flatMap((x) => [x.name, x.email])].join(" ").toLowerCase();
  return byEntity((clubs || []).filter((c) => !words || text(c).includes(words)), entities);
}

// An entity's clubs ("" = clubs with none).
const clubsOf = (clubs, entityId) => clubs.filter((c) => (c.entity_id || "") === entityId);
// Clubs with no entity (from before every club had one), as a row of their own.
const NO_ENTITY = { entity_id: "", name: "No entity", kind: "" };

// Platform › Entities: businesses, schools and non-profits that own clubs;
// a row opens its clubs and their Club Managers.
function Entities({ shared, band, words, entities, kinds, clubs, setEntities, setViewing }) {
  const count = (e) => clubsOf(clubs, e.entity_id).length;
  const rows = [...entities, ...(clubsOf(clubs, "").length ? [NO_ENTITY] : [])];
  const text = (e) => [e.name, e.note, kinds[e.kind], ...(e.managers || []).flatMap((m) => [m.name, m.email])].join(" ").toLowerCase();
  const shown = rows.filter((e) => !words || text(e).includes(words));
  return (
    <RecordSection
      {...shared}
      canAdd
      canEdit={(e) => !!e.entity_id}
      canDelete={(e) => !!e.entity_id && !count(e)}
      onOpen={(e) => (e.entity_id ? setViewing(e) : null)}
      title="Entities"
      intro="Who owns clubs: a business, school or non-profit. Its Club Managers are Club Manager and Admin of every club it has: open one to add or remove them. Put clubs in an entity from Platform › Clubs; a bundle's clubs move together."
      band={band(`${some(entities.length, "entity", "entities")}.`)}
      listTitle="Entities"
      addLabel="Entity"
      items={shown}
      rowKey={(e) => e.entity_id || "none"}
      rowClass={(e) => (e.entity_id ? "" : "past")}
      emptyText={words ? "No entities match." : "No entities yet. Add one, then put its clubs in it from Clubs."}
      fields={() => [
        { name: "name", label: "Name", type: "text", placeholder: "e.g. Lincoln High School" },
        { name: "kind", label: "Type", type: "select", half: true, options: Object.entries(kinds) },
        { name: "note", label: "Note (only Platform Admins see it)", type: "textarea", rows: 2 },
      ]}
      newRecord={{ name: "", kind: "school", note: "" }}
      onSave={async (values, entity) => {
        const saved = await api.saveEntity({ name: values.name, kind: values.kind, note: values.note }, entity?.entity_id);
        setEntities((all) => (entity ? all.map((e) => (e.entity_id === saved.entity_id ? saved : e)) : [...all, saved]));
      }}
      deleteMessage={(e) => `${e.name} has no clubs. Deleting it can't be undone.`}
      onDelete={async (e) => {
        await api.deleteEntity(e.entity_id);
        setEntities((all) => all.filter((x) => x.entity_id !== e.entity_id));
      }}
      columns={[
        { label: "Entity", lead: true, render: (e) => <span className="game-name"><strong>{e.name}</strong>{e.note ? <NoteIcon text={e.note} /> : null}</span> },
        { label: "Type", render: (e) => kinds[e.kind] || e.kind || "—" },
        { label: "Clubs", num: true, render: count },
        { label: "Club Managers", render: (e) => <span className="clip">{(e.managers || []).map((m) => (m.name ? lastFirst(m) : m.email)).join("; ") || "—"}</span> },
      ]}
    />
  );
}

// Which entity a club belongs to (its bundle's clubs move with it).
function PlaceClub({ club, entities, kinds, busy, error, onSave, onClose }) {
  const [entityId, setEntityId] = useState(club.entity_id || "");
  const picked = entities.find((e) => e.entity_id === entityId);
  return (
    <Modal title={`${club.name}'s entity`} onClose={onClose}
      footer={
        <>
          {error ? <span className="modal-footer-error">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !entityId} onClick={() => onSave(entityId)}>Save</button>
        </>
      }>
      <label className="field">
        <span>Entity</span>
        <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
          <option value="" disabled>Pick one</option>
          {entities.map((e) => <option key={e.entity_id} value={e.entity_id}>{entityLabel(e, kinds)}</option>)}
        </select>
      </label>
      <p className="muted">
        {club.bundle ? "Its bundle's other clubs move with it. " : ""}Its Club Managers become {picked ? `${picked.name}'s` : "the entity's"}
        {picked && !picked.managers?.length ? " (it has none yet: add one in the Entities tab first)" : ""}. Add entities in the Entities tab.
      </p>
    </Modal>
  );
}

const PURCHASE_KIND = { club: "New club", year: "Another year", more: "More clubs", change: "Plan change", addon: "Add-on", grant: "Free set-up" };
const CODE_STATE = { active: "pill pill-live", "used up": "pill", ended: "pill", "not started": "pill pill-warn", off: "pill", gone: "pill" };

// One club: entity, plan or bundle, paid year, Club Managers, purchases, codes.
function ClubDetail({ club, entities, kinds, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getPlatformClub(club.site_id).then(setDetail, (e) => setError(e.message));
  }, [club.site_id]);
  const entity = entities.find((e) => e.entity_id === club.entity_id);
  const bundle = detail?.bundle;
  return (
    <Modal title={club.name} onClose={onClose} wide>
      <dl className="detail-list">
        <dt>Address</dt><dd>/{club.slug}/</dd>
        <dt>Entity</dt><dd>{entityLabel(entity, kinds)}</dd>
        <dt>Plan</dt><dd>{club.plan?.name || "None (no limits)"}{bundle ? ` · bundle of ${bundle.clubs}: ${bundle.used.map((c) => c.name).join(", ")}` : ""}</dd>
        <dt>Paid through</dt><dd><PaidThrough c={club} /></dd>
        <dt>Club Managers</dt><dd>{club.managers?.map((m) => (m.name ? `${m.name} (${m.email})` : m.email)).join("; ") || "—"}</dd>
      </dl>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {!detail && !error ? <p className="muted">Loading…</p> : null}
      {detail ? (
        <>
          <h3>Purchases</h3>
          {detail.purchases.length ? (
            <table className="home-table home-table-compact">
              <thead><tr><th>Date</th><th>What</th><th>By</th><th className="num">Amount</th><th>Code</th><th>Status</th></tr></thead>
              <tbody>
                {detail.purchases.map((p) => (
                  <tr key={p.purchase_id}>
                    <td className="one-line">{day(p.paid_at || p.created_at)}</td>
                    <td className="one-line">{PURCHASE_KIND[p.kind] || p.kind}{p.plan?.name ? ` · ${p.plan.name}` : ""}{p.through ? ` (to ${p.through})` : ""}</td>
                    <td><span className="clip">{p.email}</span></td>
                    <td className="num">{p.kind === "grant" ? "Free" : dollars(p.amount_cents)}</td>
                    <td>{p.discount ? `${p.discount.code} (−${dollars(p.discount.cents)})` : "—"}</td>
                    <td>{p.kind === "grant" ? <span className="pill">Used</span> : purchaseStatus(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">No purchases: made before clubs were sold, or by a Platform Admin.</p>}
          <h3>Codes used</h3>
          {detail.codes.length ? (
            <table className="home-table home-table-compact">
              <thead><tr><th>Code</th><th>For</th><th className="num">Took off</th><th>Dates</th><th>Uses</th><th>Now</th></tr></thead>
              <tbody>
                {detail.codes.map((c) => (
                  <tr key={c.code}>
                    <td><strong>{c.code}</strong></td>
                    <td><span className="clip">{c.email || "—"}</span></td>
                    <td className="num">{dollars(c.cents)}</td>
                    <td className="one-line">{c.starts ? `${formatDate(c.starts)} to ${formatDate(c.ends)}` : "—"}</td>
                    <td>{c.max_uses ? `${c.uses} of ${c.max_uses}` : c.uses ?? "—"}</td>
                    <td><span className={CODE_STATE[c.state] || "pill"}>{c.state === "gone" ? "Deleted" : c.state[0].toUpperCase() + c.state.slice(1)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">No codes used on this club's purchases.</p>}
          <h3>Website visits</h3>
          <WebsiteVisits visits={detail.visits} />
        </>
      ) : null}
    </Modal>
  );
}

// What waits for a Platform Admin: new clubs here, purchases in Purchases.
function clubsNote(waiting, buying) {
  const clubs = waiting ? `${some(waiting, "club")} waiting for approval.` : "No club waiting for approval.";
  return buying ? `${clubs} ${some(buying, "purchase")} waiting in Purchases.` : clubs;
}

// Platform › Clubs: grouped by entity; a click opens the club's details.
function ClubsTab({ t }) {
  const { shared, band, waiting, buying, rows, pager, words, entities, kinds, paying, busy, act, setError, setCanceling, setTakingDown, setPlacing, setViewing } = t;
  return (
    <RecordSection
      {...shared}
      title="Clubs"
      intro="Clubs by the entity that owns them; click one for its plan, purchases and codes. Approve new clubs before they can publish. Take down a site that breaks the rules: the club's admins are emailed the reason, and its data stays."
      band={band(clubsNote(waiting, buying))}
      listTitle="All clubs"
      items={rows}
      rowKey={(c) => c.site_id}
      groupBy={(c) => entityLabel(entities.find((e) => e.entity_id === c.entity_id), kinds)}
      onOpen={setViewing}
      rowClass={(c) => (c.takedown ? "past" : "")}
      emptyText={words ? "No clubs match." : "No clubs yet."}
      footer={pager}
      columns={clubColumns(paying)}
      rowActions={(c) => (
        <>
          <IconButton icon="shield" label="Entity" onClick={() => { setError(""); setPlacing(c); }} />
          <ClubActions c={c} busy={busy} act={act} setError={setError} setCanceling={setCanceling} setTakingDown={setTakingDown} />
        </>
      )}
    />
  );
}

function NotPlatformAdmin({ email }) {
  return (
    <div className="centered-page">
      <div className="login-card club-missing">
        <h1>Not a Platform Admin</h1>
        <p>You're signed in as <strong>{email}</strong>, which isn't a Platform Admin's email. Sign out to use another one.</p>
        <a className="btn" href="#/">Your clubs</a>
        <button type="button" className="btn btn-ghost" onClick={logout}>Sign out</button>
      </div>
    </div>
  );
}

function tabCount(a, clubs, entities, buying) {
  if (a === "clubs") return clubs.length;
  if (a === "purchases") return buying || undefined; // waiting for approval
  return a === "entities" ? entities.length : undefined;
}

// The band over each tab: its note and the tabs.
function platformBand({ note, hasManagers, tab, setTab, setFilter, clubs, entities, buying, notice }) {
  return {
    site: {},
    note,
    below: hasManagers && (
      <BandTabs label="Platform" value={tab} onChange={(t) => { setTab(t); setFilter(""); }}
        tabs={WORKSPACES.platform_admin.actions.map((a) => [a, ACTIONS[a].label, TABS[a], tabCount(a, clubs, entities, buying)])} />
    ),
    notice: notice ? <p className="error-text" role="alert">{notice}</p> : null,
  };
}

function TakeDown({ club, reason, setReason, busy, error, act, onClose }) {
  return (
    <Modal title={`Take down ${club.name}?`} onClose={onClose}
      footer={
        <>
          {error ? <span className="modal-footer-error">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={!reason.trim() || busy === club.site_id} onClick={() => act(club, { action: "takedown", reason })}>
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
  );
}

// Cancel a subscription, take a site down.
function PlatformDialogs({ d }) {
  const { busy, error, act, canceling, setCanceling, takingDown, setTakingDown, reason, setReason } = d;
  return (
    <>
    {canceling ? <ReasonModal title={`Cancel ${canceling.name}'s subscription?`} label="Reason (emailed to its Club Managers)" confirm="Cancel subscription" danger
        busy={!!busy} error={error} onClose={() => setCanceling(null)}
        text={`It can't be renewed. It keeps working until ${canceling.paid_through}, then 30 more days, then stops; a year later it's deleted. You can allow renewing again.`}
        onSave={(why) => act(canceling, { action: "cancel_subscription", reason: why })} /> : null}
    {takingDown ? <TakeDown club={takingDown} reason={reason} setReason={setReason} busy={busy} error={error} act={act} onClose={() => setTakingDown(null)} /> : null}
    </>
  );
}

export default function Platform({ email }) {
  const [clubs, setClubs] = useState(null);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState("");
  const [takingDown, setTakingDown] = useState(null);
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState("clubs");
  const [canceling, setCanceling] = useState(null); // a club whose subscription to cancel
  const [entities, setEntities] = useState([]);
  const [buying, setBuying] = useState(0); // purchases waiting for approval
  const [kinds, setKinds] = useState({});
  const [placing, setPlacing] = useState(null); // a club whose entity to set
  const [viewing, setViewing] = useState(null); // a club's details
  const [entityOpen, setEntityOpen] = useState(null); // an entity's clubs and Club Managers

  const loadClubs = useCallback(() => api.getPlatformClubs().then((d) => {
    setClubs(d.clubs);
    setEntities(d.entities || []);
    setKinds(d.entity_kinds || {});
    setBuying(d.purchases_waiting || 0);
  }, (e) => (e.message === "not found" ? setDenied(true) : setError(e.message))), []);
  useEffect(() => {
    void loadClubs();
  }, [loadClubs]);

  async function act(club, body) {
    setBusy(club.site_id);
    setError("");
    try {
      const saved = await api.platformAction(club.site_id, body);
      setClubs((all) => all.map((c) => (c.site_id === saved.site_id ? saved : c)));
      setTakingDown(null);
      setReason("");
      setCanceling(null);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy("");
    }
  }

  const waiting = (clubs || []).filter((c) => c.approval === "pending" && !c.takedown).length;
  const words = filter.trim().toLowerCase();
  const shown = matchingClubs(clubs, words, entities);
  const [rows, pager] = usePages(shown, words, 25);
  // An older backend has no `managers`: no Club Managers then.
  const hasManagers = !!clubs?.length && clubs.every((c) => c.managers);
  if (denied) return <NotPlatformAdmin email={email} />;

  const dialogOpen = takingDown || canceling || placing || entityOpen;
  // Clubs bought yearly (an older backend has no `subscription`).
  const paying = clubs?.some((c) => c.subscription && c.subscription !== "unpaid");
  const shared = {
    compact: true,
    canAdd: false,
    canEdit: () => false,
    canDelete: () => false,
    toolbar: (
      <div className="list-filters">
        <input type="search" value={filter} placeholder={{ clubs: "Club, entity, address or person", entities: "Entity", plans: "Plan", addons: "Add-on", codes: "Code, email or note" }[tab] || "Name, email or club"} aria-label="Search" onChange={(e) => setFilter(e.target.value)} />
      </div>
    ),
  };
  const band = (note) => platformBand({ note, hasManagers, tab, setTab, setFilter, clubs, entities, buying, notice: error && !dialogOpen ? error : "" });

  return (
    <div className="dashboard">
      <ScreenBar name="Platform" role={WORKSPACES.platform_admin.label} />
      <main className="club-section">
        {clubs ? null : <p className={error ? "error-text" : "muted"} role={error ? "alert" : undefined}>{error || "Loading…"}</p>}
        {clubs && tab === "clubs" ? (
          <ClubsTab t={{ shared, band, waiting, buying, rows, pager, words, entities, kinds, paying, busy, act, setError, setCanceling, setTakingDown, setPlacing, setViewing }} />
        ) : null}
        {clubs && tab === "entities" ? <Entities shared={shared} band={band} words={words} entities={entities} kinds={kinds} clubs={clubs} setEntities={setEntities} setViewing={setEntityOpen} /> : null}
        {clubs && tab === "plans" ? <Plans shared={shared} band={band} words={words} setError={setError} /> : null}
        {clubs && tab === "addons" ? <Addons shared={shared} band={band} words={words} setError={setError} /> : null}
        {clubs && tab === "codes" ? <Codes shared={shared} band={band} words={words} setError={setError} /> : null}
        {clubs && tab === "purchases" && <Purchases shared={shared} band={band} words={words} setError={setError} error={error} />}
      </main>
      {placing ? (
        <PlaceClub club={placing} entities={entities} kinds={kinds} busy={!!busy} error={error} onClose={() => setPlacing(null)}
          onSave={async (entityId) => {
            if (!(await act(placing, { action: "entity", entity_id: entityId }))) return;
            setPlacing(null);
            void loadClubs(); // a bundle's other clubs moved too
          }} />
      ) : null}
      {entityOpen ? (
        <EntityManagers entity={entityOpen} title={entityLabel(entityOpen, kinds)} me={email}
          clubs={clubsOf(clubs, entityOpen.entity_id).sort((x, y) => x.name.localeCompare(y.name))}
          onAdd={(body) => api.addEntityManager(entityOpen.entity_id, body, true)}
          onRemove={(who) => api.removeEntityManager(entityOpen.entity_id, who, true)}
          onClose={() => { setEntityOpen(null); void loadClubs(); }} />
      ) : null}
      {viewing ? <ClubDetail club={viewing} entities={entities} kinds={kinds} onClose={() => setViewing(null)} /> : null}
      <PlatformDialogs d={{ busy, error, act, canceling, setCanceling, takingDown, setTakingDown, reason, setReason }} />
    </div>
  );
}
