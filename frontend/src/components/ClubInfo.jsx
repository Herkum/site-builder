import { useState } from "react";
import { api } from "../api.js";
import { CLUB_INFO_KEYS, clubTags } from "../render/render.js";
import { FieldList } from "./Fields.jsx";

// Club Info: the club's identity (name, description, icon: the header and
// browser-tab icon of every page) and how to reach it, usable on the
// website through {{club.*}} tags (both renderers fill them
// in). Live data, not a draft: saving refreshes the published site. The
// sites Lambda checks each social link is on that network's own site.

export const INFO_FIELDS = [
  { name: "email", label: "Contact email", type: "text", placeholder: "e.g. info@yourclub.org", half: true },
  { name: "phone", label: "Contact phone", type: "text", half: true },
  {
    name: "street_address",
    label: "Street address",
    type: "textarea",
    rows: 2,
    hint: "Where the club is: its gym, field, or office. On the website it links to Google Maps.",
    half: true,
  },
  {
    name: "address",
    label: "Mailing address",
    type: "textarea",
    rows: 2,
    hint: "Where post goes, if it's different (a PO box, say). Shown as plain text.",
    half: true,
  },
  { name: "website", label: "Main website", type: "url", placeholder: "https://… (if the club has its own)" },
  { name: "instagram", label: "Instagram", type: "url", placeholder: "https://instagram.com/yourclub", half: true },
  { name: "x", label: "X (Twitter)", type: "url", placeholder: "https://x.com/yourclub", half: true },
  { name: "facebook", label: "Facebook", type: "url", placeholder: "https://facebook.com/yourclub", half: true },
  { name: "tiktok", label: "TikTok", type: "url", placeholder: "https://tiktok.com/@yourclub", half: true },
  { name: "youtube", label: "YouTube", type: "url", placeholder: "https://youtube.com/@yourclub", half: true },
  { name: "threads", label: "Threads", type: "url", placeholder: "https://threads.net/@yourclub", half: true },
  {
    name: "privacy",
    label: "Privacy policy",
    type: "url",
    placeholder: "https://… or /your-club/privacy/",
    hint: "Linked in the website's footer on every page.",
    half: true,
  },
  {
    name: "terms",
    label: "Terms",
    type: "url",
    placeholder: "https://… or /your-club/terms/",
    hint: "Linked in the website's footer on every page.",
    half: true,
  },
];
const LABELS = Object.fromEntries([["name", "Club name"], ...INFO_FIELDS.map((f) => [f.name, f.label])]);

const IDENTITY_FIELDS = [
  { name: "name", label: "Club name", type: "text" },
  { name: "description", label: "Club description", type: "textarea", rows: 3, hint: "Used by search engines and link previews." },
  {
    name: "logo",
    label: "Club icon",
    type: "image",
    hint: "Shown beside the club name and as the browser-tab icon. A square image works best.",
  },
];
const IDENTITY_KEYS = ["name", "description", "logo"];

export function ClubInfoSection({ site, onSaved }) {
  const blank = Object.fromEntries(CLUB_INFO_KEYS.map((k) => [k, ""]));
  const [identity, setIdentity] = useState(() => Object.fromEntries(IDENTITY_KEYS.map((k) => [k, site[k] || ""])));
  const [values, setValues] = useState({ ...blank, ...(site.info || {}) });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const changed =
    CLUB_INFO_KEYS.some((k) => (values[k] || "") !== (site.info?.[k] || "")) ||
    IDENTITY_KEYS.some((k) => (identity[k] || "") !== (site[k] || ""));

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!identity.name.trim()) throw new Error("Give your club a name.");
      onSaved(await api.updateSite(site.site_id, { ...identity, info: values }));
      setMessage("Saved. The website updates with it.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="record-section club-info">
      <div className="dashboard-heading">
        <div>
          <h1>Club Info</h1>
          <p className="muted">
            The club's identity and how to reach it. Pages show the name and icon in their header, and can use the rest
            through tags like <code>{"{{club.email}}"}</code> in any block; integrations can read it too. Saving updates
            the live website right away.
          </p>
        </div>
      </div>
      <h2 className="modal-subheading">Club identity</h2>
      <FieldList fields={IDENTITY_FIELDS} values={identity} onChange={setIdentity} />
      <h2 className="modal-subheading">Contact &amp; social</h2>
      <FieldList fields={INFO_FIELDS} values={values} onChange={setValues} />
      <div className="club-info-actions">
        <button className="btn btn-primary" disabled={busy || !changed} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
        {message && <span className="muted small">{message}</span>}
      </div>
      {error && <p className="error-text">{error}</p>}
      <h2 className="modal-subheading">Tags for the website</h2>
      <ClubTagList site={{ ...site, name: identity.name, info: values }} />
    </div>
  );
}

// The {{club.*}} tags and what each shows now; a click copies one.
export function ClubTagList({ site }) {
  const [copied, setCopied] = useState("");
  const tags = clubTags(site, site.info);
  return (
    <table className="record-table club-tags">
      <tbody>
        {Object.entries(tags).map(([key, value]) => (
          <tr key={key}>
            <td>
              <button
                type="button"
                className="btn btn-sm"
                title="Copy"
                onClick={() => {
                  navigator.clipboard?.writeText(`{{club.${key}}}`).then(
                    () => setCopied(key),
                    () => setCopied("")
                  );
                }}
              >
                <code>{`{{club.${key}}}`}</code>
              </button>
              {copied === key && <span className="muted small"> Copied</span>}
            </td>
            <td className="muted small">{LABELS[key]}</td>
            <td className="small">{value || <span className="muted">(empty)</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
