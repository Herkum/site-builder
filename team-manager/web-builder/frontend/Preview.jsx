// COPY of frontend/src/components/Preview.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clubTimeZone, withLevelDates } from "../../../frontend/src/common.js";
import { albumPages, renderPage } from "./render/render.js";
import siteCss from "../../../shared/site.css?raw";

// The generic player picture for development (frontend/public/dev/player.svg),
// as a full URL since the preview frame has no address of its own.
const DEV_PLAYER_PHOTO = import.meta.env.DEV ? `${window.location.origin}/dev/player.svg` : "";

// Preview-only script (never published): reports clicks on blocks, nav links,
// and "+ Add block here" points to the editor, swallows navigation, keeps the
// scroll position, and swaps in new content the editor sends (so typing
// doesn't reload). Takes messages only from the parent. Each "+" names the
// block it follows ("" = top). `order` is the page's block ids, since a row's
// columns put its blocks out of order in the page.
function previewScript(scrollY, selectedId, order) {
  return `<script>
(function () {
  var y = ${Number(scrollY) || 0};
  var selected = ${JSON.stringify(selectedId || "").replace(/</g, "\\u003c")};
  var order = ${JSON.stringify(order || []).replace(/</g, "\\u003c")};
  // The page's blocks in the page's order, those in a row's columns
  // (.sb-row > .sb-col) included.
  function pageBlocks() {
    var found = Array.prototype.slice.call(document.querySelectorAll("main > [data-block-id], main > .sb-row > .sb-col > [data-block-id], main > .sb-banner-row .sb-col > [data-block-id]"));
    return found.sort(function (a, b) { return order.indexOf(a.getAttribute("data-block-id")) - order.indexOf(b.getAttribute("data-block-id")); });
  }
  function inRow(block) { return block.parentNode.classList.contains("sb-col"); }
  // The selected block's toolbar (drag, ↑ ↓ or ← → in a row, ⧉, delete), at
  // its top right, in Pages mode only (styles in selectionCss). Its buttons
  // tell the editor.
  function tools() {
    var old = document.querySelector(".sb-block-tools");
    if (old) old.remove();
    if (!selected) return;
    var blocks = pageBlocks();
    var at = -1;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].getAttribute("data-block-id") === selected) at = i;
    if (at < 0) return;
    var row = inRow(blocks[at]);
    var bar = document.createElement("div");
    bar.className = "sb-block-tools";
    [["drag", "\u283F", "Drag to move", false],
     ["up", row ? "\u2190" : "\u2191", row ? "Move block left" : "Move block up", at === 0],
     ["down", row ? "\u2192" : "\u2193", row ? "Move block right" : "Move block down", at === blocks.length - 1],
     ["duplicate", "\u29C9", "Duplicate block", false], ["delete", "\u00D7", "Delete block", false]].forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-action", t[0]);
      b.setAttribute("aria-label", t[2]);
      b.title = t[2];
      b.textContent = t[1];
      b.disabled = t[3];
      if (t[0] === "drag") b.draggable = true;
      bar.appendChild(b);
    });
    blocks[at].appendChild(bar);
  }
  // Dragging the selected block (its toolbar's handle) onto another: before
  // or after it, by the half the pointer is in (left/right in a row, else
  // top/bottom). The drop tells the editor.
  var dragging = null, dropAt = null;
  function clearDrop() {
    if (dropAt) dropAt.el.classList.remove("sb-drop-before", "sb-drop-after");
    dropAt = null;
  }
  addEventListener("dragstart", function (e) {
    if (!e.target.closest || !e.target.closest('.sb-block-tools [data-action="drag"]')) return;
    dragging = selected;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", selected);
    var block = e.target.closest("[data-block-id]");
    if (block) e.dataTransfer.setDragImage(block, 20, 20);
  });
  addEventListener("dragover", function (e) {
    if (!dragging) return;
    var block = e.target.closest && e.target.closest("main [data-block-id]");
    if (!block || pageBlocks().indexOf(block) < 0 || block.getAttribute("data-block-id") === dragging) { clearDrop(); return; }
    e.preventDefault();
    var box = block.getBoundingClientRect();
    var after = inRow(block) ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2;
    if (dropAt && dropAt.el === block && dropAt.after === after) return;
    clearDrop();
    dropAt = { el: block, after: after };
    block.classList.add(after ? "sb-drop-after" : "sb-drop-before");
  });
  addEventListener("drop", function (e) {
    if (!dragging) return;
    e.preventDefault();
    if (dropAt) parent.postMessage({ sb: "move", id: dragging, target: dropAt.el.getAttribute("data-block-id"), after: dropAt.after }, "*");
    clearDrop();
    dragging = null;
  });
  addEventListener("dragend", function () { clearDrop(); dragging = null; });
  function restore() { if (y) window.scrollTo(0, y); }
  function gap(after) {
    var g = document.createElement("div");
    g.className = "sb-insert";
    g.setAttribute("data-after", after);
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "+ Add block here";
    g.appendChild(b);
    return g;
  }
  // The text that can be typed in (see editTarget): a text cursor and a
  // dashed outline on hover (styles in selectionCss, only in Pages mode).
  function markEditable() {
    var blocks = document.querySelectorAll("[data-block-id]");
    for (var i = 0; i < blocks.length; i++) {
      var found = [blocks[i].querySelector("h1, h2")];
      found.push.apply(found, blocks[i].querySelectorAll(".sb-content-body > a.sb-button, .sb-content-text > p"));
      for (var j = 0; j < found.length; j++) {
        if (!found[j]) continue;
        found[j].classList.add("sb-editable");
      }
    }
  }
  function addInserts() {
    markEditable();
    var main = document.querySelector("main");
    if (!main) return;
    var blocks = pageBlocks();
    main.insertBefore(gap(""), main.firstChild);
    // A row gets one "+", after it, following its last block.
    for (var i = 0; i < blocks.length; i++) {
      var id = blocks[i].getAttribute("data-block-id");
      var row = blocks[i].closest(".sb-row");
      if (!row) blocks[i].after(gap(id));
      else if (!blocks[i + 1] || blocks[i + 1].closest(".sb-row") !== row) (row.closest(".sb-banner-row") || row).after(gap(id));
    }
  }
  addEventListener("DOMContentLoaded", function () { shown = null; addInserts(); tools(); restore(); parent.postMessage({ sb: "ready" }, "*"); });
  addEventListener("load", restore);
  addEventListener("scroll", function () { parent.postMessage({ sb: "scroll", y: scrollY }, "*"); }, { passive: true });
  // Typing in the preview: double-clicking a heading, Content paragraph, or
  // button makes it editable. Changes go to the editor (which may refuse at
  // the start, edit-refused); new content waits until typing ends so the text
  // isn't replaced under the cursor.
  var shown = null, pending = null, editing = null, lastClick = null;
  // A block picked in the side panel (not here, by a click) comes into view.
  var picked = null;
  function showSelected() {
    var block = selected && selected !== picked && pageBlocks().filter(function (b) { return b.getAttribute("data-block-id") === selected; })[0];
    if (!block) return;
    var box = block.getBoundingClientRect();
    var seen = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
    if (seen < Math.min(box.height, innerHeight * 0.5)) window.scrollTo({ top: scrollY + box.top - 60, behavior: "smooth" });
  }
  function applyUpdate(data) {
    var was = selected;
    var top = window.scrollY;
    if (Array.isArray(data.order)) order = data.order;
    if (typeof data.body === "string" && data.body !== shown) { document.body.innerHTML = data.body; shown = data.body; addInserts(); }
    if (typeof data.selected === "string") selected = data.selected;
    tools();
    window.scrollTo(0, top);
    if (selected !== was) showSelected();
    picked = null;
  }
  function editTarget(el) {
    var block = el.closest("[data-block-id]");
    if (!block) return null;
    var id = block.getAttribute("data-block-id");
    var h = el.closest("h1, h2");
    if (h && block.querySelector("h1, h2") === h) return { el: h, blockId: id, role: "heading", index: 0 };
    var button = el.closest(".sb-content-body > a.sb-button");
    if (button) return { el: button, blockId: id, role: "button", index: 0 };
    var para = el.closest(".sb-content-text > p");
    if (para) return { el: para, blockId: id, role: "para", index: Array.prototype.indexOf.call(para.parentNode.children, para) };
    return null;
  }
  function startEdit(t) {
    var el = t.el;
    editing = { el: el, original: el.innerText, oneLine: t.role !== "para" };
    try { el.contentEditable = "plaintext-only"; } catch (err) {}
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.classList.add("sb-editing");
    el.focus();
    parent.postMessage({ sb: "edit-start", blockId: t.blockId, role: t.role, index: t.index, text: editing.original }, "*");
  }
  function endEdit(revert) {
    if (!editing) return;
    var e = editing;
    editing = null;
    if (revert) { e.el.innerText = e.original; parent.postMessage({ sb: "edit", text: e.original }, "*"); }
    e.el.removeAttribute("contenteditable");
    e.el.classList.remove("sb-editing");
    parent.postMessage({ sb: "edit-end" }, "*");
    if (pending) { applyUpdate(pending); pending = null; }
  }
  addEventListener("input", function (e) {
    if (editing && e.target === editing.el) parent.postMessage({ sb: "edit", text: editing.el.innerText }, "*");
  });
  addEventListener("keydown", function (e) {
    if (!editing) return;
    if (e.key === "Escape") { e.preventDefault(); endEdit(true); }
    else if (e.key === "Enter" && editing.oneLine) { e.preventDefault(); editing.el.blur(); }
  });
  addEventListener("focusout", function (e) {
    if (editing && e.target === editing.el) endEdit(false);
  });
  addEventListener("blur", function () { endEdit(false); });
  addEventListener("message", function (e) {
    if (e.source !== parent || !e.data) return;
    if (e.data.sb === "edit-refused") { if (editing) { var el = editing.el; editing.original = el.innerText; endEdit(false); } return; }
    if (e.data.sb !== "update") return;
    var sel = document.getElementById("sb-selection");
    if (sel && typeof e.data.css === "string") sel.textContent = e.data.css;
    if (editing) pending = e.data;
    else applyUpdate(e.data);
  });
  addEventListener("click", function (e) {
    if (editing && editing.el.contains(e.target)) return;
    var tool = e.target.closest(".sb-block-tools button");
    if (tool && tool.getAttribute("data-action") === "drag") return;
    if (tool) { parent.postMessage({ sb: "block-action", action: tool.getAttribute("data-action"), id: selected }, "*"); return; }
    if (e.target.closest("a")) e.preventDefault();
    // Two clicks on the same text within a moment: edit it (the page may
    // have been redrawn between them, so it's matched by block and place).
    var t = editTarget(e.target);
    if (t) {
      var key = t.blockId + "|" + t.role + "|" + t.index;
      if (lastClick && lastClick.key === key && Date.now() - lastClick.at < 450) {
        lastClick = null;
        startEdit(editTarget(e.target) || t);
        return;
      }
      lastClick = { key: key, at: Date.now() };
    } else lastClick = null;
    var insert = e.target.closest(".sb-insert button");
    if (insert) { parent.postMessage({ sb: "insert", after: insert.parentNode.getAttribute("data-after") }, "*"); return; }
    var nav = e.target.closest("[data-page-id]");
    if (nav) { parent.postMessage({ sb: "page", id: nav.getAttribute("data-page-id") }, "*"); return; }
    // An album card or link: show that album's page (photos/<id>/).
    var link = e.target.closest("a[href]");
    var href = link && !link.hasAttribute("data-lightbox") ? link.getAttribute("href") : "";
    var at = href.indexOf("/photos/");
    if (at >= 0) { parent.postMessage({ sb: "album", id: href.slice(at + 8).split("/")[0] }, "*"); return; }
    var block = e.target.closest("[data-block-id]");
    if (block) picked = block.getAttribute("data-block-id");
    if (block) parent.postMessage({ sb: "block", id: block.getAttribute("data-block-id") }, "*");
  });
})();
</script>`;
}

