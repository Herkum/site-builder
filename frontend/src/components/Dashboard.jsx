import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api.js";
import { CLUB_TIME_ZONES, PACIFIC } from "../clubTimeZones.js";
import { logout } from "../auth.js";
import { ImpersonationPanel } from "./DevImpersonation.jsx";
import ClubHome from "./ClubHome.jsx";
import { Icon } from "./Icons.jsx";
import { Modal } from "./Modal.jsx";
import { WORKSPACES, clubRoles, rolesOf, workspaceHref } from "../workspaces.js";

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

function NewSiteModal({ onClose, onCreated }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [timezone, setTimezone] = useState(PACIFIC);
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { site } = await api.createSite({ name, slug, timezone });
      onCreated(site);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Register a new club" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Club name</span>
          <input
            autoFocus
            value={name}
            maxLength={100}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
          />
        </label>
        <label className="field">
          <span>Address</span>
          <div className="input-prefix">
            <span>{window.APP_CONFIG.sitesOrigin.replace(/^https:\/\//, "")}/</span>
            <input
              value={slug}
              maxLength={40}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value.toLowerCase());
              }}
            />
          </div>
          <small>Lowercase letters, numbers, and dashes. This can't be changed later.</small>
        </label>
        <label className="field">
          <span>Club time zone</span>
          <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {CLUB_TIME_ZONES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="modal-footer flush">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim() || !slug}>
            {busy ? "Creating…" : "Create club"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// A button that opens a short list of links; a click outside, Escape or
// choosing something closes it.
function Menu({ label, className = "", align = "left", children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e) => !ref.current.contains(e.target) && setOpen(false);
    const escape = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current.querySelector("button").focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className={`home-menu ${className}`} ref={ref}>
      <button type="button" className="home-menu-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {label}
        <Icon name="chevron" />
      </button>
      <div id={id} className={`home-menu-list ${align}`} hidden={!open} onClick={() => setOpen(false)}>
        {children}
      </div>
    </div>
  );
}

// The club last open on this browser. Storage can be blocked; Home then
// opens the first club.
const LAST_CLUB = "home_club";
function lastClub() {
  try {
    return window.localStorage.getItem(LAST_CLUB);
  } catch {
    return null;
  }
}

function ClubSwitcher({ sites, site, canRegister, onChoose }) {
  if (sites.length === 1 && !canRegister) return <strong className="home-club-name">{site.name}</strong>;
  return (
    <Menu label={<span className="home-club-name">{site.name}</span>}>
      {sites.map((s) => (
        <button key={s.site_id} type="button" aria-current={s === site ? "true" : undefined} onClick={() => onChoose(s.site_id)}>
          {s.logo ? <img src={s.logo} alt="" /> : <span className="home-swatch" style={{ background: s.theme?.primary || "#2f5bea" }} />}
          <span>
            <strong>{s.name}</strong>
            <span className="muted small">{clubRoles(s).map((r) => WORKSPACES[r].label).join(", ")}</span>
          </span>
        </button>
      ))}
      {canRegister && <a href="#/register">Register a new club</a>}
    </Menu>
  );
}

export default function Dashboard({ email, registering }) {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState("");
  const [siteId, setSiteId] = useState(lastClub);
  const [platform, setPlatform] = useState(false);
  useEffect(() => {
    api.listSites().then(setSites, (e) => setError(e.message));
    // Platform admins get a link to approve clubs and take sites down.
    api.getPlatformClubs().then(() => setPlatform(true), () => {});
  }, []);

  const site = sites?.find((s) => s.site_id === siteId) || sites?.[0];
  const staffRole = site && rolesOf(site)[0];

  function choose(id) {
    setSiteId(id);
    try {
      window.localStorage.setItem(LAST_CLUB, id);
    } catch {
      // Not remembered; the switch still works.
    }
  }

  return (
    <div className="dashboard">
      <header className="home-topbar">
        <div className="home-inner">
          <div className="home-topbar-club">
            <div className="logo-mark small" role="img" aria-label="Site Builder" />
            {site ? (
              <ClubSwitcher sites={sites} site={site} canRegister={sites.some((s) => rolesOf(s).includes("admin"))} onChoose={choose} />
            ) : (
              <strong>Site Builder</strong>
            )}
          </div>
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
            {staffRole && <a href={workspaceHref(site.site_id, staffRole, "profile")}>My Staff Profile</a>}
            {platform && <a href="#/platform">Platform</a>}
            <button type="button" onClick={logout}>Sign out</button>
          </Menu>
        </div>
      </header>

      <main>
        {site && <ClubHome key={site.site_id} site={site} email={email} />}

        {(error || !sites || !sites.length || import.meta.env.DEV) && (
          <div className="home-inner home-body">
            {error && <p className="error-text" role="alert">{error}</p>}
            {!sites && !error && <p className="muted">Loading…</p>}
            {sites && sites.length === 0 && (
              <div className="empty-state">
                <h1>No clubs linked yet</h1>
                <p>
                  Ask your club to add <strong>{email}</strong> to its records, or sign out and use the email your club has on file.
                </p>
                <a href="#/register">Register a new club</a>
              </div>
            )}
            {import.meta.env.DEV && <ImpersonationPanel />}
          </div>
        )}
      </main>

      {registering && sites && (
        <NewSiteModal
          onClose={() => window.location.replace("#/members")}
          onCreated={(created) => {
            choose(created.site_id);
            window.location.replace(workspaceHref(created.site_id, "admin"));
          }}
        />
      )}
    </div>
  );
}
