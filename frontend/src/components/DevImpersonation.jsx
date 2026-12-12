import { useEffect, useState } from "react";
import { currentEmail, impersonatorToken, isImpersonating, startImpersonating, stopImpersonating } from "../auth.js";
import { WORKSPACES } from "../workspaces.js";

// Local-dev impersonation (dev/impersonation.js). Only rendered under
// `npm run dev` (import.meta.env.DEV), and the dev server only answers
// DEV_IMPERSONATORS, so production builds have neither.

async function devFetch(path, options = {}) {
  const response = await fetch(`/__dev${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${impersonatorToken()}`, "Content-Type": "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || `Request failed (${response.status})`), { status: response.status });
  return data;
}

// Start over on the home screen as whoever the session is now.
function restart() {
  window.location.hash = "#/";
  window.location.reload();
}

// "Rowdy Bulldogs: Admin, Parent; Other Club: Coach", or "no roles".
function rolesLabel(clubs) {
  if (!clubs.length) return "no roles";
  return clubs.map((c) => `${c.club}: ${c.roles.map((r) => WORKSPACES[r]?.label || r).join(", ")}`).join("; ");
}

// Home page: pick an account to switch to. Hidden unless the dev server
// says you're an impersonator. The last option makes an @example.com test
// account (e.g. one of a club's made-up parents).
const NEW_TEST = "__new__";

export function ImpersonationPanel() {
  const [accounts, setAccounts] = useState(null);
  const [picked, setPicked] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    devFetch("/accounts").then(setAccounts, () => setAccounts(null));
  }, []);

  if (!accounts) return null;
  const me = currentEmail()?.toLowerCase();
  const others = accounts.filter((a) => a.email !== me);
  const email = picked === NEW_TEST ? testEmail.trim().toLowerCase() : picked;
  const valid = picked === NEW_TEST ? /^[^@\s]+@example\.com$/.test(email) : !!email;

  async function switchTo() {
    setBusy(true);
    setError("");
    try {
      startImpersonating(await devFetch("/impersonate", { method: "POST", body: JSON.stringify({ email }) }));
      restart();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <section className="dev-impersonation">
      <div>
        <strong>Switch account</strong> <span className="pill">Local dev</span>
        <p className="muted small">Use the app as another account: the API sees exactly that person.</p>
      </div>
      <form
        className="dev-impersonation-form"
        onSubmit={(e) => {
          e.preventDefault();
          switchTo();
        }}
      >
        <select value={picked} aria-label="Account" onChange={(e) => setPicked(e.target.value)}>
          <option value="">{others.length ? `Choose an account (${others.length})` : "No other accounts yet"}</option>
          {others.map((a) => (
            <option key={a.email} value={a.email} disabled={!a.enabled}>
              {`${a.email} — ${rolesLabel(a.clubs)}${!a.enabled ? " (disabled)" : a.status !== "CONFIRMED" ? ` (${a.status.toLowerCase().replace(/_/g, " ")})` : ""}`}
            </option>
          ))}
          <option value={NEW_TEST}>New @example.com test account…</option>
        </select>
        {picked === NEW_TEST && (
          <input value={testEmail} placeholder="parent@example.com" aria-label="Test account email" onChange={(e) => setTestEmail(e.target.value)} />
        )}
        <button className="btn btn-primary" disabled={busy || !valid}>
          {busy ? "Switching…" : picked === NEW_TEST ? "Create and switch" : "Switch"}
        </button>
      </form>
      {error && <p className="error-text">{error}</p>}
    </section>
  );
}

// Every screen, while impersonating: who you are now, and the way back.
export function ImpersonationBanner() {
  if (!isImpersonating()) return null;
  return (
    <div className="dev-impersonation-banner" role="status">
      Viewing as <strong>{currentEmail()}</strong> (local dev impersonation)
      <button
        className="btn btn-sm"
        onClick={() => {
          stopImpersonating();
          restart();
        }}
      >
        Switch back
      </button>
    </div>
  );
}
