// COPY of frontend/src/components/ContactPreferences.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import { REMIND_KINDS, REMIND_WHEN, api, choiceChange, choices, remindWays } from "../../../frontend/src/common.js";
import { InfoTip, Modal, TipLabel } from "../../../frontend/src/components/ui.js";

// How each person hears about things (contacts Lambda, ContactPrefs): two
// kinds of message, each by email and/or text, on top of Messages, where
// everything shows; and reminders of games, practices and events. Each adult and staff member manages their own; the
// family's original parent also the children's (agreeing to texts for a
// child's phone) and contacts who don't sign in. Account emails (invites,
// registrations, receipts) always go. STOP from a phone turns texts off for
// every club. On My Family, and Messages › Notifications.
const KINDS = [
  ["updates", "Announcements", "News from the club and your teams."],
  ["chat", "Messages", "A note that someone wrote to you or your team's group. It never says what they wrote, and you get one for each message until you open it."],
];

export default function ContactPreferences({ siteId, missing = "" }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [agreeing, setAgreeing] = useState(null); // { person, change }: what needs their agreement first
  const [agreed, setAgreed] = useState(false);

  const load = useCallback(
    () => api.getMyPreferences(siteId).then(setData, (e) => setError(e.status === 404 && missing ? missing : e.message)),
    [siteId, missing]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function save(who, change) {
    setBusy(who.key);
    setError("");
    try {
      const saved = await api.updateMyPreferences(siteId, { key: who.key, ...change });
      setData((d) => ({ ...d, people: d.people.map((p) => (p.key === saved.key ? saved : p)) }));
      setAgreeing(null);
      // The same address can be on another row (a contact in two families).
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  if (!data) return error ? <section className="home-needs home-list"><p className="muted">{error}</p></section> : null;
  // An older backend has only the first kind, and no reminders.
  const kinds = KINDS.filter(([kind]) => kind === "updates" || data.people.some((p) => `email_${kind}` in p));
  const reminders = data.people.some((p) => "remind_game" in p);
  const ask = (who, change) => {
    setAgreed(false);
    setError("");
    setAgreeing({ person: who, change });
  };

  function box(p, way, kind) {
    const key = `${way}_${kind}`;
    const on = choices(p)[key];
    if (way === "email" ? !p.email : !p.phone) return "—";
    // Only the phone's owner (or a child's parent) can agree to texts.
    const locked = !p.may_manage || (way === "sms" && (p.sms_stopped || (!p.sms_opt_in && !p.may_agree)));
    return (
      <input type="checkbox" checked={on} disabled={locked || busy === p.key}
        aria-label={`${p.name}: ${KINDS.find(([k]) => k === kind)[1].toLowerCase()} by ${way === "sms" ? "text" : "email"}`}
        onChange={(e) => {
          const change = choiceChange(p, key, e.target.checked);
          if (change) void save(p, change);
          else ask(p, { [key]: true });
        }} />
    );
  }

  // Why a row's boxes can't be changed, if they can't.
  const why = (p) => {
    if (!p.may_manage) return `${p.name} signs in and picks their own.`;
    if (p.sms_stopped) return "This phone replied STOP. Text START to the club's number to get texts again.";
    if (p.phone && !p.sms_opt_in && !p.may_agree) return "Only the phone's owner can agree to texts. The club can record their written consent.";
    if (!p.phone) return "Add a US mobile number to get texts.";
    return p.sms_consent?.at && p.sms_opt_in ? `Agreed to texts ${new Date(p.sms_consent.at).toLocaleDateString()}.` : "";
  };

  const person = (p) => (
    <td className="home-table-lead">
      <span className="label-with-tip">
        <strong>{p.name}</strong>
        {p.me || p.child ? <span className="muted">{p.me ? "(you)" : "(your child)"}</span> : null}
        {why(p) && <InfoTip>{why(p)}</InfoTip>}
      </span>
      <div className="muted small">{[p.email, p.phone].filter(Boolean).join(" · ") || "No email or phone"}</div>
    </td>
  );

  // One of a person's reminder choices. Picking the first kind sends by email
  // unless they have only a phone.
  function pick(p, key, label, options, off) {
    const ways = remindWays(p);
    if (!p.email && !p.phone) return "—";
    return (
      <select value={p[key]} aria-label={`${p.name}: ${label}`} disabled={!p.may_manage || !ways.length || off || busy === p.key}
        onChange={(e) => {
          const change = { [key]: e.target.value };
          const by = change.remind_by || p.remind_by || ways[0][0];
          if (e.target.value && by !== "email" && !p.sms_opt_in) ask(p, { ...change, remind_by: by });
          else void save(p, change);
        }}>
        {off ? <option value="">—</option> : null}
        {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    );
  }

  return (
    <>
      <section className="home-needs home-list contact-prefs">
        <header>
          <h2>
            <TipLabel hint="Everything also shows in Messages, whatever you pick here. Emails about your account (invites, registrations, receipts) always come.">
              How you hear from the club
            </TipLabel>
          </h2>
        </header>
        {error && !agreeing && <p className="error-text" role="alert">{error}</p>}
        <table className="home-table home-table-compact">
          <thead>
            <tr>
              <th rowSpan={2}>Person</th>
              {kinds.map(([kind, label, hint]) => <th key={kind} colSpan={2} className="prefs-kind"><TipLabel hint={hint}>{label}</TipLabel></th>)}
            </tr>
            <tr>
              {kinds.flatMap(([kind]) => ["Email", "Text"].map((way) => <th key={kind + way} className="prefs-way">{way}</th>))}
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p.key}>
                {person(p)}
                {kinds.flatMap(([kind]) => ["email", "sms"].map((way) => <td key={kind + way} className="prefs-way">{box(p, way, kind)}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {reminders && (
        <section className="home-needs home-list contact-prefs">
          <header>
            <h2>
              <TipLabel hint="Your teams' games, practices and events, and the club's events. The day before goes out at 5 PM club time. Anything without a start time is always the day before.">
                Reminders
              </TipLabel>
            </h2>
          </header>
          <table className="home-table home-table-compact">
            <thead>
              <tr>
                <th>Person</th>
                {REMIND_KINDS.map(([key, label]) => <th key={key}>{label}</th>)}
                <th>Send by</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.key}>
                  {person(p)}
                  {REMIND_KINDS.map(([key, label]) => <td key={key}>{pick(p, key, `${label.toLowerCase()} reminders`, REMIND_WHEN)}</td>)}
                  <td>{pick(p, "remind_by", "send reminders by", remindWays(p), !p.remind_by)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {agreeing ? <Modal title="Get texts" onClose={() => setAgreeing(null)}
          footer={
            <>
              {error ? <span className="error-text">{error}</span> : null}
              <button type="button" className="btn" onClick={() => setAgreeing(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={!agreed || !!busy}
                onClick={() => save(agreeing.person, {
                  sms_opt_in: true, agree: true, sms_updates: false, ...agreeing.change,
                })}>
                Turn on texts
              </button>
            </>
          }>
          <p>{data.consent_text}</p>
          <label className="checkbox">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            I agree to texts at {agreeing.person.phone}
          </label>
        </Modal> : null}
    </>
  );
}
