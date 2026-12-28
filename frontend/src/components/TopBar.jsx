import { useEffect, useId, useRef, useState } from "react";
import { MY_CLUBS, WORKSPACES, api, clubPriceCents, clubRoles, currentEmail, logout, publishedUrl, rolesOf, workspaceHref } from "../common.js";
import { Icon } from "./Icons.jsx";

// The bar at the top of Home and of every screen but Web Builder, which has
// tools of its own there: the club menu, then the account menu.

// A button that opens a short list of links; a click outside, Escape or
// choosing something closes it.
function Menu({ label, className = "", align = "left", children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const outside = (e) => !ref.current.contains(e.target) && setOpen(false);
    const onEscape = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current.querySelector("button").focus();
    };
    if (open) {
      document.addEventListener("mousedown", outside);
      document.addEventListener("focusin", outside);
      document.addEventListener("keydown", onEscape);
    }
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);
  return (
    <div className={`home-menu ${className}`} ref={ref}>
      <button type="button" className="home-menu-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {label}
        <Icon name="chevron" />
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the click is a backdrop or bubbled from buttons inside; keys work on those */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing) */}
      <div id={id} className={`home-menu-list ${align}`} hidden={!open} onClick={() => setOpen(false)}>
        {children}
      </div>
    </div>
  );
}

// The club last open on this browser. Storage can be blocked; Home then
// opens the first club.
const LAST_CLUB = "home_club";
export function lastClub() {
  try {
    return window.localStorage.getItem(LAST_CLUB);
  } catch {
    return null;
  }
}

export function rememberClub(id) {
  try {
    window.localStorage.setItem(LAST_CLUB, id);
  } catch {
    // Not remembered; the switch still works.
  }
}

function ClubSwitcher({ sites, site, onChoose }) {
  const canRegister = sites.some((s) => rolesOf(s).includes("admin"));
  if (sites.length === 1 && !canRegister) return <strong className="home-club-name">{site.name}</strong>;
  return (
    <Menu label={<span className="home-club-name">{site.name}</span>}>
      {sites.map((s) => (
        <button key={s.site_id} type="button" aria-current={s.site_id === site.site_id ? "true" : undefined} onClick={() => onChoose(s.site_id)}>
          {s.logo ? <img src={s.logo} alt="" /> : <span className="home-swatch" style={{ background: s.theme?.primary || "#2f5bea" }} />}
          <span>
            <strong>{s.name}</strong>
            <span className="muted small">{clubRoles(s).map((r) => WORKSPACES[r].label).join(", ")}</span>
          </span>
        </button>
      ))}
      {canRegister && (clubPriceCents() > 0 ? <a href={`${MY_CLUBS}/buy`}>Buy a club</a> : <a href="#/register">Register a new club</a>)}
    </Menu>
  );
}

// The club's website, for people who build it (Web Builder): a link once
// it's live, else why it isn't.
function WebsiteLink({ club }) {
  if (!clubRoles(club).some((r) => WORKSPACES[r]?.actions.includes("pages"))) return null;
  if (club.takedown) return <span className="home-site-status muted small" title={club.takedown.reason || ""}>Website taken down</span>;
  if (club.approval === "pending") return <span className="home-site-status muted small" title="You can build the website now and publish it once Site Builder approves the club.">Waiting for approval</span>;
  if (!club.published_at) return <span className="home-site-status muted small">Website not published yet</span>;
  const when = new Date(Number(club.published_at)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return (
    <a className="btn home-site-link" href={publishedUrl(club)} target="_blank" rel="noreferrer" title={`Last published ${when}`}>
      <Icon name="external" />
      <span>View website</span>
    </a>
  );
}

// `sites`: the person's clubs, null while they load. `task` (screens, not
// Home): { name, role }, what's open, beside a Home button.
export function TopBar({ site, sites, platform, email, onChoose, task }) {
  const mine = sites?.find((s) => s.site_id === site?.site_id);
  const staffRole = mine && rolesOf(mine)[0];
  return (
    <header className="home-topbar">
      <div className="home-inner">
        <div className="home-topbar-club">
          <div className="logo-mark small" role="img" aria-label="Site Builder" />
          {mine ? <ClubSwitcher sites={sites} site={mine} onChoose={onChoose} /> : <strong className="home-club-name">{site?.name || "Site Builder"}</strong>}
          {task ? <>
              <a className="btn home-button" href="#/" aria-label="Home">
                <Icon name="home" />
                <span>Home</span>
              </a>
              <div className="task-title">
                <strong>{task.name}</strong>
                {task.role ? <span className="muted small">{task.role}</span> : null}
              </div>
            </> : null}
        </div>
        <div className="home-topbar-end">
          {mine ? <WebsiteLink club={mine} /> : null}
          <Menu
          align="right"
          className="home-account"
          label={
            <>
              <span className="home-avatar" aria-hidden="true">{(email || "?").slice(0, 1).toUpperCase()}</span>
              <span className="home-email">{email}</span>
            </>
          }
        >
          {staffRole ? <a href={workspaceHref(site.site_id, staffRole, "profile")}>My Staff Profile</a> : null}
          {clubPriceCents() > 0 && sites?.some((s) => rolesOf(s).includes("club_manager")) && <a href={MY_CLUBS}>My Clubs</a>}
          {platform ? <a href="#/platform">Platform</a> : null}
          <button type="button" onClick={logout}>Sign out</button>
          </Menu>
        </div>
      </div>
    </header>
  );
}

// The bar on a screen, which knows only its own club: loads the person's
// others. Choosing one opens its Home. (Neither list is needed to work here,
// so one that doesn't load leaves its menu items out.)
export function ScreenBar({ site, name, role }) {
  const [sites, setSites] = useState(null);
  const [platform, setPlatform] = useState(false);
  useEffect(() => {
    api.listSitesAndMe().then((me) => {
      setSites(me.clubs);
      setPlatform(me.platform_admin === true);
    }, () => {});
  }, []);
  function choose(id) {
    rememberClub(id);
    window.location.hash = "#/";
  }
  return <TopBar site={site} sites={sites} platform={platform} email={currentEmail()} onChoose={choose} task={{ name, role }} />;
}
