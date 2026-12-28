import { useEffect, useState } from "react";
import { CLUB_TIME_ZONES, MY_CLUBS, PACIFIC, api, clubPriceCents, setClubZone, workspaceHref } from "../common.js";
import { Modal, TopBar, lastClub, rememberClub } from "./ui.js";
import { ImpersonationPanel } from "./DevImpersonation.jsx";
import ClubHome from "./ClubHome.jsx";

const TRAILING_DASHES_RE = /-+$/;
const HTTPS_PREFIX_RE = /^https:\/\//;

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(TRAILING_DASHES_RE, "");
}

// A new club's name, address and time zone: to register it, or buy it (MyClubs).
export function ClubForm({ title, submitLabel, busyLabel, note, onSubmit, onClose }) {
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
      await onSubmit({ name, slug, timezone });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Club name</span>
          <input
            // biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it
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
            <span>{window.APP_CONFIG.sitesOrigin.replace(HTTPS_PREFIX_RE, "")}/</span>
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
        {note ? <p className="muted small">{note}</p> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="modal-footer flush">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !slug}>
            {/* biome-ignore lint/suspicious/noLeakedRender: text either way, never a stray 0 */}
            {busy ? busyLabel : submitLabel}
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
    // Platform admins get a link to approve clubs and take sites down.
    api.listSitesAndMe().then(
      (me) => {
        setSites(me.clubs);
        setPlatform(me.platform_admin === true);
      },
      (e) => setError(e.message)
    );
  }, []);

  const site = sites?.find((s) => s.site_id === siteId) || sites?.[0];
  if (site) setClubZone(site.info?.timezone); // times show in the browser's zone (format.js)

  function choose(id) {
    setSiteId(id);
    rememberClub(id);
  }

  return (
    <div className="dashboard">
      <TopBar site={site} sites={sites} platform={platform} email={email} onChoose={choose} />

      <main>
        {site ? <ClubHome key={site.site_id} site={site} email={email} /> : null}

        {(error || !sites || !sites.length || import.meta.env.DEV) && (
          <div className="home-inner home-body">
            {error ? <p className="error-text" role="alert">{error}</p> : null}
            {!sites && !error && <p className="muted">Loading…</p>}
            {sites && sites.length === 0 && (
              <div className="empty-state">
                <h1>No clubs linked yet</h1>
                {platform ? <a className="btn btn-primary" href="#/platform">Open Platform</a> : null}
                <p>
                  Ask your club to add <strong>{email}</strong> to its records, or sign out and use the email your club has on file.
                </p>
                {clubPriceCents() > 0 ? <a href={`${MY_CLUBS}/buy`}>Buy a club</a> : <a href="#/register">Register a new club</a>}
              </div>
            )}
            {import.meta.env.DEV ? <ImpersonationPanel /> : null}
          </div>
        )}
      </main>

      {registering && sites ? <ClubForm title="Register a new club" submitLabel="Create club" busyLabel="Creating…"
          onClose={() => window.location.replace("#/members")}
          onSubmit={async (club) => {
            const { site: created } = await api.createSite(club);
            choose(created.site_id);
            window.location.replace(workspaceHref(created.site_id, "admin"));
          }}
        /> : null}
    </div>
  );
}
