// COPY of frontend/src/components/builder/WebBuilder.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Web Builder (the "pages" action): the page outline or Website Style beside
// a live preview, autosave, undo, publishing. Editor.jsx keeps it mounted
// (hidden) while another of the role's screens shows.
import { useCallback, useRef, useState } from "react";
import { publishedUrl } from "../../../../frontend/src/common.js";
import { ConfirmModal, Icon, IconButton } from "../../../../frontend/src/components/ui.js";
import { BLOCK_TYPES, blockSummary } from "../blockTypes.js";
import { externalLink, resolveTheme, sortPages } from "../render/render.js";
import Preview from "../Preview.jsx";
import PublishReview from "../PublishReview.jsx";
import BlockMenu from "../BlockMenu.jsx";
import { SAVE_LABELS, useAutosave } from "./useAutosave.js";
import { pickFields, useEditHistory } from "./useEditHistory.js";
import { publishLabel, publishStatus } from "./publishStatus.js";
import { blockKind, blockName } from "./blockKinds.js";
import BlockSettings from "./BlockSettings.jsx";
import NewPageModal from "./NewPageModal.jsx";
import HelpModal from "./HelpModal.jsx";
import PageOutline from "./PageOutline.jsx";
import PageSettings from "./PageSettings.jsx";
import PublishMenu from "./PublishMenu.jsx";
import WebsiteStyle from "./WebsiteStyle.jsx";
import {
  blockOps, isPage, pageOps, savedHandler, useChanges, useModal, usePreviewEdits, usePublishing, useSelection, useUndoKeys,
} from "./builderOps.js";

// Where "Add a block" puts the new block, in words. insertAt can be left
// from a longer page.
function insertWhere(page, blocks, block, insertAt) {
  const at = Math.min(insertAt ?? (block ? blocks.indexOf(block) + 1 : blocks.length), blocks.length);
  const name = page?.title || "this page";
  if (!blocks.length) return `It's the first block on ${name}.`;
  if (at === 0) return `It goes at the top of ${name}.`;
  return `It goes after “${blockName(blocks[at - 1])}” on ${name}.`;
}

// Whether the block opens its page (its heading in the banner): "home",
// "page", or "".
function opensAs(page, block, blocks, theme) {
  if (blocks[0]?.id !== block.id) return "";
  if (!page.path) return "home";
  return theme.page_title || page.path.includes("/") ? "" : "page";
}

// A page that links to another website is only a menu item, with nothing to
// preview: the preview stays on the last ordinary page (or Home).
function usePreviewPage(pages, page) {
  const lastShownId = useRef(null);
  if (page && !page.link) lastShownId.current = page.page_id;
  if (page && !page.link) return page;
  return pages.find((p) => p.page_id === lastShownId.current && !p.link) || pages.find((p) => p.path === "") || null;
}

