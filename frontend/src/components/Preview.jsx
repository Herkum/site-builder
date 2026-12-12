import { useEffect, useMemo, useRef, useState } from "react";
import { renderPage } from "../render/render.js";
import siteCss from "../../../shared/site.css?raw";

// Injected into the preview only (never published): reports clicks on blocks
// and nav links to the editor, swallows link navigation, and restores the
// scroll position after each re-render.
function previewScript(scrollY) {
  return `<script>
(function () {
  var y = ${Number(scrollY) || 0};
  function restore() { if (y) window.scrollTo(0, y); }
  restore();
  addEventListener("load", restore);
  addEventListener("scroll", function () { parent.postMessage({ sb: "scroll", y: scrollY }, "*"); }, { passive: true });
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

// Today in the editor's own time zone, as YYYY-MM-DD.
function localIsoDate() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function selectionStyle(blockId) {
  const selected = blockId
    ? `[data-block-id="${CSS.escape(blockId)}"]{outline:3px solid #2f5bea;outline-offset:-3px}`
    : "";
  return `<style>[data-block-id]{cursor:pointer}[data-block-id]:hover{outline:2px dashed #2f5bea88;outline-offset:-2px}${selected}</style>`;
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
          })
        : "",
    [site, pages, page, news, staff, schedule, teams, players, locations, albums]
  );

  // Rewriting srcdoc reloads the iframe, so batch fast typing into one
  // reload, and start a newly opened page at the top.
  useEffect(() => {
    if (scrollRef.current.pageId !== page?.page_id) scrollRef.current = { pageId: page?.page_id, y: 0 };
    const id = setTimeout(() => {
      const extra = selectionStyle(selectedBlockId) + previewScript(scrollRef.current.y);
      setHtml(rendered.replace("</body>", `${extra}\n</body>`));
    }, 120);
    return () => clearTimeout(id);
  }, [rendered, selectedBlockId, page?.page_id]);

  useEffect(() => {
    function onMessage(e) {
      if (e.source !== iframeRef.current?.contentWindow || !e.data?.sb) return;
      if (e.data.sb === "scroll") scrollRef.current.y = e.data.y;
      if (e.data.sb === "block") onSelectBlock(e.data.id);
      if (e.data.sb === "page") onSelectPage(e.data.id);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelectBlock, onSelectPage]);

  return (
    <div className={`preview-stage preview-${device}`}>
      {/* No allow-same-origin: the preview runs user content and must not
          reach the editor's sessionStorage token. */}
      <iframe ref={iframeRef} title="Page preview" sandbox="allow-scripts" srcDoc={html} />
    </div>
  );
}
