import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

// Email and text choices (contacts Lambda, ContactPrefs). Each adult manages
// their own; the family's original parent also the children's (agreeing to
// texts for a child's phone) and contacts who don't sign in. Account emails
// (invites, registrations, receipts) always go; "club updates" are the
// optional ones. STOP from a phone turns texts off for every club.
export default function ContactPreferences({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [agreeing, setAgreeing] = useState(null); // person being asked to agree to texts
  const [agreed, setAgreed] = useState(false);

  const load = useCallback(() => api.getMyPreferences(siteId).then(setData, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  async function save(person, change) {
    setBusy(person.key);
    setError("");
    try {
      const saved = await api.updateMyPreferences(siteId, { key: person.key, ...change });
      setData((d) => ({ ...d, people: d.people.map((p) => (p.key === saved.key ? saved : p)) }));
      setAgreeing(null);
      setAgreed(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  if (!data) return error ? <p className="error-text">{error}</p> : null;
  return (
    <section className="contact-prefs">
      <h2>Email and text messages</h2>
      <p className="muted small">
        Emails about your account (invites, registrations, receipts) always come. You choose club updates and texts.
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <table className="record-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Club update emails</th>
            <th>Text messages</th>
          </tr>
        </thead>
        <tbody>
          {data.people.map((p) => {
            const key = p.key;
            return (
              <tr key={key}>
                <td>
                  <strong>{p.name}</strong>
                  {p.me && <span className="muted"> (you)</span>}
                  {p.child && <span className="muted"> (your child)</span>}
                  <div className="muted small">{[p.email, p.phone].filter(Boolean).join(" · ") || "No email or phone"}</div>
                </td>
                <td>
                  {p.email ? (
                    <label className="check-row">
                      <input type="checkbox" checked={!p.email_opt_out} disabled={busy === key || !p.may_manage} onChange={(e) => save(p, { email_opt_out: !e.target.checked })} />
                      {p.email_opt_out ? "Off" : "On"}
                    </label>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  {!p.phone ? (
                    <span className="muted small">Add a US mobile number</span>
                  ) : p.sms_opt_in && !p.sms_stopped ? (
                    <>
                      <span className="pill pill-live">On</span>{" "}
                      {p.may_manage && (
                        <button className="btn btn-sm" disabled={busy === key} onClick={() => save(p, { sms_opt_in: false })}>
                          Turn off
                        </button>
                      )}
                      {p.sms_consent?.at && <div className="muted small">Agreed {new Date(p.sms_consent.at).toLocaleDateString()}</div>}
                    </>
                  ) : p.sms_stopped ? (
                    <span className="muted small">This phone replied STOP. Text START to the club's number to get texts again.</span>
                  ) : p.may_agree ? (
                    <button className="btn btn-sm" onClick={() => setAgreeing(p)}>
                      Get texts
                    </button>
                  ) : (
                    <span className="muted small">Off · {p.may_manage ? "the club can record written consent" : `${p.name} manages their own`}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {agreeing && (
        <div className="reg-waiver">
          <p className="reg-waiver-text">{data.consent_text}</p>
          <label className="check-row">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            I agree to texts at {agreeing.phone}
          </label>
          <div className="heading-actions">
            <button className="btn" onClick={() => setAgreeing(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={!agreed || busy} onClick={() => save(agreeing, { sms_opt_in: true, agree: true })}>
              Turn on texts
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