function useBuilder({ siteId, site, setSite, initialPages, publishes, hidden }) {
  const [pages, setPages] = useState(initialPages);
  const sel = useSelection(initialPages);
  // Anything saved since this editor opened, for the "not live" status when
  // the changes list isn't available.
  const [editedSinceLoad, setEditedSinceLoad] = useState(false);
  const [insertAt, setInsertAt] = useState(null); // an index into the page's blocks
  const [deleteId, setDeleteId] = useState(null); // the page "deletePage" asks about
  const modals = useModal();
  const [changes, setChanges, refreshChanges] = useChanges(siteId);
  const latest = useRef({ site, pages, pageId: sel.pageId });
  latest.current = { site, pages, pageId: sel.pageId };
  const autosave = useAutosave(siteId, latest, savedHandler({
    setSite, setPages, setPageId: sel.setPageId, latest, refreshChanges, selectPage: sel.selectPage,
  }));

  // Changes that don't record an undo step (undo itself uses these).
  function applyPage(id, patch) {
    setPages((all) => all.map((p) => (p.page_id === id ? { ...p, ...patch } : p)));
    autosave.markDirty({ pageId: id });
    setEditedSinceLoad(true);
  }
  function applySite(patch) {
    setSite((s) => ({ ...s, ...patch }));
    autosave.markDirty({ site: true });
    setEditedSinceLoad(true);
  }
  const history = useEditHistory(latest, {
    page: applyPage, site: applySite, restorePage: (gone) => pageActions.restorePage(gone), removePage: (id) => pageActions.removePage(id),
  });
  const pub = usePublishing({ siteId, autosave, setSite, setChanges, refreshChanges, setEditedSinceLoad, modals, publishes });

  const page = pages.find((p) => p.page_id === sel.pageId) || null;
  const blocks = page?.blocks || [];
  const block = blocks.find((b) => b.id === sel.blockId) || null;
  function updatePage(id, patch, key = `page:${id}:${Object.keys(patch).join()}`) {
    const current = latest.current.pages.find((p) => p.page_id === id);
    if (current) history.remember({ pages: { [id]: pickFields(current, Object.keys(patch)) } }, key);
    applyPage(id, patch);
  }
  function updateSite(patch, key = `site:${Object.keys(patch).join()}`) {
    history.remember({ site: pickFields(latest.current.site, Object.keys(patch)) }, key);
    applySite(patch);
  }
  // A block's edits: typing in one block's form groups by its key; moves,
  // adds, and deletes (no key) are a step each.
  const setBlocks = (next, key = null) => updatePage(sel.pageId, { blocks: next }, key);
  const blockActions = blockOps({
    ...sel, blocks, block, page, site, pages, insertAt, setInsertAt, latest, history, applyPage, setBlocks, setModal: modals.setModal,
  });
  const pageActions = pageOps({
    siteId, pages, latest, history, applyPage, autosave, setPages, setEditedSinceLoad, refreshChanges, selectPage: sel.selectPage, deleteId,
  });
  const preview = usePreviewEdits({ blocks, mode: sel.mode, history, selectBlock: sel.selectBlock, setBlocks, openAddBlock: blockActions.openAddBlock });
  useUndoKeys(!hidden, history);
  const theme = resolveTheme(site.theme);
  return {
    sel, pages, page, blocks, block, theme, changes, editedSinceLoad, insertAt, deleteId, setDeleteId, modals, autosave, history, pub,
    // Settings edits a block when one is selected (and still exists),
    // otherwise the page itself.
    editingBlock: sel.tab === "block" && !!block && !!BLOCK_TYPES[block.type],
    previewPage: usePreviewPage(pages, page),
    updatePage, updateSite, setBlocks, blockActions, pageActions, preview,
    setTheme: (patch) => updateSite({ theme: { ...theme, ...patch } }, `theme:${Object.keys(patch).join()}`),
  };
}

