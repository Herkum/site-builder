import { useEffect, useMemo, useRef, useState } from "react";
import { renderPage } from "../render/render.js";
import siteCss from "../../../shared/site.css?raw";

// The generic player picture for development (frontend/public/dev/player.svg),
// as a full URL since the preview frame has no address of its own.
const DEV_PLAYER_PHOTO = import.meta.env.DEV ? `${window.location.origin}/dev/player.svg` : "";

// Injected into the preview's <head> only (never published): reports clicks
// on blocks, nav links, and "+ Add block here" to the editor, swallows link
// navigation, restores the scroll position after a reload, and swaps in new
// page content the editor sends (so typing doesn't reload the frame).
// Messages are only taken from the editor (the parent window). The "+"
// points sit between the blocks in <main>, each naming the block it follows
// ("" for the top); selectionCss shows or hides them.
function previewScript(scrollY, selectedId) {
  return `<script>
(function () {
  var y = ${Number(scrollY) || 0};
  var selected = ${JSON.stringify(selectedId || "").replace(/</g, "\\u003c")};
  // The selected block's toolbar (↑ ↓ ⧉ delete), at its top right, in
  // Pages mode only (styles in selectionCss). Its buttons tell the editor.
  function tools() {
    var old = document.querySelector(".sb-block-tools");
    if (old) old.remove();
    if (!selected) return;
    var blocks = Array.prototype.slice.call(document.querySelectorAll("main > [data-block-id]"));
    var at = -1;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].getAttribute("data-block-id") === selected) at = i;
    if (at < 0) return;
    var bar = document.createElement("div");
    bar.className = "sb-block-tools";
    [["up", "\u2191", "Move block up", at === 0], ["down", "\u2193", "Move block down", at === blocks.length - 1],
     ["duplicate", "\u29C9", "Duplicate block", false], ["delete", "\u00D7", "Delete block", false]].forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-action", t[0]);
      b.setAttribute("aria-label", t[2]);
      b.title = t[2];
      b.textContent = t[1];
      b.disabled = t[3];
      bar.appendChild(b);
    });
    blocks[at].appendChild(bar);
  }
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
    var blocks = main.querySelectorAll(":scope > [data-block-id]");
    main.insertBefore(gap(""), main.firstChild);
    for (var i = 0; i < blocks.length; i++) blocks[i].after(gap(blocks[i].getAttribute("data-block-id")));
  }
  addEventListener("DOMContentLoaded", function () { shown = null; addInserts(); tools(); restore(); parent.postMessage({ sb: "ready" }, "*"); });
  addEventListener("load", restore);
  addEventListener("scroll", function () { parent.postMessage({ sb: "scroll", y: scrollY }, "*"); }, { passive: true });
  // Typing in the preview: a double-click on a block's heading, a Content
  // block's paragraph, or its button makes that text editable. Each change
  // goes to the editor, which can refuse at the start (edit-refused); new
  // content from the editor waits until the typing ends, so the text being
  // typed in isn't replaced under the cursor.
  var shown = null, pending = null, editing = null, lastClick = null;
  function applyUpdate(data) {
    var top = window.scrollY;
    if (typeof data.body === "string" && data.body !== shown) { document.body.innerHTML = data.body; shown = data.body; addInserts(); }
    if (typeof data.selected === "string") selected = data.selected;
    tools();
    window.scrollTo(0, top);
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
    var block = e.target.closest("[data-block-id]");
    if (block) parent.postMessage({ sb: "block", id: block.getAttribute("data-block-id") }, "*");
  });
})();
</script>`;
}

// A rendered page in three parts: everything up to and including <body ...>,
// the body content, and </body></html>. Only a change to the first reloads.
function splitPage(html) {
  const bodyAt = html.indexOf("<body");
  const open = html.indexOf(">", bodyAt) + 1;
  const end = html.lastIndexOf("</body>");
  return { head: html.slice(0, open), body: html.slice(open, end), tail: html.slice(end) };
}

// The desktop preview's page width, before it's scaled to fit the editor.
const DESKTOP_WIDTH = 1280;

// Today in the editor's own time zone, as YYYY-MM-DD.
function localIsoDate() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

// The outline on the selected block, and the "+ Add block here" points
// (shown when hovering between blocks, or hidden), updated in place like the
// content.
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
      '.sb-block-tools button[data-action="delete"]:hover{background:#d23b3b}'
    : ".sb-block-tools{display:none}";
  return `[data-block-id]{cursor:pointer}[data-block-id]:hover{outline:2px dashed #2f5bea88;outline-offset:-2px}${selected}${inserts}${tools}`;
}

