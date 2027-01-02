// COPY of frontend/src/components/StaffProfile.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import { api, replaceIn } from "../../../frontend/src/common.js";
import { FieldList, SectionBand } from "../../../frontend/src/components/ui.js";

// A staff member's own public profile (the staff Lambda lets anyone edit
// their own; roles stay with admins and Club Managers in Edit Access).
// Shown on the website's Staff blocks only with "Show on the website";
// Scorekeeper-only staff never are.
const rolesOf = (m) => (Array.isArray(m?.roles) ? m.roles : m?.role ? [m.role] : []);

export default function StaffProfile({ club, setClub, myEmail }) {
  const me = club.staff.find((m) => m.email === myEmail) || { email: myEmail };
  const [saved, setSaved] = useState(() => ({
    name: me.name || "", title: me.title || "", phone: me.phone || "", photo: me.photo || "", photo_preview: me.photo_preview || "", bio: me.bio || "",
    show_on_site: me.show_on_site === true, show_email: me.show_email === true,
  }));
  const [values, setValues] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const scorekeeperOnly = rolesOf(me).every((r) => r === "scorekeeper");

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const member = await api.updateStaff(club.site.site_id, myEmail, values);
      setClub((c) => ({ ...c, staff: replaceIn(c.staff, "email", member) }));
      setSaved(values);
      setMessage(values.show_on_site && !scorekeeperOnly ? "Saved. The website updates in a moment." : "Saved.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const name = { name: "name", label: "Name", type: "text", half: true };
  const mine = [
    name,
    { name: "title", label: "Title", type: "text", placeholder: "e.g. Head Coach, 14U", half: true },
    { name: "phone", label: "Public phone", type: "text", placeholder: "Optional", half: true },
    { name: "show_on_site", label: "Website", type: "checkbox", text: "Show me on the website", hint: "In the website's Staff blocks.", half: true },
    { name: "show_email", label: "Public email", type: "checkbox", text: `Show my email (${myEmail})` },
  ];
  const about = [
    { name: "photo", label: "Photo", type: "image", crop: 1, preview: true },
    { name: "bio", label: "Profile", type: "textarea", rows: 4, placeholder: "Background, experience, what you love about the game" },
  ];
  const change = (patch) => {
    setMessage("");
    setValues((v) => ({ ...v, ...patch }));
  };
  const changed = Object.keys(values).some((k) => values[k] !== saved[k]);
  const list = (fields) => <FieldList fields={fields} values={values} onChange={change} />;
  return (
    <div className="home-look">
      <SectionBand site={club.site} title="My Staff Profile" note={scorekeeperOnly ? "Your name as the club sees it." : values.show_on_site ? "You're on the club's website." : "You're not on the club's website."}
        tip="How you appear on the club's website. Your roles are set in Edit Access." />
      {scorekeeperOnly ? (
        <section className="home-needs info-box profile-box"><header><h2>You</h2></header><div>{list([name])}</div></section>
      ) : (
        <div className="info-columns profile-box">
          <section className="home-needs info-box"><header><h2>You</h2></header><div>{list(mine)}</div></section>
          <section className="home-needs info-box"><header><h2>About you</h2></header><div>{list(about)}</div></section>
        </div>
      )}
      {changed || error || message ? <section className="settings-save" aria-label="Unsaved changes">
          {error ? <span className="error-text" role="alert">{error}</span> : <span role="status">{message || "Unsaved changes"}</span>}
          {changed && <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>}
        </section> : null}
    </div>
  );
}
