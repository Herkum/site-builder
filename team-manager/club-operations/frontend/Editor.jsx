// COPY of frontend/src/components/Editor.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// One club in one of the person's roles: that role's screens. "pages" is Web
// Builder (builder/WebBuilder.jsx); the rest are club data screens.
import { useEffect, useState } from "react";
import {
  ACTIONS, ROLE_ORDER, WORKSPACES, api, currentAction, currentEmail, openActions, setClubZone, workspaceBySlug, workspaceHref,
} from "../../../frontend/src/common.js";
import { ScreenBar } from "../../../frontend/src/components/ui.js";
import PlayersPage from "./PlayersPage.jsx";
import RegistrationAdmin from "./RegistrationAdmin.jsx";
import Messages from "../../communications/frontend/Messages.jsx";
import StaffProfile from "./StaffProfile.jsx";
import Signups from "../../communications/frontend/Signups.jsx";
import TeamAlbums from "../../communications/frontend/TeamAlbums.jsx";
import Billing from "./Billing.jsx";
import Tasks from "./Tasks.jsx";
import Activity from "./Activity.jsx";
import { ParentsSection, ScheduleNewsSection, StaffSection, TeamsSection } from "./ClubSections.jsx";
import { SponsorsSection } from "./Sponsors.jsx";
import { ClubInfoSection, StoreAdmin } from "./ClubInfo.jsx";
import WebBuilder from "../../web-builder/frontend/builder/WebBuilder.jsx";

// The club data the screens and the preview read (the club GET), as lists;
// sponsor_tiers and sponsor_levels are the site's (null = defaults).
const CLUB_LISTS = [
  "seasons", "teams", "staff", "news", "schedule", "players", "locations", "albums", "sponsors", "blocks", "families", "programs",
  "registrations", "discounts",
  // Registration blocks in the preview (as of loading the club).
  "public_programs",
];
const EMPTY_CLUB = { ...Object.fromEntries(CLUB_LISTS.map((k) => [k, []])), sponsor_tiers: null, sponsor_levels: null };
const CLUB_KEYS = Object.keys(EMPTY_CLUB);
const clubFrom = (data) => ({
  ...Object.fromEntries(CLUB_LISTS.map((k) => [k, data[k] || []])),
  sponsor_tiers: data.site.sponsor_tiers || null,
  sponsor_levels: data.site.sponsor_levels || null,
});

// The workspace in the URL, if the person holds that role here; otherwise
// their first one.
const roleFor = (held, workspace) => (held.includes(workspaceBySlug(workspace)) ? workspaceBySlug(workspace) : held[0]);

