import { useEffect, useState } from "react";
import { currentEmail, impersonatorToken, isImpersonating, startImpersonating, stopImpersonating } from "../auth.js";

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

// Home page: pick an account to switch to. Hidden unless the dev server
// says you're an impersonator.
export function ImpersonationPanel() {
  const [accounts, setAccounts] = useState(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    devFetch("/accounts").then(setAccounts, () => setAccounts(null));
  }, []);

  if (!accounts) return null;
  const typed = email.trim().toLowerCase();
  const known = accounts.some((a) => a.email === typed);

  async function switchTo() {
    setBusy(true);
    setError("");
    try {
      startImpersonating(await devFetch("/impersonate", { method: "POST", body: JSON.stringify({ email: typed }) }));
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
        <p className="muted small">
          Use the app as another account: the API sees exactly that person. Type to search {accounts.length} accounts, or
          an @example.com address to create a test account.
        </p>
      </div>
      <form
        className="dev-impersonation-form"
        onSubmit={(e) => {
          e.preventDefault();
          switchTo();
        }}
      >
        <input
          list="dev-accounts"
          value={email}
          placeholder="name@example.com"
          aria-label="Account email"
          onChange={(e) => setEmail(e.target.value)}
        />
        <datalist id="dev-accounts">
          {accounts
            .filter((a) => a.email !== currentEmail()?.toLowerCase())
            .map((a) => (
              <option key={a.email} value={a.email}>
                {a.enabled ? a.status : "disabled"}
              </option>
            ))}
        </datalist>
        <button className="btn btn-primary" disabled={busy || !typed}>
          {busy ? "Switching…" : known || !typed.endsWith("@example.com") ? "Switch" : "Create and switch"}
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