function BuilderTopBar({ site, b, canPublish }) {
  const { sel, history, autosave, pub } = b;
  const [statusKind, statusLabel] = publishStatus({ saveState: autosave.state, site, changes: b.changes, editedSinceLoad: b.editedSinceLoad });
  return (
    <header className="topbar">
      {/* Web Builder: Home, and its tools. */}
      <div className="topbar-left">
        <a className="icon-button home-icon" href="#/" aria-label="Home" title="Home">
          <Icon name="home" size={20} />
        </a>
        <strong className="builder-title">{site.name} website</strong>
        <div className="segmented builder-mode" role="tablist" aria-label="Web Builder">
          {[
            ["build", "Pages"],
            ["style", "Style"],
          ].map(([key, label]) => (
            <button type="button" key={key} role="tab" aria-selected={sel.mode === key} className={sel.mode === key ? "active" : ""} onClick={() => sel.setMode(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="topbar-right">
        <span className="undo-buttons">
          <IconButton icon="undo" label="Undo (⌘Z)" disabled={!history.canUndo} onClick={history.undo} />
          <IconButton icon="undo" label="Redo (⇧⌘Z)" className="redo-button" disabled={!history.canRedo} onClick={history.redo} />
        </span>
        <span className={`publish-status status-${statusKind}`} role="status" title={autosave.error || SAVE_LABELS[autosave.state]}>
          {statusLabel}
        </span>
        {site.published_at ? <a className="btn btn-ghost" href={publishedUrl(site)} target="_blank" rel="noreferrer">
            View live site
          </a> : null}
        {canPublish ? <button type="button" className="btn btn-primary" onClick={pub.openReview} disabled={pub.publishing}>
            {pub.publishing ? "Publishing…" : publishLabel({ site, changes: b.changes })}
          </button> : null}
        <PublishMenu site={site} canPublish={canPublish} onHelp={() => b.modals.open("help")} onUnpublish={() => b.modals.open("unpublish")} />
      </div>
    </header>
  );
}

// Someone else saved (or deleted) the page since it was opened.
function ConflictBanner({ autosave }) {
  const { conflict } = autosave;
  const saving = autosave.state === "saving";
  const deleted = conflict.kind === "deleted";
  return (
    <div className="banner-conflict" role="alert">
      <span>
        {deleted ? (
          <><strong>{conflict.title}</strong> was deleted somewhere else since you opened it, so your latest edits to it aren't saved.</>
        ) : (
          <>
            <strong>{conflict.title}</strong> was changed {conflict.by ? `by ${conflict.by}` : "in another window"} since you opened it,
            so your latest edits to it aren't saved.
          </>
        )}
      </span>
      <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={autosave.reloadTheirs}>
        {deleted ? "Reload (let it go)" : "Reload to get their version"}
      </button>
      <button type="button" className="btn btn-sm" disabled={saving} onClick={autosave.keepMine}>
        {deleted ? "Keep it (save mine as a new page)" : "Keep mine (replace theirs)"}
      </button>
    </div>
  );
}

// The page being edited and its blocks. A selected block's settings open
// right under it, the page's under its name.
function OutlinePanel({ site, clubData, b }) {
  const { sel, page, pages, blocks, block, editingBlock, blockActions: ba, pageActions: pa } = b;
  // A page's own settings (title, address, ...), under its name. The button
  // by the name also closes them; `keep` only opens.
  function openPageSettings(id, keep = false) {
    const open = !keep && id === sel.pageId && sel.pageSettingsOpen && !editingBlock;
    sel.selectPage(id);
    sel.setPageSettingsOpen(!open);
  }
  return (
    <aside className="panel panel-left builder-panel" hidden={sel.mode === "style"} aria-label="Pages and blocks">
      <PageOutline
        pages={pages}
        pageId={sel.pageId}
        siteName={site.name}
        blocks={blocks}
        selectedBlockId={editingBlock ? sel.blockId : null}
        pageSettingsOpen={sel.pageSettingsOpen && !editingBlock}
        onSelectPage={sel.selectPage}
        onPageSettings={openPageSettings}
        onDeletePage={(id) => {
          b.setDeleteId(id); // asked about before it goes
          b.modals.open("deletePage");
        }}
        onMovePage={pa.movePage}
        onMovePageTo={pa.movePageTo}
        onAddPage={() => b.modals.setModal("addPage")}
        onAddDivider={pa.addDivider}
        onRenameDivider={(id, title) => b.updatePage(id, { title })}
        onToggleChild={(id) => {
          const p = pages.find((x) => x.page_id === id);
          if (p) b.updatePage(id, { child: p.child !== true });
        }}
        onSelectBlock={sel.selectBlock}
        onCloseBlock={() => sel.setBlockId(null)}
        onMoveBlock={ba.moveBlock}
        onMoveBlockTo={ba.moveBlockTo}
        onMoveBlockToPage={ba.moveBlockToPage}
        onDuplicateBlock={ba.duplicateBlock}
        onRemoveBlock={ba.removeBlock}
        onAddBlock={ba.openAddBlock}
        blockSettings={
          editingBlock && (
            <BlockSettings
              block={block}
              opens={opensAs(page, block, blocks, b.theme)}
              theme={b.theme}
              clubData={clubData}
              onChange={(next, key) => b.setBlocks(blocks.map((x) => (x.id === block.id ? next : x)), key)}
            />
          )
        }
        pageSettings={page && <PageSettings page={page} pages={pages} site={site} updatePage={b.updatePage} />}
      />
    </aside>
  );
}

function PreviewToolbar({ b, device, setDevice }) {
  const { sel, page } = b;
  return (
    <div className="preview-toolbar">
      <div className="preview-toolbar-left">
        {/* Pages mode picks the page in the side panel. */}
        {sel.mode === "style" ? (
          <select className="page-picker" aria-label="Page to preview" value={sel.pageId || ""} onChange={(e) => sel.selectPage(e.target.value)}>
            {sortPages(b.pages).filter(isPage).map((p) => (
              <option key={p.page_id} value={p.page_id}>
                {p.title || "Untitled"} · /{p.path}
              </option>
            ))}
          </select>
        ) : (
          <span className="preview-hint">{page?.link ? "" : "Click a block to edit it"}</span>
        )}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout */}
      <div className="device-toggle" role="group" aria-label="Preview size">
        {["desktop", "mobile"].map((d) => (
          <button type="button" key={d} className={device === d ? "active" : ""} aria-pressed={device === d} onClick={() => setDevice(d)}>
            {d === "desktop" ? "Desktop" : "Phone"}
          </button>
        ))}
      </div>
    </div>
  );
}

const ignoreBlockClick = () => null; // in Style, a click on a block does nothing

function PreviewPane({ site, clubData, b }) {
  const { sel, block } = b;
  const [device, setDevice] = useState("desktop");
  const build = sel.mode === "build";
  // A menu link clicked in the preview (which swallows clicks): link pages
  // open in a new tab, as published; the page is selected.
  const pagesRef = useRef(b.pages);
  pagesRef.current = b.pages;
  const { selectPage } = sel;
  const selectPageFromPreview = useCallback((id) => {
    const link = externalLink(pagesRef.current.find((p) => p.page_id === id));
    if (link) window.open(link, "_blank", "noopener,noreferrer");
    selectPage(id);
  }, [selectPage]);
  return (
    <main className="preview-pane">
      <PreviewToolbar b={b} device={device} setDevice={setDevice} />
      {b.page ? (
        <Preview
          site={site}
          pages={b.pages}
          page={b.previewPage}
          news={clubData.news}
          staff={clubData.staff}
          schedule={clubData.schedule}
          teams={clubData.teams}
          players={clubData.players}
          locations={clubData.locations}
          albums={clubData.albums}
          sponsors={clubData.sponsors}
          sponsorTiers={clubData.sponsor_tiers}
          sponsorLevels={clubData.sponsor_levels}
          programs={clubData.public_programs}
          selectedBlockId={build ? sel.blockId : null}
          selectedLabel={build && block && BLOCK_TYPES[block.type] ? [blockKind(block), blockSummary(block)].filter(Boolean).join(" · ") : ""}
          device={device}
          // In Style, clicking the preview doesn't leave Style.
          onSelectBlock={build ? sel.selectBlock : ignoreBlockClick}
          onInsertBlock={build ? b.preview.insertBlockAfter : undefined}
          onBlockAction={build ? b.blockActions.blockAction : undefined}
          onDropBlock={build ? b.blockActions.dropBlock : undefined}
          onEditText={build ? b.preview.editTextInPreview : undefined}
          onSelectPage={selectPageFromPreview}
        />
      ) : (
        <p className="muted">This club has no pages.</p>
      )}
    </main>
  );
}

function BuilderToast({ history }) {
  if (!history.toast) return null;
  return (
    <div className="toast" role="status" key={history.toast.id}>
      <span>{history.toast.message}</span>
      {history.toast.undo ? <button type="button" className="btn btn-sm" onClick={history.undo}>
          Undo
        </button> : null}
      <button type="button" className="icon-btn toast-close" aria-label="Dismiss" onClick={() => history.setToast(null)}>
        ×
      </button>
    </div>
  );
}

function BuilderModals({ siteId, site, b }) {
  const { modals, pub } = b;
  const close = () => modals.setModal(null);
  switch (modals.modal) {
    case "publish":
      return <PublishReview site={site} review={pub.review} publishing={pub.publishing} error={pub.publishError}
        onPublish={pub.confirmPublish} onClose={() => !pub.publishing && close()} />;
    case "addPage":
      return <NewPageModal siteId={siteId} onClose={close} onCreated={(created) => {
        b.pageActions.pageCreated(created);
        close();
      }} />;
    case "addBlock":
      return <BlockMenu where={insertWhere(b.page, b.blocks, b.block, b.insertAt)} theme={b.theme} onAdd={b.blockActions.addBlock} onClose={close} />;
    case "help":
      return <HelpModal site={site} onClose={close} />;
    case "deletePage":
      return (
        <ConfirmModal
          title={`Delete “${b.pages.find((p) => p.page_id === b.deleteId)?.title || "Untitled"}”?`}
          message="The page and its blocks are deleted. You can undo this right after. It disappears from the live site the next time you publish."
          confirmLabel="Delete page" busy={modals.busy} error={modals.error}
          onConfirm={() => modals.run(b.pageActions.deletePage)} onClose={close}
        />
      );
    case "unpublish":
      return (
        <ConfirmModal
          title="Unpublish this site?"
          message="The live site goes offline right away. Your pages are kept, and you can publish again any time."
          confirmLabel="Unpublish" busy={modals.busy} error={modals.error}
          onConfirm={() => modals.run(pub.unpublish)} onClose={close}
        />
      );
    default:
      return null;
  }
}

export default function WebBuilder(props) {
  const { siteId, site, clubData, canPublish, hidden } = props;
  const b = useBuilder(props);
  const { sel, autosave, pub } = b;
  return (
    <>
      {hidden ? null : <BuilderTopBar site={site} b={b} canPublish={canPublish} />}
      {pub.publishError || autosave.error ? <div className="banner-error">{pub.publishError || `Couldn't save: ${autosave.error}`}</div> : null}
      {!hidden && autosave.conflict ? <ConflictBanner autosave={autosave} /> : null}
      <div className={sel.mode === "style" ? "editor-body style-mode" : "editor-body"} hidden={hidden}>
        {sel.mode === "style" && (
          <aside className="panel style-panel" aria-label="Website Style">
            <WebsiteStyle site={site} theme={b.theme} setTheme={b.setTheme} updateSite={b.updateSite} />
          </aside>
        )}
        <OutlinePanel site={site} clubData={clubData} b={b} />
        <PreviewPane site={site} clubData={clubData} b={b} />
      </div>
      <BuilderToast history={b.history} />
      <BuilderModals siteId={siteId} site={site} b={b} />
    </>
  );
}
