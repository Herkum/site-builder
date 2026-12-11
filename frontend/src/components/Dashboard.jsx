import { useEffect, useState } from "react";
import { api, publishedUrl } from "../api.js";
import { logout } from "../auth.js";
import { ConfirmModal, Modal } from "./Modal.jsx";
import { WORKSPACES, actionsFor, rolesOf, workspaceHref } from "../workspaces.js";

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
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { site } = await api.createSite({ name, slug });
      onCreated(site);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="New club" onClose={onClose}>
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

// Club, then role, then the actions that role allows. With several roles,
// buttons pick the role (remembered per club in this browser); each action
// opens its own screen.
function ClubRoles({ site }) {
  const roles = rolesOf(site);
  const storageKey = `role:${site.site_id}`;
  const [picked, setPicked] = useState(() => {
    try {
      return localStorage.getItem(storageKey) || "";
    } catch {
      return "";
    }
  });
  const role = roles.includes(picked) ? picked : roles[0];
  if (!role) return null;

  function pick(next) {
    setPicked(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // Private browsing: the choice just isn't remembered.
    }
  }

  return (
    <div className="club-roles">
      <div className="club-role-row">
        <span className="muted small">Your role</span>
        {roles.length > 1 ? (
          <div className="segmented" role="tablist" aria-label={`Your roles in ${site.name}`}>
            {roles.map((r) => (
              <button key={r} role="tab" aria-selected={r === role} className={r === role ? "active" : ""} onClick={() => pick(r)}>
                {WORKSPACES[r].label}
              </button>
            ))}
          </div>
        ) : (
          <span className="pill">{WORKSPACES[role].label}</span>
        )}
      </div>
      <div className="role-tiles">
        {actionsFor(role).map(([action, label, description, soon]) =>
          soon ? (
            <div key={action} className="role-tile soon" aria-disabled="true">
              <strong>
                {label} <span className="pill">Coming soon</span>
              </strong>
              <span>{description}</span>
            </div>
          ) : (
            <a key={action} className="role-tile" href={workspaceHref(site.site_id, role, action)}>
              <strong>{label}</strong>
              <span>{description}</span>
            </a>
          )
        )}
      </div>
    </div>
  );
}

export default function Dashboard({ email }) {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    api.listSites().then(setSites, (e) => setError(e.message));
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
          <button className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <main className="dashboard-main">
        <div className="dashboard-heading">
          <div>
            <h1>Your clubs</h1>
            <p className="muted">Choose a club and your role there, then what you want to do.</p>
          </div>
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + New club
          </button>
        </div>

        {error && <p className="error-text">{error}</p>}
        {!sites && !error && <p className="muted">Loading…</p>}

        {sites && sites.length === 0 && (
          <div className="empty-state">
            <h2>No clubs yet</h2>
            <p>
              Create your club to get started. Its website comes ready-made with Home, About, Schedule, News, Sponsors,
              Store, Donate, and Register pages for you to fill in. If someone added you to their club's staff, it
              will appear here.
            </p>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              Create a club
            </button>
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
                <ClubRoles site={site} />
                <footer>
                  {site.published_at ? (
                    <a href={publishedUrl(site)} target="_blank" rel="noreferrer" className="pill pill-live">
                      Live · {formatDate(site.published_at)}
                    </a>
                  ) : (
                    <span className="pill">Draft</span>
                  )}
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
        {sites && sites.length > 0 && (
          <p className="muted small family-note">
            Parent, Team Parent, and Player access is coming with family sign-in: families will sign in here or
            from their club's website and see the same screens.
          </p>
        )}
      </main>

      {creating && (
        <NewSiteModal onClose={() => setCreating(false)} onCreated={(site) => (window.location.hash = workspaceHref(site.site_id, "admin"))} />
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
