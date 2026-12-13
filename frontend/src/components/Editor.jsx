import { useCallback, useEffect, useRef, useState } from "react";
import { api, publishedUrl } from "../api.js";
import { BLOCK_TYPES, blockSummary, newBlock } from "../blockTypes.js";
import {
  DEFAULT_THEME,
  NAV_LAYOUTS,
  resolveTheme,
  sortPages,
} from "../render/render.js";
import { currentEmail } from "../auth.js";
import {
  ACTIONS,
  ROLE_ORDER,
  WORKSPACES,
  openActions,
  workspaceBySlug,
  workspaceHref,
} from "../workspaces.js";
import { Icon, IconButton } from "./Icons.jsx";
import {
  PlayersSection,
  ScheduleNewsSection,
  SeasonsSection,
  StaffSection,
  TeamsSection,
} from "./ClubSections.jsx";
import { ClubInfoSection, ClubTagList } from "./ClubInfo.jsx";
import { BlockLayoutDefaults, ContrastNotes, FontPickers, TextStyles, blockLayoutFields } from "./WebsiteStyleSections.jsx";
import { FieldList } from "./Fields.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";
import Preview from "./Preview.jsx";
import PublishReview from "./PublishReview.jsx";
import BlockMenu from "./BlockMenu.jsx";

const SAVE_DELAY_MS = 800;
// Undo: quick edits to the same thing (typing in one field, dragging a
// color) within this long count as one step; at most this many steps.
const UNDO_GROUP_MS = 1000;
const UNDO_LIMIT = 100;
// How long "Deleted ... Undo" stays up.
const TOAST_MS = 8000;
const SAVE_LABELS = {
  saved: "All changes saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Couldn't save",
};

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

// The settings that differ between two versions of a block's props, so
// undo groups quick changes to one setting (typing) but not to several.
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])).join();
}

// The current values of some fields, to put back on undo.
function pickFields(source, keys) {
  return Object.fromEntries(keys.map((k) => [k, source?.[k]]));
}

function pageFields(page) {
  const { title, path, description, showInNav, order, blocks } = page;
  return { title, path, description, showInNav, order, blocks };
}

// What Web Builder saves for the club: its look. The club's name,
// description, and icon are Club Info (admins), saved there.
function siteFields(site) {
  const { theme } = site;
  return { theme };
}