export default function Preview({
  site,
  pages,
  page,
  news,
  staff,
  schedule,
  teams,
  players,
  locations,
  albums,
  sponsors,
  sponsorTiers,
  selectedBlockId,
  device,
  onSelectBlock,
  onSelectPage,
  // Called with the id of the block to add after ("" for the top); none
  // hides the "+ Add block here" points.
  onInsertBlock,
  // The selected block's toolbar in the preview: onBlockAction(action, id),
  // action "up" | "down" | "duplicate" | "delete".
  onBlockAction,
  // Text typed in the preview: called with the preview's edit-start, edit,
  // and edit-end messages; false refuses (see inlineEdit.js).
  onEditText,
  // The selected block's name, shown on its outline.
  selectedLabel = "",
}) {
  const iframeRef = useRef(null);
  const scrollRef = useRef({ pageId: page?.page_id, y: 0 });
  const [html, setHtml] = useState("");

  // In development (npm run dev) players without a photo get a generic one,
  // so roster cards look filled in. Only in the preview, and never in a
  // build: real players and published sites are unchanged.
  const previewPlayers = useMemo(
    () => (DEV_PLAYER_PHOTO && Array.isArray(players) ? players.map((x) => (x && !x.photo ? { ...x, photo: DEV_PLAYER_PHOTO } : x)) : players),
    [players]
  );

  const rendered = useMemo(
    () =>
      page
        ? renderPage(site, pages, page, {
            basePath: "/",
            inlineCss: siteCss,
            preview: true,
            year: new Date().getFullYear(),
            today: localIsoDate(),
            signInUrl: `${window.location.origin}/#/club/${site.site_id}`,
            info: site.info,
            news,
            staff,
            schedule,
            teams,
            players: previewPlayers,
            locations,
            albums,
            sponsors,
            sponsor_tiers: sponsorTiers,
          })
        : "",
    [site, pages, page, news, staff, schedule, teams, previewPlayers, locations, albums, sponsors, sponsorTiers]
  );

  // What the frame has loaded: its <head> (theme, fonts, styles) and page.
  // While those stay the same, edits are sent as new body content and
  // swapped in place (no reload, no jump); a change to either reloads the
  // frame (srcdoc). Updates sent before the frame is ready wait for it.
  const loaded = useRef({ key: null, ready: false, pending: null });
  const send = (message) => iframeRef.current?.contentWindow?.postMessage(message, "*");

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
          const inject = `<style id="sb-selection">${selectionCss(selectedBlockId, !!onInsertBlock, selectedLabel)}</style>${previewScript(scrollRef.current.y, onInsertBlock ? selectedBlockId : "")}\n</head>`;
          setHtml(parts.head.replace("</head>", inject) + parts.body + parts.tail);
        } else {
          // Only new content redraws the page; a selection change alone
          // just restyles it (so a calendar keeps its month, say).
          const message = { sb: "update", css: selectionCss(selectedBlockId, !!onInsertBlock, selectedLabel), selected: (onInsertBlock && selectedBlockId) || "" };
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

  useEffect(() => {
    function onMessage(e) {
      if (e.source !== iframeRef.current?.contentWindow || !e.data?.sb) return;
      if (e.data.sb === "ready") {
        loaded.current.ready = true;
        if (loaded.current.pending) send(loaded.current.pending);
        loaded.current.pending = null;
      }
      if (e.data.sb === "scroll") scrollRef.current.y = e.data.y;
      if (e.data.sb === "block") onSelectBlock(e.data.id);
      if (e.data.sb === "page") onSelectPage(e.data.id);
      if (e.data.sb === "insert" && onInsertBlock) onInsertBlock(String(e.data.after || ""));
      if (e.data.sb === "block-action" && onBlockAction) onBlockAction(String(e.data.action), String(e.data.id || ""));
      if (["edit-start", "edit", "edit-end"].includes(e.data.sb)) {
        const ok = onEditText ? onEditText(e.data) : false;
        if (!ok && e.data.sb === "edit-start") send({ sb: "edit-refused" });
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelectBlock, onSelectPage, onInsertBlock, onEditText, onBlockAction]);

  // Desktop: draw the page at a real desktop width and scale it to fit, so
  // layout widths look as they will on a laptop (the column is narrower
  // than the site's content width). Phone: actual size.
  const stageRef = useRef(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setStage({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const scale = device === "desktop" && stage.width ? Math.min(1, stage.width / DESKTOP_WIDTH) : 1;
  const frameStyle =
    scale < 1
      ? { width: DESKTOP_WIDTH, height: stage.height / scale, transform: `scale(${scale})`, transformOrigin: "0 0" }
      : undefined;

  return (
    <div ref={stageRef} className={`preview-stage preview-${device}`}>
      {/* No allow-same-origin: the preview runs user content and must not
          reach the editor's sessionStorage token. */}
      <iframe ref={iframeRef} title="Page preview" sandbox="allow-scripts" srcDoc={html} style={frameStyle} />
    </div>
  );
}
