import { useEffect, useState } from "react";
import {
  WORKSPACES, api, atAdminLogin, clubPriceCents, clubRoles, currentEmail, exchangeCodeForTokens,
  isLoggedIn, logout, managerRoute, onTokenChange, signInProviders, startLogin, tokenExpiresAt,
  workspaceBySlug, workspaceHref,
} from "./common.js";
import Dashboard from "./components/Dashboard.jsx";
import { ImpersonationBanner } from "./components/DevImpersonation.jsx";
import Editor from "../../team-manager/club-operations/frontend/Editor.jsx";
import FamilyPortal from "../../team-manager/family-portal/frontend/FamilyPortal.jsx";
import MySponsorship from "../../team-manager/family-portal/frontend/MySponsorship.jsx";
import Scores from "../../team-manager/family-portal/frontend/Scores.jsx";
// Club Manager, from its own folder (club-manager/architecture.md, step 5).
import MyClubs from "../../club-manager/frontend/MyClubs.jsx";
// Platform Admin, from its own folder (platform-admin/architecture.md, step 5).
import Platform from "../../platform-admin/frontend/Platform.jsx";
import Give from "../../team-manager/family-portal/frontend/Give.jsx";
import JoinClub from "../../team-manager/family-portal/frontend/JoinClub.jsx";
import Unsubscribe from "../../team-manager/communications/frontend/Unsubscribe.jsx";

const UNSUBSCRIBE_ROUTE_RE = /^#\/unsubscribe\/([\w-]+)/;
const GIVE_ROUTE_RE = /^#\/club\/([\w-]+)\/(give|store|sponsor)(?:\/([\w-]+))?(?:\/([\w-]+))?/;
const CLUB_ROUTE_RE = /^#\/club\/([\w-]+)(\/register)?/;
const SITE_ROUTE_RE = /^#\/sites\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/;

// /login is shared by all club roles. /admin opens Platform. The hash
// preserves the intended destination through the provider callback.
// Other hash routes: #/sites/<site_id>/<role>/<action> (workspaces.js;
// family roles open the family portal), #/club/<site_id> (a site's Sign-in
// link; /register from a Registration block opens Registration, or the Join
// form for a new family). Hash routing needs no CloudFront SPA fallback.
function useHashRoute() {
  const [hash, setHash] = useState(() => {
    // On a hosted sign-in callback the hashchange event arrives after
    // authentication. Start on the intended screen to avoid flashing Home.
    const params = new URLSearchParams(window.location.search);
    if (params.has("code") || params.has("error") || params.has("error_description")) {
      return sessionStorage.getItem("return_hash") || window.location.hash || "#/";
    }
    return window.location.hash;
  });
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const manager = managerRoute(hash);
  if (manager) return manager;
  if (hash === "#/register") return { name: "register" };
  if (hash === "#/platform" || (!hash && atAdminLogin())) return { name: "platform" };
  const unsubscribe = hash.match(UNSUBSCRIBE_ROUTE_RE);
  if (unsubscribe) return { name: "unsubscribe", token: unsubscribe[1] };
  // Giving and the store: #/club/<id>/give[/donation|support|pay/<id>|paid/<id>],
  // #/club/<id>/store[/<item_id>], #/club/<id>/sponsor[/<level_id>].
  const give = hash.match(GIVE_ROUTE_RE);
  if (give) return { name: "give", siteId: give[1], mode: give[2], arg: give[3] || "", paymentId: give[4] || "" };
  const club = hash.match(CLUB_ROUTE_RE);
  if (club) return { name: "club", siteId: club[1], register: !!club[2] };
  const match = hash.match(SITE_ROUTE_RE);
  return match
    ? { name: "editor", siteId: match[1], workspace: match[2] || "", action: match[3] || "" }
    : { name: "dashboard" };
}

// A club website's "Sign in" link: open the person's first role there (see
// clubRoles; `register`: a parent goes to Registration), or, for an email
// the club doesn't have, the Join form (a disabled email, or a family with
// sign-in off, is told to ask the club).
function ClubLink({ siteId, email, register }) {
  const [missing, setMissing] = useState(null); // the join info, once known
  const [error, setError] = useState("");
  useEffect(() => {
    api.listSites().then(
      async (clubs) => {
        const club = clubs.find((c) => c.site_id === siteId);
        const roles = clubRoles(club);
        if (!roles.length) {
          try {
            setMissing(await api.getJoinInfo(siteId));
          } catch {
            setMissing({ open: false });
          }
          return;
        }
        const parent = register && roles.includes("parent");
        window.location.replace(parent ? workspaceHref(siteId, "parent", "registration") : workspaceHref(siteId, roles[0]));
      },
      (e) => setError(e.message)
    );
  }, [siteId, register]);
  if (!missing && !error) return <div className="centered-page">Opening your club…</div>;
  if (missing?.open) return <JoinClub siteId={siteId} email={email} club={missing} />;
  return (
    <div className="centered-page">
      <div className="login-card club-missing">
        <h1>Not linked yet</h1>
        {error ? (
          <p className="error-text">{error}</p>
        ) : (
          <p>
            {missing?.in_family
              ? <>You're signed in as <strong>{email}</strong>. Your family's sign-in at this club is turned off: ask the club to turn it back on.</>
              : <>You're signed in as <strong>{email}</strong>, which {missing?.club || "this club"} doesn't have on file. Parents: ask the
                club to add this email to your family. Then sign in again.</>}
          </p>
        )}
        <a className="btn" href="#/">
          Your clubs
        </a>
        <button type="button" className="btn btn-ghost" onClick={logout}>
          Sign out
        </button>
      </div>
    </div>
  );
}

