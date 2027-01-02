// COPY of frontend/src/components/builder/EditingHeader.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// The top of Settings: a page's header (grey), or for one of its blocks
// just the way back to the page (the tab says "Block settings").
export default function EditingHeader({ page, block, onBackToPage }) {
  if (!block) {
    return (
      <div className="edit-context edit-context-page">
        <span className="edit-context-icon" aria-hidden="true">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7" />
          </svg>
        </span>
        <span className="edit-context-text">
          <span className="edit-context-kind">Page</span>
          <strong>{page.title || "Untitled"}</strong>
          <span className="edit-context-sub">{page.path ? `/${page.path}/` : "/ · the home page"}</span>
        </span>
      </div>
    );
  }
  return (
    <button type="button" className="edit-back" onClick={onBackToPage}>
      ← {page.title || "Untitled"} page
    </button>
  );
}
