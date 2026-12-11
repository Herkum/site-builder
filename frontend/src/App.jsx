import { useEffect, useState } from "react";
import { currentEmail, exchangeCodeForTokens, isLoggedIn, logout, startLogin, tokenExpiresAt } from "./auth.js";
import { api } from "./api.js";
import Dashboard from "./components/Dashboard.jsx";
import { ImpersonationBanner } from "./components/DevImpersonation.jsx";
import Editor from "./components/Editor.jsx";
import FamilyPortal from "./components/FamilyPortal.jsx";
import { WORKSPACES, clubRoles, workspaceBySlug, workspaceHref } from "./workspaces.js";

// Hash routes: #/ (home: your clubs, roles, and their actions),
// #/sites/<site_id>/<role>/<action> (one role's screens for a club, opened
// at an action; see workspaces.js; family roles open the family portal),
// and #/club/<site_id> (a club website's "Sign in" link: opens your role
// there). Hash routing means CloudFront never needs an SPA fallback
// to index.html.
function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const club = hash.match(/^#\/club\/([\w-]+)/);
  if (club) return { name: "club", siteId: club[1] };
  const match = hash.match(/^#\/sites\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/);
  return match
    ? { name: "editor", siteId: match[1], workspace: match[2] || "", action: match[3] || "" }
    : { name: "dashboard" };
}

// A club website's "Sign in" link: open the role this person last used
// there (or their first), or say the club doesn't know their email.
function ClubLink({ siteId, email }) {
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api.listSites().then(
      (clubs) => {
        const club = clubs.find((c) => c.site_id === siteId);
        const roles = clubRoles(club);
        if (!roles.length) return setMissing(true);
        let remembered = "";
        try {
          remembered = localStorage.getItem(`role:${siteId}`) || "";
        } catch {
          // Private browsing.
        }
        window.location.replace(workspaceHref(siteId, roles.includes(remembered) ? remembered : roles[0]));
      },
      (e) => setError(e.message)
    );
  }, [siteId]);
  if (!missing && !error) return <div className="centered-page">Opening your club…</div>;
  return (
    <div className="centered-page">
      <div className="login-card club-missing">
        <h1>Not linked yet</h1>
        {error ? (
          <p className="error-text">{error}</p>
        ) : (
          <p>
            You're signed in as <strong>{email}</strong>, which this club doesn't have on file. Parents: ask the club to
            add this email as a parent or guardian on your child's player record. Then sign in again.
          </p>
        )}
        <a className="btn" href="#/">
          Your clubs
        </a>
        <button className="btn btn-ghost" onClick={logout}>
          Sign out
        </button>
      </div>
    </div>
  );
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

  let screen;
  if (route.name === "club") {
    screen = <ClubLink siteId={route.siteId} email={currentEmail()} />;
  } else if (route.name === "editor" && WORKSPACES[workspaceBySlug(route.workspace)]?.family) {
    screen = <FamilyPortal key={`${route.siteId}/${route.workspace}`} siteId={route.siteId} workspace={route.workspace} action={route.action} />;
  } else if (route.name === "editor") {
    // Changing action within a role is a section switch, not a reload.
    screen = <Editor key={`${route.siteId}/${route.workspace}`} siteId={route.siteId} workspace={route.workspace} action={route.action} />;
  } else {
    screen = <Dashboard email={currentEmail()} />;
  }
  return (
    <>
      {import.meta.env.DEV && <ImpersonationBanner />}
      {screen}
    </>
  );
}