// A rendered page in three parts: everything up to and including <body ...>,
// the body content, and </body></html>. Only a change to the first reloads.
// The renderers put <body> at the start of a line; "<body" elsewhere (the
// inlined site.css's comments, say) isn't it.
function splitPage(html) {
  const bodyAt = html.indexOf("\n<body") + 1;
  const open = html.indexOf(">", bodyAt) + 1;
  const end = html.lastIndexOf("</body>");
  return { head: html.slice(0, open), body: html.slice(open, end), tail: html.slice(end) };
}

// The desktop preview's page width, before it's scaled to fit the editor.
const DESKTOP_WIDTH = 1280;

// The selected block's outline and the "+" points, updated in place.
const INSERT_CSS =
  ".sb-insert{position:relative;height:0;z-index:5}" +
  '.sb-insert::before{content:"";position:absolute;left:0;right:0;top:-12px;height:24px}' +
  ".sb-insert button{position:absolute;z-index:1;left:50%;top:0;transform:translate(-50%,-50%);opacity:0;transition:opacity .12s;" +
  "padding:5px 14px;border:0;border-radius:999px;background:#2f5bea;color:#fff;font:600 12px/1.2 system-ui,sans-serif;" +
  "cursor:pointer;box-shadow:0 2px 8px rgba(47,91,234,.35)}" +
  '.sb-insert:hover::after{content:"";position:absolute;left:24px;right:24px;top:-1px;border-top:2px solid #2f5bea}' +
  ".sb-insert:hover button,.sb-insert button:focus-visible{opacity:1}";

