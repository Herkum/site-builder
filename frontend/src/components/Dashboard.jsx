import { useEffect, useState } from "react";
import { api } from "../api.js";
import { CLUB_TIME_ZONES, PACIFIC } from "../clubTimeZones.js";
import { ImpersonationPanel } from "./DevImpersonation.jsx";
import ClubHome from "./ClubHome.jsx";
import { Modal } from "./Modal.jsx";
import { TopBar, lastClub, rememberClub } from "./TopBar.jsx";
import { workspaceHref } from "../workspaces.js";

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

  function choose(id) {
    setSiteId(id);
    rememberClub(id);
  }

  return (
    <div className="dashboard">
      <TopBar site={site} sites={sites} platform={platform} email={email} onChoose={choose} />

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
