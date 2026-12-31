import { useCallback, useEffect, useState } from "react";
import { ADDON_FEATURES, MY_CLUBS, USAGE_LEVEL, addonBought, addsText, api, dollars, domainText, formatDate, planSummary, priceLabel, renewalLines, space, roleChange, splitAddress, touchesAdmin, usageAmount, usageLabel, usageLimit, usagePercent } from "../common.js";
import { FieldList, IconButton, Modal } from "./ui.js";
import { OWNER_FIELDS } from "./clubInfoFields.js";
import { AlbumSpace, WebsiteVisits } from "./UsagePanels.jsx";

// One club in My Clubs (#/manager/club/<site_id>; the sites Lambda's
// manager.py): what was bought and what it includes, how much of each limit
// it uses, every purchase, when it renews and why, its web address, its
// Admins and every change to them, and the website sent elsewhere or on a
// maintenance page. Buying (renew, change plan, more clubs, add-ons) opens
// the same windows as the Clubs table.

const when = (ms) => (ms ? new Date(Number(ms)).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const KIND = { club: "New club, first year", year: "Another year", more: "More clubs", change: "Bundle change", addon: "Add-on" };
function purchaseText(p) {
  if (p.kind === "more") return `${p.add_clubs} more clubs, rest of the year`;
  if (p.kind === "change") return `Moved from ${p.from_plan?.name || "?"}, rest of the year`;
  if (p.kind === "addon") return `${addonBought(p)}, rest of the year`;
  return `${KIND[p.kind] || p.kind}${p.addons?.length ? ` with ${p.addons.length} add-on${p.addons.length > 1 ? "s" : ""}` : ""}`;
}
function purchaseState(p) {
  if (p.refund) return <span className="pill" title={p.refund.reason}>Refunded</span>;
  if (p.status === "paid") return <span className="pill pill-live">Paid</span>;
  if (p.status === "pending") return <span className="pill pill-warn">Waiting for approval</span>;
  if (p.status === "declined") return <span className="pill pill-danger" title={p.decline?.reason}>Declined</span>;
  return <span className="pill pill-warn">Approved, not paid</span>;
}
const paidWith = (p) => (!Number(p.amount_cents) ? "Nothing to pay" : p.last4 ? `Card ···· ${p.last4}` : { check: "Check", cash: "Cash" }[p.method] || "—");

function Section({ title, children, actions }) {
  return (
    <section className="managed-section">
      <div className="managed-section-head"><h3>{title}</h3>{actions ? <div className="managed-actions">{actions}</div> : null}</div>
      {children}
    </section>
  );
}

function Usage({ usage }) {
  if (!usage.length) return <p className="muted small">No counted limits in this bundle.</p>;
  return (
    <table className="home-table home-table-compact">
      <thead><tr><th>What</th><th className="num">Used</th><th className="num">Allowed</th><th aria-label="How full" /></tr></thead>
      <tbody>
        {usage.map((u) => (
          <tr key={u.what}>
            <td>{usageLabel(u)}</td>
            <td className="num">{usageAmount(u)}</td>
            <td className="num">{usageLimit(u)}</td>
            <td>
              {Number(u.limit) ? (
                <span className="usage-cell">
                  <span className={`usage-bar${u.level ? ` usage-${u.level}` : ""}`} aria-hidden="true"><span style={{ width: `${usagePercent(u)}%` }} /></span>
                  {u.level ? <span className={USAGE_LEVEL[u.level][1]}>{USAGE_LEVEL[u.level][0]}</span> : <span className="muted small">{usagePercent(u)}%</span>}
                </span>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Purchase domain name: search a name, then pick a free ending at Route 53's
// yearly price (plus the item's own price, if Default prices has one).
export function DomainItem({ addon, siteId, onPick }) {
  const [name, setName] = useState("");
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function search(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const found = await api.searchClubDomain(siteId, name);
      setResults({ exact: found.results, similar: found.suggestions || [] });
    } catch (err) {
      setError(err.message);
      setResults(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="addon-item addon-domain">
      <div>
        <strong>{addon.name}</strong>
        <div className="muted small">{addon.description}</div>
        <form className="domain-search" onSubmit={search}>
          <input value={name} placeholder="yourclub" maxLength={63} aria-label="Domain name" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={busy || !name.trim()}>{busy ? "Searching…" : "Search"}</button>
        </form>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        {results ? (
          <ul className="domain-results">
            {[...results.exact, ...(results.similar.length ? [{ heading: true, name: "similar" }] : []), ...results.similar].map((r) => (r.heading ? (
              <li key="similar-heading" className="domain-results-head muted small">{results.exact.some((x) => x.available) ? "Similar names" : `${name.trim()} is taken. Similar names that are free:`}</li>
            ) : (
              <li key={r.name}>
                <span>{r.name}</span>
                {r.available ? (
                  <>
                    <span className="addon-price">{priceLabel(r.price_cents + Number(addon.each_cents || 0))}</span>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onPick({ name: r.name, price_cents: r.price_cents })}>Add</button>
                  </>
                ) : <span className="muted small">Taken</span>}
              </li>
            )))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

// Also My Clubs › Buy › Add to a club.
// Club Info's address in the parts the registrar takes.
const ownerAddress = (info) => {
  const where = splitAddress(info.mailing_address || info.street_address);
  return { address: where.street, city: where.city, state: where.state, zip: where.zip };
};

// Who owns a domain we register (Add-Ons, Club Info › Web address): the club's
// organization, with Club Info's email (the registrar's confirmation goes
// there), phone and address (domain_buy.owner). The address is asked only if
// Club Info's can't be split into parts.
export function DomainOwner({ name, info, address, onAddress }) {
  const [ask] = useState(() => !(address.address && address.city && address.state && address.zip));
  return (
    <>
      <dl className="domain-owner small">
        <dt>Owner</dt><dd>{name || "The club's organization"}</dd>
        <dt>Confirmation email</dt><dd>{info.email || <span className="error-text">Not set in Club Info</span>}</dd>
        <dt>Phone</dt><dd>{info.phone || <span className="error-text">Not set in Club Info</span>}</dd>
        {ask ? null : <><dt>Address</dt><dd>{[address.address, address.city, `${address.state} ${address.zip}`].join(", ")}</dd></>}
      </dl>
      {ask ? <FieldList fields={OWNER_FIELDS} values={address} onChange={onAddress} /> : null}
    </>
  );
}

export function BuyAddon({ addon, club, labels, onPay, onClose }) {
  const [count, setCount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Purchase domain name: the name picked, its owner (the club) and the terms.
  const pick = addon.pick;
  // The club's organization owns it; Club Info gives the email (the registrar's
  // confirmation goes there), phone and address; the buyer is the contact person
  // (purchases.py _domain_for). The address is asked only if Club Info's can't be read.
  const info = club.contact || {};
  const [owner, setOwner] = useState(() => ownerAddress(info));
  const missing = pick && (!info.email || !info.phone);
  const [agree, setAgree] = useState(false);
  const one = Object.keys(addon.adds).every((k) => ADDON_FEATURES[k]); // a feature: a second adds nothing
  // A count (25 families, 100 GB) is bought in blocks of that size: picked as
  // the amount it adds, sent as how many blocks (`quantity`, 1-20).
  const [unitKey, per] = Object.entries(addon.adds).find(([k]) => !ADDON_FEATURES[k]) || ["", 0];
  const amount = (k) => (unitKey === "storage_gb" ? space(k * per) : `${(k * per).toLocaleString()} ${unitKey === "families" ? "families" : labels?.[unitKey] || unitKey}`);
  const block = unitKey === "storage_gb" ? `${space(per)} block` : `block of ${per.toLocaleString()}`;
  const n = Number(count);
  const ok = Number.isInteger(n) && n >= 1 && n <= 20 && (!pick || (agree && !missing));
  const total = addon.each_cents * n + (pick ? pick.price_cents : 0);
  async function pay() {
    setBusy(true);
    setError("");
    try {
      await onPay({ site_id: club.site_id, addon_id: addon.addon_id, quantity: n, ...(pick ? { domain: pick.name, contact: owner, agree } : {}) });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={pick ? `Purchase ${pick.name} for ${club.name}` : `${addon.name} for ${club.name}`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !ok} onClick={pay}>
            {!ok ? (pick ? (missing ? "Club Info needs an email and phone" : "Agree to the terms") : "Pick how many") : addon.approval ? `Ask for approval (${priceLabel(total)})` : `Continue to pay ${priceLabel(total)}`}
          </button>
        </>
      }>
      {addon.description && !pick ? <p>{addon.description}</p> : null}
      {pick ? (
        <>
          <p className="small">
            {pick.name}: {priceLabel(pick.price_cents)} a year (Route 53){addon.each_cents ? `, plus ${priceLabel(addon.each_cents)} through ${formatDate(club.paid_through)}` : ""}.
            It renews with the club at {priceLabel(Number(addon.price_cents) + pick.price_cents)} a year. Registered after payment, with the club as owner.
          </p>
          <DomainOwner name={club.entity || club.name} info={info} address={owner} onAddress={setOwner} />
          <label className="check-row">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>The club agrees to the domain registration terms, and its owner email will confirm the registrar&apos;s message within 15 days.</span>
          </label>
        </>
      ) : null}
      {one || pick ? null : (
        <label className="field">
          <span>{unitKey === "families" ? "Families to add" : unitKey === "storage_gb" ? "Album space to add" : "How much to add"} (in {unitKey === "storage_gb" ? `${space(per)} blocks` : `blocks of ${per.toLocaleString()}`})</span>
          <select value={count} onChange={(e) => setCount(e.target.value)}>
            {Array.from({ length: 20 }, (_, i) => i + 1).map((k) => <option key={k} value={String(k)}>{amount(k)}</option>)}
          </select>
        </label>
      )}
      {pick ? null : <p className="small">
          {ok ? `${addsText(addon.adds, labels, n)}. ` : ""}{priceLabel(addon.each_cents)}{one ? "" : ` a ${block}`} for the rest of the year, through {formatDate(club.paid_through)},
          then it renews with the club at {priceLabel(addon.price_cents)}{one ? "" : ` a ${block}`} a year, while it's sold.
          {addon.approval ? " Team Manager approves it before anything is charged." : ""}
      </p>}
    </Modal>
  );
}

const MODES = [["", "The club's pages (normal)"], ["redirect", "Send visitors to another website"], ["maintenance", "A maintenance page"]];

function Offline({ siteId, website, onSaved }) {
  const current = website.offline || {};
  const [mode, setMode] = useState(current.mode || "");
  const [url, setUrl] = useState(current.url || "");
  const [message, setMessage] = useState(current.message || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const changed = mode !== (current.mode || "") || (mode === "redirect" && url !== (current.url || "")) || (mode === "maintenance" && message !== (current.message || ""));
  async function save() {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const next = await api.setClubWebsite(siteId, mode ? { mode, url: url.trim(), message } : null);
      onSaved(next);
      setSaved(mode ? "Saved. Every page shows it within a minute." : "Saved. The club's pages are back within a minute.");
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  if (website.blocked?.includes("taken down")) return <p className="muted">{website.blocked}</p>;
  if (website.stopped) return <p className="muted">The club is stopped, so the website is offline: renew it first.</p>;
  return (
    <div className="managed-offline">
      <p className="muted small">
        For when the built website has a problem, or the club keeps its site somewhere else. Every page of the club's address (and its own domain)
        shows this instead; nothing is deleted, publishing still works, and switching back brings the pages back. Its Admins and Web Builders are emailed.
      </p>
      <div className="option-buttons">
        {MODES.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={mode === key} className={`btn btn-sm${mode === key ? " btn-primary" : ""}`} onClick={() => setMode(key)}>
            {label}
          </button>
        ))}
      </div>
      {mode === "redirect" ? (
        <label className="field">
          <span>Send visitors to</span>
          <input type="url" value={url} placeholder="https://www.ourclub.org/" maxLength={500} onChange={(e) => setUrl(e.target.value)} />
          <small>The full address, starting https://. Every page of the club's site goes there.</small>
        </label>
      ) : null}
      {mode === "maintenance" ? (
        <label className="field">
          <span>Message (optional)</span>
          <textarea rows={3} maxLength={500} value={message} placeholder="It's down for maintenance and will be back soon." onChange={(e) => setMessage(e.target.value)} />
          <small>Shown under "This website is currently unavailable", with the club's name and logo.</small>
        </label>
      ) : null}
      <div className="managed-actions">
        <button type="button" className="btn btn-primary" disabled={busy || !changed || (mode === "redirect" && !url.trim())} onClick={save}>{busy ? "Saving…" : "Save"}</button>
        {saved ? <span className="muted small" role="status">{saved}</span> : null}
        {error ? <span className="error-text" role="alert">{error}</span> : null}
      </div>
      {current.mode ? <p className="muted small">Set {when(current.at)} by {current.by}.</p> : null}
    </div>
  );
}

function WebAddress({ website, siteId, onSaved }) {
  const d = website.domain;
  return (
    <>
      <dl className="detail-list">
        <dt>Address</dt>
        <dd>
          {website.published_at ? <a href={website.url} target="_blank" rel="noreferrer">{website.url}</a> : <>{website.url} <span className="pill">Not published yet</span></>}
          {website.offline?.mode ? <span className="pill pill-warn">{website.offline.mode === "redirect" ? `Redirects to ${website.offline.url}` : "Maintenance page"}</span> : null}
        </dd>
        {website.url !== website.subdomain ? <><dt>Also at</dt><dd>{website.subdomain}</dd></> : null}
        <dt>Published</dt><dd>{website.published_at ? when(website.published_at) : "Never"}{website.blocked ? ` · ${website.blocked}` : ""}</dd>
        <dt>Own domain</dt>
        <dd>
          {d ? domainText(d) : "None"}
          {d && d.status !== "live" && d.target ? <div className="muted small">Its DNS needs a CNAME record: {d.name} → {d.target}</div> : null}
          {d?.extra ? <div className="muted small">Also {d.extra}</div> : null}
        </dd>
        <dt>The bundle allows</dt>
        <dd>
          {[website.options?.connect && "connecting a domain the club owns", website.options?.register && "registering a new domain"].filter(Boolean).join(" and ") || "No own domain"}
          {website.options?.connect || website.options?.register ? <span className="muted small"> (its Admins set it up in Club Info › Web address)</span> : null}
        </dd>
        {website.registered?.length ? <><dt>Registered for the club</dt><dd>{website.registered.map((r) => r.name || r).join(", ")}</dd></> : null}
      </dl>
      <h4>What visitors see</h4>
      <Offline key={website.offline?.at || "on"} siteId={siteId} website={website} onSaved={onSaved} />
    </>
  );
}

function Admins({ admins }) {
  const [all, setAll] = useState(false);
  const log = all ? admins.log : admins.log.filter(touchesAdmin);
  return (
    <>
      <table className="home-table home-table-compact">
        <thead><tr><th>Person</th><th>Roles</th><th>Added</th></tr></thead>
        <tbody>
          {admins.people.map((p) => (
            <tr key={p.email}>
              <td><span className="clip">{p.name ? `${p.name} (${p.email})` : p.email}</span>{p.disabled ? <span className="pill pill-danger">Access off</span> : null}</td>
              <td className="one-line">{p.roles.map((r) => ({ admin: "Admin", club_manager: "Club Manager" }[r] || r)).filter((r) => r === "Admin" || r === "Club Manager").join(", ")}</td>
              <td className="one-line">{p.added_at ? `${when(p.added_at)}${p.added_by && p.added_by !== p.email ? ` by ${p.added_by}` : ""}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="managed-section-head">
        <h4>Changes</h4>
        <label className="check-inline"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Every role, not just Admins and Club Managers</label>
      </div>
      {log.length ? (
        <table className="home-table home-table-compact">
          <thead><tr><th>When</th><th>Person</th><th>Change</th><th>By</th><th>Where</th></tr></thead>
          <tbody>
            {log.map((r) => (
              <tr key={`${r.at}-${r.email}-${roleChange(r)}`}>
                <td className="one-line">{when(r.at)}</td>
                <td><span className="clip">{r.email}</span></td>
                <td>{roleChange(r)}</td>
                <td><span className="clip">{r.actor || "—"}</span></td>
                <td className="one-line">{r.how || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted small">No changes recorded yet. Changes are recorded from Dec 29, 2026.</p>}
    </>
  );
}

function History({ history, onReceipt }) {
  if (!history.length) return <p className="muted small">No purchases: made before clubs were sold, given free, or set up by Team Manager.</p>;
  return (
    <table className="home-table home-table-compact">
      <thead><tr><th>Date</th><th>What</th><th>Covers</th><th>By</th><th className="num">Amount</th><th>Status</th><th aria-label="Receipt" /></tr></thead>
      <tbody>
        {history.map((p) => (
          <tr key={p.purchase_id}>
            <td className="one-line">{when(p.paid_at || p.created_at)}</td>
            <td>{purchaseText(p)}{p.plan?.name ? <div className="muted small">{p.plan.name}</div> : null}{p.discount ? <div className="muted small">Code {p.discount.code}: −{dollars(p.discount.cents)}</div> : null}</td>
            <td className="one-line">{p.starts ? `${formatDate(p.starts)} – ${formatDate(p.through)}` : p.through ? `to ${formatDate(p.through)}` : "—"}</td>
            <td><span className="clip">{p.email}</span>{p.status === "paid" ? <div className="muted small">{paidWith(p)}</div> : null}</td>
            <td className="num">{dollars(p.amount_cents)}</td>
            <td>{purchaseState(p)}</td>
            <td>{p.status === "paid" ? <IconButton icon="file" label="Receipt" onClick={() => onReceipt(p)} /> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const RENEW_WORDS = { unpaid: "Choose a bundle", no_year: "Pay for a year" };

function BuyList({ buy, club, bundle, labels, onChange, onAdd, onAddon, siteId }) {
  if (!buy.changes.length && !buy.more && !buy.addons.length) {
    return <p className="muted small">Nothing to buy now: add-ons and bundle changes are for a paid year, and only ones that add something show.</p>;
  }
  return (
    <ul className="managed-buy">
      {buy.changes.length && club ? (
        <li><button type="button" className="btn btn-sm" onClick={() => onChange(club)}>Change bundle</button> A bigger bundle now, paying the difference for the rest of the year (from {priceLabel(Math.min(...buy.changes.map((c) => c.cents)))}).</li>
      ) : null}
      {buy.more && bundle ? (
        <li><button type="button" className="btn btn-sm" onClick={() => onAdd(bundle)}>Add clubs</button> Up to {buy.more.room} more clubs, {priceLabel(buy.more.add_each_cents)} each for the rest of the year.</li>
      ) : null}
      {buy.addons.map((a) => (a.domain || a.adds?.register_domain ? <li key={a.addon_id}><DomainItem addon={a} siteId={siteId} onPick={(pick) => onAddon({ ...a, pick })} /></li> : (
        <li key={a.addon_id}>
          <button type="button" className="btn btn-sm" onClick={() => onAddon(a)}>Buy</button> <strong>{a.name}</strong>: {addsText(a.adds, labels)},{" "}
          {priceLabel(a.each_cents)} for the rest of the year, then {priceLabel(a.price_cents)} a year.
        </li>
      )))}
    </ul>
  );
}

export default function ManagedClub({ siteId, club, bundle, selling, onRenew, onChange, onAdd, onStart, onOpen, onReceipt }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [buying, setBuying] = useState(null);
  const load = useCallback(() => api.getManagedClub(siteId).then(setDetail, (e) => setError(e.message)), [siteId]);
  useEffect(() => { void load(); }, [load]);
  if (!detail) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  const { plan, renewal, website, buy, addon_adds: labels } = detail;
  const name = detail.club.name;
  return (
    <div className="managed-club">
      <p><a href={MY_CLUBS}>‹ My Clubs</a></p>
      <div className="managed-section-head">
        <h2>{name}</h2>
        <div className="managed-actions">
          {website.published_at ? <a className="btn btn-sm" href={website.url} target="_blank" rel="noreferrer">Visit website</a> : null}
          <button type="button" className="btn btn-sm" onClick={() => onOpen(siteId)}>Open the club</button>
        </div>
      </div>
      {error ? <p className="error-text" role="alert">{error}</p> : null}

      <Section title="Bundle">
        <dl className="detail-list">
          <dt>Bundle</dt><dd>{plan.name || "None (made before bundles, or set up free): no limits"}{renewal.bundle.length > 1 ? ` · covers ${renewal.clubs} clubs: ${renewal.bundle.join(", ")}` : ""}</dd>
          {plan.with_addons ? <><dt>Includes</dt><dd>{planSummary(plan.with_addons).join(" · ")}</dd></> : null}
          <dt>Add-ons</dt>
          <dd>{plan.addons.length ? plan.addons.map((a) => `${a.quantity} × ${a.name} (${addsText(a.adds, labels, a.quantity)}, through ${formatDate(a.through)})`).join("; ") : "None"}</dd>
          {detail.club.entity ? <><dt>Organization</dt><dd>{detail.club.entity}</dd></> : null}
        </dl>
        <h4>How much it uses</h4>
        <Usage usage={detail.usage} />
        {detail.albums ? <><h4>Album space by album</h4><AlbumSpace catalog={detail.albums} /></> : null}
      </Section>

      <Section title="Renewal" actions={selling && club?.payable ? <button type="button" className="btn btn-sm btn-primary" onClick={() => onRenew(club)}>{RENEW_WORDS[club.status] || "Renew"}</button> : null}>
        <ul className="managed-lines">{renewalLines(renewal).map((line) => <li key={line}>{line}</li>)}</ul>
      </Section>

      <Section title="Buy for this club"><BuyList buy={buy} club={club} bundle={bundle} labels={labels} onChange={onChange} onAdd={onAdd} onAddon={setBuying} siteId={siteId} /></Section>

      <Section title="Purchases"><History history={detail.history} onReceipt={onReceipt} /></Section>

      <Section title="Web address"><WebAddress website={website} siteId={siteId} onSaved={(w) => setDetail((d) => ({ ...d, website: w }))} /></Section>

      <Section title="Website visits"><WebsiteVisits visits={detail.visits} /></Section>

      <Section title="Admins and Club Managers"><Admins admins={detail.admins} /></Section>

      {buying ? <BuyAddon addon={buying} club={{ ...detail.club, paid_through: renewal.paid_through }} labels={labels} onPay={onStart} onClose={() => setBuying(null)} /> : null}
    </div>
  );
}
