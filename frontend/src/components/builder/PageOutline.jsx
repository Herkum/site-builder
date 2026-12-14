import { Fragment, useEffect, useRef, useState } from "react";
import { BLOCK_TYPES, blockSummary } from "../../blockTypes.js";
import { sortPages } from "../../render/render.js";
import { Icon } from "../Icons.jsx";

// The side panel's outline: pages, with the open page's blocks nested under
// it (blocks belong to their page). Blocks move by dragging or with ↑ ↓.
// Settings open in place: the selected block's under it (click it again to
// close), and the page's under the page row (its ⋯ button).
export default function PageOutline({
  pages,
  pageId,
  blocks,
  selectedBlockId,
  pageSettingsOpen,
  blockSettings,
  pageSettings,
  onSelectPage,
  onPageSettings,
  onDeletePage,
  onMovePage,
  onMovePageTo,
  onAddPage,
  onSelectBlock,
  onCloseBlock,
  onMoveBlock,
  onMoveBlockTo,
  onDuplicateBlock,
  onRemoveBlock,
  onAddBlock,
}) {
  const [drag, setDrag] = useState(null); // { from, to }: the block dragged and where it would land
  const [pageDrag, setPageDrag] = useState(null); // the same, for a page
  // Bring what just opened into view (e.g. a block clicked in the preview).
  const openRef = useRef(null);
  useEffect(() => {
    openRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedBlockId, pageSettingsOpen, pageId]);
  return (
    <section>
      <div className="panel-heading">
        <h3>Pages</h3>
        <button className="btn btn-sm" onClick={onAddPage}>
          + Page
        </button>
      </div>
      <ul className="item-list page-tree">
        {sortPages(pages).map((p, i, all) => {
          const open = p.page_id === pageId;
          return (
            <li key={p.page_id} className="page-node">
              <div
                className={[
                  open ? (selectedBlockId ? "page-row current" : "page-row selected") : "page-row",
                  pageDrag && pageDrag.from === i ? "dragging" : "",
                  pageDrag && pageDrag.to === i && pageDrag.from !== i && pageDrag.from !== i - 1 ? "drop-before" : "",
                  pageDrag && pageDrag.to === i + 1 && i === all.length - 1 && pageDrag.from !== i ? "drop-after" : "",
                ].join(" ")}
                ref={open && pageSettingsOpen ? openRef : null}
                // Drag a page to move it (the ↑ ↓ buttons do the same from
                // the keyboard). Block drags inside it are their own.
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", p.page_id);
                  setPageDrag({ from: i, to: i });
                }}
                onDragOver={(e) => {
                  if (!pageDrag) return;
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  const to = e.clientY < box.top + box.height / 2 ? i : i + 1;
                  if (to !== pageDrag.to) setPageDrag({ ...pageDrag, to });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (pageDrag) onMovePageTo(pageDrag.from, pageDrag.to);
                  setPageDrag(null);
                }}
                onDragEnd={() => setPageDrag(null)}
              >
                <span className="drag-handle" aria-hidden="true">
                  ⠿
                </span>
                <button className="item-main" onClick={() => onSelectPage(p.page_id)} aria-expanded={open}>
                  <span>
                    <span className="tree-caret" aria-hidden="true">
                      {open ? "▾" : "▸"}
                    </span>
                    {p.title || "Untitled"}
                  </span>
                  <small>
                    {p.link ? `↗ ${p.link}` : `/${p.path}`}
                    {p.link || open ? "" : ` · ${(p.blocks || []).length} blocks`}
                  </small>
                </button>
                <span className="item-actions">
                  <button
                    className={open && pageSettingsOpen ? "icon-btn on" : "icon-btn"}
                    title="Page settings"
                    aria-label={`Settings for ${p.title || "this page"}`}
                    aria-expanded={open && pageSettingsOpen}
                    onClick={() => onPageSettings(p.page_id)}
                  >
                    <Icon name="more" />
                  </button>
                  <button className="icon-btn" title="Move up" aria-label="Move page up" disabled={i === 0} onClick={() => onMovePage(p.page_id, -1)}>
                    ↑
                  </button>
                  <button className="icon-btn" title="Move down" aria-label="Move page down" disabled={i === all.length - 1} onClick={() => onMovePage(p.page_id, 1)}>
                    ↓
                  </button>
                  {/* The home page can't be deleted: its icon stays, greyed out, and says why. */}
                  <button
                    className="icon-btn icon-btn-danger"
                    title={p.path === "" ? "The home page can't be deleted" : "Delete page"}
                    aria-label={p.path === "" ? "The home page can't be deleted" : `Delete ${p.title || "this page"}`}
                    disabled={p.path === ""}
                    onClick={() => onDeletePage(p.page_id)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </div>
              {open && pageSettingsOpen && pageSettings && (
                <div className="inline-settings page-inline-settings" aria-label={`Settings for ${p.title || "this page"}`}>
                  {pageSettings}
                </div>
              )}
              {/* A page that links to another website has no blocks. */}
              {open && !p.link && (
                <ul className="item-list block-children" aria-label={`Blocks on ${p.title || "this page"}`}>
                  {blocks.map((b, bi) => (
                    <Fragment key={b.id}>
                    <li
                      ref={b.id === selectedBlockId ? openRef : null}
                      className={[
                        b.id === selectedBlockId ? "selected" : "",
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
                        if (drag) onMoveBlockTo(drag.from, drag.to);
                        setDrag(null);
                      }}
                      onDragEnd={() => setDrag(null)}
                    >
                      <span className="drag-handle" aria-hidden="true">
                        ⠿
                      </span>
                      {/* The block's title (its heading, caption, ...), with its type under it. */}
                      <button
                        className="item-main"
                        aria-expanded={b.id === selectedBlockId}
                        onClick={() => (b.id === selectedBlockId ? onCloseBlock() : onSelectBlock(b.id))}
                      >
                        <span>{blockSummary(b) || BLOCK_TYPES[b.type]?.label || b.type}</span>
                        <small>{BLOCK_TYPES[b.type]?.label || b.type}</small>
                      </button>
                      <span className="item-actions">
                        <button className="icon-btn" title="Move up" aria-label="Move block up" disabled={bi === 0} onClick={() => onMoveBlock(bi, -1)}>
                          ↑
                        </button>
                        <button className="icon-btn" title="Move down" aria-label="Move block down" disabled={bi === blocks.length - 1} onClick={() => onMoveBlock(bi, 1)}>
                          ↓
                        </button>
                        <button className="icon-btn" title="Duplicate" aria-label="Duplicate block" onClick={() => onDuplicateBlock(bi)}>
                          ⧉
                        </button>
                        <button className="icon-btn" title="Delete" aria-label="Delete block" onClick={() => onRemoveBlock(bi)}>
                          ×
                        </button>
                      </span>
                    </li>
                    {b.id === selectedBlockId && blockSettings && (
                      <li className="inline-settings block-inline-settings" aria-label="Block settings">
                        {blockSettings}
                      </li>
                    )}
                    </Fragment>
                  ))}
                  <li className="add-block">
                    <button className="btn btn-sm btn-ghost" onClick={() => onAddBlock(blocks.length)}>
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
  );
}
