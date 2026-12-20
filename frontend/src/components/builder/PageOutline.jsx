import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BLOCK_TYPES, blockSummary } from "../../blockTypes.js";
import { sortPages } from "../../render/render.js";
import { Icon } from "../Icons.jsx";

// A block's type name; a retired block shows the name of the block it
// becomes.
function typeLabel(b) {
  const def = BLOCK_TYPES[b.type];
  if (!def) return b.type;
  const now = def.becomes ? BLOCK_TYPES[def.becomes(b.props || {}).type] : def;
  return now?.label || def.label;
}

// The side panel's outline: pages with the open page's blocks nested. Blocks
// move by drag or ↑ ↓, or to another page by dropping on its row. Dividers
// move the same way; ⇥ makes a page a sub-page of the one above. Settings
// open in place (a block's under it, a page's via ⋯).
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
  onAddDivider,
  onRenameDivider,
  onToggleChild,
  onSelectBlock,
  onCloseBlock,
  onMoveBlock,
  onMoveBlockTo,
  onMoveBlockToPage,
  onDuplicateBlock,
  onRemoveBlock,
  onAddBlock,
}) {
  const [drag, setDrag] = useState(null); // { from, to }: the block dragged and where it would land
  const [pageDrag, setPageDrag] = useState(null); // the same, for a page
  const [dropPage, setDropPage] = useState(null); // another page a dragged block is over
  // A block row clicked here stays under the pointer while the settings
  // above it fold and the new ones open: the panel scrolls by however far
  // the row moved. { id, top } of the row just clicked.
  const pinRef = useRef(null);
  const listRef = useRef(null);
  useLayoutEffect(() => {
    const pin = pinRef.current;
    pinRef.current = null;
    const row = pin && listRef.current?.querySelector(`[data-block-row="${CSS.escape(pin.id)}"]`);
    if (!row) return;
    let panel = row.parentElement;
    while (panel && !(panel.scrollHeight > panel.clientHeight && /auto|scroll/.test(getComputedStyle(panel).overflowY))) panel = panel.parentElement;
    if (panel) panel.scrollTop += row.getBoundingClientRect().top - pin.top;
  }, [selectedBlockId]);
  // Bring what just opened into view (e.g. a block clicked in the preview).
  const openRef = useRef(null);
  useEffect(() => {
    openRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedBlockId, pageSettingsOpen, pageId]);
  return (
    <section ref={listRef}>
      <div className="panel-heading">
        <h3>Pages</h3>
        <span className="panel-heading-actions">
          <button className="btn btn-sm btn-ghost" onClick={onAddDivider} title="A line or label between pages in the menu">
            + Divider
          </button>
          <button className="btn btn-sm" onClick={onAddPage}>
            + Page
          </button>
        </span>
      </div>
      <ul className="item-list page-tree">
        {sortPages(pages).map((p, i, all) => {
          const open = p.page_id === pageId;
          const divider = p.divider === true;
          // A dragged block can drop on any other page that has blocks.
          const takesBlock = !!drag && !open && !p.link && !divider;
          // A sub-page needs a page, or a divider with a label (a menu
          // heading), above it to sit under.
          const above = all[i - 1];
          const canIndent = !divider && p.path !== "" && above && (above.divider !== true || !!above.title);
          return (
            <li key={p.page_id} className={["page-node", divider ? "divider-node" : "", p.child === true && !divider ? "child" : ""].join(" ").trim()}>
              <div
                className={[
                  open ? (selectedBlockId ? "page-row current" : "page-row selected") : "page-row",
                  pageDrag && pageDrag.from === i ? "dragging" : "",
                  pageDrag && pageDrag.to === i && pageDrag.from !== i && pageDrag.from !== i - 1 ? "drop-before" : "",
                  pageDrag && pageDrag.to === i + 1 && i === all.length - 1 && pageDrag.from !== i ? "drop-after" : "",
                  takesBlock && dropPage === p.page_id ? "drop-into" : "",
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
                  if (takesBlock) {
                    e.preventDefault();
                    if (dropPage !== p.page_id) setDropPage(p.page_id);
                    return;
                  }
                  if (!pageDrag) return;
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  const to = e.clientY < box.top + box.height / 2 ? i : i + 1;
                  if (to !== pageDrag.to) setPageDrag({ ...pageDrag, to });
                }}
                onDragLeave={(e) => {
                  if (takesBlock && !e.currentTarget.contains(e.relatedTarget)) setDropPage(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (takesBlock) {
                    onMoveBlockToPage(drag.from, p.page_id);
                    setDrag(null);
                    setDropPage(null);
                    return;
                  }
                  if (pageDrag) onMovePageTo(pageDrag.from, pageDrag.to);
                  setPageDrag(null);
                }}
                onDragEnd={() => setPageDrag(null)}
              >
                <span className="drag-handle" aria-hidden="true">
                  ⠿
                </span>
                {divider ? (
                  // A divider: its label, typed in place (empty: just a line).
                  <span className="item-main divider-main">
                    <span className="divider-line" aria-hidden="true" />
                    <input
                      className="divider-label"
                      value={p.title || ""}
                      placeholder="Divider (Optional: label)"
                      aria-label="Divider label"
                      maxLength={100}
                      draggable={false}
                      onDragStart={(e) => e.preventDefault()}
                      onChange={(e) => onRenameDivider(p.page_id, e.target.value)}
                    />
                    <span className="divider-line" aria-hidden="true" />
                  </span>
                ) : (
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
                )}
                <span className="item-actions">
                  {!divider && (
                    <button
                      className={p.child === true ? "icon-btn on" : "icon-btn"}
                      title={p.child === true ? "Move out of the sub-menu" : canIndent ? `Make a sub-page of “${above.title || "Untitled"}”` : "Needs a page or a labeled divider above it to go under"}
                      aria-label={p.child === true ? "Move out of the sub-menu" : "Make a sub-page"}
                      aria-pressed={p.child === true}
                      disabled={p.child !== true && !canIndent}
                      onClick={() => onToggleChild(p.page_id)}
                    >
                      {p.child === true ? "⇤" : "⇥"}
                    </button>
                  )}
                  {!divider && (
                  <button
                    className={open && pageSettingsOpen ? "icon-btn on" : "icon-btn"}
                    title="Page settings"
                    aria-label={`Settings for ${p.title || "this page"}`}
                    aria-expanded={open && pageSettingsOpen}
                    onClick={() => onPageSettings(p.page_id)}
                  >
                    <Icon name="more" />
                  </button>
                  )}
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
              {open && !p.link && !divider && (
                <ul className="item-list block-children" aria-label={`Blocks on ${p.title || "this page"}`}>
                  {blocks.map((b, bi) => (
                    <Fragment key={b.id}>
                    <li
                      ref={b.id === selectedBlockId ? openRef : null}
                      data-block-row={b.id}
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
                      onDragEnd={() => {
                        setDrag(null);
                        setDropPage(null);
                      }}
                    >
                      <span className="drag-handle" aria-hidden="true">
                        ⠿
                      </span>
                      {/* The block's title (its heading, caption, ...), with its type under it. */}
                      <button
                        className="item-main"
                        aria-expanded={b.id === selectedBlockId}
                        onClick={(e) => {
                          pinRef.current = { id: b.id, top: e.currentTarget.closest("li").getBoundingClientRect().top };
                          b.id === selectedBlockId ? onCloseBlock() : onSelectBlock(b.id);
                        }}
                      >
                        <span>{blockSummary(b) || typeLabel(b)}</span>
                        <small>{typeLabel(b)}</small>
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
