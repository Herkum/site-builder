import { useEffect, useState } from "react";
import { currentEmail, exchangeCodeForTokens, isLoggedIn, logout, startLogin, tokenExpiresAt } from "./auth.js";
import Dashboard from "./components/Dashboard.jsx";
import Editor from "./components/Editor.jsx";

// Hash routes: #/ (home: your clubs, roles, and their actions) and
// #/sites/<site_id>/<role>/<action> (one role's screens for a club, opened
// at an action; see workspaces.js). Hash routing means CloudFront never needs an SPA fallback
// to index.html.
function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const match = hash.match(/^#\/sites\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/);
  return match
    ? { name: "editor", siteId: match[1], workspace: match[2] || "", action: match[3] || "" }
    : { name: "dashboard" };
}

export default function App() {
  const [auth, setAuth] = useState(() => (isLoggedIn() ? "in" : "out"));
  const [authError, setAuthError] = useState("");
  const route = useHashRoute();

  // Cognito redirects back to the root URL with ?code=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const error = params.get("error_description") || params.get("error");
    if (!code && !error) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    if (error) {
      setAuthError(error);
      return;
    }
    setAuth("pending");
    exchangeCodeForTokens(code)
      .then(() => setAuth("in"))
      .catch((e) => {
        setAuthError(e.message);
        setAuth("out");
      });
  }, []);

  // The editor never reloads, so end the session the moment the token
  // expires instead of waiting for the next API call to fail.
  useEffect(() => {
    if (auth !== "in") return;
    const id = setTimeout(logout, Math.max(0, tokenExpiresAt() - Date.now()));
    return () => clearTimeout(id);
  }, [auth]);

  if (!window.APP_CONFIG) {
    return (
      <div className="centered-page">
        <div className="login-card">
          <h1>Missing config.js</h1>
          <p>Create frontend/public/config.js for local development - see docs/aws-and-deploy.md.</p>
        </div>
      </div>
    );
  }

  if (auth === "pending") return <div className="centered-page">Signing in…</div>;

  if (auth === "out") {
    return (
      <div className="centered-page">
        <div className="login-card">
          <div className="logo-mark" aria-hidden="true" />
          <h1>Site Builder</h1>
          <p>Build and publish websites from blocks - no code needed.</p>
          {authError && <p className="error-text">{authError}</p>}
          <button className="btn btn-primary btn-lg" onClick={startLogin}>
            Sign in or create an account
          </button>
        </div>
      </div>
    );
  }

  return route.name === "editor" ? (
    // Changing action within a role is a section switch, not a reload.
    <Editor key={`${route.siteId}/${route.workspace}`} siteId={route.siteId} workspace={route.workspace} action={route.action} />
  ) : (
    <Dashboard email={currentEmail()} />
  );
}
