// COPY of frontend/src/components/MySponsorship.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useState } from "react";
import { api, clubRow, dollars, formatDate, localDate, localRow, setClubZone, timeRange } from "../../../frontend/src/common.js";
import { ImageField, ScreenBar } from "../../../frontend/src/components/ui.js";

// A Sponsor's own sponsorships (#/sites/<id>/sponsor/sponsorship; the
// sponsors Lambda's sponsorship.py). Only theirs: level, dates, what they
// sent and whether it's approved, and what they paid. Their name, logo and
// link wait for the club's approval (a change too: the approved one stays
// until then); a message or event is final once posted.
export default function MySponsorship({ siteId }) {
  const [data, setData] = useState(null);
  const [site, setSite] = useState({ site_id: siteId, name: "" });
  const [error, setError] = useState("");
  setClubZone(site.info?.timezone); // times show in the browser's zone (format.js)
  useEffect(() => {
    api.getSponsorship(siteId).then(setData, (e) => setError(e.message));
    api.listSites().then((clubs) => setSite(clubs.find((c) => c.site_id === siteId) || { site_id: siteId }), () => {});
  }, [siteId]);
  const replace = (row) => setData((d) => ({ ...d, sponsorships: d.sponsorships.map((s) => (s.sponsor_id === row.sponsor_id ? row : s)) }));

  let body;
  if (error) body = <div className="empty-state"><p>{error}</p></div>;
  else if (!data) body = <p className="muted">Loading…</p>;
  else if (!data.sponsorships.length) body = <div className="empty-state"><p>You have no sponsorship with {data.club}.</p></div>;
  else body = data.sponsorships.map((s) => <Sponsorship key={s.sponsor_id} siteId={siteId} sponsor={s} onSaved={replace} />);
  return (
    <div className="editor">
      <ScreenBar site={site} name="My Sponsorship" role="Sponsor" />
      <main className="club-section sponsorship">{body}</main>
    </div>
  );
}

function Status({ pending, rejected, approvedText }) {
  if (pending) return <span className="pill">Waiting for approval</span>;
  if (rejected) return <span className="pill pill-warn">Not approved{rejected.reason ? `: ${rejected.reason}` : ""}</span>;
  return approvedText ? <span className="pill pill-live">{approvedText}</span> : null;
}

