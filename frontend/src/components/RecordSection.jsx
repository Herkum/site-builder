import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FieldList } from "./Fields.jsx";
import { SectionBand } from "./HomeLook.jsx";
import { IconButton } from "./Icons.jsx";
import { InfoTip, TipLabel } from "./InfoTip.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";

// Keeps a table inside its box. While it's too wide: narrower gaps, then
// the longest text (`.clip`, and a row's own name, which keeps more)
// shortens to "…" with the whole of it on hover, then lines may wrap.
const NAME_WIDTHS = [320, 260, 220, 190, 160, 140, 120, 100, 80];
function fitNames(table) {
  const box = table?.parentElement;
  if (!box?.clientWidth) return; // on a tab not showing
  const fits = () => table.offsetWidth <= box.clientWidth;
  table.classList.remove("home-table-tight", "home-table-wraps");
  table.style.removeProperty("--name-width");
  if (!fits()) table.classList.add("home-table-tight");
  for (const width of NAME_WIDTHS) {
    if (fits()) break;
    table.style.setProperty("--name-width", `${width}px`);
  }
  if (!fits()) table.classList.add("home-table-wraps");
  for (const el of table.querySelectorAll(".clip, .game-name strong")) {
    if (el.scrollWidth > el.clientWidth) el.title = el.textContent;
    else el.removeAttribute("title");
  }
}
export function useFit() {
  const ref = useRef(null);
  useLayoutEffect(() => fitNames(ref.current));
  // Also when its tab opens, the window changes, or the font arrives.
  useEffect(() => {
    const el = ref.current;
    const watch = el ? new ResizeObserver(() => fitNames(ref.current)) : null;
    if (el) {
      watch.observe(el.parentElement);
      document.fonts?.ready.then(() => fitNames(ref.current));
    }
    return () => watch?.disconnect();
  });
  return ref;
}

// What a row (tr) needs to open on a click and be dragged, and its class.
function useRows({ items, rowKey, onOpen, rowOpens, canEdit, onMove, canMove, rowClass, run, open }) {
  const [dragKey, setDragKey] = useState(null);
  const dragged = dragKey === null ? null : items.find((item) => rowKey(item) === dragKey);
  const opens = (item) => onOpen || (rowOpens && canEdit(item));
  const drags = (item) => ({
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = "move";
      setDragKey(rowKey(item));
    },
    onDragEnd: () => setDragKey(null),
    onDragOver: (e) => {
      if (dragged && dragged !== item && (!canMove || canMove(dragged, item))) e.preventDefault();
    },
    onDrop: (e) => {
      e.preventDefault();
      const from = dragged;
      setDragKey(null);
      if (from && from !== item) void run(() => onMove(from, item), () => null);
    },
  });
  return {
    rowProps: (item) => ({
      // A click on the row edits it, unless it was on a button or link in it.
      onClick: opens(item) ? (e) => !e.target.closest("button, a, input") && (onOpen || open)(item) : undefined,
      draggable: !!onMove && canMove?.(item, item) !== false,
      ...(onMove ? drags(item) : {}),
    }),
    rowClasses: (item) => [rowClass?.(item), opens(item) ? "row-opens" : "", dragKey === rowKey(item) ? "row-dragging" : ""].filter(Boolean).join(" "),
  };
}

const sortState = (sort, key) => (sort?.key === key ? sort.dir : "");
const ARIA_SORT = { asc: "ascending", desc: "descending", "": "none" };
const SORT_ARROW = { asc: "▲", desc: "▼", "": "↕" };

// A column's heading: a sort button for a `sortKey` column; `hint`: an ⓘ.
function heading(c, sort, onSort) {
  if (c.sortKey && onSort) {
    const dir = sortState(sort, c.sortKey);
    return (
      <th key={c.label} aria-sort={ARIA_SORT[dir]}>
        <button type="button" className="th-sort" onClick={() => onSort(c.sortKey)}>
          {c.label}
          <span className="th-sort-arrow" aria-hidden="true">{SORT_ARROW[dir]}</span>
        </button>
      </th>
    );
  }
  return <th key={c.label} className={c.num ? "num" : undefined}>{c.hint ? <TipLabel hint={c.hint}>{c.label}</TipLabel> : c.label}</th>;
}

// Edit, copy, delete and the caller's own buttons for a row.
function RowButtons({ t, item, copy }) {
  return (
    <>
      {t.canEdit(item) ? <IconButton icon="edit" label="Edit" onClick={() => t.open(item)} /> : null}
      {copy && t.duplicate && t.canAdd ? <IconButton icon="copy" label={t.duplicate.label} onClick={() => t.openCopy(item)} /> : null}
      {t.canDelete(item) ? <IconButton icon="trash" label="Delete" className="danger" onClick={() => t.askDelete(item)} /> : null}
      {t.rowActions?.(item)}
    </>
  );
}

