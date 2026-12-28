import { useEffect, useState } from "react";
import {
  MY_CLUBS, WORKSPACES, api, atAdminLogin, clubPriceCents, clubRoles, currentEmail, exchangeCodeForTokens,
  isLoggedIn, logout, managerRoute, onTokenChange, priceLabel, signInProviders, startLogin, tokenExpiresAt,
  workspaceBySlug, workspaceHref,
} from "./common.js";
import Dashboard from "./components/Dashboard.jsx";
import { ImpersonationBanner } from "./components/DevImpersonation.jsx";
import Editor from "./components/Editor.jsx";
import FamilyPortal from "./components/FamilyPortal.jsx";
import MySponsorship from "./components/MySponsorship.jsx";
import Scores from "./components/Scores.jsx";
import MyClubs from "./components/MyClubs.jsx";
import Platform from "./components/Platform.jsx";
import Give from "./components/Give.jsx";
import JoinClub from "./components/JoinClub.jsx";
import Unsubscribe from "./components/Unsubscribe.jsx";

const UNSUBSCRIBE_ROUTE_RE = /^#\/unsubscribe\/([\w-]+)/;
const GIVE_ROUTE_RE = /^#\/club\/([\w-]+)\/(give|store|sponsor)(?:\/([\w-]+))?(?:\/([\w-]+))?/;
const CLUB_ROUTE_RE = /^#\/club\/([\w-]+)(\/register)?/;
const SITE_ROUTE_RE = /^#\/sites\/([\w-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/;

// #/ and #/members start member sign-in. #/register starts new-club
// registration; with a price set (buying.js) it's #/manager/buy. #/manager
// signs a Club Manager in: buy a club, pay for theirs. #/platform (and the
// path /admin/login, e.g. https://team-manager.us/admin/login) signs a
// Platform Admin in, and is where they land.
// All use the same sign-in and need the same verified email.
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
      return sessionStorage.getItem("return_hash") || window.location.hash;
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
  // /admin/login (no #/...): the Platform Admin sign-in, same as #/platform.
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

function SignIn({ registering, joining, giving, platform, manager, error }) {
  const providers = signInProviders();
  const price = clubPriceCents() > 0 && priceLabel(clubPriceCents());
  return (
    <main className="centered-page">
      <div className="login-card sign-in">
        <div className="logo-mark" aria-hidden="true" />
        <h1>{registering ? "Register a new club" : giving ? "Sign in to continue" : platform ? "Platform Admin sign-in" : manager ? "Club Manager sign-in" : "Club member sign-in"}</h1>
        <p>
          {registering
            ? "Sign in or create an account to set up your club website. You’ll be the club’s first administrator."
            : joining
              ? "Sign in, or create an account if you're new to the club, to register your children."
              : giving
                ? "Sign in, or create a free account with your email, to give or order. Your receipt goes to that email."
                : platform
                  ? "For the people who run Site Builder. Use your Platform Admin email."
                  : manager
                    ? `Buy a club${price ? ` (${price} a year)` : ""}, or pay for the ones you manage.`
                    : "Use the email your club has on file for you as a player, parent, coach or staff member."}
        </p>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button type="button" className="btn btn-primary btn-lg" onClick={() => startLogin()}>
          {providers.length ? "Continue with email" : registering ? "Continue to registration" : platform || manager ? "Sign in" : "Sign in to your club"}
        </button>
        {providers.map(({ key, name }) => (
          <button type="button" key={key} className="btn btn-lg" onClick={() => startLogin(key)}>Continue with {name}</button>
        ))}
        <p className="small">First time here{providers.length > 0 && " with your email"}? Choose Sign up on the next screen and verify your email.</p>
        <div className="sign-in-switch">
          {registering ? (
            <a href="#/members">Already part of a club? Sign in as a member</a>
          ) : platform || manager ? (
            <a href="#/members">Club member sign-in</a>
          ) : (
            <>
              {price ? <a href={`${MY_CLUBS}/buy`}>Buy a club</a> : <a href="#/register">Register a new club</a>}
              {price && !joining && !giving && <a className="small" href={MY_CLUBS}>Club Manager sign-in</a>}
              {!joining && !giving && <a className="small" href="#/platform">Platform Admin sign-in</a>}
            </>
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

  // Sign-in comes back to the root URL with ?code=... (and a provider's ?state=).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const error = params.get("error_description") || params.get("error");
    if (!code && !error) return;
    const destination = sessionStorage.getItem("return_hash") || window.location.hash;
    window.history.replaceState(null, "", window.location.pathname + destination);
    if (error) {
      sessionStorage.removeItem("return_hash");
      setAuthError(params.get("error") === "access_denied" ? "Sign-in was cancelled." : error);
      return;
    }
    setAuth("pending");
    exchangeCodeForTokens(code, params.get("state"))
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

  // An email's unsubscribe link works without signing in.
  if (route.name === "unsubscribe") return <Unsubscribe token={route.token} />;

  if (auth === "pending") return <div className="centered-page">Signing in…</div>;

  if (auth === "out") {
    return <SignIn registering={route.name === "register"} joining={route.name === "club" && route.register}
      giving={route.name === "give"} platform={route.name === "platform"} manager={route.name === "manager"} error={authError} />;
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
