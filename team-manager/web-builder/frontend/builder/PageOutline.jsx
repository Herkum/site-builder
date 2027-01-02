// COPY of frontend/src/components/builder/PageOutline.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../../../frontend/src/components/ui.js";
import { blockSummary } from "../blockTypes.js";
import { sortPages } from "../render/render.js";
import RowMenu from "../RowMenu.jsx";
import { blockKind } from "./blockKinds.js";

const SCROLLS_RE = /auto|scroll/;

const pageName = (p) => p?.title || "Untitled";

// Where a dragged row would land: `drop-before`/`drop-after` on the row it's
// over, unless that's where it already is.
function dropClass(drag, i, count) {
  if (!drag) return "";
  if (drag.from === i) return "dragging";
  if (drag.to === i && drag.from !== i - 1) return "drop-before";
  return drag.to === i + 1 && i === count - 1 ? "drop-after" : "";
}

// A row's drag handlers, for a list whose rows move by dragging.
function dragHandlers(drag, setDrag, i, id, onMove) {
  return {
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
      setDrag({ from: i, to: i });
    },
    onDragOver: (e) => {
      if (!drag) return;
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      const to = e.clientY < box.top + box.height / 2 ? i : i + 1;
      if (to !== drag.to) setDrag({ ...drag, to });
    },
    onDrop: (e) => {
      e.preventDefault();
      if (drag) onMove(drag.from, drag.to);
      setDrag(null);
    },
    onDragEnd: () => setDrag(null),
  };
}

const Handle = () => (
  <span className="drag-handle" aria-hidden="true">
    ⠿
  </span>
);

// Dropping a dragged block on another page moves it there.
function blockDrop(id, setOverId, onDropBlock) {
  return {
    onDragOver: (e) => {
      e.preventDefault();
      setOverId(id);
    },
    onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget) && setOverId(null),
    onDrop: (e) => {
      e.preventDefault();
      onDropBlock(id);
    },
  };
}

// A page row's ⋯ menu.
function pageMenu({ p, i, all, divider, child, canIndent, above, onPageSettings, onMovePage, onToggleChild, onDeletePage }) {
  return [
    !divider && { label: "Page settings", onClick: () => onPageSettings(p.page_id) },
    { label: "Move up", disabled: i === 0, onClick: () => onMovePage(p.page_id, -1) },
    { label: "Move down", disabled: i === all.length - 1, onClick: () => onMovePage(p.page_id, 1) },
    child && { label: "Move out of the sub-menu", onClick: () => onToggleChild(p.page_id) },
    !child && canIndent && { label: `Put under “${pageName(above)}”`, onClick: () => onToggleChild(p.page_id) },
    {
      label: divider ? "Delete divider" : "Delete page",
      danger: true,
      disabled: p.path === "" && !divider,
      title: p.path === "" && !divider ? "The home page can't be deleted" : undefined,
      onClick: () => onDeletePage(p.page_id),
    },
  ];
}

// A divider's label, typed in place (empty: just a line), or the page's
// name and address.
function PageLabel({ p, divider, pageId, onSelectPage, onRenameDivider }) {
  if (divider) {
    return (
      <span className="item-main divider-main">
        <input
          className="divider-label"
          value={p.title || ""}
          placeholder="Line (or type a label)"
          aria-label="Divider label"
          maxLength={100}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onChange={(e) => onRenameDivider(p.page_id, e.target.value)}
        />
        <span className="divider-line" aria-hidden="true" />
      </span>
    );
  }
  return (
    <button type="button" className="item-main" aria-current={p.page_id === pageId || undefined} onClick={() => onSelectPage(p.page_id)}>
      <span>{pageName(p)}</span>
      <small>
        {p.link ? `↗ ${p.link}` : `/${p.path}`}
        {p.showInNav === false ? " · not in the menu" : ""}
      </small>
    </button>
  );
}

