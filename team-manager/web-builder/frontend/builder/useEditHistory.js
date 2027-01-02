// COPY of frontend/src/components/builder/useEditHistory.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";

// Undo/redo of page and style edits and page deletes. A step holds the values
// to put back (page fields by id, site fields), or a page to restore
// (`deletedPage`) or delete again (`restoredPage`); those go to the server
// and finish later.

// Quick edits to the same thing (typing in one field, dragging a color)
// within this long count as one step; at most this many steps.
const UNDO_GROUP_MS = 1000;
const UNDO_LIMIT = 100;
// How long "Deleted ... Undo" stays up.
const TOAST_MS = 8000;

// The current values of some fields, to put back on undo.
export function pickFields(source, keys) {
  return Object.fromEntries(keys.map((k) => [k, source?.[k]]));
}

// The settings that differ between two versions of a block's props, so
// undo groups quick changes to one setting (typing) but not to several.
export function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])).join();
}

// latest: ref to {site, pages}. apply: {page(id, patch), site(patch),
// restorePage(page), removePage(id)}, changing state without recording.
export function useEditHistory(latest, apply) {
  const history = useRef({ undo: [], redo: [], key: null, at: 0 });
  const [size, setSize] = useState({ undo: 0, redo: 0 });
  const [toast, setToast] = useState(null); // { message, id }
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const busy = useRef(false); // a delete or restore is still on its way

  function sync() {
    const { undo, redo } = history.current;
    setSize({ undo: undo.length, redo: redo.length });
  }

  // Record a step before a change. A repeat `key` soon after joins the step;
  // null starts a new one.
  function remember(entry, key) {
    const h = history.current;
    const now = Date.now();
    setToast(null);
    if (key && key === h.key && now - h.at < UNDO_GROUP_MS) {
      h.at = now;
      return;
    }
    h.undo.push(entry);
    if (h.undo.length > UNDO_LIMIT) h.undo.shift();
    h.redo = [];
    h.key = key;
    h.at = now;
    sync();
  }

  // Undo or redo: put a step's values back, keeping what they replace for the
  // other direction. Pages deleted since are skipped.
  function step(from, to) {
    const h = history.current;
    if (busy.current) return;
    const entry = h[from].pop();
    if (!entry) return;
    if (entry.deletedPage || entry.restoredPage) {
      void pageStep(entry, from, to); // says itself if it fails
      return;
    }
    const { pages, site } = latest.current;
    const opposite = {};
    if (entry.pages) {
      opposite.pages = {};
      for (const [id, fields] of Object.entries(entry.pages)) {
        const page = pages.find((p) => p.page_id === id);
        if (!page) continue;
        opposite.pages[id] = pickFields(page, Object.keys(fields));
        applyRef.current.page(id, fields);
      }
    }
    if (entry.site) {
      opposite.site = pickFields(site, Object.keys(entry.site));
      applyRef.current.site(entry.site);
    }
    h[to].push(opposite);
    h.key = null;
    setToast(null);
    sync();
  }

  // A brought-back page gets a new id, so earlier steps for it follow.
  function renamePage(oldId, newId) {
    const h = history.current;
    for (const entry of [...h.undo, ...h.redo]) {
      if (entry.pages && oldId in entry.pages) {
        entry.pages[newId] = entry.pages[oldId];
        delete entry.pages[oldId];
      }
      if (entry.restoredPage === oldId) entry.restoredPage = newId;
    }
  }

  async function pageStep(entry, from, to) {
    const h = history.current;
    busy.current = true;
    setToast(null);
    try {
      if (entry.deletedPage) {
        const created = await applyRef.current.restorePage(entry.deletedPage);
        renamePage(entry.deletedPage.page_id, created.page_id);
        h[to].push({ restoredPage: created.page_id });
        setToast({ message: `Brought back “${created.title || "Untitled"}”`, id: Date.now() });
      } else {
        const removed = await applyRef.current.removePage(entry.restoredPage);
        h[to].push({ deletedPage: removed });
        setToast({ message: `Deleted “${removed.title || "Untitled"}”`, id: Date.now(), undo: to === "undo" });
      }
    } catch (e) {
      h[from].push(entry);
      setToast({ message: e.message || "That didn't work. Try again.", id: Date.now() });
    } finally {
      busy.current = false;
      h.key = null;
      sync();
    }
  }

  useEffect(() => {
    const id = toast ? setTimeout(() => setToast(null), TOAST_MS) : null;
    return () => clearTimeout(id);
  }, [toast]);

  return {
    remember,
    undo: () => step("undo", "redo"),
    redo: () => step("redo", "undo"),
    canUndo: size.undo > 0,
    canRedo: size.redo > 0,
    toast,
    setToast,
  };
}