const dragHandle = <td className="drag-handle" title="Drag to reorder" aria-hidden="true">☰</td>;

// Home's look. On phones each row stacks: the `lead` column first, the rest
// under it, with the column's name when it's `named` (true, or other words
// for it). A column of amounts is `num` (right aligned).
function HomeTable({ t }) {
  const fitted = useFit();
  const { items, columns, groupBy, onMove } = t;
  return (
    <table ref={fitted} className={t.compact ? "home-table home-table-compact" : "home-table"}>
      <thead>
        <tr>
          {onMove ? <th aria-label="Reorder" /> : null}
          {columns.map((c) => heading(c, t.sort, t.onSort))}
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {items.map((item, i) => {
          const group = groupBy?.(item);
          return (
            <Fragment key={t.rowKey(item)}>
              {groupBy && (i === 0 || groupBy(items[i - 1]) !== group) ? (
                <tr className="home-table-group">
                  <th colSpan={columns.length + (onMove ? 2 : 1)} scope="colgroup">{group}</th>
                </tr>
              ) : null}
              <tr className={t.rowClasses(item)} {...t.rowProps(item)}>
                {onMove ? dragHandle : null}
                {columns.map((c) => (
                  <td key={c.label} className={c.lead ? "home-table-lead" : c.num ? "num" : ""} data-label={c.named === true ? c.label : c.named || undefined}>
                    {c.render(item)}
                  </td>
                ))}
                <td className="home-table-actions">
                  <div className="home-list-actions">
                    <RowButtons t={t} item={item} copy />
                  </div>
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

// The older look (no band).
function PlainTable({ t }) {
  return (
    <div className="table-wrap">
      <table className={t.compact ? "record-table record-table-compact" : "record-table"}>
        <thead>
          <tr>
            {t.onMove ? <th aria-label="Reorder" className="drag-col" /> : null}
            {t.columns.map((c) => heading(c, t.sort, t.onSort))}
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {t.items.map((item) => (
            <tr key={t.rowKey(item)} className={t.rowClasses(item)} {...t.rowProps(item)}>
              {t.onMove ? dragHandle : null}
              {t.columns.map((c) => (
                <td key={c.label}>{c.render(item)}</td>
              ))}
              <td className="row-actions">
                <RowButtons t={t} item={item} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The add or edit dialog, in tabs when there are formTabs.
function RecordForm({ form }) {
  const { editing, setEditing, busy, error, run, addLabel, addAnother, adjustValues, onSave, fromForm } = form;
  const tabs = form.formTabs?.(editing.values);
  const tab = editing.tab || tabs?.[0][0];
  const formFields = form.fields(editing.record, editing.values).filter((f) => !tabs || (f.tab || tabs[0][0]) === tab);
  const close = () => setEditing(null);
  return (
    <Modal
      title={editing.record ? `Edit ${addLabel.toLowerCase()}` : `Add ${addLabel.toLowerCase()}`}
      onClose={close}
      wide
      className={tabs ? "modal-tabbed modal-tall" : ""}
      footer={
        <>
          {/* With tabs, in the footer: it can be about another tab. */}
          {tabs && error ? <p className="error-text modal-footer-error">{error}</p> : null}
          <button type="button" className="btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          {addAnother && !editing.record ? (
            <button type="button"
              className="btn"
              disabled={busy}
              onClick={() => run(() => onSave(fromForm(editing.values), null), () => setEditing({ record: null, values: addAnother(editing.values), added: true }))}
            >
              Save and add another
            </button>
          ) : null}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => onSave(fromForm(editing.values), editing.record), close)}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      {tabs ? <div className="tabs" role="tablist" aria-label={addLabel}>
          {tabs.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""}
              onClick={() => setEditing((e) => ({ ...e, tab: key }))}>
              {label}
            </button>
          ))}
        </div> : null}
      <div className="stack">
        {editing.added ? <p className="muted" role="status">Saved. Now the next one.</p> : null}
        <FieldList
          key={tab}
          fields={formFields}
          values={editing.values}
          onChange={(values) => setEditing((e) => ({ ...e, values: adjustValues ? adjustValues(values, e.values, e.record) : values }))}
        />
        {error && !tabs ? <p className="error-text">{error}</p> : null}
      </div>
    </Modal>
  );
}

// List + form for club data screens: a table, an Add button, an edit/delete
// dialog.
// - fields(record | null, values): form fields (null = adding)
// - formTabs(values): [[key, label]]: the form in tabs, each field in its
//   `tab` (none = the first)
// - onSave(values, record | null): resolves when saved, with anything to say
//   about it (or nothing); throw to show an error
// - toolbar: controls above the table
// - rowActions(record): extra buttons after Edit and Delete
// - rowClass(record): a row's class
// - sort {key, dir} / onSort(key): columns with `sortKey` become sort
//   buttons; the caller sorts `items`
// - footer: under the table (paging)
// - onOpen(record): what a click on a row does, if not editing it
// - compact: tighter rows, for long lists
// - adjustValues(next, previous, record): the form's values after an edit,
//   to fill one field from another (Sponsors: a level's dates)
// - addAnother(saved values): "Save and add another" when adding; gives the
//   next form's values
// - duplicate {label, values(record)}: a copy button on each row, opening the
//   Add form with those values
// - toForm(record) / fromForm(values): what the form edits, and what onSave
//   gets back (times in the browser's zone: localRow / clubRow)
// - band {site, note, actions, notice, below}: Home's look (HomeLook.jsx): the
//   club-color band, then a box named `listTitle` with the table. `bare`:
//   the band is only its tabs; the tip and Add button go on the box.
//   A column of amounts is `num` (right aligned).
//   `groupBy(record)` heads each run of its rows with the same answer
export default function RecordSection({
  title,
  intro,
  toolbar,
  items,
  rowKey,
  columns,
  fields,
  newRecord = {},
  addLabel,
  emptyText,
  canAdd = true,
  canEdit = () => true,
  canDelete = () => true,
  rowActions,
  rowClass,
  sort,
  onSort,
  footer,
  compact = false,
  adjustValues,
  formTabs,
  deleteMessage,
  onSave,
  onDelete,
  // Optional: click a row to edit; drag by ☰ onto another row
  // (canMove(dragged, target); onMove saves).
  rowOpens = false,
  onOpen,
  canMove,
  onMove,
  band,
  listTitle,
  groupBy,
  addAnother,
  duplicate,
  toForm = (record) => record,
  fromForm = (values) => values,
}) {
  const [editing, setEditing] = useState(null); // { record | null, values }
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open(record) {
    setError("");
    setEditing({ record, values: toForm(structuredClone(record || newRecord)) });
  }

  function openCopy(record) {
    setError("");
    setEditing({ record: null, values: toForm(structuredClone(duplicate.values(record))) });
  }

  async function run(action, close) {
    setBusy(true);
    setError("");
    try {
      const notice = await action();
      close();
      if (typeof notice === "string") setError(notice);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const askDelete = (item) => {
    setError("");
    setDeleting(item);
  };
  const rows = useRows({ items, rowKey, onOpen, rowOpens, canEdit, onMove, canMove, rowClass, run, open });
  const t = {
    items, rowKey, columns, compact, onMove, groupBy, canEdit, canDelete, canAdd, duplicate, rowActions, sort, onSort, open, openCopy, askDelete, ...rows,
  };
  const form = { editing, setEditing, busy, error, run, fields, formTabs, addLabel, addAnother, adjustValues, onSave, fromForm };
  const addButton = (className, text) => (canAdd ? <button type="button" className={className} onClick={() => open(null)}>{text}</button> : null);

  return (
    <div className={band ? "home-look" : "record-section"}>
      {band ? (
        <>
          <SectionBand
            site={band.site}
            title={!band.bare && title}
            note={band.note}
            tip={intro}
            actions={
              <>
                {band.actions}
                {addButton("home-band-button solid", `+ ${addLabel}`)}
              </>
            }
          >
            {band.below}
          </SectionBand>
          {band.notice}
          <section className="home-needs home-list">
            <header>
              <h2>{listTitle} {band.bare && intro ? <InfoTip>{intro}</InfoTip> : null}</h2>
              {toolbar ? <div className="home-list-tools">{toolbar}</div> : null}
              {band.bare ? addButton("btn btn-primary", `+ ${addLabel}`) : null}
            </header>
            {items.length === 0 ? <p className="muted">{emptyText}</p> : <HomeTable t={t} />}
          </section>
        </>
      ) : (
        <>
          <div className="dashboard-heading">
            <div>
              <h1>{title}</h1>
              {intro ? <p className="muted">{intro}</p> : null}
            </div>
            {addButton("btn btn-primary", `+ ${addLabel}`)}
          </div>

          {toolbar ? <div className="record-toolbar">{toolbar}</div> : null}

          {items.length === 0 ? (
            <div className="empty-state">
              <p>{emptyText}</p>
            </div>
          ) : (
            <PlainTable t={t} />
          )}
        </>
      )}
      {footer}
      {error && !editing && !deleting ? <p className="error-text">{error}</p> : null}

      {editing ? <RecordForm form={form} /> : null}

      {deleting ? <ConfirmModal
          title={`Delete ${addLabel.toLowerCase()}?`}
          message={deleteMessage(deleting)}
          busy={busy}
          error={error}
          onConfirm={() => run(() => onDelete(deleting), () => setDeleting(null))}
          onClose={() => setDeleting(null)}
        /> : null}
    </div>
  );
}
