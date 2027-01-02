// COPY of frontend/src/components/builder/NewPageModal.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import { api } from "../../../../frontend/src/common.js";
import { Modal, TipLabel } from "../../../../frontend/src/components/ui.js";
import { PAGE_TEMPLATES } from "../pageTemplates.js";

const TRAILING_DASHES_RE = /-+$/;

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(TRAILING_DASHES_RE, "");
}

// New page: title, address, template (pageTemplates.js). A template fills
// title and address unless typed.
export default function NewPageModal({ siteId, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [pathEdited, setPathEdited] = useState(false);
  const [titleEdited, setTitleEdited] = useState(false);
  const [template, setTemplate] = useState("blank");

  function pickTemplate(t) {
    setTemplate(t.key);
    if (!titleEdited) setTitle(t.title);
    if (!pathEdited && !titleEdited) setPath(t.path);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const blocks = PAGE_TEMPLATES.find((t) => t.key === template).blocks();
      onCreated(await api.createPage(siteId, { title, path, blocks }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="New page" onClose={onClose} wide>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Page title</span>
          <input
            // biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it
            autoFocus
            value={title}
            maxLength={100}
            onChange={(e) => {
              setTitle(e.target.value);
              setTitleEdited(true);
              if (!pathEdited) setPath(slugify(e.target.value));
            }}
          />
        </label>
        <label className="field">
          <span>Address</span>
          <div className="input-prefix">
            <span>/</span>
            <input
              value={path}
              maxLength={60}
              onChange={(e) => {
                setPathEdited(true);
                setPath(e.target.value.toLowerCase());
              }}
            />
          </div>
        </label>
        <div className="field">
          <TipLabel hint="Templates use your club's own schedule, news, and staff. Change anything after.">Start from</TipLabel>
          <div className="choices template-choices" role="radiogroup" aria-label="Start from">
            {PAGE_TEMPLATES.map((t) => (
              // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={template === t.key}
                className={template === t.key ? "choice on" : "choice"}
                onClick={() => pickTemplate(t)}
              >
                <span className="choice-title">{t.label}</span>
                <span className="choice-detail">{t.detail}</span>
              </button>
            ))}
          </div>
        </div>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="modal-footer flush">
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit"
            className="btn btn-primary"
            disabled={busy || !title.trim() || !path}
          >
            {busy ? "Adding…" : "Add page"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
