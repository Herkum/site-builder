import { useEffect, useMemo, useRef, useState } from "react";
import { renderPage } from "../render/render.js";
import siteCss from "../../../shared/site.css?raw";

// Injected into the preview's <head> only (never published): reports clicks
// on blocks and nav links to the editor, swallows link navigation, restores
// the scroll position after a reload, and swaps in new page content the
// editor sends (so typing doesn't reload the frame). Messages are only taken
// from the editor (the parent window).
function previewScript(scrollY) {
  return `<script>
(function () {
  var y = ${Number(scrollY) || 0};
  function restore() { if (y) window.scrollTo(0, y); }
  addEventListener("DOMContentLoaded", function () { restore(); parent.postMessage({ sb: "ready" }, "*"); });
  addEventListener("load", restore);
  addEventListener("scroll", function () { parent.postMessage({ sb: "scroll", y: scrollY }, "*"); }, { passive: true });
  addEventListener("message", function (e) {
    if (e.source !== parent || !e.data || e.data.sb !== "update") return;
    var top = window.scrollY;
    if (typeof e.data.body === "string") document.body.innerHTML = e.data.body;
    var sel = document.getElementById("sb-selection");
    if (sel && typeof e.data.css === "string") sel.textContent = e.data.css;
    window.scrollTo(0, top);
  });
  addEventListener("click", function (e) {
    if (e.target.closest("a")) e.preventDefault();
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

// The outline on the selected block (updated in place, like the content).
function selectionCss(blockId) {
  const selected = blockId
    ? `[data-block-id="${CSS.escape(blockId)}"]{outline:3px solid #2f5bea;outline-offset:-3px}`
    : "";
  return `[data-block-id]{cursor:pointer}[data-block-id]:hover{outline:2px dashed #2f5bea88;outline-offset:-2px}${selected}`;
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
}) {
  const iframeRef = useRef(null);
  const scrollRef = useRef({ pageId: page?.page_id, y: 0 });
  const [html, setHtml] = useState("");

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
            players,
            locations,
            albums,
            sponsors,
            sponsor_tiers: sponsorTiers,
          })
        : "",
    [site, pages, page, news, staff, schedule, teams, players, locations, albums, sponsors, sponsorTiers]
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
          loaded.current = { key, ready: false, pending: null };
          const inject = `<style id="sb-selection">${selectionCss(selectedBlockId)}</style>${previewScript(scrollRef.current.y)}\n</head>`;
          setHtml(parts.head.replace("</head>", inject) + parts.body + parts.tail);
        } else {
          const message = { sb: "update", body: parts.body, css: selectionCss(selectedBlockId) };
          if (loaded.current.ready) send(message);
          else loaded.current.pending = message;
        }
      },
      reload ? 120 : 30
    );
    return () => clearTimeout(id);
  }, [rendered, selectedBlockId, page?.page_id]);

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
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelectBlock, onSelectPage]);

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