// As a CSS string: quotes and backslashes escaped, and "<" too, so the
// text can't end the <style> element it sits in.
const cssString = (text) => `"${String(text).replace(/[\\"]/g, "\\$&").replace(/</g, "\\3c ").replace(/\s+/g, " ")}"`;

function selectionCss(blockId, insertable, label) {
  const sel = blockId ? `[data-block-id="${CSS.escape(blockId)}"]` : "";
  const selected = sel
    ? `${sel}{outline:3px solid #2f5bea;outline-offset:-3px;position:relative}` +
      (label
        ? `${sel}::before{content:${cssString(label)};position:absolute;z-index:6;top:0;left:0;max-width:70%;overflow:hidden;` +
          "text-overflow:ellipsis;white-space:nowrap;padding:3px 10px;background:#2f5bea;color:#fff;" +
          "font:600 12px/1.4 system-ui,sans-serif;border-radius:0 0 6px 0;pointer-events:none}"
        : "")
    : "";
  const inserts = insertable
    ? INSERT_CSS +
      ".sb-editable{cursor:text}" +
      // Outlines only: no border-radius here, which would square off a
      // rounded button while it's hovered or edited.
      ".sb-editable:hover{outline:1px dashed #2f5bea99;outline-offset:4px}" +
      ".sb-editing,.sb-editing:hover{outline:2px solid #2f5bea;outline-offset:4px;cursor:text}"
    : ".sb-insert{display:none}";
  // The selected block's toolbar (see tools() in the preview script).
  const tools = insertable
    ? ".sb-block-tools{position:absolute;z-index:7;top:6px;right:6px;display:flex;gap:2px;padding:3px;border-radius:8px;" +
      "background:#2f5bea;box-shadow:0 2px 8px rgba(16,24,40,.25)}" +
      ".sb-block-tools button{width:30px;height:28px;border:0;border-radius:6px;background:none;color:#fff;" +
      "font:600 15px/1 system-ui,sans-serif;cursor:pointer}" +
      ".sb-block-tools button:hover:not(:disabled),.sb-block-tools button:focus-visible{background:rgba(255,255,255,.2)}" +
      ".sb-block-tools button:disabled{opacity:.4;cursor:default}" +
      '.sb-block-tools button[data-action="delete"]:hover{background:#d23b3b}' +
      '.sb-block-tools button[data-action="drag"]{cursor:grab}' +
      // Where a dragged block lands.
      ".sb-drop-before,.sb-drop-after{position:relative}" +
      '.sb-drop-before::after,.sb-drop-after::after{content:"";position:absolute;z-index:8;background:#2f5bea;pointer-events:none}' +
      ".sb-drop-before::after{left:0;right:0;top:0;height:4px}.sb-drop-after::after{left:0;right:0;bottom:0;height:4px}" +
      ".sb-col>.sb-drop-before::after{right:auto;bottom:0;width:4px;height:auto}" +
      ".sb-col>.sb-drop-after::after{left:auto;top:0;width:4px;height:auto}"
    : ".sb-block-tools{display:none}";
  return `[data-block-id]{cursor:pointer}[data-block-id]:hover{outline:2px dashed #2f5bea88;outline-offset:-2px}${selected}${inserts}${tools}`;
}

