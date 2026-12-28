// Web Builder's parts (the "pages" action), in builder/.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACTIONS, ROLE_ORDER, WORKSPACES, api, currentAction, currentEmail, openActions, publishedUrl, setClubZone,
  workspaceBySlug, workspaceHref,
} from "../common.js";
import { ConfirmModal, Icon, IconButton, ScreenBar } from "./ui.js";
import { BLOCK_TYPES, blockSummary } from "../blockTypes.js";
import { externalLink, resolveTheme, sortPages } from "../render/render.js";
import PlayersPage from "./PlayersPage.jsx";
import RegistrationAdmin from "./RegistrationAdmin.jsx";
import Messages from "./Messages.jsx";
import StaffProfile from "./StaffProfile.jsx";
import Signups from "./Signups.jsx";
import TeamAlbums from "./TeamAlbums.jsx";
import Billing from "./Billing.jsx";
import Tasks from "./Tasks.jsx";
import Activity from "./Activity.jsx";
import { ParentsSection, ScheduleNewsSection, StaffSection, TeamsSection } from "./ClubSections.jsx";
import { SponsorsSection } from "./Sponsors.jsx";
import { ClubInfoSection } from "./ClubInfo.jsx";
import Preview from "./Preview.jsx";
import PublishReview from "./PublishReview.jsx";
import BlockMenu from "./BlockMenu.jsx";
import { recreatedPage, restoredFields } from "./builder/autosave.js";
import { SAVE_LABELS, useAutosave } from "./builder/useAutosave.js";
import { pickFields, useEditHistory } from "./builder/useEditHistory.js";
import { publishLabel, publishStatus } from "./builder/publishStatus.js";
import { blockKind, blockName, newBlockOf } from "./builder/blockKinds.js";
import { applyInlineEdit, startInlineEdit } from "./builder/inlineEdit.js";
import BlockSettings from "./builder/BlockSettings.jsx";
import NewPageModal from "./builder/NewPageModal.jsx";
import HelpModal from "./builder/HelpModal.jsx";
import PageOutline from "./builder/PageOutline.jsx";
import PageSettings from "./builder/PageSettings.jsx";
import PublishMenu from "./builder/PublishMenu.jsx";
import WebsiteStyle from "./builder/WebsiteStyle.jsx";

// One club in one of the person's roles: that role's sections. "pages" is Web
// Builder (outline or Website Style beside a live preview, autosave, undo,
// publishing); the rest are club data sections. Divider pages are only menu
// lines or labels: never opened or given blocks.
const isPage = (p) => p?.divider !== true;

