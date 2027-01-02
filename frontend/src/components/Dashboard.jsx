import { useEffect, useState } from "react";
import { CLUB_TIME_ZONES, MY_CLUBS, PACIFIC, api, clubPriceCents, setClubZone, workspaceHref } from "../common.js";
import { Modal, TopBar, lastClub, rememberClub } from "./ui.js";
import { ImpersonationPanel } from "./DevImpersonation.jsx";
import ClubHome from "./ClubHome.jsx";
// Shared with My Clubs and Platform (common/frontend; club-manager/architecture.md, step 5).
import { EntityPicker } from "../../../common/frontend/EntityManagers.jsx";
import { entityBody, entityReady, firstEntity } from "../../../common/frontend/entities.js";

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

// Register a new club (free): it goes in one of their organizations, or a
// new one, as buying does; they're its Club Manager.
function RegisterClub({ onMade }) {
  const [mine, setMine] = useState(null);
  const [entity, setEntity] = useState({ name: "", kind: "" });
  useEffect(() => {
    api.getPurchases().then((d) => {
      setMine(d.entities || []);
      setEntity(firstEntity(d.entities));
    }, () => setMine([]));
  }, []);
  if (!mine) return null;
  return (
    <ClubForm title="Register a new club" submitLabel="Create club" busyLabel="Creating…" note="You'll be its Club Manager and Admin."
      onClose={() => window.location.replace("#/members")} ready={entityReady(entity)}
      onSubmit={async (club) => onMade((await api.createSite({ ...club, entity: entityBody(entity) })).site)}>
      <EntityPicker mine={mine} value={entity} onChange={setEntity} />
    </ClubForm>
  );
}

// A new club's name, address and time zone: to register it, or buy it (MyClubs).
// `ready`: false while something the form's children ask for is missing
// (the organization), so Continue waits for it.
export function ClubForm({ title, submitLabel, busyLabel, note, onSubmit, onClose, children, ready = true }) {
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
            {window.APP_CONFIG.sitesDomain ? null : <span>{window.APP_CONFIG.sitesOrigin.replace(HTTPS_PREFIX_RE, "")}/</span>}
            <input
              value={slug}
              maxLength={40}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value.toLowerCase());
              }}
            />
            {window.APP_CONFIG.sitesDomain ? <span className="input-suffix">.{window.APP_CONFIG.sitesDomain}</span> : null}
          </div>
          <small>Lowercase letters, numbers, and dashes. This can't be changed later.</small>
        </label>
        <label className="field">
          <span>Club time zone</span>
          <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {CLUB_TIME_ZONES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {children}
        {note ? <p className="muted small">{note}</p> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="modal-footer flush">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !slug || !ready}>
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
  const [manager, setManager] = useState(false);
  useEffect(() => {
    // Platform admins get a link to approve clubs and take sites down.
    api.listSitesAndMe().then(
      (me) => {
        setSites(me.clubs);
        setPlatform(me.platform_admin === true);
        setManager(me.club_manager === true);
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
      <TopBar site={site} sites={sites} platform={platform} manager={manager} email={email} onChoose={choose} />

      <main>
        {site ? <ClubHome key={site.site_id} site={site} email={email} /> : null}

        {(error || !sites || !sites.length || import.meta.env.DEV) && (
          <div className="home-inner home-body">
            {error ? <p className="error-text" role="alert">{error}</p> : null}
            {!sites && !error && <p className="muted">Loading…</p>}
            {sites && sites.length === 0 && manager ? (
              // A Club Manager whose organization has no club yet.
              <div className="empty-state">
                <h1>No clubs yet</h1>
                <p>You're a Club Manager. Your organization's clubs show here once one is bought or set up.</p>
                <a className="btn btn-primary" href={MY_CLUBS}>Open My Clubs</a>
              </div>
            ) : null}
            {sites && sites.length === 0 && !manager && (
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

      {registering && sites ? <RegisterClub onMade={(created) => {
          choose(created.site_id);
          window.location.replace(workspaceHref(created.site_id, "admin"));
        }} /> : null}
    </div>
  );
}
