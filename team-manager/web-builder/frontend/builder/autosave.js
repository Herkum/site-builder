// COPY of frontend/src/components/builder/autosave.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// A page save. base_updated_at is the version this editor saw, so the server
// refuses rather than overwrite a newer save; omitted for "keep mine".
const HTTPS_LINK_RE = /^https:\/\/[^ \t\n\r\f"'<>]+$/;

function pageFields(page, force, version) {
  const { title, path, description, showInNav, order, blocks } = page;
  // A sub-menu page (under the page above it in the menu).
  const child = page.child === true;
  // "Link to another website": sent once it's a whole https address (or
  // cleared), so a half-typed one isn't refused on every keystroke.
  const link = (page.link || "").trim();
  const linkField = !link || HTTPS_LINK_RE.test(link) ? { link } : {};
  return { title, path, description, showInNav, order, child, blocks, ...linkField, ...(force ? {} : { base_updated_at: version ?? null }) };
}

// What Web Builder saves for the club: its look (and the theme's version,
// as for pages). The club's name, description, and icon are Club Info
// (admins), saved there.
function siteFields(site, force, version) {
  const { theme } = site;
  return { theme, ...(force ? {} : { base_theme_updated_at: version ?? null }) };
}

export function restoredFields(page) {
  return { ...pageFields(page, true), link: page.link || "", divider: page.divider === true, blocks: page.blocks || [] };
}

export function recreatedPage(page, created) {
  return {
    ...page, page_id: created.page_id, updated_at: created.updated_at,
    path: page.divider ? created.path : page.path,
  };
}

// What to save under `key`: the site, a page, or a page recreated before
// React drew its new ID (`replacements`).
function itemFor({ site, pages }, replacements, key) {
  if (key === "site") return site;
  const item = pages.find((p) => p.page_id === key);
  if (item || !replacements.has(key)) return item;
  const { oldId, created } = replacements.get(key);
  const old = pages.find((p) => p.page_id === oldId);
  return old ? recreatedPage(old, created) : undefined;
}

// A refused save that needs the person's decision (someone else saved, or
// the page was deleted elsewhere), or null for any other error.
function conflictOf(e, key, item) {
  const site = key === "site";
  const deleted = !site && e.status === 404 && e.data?.deleted;
  if (!deleted && !(e.status === 409 && e.data?.conflict)) return null;
  return {
    kind: site ? "site" : deleted ? "deleted" : "page", id: site ? null : key,
    by: e.data.updated_by || "", title: site ? "Website Style" : item.title || "Untitled",
  };
}

// Serialize saves and conflict decisions. A conflicted item stays out of
// automatic retries until the user chooses which version to keep.
export function createAutosave(api, siteId, latest, onSaved, notify) {
  const dirty = new Set();
  const conflicts = new Map();
  const versions = new Map();
  // A queued flush can run before React renders a recreated page's new ID.
  const replacements = new Map();
  let running = null;
  let error = "";

  function status() {
    const conflict = conflicts.values().next().value || null;
    const state = running ? "saving" : conflict ? "conflict" : error ? "error" : dirty.size ? "unsaved" : "saved";
    return { state, conflict, error };
  }

  function markDirty({ site, pageId }) {
    const key = site ? "site" : pageId;
    dirty.add(key);
    notify(status());
  }

  function forgetPage(id) {
    dirty.delete(id);
    conflicts.delete(id);
    versions.delete(id);
    replacements.delete(id);
    notify(status());
  }

  async function save(key, force) {
    const site = key === "site";
    const item = itemFor(latest.current, replacements, key);
    replacements.delete(key);
    if (!item) return;
    const field = site ? "theme_updated_at" : "updated_at";
    const base = versions.get(key) ?? item[field];
    try {
      const saved = site
        ? await api.updateSite(siteId, siteFields(item, force, base))
        : await api.updatePage(siteId, key, pageFields(item, force, base));
      if (saved?.[field] !== undefined) versions.set(key, saved[field]);
      onSaved(site ? "site" : "page", site ? null : key, saved);
      conflicts.delete(key);
    } catch (e) {
      const conflict = conflictOf(e, key, item);
      if (conflict) {
        conflicts.set(key, conflict);
      } else {
        dirty.add(key);
        error = e.message;
      }
    }
  }

  async function resolve(choice, conflict) {
    const key = conflict.id ?? "site";
    if (conflicts.get(key) !== conflict) return;
    if (dirty.has(key)) return;
    if (choice === "theirs") {
      const data = await api.getSite(siteId);
      // An edit during the fetch needs a fresh decision.
      if (dirty.has(key) || !conflicts.has(key)) return;
      if (key === "site") onSaved("reloadStyle", null, data.site);
      else onSaved("reloadPage", key, data.pages.find((p) => p.page_id === key));
      forgetPage(key);
    } else if (conflict.kind === "deleted") {
      const page = latest.current.pages.find((p) => p.page_id === key);
      if (!page) {
        forgetPage(key);
        return;
      }
      const created = await api.createPage(siteId, restoredFields(page));
      const edited = dirty.has(key);
      forgetPage(key);
      if (edited) {
        replacements.set(created.page_id, { oldId: key, created });
        dirty.add(created.page_id);
      }
      onSaved("recreated", key, created, edited);
    } else {
      await save(key, true);
    }
  }

  async function batch(choice, conflict) {
    error = "";
    if (choice && conflict) dirty.delete(conflict.id ?? "site");
    const keys = [...dirty].filter((key) => !conflicts.has(key));
    for (const key of keys) {
      if (dirty.delete(key)) await save(key, false);
    }
    if (choice && !error) await resolve(choice, conflict);
  }

  async function flush(choice, conflict) {
    while (running) await running;
    running = Promise.resolve().then(() => batch(choice, conflict)).catch((e) => {
      error = e.message;
    });
    notify(status());
    await running;
    running = null;
    const result = status();
    notify(result);
    if (error) return error;
    if (result.conflict) return `${result.conflict.title} was changed somewhere else.`;
    return dirty.size ? "Changes are still pending." : "";
  }

  return { markDirty, forgetPage, flush, status, version: (id) => versions.get(id), pending: () => Boolean(running || dirty.size || conflicts.size) };
}

// The hash router unmounts the editor without firing beforeunload. Hold
// the old URL until the save finishes, then reuse the same history entry.
export async function guardNavigation(event, browser, queue, timer) {
  if (!queue.pending()) return;
  event.stopImmediatePropagation();
  browser.history.replaceState(null, "", event.oldURL);
  clearTimeout(timer);
  if (!(await queue.flush()) && !queue.pending() && browser.location.href === event.oldURL) {
    browser.location.replace(event.newURL);
  }
}