// Edits apply to local state immediately (so the preview is live) and are
// written back in the background: anything changed is marked dirty and
// flushed SAVE_DELAY_MS after the last edit, one save at a time. flush()
// resolves to the last save error, or "" when everything is saved.
function useAutosave(siteId, latest) {
  const dirty = useRef({ site: false, pages: new Set() });
  const timer = useRef(null);
  const saving = useRef(null);
  const [state, setState] = useState("saved");
  const [error, setError] = useState("");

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
      if (siteDirty) {
        try {
          await api.updateSite(siteId, siteFields(site));
        } catch (e) {
          failedSite = true;
          lastError = e.message;
        }
      }
      for (const pageId of pageIds) {
        const page = pages.find((p) => p.page_id === pageId);
        if (!page) continue;
        try {
          await api.updatePage(siteId, pageId, pageFields(page));
        } catch (e) {
          failedPages.add(pageId);
          lastError = e.message;
        }
      }
      // Failed saves stay dirty and are retried with the next edit.
      if (failedSite) dirty.current.site = true;
      failedPages.forEach((id) => dirty.current.pages.add(id));
      setError(lastError);
      const stillDirty = dirty.current.site || dirty.current.pages.size > 0;
      setState(lastError ? "error" : stillDirty ? "unsaved" : "saved");
      return lastError;
    })();
    const saveError = await saving.current;
    saving.current = null;
    return saveError;
  }, [siteId, latest]);

  const markDirty = useCallback(
    ({ site = false, pageId = null }) => {
      if (site) dirty.current.site = true;
      if (pageId) dirty.current.pages.add(pageId);
      setState((s) => (s === "error" ? s : "unsaved"));
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  const forgetPage = useCallback(
    (pageId) => dirty.current.pages.delete(pageId),
    [],
  );

  useEffect(() => {
    const warn = (e) => {
      if (dirty.current.site || dirty.current.pages.size > 0 || saving.current)
        e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return { state, error, markDirty, flush, forgetPage };
}

function NewPageModal({ siteId, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [pathEdited, setPathEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onCreated(await api.createPage(siteId, { title, path }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="New page" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Page title</span>
          <input
            autoFocus
            value={title}
            maxLength={100}
            onChange={(e) => {
              setTitle(e.target.value);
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
        {error && <p className="error-text">{error}</p>}
        <div className="modal-footer flush">
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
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

function ColorField({ label, value, onChange }) {
  return (
    <label className="field color-field">
      <span>{label}</span>
      <div>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <code>{value}</code>
      </div>
    </label>
  );
}

// Website Style (Web Builder's second mode): the site's default look and
// other site-wide settings, in a side panel beside the live preview, so each
// change shows on the real pages. Drafts like page edits: they go live on
// Publish.
function WebsiteStyle({ site, theme, setTheme, updateSite, onUnpublish }) {
  const [confirmReset, setConfirmReset] = useState(false);
  return (
    <div className="website-style-inner">
      <div className="dashboard-heading">
        <div>
          <h2>Website Style</h2>
          <p className="muted small">
            The look of every page, shown in the preview as you change it.
            Changes go live when you Publish.
          </p>
        </div>
      </div>

      <div className="style-sections">
        <section className="style-section stack">
          <h2>Layout &amp; look</h2>
          <label className="field">
            <span>Page links</span>
            <select
              value={theme.nav}
              onChange={(e) => setTheme({ nav: e.target.value })}
            >
              {Object.entries(NAV_LAYOUTS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <small>
              The sidebar shows on wider screens; phones always get the top
              header.
            </small>
          </label>
          <ColorField
            label="Accent color"
            value={theme.primary}
            onChange={(v) => setTheme({ primary: v })}
          />
          <ColorField
            label="Background"
            value={theme.background}
            onChange={(v) => setTheme({ background: v })}
          />
          <ColorField
            label="Text"
            value={theme.text}
            onChange={(v) => setTheme({ text: v })}
          />
          <ContrastNotes theme={theme} />
          <FontPickers theme={theme} setTheme={setTheme} />
        </section>

        <BlockLayoutDefaults theme={theme} setTheme={setTheme} />
        <TextStyles theme={theme} setTheme={setTheme} />

        <section className="style-section stack">
          <h2>Club identity</h2>
          <p className="muted small">
            The club's name, description, and icon come from Club Info (admins, from the Home page). Changes there go live
            right away.
          </p>
        </section>

        <section className="style-section stack">
          <h2>Publishing</h2>
          <p className="muted small">
            Address: <code>{publishedUrl(site)}</code>
          </p>
          <p className="muted small">
            Schedule, news, staff, and Club Info changes update the live site
            automatically, and dates roll over nightly. Page, block, and style
            changes go live when you Publish.
          </p>
          {site.published_at ? (
            <button className="btn btn-danger-outline" onClick={onUnpublish}>
              Unpublish website
            </button>
          ) : (
            <p className="muted small">Not published yet.</p>
          )}
        </section>
      </div>

      <div className="style-reset">
        {confirmReset ? (
          <>
            <span className="small">
              Reset the page links, colors, fonts, block layout, and text styles to the defaults? (Not published until you
              Publish.)
            </span>
            <button
              className="btn btn-sm btn-danger-outline"
              onClick={() => {
                updateSite({ theme: { ...DEFAULT_THEME } }, null);
                setConfirmReset(false);
              }}
            >
              Reset
            </button>
            <button className="btn btn-sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn btn-sm" onClick={() => setConfirmReset(true)}>
            Reset all style settings
          </button>
        )}
      </div>
    </div>
  );
}

export default function Editor({ siteId, workspace, action }) {
  const [site, setSite] = useState(null);
  const [pages, setPages] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [pageId, setPageId] = useState(null);
  const [blockId, setBlockId] = useState(null);
  const [tab, setTab] = useState("page"); // right panel in Pages & Blocks: "block" | "page"
  // Web Builder's two modes: "build" (pages and blocks) or "style" (the
  // website's default style and other site-wide settings).
  const [mode, setMode] = useState("build");
  // Pages mode's one side panel: the page/block outline, or the settings
  // form for the selected block or page.
  const [leftTab, setLeftTab] = useState("outline");
  // Anything saved since this editor opened, for the "not live" status
  // (the server's updated_at covers edits from before it opened).
  const [editedSinceLoad, setEditedSinceLoad] = useState(false);
  const [device, setDevice] = useState("desktop");
  // Undo/redo of page and style edits (not creating or deleting a page,
  // which the server does at once). Each step holds the values to put
  // back: page fields by page id, and site fields.
  const history = useRef({ undo: [], redo: [], key: null, at: 0 });
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  const [toast, setToast] = useState(null); // { message, id }
  // What's changed since the last Publish (api.getChanges), for the status
  // and the review; "unavailable" if the API can't say (then the status
  // falls back to comparing save and publish times).
  const [changes, setChanges] = useState(null);
  // The review dialog's list: null while it saves and checks.
  const [review, setReview] = useState(null);
  // Where "Add a block" puts the new block (an index into the page's
  // blocks), and the Outline's drag: the block being dragged and where it
  // would land.
  const [insertAt, setInsertAt] = useState(null);
  const [drag, setDrag] = useState(null); // { from, to }
  const [modal, setModal] = useState(null); // "addPage" | "addBlock" | "deletePage" | "unpublish"
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [roles, setRoles] = useState([]);
  const [clubData, setClubData] = useState({
    seasons: [],
    teams: [],
    staff: [],
    news: [],
    schedule: [],
    players: [],
    locations: [],
    albums: [],
    sponsors: [],
    sponsor_tiers: null,
    blocks: [],
  });
  const [section, setSection] = useState(null); // "pages" | "schedule" | "players" | "teams" | "seasons" | "staff"
  const myEmail = (currentEmail() || "").toLowerCase();
  // The workspace in the URL, if the user holds that role here; otherwise
  // their first one (and the URL is corrected once the club loads).
  const role = roles.includes(workspaceBySlug(workspace))
    ? workspaceBySlug(workspace)
    : roles[0];
  const ws = WORKSPACES[role] || { actions: [] };

  const latest = useRef({ site, pages });
  latest.current = { site, pages };
  const autosave = useAutosave(siteId, latest);

  useEffect(() => {
    api.getSite(siteId).then(
      (data) => {
        setSite(data.site);
        setPages(data.pages);
        setPageId(sortPages(data.pages)[0]?.page_id ?? null);
        const held = ROLE_ORDER.filter((r) => (data.roles || []).includes(r));
        setRoles(held);
        const current = held.includes(workspaceBySlug(workspace))
          ? workspaceBySlug(workspace)
          : held[0];
        // Open at the action in the URL if this role has it, else its first.
        const actions = openActions(current);
        const opened = actions.includes(action) ? action : actions[0] || null;
        if (
          current &&
          (workspaceBySlug(workspace) !== current || action !== opened)
        ) {
          window.history.replaceState(
            null,
            "",
            workspaceHref(siteId, current, opened),
          );
        }
        setSection(opened);
        setClubData({
          seasons: data.seasons,
          teams: data.teams,
          staff: data.staff,
          news: data.news || [],
          schedule: data.schedule || [],
          players: data.players || [],
          locations: data.locations || [],
          albums: data.albums || [],
          sponsors: data.sponsors || [],
          sponsor_tiers: data.site.sponsor_tiers || null,
          blocks: data.blocks || [],
        });
      },
      (e) => setLoadError(e.message),
    );
  }, [siteId]);

  // The URL follows the action, so links and reloads land on it.
  useEffect(() => {
    if (role && section)
      window.history.replaceState(
        null,
        "",
        workspaceHref(siteId, role, section),
      );
  }, [siteId, role, section]);

  // Back/forward between actions of the same role.
  useEffect(() => {
    if (action && openActions(role).includes(action)) setSection(action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  const page = pages.find((p) => p.page_id === pageId) || null;
  const blocks = page?.blocks || [];
  const block = blocks.find((b) => b.id === blockId) || null;
  // The right panel edits a block when one is selected (and still exists),
  // otherwise the page itself.
  const editingBlock = tab === "block" && !!block && !!BLOCK_TYPES[block.type];
  // The form a block edits with: its own, or for an older block that's now
  // part of another (hero/text/cta -> Content, gallery/album/albums ->
  // Photos: `becomes(props)` gives its new type and props) that block's. fallback: what the renderers use when a block has no
  // value (e.g. Contact blocks from before "Show").
  const becomes = editingBlock && BLOCK_TYPES[block.type].becomes ? BLOCK_TYPES[block.type].becomes(block.props || {}) : null;
  const formType = becomes ? becomes.type : block?.type;
  const formValues = editingBlock
    ? {
        ...Object.fromEntries(
          BLOCK_TYPES[formType].fields
            .filter((f) => f.fallback !== undefined)
            .map((f) => [f.name, typeof f.fallback === "function" ? f.fallback(becomes ? becomes.props : block.props || {}) : f.fallback])
        ),
        ...(becomes ? becomes.props : block.props),
      }
    : {};

  function syncHistory() {
    const { undo, redo } = history.current;
    setHistorySize({ undo: undo.length, redo: redo.length });
  }

  // Save an undo step before a change. `key` names what's changing: a
  // second change with the same key soon after joins the same step; null
  // always starts a new one.
  function remember(step, key) {
    const h = history.current;
    const now = Date.now();
    setToast(null);
    if (key && key === h.key && now - h.at < UNDO_GROUP_MS) {
      h.at = now;
      return;
    }
    h.undo.push(step);
    if (h.undo.length > UNDO_LIMIT) h.undo.shift();
    h.redo = [];
    h.key = key;
    h.at = now;
    syncHistory();
  }

  function applyPage(id, patch) {
    setPages((all) =>
      all.map((p) => (p.page_id === id ? { ...p, ...patch } : p)),
    );
    autosave.markDirty({ pageId: id });
    setEditedSinceLoad(true);
  }

  function applySite(patch) {
    setSite((s) => ({ ...s, ...patch }));
    autosave.markDirty({ site: true });
    setEditedSinceLoad(true);
  }

  function updatePage(id, patch, key = `page:${id}:${Object.keys(patch).join()}`) {
    const current = latest.current.pages.find((p) => p.page_id === id);
    if (current) remember({ pages: { [id]: pickFields(current, Object.keys(patch)) } }, key);
    applyPage(id, patch);
  }

  function updateSite(patch, key = `site:${Object.keys(patch).join()}`) {
    remember({ site: pickFields(latest.current.site, Object.keys(patch)) }, key);
    applySite(patch);
  }

  // Undo (from "undo" to "redo") or redo (the other way): put a step's
  // values back, and keep what they replace for the opposite direction.
  // Pages deleted since are skipped.
  function stepHistory(from, to) {
    const h = history.current;
    const step = h[from].pop();
    if (!step) return;
    const { pages: currentPages, site: currentSite } = latest.current;
    const opposite = {};
    if (step.pages) {
      opposite.pages = {};
      for (const [id, fields] of Object.entries(step.pages)) {
        const page = currentPages.find((p) => p.page_id === id);
        if (!page) continue;
        opposite.pages[id] = pickFields(page, Object.keys(fields));
        applyPage(id, fields);
      }
    }
    if (step.site) {
      opposite.site = pickFields(currentSite, Object.keys(step.site));
      applySite(step.site);
    }
    h[to].push(opposite);
    h.key = null;
    setToast(null);
    syncHistory();
  }
  const undo = () => stepHistory("undo", "redo");
  const redo = () => stepHistory("redo", "undo");
  const shortcuts = useRef({});
  shortcuts.current = { undo, redo };

  // A block's edits: typing in one block's form groups by its key; moves,
  // adds, and deletes (no key) are a step each.
  const setBlocks = (next, key = null) => updatePage(pageId, { blocks: next }, key);

  function openAddBlock(index) {
    setInsertAt(index);
    setModal("addBlock");
  }

  function addBlock(type) {
    const created = newBlock(type);
    const at = insertAt ?? (block ? blocks.indexOf(block) + 1 : blocks.length);
    setBlocks([...blocks.slice(0, at), created, ...blocks.slice(at)]);
    setBlockId(created.id);
    setTab("block");
    setLeftTab("settings");
    setModal(null);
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
    const next = [...blocks];
    const [moved] = next.splice(index, 1);
    next.splice(index + delta, 0, moved);
    setBlocks(next);
  }

  function duplicateBlock(index) {
    const copy = { ...structuredClone(blocks[index]), id: crypto.randomUUID() };
    setBlocks([
      ...blocks.slice(0, index + 1),
      copy,
      ...blocks.slice(index + 1),
    ]);
    setBlockId(copy.id);
    setTab("block");
  }

  function removeBlock(index) {
    const removed = blocks[index];
    if (removed.id === blockId) setBlockId(null);
    setBlocks(blocks.filter((_, i) => i !== index));
    const name = blockSummary(removed) || BLOCK_TYPES[removed.type]?.label || "block";
    setToast({ message: `Deleted “${name}”`, id: Date.now() });
  }

  function movePage(id, delta) {
    const sorted = sortPages(pages);
    const index = sorted.findIndex((p) => p.page_id === id);
    const target = index + delta;
    if (target < 0 || target >= sorted.length) return;
    [sorted[index], sorted[target]] = [sorted[target], sorted[index]];
    // Renumber everything so ties from older data can't make the move a
    // no-op; the whole move is one undo step.
    const changed = sorted.filter((p, i) => p.order !== i);
    remember({ pages: Object.fromEntries(changed.map((p) => [p.page_id, { order: p.order }])) }, null);
    sorted.forEach((p, i) => {
      if (p.order !== i) applyPage(p.page_id, { order: i });
    });
  }

  const selectBlock = useCallback((id) => {
    setBlockId(id);
    setTab("block");
    setLeftTab("settings");
    setMode("build"); // a block clicked in the preview opens its form
  }, []);

  // The selected page's own settings (title, address, ...).
  function openPageSettings(id) {
    selectPage(id);
    setLeftTab("settings");
  }

  const ignoreBlockClick = useCallback(() => {}, []);

  // "+ Add block here" in the preview: after that block, or at the top.
  const insertFromPreview = useRef(null);
  insertFromPreview.current = (afterId) => {
    const index = afterId ? blocks.findIndex((b) => b.id === afterId) + 1 : 0;
    if (afterId && index === 0) return; // that block is gone
    openAddBlock(index);
  };
  const insertBlockAfter = useCallback((afterId) => insertFromPreview.current(afterId), []);

  const selectPage = useCallback((id) => {
    setPageId(id);
    setBlockId(null);
    setTab("page");
  }, []);

  function openModal(name) {
    setModalError("");
    setModal(name);
  }

  async function runModalAction(action) {
    setModalBusy(true);
    setModalError("");
    try {
      await action();
      setModal(null);
    } catch (e) {
      setModalError(e.message);
    } finally {
      setModalBusy(false);
    }
  }

  async function deletePage() {
    await api.deletePage(siteId, pageId);
    autosave.forgetPage(pageId);
    setEditedSinceLoad(true);
    refreshChanges();
    setLeftTab("outline");
    const remaining = pages.filter((p) => p.page_id !== pageId);
    setPages(remaining);
    selectPage(sortPages(remaining)[0]?.page_id ?? null);
  }

  // Publish; true if it went live.
  async function publish() {
    setPublishing(true);
    setPublishError("");
    try {
      const saveError = await autosave.flush();
      if (saveError)
        throw new Error(
          `Nothing was published because some changes couldn't be saved: ${saveError}`,
        );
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

  // The review before publishing: save, then list what's changed.
  async function openReview() {
    setPublishError("");
    setReview(null);
    openModal("publish");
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
    if (await publish()) setModal(null);
  }

  async function unpublish() {
    await api.unpublish(siteId);
    setSite((s) => {
      const { published_at, ...rest } = s;
      return rest;
    });
    refreshChanges();
  }

  function refreshChanges() {
    api.getChanges(siteId).then(setChanges, () => setChanges("unavailable"));
  }

  // What's changed: once the club loads, then after each save settles.
  const siteLoaded = !!site;
  useEffect(() => {
    if (!siteLoaded || autosave.state !== "saved") return;
    const id = setTimeout(refreshChanges, 500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteLoaded, autosave.state]);

  // ⌘Z / Ctrl+Z undoes, ⇧⌘Z / Ctrl+Y redoes, in Web Builder. Not while
  // typing in a text box: that has its own undo.
  useEffect(() => {
    if (section !== "pages") return;
    function onKey(e) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      if (e.target.closest?.('textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="color"])')) return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) shortcuts.current.redo();
      else shortcuts.current.undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [section]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [toast]);

  if (loadError) {
    return (
      <div className="centered-page">
        <div className="login-card">
          <h1>Couldn't open this site</h1>
          <p className="error-text">{loadError}</p>
          <a className="btn" href="#/">
            Back to your sites
          </a>
        </div>
      </div>
    );
  }
  if (!site) return <div className="centered-page">Loading…</div>;

  const theme = resolveTheme(site.theme);
  const setTheme = (patch) => updateSite({ theme: { ...theme, ...patch } }, `theme:${Object.keys(patch).join()}`);

  // Pages mode's one status: saving first, then whether visitors see the
  // latest pages and style. updated_at also moves on Club Info saves, which
  // are already live, so this can say "not live" after one of those.
  const notLive =
    !site.published_at ||
    editedSinceLoad ||
    (site.updated_at || 0) > site.published_at;
  const pending = changes && changes !== "unavailable" ? changes.count : null;
  const [statusKind, statusLabel] =
    autosave.state === "error"
      ? ["error", "Couldn't save"]
      : autosave.state === "saving"
        ? ["busy", "Saving…"]
        : autosave.state === "unsaved"
          ? ["busy", "Unsaved changes"]
          : !site.published_at
            ? ["pending", "Not published yet"]
            : pending !== null
              ? pending > 0
                ? ["pending", `${pending} ${pending === 1 ? "change" : "changes"} not live`]
                : ["live", "Live · up to date"]
              : notLive
              ? ["pending", "Changes not live yet"]
              : ["live", "Live · up to date"];
  const sortedPages = sortPages(pages);

  // Club sections read the club as one object and update it with a function.
  const club = { site, ...clubData };
  const setClub = (update) =>
    setClubData((current) => {
      const {
        seasons,
        teams,
        staff,
        news,
        schedule,
        players,
        locations,
        albums,
        sponsors,
        sponsor_tiers,
        blocks,
      } = update({ site, ...current });
      return {
        seasons,
        teams,
        staff,
        news,
        schedule,
        players,
        locations,
        albums,
        sponsors,
        sponsor_tiers,
        blocks,
      };
    });

  return (
    <div className="editor">
      <header className="topbar">
        {/* Only the current task: Home, where you are, and (Web Builder only)
            its save state. Other tasks are reached from the home screen. */}
        <div className="topbar-left">
          <a
            className="btn home-button"
            href="#/"
            onClick={() => autosave.flush()}
          >
            <Icon name="home" />
            Home
          </a>
          <div className="task-title">
            <strong>
              {site.name} · {ACTIONS[section]?.label || ""}
            </strong>
            {role && (
              <span className="muted small">{WORKSPACES[role].label}</span>
            )}
          </div>
          {section === "pages" && (
            <div
              className="segmented builder-mode"
              role="tablist"
              aria-label="Web Builder"
            >
              {[
                ["build", "Pages"],
                ["style", "Style"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={mode === key}
                  className={mode === key ? "active" : ""}
                  onClick={() => setMode(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="topbar-right">
          {section === "pages" && (
            <span className="undo-buttons">
              <IconButton icon="undo" label="Undo (⌘Z)" disabled={!historySize.undo} onClick={undo} />
              <IconButton icon="undo" label="Redo (⇧⌘Z)" className="redo-button" disabled={!historySize.redo} onClick={redo} />
            </span>
          )}
          {section === "pages" && (
            <button
              type="button"
              className={`publish-status status-${statusKind}`}
              aria-live="polite"
              title={autosave.error || (ws.publish ? "Review what's changed" : SAVE_LABELS[autosave.state])}
              onClick={openReview}
              disabled={!ws.publish}
            >
              <span className="status-dot" aria-hidden="true" />
              {statusLabel}
            </button>
          )}
          {section === "pages" && site.published_at && (
            <a
              className="btn btn-ghost"
              href={publishedUrl(site)}
              target="_blank"
              rel="noreferrer"
            >
              View live ↗
            </a>
          )}
          {ws.publish && section === "pages" && (
            <button
              className="btn btn-primary"
              onClick={openReview}
              disabled={publishing}
            >
              {publishing ? "Publishing…" : "Publish"}
            </button>
          )}
        </div>
      </header>
      {(publishError || autosave.state === "error") && (
        <div className="banner-error">
          {publishError || `Couldn't save: ${autosave.error}`}
        </div>
      )}

      {section !== "pages" && (
        <main className="club-section">
          {section === "teams" && (
            <TeamsSection
              club={club}
              setClub={setClub}
              isAdmin={!!ws.teamsAll}
              myEmail={myEmail}
            />
          )}
          {section === "schedule" && (
            <ScheduleNewsSection
              club={club}
              setClub={setClub}
              isAdmin={!!ws.scheduleAll}
              myEmail={myEmail}
            />
          )}
          {section === "players" && (
            <PlayersSection
              club={club}
              setClub={setClub}
              isAdmin={!!ws.playersAll}
              myEmail={myEmail}
            />
          )}
          {section === "seasons" && (
            <SeasonsSection club={club} setClub={setClub} />
          )}
          {section === "staff" && (
            <StaffSection club={club} setClub={setClub} myEmail={myEmail} />
          )}
          {section === "info" && (
            <ClubInfoSection
              site={site}
              onSaved={(saved) => {
                const { name, description, logo, info } = saved;
                setSite((s) => ({ ...s, name, description, logo, info }));
              }}
            />
          )}
        </main>
      )}

      <div
        className={mode === "style" ? "editor-body style-mode" : "editor-body"}
        hidden={section !== "pages"}
      >
        {mode === "style" && (
          <aside className="panel style-panel" aria-label="Website Style">
            <WebsiteStyle
              site={site}
              theme={theme}
              setTheme={setTheme}
              updateSite={updateSite}
              onUnpublish={() => openModal("unpublish")}
            />
          </aside>
        )}
        <aside className="panel panel-left builder-panel" hidden={mode === "style"}>
          {/* One side panel: the outline of pages and blocks, or the
              settings of the selected block or page. Picking a block (here
              or in the preview) opens Settings. */}
          <div className="tabs builder-tabs" role="tablist" aria-label="Side panel">
            <button role="tab" id="builder-tab-outline" aria-controls="builder-panel-outline" aria-selected={leftTab === "outline"} className={leftTab === "outline" ? "active" : ""} onClick={() => setLeftTab("outline")}>
              Outline
            </button>
            <button role="tab" id="builder-tab-settings" aria-controls="builder-panel-settings" aria-selected={leftTab === "settings"} className={leftTab === "settings" ? "active" : ""} onClick={() => setLeftTab("settings")}>
              Settings
            </button>
          </div>
          <div role="tabpanel" id="builder-panel-outline" aria-labelledby="builder-tab-outline" hidden={leftTab !== "outline"}>
            {/* Pages, with the current page's blocks nested under it: blocks
                belong to their page. */}
            <section>
              <div className="panel-heading">
                <h3>Pages</h3>
                <button className="btn btn-sm" onClick={() => setModal("addPage")}>
                  + Page
                </button>
              </div>
              <ul className="item-list page-tree">
                {sortPages(pages).map((p, i, all) => {
                  const open = p.page_id === pageId;
                  return (
                    <li key={p.page_id} className="page-node">
                      <div className={open ? (editingBlock ? "page-row current" : "page-row selected") : "page-row"}>
                        <button className="item-main" onClick={() => selectPage(p.page_id)} aria-expanded={open}>
                          <span>
                            <span className="tree-caret" aria-hidden="true">
                              {open ? "▾" : "▸"}
                            </span>
                            {p.title || "Untitled"}
                          </span>
                          <small>
                            /{p.path}
                            {open ? "" : ` · ${(p.blocks || []).length} blocks`}
                          </small>
                        </button>
                        <span className="item-actions">
                          <button className="icon-btn" title="Page settings" aria-label={`Settings for ${p.title || "this page"}`} onClick={() => openPageSettings(p.page_id)}>
                            <Icon name="more" />
                          </button>
                          <button className="icon-btn" title="Move up" aria-label="Move page up" disabled={i === 0} onClick={() => movePage(p.page_id, -1)}>
                            ↑
                          </button>
                          <button className="icon-btn" title="Move down" aria-label="Move page down" disabled={i === all.length - 1} onClick={() => movePage(p.page_id, 1)}>
                            ↓
                          </button>
                        </span>
                      </div>
                      {open && (
                        <ul className="item-list block-children" aria-label={`Blocks on ${p.title || "this page"}`}>
                          {blocks.map((b, bi) => (
                            <li
                              key={b.id}
                              className={[
                                editingBlock && b.id === blockId ? "selected" : "",
                                drag && drag.from === bi ? "dragging" : "",
                                drag && drag.to === bi && drag.from !== bi && drag.from !== bi - 1 ? "drop-before" : "",
                                drag && drag.to === bi + 1 && bi === blocks.length - 1 && drag.from !== bi ? "drop-after" : "",
                              ].join(" ")}
                              // Drag a block to move it (the ↑ ↓ buttons do the same
                              // from the keyboard).
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData("text/plain", b.id);
                                setDrag({ from: bi, to: bi });
                              }}
                              onDragOver={(e) => {
                                if (!drag) return;
                                e.preventDefault();
                                const box = e.currentTarget.getBoundingClientRect();
                                const to = e.clientY < box.top + box.height / 2 ? bi : bi + 1;
                                if (to !== drag.to) setDrag({ ...drag, to });
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                if (drag) moveBlockTo(drag.from, drag.to);
                                setDrag(null);
                              }}
                              onDragEnd={() => setDrag(null)}
                            >
                              <span className="drag-handle" aria-hidden="true">
                                ⠿
                              </span>
                              {/* The block's title (its heading, caption, ...), with its type under it. */}
                              <button className="item-main" onClick={() => selectBlock(b.id)}>
                                <span>{blockSummary(b) || BLOCK_TYPES[b.type]?.label || b.type}</span>
                                <small>{BLOCK_TYPES[b.type]?.label || b.type}</small>
                              </button>
                              <span className="item-actions">
                                <button className="icon-btn" title="Move up" aria-label="Move block up" disabled={bi === 0} onClick={() => moveBlock(bi, -1)}>
                                  ↑
                                </button>
                                <button className="icon-btn" title="Move down" aria-label="Move block down" disabled={bi === blocks.length - 1} onClick={() => moveBlock(bi, 1)}>
                                  ↓
                                </button>
                                <button className="icon-btn" title="Duplicate" aria-label="Duplicate block" onClick={() => duplicateBlock(bi)}>
                                  ⧉
                                </button>
                                <button className="icon-btn" title="Delete" aria-label="Delete block" onClick={() => removeBlock(bi)}>
                                  ×
                                </button>
                              </span>
                            </li>
                          ))}
                          <li className="add-block">
                            <button className="btn btn-sm btn-ghost" onClick={() => openAddBlock(blocks.length)}>
                              + Add block{blocks.length === 0 ? " to start this page" : ""}
                            </button>
                          </li>
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
          <div role="tabpanel" id="builder-panel-settings" aria-labelledby="builder-tab-settings" className="builder-settings" hidden={leftTab !== "settings"}>
            {/* What the form below edits: the page, or one of its blocks. */}
            {page && (
              <nav className="edit-trail" aria-label="Editing">
                {editingBlock ? (
                  <button type="button" className="trail-link" onClick={() => selectPage(page.page_id)}>
                    {page.title || "Untitled"} page
                  </button>
                ) : (
                  <span className="trail-current">{page.title || "Untitled"} page</span>
                )}
                {editingBlock && (
                  <>
                    <span aria-hidden="true">›</span>
                    <span className="trail-current">{blockSummary(block) || `${BLOCK_TYPES[block.type].label} block`}</span>
                  </>
                )}
              </nav>
            )}

            {editingBlock && (
                <div className="stack">
                  <div className="block-type">
                    <strong>{BLOCK_TYPES[formType].label} block</strong>
                    <span className="muted small">{BLOCK_TYPES[formType].description}</span>
                  </div>
                  <FieldList
                    visual
                    fields={BLOCK_TYPES[formType].fields
                      // onlyIfSet: an old setting, shown only where it's in use;
                      // showIf: fields that depend on another choice.
                      .filter((f) => (!f.onlyIfSet || formValues[f.name]) && (!f.showIf || f.showIf(formValues)))
                      .map((f) => (typeof f.options === "function" ? { ...f, options: f.options(clubData) } : f))}
                    values={formValues}
                    // An older block becomes its new block on its first edit.
                    onChange={(props) => setBlocks(blocks.map((b) => (b.id === block.id ? { ...b, type: formType, props } : b)), `block:${block.id}:${changedKeys(formValues, props)}`)}
                  />
                  <details className="block-layout" open={blockLayoutFields(block.type, theme).some((f) => block.props?.[f.name])}>
                    <summary>Layout</summary>
                    <FieldList
                      visual
                      fields={blockLayoutFields(block.type, theme).filter(
                        (f) => (!f.showIf || f.showIf(block.props || {})) && (!f.onlyIfSet || block.props?.[f.name])
                      )}
                      values={block.props}
                      onChange={(props) => setBlocks(blocks.map((b) => (b.id === block.id ? { ...b, props } : b)), `layout:${block.id}:${changedKeys(block.props, props)}`)}
                    />
                  </details>
                  <details className="club-tags-help">
                    <summary>Club info tags</summary>
                    <p className="muted small">
                      Type one into any text or link above, e.g. a button to{" "}
                      <code>{"{{club.instagram}}"}</code> or{" "}
                      <code>{"mailto:{{club.email}}"}</code>. Values come from
                      Club Info (admins).
                    </p>
                    <ClubTagList site={site} />
                  </details>
                </div>
            )}

            {!editingBlock && page && (
              <div className="stack">
                <p className="muted small">
                  This page's own settings. To edit a block, click it in the preview or in the Outline.
                </p>
                <label className="field">
                  <span>Title</span>
                  <input
                    value={page.title || ""}
                    maxLength={100}
                    onChange={(e) =>
                      updatePage(page.page_id, { title: e.target.value })
                    }
                  />
                </label>
                <label className="field">
                  <span>Address</span>
                  {page.path === "" ? (
                    <input value="/ (home page)" disabled />
                  ) : (
                    <div className="input-prefix">
                      <span>/</span>
                      <input
                        value={page.path}
                        maxLength={60}
                        onChange={(e) =>
                          updatePage(page.page_id, {
                            path: e.target.value.toLowerCase(),
                          })
                        }
                      />
                    </div>
                  )}
                </label>
                <label className="field">
                  <span>Search description</span>
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={page.description || ""}
                    onChange={(e) =>
                      updatePage(page.page_id, { description: e.target.value })
                    }
                  />
                  <small>
                    Shown by search engines. Falls back to the club description.
                  </small>
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={page.showInNav !== false}
                    onChange={(e) =>
                      updatePage(page.page_id, { showInNav: e.target.checked })
                    }
                  />
                  Show in navigation
                </label>
                {page.path !== "" && (
                  <button
                    className="btn btn-danger-outline"
                    onClick={() => openModal("deletePage")}
                  >
                    Delete page
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        <main className="preview-pane">
          <div className="preview-toolbar">
            <div className="preview-toolbar-left">
              <select className="page-picker" aria-label="Page to preview" value={pageId || ""} onChange={(e) => selectPage(e.target.value)}>
                {sortedPages.map((p) => (
                  <option key={p.page_id} value={p.page_id}>
                    {p.title || "Untitled"} · /{p.path}
                  </option>
                ))}
              </select>
              {mode === "build" && (
                <button className="btn btn-sm" onClick={() => setModal("addPage")}>
                  + Page
                </button>
              )}
            </div>
            <div className="device-toggle" role="group" aria-label="Preview size">
              {["desktop", "mobile"].map((d) => (
                <button key={d} className={device === d ? "active" : ""} aria-pressed={device === d} onClick={() => setDevice(d)}>
                  {d === "desktop" ? "Desktop" : "Phone"}
                </button>
              ))}
            </div>
          </div>
          {page ? (
            <Preview
              site={site}
              pages={pages}
              page={page}
              news={clubData.news}
              staff={clubData.staff}
              schedule={clubData.schedule}
              teams={clubData.teams}
              players={clubData.players}
              locations={clubData.locations}
              albums={clubData.albums}
              sponsors={clubData.sponsors}
              sponsorTiers={clubData.sponsor_tiers}
              selectedBlockId={mode === "style" ? null : blockId}
              device={device}
              // In Style, clicking the preview doesn't leave Style.
              onSelectBlock={mode === "style" ? ignoreBlockClick : selectBlock}
              onInsertBlock={mode === "build" ? insertBlockAfter : undefined}
              onSelectPage={selectPage}
            />
          ) : (
            <p className="muted">This club has no pages.</p>
          )}
        </main>
      </div>

      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.message}</span>
          <button className="btn btn-sm" onClick={undo}>
            Undo
          </button>
          <button className="icon-btn toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      )}

      {modal === "publish" && (
        <PublishReview
          site={site}
          review={review}
          publishing={publishing}
          error={publishError}
          onPublish={confirmPublish}
          onClose={() => !publishing && setModal(null)}
        />
      )}
      {modal === "addPage" && (
        <NewPageModal
          siteId={siteId}
          onClose={() => setModal(null)}
          onCreated={(created) => {
            setPages((all) => [...all, created]);
            setEditedSinceLoad(true);
            refreshChanges();
            selectPage(created.page_id);
            setLeftTab("outline");
            setModal(null);
          }}
        />
      )}
      {modal === "addBlock" && (
        <BlockMenu
          where={(() => {
            const at = insertAt ?? (block ? blocks.indexOf(block) + 1 : blocks.length);
            const name = page?.title || "this page";
            if (!blocks.length) return `It's the first block on ${name}.`;
            if (at === 0) return `It goes at the top of ${name}.`;
            const before = blocks[at - 1];
            return `It goes after “${blockSummary(before) || BLOCK_TYPES[before.type]?.label || "the block above"}” on ${name}.`;
          })()}
          onAdd={addBlock}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "deletePage" && (
        <ConfirmModal
          title={`Delete “${page?.title}”?`}
          message="The page and its blocks are deleted now. It disappears from the live site the next time you publish."
          confirmLabel="Delete page"
          busy={modalBusy}
          error={modalError}
          onConfirm={() => runModalAction(deletePage)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "unpublish" && (
        <ConfirmModal
          title="Unpublish this site?"
          message="The live site goes offline right away. Your pages are kept, and you can publish again any time."
          confirmLabel="Unpublish"
          busy={modalBusy}
          error={modalError}
          onConfirm={() => runModalAction(unpublish)}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