export default function Editor({ siteId, workspace, action }) {
  const [site, setSite] = useState(null);
  const [pages, setPages] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [pageId, setPageId] = useState(null);
  const [blockId, setBlockId] = useState(null);
  const [tab, setTab] = useState("page"); // what Settings edits: "block" | "page"
  // Web Builder's two modes: "build" (pages and blocks) or "style" (the
  // website's default style and other site-wide settings).
  const [mode, setMode] = useState("build");
  // A block's settings open under it in the side panel; the page's, under its
  // name, when this is on.
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);
  // Anything saved since this editor opened, for the "not live" status
  // when the changes list isn't available.
  const [editedSinceLoad, setEditedSinceLoad] = useState(false);
  const [device, setDevice] = useState("desktop");
  // What's changed since the last Publish (api.getChanges), for the status
  // and the review; "unavailable" if the API can't say.
  const [changes, setChanges] = useState(null);
  // The review dialog's list: null while it saves and checks.
  const [review, setReview] = useState(null);
  // Where "Add a block" puts the new block (an index into the page's blocks).
  const [insertAt, setInsertAt] = useState(null);
  const [deleteId, setDeleteId] = useState(null); // the page "deletePage" asks about
  const [modal, setModal] = useState(null); // "addPage" | "addBlock" | "deletePage" | "unpublish" | "publish"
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
    sponsor_levels: null,
    blocks: [],
    families: [],
    programs: [],
    registrations: [],
    discounts: [],
    public_programs: [],
  });
  const [section, setSection] = useState(null); // an action: "pages" | "schedule" | "players" | ...
  const myEmail = (currentEmail() || "").toLowerCase();
  // The workspace in the URL, if the user holds that role here; otherwise
  // their first one (and the URL is corrected once the club loads).
  const role = roles.includes(workspaceBySlug(workspace)) ? workspaceBySlug(workspace) : roles[0];
  const ws = WORKSPACES[role] || { actions: [] };
  if (site) setClubZone(site.info?.timezone); // times show in the browser's zone (format.js)
  // Only they publish (the publish Lambda answers 403 to anyone else).
  const publishes = roles.includes("admin") || roles.includes("site_builder");

  const latest = useRef({ site, pages, pageId });
  latest.current = { site, pages, pageId };
  // A save's new updated_at goes back on the page or site, without counting
  // as an edit, so the next save is checked against it.
  const autosave = useAutosave(siteId, latest, (kind, id, saved, edited) => {
    if (kind === "reloadStyle") {
      setSite((s) => ({ ...s, theme: saved.theme, theme_updated_at: saved.theme_updated_at }));
      refreshChanges();
    }
    if (kind === "reloadPage") {
      setPages((all) => saved ? all.map((p) => p.page_id === id ? saved : p) : all.filter((p) => p.page_id !== id));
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
      setPages((all) => all.map((p) => {
        if (p.page_id !== id) return p;
        return edited ? recreatedPage(p, saved) : saved;
      }));
      setPageId((current) => (current === id ? saved.page_id : current));
      refreshChanges();
    }
  });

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
  const history = useEditHistory(latest, { page: applyPage, site: applySite, restorePage, removePage });

  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the club once per site; the URL's role and action are read as they are then
  useEffect(() => {
    api.getSite(siteId).then(
      (data) => {
        setSite(data.site);
        setPages(data.pages);
        setPageId(sortPages(data.pages).filter(isPage)[0]?.page_id ?? null);
        const held = ROLE_ORDER.filter((r) => (data.roles || []).includes(r));
        setRoles(held);
        const current = held.includes(workspaceBySlug(workspace)) ? workspaceBySlug(workspace) : held[0];
        // Open at the action in the URL if this role has it, else its first.
        const actions = openActions(current);
        const opened = actions.includes(currentAction(action)) ? currentAction(action) : actions[0] || null;
        if (current && (workspaceBySlug(workspace) !== current || action !== opened)) {
          window.history.replaceState(null, "", workspaceHref(siteId, current, opened));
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
          sponsor_levels: data.site.sponsor_levels || null,
          blocks: data.blocks || [],
          families: data.families || [],
          programs: data.programs || [],
          registrations: data.registrations || [],
          discounts: data.discounts || [],
          // Registration blocks in the preview (as of loading the club).
          public_programs: data.public_programs || [],
        });
      },
      (e) => setLoadError(e.message),
    );
  }, [siteId]);

  // The URL follows the action, so links and reloads land on it.
  useEffect(() => {
    if (role && section) window.history.replaceState(null, "", workspaceHref(siteId, role, section));
  }, [siteId, role, section]);

  // Back/forward between actions of the same role.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the URL's action; the role is checked as it is then
  useEffect(() => {
    if (action && openActions(role).includes(currentAction(action))) setSection(currentAction(action));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  const page = pages.find((p) => p.page_id === pageId) || null;
  // A page that links to another website is only a menu item, with nothing
  // to preview: the preview stays on the last ordinary page (or Home).
  const lastShownId = useRef(null);
  if (page && !page.link) lastShownId.current = page.page_id;
  const previewPage =
    page && !page.link
      ? page
      : pages.find((p) => p.page_id === lastShownId.current && !p.link) || pages.find((p) => p.path === "") || null;
  const blocks = page?.blocks || [];
  const block = blocks.find((b) => b.id === blockId) || null;
  // Settings edits a block when one is selected (and still exists),
  // otherwise the page itself.
  const editingBlock = tab === "block" && !!block && !!BLOCK_TYPES[block.type];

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
  const setBlocks = (next, key = null) => updatePage(pageId, { blocks: next }, key);

  function openAddBlock(index) {
    if (page?.link) return; // a link to another website has no blocks
    setInsertAt(index);
    setModal("addBlock");
  }

  // `kind`: one of BLOCK_KINDS (blockKinds.js).
  function addBlock(kind) {
    const created = newBlockOf(kind, site, pages);
    const at = insertAt ?? (block ? blocks.indexOf(block) + 1 : blocks.length);
    setBlocks([...blocks.slice(0, at), created, ...blocks.slice(at)]);
    setBlockId(created.id);
    setTab("block");
    setPageSettingsOpen(false);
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
    moveBlockTo(index, delta > 0 ? index + delta + 1 : index + delta);
  }

  // Move a block to the end of another page (one undo step).
  function moveBlockToPage(index, targetId) {
    const from = latest.current.pages.find((p) => p.page_id === pageId);
    const target = latest.current.pages.find((p) => p.page_id === targetId);
    if (!from || !target || target.link || target.divider || targetId === pageId) return;
    const moved = (from.blocks || [])[index];
    if (!moved) return;
    history.remember({ pages: { [pageId]: { blocks: from.blocks }, [targetId]: { blocks: target.blocks || [] } } }, null);
    applyPage(pageId, { blocks: from.blocks.filter((_, i) => i !== index) });
    applyPage(targetId, { blocks: [...(target.blocks || []), moved] });
    if (moved.id === blockId) setBlockId(null);
    const name = blockName(moved);
    history.setToast({ message: `Moved “${name}” to the end of ${target.title || "Untitled"}`, id: Date.now(), undo: true });
  }

  function duplicateBlock(index) {
    const copy = { ...structuredClone(blocks[index]), id: crypto.randomUUID() };
    setBlocks([...blocks.slice(0, index + 1), copy, ...blocks.slice(index + 1)]);
    setBlockId(copy.id);
    setTab("block");
  }

  function removeBlock(index) {
    const removed = blocks[index];
    if (removed.id === blockId) setBlockId(null);
    setBlocks(blocks.filter((_, i) => i !== index));
    const name = blockName(removed);
    history.setToast({ message: `Deleted “${name}”`, id: Date.now(), undo: true });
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

  function movePage(id, delta) {
    const index = sortPages(pages).findIndex((p) => p.page_id === id);
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    movePageTo(index, delta > 0 ? target + 1 : target);
  }

  // Move the page at `from` (in page order) to before the page now at `to`
  // (pages.length: the end), as dragging in the outline does.
  function movePageTo(from, to) {
    const sorted = sortPages(pages);
    if (from < 0 || from >= sorted.length || to === from || to === from + 1) return;
    const [moved] = sorted.splice(from, 1);
    sorted.splice(to > from ? to - 1 : to, 0, moved);
    // Renumber everything so ties from older data can't make the move a
    // no-op; the whole move is one undo step.
    const changed = sorted.filter((p, i) => p.order !== i);
    history.remember({ pages: Object.fromEntries(changed.map((p) => [p.page_id, { order: p.order }])) }, null);
    sorted.forEach((p, i) => {
      if (p.order !== i) applyPage(p.page_id, { order: i });
    });
  }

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

  // A menu link clicked in the preview (which swallows clicks): link pages
  // open in a new tab, as published; the page is selected.
  const selectPageFromPreview = useCallback((id) => {
    const target = latest.current.pages.find((p) => p.page_id === id);
    const link = externalLink(target);
    if (link) window.open(link, "_blank", "noopener,noreferrer");
    selectPage(id);
  }, [selectPage]);

  // A page's own settings (title, address, ...), under its name in the side
  // panel. The button by the name also closes them; `keep` only opens.
  function openPageSettings(id, keep = false) {
    const open = !keep && id === pageId && pageSettingsOpen && !editingBlock;
    selectPage(id);
    setPageSettingsOpen(!open);
  }

  const ignoreBlockClick = useCallback(() => {}, []);

  // "+ Add block here" in the preview: after that block, or at the top.
  const fromPreview = useRef({});
  fromPreview.current.insert = (afterId) => {
    const index = afterId ? blocks.findIndex((b) => b.id === afterId) + 1 : 0;
    if (afterId && index === 0) return; // that block is gone
    openAddBlock(index);
  };
  const insertBlockAfter = useCallback((afterId) => fromPreview.current.insert(afterId), []);

  // Typing in the preview (inlineEdit.js): "start" checks the element and
  // opens the settings, "edit" saves (one undo step), "end" finishes. False
  // refuses.
  const inlineSession = useRef(null);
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
    setBlocks(
      blocks.map((b) => (b.id === target.id ? { ...b, props } : b)),
      `inline:${target.id}:${session.role}:${session.index ?? 0}`,
    );
    return true;
  };
  const editTextInPreview = useCallback((message) => fromPreview.current.text(message), []);

  function openModal(name) {
    setModalError("");
    setModal(name);
  }

  async function runModalAction(act) {
    setModalBusy(true);
    setModalError("");
    try {
      await act();
      setModal(null);
    } catch (e) {
      setModalError(e.message);
    } finally {
      setModalBusy(false);
    }
  }

  // Ask before deleting a page (from its ⋯).
  function askDeletePage(id) {
    setDeleteId(id);
    openModal("deletePage");
  }

  // Delete a page on the server; resolves to the page as it was (with any
  // unsaved edits), so undo can bring it back. No undo step of its own.
  async function removePage(id) {
    const saveError = await autosave.flush();
    if (saveError) throw new Error(saveError);
    const gone = latest.current.pages.find((p) => p.page_id === id);
    if (!gone) throw new Error("That page is already gone.");
    await api.deletePage(siteId, id, autosave.version(id) ?? gone.updated_at);
    autosave.forgetPage(id);
    setEditedSinceLoad(true);
    refreshChanges();
    const remaining = latest.current.pages.filter((p) => p.page_id !== id);
    setPages(remaining);
    if (id === latest.current.pageId) {
      selectPage(sortPages(remaining).filter(isPage)[0]?.page_id ?? null);
    }
    return structuredClone(gone);
  }

  // Undo of a delete: make the page again, with its title, address, menu
  // setting, search summary, place in the order and blocks. It gets a new id.
  async function restorePage(gone) {
    const created = await api.createPage(siteId, restoredFields(gone));
    setPages((all) => [...all, created]);
    setEditedSinceLoad(true);
    refreshChanges();
    if (isPage(created)) selectPage(created.page_id);
    return created;
  }

  // A divider in the menu: a line, or its title as a small label. It goes
  // at the end; drag it into place.
  async function addDivider() {
    try {
      const created = await api.createPage(siteId, { divider: true, title: "" });
      setPages((all) => [...all, created]);
      setEditedSinceLoad(true);
      refreshChanges();
    } catch (e) {
      history.setToast({ message: e.message, id: Date.now() });
    }
  }

  async function deletePage() {
    const gone = await removePage(deleteId);
    history.remember({ deletedPage: gone }, null);
    history.setToast({ message: `Deleted “${gone.title || "Untitled"}”`, id: Date.now(), undo: true });
  }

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
      const { published_at, ...rest } = s; // eslint-disable-line no-unused-vars
      return rest;
    });
    refreshChanges();
  }

  function refreshChanges() {
    api.getChanges(siteId).then(setChanges, () => setChanges("unavailable"));
  }

  // What's changed: once the club loads, then after each save settles.
  const siteLoaded = !!site && publishes;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshes after each finished save, not on every render
  useEffect(() => {
    if (!siteLoaded || autosave.state !== "saved") return;
    const id = setTimeout(refreshChanges, 500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteLoaded, autosave.state]);

  // ⌘Z / Ctrl+Z undoes, ⇧⌘Z / Ctrl+Y redoes, in Web Builder. Not while
  // typing in a text box: that has its own undo.
  const shortcuts = useRef({});
  shortcuts.current = { undo: history.undo, redo: history.redo };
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

  if (loadError) {
    return (
      <div className="centered-page">
        <div className="login-card">
          <h1>Couldn't open this site</h1>
          <p className="error-text">{loadError}</p>
          <a className="btn" href="#/">
            Back to your clubs
          </a>
        </div>
      </div>
    );
  }
  if (!site) return <div className="centered-page">Loading…</div>;

  const theme = resolveTheme(site.theme);
  const setTheme = (patch) => updateSite({ theme: { ...theme, ...patch } }, `theme:${Object.keys(patch).join()}`);
  const [statusKind, statusLabel] = publishStatus({ saveState: autosave.state, site, changes, editedSinceLoad });
  const sortedPages = sortPages(pages).filter(isPage);
  const conflict = autosave.conflict;

  // Club sections read the club as one object and update it with a function.
  const club = { site, ...clubData };
  const setClub = (update) =>
    setClubData((current) => {
      const { seasons, teams, staff, news, schedule, players, locations, albums, sponsors, sponsor_tiers, sponsor_levels, blocks: clubBlocks, families, programs, registrations, discounts, public_programs } =
        update({ site, ...current });
      return { seasons, teams, staff, news, schedule, players, locations, albums, sponsors, sponsor_tiers, sponsor_levels, blocks: clubBlocks, families, programs, registrations, discounts, public_programs };
    });

  // insertAt can be left from a longer page.
  const where = (() => {
    const at = Math.min(insertAt ?? (block ? blocks.indexOf(block) + 1 : blocks.length), blocks.length);
    const name = page?.title || "this page";
    if (!blocks.length) return `It's the first block on ${name}.`;
    if (at === 0) return `It goes at the top of ${name}.`;
    const before = blocks[at - 1];
    return `It goes after “${blockName(before)}” on ${name}.`;
  })();

  return (
    <div className="editor">
      {section !== "pages" ? (
        <ScreenBar site={site} name={ACTIONS[section]?.label || ""} role={role && WORKSPACES[role].label} />
      ) : (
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
                <button type="button" key={key} role="tab" aria-selected={mode === key} className={mode === key ? "active" : ""} onClick={() => setMode(key)}>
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
            {ws.publish ? <button type="button" className="btn btn-primary" onClick={openReview} disabled={publishing}>
                {publishing ? "Publishing…" : publishLabel({ site, changes })}
              </button> : null}
            <PublishMenu site={site} canPublish={!!ws.publish} onHelp={() => openModal("help")} onUnpublish={() => openModal("unpublish")} />
          </div>
        </header>
      )}
      {publishError || autosave.error ? <div className="banner-error">{publishError || `Couldn't save: ${autosave.error}`}</div> : null}
      {section === "pages" && conflict && (
        <div className="banner-conflict" role="alert">
          {conflict.kind === "deleted" ? (
            <>
              <span>
                <strong>{conflict.title}</strong> was deleted somewhere else since you opened it, so your latest edits to it aren't saved.
              </span>
              <button type="button" className="btn btn-sm btn-primary" disabled={autosave.state === "saving"} onClick={autosave.reloadTheirs}>
                Reload (let it go)
              </button>
              <button type="button" className="btn btn-sm" disabled={autosave.state === "saving"} onClick={autosave.keepMine}>
                Keep it (save mine as a new page)
              </button>
            </>
          ) : (
            <>
              <span>
                <strong>{conflict.title}</strong> was changed {conflict.by ? `by ${conflict.by}` : "in another window"} since you opened it,
                so your latest edits to it aren't saved.
              </span>
              <button type="button" className="btn btn-sm btn-primary" disabled={autosave.state === "saving"} onClick={autosave.reloadTheirs}>
                Reload to get their version
              </button>
              <button type="button" className="btn btn-sm" disabled={autosave.state === "saving"} onClick={autosave.keepMine}>
                Keep mine (replace theirs)
              </button>
            </>
          )}
        </div>
      )}

      {section !== "pages" && (
        <main className="club-section">
          {section === "teams" && <TeamsSection club={club} setClub={setClub} isAdmin={!!ws.teamsAll} myEmail={myEmail} />}
          {section === "schedule" && <ScheduleNewsSection club={club} setClub={setClub} isAdmin={!!ws.scheduleAll} gamesAll={(club.teams || []).some((t) => (t.scorekeeper_emails || []).includes(myEmail))} myEmail={myEmail} />}
          {section === "sponsors" && <SponsorsSection club={club} setClub={setClub} />}
          {section === "players" && <PlayersPage club={club} setClub={setClub} role={role} myEmail={myEmail} />}
          {section === "registration" && <RegistrationAdmin
              club={club}
              setClub={setClub}
              canManage={roles.includes("admin")}
              canSetFees={roles.includes("admin")}
              canDecide={roles.some((r) => ["admin", "accounting"].includes(r))}
              canCodes={roles.includes("admin") || roles.includes("accounting")}
            />}
          {section === "messages" && <Messages siteId={siteId} site={site} startTab={action === "send" ? "sent" : undefined} />}
          {section === "profile" && <StaffProfile club={club} setClub={setClub} myEmail={myEmail} />}
          {section === "signups" && <Signups site={site} />}
          {section === "team_albums" && <TeamAlbums site={site} />}
          {section === "billing" && <Billing club={club} canChange={roles.includes("accounting")} />}
          {section === "tasks" && <Tasks site={site} roles={roles} />}
          {section === "activity" && <Activity site={site} />}
          {section === "parents" && <ParentsSection club={club} setClub={setClub} />}
          {section === "staff" && (
            <StaffSection club={club} setClub={setClub} myEmail={myEmail} isAdmin={roles.includes("admin")}
              managerOnly={roles.includes("club_manager") && !roles.includes("admin")} />
          )}
          {section === "info" && (
            <ClubInfoSection
              site={site}
              canEditPayments={roles.includes("admin")}
              canDelete={roles.includes("admin")}
              onSaved={(saved) => {
                const { name, description, logo, info, info_updated_at } = saved;
                setSite((s) => ({ ...s, name, description, logo, info, info_updated_at }));
              }}
            />
          )}
        </main>
      )}

      <div className={mode === "style" ? "editor-body style-mode" : "editor-body"} hidden={section !== "pages"}>
        {mode === "style" && (
          <aside className="panel style-panel" aria-label="Website Style">
            <WebsiteStyle site={site} theme={theme} setTheme={setTheme} updateSite={updateSite} />
          </aside>
        )}
        <aside className="panel panel-left builder-panel" hidden={mode === "style"} aria-label="Pages and blocks">
          {/* The page being edited and its blocks. A selected block's
              settings open right under it, the page's under its name. */}
          <PageOutline
            pages={pages}
            pageId={pageId}
            siteName={site.name}
            blocks={blocks}
            selectedBlockId={editingBlock ? blockId : null}
            pageSettingsOpen={pageSettingsOpen && !editingBlock}
            onSelectPage={selectPage}
            onPageSettings={openPageSettings}
            onDeletePage={askDeletePage}
            onMovePage={movePage}
            onMovePageTo={movePageTo}
            onAddPage={() => setModal("addPage")}
            onAddDivider={addDivider}
            onRenameDivider={(id, title) => updatePage(id, { title })}
            onToggleChild={(id) => {
              const p = pages.find((x) => x.page_id === id);
              if (p) updatePage(id, { child: p.child !== true });
            }}
            onSelectBlock={selectBlock}
            onCloseBlock={() => setBlockId(null)}
            onMoveBlock={moveBlock}
            onMoveBlockTo={moveBlockTo}
            onMoveBlockToPage={moveBlockToPage}
            onDuplicateBlock={duplicateBlock}
            onRemoveBlock={removeBlock}
            onAddBlock={openAddBlock}
            blockSettings={
              editingBlock && (
                <BlockSettings
                  block={block}
                  opens={blocks[0]?.id !== block.id ? "" : !page.path ? "home" : theme.page_title || page.path.includes("/") ? "" : "page"}
                  theme={theme}
                  clubData={clubData}
                  onChange={(next, key) => setBlocks(blocks.map((b) => (b.id === block.id ? next : b)), key)}
                />
              )
            }
            pageSettings={page && <PageSettings page={page} pages={pages} site={site} updatePage={updatePage} />}
          />
        </aside>

        <main className="preview-pane">
          <div className="preview-toolbar">
            <div className="preview-toolbar-left">
              {/* Pages mode picks the page in the side panel. */}
              {mode === "style" ? (
                <select className="page-picker" aria-label="Page to preview" value={pageId || ""} onChange={(e) => selectPage(e.target.value)}>
                  {sortedPages.map((p) => (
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
          {page ? (
            <Preview
              site={site}
              pages={pages}
              page={previewPage}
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
              selectedBlockId={mode === "style" ? null : blockId}
              selectedLabel={
                mode === "build" && block && BLOCK_TYPES[block.type]
                  ? [blockKind(block), blockSummary(block)].filter(Boolean).join(" · ")
                  : ""
              }
              device={device}
              // In Style, clicking the preview doesn't leave Style.
              onSelectBlock={mode === "style" ? ignoreBlockClick : selectBlock}
              onInsertBlock={mode === "build" ? insertBlockAfter : undefined}
              onBlockAction={mode === "build" ? blockAction : undefined}
              onDropBlock={mode === "build" ? dropBlock : undefined}
              onEditText={mode === "build" ? editTextInPreview : undefined}
              onSelectPage={selectPageFromPreview}
            />
          ) : (
            <p className="muted">This club has no pages.</p>
          )}
        </main>
      </div>

      {history.toast ? <div className="toast" role="status" key={history.toast.id}>
          <span>{history.toast.message}</span>
          {history.toast.undo ? <button type="button" className="btn btn-sm" onClick={history.undo}>
              Undo
            </button> : null}
          <button type="button" className="icon-btn toast-close" aria-label="Dismiss" onClick={() => history.setToast(null)}>
            ×
          </button>
        </div> : null}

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
            setModal(null);
          }}
        />
      )}
      {modal === "addBlock" && <BlockMenu where={where} theme={theme} onAdd={addBlock} onClose={() => setModal(null)} />}
      {modal === "help" && <HelpModal site={site} onClose={() => setModal(null)} />}
      {modal === "deletePage" && (
        <ConfirmModal
          title={`Delete “${pages.find((p) => p.page_id === deleteId)?.title || "Untitled"}”?`}
          message="The page and its blocks are deleted. You can undo this right after. It disappears from the live site the next time you publish."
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
