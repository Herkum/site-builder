import { useEffect, useState } from "react";
import { api, publishedUrl } from "../api.js";
import { CLUB_TIME_ZONES, PACIFIC } from "../clubTimeZones.js";
import { logout } from "../auth.js";
import { ImpersonationPanel } from "./DevImpersonation.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";
import { actionsFor, clubRoles, rolesOf, workspaceHref } from "../workspaces.js";

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

function formatDate(ms) {
  return ms ? new Date(Number(ms)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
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

// Actions a staff role shares with the parent role but that open different
// screens (a coach's team directory vs. the household editor; an admin's
// programs vs. registering their own children): such a person gets both.
const PARENT_COPIES = { players: "My players", registration: "My registrations" };

// Unread team messages, on the Messages tile (0 shows nothing).
function UnreadBadge({ siteId }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    api.unreadMessages(siteId).then((r) => setUnread(r.unread || 0), () => {});
  }, [siteId]);
  return unread > 0 ? <span className="message-unread" aria-label={`${unread} unread`}>{unread}</span> : null;
}

// Open tasks, on the Tasks tile (0 shows nothing).
function TaskBadge({ siteId }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    api.taskCount(siteId).then((r) => setCount(r.count || 0), () => {});
  }, [siteId]);
  return count > 0 ? <span className="message-unread" aria-label={`${count} open`}>{count}</span> : null;
}

// Every action from the person's roles in the club, once, through the first
// role in clubRoles order (staff first, Admin first).
function ClubActions({ site }) {
  const seen = new Set();
  const tiles = [];
  for (const role of clubRoles(site)) {
    for (const [action, label, description, soon] of actionsFor(role, site.team_parent === true, site.family_pending === true)) {
      const copy = role === "parent" && PARENT_COPIES[action];
      if (seen.has(action) && !copy) continue;
      seen.add(action);
      tiles.push({ role, action, label: copy && tiles.some((t) => t.action === action) ? copy : label, description, soon });
    }
  }
  if (!tiles.length) return null;
  return (
    <div className="club-roles">
      <div className="role-tiles">
        {tiles.map(({ role, action, label, description, soon }) =>
          soon ? (
            <div key={role + action} className="role-tile soon" aria-disabled="true">
              <strong>
                {label} <span className="pill">Coming soon</span>
              </strong>
              <span>{description}</span>
            </div>
          ) : (
            <a key={role + action} className="role-tile" href={workspaceHref(site.site_id, role, action)}>
              <strong>
                {label}
                {action === "messages" && <UnreadBadge siteId={site.site_id} />}
                {action === "tasks" && <TaskBadge siteId={site.site_id} />}
              </strong>
              <span>{description}</span>
            </a>
          )
        )}
      </div>
    </div>
  );
}

export default function Dashboard({ email, registering }) {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const [platform, setPlatform] = useState(false);
  useEffect(() => {
    api.listSites().then(setSites, (e) => setError(e.message));
    // Platform admins get a link to approve clubs and take sites down.
    api.getPlatformClubs().then(() => setPlatform(true), () => {});
  }, []);

  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api.deleteSite(deleting.site_id);
      setSites((all) => all.filter((s) => s.site_id !== deleting.site_id));
      setDeleting(null);
    } catch (e) {
      setDeleteError(e.message);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="dashboard">
      <header className="topbar">
        <div className="brand">
          <div className="logo-mark small" aria-hidden="true" />
          Site Builder
        </div>
        <div className="topbar-right">
          <span className="muted">{email}</span>
          {platform && <a className="btn btn-ghost" href="#/platform">Platform</a>}
          <button className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <main className="dashboard-main">
        <div className="dashboard-heading">
          <div>
            <h1>Your clubs</h1>
            <p className="muted">Choose what you want to do in each club.</p>
          </div>
          {sites?.some((site) => rolesOf(site).includes("admin")) && (
            <a className="btn btn-primary" href="#/register">+ New club</a>
          )}
        </div>

        {import.meta.env.DEV && <ImpersonationPanel />}

        {error && <p className="error-text">{error}</p>}
        {!sites && !error && <p className="muted">Loading…</p>}

        {sites && sites.length === 0 && (
          <div className="empty-state">
            <h2>No clubs linked yet</h2>
            <p>
              Ask your club to add <strong>{email}</strong> to its records, or sign out and use the email your club has on file.
            </p>
            <a href="#/register">Register a new club</a>
          </div>
        )}

        {sites && sites.length > 0 && (
          <div className="club-list">
            {sites.map((site) => (
              <article key={site.site_id} className="club-card">
                <header className="club-card-head">
                  {site.logo ? (
                    <img className="club-card-logo" src={site.logo} alt="" />
                  ) : (
                    <div className="site-card-swatch club-card-logo" style={{ background: site.theme?.primary || "#2f5bea" }} />
                  )}
                  <div>
                    <h2>{site.name}</h2>
                    <p className="muted small">/{site.slug}/</p>
                  </div>
                </header>
                <ClubActions site={site} />
                <footer>
                  {site.published_at ? (
                    <a href={publishedUrl(site)} target="_blank" rel="noreferrer" className="pill pill-live">
                      Live · {formatDate(site.published_at)}
                    </a>
                  ) : (
                    <span className="pill">Draft</span>
                  )}
                  {site.approval === "pending" && <span className="pill pill-warn" title="You can build it now and publish once Site Builder approves it.">Waiting for approval</span>}
                  {site.takedown && <span className="pill pill-danger" title={site.takedown.reason}>Taken down</span>}
                  {rolesOf(site).includes("admin") && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setDeleting(site)}>
                      Delete
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
      </main>

      {registering && sites && (
        <NewSiteModal
          onClose={() => window.location.replace("#/members")}
          onCreated={(site) => window.location.replace(workspaceHref(site.site_id, "admin"))}
        />
      )}
      {deleting && (
        <ConfirmModal
          title={`Delete “${deleting.name}”?`}
          message="This removes the club for everyone on its staff: its pages, teams, seasons, and published website. It can't be undone."
          confirmLabel="Delete club"
          busy={deleteBusy}
          error={deleteError}
          onConfirm={confirmDelete}
          onClose={() => {
            setDeleting(null);
            setDeleteError("");
          }}
        />
      )}
    </div>
  );
}
