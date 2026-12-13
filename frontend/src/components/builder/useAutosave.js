import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api.js";

export const SAVE_DELAY_MS = 800;
export const SAVE_LABELS = {
  saved: "All changes saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Couldn't save",
  conflict: "Changed elsewhere",
};

// What a page save sends. base_updated_at is the version this editor last
// saw: if someone else saved the page since, the server refuses with a
// conflict instead of overwriting their work (pages Lambda). Left out when
// the user chose to keep their own version.
function pageFields(page, force) {
  const { title, path, description, showInNav, order, blocks } = page;
  return { title, path, description, showInNav, order, blocks, ...(force ? {} : { base_updated_at: page.updated_at ?? null }) };
}

// What Web Builder saves for the club: its look (and the theme's version,
// as for pages). The club's name, description, and icon are Club Info
// (admins), saved there.
function siteFields(site, force) {
  const { theme } = site;
  return { theme, ...(force ? {} : { base_theme_updated_at: site.theme_updated_at ?? null }) };
}

// Edits apply to local state immediately (so the preview is live) and are
// written back in the background: anything changed is marked dirty and
// flushed SAVE_DELAY_MS after the last edit, one save at a time. flush()
// resolves to the last save error, or "" when everything is saved.
//
// Two people editing at once: a save someone else's newer save would
// overwrite comes back as a conflict. That page (or the style) stops
// saving and `conflict` says who and what; keepMine() saves this version
// over theirs, and the editor offers reloading to get theirs instead.
// onSaved(kind, id, saved) passes the server's new version back.
export function useAutosave(siteId, latest, onSaved) {
  const dirty = useRef({ site: false, pages: new Set() });
  const force = useRef(new Set()); // "site" or page ids: save without the version check
  const timer = useRef(null);
  const saving = useRef(null);
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  const [state, setState] = useState("saved");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(null); // { kind: "site" | "page", id, by, title }

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    while (saving.current) await saving.current;
    const { site: siteDirty, pages: pageIds } = dirty.current;
    if (!siteDirty && pageIds.size === 0) return "";
    dirty.current = { site: false, pages: new Set() };
    setState("saving");

    saving.current = (async () => {
      const { site, pages } = latest.current;
      const failedPages = new Set();
      let failedSite = false;
      let lastError = "";
      let clash = null;
      const isClash = (e) => e.status === 409 && e.data?.conflict;
      if (siteDirty) {
        try {
          const saved = await api.updateSite(siteId, siteFields(site, force.current.has("site")));
          force.current.delete("site");
          savedRef.current?.("site", null, saved);
        } catch (e) {
          if (isClash(e)) clash = { kind: "site", id: null, by: e.data.updated_by || "", title: "Website Style" };
          else {
            failedSite = true;
            lastError = e.message;
          }
        }
      }
      for (const pageId of pageIds) {
        const page = pages.find((p) => p.page_id === pageId);
        if (!page) continue;
        try {
          const saved = await api.updatePage(siteId, pageId, pageFields(page, force.current.has(pageId)));
          force.current.delete(pageId);
          savedRef.current?.("page", pageId, saved);
        } catch (e) {
          if (isClash(e)) clash = { kind: "page", id: pageId, by: e.data.updated_by || "", title: page.title || "Untitled" };
          else {
            failedPages.add(pageId);
            lastError = e.message;
          }
        }
      }
      // Failed saves stay dirty and are retried with the next edit; a
      // conflict waits for the user's choice.
      if (failedSite) dirty.current.site = true;
      failedPages.forEach((id) => dirty.current.pages.add(id));
      if (clash) setConflict(clash);
      setError(lastError);
      const stillDirty = dirty.current.site || dirty.current.pages.size > 0;
      setState(clash ? "conflict" : lastError ? "error" : stillDirty ? "unsaved" : "saved");
      return clash ? `${clash.title} was changed somewhere else.` : lastError;
    })();
    const saveError = await saving.current;
    saving.current = null;
    return saveError;
  }, [siteId, latest]);

  const markDirty = useCallback(
    ({ site = false, pageId = null }) => {
      if (site) dirty.current.site = true;
      if (pageId) dirty.current.pages.add(pageId);
      setState((s) => (s === "error" || s === "conflict" ? s : "unsaved"));
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  const forgetPage = useCallback((pageId) => dirty.current.pages.delete(pageId), []);

  // Save this editor's version over the other one.
  const keepMine = useCallback(() => {
    if (!conflict) return;
    const key = conflict.kind === "site" ? "site" : conflict.id;
    force.current.add(key);
    setConflict(null);
    setState("unsaved");
    if (conflict.kind === "site") dirty.current.site = true;
    else dirty.current.pages.add(conflict.id);
    flush();
  }, [conflict, flush]);

  useEffect(() => {
    const warn = (e) => {
      if (dirty.current.site || dirty.current.pages.size > 0 || saving.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return { state, error, conflict, markDirty, flush, forgetPage, keepMine };
}
