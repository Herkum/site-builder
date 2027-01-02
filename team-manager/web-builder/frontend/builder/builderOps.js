// COPY of frontend/src/components/builder/builderOps.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Web Builder's actions (WebBuilder.jsx): blocks, pages, publishing, typing
// in the preview, the undo keys. The factories take what they need from the
// builder's current render, as its own functions did.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../../frontend/src/common.js";
import { sortPages } from "../render/render.js";
import { recreatedPage, restoredFields } from "./autosave.js";
import { blockName, newBlockOf } from "./blockKinds.js";
import { applyInlineEdit, startInlineEdit } from "./inlineEdit.js";

// Divider pages are only menu lines or labels: never opened or given blocks.
export const isPage = (p) => p?.divider !== true;
export const firstPage = (pages) => sortPages(pages).find(isPage)?.page_id ?? null;

// A save's new updated_at goes back on the page or site, without counting as
// an edit, so the next save is checked against it (useAutosave's onSaved).
export function savedHandler({ setSite, setPages, setPageId, latest, refreshChanges, selectPage }) {
  return (kind, id, saved, edited) => {
    if (kind === "reloadStyle") {
      setSite((s) => ({ ...s, theme: saved.theme, theme_updated_at: saved.theme_updated_at }));
      refreshChanges();
    }
    if (kind === "reloadPage") {
      setPages((all) => (saved ? all.map((p) => (p.page_id === id ? saved : p)) : all.filter((p) => p.page_id !== id)));
      if (!saved && latest.current.pageId === id) {
        selectPage(latest.current.pages.find((p) => p.path === "" && p.page_id !== id)?.page_id ?? null);
      }
      refreshChanges();
    }
    if (kind === "page" && saved?.updated_at !== undefined) {
      setPages((all) => all.map((p) => (p.page_id === id ? { ...p, updated_at: saved.updated_at } : p)));
    }
    if (kind === "site" && saved?.theme_updated_at !== undefined) {
      setSite((s) => ({ ...s, theme_updated_at: saved.theme_updated_at }));
    }
    // A page deleted elsewhere, saved again as a new page: swap it in.
    if (kind === "recreated" && saved) {
      setPages((all) => all.map((p) => (p.page_id !== id ? p : edited ? recreatedPage(p, saved) : saved)));
      setPageId((current) => (current === id ? saved.page_id : current));
      refreshChanges();
    }
  };
}

// The page and block picked, and what the side panel shows.
export function useSelection(initialPages) {
  const [pageId, setPageId] = useState(() => firstPage(initialPages));
  const [blockId, setBlockId] = useState(null);
  const [tab, setTab] = useState("page"); // what Settings edits: "block" | "page"
  // Web Builder's two modes: "build" (pages and blocks) or "style" (the
  // website's default style and other site-wide settings).
  const [mode, setMode] = useState("build");
  // A block's settings open under it in the side panel; the page's, under its
  // name, when this is on.
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);
  const selectBlock = useCallback((id) => {
    setBlockId(id);
    setTab("block");
    setPageSettingsOpen(false);
    setMode("build"); // a block clicked in the preview opens its form
  }, []);
  const selectPage = useCallback((id) => {
    setPageId(id);
    setBlockId(null);
    setTab("page");
    setPageSettingsOpen(false);
  }, []);
  return { pageId, setPageId, blockId, setBlockId, tab, setTab, mode, setMode, pageSettingsOpen, setPageSettingsOpen, selectBlock, selectPage };
}