function Sponsorship({ siteId, sponsor, onSaved }) {
  const level = sponsor.level || {};
  const when = [sponsor.start_date, sponsor.end_date].filter(Boolean).join(" to ");
  return (
    <section className="record-section">
      <h1>{sponsor.name || "Your sponsorship"}</h1>
      <p>
        <strong>{level.name || sponsor.tier}</strong>
        {level.period ? ` · ${level.period}` : ""}
        {when ? ` · ${when}` : ""}
        {!sponsor.approved && " · not on the website until the club approves it"}
      </p>
      {level.description ? <p className="muted">{level.description}</p> : null}
      {level.benefits?.length > 0 && <ul>{level.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
      <Listing siteId={siteId} sponsor={sponsor} onSaved={onSaved} />
      <Message siteId={siteId} sponsor={sponsor} limit={level.message_limit} onSaved={onSaved} />
      <Events siteId={siteId} sponsor={sponsor} limit={level.event_limit} onSaved={onSaved} />
      <h2>Payments</h2>
      <table className="record-table">
        <thead><tr><th>Date</th><th>Amount</th><th>Card</th></tr></thead>
        <tbody>
          {(sponsor.paid || []).map((p) => (
            <tr key={p.payment_id}><td>{new Date(p.paid_at).toLocaleDateString()}</td><td>{dollars(p.amount_cents)}</td><td>···· {p.last4}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Your receipt was emailed when you paid.</p>
    </section>
  );
}

function useSave(onSaved) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(send) {
    setBusy(true);
    setError("");
    try {
      onSaved(await send());
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

function Listing({ siteId, sponsor, onSaved }) {
  const shown = sponsor.listing_pending || sponsor;
  const [draft, setDraft] = useState({ name: shown.name || "", logo: shown.logo || "", website: shown.website || "" });
  const { busy, error, save } = useSave(onSaved);
  return (
    <form className="sponsorship-part" onSubmit={(e) => { e.preventDefault(); void save(() => api.updateSponsorship(siteId, sponsor.sponsor_id, draft)); }}>
      <h2>Name, logo and link <Status pending={sponsor.listing_pending} rejected={sponsor.listing_rejected} approvedText={sponsor.approved ? "On the website" : ""} /></h2>
      <p className="muted small">The club approves these before they show, and again after a change; until then the approved ones stay.</p>
      <label className="field"><span>Name to show</span><input value={draft.name} maxLength={100} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
      <label className="field"><span>Website</span><input value={draft.website} placeholder="https://" maxLength={500} onChange={(e) => setDraft({ ...draft, website: e.target.value })} /></label>
      <div className="field"><span>Logo</span><ImageField field={{ uploadOnly: true }} value={draft.logo} onChange={(logo) => setDraft({ ...draft, logo })} /></div>
      {error ? <p role="alert" className="error-text">{error}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Sending…" : "Send for approval"}</button>
    </form>
  );
}

function Message({ siteId, sponsor, limit, onSaved }) {
  const [text, setText] = useState("");
  const { busy, error, save } = useSave(onSaved);
  const max = Number(limit) || 1000;
  async function send(e) {
    e.preventDefault();
    if (await save(() => api.updateSponsorship(siteId, sponsor.sponsor_id, { message: text }))) setText("");
  }
  return (
    <form className="sponsorship-part" onSubmit={send}>
      <h2>Message <Status pending={sponsor.message_pending} rejected={sponsor.message_rejected} approvedText={sponsor.message ? "On the website" : ""} /></h2>
      {sponsor.message ? <blockquote>{sponsor.message}</blockquote> : null}
      {sponsor.message_pending ? (
        <p className="small">Sent: “{sponsor.message_pending.text}”. A message can't be changed once sent.</p>
      ) : (
        <>
          <label className="field">
            <span>{sponsor.message ? "A new message" : "Your message"} <span className="muted small">(up to {max} characters; final once sent)</span></span>
            <textarea rows={3} maxLength={max} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {error ? <p role="alert" className="error-text">{error}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>Send for approval</button>
        </>
      )}
    </form>
  );
}

// Typed in the browser's zone (localRow marks it), saved in the club's.
const EMPTY_EVENT = localRow({ title: "", date: "", time: "", end_time: "", details: "", link: "" });
const EVENT_STATUS = { pending: "Waiting for approval", approved: "On the club's schedule", rejected: "Not approved" };

function Events({ siteId, sponsor, limit, onSaved }) {
  const [draft, setDraft] = useState(EMPTY_EVENT);
  const { busy, error, save } = useSave(onSaved);
  const set = (key) => (e) => setDraft({ ...draft, [key]: e.target.value });
  async function post(e) {
    e.preventDefault();
    if (await save(() => api.postSponsorEvent(siteId, sponsor.sponsor_id, clubRow(draft)))) setDraft(EMPTY_EVENT);
  }
  return (
    <form className="sponsorship-part" onSubmit={post}>
      <h2>Events {limit ? <span className="muted small">(up to {Number(limit)})</span> : null}</h2>
      {sponsor.events.length > 0 && (
        <table className="record-table">
          <thead><tr><th>Event</th><th>Date</th><th>Status</th></tr></thead>
          <tbody>
            {sponsor.events.map((ev) => (
              <tr key={ev.event_id}>
                <td>{ev.title}</td><td>{formatDate(localDate(ev))}{ev.time ? ` ${timeRange(ev)}` : ""}</td>
                <td>{EVENT_STATUS[ev.status]}{ev.reason ? `: ${ev.reason}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">An event can't be changed once posted; the club approves it before it shows.</p>
      <div className="sponsorship-grid">
        <label className="field"><span>Title</span><input value={draft.title} maxLength={100} onChange={set("title")} /></label>
        <label className="field"><span>Date</span><input type="date" value={draft.date} min={sponsor.start_date || undefined} max={sponsor.end_date || undefined} onChange={set("date")} /></label>
        <label className="field"><span>Starts</span><input type="time" value={draft.time} onChange={set("time")} /></label>
        <label className="field"><span>Ends</span><input type="time" value={draft.end_time} onChange={set("end_time")} /></label>
      </div>
      <label className="field"><span>Details</span><textarea rows={2} maxLength={1000} value={draft.details} onChange={set("details")} /></label>
      <label className="field"><span>More info link</span><input value={draft.link} placeholder="https://" onChange={set("link")} /></label>
      {error ? <p role="alert" className="error-text">{error}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={busy || !draft.title.trim() || !draft.date}>Post for approval</button>
    </form>
  );
}
