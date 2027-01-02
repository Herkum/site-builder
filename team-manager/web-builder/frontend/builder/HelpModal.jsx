// COPY of frontend/src/components/builder/HelpModal.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import { Modal } from "../../../../frontend/src/components/ui.js";
import { clubTags } from "../render/render.js";
import { CLUB_INFO_LABELS } from "../../../../frontend/src/components/clubInfoFields.js";

// Web Builder's Help (the top bar's Help button): reference for building the
// website. One topic per tab; add a topic to TOPICS.
const TOPICS = {
  tags: "Website tags",
  policies: "Policies",
};

export default function HelpModal({ site, onClose }) {
  const [topic, setTopic] = useState("tags");
  return (
    <Modal
      title="Help"
      wide
      onClose={onClose}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="segmented help-topics" role="tablist" aria-label="Help topics">
        {Object.entries(TOPICS).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={topic === key} className={topic === key ? "active" : ""} onClick={() => setTopic(key)}>
            {label}
          </button>
        ))}
      </div>
      {topic === "tags" && (
        <div role="tabpanel">
          <p className="muted">
            Type a tag in any block's text, heading, button or link, and the website shows the club's current detail in its place. Change the
            detail in Club Info and every page using the tag updates. Select a tag to copy it.
          </p>
          <ClubTagList site={site} />
          <p className="muted small">A tag Team Manager doesn't know stays on the page as typed. An empty detail shows nothing.</p>
        </div>
      )}
      {topic === "policies" && (
        <div role="tabpanel">
          <p>Every page's footer links to these:</p>
          <ul>
            <li>
              <strong>Privacy policy</strong>: Team Manager's, the same on every club's site, written and kept up to date by Team Manager. It ends
              with the club's contact email and mailing address (else street address) from Club Info.
            </li>
            <li>
              <strong>Cookie policy</strong>: Team Manager's too. It lists any visitor analytics the club turns on in Club Info.
            </li>
            <li>
              <strong>Terms</strong>: the club's own, when an admin adds them in Club Info › Policies.
            </li>
          </ul>
        </div>
      )}
    </Modal>
  );
}

// The {{club.*}} tags and what each shows now; a click copies one.
function ClubTagList({ site }) {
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
            <td className="muted small">{CLUB_INFO_LABELS[key]}</td>
            <td className="small">{value || <span className="muted">(empty)</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