// A club link may set a destination, but never asks the user to pick a role.
function SignIn({ route, error }) {
  const providers = signInProviders();
  const platform = route.name === "platform";
  const registering = route.name === "register" || (route.name === "manager" && route.step === "buy");
  let prompt = "Club managers, staff, players and families all sign in here. Use the email associated with your club.";
  if (platform) prompt = "Use your Platform Admin email to access Team Manager.";
  else if (registering) prompt = "Sign in or create an account to set up your club.";
  else if (route.name === "give") prompt = "Sign in to continue. We’ll send your receipt to this email.";
  else if (route.name === "club") prompt = "Use the email your club has on file, or create an account to join.";

  return (
    <main className="centered-page">
      <div className="login-card sign-in">
        <a className="tm-brand" href="/"><span className="logo-mark small" aria-hidden="true" />Team Manager</a>
        <h1>{platform ? "Platform Admin sign-in" : "Sign in"}</h1>
        <p>{prompt}</p>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button type="button" className="btn btn-primary btn-lg" onClick={() => startLogin()}>
          Continue with email
        </button>
        {providers.map(({ key, name }) => (
          <button type="button" key={key} className="btn btn-lg" onClick={() => startLogin(key)}>Continue with {name}</button>
        ))}
        {!platform && <p className="small">New here? Continue with email, then choose Sign up and verify your address.</p>}
        {platform || registering ? (
          <div className="sign-in-switch"><a href="/login">Back to sign-in</a></div>
        ) : route.name === "dashboard" && (
          <div className="sign-in-switch">
            <a href="#/register">{clubPriceCents() ? "Buy a club" : "Register a new club"}</a>
          </div>
        )}
      </div>
    </main>
  );
}

export default function App() {
  const [auth, setAuth] = useState(() => {
    if (new URLSearchParams(window.location.search).get("code")) return "pending";
    return isLoggedIn() ? "in" : "out";
  });
  const [authError, setAuthError] = useState("");
  const route = useHashRoute();

  // Sign-in comes back to the root URL with ?code=... (and a provider's ?state=).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const error = params.get("error_description") || params.get("error");
    if (!code && !error) return;
    const destination = sessionStorage.getItem("return_hash") || window.location.hash || "#/";
    window.history.replaceState(null, "", window.location.pathname + destination);
    if (error) {
      sessionStorage.removeItem("return_hash");
      setAuth("out");
      setAuthError(params.get("error") === "access_denied" ? "Sign-in was cancelled." : error);
      return;
    }
    exchangeCodeForTokens(code, params.get("state"))
      .then(() => setAuth("in"))
      .catch((e) => {
        setAuthError(e.message);
        setAuth("out");
      });
  }, []);

  // Keep deep links through sign-in and leave /login once authenticated.
  useEffect(() => {
    if (route.name === "unsubscribe" || auth === "pending") return;
    const { pathname, hash, search } = window.location;
    if (auth === "out") {
      const target = route.name === "platform" ? "/admin" : "/login";
      const suffix = route.name === "platform" || route.name === "dashboard" ? "" : hash;
      window.history.replaceState(null, "", target + search + suffix);
    } else if (atAdminLogin() && !hash) {
      window.history.replaceState(null, "", "/admin");
    } else if (pathname !== "/") {
      window.history.replaceState(null, "", "/" + (hash || "#/"));
    }
  }, [auth, route.name]);

  // Tabs share the sign-in: follow another tab's sign-in, sign-out, or
  // account switch.
  useEffect(() => onTokenChange(() => window.location.reload()), []);

  // The editor never reloads, so end the session the moment the token
  // expires instead of waiting for the next API call to fail.
  useEffect(() => {
    const id = auth === "in" ? setTimeout(logout, Math.max(0, tokenExpiresAt() - Date.now())) : null;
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

  // An email's unsubscribe link works without signing in.
  if (route.name === "unsubscribe") return <Unsubscribe token={route.token} />;

  if (auth === "pending") return <div className="centered-page">Signing in…</div>;

  if (auth === "out") {
    return <SignIn route={route} error={authError} />;
  }

  let screen;
  if (route.name === "platform") {
    screen = <Platform email={currentEmail()} />;
  } else if (route.name === "manager") {
    screen = <MyClubs step={route.step} purchaseId={route.purchaseId} email={currentEmail()} />;
  } else if (route.name === "give") {
    screen = <Give key={route.siteId} siteId={route.siteId} mode={route.mode} arg={route.arg} paymentId={route.paymentId} />;
  } else if (route.name === "club") {
    screen = <ClubLink siteId={route.siteId} email={currentEmail()} register={route.register} />;
  } else if (route.name === "editor" && WORKSPACES[workspaceBySlug(route.workspace)]?.sponsor) {
    screen = <MySponsorship key={route.siteId} siteId={route.siteId} />;
  } else if (route.name === "editor" && WORKSPACES[workspaceBySlug(route.workspace)]?.scores) {
    screen = <Scores key={route.siteId} siteId={route.siteId} />;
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
      {import.meta.env.DEV ? <ImpersonationBanner /> : null}
      {screen}
    </>
  );
}
