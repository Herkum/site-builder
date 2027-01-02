// COPY of frontend/src/components/Platform.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useCallback, useEffect, useState } from "react";
import { ACTIONS, WORKSPACES, api, logout } from "../../frontend/src/common.js";
import { BandTabs, ScreenBar } from "../../frontend/src/components/ui.js";
import Bundles from "./Bundles.jsx";
import Codes from "./Codes.jsx";
import Log from "./Log.jsx";
import Management from "./Management.jsx";
import Prices from "./Prices.jsx";

// Platform admins (Terraform `platform_admins`; the sites Lambda's
// /platform routes): pending tasks, organizations and their clubs, and what
// they bought (Management), and what clubs can buy (Bundles, Default prices,
// which also price the extra items clubs add, Discount codes). A file each in
// platform/. No Purchases tab (since 2026-12-31): Management opens purchases.
// Log: what Platform Admins did and every email the platform sent.
const ICONS = { clubs: "home", plans: "layout", prices: "sliders", codes: "tag", platform_log: "clock" };
const SEARCH = { clubs: "Club, organization, address or person", plans: "Bundle", codes: "Code, email or note", platform_log: "Club, person, subject or reason" };

function NotPlatformAdmin({ email }) {
  return (
    <div className="centered-page">
      <div className="login-card club-missing">
        <h1>Not a Platform Admin</h1>
        <p>You're signed in as <strong>{email}</strong>, which isn't a Platform Admin's email. Sign out to use another one.</p>
        <a className="btn" href="#/">Your clubs</a>
        <button type="button" className="btn btn-ghost" onClick={logout}>Sign out</button>
      </div>
    </div>
  );
}

export default function Platform({ email }) {
  const [clubs, setClubs] = useState(null);
  const [entities, setEntities] = useState([]);
  const [kinds, setKinds] = useState({});
  const [buying, setBuying] = useState(0); // purchases waiting for approval: Management's badge
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(""); // the club being changed
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState("clubs");

  const reload = useCallback(() => api.getPlatformClubs().then((d) => {
    setClubs(d.clubs);
    setEntities(d.entities || []);
    setKinds(d.entity_kinds || {});
    setBuying(d.purchases_waiting || 0);
  }, (e) => (e.message === "not found" ? setDenied(true) : setError(e.message))), []);
  useEffect(() => {
    void reload();
    const refresh = () => { void reload(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [reload]);

  // One change to a club; true once it's saved.
  async function act(club, body) {
    setBusy(club.site_id);
    setError("");
    try {
      const saved = await api.platformAction(club.site_id, body);
      setClubs((all) => all.map((c) => (c.site_id === saved.site_id ? saved : c)));
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy("");
    }
  }
  const go = (next) => {
    setTab(next);
    setFilter("");
    setError("");
  };

  if (denied) return <NotPlatformAdmin email={email} />;
  const words = filter.trim().toLowerCase();
  const search = <input type="search" value={filter} placeholder={SEARCH[tab]} aria-label="Search" onChange={(e) => setFilter(e.target.value)} />;
  const shared = {
    compact: true,
    canAdd: false,
    canEdit: () => false,
    canDelete: () => false,
    toolbar: <div className="list-filters">{search}</div>,
  };
  // New purchases can predate both the club and its organization.
  const band = (note) => ({
    site: {},
    note,
    below: (
      <BandTabs label="Platform" value={tab} onChange={go}
        tabs={WORKSPACES.platform_admin.actions.map((a) => [a, ACTIONS[a].label, ICONS[a], a === "clubs" && buying ? buying : null])} />
    ),
    notice: error ? <p className="error-text" role="alert">{error}</p> : null,
  });
  const common = { shared, search, band, words, setError };
  return (
    <div className="dashboard">
      <ScreenBar name="Platform" role={WORKSPACES.platform_admin.label} />
      <main className="club-section platform">
        {clubs ? null : <p className={error ? "error-text" : "muted"} role={error ? "alert" : undefined}>{error || "Loading…"}</p>}
        {clubs && tab === "clubs" ? (
          <Management {...common} me={email} clubs={clubs} entities={entities} kinds={kinds} setEntities={setEntities} act={act} busy={busy} error={error} reload={reload} />
        ) : null}
        {clubs && tab === "plans" ? <Bundles {...common} goPrices={() => go("prices")} /> : null}
        {clubs && tab === "prices" ? <Prices {...common} error={error} /> : null}
        {clubs && tab === "codes" ? <Codes {...common} /> : null}
        {clubs && tab === "platform_log" ? <Log {...common} /> : null}
      </main>
    </div>
  );
}