function PageRow({ p, i, all, pageId, drag, setDrag, overId, setOverId, blockDragged, actions }) {
  const { onSelectPage, onPageSettings, onDeletePage, onMovePage, onMovePageTo, onRenameDivider, onToggleChild, onDropBlock } = actions;
  const divider = p.divider === true;
  const child = p.child === true && !divider;
  // A sub-page needs a page, or a divider with a label (a menu heading),
  // above it to sit under.
  const above = all[i - 1];
  const canIndent = !divider && p.path !== "" && above && (above.divider !== true || !!above.title);
  return (
    <li
      className={[p.page_id === pageId ? "selected" : "", child ? "child" : "", dropClass(drag, i, all.length), blockDragged && overId === p.page_id ? "drop-into" : ""].join(" ").trim()}
      {...dragHandlers(drag, setDrag, i, p.page_id, onMovePageTo)}
      {...(blockDragged && p.page_id !== pageId && !p.link && !divider ? blockDrop(p.page_id, setOverId, onDropBlock) : {})}
    >
      <Handle />
      <PageLabel p={p} divider={divider} pageId={pageId} onSelectPage={onSelectPage} onRenameDivider={onRenameDivider} />
      <RowMenu
        label={divider ? "Divider options" : `Options for ${pageName(p)}`}
        items={pageMenu({ p, i, all, divider, child, canIndent, above, onPageSettings, onMovePage, onToggleChild, onDeletePage })}
      />
    </li>
  );
}

// Every page and divider in menu order: choose one to edit, drag to reorder,
// and the rest in each row's ⋯. While a block is dragged, dropping it on a
// page moves it there.
function PageList({ listId, pages, pageId, onSelectPage, onPageSettings, onDeletePage, onMovePage, onMovePageTo, onAddPage, onAddDivider, onRenameDivider, onToggleChild, blockDragged = false, onDropBlock }) {
  const [overId, setOverId] = useState(null); // the page a dragged block is over
  const [drag, setDrag] = useState(null); // { from, to }
  const all = sortPages(pages);
  return (
    <div className="page-list" id={listId}>
      <ul className="item-list">
        {all.map((p, i) => (
          <PageRow key={p.page_id} p={p} i={i} all={all} pageId={pageId} drag={drag} setDrag={setDrag} overId={overId} setOverId={setOverId} blockDragged={blockDragged}
            actions={{ onSelectPage, onPageSettings, onDeletePage, onMovePage, onMovePageTo, onRenameDivider, onToggleChild, onDropBlock }} />
        ))}
      </ul>
      <div className="page-list-add">
        <button type="button" className="btn btn-sm" onClick={onAddPage}>
          + Page
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onAddDivider} title="A line or label between pages in the menu">
          + Divider
        </button>
      </div>
    </div>
  );
}

