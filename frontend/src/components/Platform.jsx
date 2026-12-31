import { useCallback, useEffect, useState } from "react";
import { ACTIONS, WORKSPACES, api, logout } from "../common.js";
import { BandTabs, ScreenBar } from "./ui.js";
import Bundles from "./platform/Bundles.jsx";
import Codes from "./platform/Codes.jsx";
import Management from "./platform/Management.jsx";
import Prices from "./platform/Prices.jsx";
import Purchases from "./platform/Purchases.jsx";

// Platform admins (Terraform `platform_admins`; the sites Lambda's
// /platform routes): organizations and their clubs (Management), what clubs
// bought (Purchases), and what they can buy (Bundles, Default prices, which
// also price the extra items clubs add, Discount codes). A file each in platform/.
const ICONS = { clubs: "home", purchases: "card", plans: "layout", prices: "sliders", codes: "tag" };
const SEARCH = { clubs: "Club, organization, address or person", purchases: "Club, buyer or bundle", plans: "Bundle", codes: "Code, email or note" };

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
  const [buying, setBuying] = useState(0); // purchases waiting for approval
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(""); // the club being changed
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState("clubs");
  const [org, setOrg] = useState(null); // Purchases for one organization: {name, sites, emails}

  const reload = useCallback(() => api.getPlatformClubs().then((d) => {
    setClubs(d.clubs);
    setEntities(d.entities || []);
    setKinds(d.entity_kinds || {});
    setBuying(d.purchases_waiting || 0);
  }, (e) => (e.message === "not found" ? setDenied(true) : setError(e.message))), []);
  useEffect(() => {
    void reload();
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
  const go = (next, forOrg = null) => {
    setTab(next);
    setOrg(forOrg);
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
  // The band over each tab: its note and the tabs. Purchases opens from a
  // button in Management, so it isn't a tab; Management stays lit there.
  const band = (note) => ({
    site: {},
    note,
    below: (
      <BandTabs label="Platform" value={tab === "purchases" ? "clubs" : tab} onChange={go}
        tabs={WORKSPACES.platform_admin.actions.filter((a) => a !== "purchases").map((a) => [a, ACTIONS[a].label, ICONS[a]])} />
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
          <Management {...common} me={email} clubs={clubs} entities={entities} kinds={kinds} buying={buying} setEntities={setEntities} act={act} busy={busy} error={error}
            reload={reload} goPurchases={(forOrg) => go("purchases", forOrg?.name ? forOrg : null)} />
        ) : null}
        {clubs && tab === "purchases" ? <Purchases {...common} org={org} clearOrg={() => setOrg(null)} onChanged={reload} /> : null}
        {clubs && tab === "plans" ? <Bundles {...common} goPrices={() => go("prices")} /> : null}
        {clubs && tab === "prices" ? <Prices {...common} error={error} /> : null}
        {clubs && tab === "codes" ? <Codes {...common} /> : null}
      </main>
    </div>
  );
}
