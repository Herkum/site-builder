import { useEffect, useId, useState } from "react";
import { ACTIONS, CLUB_STATUS, WORKSPACES, api, lastFirst, logout } from "../common.js";
import { BandTabs, ConfirmModal, IconButton, Modal, NoteIcon, RecordSection, ScreenBar, some, usePages } from "./ui.js";

const day = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

// Platform admins (Terraform `platform_admins`; the sites Lambda's
// /platform routes): every club, newest waiting first. Approve a new club
// (it can't publish until then), take a site down (unpublished, publishing
// refused; the club's admins get the reason), or restore it. Club Managers:
// a row for each person and club; adding one makes them its Admin too.
const TABS = { clubs: "home", club_managers: "users", purchases: "card" };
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

// Platform › Purchases (the sites Lambda's /platform/purchases and
// /platform/grants): every club bought or renewed, newest first, with
// refunds, and free set-ups ("grants": one club each, no payment).
function Purchases({ shared, band, words, setError, error }) {
  const [data, setData] = useState(null);
  const [refunding, setRefunding] = useState(null);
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
      setGranting(false);
      setGrantEmail("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const total = rows.filter((p) => p.status === "paid" && !p.refund).reduce((t, p) => t + Number(p.amount_cents || 0), 0);
  const free = (
    <button type="button" className="home-band-button solid" onClick={() => { setError(""); setGranting(true); }}>+ Free set-up</button>
  );
  return (
    <>
      <RecordSection
        {...shared}
        title="Purchases"
        intro="Every club bought or renewed. Refunding takes back the year it paid for, when it's the club's latest; the buyer is emailed why."
        band={{ ...band(data ? `${some(rows.length, "purchase")}, ${dollars(total)} kept.${data.price_cents ? ` Today's price: ${dollars(data.price_cents)} a year.` : " Clubs are free to set up (no price set)."}` : "Loading…"), actions: free }}
        listTitle="Purchases"
        items={pageRows}
        rowKey={(p) => `${p.email}/${p.purchase_id}`}
        rowClass={(p) => (p.refund ? "past" : "")}
        emptyText={!data ? "Loading…" : words ? "No purchases match." : "No purchases yet."}
        footer={pager}
        columns={[
          { label: "Club", lead: true, render: (p) => <span className="game-name"><strong>{p.club || "—"}</strong></span> },
          { label: "Buyer", render: (p) => <span className="clip">{p.email}</span> },
          { label: "What", render: (p) => <span className="one-line">{p.kind === "renew" ? "Another year" : "New club"}</span> },
          { label: "Paid", render: (p) => <span className="one-line">{day(p.paid_at || p.created_at)}</span> },
          { label: "Year", render: (p) => <span className="one-line">{p.starts && p.through ? `${p.starts} – ${p.through}` : "—"}</span> },
          { label: "Amount", num: true, render: (p) => dollars(p.amount_cents) },
          {
            label: "Status",
            render: (p) => (p.refund ? (
              <span className="game-name"><span className="pill">Refunded</span><NoteIcon text={p.refund.reason} /></span>
            ) : <span className={p.status === "paid" ? "pill pill-live" : "pill"}>{p.status === "paid" ? "Paid" : p.status}</span>),
          },
        ]}
        rowActions={(p) => p.status === "paid" && !p.refund && (
          <IconButton icon="undo" label="Refund" className="danger" onClick={() => { setError(""); setRefunding(p); }} />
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
          text={`${refunding.club}'s ${refunding.kind === "renew" ? "renewal" : "purchase"} by ${refunding.email}. The year it paid for is taken back if it's the club's latest.`}
          onClose={() => setRefunding(null)}
          onSave={(reason) => run(async () => {
            const saved = await api.refundPurchase(refunding, reason);
            setData((d) => ({ ...d, purchases: d.purchases.map((p) => (p.purchase_id === saved.purchase_id && p.email === saved.email ? saved : p)) }));
          })} /> : null}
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
const nameOf = (m) => (m.name ? lastFirst(m) : "—");

// Makes someone Club Manager of a club (`clubId`: the one it was opened from).
function AddClubManager({ clubs, clubId, busy, error, onSave, onClose }) {
  const suggestions = useId();
  const [values, setValues] = useState({ site_id: clubId, email: "", name: "" });
  const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));
  const known = [...new Map(clubs.flatMap((c) => c.managers.map((m) => [m.email, m]))).values()];
  const email = values.email.trim().toLowerCase();
  const name = values.name.trim() || known.find((m) => m.email === email)?.name || "";
  return (
    <Modal title="Add a Club Manager" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onSave({ ...values, name }); }}>
        <label className="field">
          <span>Club</span>
          <select value={values.site_id} onChange={set("site_id")}>
            <option value="" disabled>Choose a club</option>
            {[...clubs].sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.site_id} value={c.site_id}>{c.name} (/{c.slug}/)</option>)}
          </select>
        </label>
        <label className="field">
          <span>Email they sign in with</span>
          {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
          <input type="email" autoFocus list={suggestions} value={values.email} maxLength={254} onChange={set("email")} />
          <datalist id={suggestions}>{known.map((m) => <option key={m.email} value={m.email}>{m.name}</option>)}</datalist>
        </label>
        <label className="field">
          <span>Name (optional)</span>
          <input value={values.name} maxLength={100} onChange={set("name")} />
        </label>
        <p className="muted small">They become the club's Admin too, and are emailed. So are the club's other Admins.</p>
        <div className="modal-footer flush">
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !values.site_id || !values.email.trim()}>{busy ? "Adding…" : "Add"}</button>
        </div>
      </form>
    </Modal>
  );
}

// A person's name can be on one club's staff list and not another's: show it
// on all their rows.
function named(clubs) {
  const names = new Map(clubs?.flatMap((c) => c.managers || []).filter((m) => m.name).map((m) => [m.email, m.name]));
  return clubs?.map((c) => (c.managers ? { ...c, managers: c.managers.map((m) => ({ ...m, name: m.name || names.get(m.email) || "" })) } : c));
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

function clubColumns(hasManagers, paying) {
  const state = clubState;
  return [
    { label: "Club", lead: true, render: (c) => <span className="game-name"><strong>{c.name}</strong></span> },
    { label: "Address", render: (c) => <span className="clip">/{c.slug}/</span> },
    { label: "Created by", render: (c) => <span className="clip">{c.created_by || "—"}</span> },
    ...(hasManagers ? [{
      label: "Club Managers",
      render: (c) => <span className="clip">{c.managers.map((m) => (m.name ? lastFirst(m) : m.email)).join("; ") || "—"}</span>,
    }] : []),
    { label: "Created", render: (c) => <span className="one-line">{day(c.created_at)}</span> },
    ...(paying ? [{
      label: "Paid through",
      hint: "A year not renewed works 30 more days, then stops (offline, nobody in); a year after, the club is deleted.",
      render: (c) => <PaidThrough c={c} />,
    }] : []),
    {
      label: "Status",
      render: (c) => {
        const [label, cls] = state(c);
        return <span className="game-name"><span className={`one-line ${cls}`}>{label}</span>{c.takedown ? <NoteIcon text={c.takedown.reason} /> : null}</span>;
      },
    },
  ];
}

// A club's buttons: approve, add a Club Manager, the subscription, take down.
function ClubActions({ c, busy, hasManagers, act, setError, setAdding, setCanceling, setTakingDown }) {
  return (
    <>
      {c.approval === "pending" ? (
        <button type="button" className="btn btn-sm btn-primary" aria-label={`Approve ${c.name}`} disabled={busy === c.site_id} onClick={() => act(c, { action: "approve" })}>Approve</button>
      ) : null}
      {hasManagers ? <IconButton icon="users" label="Add a Club Manager" onClick={() => { setError(""); setAdding(c.site_id); }} /> : null}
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

// Every club's Club Managers, a row for each of their clubs.
function ManagersTable({ shared, band, people, shownPeople, words, busy, setError, setRemoving }) {
  const [rows, pager] = usePages(shownPeople, words, 25);
  return (
    <RecordSection
      {...shared}
      title="Club Managers"
      intro="Everyone who is a club's Club Manager, with a row for each of their clubs. Adding one makes them that club's Admin too."
      band={band(people.length ? `${some(new Set(people.map((m) => m.email)).size, "person", "people")} across ${some(new Set(people.map((m) => m.club.site_id)).size, "club")}.` : "No Club Managers yet.")}
      listTitle="Club Managers"
      items={rows}
      rowKey={(m) => `${m.club.site_id}/${m.email}`}
      rowClass={(m) => (m.disabled ? "past" : "")}
      emptyText={words ? "No Club Managers match." : "No Club Managers yet."}
      footer={pager}
      columns={[
        { label: "Name", lead: true, render: (m) => <span className="game-name"><strong>{nameOf(m)}</strong></span> },
        { label: "Email", render: (m) => <span className="clip">{m.email}</span> },
        { label: "Club", render: (m) => <span className="clip">{m.club.name}</span> },
        { label: "Address", render: (m) => <span className="clip">/{m.club.slug}/</span> },
        { label: "Admin", hint: "Whether they're also the club's Admin.", render: (m) => (m.admin ? "Yes" : "No") },
        { label: "Access", hint: "The club can disable someone's access, in Edit Access.", render: (m) => <span className={m.disabled ? "pill" : "pill pill-live"}>{m.disabled ? "Disabled" : "On"}</span> },
      ]}
      rowActions={(m) => (
        <IconButton icon="trash" label="Remove as Club Manager" className="danger" disabled={busy === m.club.site_id} onClick={() => { setError(""); setRemoving(m); }} />
      )}
    />
  );
}

// Club Managers matching the search, last name first.
function matchingPeople(people, words) {
  const last = (x) => (x.name ? lastFirst(x) : x.email).toLowerCase();
  return people.filter((x) => !words || [x.name, x.email, x.club.name, x.club.slug].join(" ").toLowerCase().includes(words))
    .sort((a, b) => last(a).localeCompare(last(b)) || a.email.localeCompare(b.email) || a.club.name.localeCompare(b.club.name));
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

function tabCount(a, clubs, people) {
  if (a === "clubs") return clubs.length;
  return a === "club_managers" ? new Set(people.map((x) => x.email)).size : undefined;
}

// The band over each tab: its note, + Club Manager, and the tabs.
function platformBand({ note, hasManagers, tab, setTab, setFilter, setError, setAdding, clubs, people, notice }) {
  return {
    site: {},
    note,
    actions: hasManagers && tab !== "purchases" && <button type="button" className="home-band-button solid" onClick={() => { setError(""); setAdding(""); }}>+ Club Manager</button>,
    below: hasManagers && (
      <BandTabs label="Platform" value={tab} onChange={(t) => { setTab(t); setFilter(""); }}
        tabs={WORKSPACES.platform_admin.actions.map((a) => [a, ACTIONS[a].label, TABS[a], tabCount(a, clubs, people)])} />
    ),
    notice: notice ? <p className="error-text" role="alert">{notice}</p> : null,
  };
}

function removeMessage(removing) {
  let rest = "Their other roles there stay.";
  if (removing.admin) rest = "They stay its Admin: another of the club's Admins can change that in Edit Access.";
  else if (removing.only) rest = "It's their only role there, so they lose access to the club.";
  return `${removing.name || removing.email} will no longer be ${removing.club.name}'s Club Manager. ${rest}`;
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

// Cancel a subscription, add or remove a Club Manager, take a site down.
function PlatformDialogs({ d }) {
  const { clubs, busy, error, act, canceling, setCanceling, adding, setAdding, removing, setRemoving, takingDown, setTakingDown, reason, setReason } = d;
  return (
    <>
    {canceling ? <ReasonModal title={`Cancel ${canceling.name}'s subscription?`} label="Reason (emailed to its Club Managers)" confirm="Cancel subscription" danger
        busy={!!busy} error={error} onClose={() => setCanceling(null)}
        text={`It can't be renewed. It keeps working until ${canceling.paid_through}, then 30 more days, then stops; a year later it's deleted. You can allow renewing again.`}
        onSave={(why) => act(canceling, { action: "cancel_subscription", reason: why })} /> : null}
    {adding === null ? null : (
      <AddClubManager clubs={clubs} clubId={adding} busy={!!busy} error={error} onClose={() => setAdding(null)}
        onSave={({ site_id, ...values }) => act({ site_id }, { action: "club_manager", ...values })} />
    )}
    {removing ? <ConfirmModal title="Remove this Club Manager?" confirmLabel="Remove" busy={!!busy} error={error}
        message={removeMessage(removing)}
        onConfirm={() => act(removing.club, { action: "remove_club_manager", email: removing.email })} onClose={() => setRemoving(null)} /> : null}
    {takingDown ? <TakeDown club={takingDown} reason={reason} setReason={setReason} busy={busy} error={error} act={act} onClose={() => setTakingDown(null)} /> : null}
    </>
  );
}

export default function Platform({ email }) {
  const [loaded, setClubs] = useState(null);
  const clubs = named(loaded);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState("");
  const [takingDown, setTakingDown] = useState(null);
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState("clubs");
  const [adding, setAdding] = useState(null); // the club's id, or "" to choose one
  const [removing, setRemoving] = useState(null); // a Club Manager's row
  const [canceling, setCanceling] = useState(null); // a club whose subscription to cancel

  useEffect(() => {
    api.getPlatformClubs().then((d) => setClubs(d.clubs), (e) => (e.message === "not found" ? setDenied(true) : setError(e.message)));
  }, []);

  async function act(club, body) {
    setBusy(club.site_id);
    setError("");
    try {
      const saved = await api.platformAction(club.site_id, body);
      setClubs((all) => all.map((c) => (c.site_id === saved.site_id ? saved : c)));
      setTakingDown(null);
      setReason("");
      setAdding(null);
      setRemoving(null);
      setCanceling(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  const waiting = (clubs || []).filter((c) => c.approval === "pending" && !c.takedown).length;
  const words = filter.trim().toLowerCase();
  const shown = (clubs || []).filter((c) => !words || [c.name, c.slug, c.created_by, ...(c.managers || []).flatMap((x) => [x.name, x.email])].join(" ").toLowerCase().includes(words));
  const [rows, pager] = usePages(shown, words, 25);
  // An older backend has no `managers`: no Club Managers then.
  const hasManagers = !!clubs?.length && clubs.every((c) => c.managers);
  const people = hasManagers ? clubs.flatMap((c) => c.managers.map((x) => ({ ...x, club: c }))) : [];
  const shownPeople = matchingPeople(people, words);
  if (denied) return <NotPlatformAdmin email={email} />;

  const dialogOpen = takingDown || removing || canceling || adding !== null;
  // Clubs bought yearly (an older backend has no `subscription`).
  const paying = clubs?.some((c) => c.subscription && c.subscription !== "unpaid");
  const shared = {
    compact: true,
    canAdd: false,
    canEdit: () => false,
    canDelete: () => false,
    toolbar: (
      <div className="list-filters">
        <input type="search" value={filter} placeholder={tab === "clubs" ? "Club, address or person" : "Name, email or club"} aria-label="Search" onChange={(e) => setFilter(e.target.value)} />
      </div>
    ),
  };
  const band = (note) => platformBand({ note, hasManagers, tab, setTab, setFilter, setError, setAdding, clubs, people, notice: error && !dialogOpen ? error : "" });

  return (
    <div className="dashboard">
      <ScreenBar name="Platform" role={WORKSPACES.platform_admin.label} />
      <main className="club-section">
        {clubs ? null : <p className={error ? "error-text" : "muted"} role={error ? "alert" : undefined}>{error || "Loading…"}</p>}
        {clubs && tab === "clubs" && (
          <RecordSection
            {...shared}
            title="Clubs"
            intro="Approve new clubs before they can publish. Take down a site that breaks the rules: the club's admins are emailed the reason, and its data stays."
            band={band(waiting ? `${some(waiting, "club")} waiting for approval.` : "Nothing is waiting for approval.")}
            listTitle="All clubs"
            items={rows}
            rowKey={(c) => c.site_id}
            rowClass={(c) => (c.takedown ? "past" : "")}
            emptyText={words ? "No clubs match." : "No clubs yet."}
            footer={pager}
            columns={clubColumns(hasManagers, paying)}
            rowActions={(c) => <ClubActions c={c} busy={busy} hasManagers={hasManagers} act={act} setError={setError} setAdding={setAdding} setCanceling={setCanceling} setTakingDown={setTakingDown} />}
          />
        )}
        {clubs && tab === "club_managers" ? <ManagersTable shared={shared} band={band} people={people} shownPeople={shownPeople} words={words} busy={busy} setError={setError} setRemoving={setRemoving} /> : null}
        {clubs && tab === "purchases" && <Purchases shared={shared} band={band} words={words} setError={setError} error={error} />}
      </main>
      <PlatformDialogs d={{ clubs, busy, error, act, canceling, setCanceling, adding, setAdding, removing, setRemoving, takingDown, setTakingDown, reason, setReason }} />
    </div>
  );
}
