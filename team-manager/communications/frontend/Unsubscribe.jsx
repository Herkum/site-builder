// COPY of frontend/src/components/Unsubscribe.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";

// An email's unsubscribe link (#/unsubscribe/<token>): works without
// signing in (CAN-SPAM). The button, not the link, unsubscribes, so mail
// scanners that open links don't unsubscribe anyone. Account emails
// (invites, registrations, receipts) still come.
export default function Unsubscribe({ token }) {
  const [state, setState] = useState({ done: null, error: "", busy: false });

  async function unsubscribe() {
    setState({ done: null, error: "", busy: true });
    try {
      const response = await fetch(`${window.APP_CONFIG.apiBase}/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "That didn't work. Try again.");
      setState({ done: data, error: "", busy: false });
    } catch (e) {
      setState({ done: null, error: e.message, busy: false });
    }
  }

  return (
    <div className="centered-page">
      <div className="login-card">
        <h1>Unsubscribe</h1>
        {state.done ? (
          <p>
            <strong>{state.done.email}</strong> won't get club update emails from {state.done.club || "this club"} any more. Emails about your
            account, registrations and payments still come. You can turn updates back on in My Family.
          </p>
        ) : (
          <>
            <p>Stop club update emails to this address? Emails about your account, registrations and payments still come.</p>
            {state.error ? <p className="error-text">{state.error}</p> : null}
            <button type="button" className="btn btn-primary" disabled={state.busy} onClick={unsubscribe}>
              {state.busy ? "Unsubscribing…" : "Unsubscribe"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
