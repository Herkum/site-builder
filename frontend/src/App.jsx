import { useEffect, useState } from "react";
import { currentEmail, exchangeCodeForTokens, isLoggedIn, logout, onTokenChange, startLogin, tokenExpiresAt } from "./auth.js";
import { api } from "./api.js";
import Dashboard from "./components/Dashboard.jsx";
import { ImpersonationBanner } from "./components/DevImpersonation.jsx";
import Editor from "./components/Editor.jsx";
import FamilyPortal from "./components/FamilyPortal.jsx";
import { WORKSPACES, clubRoles, workspaceBySlug, workspaceHref } from "./workspaces.js";

// #/ and #/members start member sign-in. #/register starts new-club
// registration. Both use Cognito and require the same verified email.
// Other hash routes: #/sites/<site_id>/<role>/<action> (workspaces.js;
// family roles open the family portal), #/club/<site_id> (a site's Sign-in
// link). Hash routing needs no CloudFront SPA fallback.
function useHashRoute() {
  const [hash, setHash] = useState(() => {
    // On a hosted sign-in callback the hashchange event arrives after
    // authentication. Start on the intended screen to avoid flashing Home.
    const params = new URLSearchParams(window.location.search);
    if (params.has("code") || params.has("error") || params.has("error_description")) {
      return sessionStorage.getItem("return_hash") || window.location.hash;
    }
    return window.location.hash;
  });
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  if (hash === "#/register") return { name: "register" };
  const club = hash.match(/^#\/club\/([\w-]+)/);
  if (club) return { name: "club", siteId: club[1] };
  const match = hash.match(/^#\/sites\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/);
  return match
    ? { name: "editor", siteId: match[1], workspace: match[2] || "", action: match[3] || "" }
    : { name: "dashboard" };
}

// A club website's "Sign in" link: open the person's first role there (see
// clubRoles), or say the club doesn't know their email.
function ClubLink({ siteId, email }) {
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api.listSites().then(
      (clubs) => {
        const club = clubs.find((c) => c.site_id === siteId);
        const roles = clubRoles(club);
        if (!roles.length) return setMissing(true);
        window.location.replace(workspaceHref(siteId, roles[0]));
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

function SignIn({ registering, error }) {
  return (
    <main className="centered-page">
      <div className="login-card sign-in">
        <div className="logo-mark" aria-hidden="true" />
        <h1>{registering ? "Register a new club" : "Club member sign-in"}</h1>
        <p>
          {registering
            ? "Sign in or create an account to set up your club website. You’ll be the club’s first administrator."
            : "Use the email your club has on file for you as a player, parent, coach or staff member."}
        </p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-lg" onClick={startLogin}>
          {registering ? "Continue to registration" : "Sign in to your club"}
        </button>
        <p className="small">First time here? Choose Sign up on the next screen and verify your email.</p>
        <div className="sign-in-switch">
          {registering ? (
            <a href="#/members">Already part of a club? Sign in as a member</a>
          ) : (
            <a href="#/register">Register a new club</a>
          )}
        </div>
      </div>
    </main>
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
    const destination = sessionStorage.getItem("return_hash") || window.location.hash;
    window.history.replaceState(null, "", window.location.pathname + destination);
    if (error) {
      sessionStorage.removeItem("return_hash");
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

  // Tabs share the sign-in: follow another tab's sign-in, sign-out, or
  // account switch.
  useEffect(() => onTokenChange(() => window.location.reload()), []);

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
          <p>Create frontend/public/config.js for local development - see "Local dev" in frontend/CLAUDE.md.</p>
        </div>
      </div>
    );
  }

  if (auth === "pending") return <div className="centered-page">Signing in…</div>;

  if (auth === "out") {
    return <SignIn registering={route.name === "register"} error={authError} />;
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
    screen = <Dashboard email={currentEmail()} registering={route.name === "register"} />;
  }
  return (
    <>
      {import.meta.env.DEV && <ImpersonationBanner />}
      {screen}
    </>
  );
}