// The side panel: the page being edited (a menu of every page, and that
// page's settings) over its blocks. A block's settings open under it. Blocks
// move by drag or from their ⋯; dragged onto the page menu, it opens so they
// can drop on another page.
export default function PageOutline({
  pages,
  pageId,
  siteName,
  blocks,
  selectedBlockId,
  pageSettingsOpen,
  blockSettings,
  pageSettings,
  onSelectPage,
  onPageSettings,
  onSelectBlock,
  onCloseBlock,
  onMoveBlock,
  onMoveBlockTo,
  onMoveBlockToPage,
  onDuplicateBlock,
  onRemoveBlock,
  onAddBlock,
  ...pageActions
}) {
  const listId = useId();
  const [listOpen, setListOpen] = useState(false);
  const [drag, setDrag] = useState(null); // { from, to }: the block dragged and where it would land
  const page = pages.find((p) => p.page_id === pageId);
  const otherPages = sortPages(pages).filter((p) => p.page_id !== pageId && !p.link && p.divider !== true);

  // A block row clicked here stays under the pointer while the settings
  // above it fold and the new ones open: the panel scrolls by however far
  // the row moved. { id, top } of the row just clicked.
  const pinRef = useRef(null);
  const listRef = useRef(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keeps the picked row in place when the selection changes
  useLayoutEffect(() => {
    const pin = pinRef.current;
    pinRef.current = null;
    const row = pin && listRef.current?.querySelector(`[data-block-row="${CSS.escape(pin.id)}"]`);
    if (!row) return;
    let panel = row.parentElement;
    while (panel && !(panel.scrollHeight > panel.clientHeight && SCROLLS_RE.test(getComputedStyle(panel).overflowY))) panel = panel.parentElement;
    if (panel) panel.scrollTop += row.getBoundingClientRect().top - pin.top;
  }, [selectedBlockId]);
  // Bring what just opened into view (e.g. a block clicked in the preview).
  const openRef = useRef(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls what just opened into view
  useEffect(() => {
    openRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedBlockId, pageSettingsOpen, pageId]);
  // Another page or a block was picked (the preview does it too).
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the list when another page or block is picked
  useEffect(() => setListOpen(false), [pageId, selectedBlockId]);

  return (
    <section ref={listRef}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing) */}
      <div className="page-switch" ref={pageSettingsOpen ? openRef : null} onDragEnter={() => drag && setListOpen(true)}>
        <button type="button" className="page-switch-name" aria-expanded={listOpen} aria-controls={listId} onClick={() => setListOpen(!listOpen)}>
          <span>
            <small>Page</small>
            {page ? pageName(page) : "Choose a page"}
          </span>
          <Icon name="chevron" size={18} />
        </button>
        {page && (
          <button
            type="button"
            className={pageSettingsOpen ? "page-switch-settings on" : "page-switch-settings"}
            aria-label={`Settings for ${pageName(page)}`}
            title="Page settings"
            aria-expanded={pageSettingsOpen}
            onClick={() => {
              setListOpen(false);
              onPageSettings(pageId);
            }}
          >
            <Icon name="sliders" size={18} />
          </button>
        )}
      </div>
      {listOpen ? <PageList
          listId={listId}
          pages={pages}
          pageId={pageId}
          blockDragged={!!drag}
          onDropBlock={(id) => {
            onMoveBlockToPage(drag.from, id);
            setDrag(null);
            setListOpen(false);
          }}
          onSelectPage={(id) => {
            setListOpen(false);
            onSelectPage(id);
          }}
          onPageSettings={(id) => {
            setListOpen(false);
            onPageSettings(id, true);
          }}
          {...pageActions}
        /> : null}
      {!listOpen && pageSettingsOpen && pageSettings && (
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <div className="page-settings-card" role="group" aria-label={`Settings for ${pageName(page)}`}>
          {pageSettings}
        </div>
      )}

      {/* A page that links to another website has no blocks. */}
      {page?.link ? (
        <p className="muted page-link-note">This menu item opens {page.link}, so it has no blocks. Change that in the page's settings.</p>
      ) : (
        page && (
          <>
            <h3 className="blocks-heading">Blocks on this page</h3>
            <ul className="item-list block-list">
              {blocks.map((b, i) => {
                const open = b.id === selectedBlockId;
                const kind = blockKind(b, i > 0 ? "" : page.path ? "page" : "home");
                const name = blockSummary(b).replaceAll("{{club.name}}", siteName) || kind;
                return (
                  <Fragment key={b.id}>
                    <li
                      ref={open ? openRef : null}
                      data-block-row={b.id}
                      className={[open ? "selected" : "", dropClass(drag, i, blocks.length)].join(" ").trim()}
                      {...dragHandlers(drag, setDrag, i, b.id, onMoveBlockTo)}
                    >
                      <Handle />
                      {/* The block's title (its heading, caption, ...), over what it is. */}
                      <button
                        type="button"
                        className="item-main"
                        aria-expanded={open}
                        onClick={(e) => {
                          pinRef.current = { id: b.id, top: e.currentTarget.closest("li").getBoundingClientRect().top };
                          if (open) onCloseBlock();
                    else onSelectBlock(b.id);
                        }}
                      >
                        <span>{name}</span>
                        {name !== kind && <small>{kind}</small>}
                      </button>
                      <RowMenu
                        label={`Move, duplicate or delete “${name}”`}
                        items={[
                          { label: "Move up", disabled: i === 0, onClick: () => onMoveBlock(i, -1) },
                          { label: "Move down", disabled: i === blocks.length - 1, onClick: () => onMoveBlock(i, 1) },
                          otherPages.length > 0 && {
                            label: "Move to another page",
                            items: otherPages.map((p) => ({ label: pageName(p), onClick: () => onMoveBlockToPage(i, p.page_id) })),
                          },
                          { label: "Duplicate", onClick: () => onDuplicateBlock(i) },
                          { label: "Delete", danger: true, onClick: () => onRemoveBlock(i) },
                        ]}
                      />
                    </li>
                    {open && blockSettings ? <li className="block-settings" aria-label={`Settings for “${name}”`}>
                        {blockSettings}
                      </li> : null}
                  </Fragment>
                );
              })}
            </ul>
            <button type="button" className="add-block-button" onClick={() => onAddBlock(blocks.length)}>
              <Icon name="plus" size={18} />
              {blocks.length === 0 ? "Add the first block" : "Add a block"}
            </button>
          </>
        )
      )}
    </section>
  );
}
