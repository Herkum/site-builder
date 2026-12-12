import { useState } from "react";
import { api } from "../api.js";
import { CLUB_INFO_KEYS, clubTags } from "../render/render.js";
import { FieldList } from "./Fields.jsx";

// Club Info: how to reach the club, shown to members on the Home screen and
// usable on the website through {{club.*}} tags (both renderers fill them
// in). Live data, not a draft: saving refreshes the published site. The
// sites Lambda checks each social link is on that network's own site.

export const INFO_FIELDS = [
  { name: "email", label: "Contact email", type: "text", placeholder: "e.g. info@yourclub.org", half: true },
  { name: "phone", label: "Contact phone", type: "text", half: true },
  { name: "address", label: "Mailing address", type: "textarea", rows: 2 },
  { name: "website", label: "Main website", type: "url", placeholder: "https://… (if the club has its own)" },
  { name: "instagram", label: "Instagram", type: "url", placeholder: "https://instagram.com/yourclub", half: true },
  { name: "x", label: "X (Twitter)", type: "url", placeholder: "https://x.com/yourclub", half: true },
  { name: "facebook", label: "Facebook", type: "url", placeholder: "https://facebook.com/yourclub", half: true },
  { name: "tiktok", label: "TikTok", type: "url", placeholder: "https://tiktok.com/@yourclub", half: true },
  { name: "youtube", label: "YouTube", type: "url", placeholder: "https://youtube.com/@yourclub", half: true },
  { name: "threads", label: "Threads", type: "url", placeholder: "https://threads.net/@yourclub", half: true },
];
const LABELS = Object.fromEntries([["name", "Club name"], ...INFO_FIELDS.map((f) => [f.name, f.label])]);

export function ClubInfoSection({ site, onSaved }) {
  const blank = Object.fromEntries(CLUB_INFO_KEYS.map((k) => [k, ""]));
  const [values, setValues] = useState({ ...blank, ...(site.info || {}) });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const changed = CLUB_INFO_KEYS.some((k) => (values[k] || "") !== (site.info?.[k] || ""));

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      onSaved(await api.updateSite(site.site_id, { info: values }));
      setMessage("Saved. Members see it now, and the website's tags update with it.");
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
            How to reach the club. Everyone with access sees it on their Home screen (so a parent can email you), and pages
            can use it through tags like <code>{"{{club.email}}"}</code> in any block. Saving updates the live website.
          </p>
        </div>
      </div>
      <FieldList fields={INFO_FIELDS} values={values} onChange={setValues} />
      <div className="club-info-actions">
        <button className="btn btn-primary" disabled={busy || !changed} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
        {message && <span className="muted small">{message}</span>}
      </div>
      {error && <p className="error-text">{error}</p>}
      <h2 className="modal-subheading">Tags for the website</h2>
      <ClubTagList site={{ ...site, info: values }} />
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

// Contact details and social links for the Home screen's club card.
const SOCIALS = [
  ["website", "Website"],
  ["instagram", "Instagram"],
  ["x", "X"],
  ["facebook", "Facebook"],
  ["tiktok", "TikTok"],
  ["youtube", "YouTube"],
  ["threads", "Threads"],
];

export function ClubContact({ info }) {
  if (!info) return null;
  const links = SOCIALS.filter(([k]) => /^https?:\/\//i.test(info[k] || ""));
  if (!info.email && !info.phone && !info.address && !links.length) return null;
  return (
    <div className="club-contact small">
      {info.email && <a href={`mailto:${info.email}`}>{info.email}</a>}
      {info.phone && <a href={`tel:${info.phone.replace(/[^\d+]/g, "")}`}>{info.phone}</a>}
      {info.address && <span className="muted">{info.address}</span>}
      {links.map(([k, label]) => (
        <a key={k} href={info[k]} target="_blank" rel="noreferrer">
          {label} ↗
        </a>
      ))}
    </div>
  );
}