// The club data a preview draws, as renderPage's options.
function renderOptions(site, today, d) {
  return {
    basePath: "/",
    inlineCss: siteCss,
    preview: true,
    year: Number(today.slice(0, 4)),
    today,
    signInUrl: `${window.location.origin}/#/club/${site.site_id}`,
    info: site.info,
    news: d.news,
    staff: d.staff,
    schedule: d.schedule,
    teams: d.teams,
    players: d.players,
    locations: d.locations,
    albums: d.albums,
    // A sponsorship bought online shows once an admin approves it.
    sponsors: withLevelDates({ sponsor_tiers: d.sponsorTiers, sponsor_levels: d.sponsorLevels }, d.sponsors.filter((s) => s.approval !== "pending")),
    sponsor_tiers: d.sponsorTiers,
    sponsor_levels: d.sponsorLevels,
    programs: d.programs,
  };
}

// Today in the club's time zone (YYYY-MM-DD), checked every minute.
function useClubToday(site) {
  const zone = clubTimeZone(site.info?.timezone);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  return now.toLocaleDateString("sv-SE", { timeZone: zone });
}

// Desktop draws at a real desktop width scaled to fit; Phone is actual
// size. [the stage's ref, the frame's style]
function useStage(device) {
  const stageRef = useRef(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = stageRef.current;
    const observer = el ? new ResizeObserver(([entry]) => setStage({ width: entry.contentRect.width, height: entry.contentRect.height })) : null;
    if (el) observer.observe(el);
    return () => observer?.disconnect();
  }, []);
  const scale = device === "desktop" && stage.width ? Math.min(1, stage.width / DESKTOP_WIDTH) : 1;
  const style = scale < 1 ? { width: DESKTOP_WIDTH, height: stage.height / scale, transform: `scale(${scale})`, transformOrigin: "0 0" } : undefined;
  return [stageRef, style];
}