// The open dialog: "addPage" | "addBlock" | "deletePage" | "unpublish" |
// "publish" | "help", and a confirm's busy and error.
export function useModal() {
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function open(name) {
    setError("");
    setModal(name);
  }
  async function run(act) {
    setBusy(true);
    setError("");
    try {
      await act();
      setModal(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return { modal, setModal, busy, error, open, run };
}

// What's changed since the last Publish (api.getChanges), for the status and
// the review; "unavailable" if the API can't say.
export function useChanges(siteId) {
  const [changes, setChanges] = useState(null);
  function refreshChanges() {
    api.getChanges(siteId).then(setChanges, () => setChanges("unavailable"));
  }
  return [changes, setChanges, refreshChanges];
}

export function blockOps(ed) {
  const { blocks, setBlocks, history } = ed;

  function openAddBlock(index) {
    if (ed.page?.link) return; // a link to another website has no blocks
    ed.setInsertAt(index);
    ed.setModal("addBlock");
  }

  // `kind`: one of BLOCK_KINDS (blockKinds.js).
  function addBlock(kind) {
    const created = newBlockOf(kind, ed.site, ed.pages);
    const at = ed.insertAt ?? (ed.block ? blocks.indexOf(ed.block) + 1 : blocks.length);
    setBlocks([...blocks.slice(0, at), created, ...blocks.slice(at)]);
    ed.setBlockId(created.id);
    ed.setTab("block");
    ed.setPageSettingsOpen(false);
    ed.setModal(null);
  }

  // A dragged block dropped at `to` (an index between blocks).
  function moveBlockTo(from, to) {
    const target = to > from ? to - 1 : to;
    if (target === from) return;
    const next = [...blocks];
    const [moved] = next.splice(from, 1);
    next.splice(target, 0, moved);
    setBlocks(next);
  }

  function moveBlock(index, delta) {
    moveBlockTo(index, delta > 0 ? index + delta + 1 : index + delta);
  }

  // Move a block to the end of another page (one undo step).
  function moveBlockToPage(index, targetId) {
    const { pageId } = ed;
    const from = ed.latest.current.pages.find((p) => p.page_id === pageId);
    const target = ed.latest.current.pages.find((p) => p.page_id === targetId);
    if (!from || !target || target.link || target.divider || targetId === pageId) return;
    const moved = (from.blocks || [])[index];
    if (!moved) return;
    history.remember({ pages: { [pageId]: { blocks: from.blocks }, [targetId]: { blocks: target.blocks || [] } } }, null);
    ed.applyPage(pageId, { blocks: from.blocks.filter((_, i) => i !== index) });
    ed.applyPage(targetId, { blocks: [...(target.blocks || []), moved] });
    if (moved.id === ed.blockId) ed.setBlockId(null);
    history.setToast({ message: `Moved “${blockName(moved)}” to the end of ${target.title || "Untitled"}`, id: Date.now(), undo: true });
  }

  function duplicateBlock(index) {
    const copy = { ...structuredClone(blocks[index]), id: crypto.randomUUID() };
    setBlocks([...blocks.slice(0, index + 1), copy, ...blocks.slice(index + 1)]);
    ed.setBlockId(copy.id);
    ed.setTab("block");
  }

  function removeBlock(index) {
    const removed = blocks[index];
    if (removed.id === ed.blockId) ed.setBlockId(null);
    setBlocks(blocks.filter((_, i) => i !== index));
    history.setToast({ message: `Deleted “${blockName(removed)}”`, id: Date.now(), undo: true });
  }

  // The selected block's toolbar in the preview.
  function blockAction(kind, id) {
    const index = blocks.findIndex((b) => b.id === id);
    if (index < 0) return;
    if (kind === "up") moveBlock(index, -1);
    else if (kind === "down") moveBlock(index, 1);
    else if (kind === "duplicate") duplicateBlock(index);
    else if (kind === "delete") removeBlock(index);
  }

  // A block dragged onto another in the preview: before or after it.
  function dropBlock(id, targetId, after) {
    const from = blocks.findIndex((b) => b.id === id);
    const target = blocks.findIndex((b) => b.id === targetId);
    if (from < 0 || target < 0) return;
    moveBlockTo(from, after ? target + 1 : target);
  }

  return { openAddBlock, addBlock, moveBlockTo, moveBlock, moveBlockToPage, duplicateBlock, removeBlock, blockAction, dropBlock };
}

export function pageOps(ed) {
  const { siteId, history } = ed;

  // Made or removed on the server: an edit, and the changes list is stale.
  function touched() {
    ed.setEditedSinceLoad(true);
    ed.refreshChanges();
  }

  // Move the page at `from` (in page order) to before the page now at `to`
  // (pages.length: the end), as dragging in the outline does.
  function movePageTo(from, to) {
    const sorted = sortPages(ed.pages);
    if (from < 0 || from >= sorted.length || to === from || to === from + 1) return;
    const [moved] = sorted.splice(from, 1);
    sorted.splice(to > from ? to - 1 : to, 0, moved);
    // Renumber everything so ties from older data can't make the move a
    // no-op; the whole move is one undo step.
    const changed = sorted.filter((p, i) => p.order !== i);
    history.remember({ pages: Object.fromEntries(changed.map((p) => [p.page_id, { order: p.order }])) }, null);
    sorted.forEach((p, i) => {
      if (p.order !== i) ed.applyPage(p.page_id, { order: i });
    });
  }

  function movePage(id, delta) {
    const index = sortPages(ed.pages).findIndex((p) => p.page_id === id);
    const target = index + delta;
    if (target < 0 || target >= ed.pages.length) return;
    movePageTo(index, delta > 0 ? target + 1 : target);
  }

  // Delete a page on the server; resolves to the page as it was (with any
  // unsaved edits), so undo can bring it back. No undo step of its own.
  async function removePage(id) {
    const saveError = await ed.autosave.flush();
    if (saveError) throw new Error(saveError);
    const gone = ed.latest.current.pages.find((p) => p.page_id === id);
    if (!gone) throw new Error("That page is already gone.");
    await api.deletePage(siteId, id, ed.autosave.version(id) ?? gone.updated_at);
    ed.autosave.forgetPage(id);
    touched();
    const remaining = ed.latest.current.pages.filter((p) => p.page_id !== id);
    ed.setPages(remaining);
    if (id === ed.latest.current.pageId) ed.selectPage(firstPage(remaining));
    return structuredClone(gone);
  }

  // Undo of a delete: make the page again, with its title, address, menu
  // setting, search summary, place in the order and blocks. It gets a new id.
  async function restorePage(gone) {
    const created = await api.createPage(siteId, restoredFields(gone));
    ed.setPages((all) => [...all, created]);
    touched();
    if (isPage(created)) ed.selectPage(created.page_id);
    return created;
  }

  // A divider in the menu: a line, or its title as a small label. It goes
  // at the end; drag it into place.
  async function addDivider() {
    try {
      const created = await api.createPage(siteId, { divider: true, title: "" });
      ed.setPages((all) => [...all, created]);
      touched();
    } catch (e) {
      history.setToast({ message: e.message, id: Date.now() });
    }
  }

  async function deletePage() {
    const gone = await removePage(ed.deleteId);
    history.remember({ deletedPage: gone }, null);
    history.setToast({ message: `Deleted “${gone.title || "Untitled"}”`, id: Date.now(), undo: true });
  }

  // A page made from New page: shown and selected.
  function pageCreated(created) {
    ed.setPages((all) => [...all, created]);
    touched();
    ed.selectPage(created.page_id);
  }

  return { movePage, movePageTo, removePage, restorePage, addDivider, deletePage, pageCreated };
}

// Publishing: the review (save, then list what's changed), Publish, Unpublish.
export function usePublishing({ siteId, autosave, setSite, setChanges, refreshChanges, setEditedSinceLoad, modals, publishes }) {
  // The review dialog's list: null while it saves and checks.
  const [review, setReview] = useState(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");

  // Publish; true if it went live.
  async function publish() {
    setPublishing(true);
    setPublishError("");
    try {
      const saveError = await autosave.flush();
      if (saveError) throw new Error(`Nothing was published because some changes couldn't be saved: ${saveError}`);
      const result = await api.publish(siteId);
      setSite((s) => ({ ...s, published_at: result.published_at }));
      setEditedSinceLoad(false);
      setChanges((c) => (c && c !== "unavailable" ? { ...c, published: true, pages: [], style: [], count: 0 } : c));
      refreshChanges();
      return true;
    } catch (e) {
      setPublishError(e.message);
      return false;
    } finally {
      setPublishing(false);
    }
  }

  async function openReview() {
    setPublishError("");
    setReview(null);
    modals.open("publish");
    const saveError = await autosave.flush();
    if (saveError) {
      setReview({ error: `Some changes couldn't be saved, so nothing can be published yet: ${saveError}` });
      return;
    }
    try {
      const listed = await api.getChanges(siteId);
      setChanges(listed);
      setReview(listed);
    } catch {
      setReview({ unavailable: true });
    }
  }

  async function confirmPublish() {
    if (await publish()) modals.setModal(null);
  }

  async function unpublish() {
    await api.unpublish(siteId);
    setSite((s) => {
      const { published_at, ...rest } = s; // eslint-disable-line no-unused-vars
      return rest;
    });
    refreshChanges();
  }

  // What's changed: once the club loads, then after each save settles. Only
  // those who publish (the publish Lambda answers 403 to anyone else).
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshes after each finished save, not on every render
  useEffect(() => {
    const id = publishes && autosave.state === "saved" ? setTimeout(refreshChanges, 500) : null;
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishes, autosave.state]);

  return { review, publishing, publishError, openReview, confirmPublish, unpublish };
}

// "+ Add block here" and typing in the preview (inlineEdit.js). The preview
// gets stable callbacks; they call this render's handlers.
export function usePreviewEdits({ blocks, mode, history, selectBlock, setBlocks, openAddBlock }) {
  const fromPreview = useRef({});
  const inlineSession = useRef(null);
  // After that block, or at the top.
  fromPreview.current.insert = (afterId) => {
    const index = afterId ? blocks.findIndex((b) => b.id === afterId) + 1 : 0;
    if (afterId && index === 0) return; // that block is gone
    openAddBlock(index);
  };
  // "start" checks the element and opens the settings, "edit" saves (one
  // undo step), "end" finishes. False refuses.
  fromPreview.current.text = (message) => {
    if (message.sb === "edit-start") {
      const target = blocks.find((b) => b.id === message.blockId);
      const session = mode === "build" ? startInlineEdit(target, message) : null;
      inlineSession.current = session;
      if (!session) {
        history.setToast({ message: "That text comes from elsewhere: change it in the block's Settings.", id: Date.now() });
        return false;
      }
      selectBlock(target.id);
      return true;
    }
    const session = inlineSession.current;
    if (!session) return false;
    if (message.sb === "edit-end") {
      inlineSession.current = null;
      return true;
    }
    const target = blocks.find((b) => b.id === session.blockId);
    if (!target) return false;
    const props = applyInlineEdit(session, target.props || {}, String(message.text || ""));
    setBlocks(blocks.map((b) => (b.id === target.id ? { ...b, props } : b)), `inline:${target.id}:${session.role}:${session.index ?? 0}`);
    return true;
  };
  const insertBlockAfter = useCallback((afterId) => fromPreview.current.insert(afterId), []);
  const editTextInPreview = useCallback((message) => fromPreview.current.text(message), []);
  return { insertBlockAfter, editTextInPreview };
}

// ⌘Z / Ctrl+Z undoes, ⇧⌘Z / Ctrl+Y redoes, while Web Builder shows. Not while
// typing in a text box: that has its own undo.
export function useUndoKeys(active, history) {
  const shortcuts = useRef({});
  shortcuts.current = { undo: history.undo, redo: history.redo };
  useEffect(() => {
    function onKey(e) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      if (e.target.closest?.('textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="color"])')) return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) shortcuts.current.redo();
      else shortcuts.current.undo();
    }
    if (active) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
}
