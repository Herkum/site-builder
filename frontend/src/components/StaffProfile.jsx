import { useState } from "react";
import { api } from "../api.js";
import { FieldList } from "./Fields.jsx";
import { replaceIn } from "./ClubSections.jsx";

// A staff member's own public profile (the staff Lambda lets anyone edit
// their own; roles stay with admins and Club Managers in Edit Access).
// Shown on the website's Staff blocks only with "Show on the website";
// Scorekeeper-only staff never are.
const rolesOf = (m) => (Array.isArray(m?.roles) ? m.roles : m?.role ? [m.role] : []);

export default function StaffProfile({ club, setClub, myEmail }) {
  const me = club.staff.find((m) => m.email === myEmail) || { email: myEmail };
  const [values, setValues] = useState(() => ({
    name: me.name || "", title: me.title || "", phone: me.phone || "", photo: me.photo || "", photo_preview: me.photo_preview || "", bio: me.bio || "",
    show_on_site: me.show_on_site === true, show_email: me.show_email === true,
  }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const scorekeeperOnly = rolesOf(me).every((r) => r === "scorekeeper");

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await api.updateStaff(club.site.site_id, myEmail, values);
      setClub((c) => ({ ...c, staff: replaceIn(c.staff, "email", saved) }));
      setMessage(values.show_on_site && !scorekeeperOnly ? "Saved. The website updates in a moment." : "Saved.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const fields = [
    { name: "name", label: "Name", type: "text", half: true },
    ...(scorekeeperOnly ? [] : [
      { name: "title", label: "Title on the website", type: "text", placeholder: "e.g. Head Coach, 14U", half: true },
      { name: "show_on_site", label: "Website", type: "checkbox", text: "Show me on the website (Staff blocks)", half: true },
      { name: "show_email", label: "Public email", type: "checkbox", text: `Show my email (${myEmail})`, half: true },
      { name: "phone", label: "Public phone", type: "text", placeholder: "Optional", half: true },
      { name: "photo", label: "Photo", type: "image", crop: 1, preview: true },
      { name: "bio", label: "Profile", type: "textarea", rows: 4, placeholder: "Background, experience, what you love about the game" },
    ]),
  ];
  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>My Staff Profile</h1>
          <p className="muted">
            {scorekeeperOnly ? "Your name as the club sees it." : "How you appear on the club's website. Your roles are set by the club's admins."}
          </p>
        </div>
      </div>
      <div className="family-card staff-profile-card">
        <FieldList fields={fields} values={values} onChange={(patch) => setValues((v) => ({ ...v, ...patch }))} />
        <div className="heading-actions">
          {error && <span className="error-text">{error}</span>}
          {message && <span className="muted small">{message}</span>}
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