// What a message from the preview's script does, by its `sb`.
function frameMessage(d, h) {
  const edit = () => {
    const ok = h.onEditText ? h.onEditText(d) : false;
    if (!ok && d.sb === "edit-start") h.send({ sb: "edit-refused" });
  };
  const acts = {
    ready: () => {
      h.loaded.current.ready = true;
      if (h.loaded.current.pending) h.send(h.loaded.current.pending);
      h.loaded.current.pending = null;
    },
    scroll: () => {
      h.scrollRef.current.y = d.y;
    },
    block: () => h.onSelectBlock(d.id),
    page: () => {
      h.setAlbumId(null);
      h.onSelectPage(d.id);
    },
    album: () => h.setAlbumId(String(d.id || "")),
    insert: () => h.onInsertBlock?.(String(d.after || "")),
    "block-action": () => h.onBlockAction?.(String(d.action), String(d.id || "")),
    move: () => h.onDropBlock?.(String(d.id || ""), String(d.target || ""), d.after === true),
    "edit-start": edit,
    edit,
    "edit-end": edit,
  };
  if (Object.hasOwn(acts, d.sb)) acts[d.sb]();
}

export default function Preview({
  site,
  pages,
  page: pickedPage,
  news,
  staff,
  schedule,
  teams,
  players,
  locations,
  albums,
  sponsors,
  sponsorTiers,
  sponsorLevels,
  programs,
  selectedBlockId,
  device,
  onSelectBlock,
  onSelectPage,
  // Called with the id of the block to add after ("" for the top); none
  // hides the "+ Add block here" points.
  onInsertBlock: insertBlockProp,
  // The selected block's toolbar in the preview: onBlockAction(action, id),
  // action "up" | "down" | "duplicate" | "delete".
  onBlockAction,
  // A block dragged in the preview: onDropBlock(id, targetId, after).
  onDropBlock,
  // Text typed in the preview: called with the preview's edit-start, edit,
  // and edit-end messages; false refuses (see inlineEdit.js).
  onEditText,
  // The selected block's name, shown on its outline.
  selectedLabel = "",
}) {
  const iframeRef = useRef(null);
  // An album page (photos/<id>/), shown when an album link is clicked;
  // read-only, and any page pick leaves it.
  const [album, setAlbum] = useState({ id: null, from: null });
  const albumId = album.from === pickedPage?.page_id ? album.id : null;
  const pickedId = useRef(null);
  pickedId.current = pickedPage?.page_id ?? null;
  const setAlbumId = useCallback((id) => setAlbum({ id, from: pickedId.current }), []);
  const albumPage = albumId ? albumPages(albums).find((p) => p.page_id === `album-${albumId}`) : null;
  const page = albumPage || pickedPage;
  const onInsertBlock = albumPage ? undefined : insertBlockProp;
  const scrollRef = useRef({ pageId: page?.page_id, y: 0 });
  const [html, setHtml] = useState("");

  // Dev server only: players without a photo get a generic one in the
  // preview.
  const previewPlayers = useMemo(
    () => (DEV_PLAYER_PHOTO && Array.isArray(players) ? players.map((x) => (x && !x.photo ? { ...x, photo: DEV_PLAYER_PHOTO } : x)) : players),
    [players]
  );

  const today = useClubToday(site);
  const rendered = useMemo(
    () => (page ? renderPage(site, pages, page, renderOptions(site, today, { news, staff, schedule, teams, players: previewPlayers, locations, albums, sponsors, sponsorTiers, sponsorLevels, programs })) : ""),
    [site, pages, page, news, staff, schedule, teams, previewPlayers, locations, albums, sponsors, sponsorTiers, sponsorLevels, programs, today]
  );

  // The page's block ids in order (see previewScript); a change redraws the
  // page anyway, so it rides along with the content.
  const blockOrder = (Array.isArray(page?.blocks) ? page.blocks : []).map((b) => String(b?.id || ""));
  const loaded = useRef({ key: null, ready: false, pending: null });
  const send = (message) => iframeRef.current?.contentWindow?.postMessage(message, "*");

  // While the frame's <head> and page stay the same, edits are swapped in as
  // new body content; otherwise it reloads (srcdoc). Updates wait for a ready
  // frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: redraws on new HTML; send and the block order are read as they are then
  useEffect(() => {
    const parts = splitPage(rendered);
    const key = `${page?.page_id}\n${parts.head}`;
    const reload = key !== loaded.current.key;
    const id = setTimeout(
      () => {
        if (reload) {
          // A newly opened page starts at the top.
          if (scrollRef.current.pageId !== page?.page_id) scrollRef.current = { pageId: page?.page_id, y: 0 };
          loaded.current = { key, ready: false, pending: null, body: parts.body };
          const inject = `<style id="sb-selection">${selectionCss(selectedBlockId, !!onInsertBlock, selectedLabel)}</style>${previewScript(scrollRef.current.y, onInsertBlock ? selectedBlockId : "", blockOrder)}\n</head>`;
          setHtml(parts.head.replace("</head>", inject) + parts.body + parts.tail);
        } else {
          // Only new content redraws the page; a selection change alone
          // just restyles it (so a calendar keeps its month, say).
          const message = { sb: "update", css: selectionCss(selectedBlockId, !!onInsertBlock, selectedLabel), selected: (onInsertBlock && selectedBlockId) || "", order: blockOrder };
          if (parts.body !== loaded.current.body) {
            message.body = parts.body;
            loaded.current.body = parts.body;
          }
          if (loaded.current.ready) send(message);
          else loaded.current.pending = { ...loaded.current.pending, ...message };
        }
      },
      reload ? 120 : 30
    );
    return () => clearTimeout(id);
  }, [rendered, selectedBlockId, selectedLabel, page?.page_id, !!onInsertBlock]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: one listener; send only posts to the frame
  useEffect(() => {
    function onMessage(e) {
      if (e.source !== iframeRef.current?.contentWindow || !e.data?.sb) return;
      frameMessage(e.data, { loaded, send, scrollRef, setAlbumId, onSelectBlock, onSelectPage, onInsertBlock, onBlockAction, onDropBlock, onEditText });
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelectBlock, onSelectPage, onInsertBlock, onEditText, onBlockAction, onDropBlock, setAlbumId]);

  const [stageRef, frameStyle] = useStage(device);

  return (
    <div ref={stageRef} className={`preview-stage preview-${device}`}>
      {albumPage ? <div className="preview-album-bar">
          <span>Album page: {albumPage.title} (as published at photos/…)</span>
          <button type="button" className="btn btn-sm" onClick={() => setAlbumId(null)}>Back to {pickedPage?.title || "the page"}</button>
        </div> : null}
      {/* No allow-same-origin: the preview runs user content and must not
          reach the editor's localStorage token. */}
      <iframe ref={iframeRef} title="Page preview" sandbox="allow-scripts" srcDoc={html} style={frameStyle} />
    </div>
  );
}