// Loads the club once per site; opens at the URL's action if the role has
// it, else its first (and corrects the URL).
function useClub(siteId, workspace, action) {
  const [site, setSite] = useState(null);
  const [pages, setPages] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [roles, setRoles] = useState([]);
  const [section, setSection] = useState(null); // an action: "pages" | "schedule" | "players" | ...
  const [clubData, setClubData] = useState(EMPTY_CLUB);
  const role = roleFor(roles, workspace);

  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the club once per site; the URL's role and action are read as they are then
  useEffect(() => {
    api.getSite(siteId).then(
      (data) => {
        setSite(data.site);
        setPages(data.pages);
        const held = ROLE_ORDER.filter((r) => (data.roles || []).includes(r));
        setRoles(held);
        const current = roleFor(held, workspace);
        const actions = openActions(current);
        const opened = actions.includes(currentAction(action)) ? currentAction(action) : actions[0] || null;
        if (current && (workspaceBySlug(workspace) !== current || action !== opened)) {
          window.history.replaceState(null, "", workspaceHref(siteId, current, opened));
        }
        setSection(opened);
        setClubData(clubFrom(data));
      },
      (e) => setLoadError(e.message),
    );
  }, [siteId]);

  // The URL follows the action, so links and reloads land on it.
  useEffect(() => {
    if (role && section) window.history.replaceState(null, "", workspaceHref(siteId, role, section));
  }, [siteId, role, section]);

  // Back/forward between actions of the same role.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the URL's action; the role is checked as it is then
  useEffect(() => {
    if (action && openActions(role).includes(currentAction(action))) setSection(currentAction(action));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  return { site, setSite, pages, loadError, roles, role, section, clubData, setClubData };
}

const has = (p, role) => p.roles.includes(role);

// Each club data screen, by action.
const SCREENS = {
  teams: (p) => <TeamsSection club={p.club} setClub={p.setClub} isAdmin={!!p.ws.teamsAll} myEmail={p.myEmail} />,
  schedule: (p) => (
    <ScheduleNewsSection club={p.club} setClub={p.setClub} isAdmin={!!p.ws.scheduleAll} myEmail={p.myEmail}
      gamesAll={(p.club.teams || []).some((t) => (t.scorekeeper_emails || []).includes(p.myEmail))} />
  ),
  sponsors: (p) => <SponsorsSection club={p.club} setClub={p.setClub} />,
  players: (p) => <PlayersPage club={p.club} setClub={p.setClub} role={p.role} myEmail={p.myEmail} />,
  registration: (p) => (
    <RegistrationAdmin club={p.club} setClub={p.setClub} canManage={has(p, "admin")} canSetFees={has(p, "admin")}
      canDecide={p.roles.some((r) => ["admin", "accounting"].includes(r))} canCodes={has(p, "admin") || has(p, "accounting")} />
  ),
  messages: (p) => <Messages siteId={p.siteId} site={p.site} startTab={p.action === "send" ? "sent" : undefined} />,
  profile: (p) => <StaffProfile club={p.club} setClub={p.setClub} myEmail={p.myEmail} />,
  signups: (p) => <Signups site={p.site} />,
  team_albums: (p) => <TeamAlbums site={p.site} />,
  billing: (p) => <Billing club={p.club} />,
  tasks: (p) => <Tasks site={p.site} roles={p.roles} />,
  activity: (p) => <Activity site={p.site} />,
  parents: (p) => <ParentsSection club={p.club} setClub={p.setClub} />,
  staff: (p) => (
    <StaffSection club={p.club} setClub={p.setClub} myEmail={p.myEmail} isAdmin={has(p, "admin")}
      managerOnly={has(p, "club_manager") && !has(p, "admin")} />
  ),
  manage_store: (p) => <StoreAdmin site={p.site} onSaved={p.onInfoSaved} />,
  info: (p) => (
    <ClubInfoSection site={p.site} canEditPayments={has(p, "admin")} canDelete={has(p, "admin")} onSaved={p.onInfoSaved} />
  ),
};

function LoadError({ message }) {
  return (
    <div className="centered-page">
      <div className="login-card">
        <h1>Couldn't open this site</h1>
        <p className="error-text">{message}</p>
        <a className="btn" href="#/">
          Back to your clubs
        </a>
      </div>
    </div>
  );
}

export default function Editor({ siteId, workspace, action }) {
  const { site, setSite, pages, loadError, roles, role, section, clubData, setClubData } = useClub(siteId, workspace, action);
  const myEmail = (currentEmail() || "").toLowerCase();
  const ws = WORKSPACES[role] || { actions: [] };
  if (site) setClubZone(site.info?.timezone); // times show in the browser's zone (format.js)
  if (loadError) return <LoadError message={loadError} />;
  if (!site) return <div className="centered-page">Loading…</div>;

  // Club screens read the club as one object and update it with a function.
  const club = { site, ...clubData };
  const setClub = (update) => setClubData((current) => {
    const next = update({ site, ...current });
    return Object.fromEntries(CLUB_KEYS.map((k) => [k, next[k]]));
  });
  function onInfoSaved({ name, description, logo, info, info_updated_at }) {
    setSite((s) => ({ ...s, name, description, logo, info, info_updated_at }));
  }
  const builder = section === "pages";
  const screen = SCREENS[section];
  return (
    <div className="editor">
      {builder ? null : <ScreenBar site={site} name={ACTIONS[section]?.label || ""} role={role && WORKSPACES[role].label} />}
      {builder ? null : (
        <main className="club-section">
          {screen ? screen({ club, setClub, ws, roles, role, myEmail, siteId, site, setSite, onInfoSaved, action }) : null}
        </main>
      )}
      <WebBuilder
        siteId={siteId}
        site={site}
        setSite={setSite}
        initialPages={pages}
        clubData={clubData}
        canPublish={!!ws.publish}
        // Only they publish (the publish Lambda answers 403 to anyone else).
        publishes={roles.includes("admin") || roles.includes("site_builder")}
        hidden={!builder}
      />
    </div>
  );
}
