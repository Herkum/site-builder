// COPY of frontend/src/components/PublishReview.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { publishedUrl } from "../../../frontend/src/common.js";
import { Modal } from "../../../frontend/src/components/ui.js";
import { BLOCK_TYPES } from "./blockTypes.js";

// The review before Publish: what's changed since the last one, from
// GET /sites/{site_id}/publish (see _changes in the publish Lambda).

const FIELD_LABELS = {
  title: "Title changed",
  path: "Address changed",
  description: "Search description changed",
  showInNav: "Shown in the menu changed",
  child: "Sub-menu changed",
  order: "Moved in the menu",
};

// Website Style settings, grouped as the publish Lambda groups them.
const STYLE_LABELS = {
  primary: "Primary color",
  background: "Background color",
  text: "Text color",
  nav: "Page links layout",
  fonts: "Fonts",
  h1: "Page title (H1) style",
  h2: "Section heading (H2) style",
  h3: "Sub-heading (H3) style",
  heading_spacing: "Heading letter spacing",
  body_size: "Body text size",
  link: "Link style",
  button: "Button style",
  block: "Block layout defaults",
};

const STATUS_LABELS = { added: "New", edited: "Edited", removed: "Removed" };

function blockLabel(block) {
  const type = BLOCK_TYPES[block.type]?.label || block.type;
  return block.name ? `“${block.name}” (${type})` : `${type} block`;
}

function pageDetails(page) {
  return [
    ...page.fields.map((f) => FIELD_LABELS[f] || `${f} changed`),
    ...page.blocks_added.map((b) => `Added ${blockLabel(b)}`),
    ...page.blocks_edited.map((b) => `Edited ${blockLabel(b)}`),
    ...page.blocks_removed.map((b) => `Removed ${blockLabel(b)}`),
    ...(page.blocks_moved ? ["Blocks reordered"] : []),
  ];
}

function ChangeList({ changes }) {
  return (
    <ul className="change-list">
      {changes.pages.map((page) => (
        <li key={page.page_id} className="change-item">
          <span className={`change-badge change-${page.status}`}>{STATUS_LABELS[page.status]}</span>
          <div className="change-main">
            <strong>
              {page.title || "Untitled"} <span className="muted small">/{page.path}</span>
            </strong>
            {page.status === "edited" && (
              <ul>
                {pageDetails(page).map((line, i) => (
                  <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, never reordered
                key={i}>{line}</li>
                ))}
              </ul>
            )}
            {page.status === "added" && <span className="muted small">New page</span>}
            {page.status === "removed" && <span className="muted small">Comes off the live site</span>}
          </div>
        </li>
      ))}
      {changes.style.length > 0 && (
        <li className="change-item">
          <span className="change-badge change-edited">Edited</span>
          <div className="change-main">
            <strong>Website Style</strong>
            <ul>
              {changes.style.map((key) => (
                <li key={key}>{STYLE_LABELS[key] || key}</li>
              ))}
            </ul>
          </div>
        </li>
      )}
    </ul>
  );
}

// review: null while checking, the changes, or { error } / { unavailable }.
export default function PublishReview({ site, review, publishing, error, onPublish, onClose }) {
  const checking = review === null;
  const count = review?.count || 0;
  let title = "Publish your website?";
  let body;
  if (checking) {
    body = <p className="muted">Saving and checking what's changed…</p>;
  } else if (review.error) {
    body = <p className="error-text">{review.error}</p>;
  } else if (review.unavailable) {
    body = <p>Publish puts your latest pages and Website Style live at {publishedUrl(site)}.</p>;
  } else if (!review.published) {
    body = (
      <p>
        Your {review.page_count} {review.page_count === 1 ? "page goes" : "pages go"} live at <code>{publishedUrl(site)}</code>.
      </p>
    );
  } else if (count === 0) {
    title = "Nothing new to publish";
    body = <p>The live site already has your latest pages and Website Style. You can publish again anyway.</p>;
  } else {
    title = `Publish ${count} ${count === 1 ? "change" : "changes"}?`;
    body = (
      <>
        <p className="muted small">They go live at {publishedUrl(site)} right away.</p>
        <ChangeList changes={review} />
      </>
    );
  }
  const label = publishing ? "Publishing…" : review?.published && count > 0 ? `Publish ${count} ${count === 1 ? "change" : "changes"}` : "Publish";
  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={publishing}>
            Keep editing
          </button>
          <button type="button" className="btn btn-primary" onClick={onPublish} disabled={publishing || checking || !!review?.error}>
            {label}
          </button>
        </>
      }
    >
      {body}
      {!checking && review.published !== false && !review.error && (
        <p className="muted small">Schedule, news, staff, and Club Info changes are already live: they update the site by themselves.</p>
      )}
      {error ? <p className="error-text">{error}</p> : null}
    </Modal>
  );
}
