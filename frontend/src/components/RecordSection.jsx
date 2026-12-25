import { Fragment, useState } from "react";
import { FieldList } from "./Fields.jsx";
import { SectionBand } from "./HomeLook.jsx";
import { IconButton } from "./Icons.jsx";
import { TipLabel } from "./InfoTip.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";

// List + form for club data screens: a table, an Add button, an edit/delete
// dialog.
// - fields(record | null, values): form fields (null = adding)
// - onSave(values, record | null): resolves when saved, with anything to say
//   about it (or nothing); throw to show an error
// - toolbar: controls above the table
// - rowActions(record): extra buttons after Edit and Delete
// - rowClass(record): a row's class
// - sort {key, dir} / onSort(key): columns with `sortKey` become sort
//   buttons; the caller sorts `items`
// - footer: under the table (paging)
// - compact: tighter rows, for long lists
// - adjustValues(next, previous, record): the form's values after an edit,
//   to fill one field from another (Sponsors: a level's dates)
// - addAnother(saved values): "Save and add another" when adding; gives the
//   next form's values
// - duplicate {label, values(record)}: a copy button on each row, opening the
//   Add form with those values
// - band {site, note, actions, notice, below}: Home's look (HomeLook.jsx): the
//   club-color band, then a box named `listTitle` with the table.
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
  deleteMessage,
  onSave,
  onDelete,
  // Optional: click a row to edit; drag by ☰ onto another row
  // (canMove(dragged, target); onMove saves).
  rowOpens = false,
  canMove,
  onMove,
  band,
  listTitle,
  groupBy,
  addAnother,
  duplicate,
}) {
  const [editing, setEditing] = useState(null); // { record | null, values }
  const [dragKey, setDragKey] = useState(null);
  const dragged = dragKey === null ? null : items.find((item) => rowKey(item) === dragKey);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open(record) {
    setError("");
    setEditing({ record, values: record ? structuredClone(record) : structuredClone(newRecord) });
  }

  function openCopy(record) {
    setError("");
    setEditing({ record: null, values: structuredClone(duplicate.values(record)) });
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
  // What a row (tr or li) needs to open on a click and be dragged.
  const rowProps = (item) => ({
    // A click on the row edits it, unless it was on a button or link in it.
    onClick: rowOpens && canEdit(item) ? (e) => !e.target.closest("button, a, input") && open(item) : undefined,
    draggable: !!onMove && canMove?.(item, item) !== false,
    onDragStart: onMove
      ? (e) => {
          e.dataTransfer.effectAllowed = "move";
          setDragKey(rowKey(item));
        }
      : undefined,
    onDragEnd: onMove ? () => setDragKey(null) : undefined,
    onDragOver: onMove
      ? (e) => {
          if (dragged && dragged !== item && (!canMove || canMove(dragged, item))) e.preventDefault();
        }
      : undefined,
    onDrop: onMove
      ? (e) => {
          e.preventDefault();
          const from = dragged;
          setDragKey(null);
          if (from && from !== item) run(() => onMove(from, item), () => {});
        }
      : undefined,
  });
  const rowClasses = (item) =>
    [rowClass?.(item), rowOpens && canEdit(item) ? "row-opens" : "", dragKey === rowKey(item) ? "row-dragging" : ""].filter(Boolean).join(" ");

  // On phones each row stacks: the `lead` column first, the rest under it,
  // with the column's name when it's `named` (true, or other words for it).
  // `hint`: an ⓘ beside the column's name.
  const homeTable = () => (
    <table className={compact ? "home-table home-table-compact" : "home-table"}>
      <thead>
        <tr>
          {onMove && <th aria-label="Reorder" />}
          {columns.map((c) => (
            <th key={c.label}>{c.hint ? <TipLabel hint={c.hint}>{c.label}</TipLabel> : c.label}</th>
          ))}
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {items.map((item, i) => {
          const group = groupBy?.(item);
          return (
            <Fragment key={rowKey(item)}>
              {groupBy && (i === 0 || groupBy(items[i - 1]) !== group) && (
                <tr className="home-table-group">
                  <th colSpan={columns.length + (onMove ? 2 : 1)} scope="colgroup">{group}</th>
                </tr>
              )}
              <tr className={rowClasses(item)} {...rowProps(item)}>
                {onMove && (
                  <td className="drag-handle" title="Drag to reorder" aria-hidden="true">
                    ☰
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c.label} className={c.lead ? "home-table-lead" : ""} data-label={c.named === true ? c.label : c.named || undefined}>
                    {c.render(item)}
                  </td>
                ))}
                <td className="home-table-actions">
                  <div className="home-list-actions">
                    {canEdit(item) && (
                      <IconButton icon="edit" label="Edit" onClick={() => open(item)} />
                    )}
                    {duplicate && canAdd && <IconButton icon="copy" label={duplicate.label} onClick={() => openCopy(item)} />}
                    {canDelete(item) && <IconButton icon="trash" label="Delete" className="danger" onClick={() => askDelete(item)} />}
                    {rowActions?.(item)}
                  </div>
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className={band ? "home-look" : "record-section"}>
      {band ? (
        <>
          <SectionBand
            site={band.site}
            title={title}
            note={band.note}
            tip={intro}
            actions={
              <>
                {band.actions}
                {canAdd && (
                  <button className="home-band-button solid" onClick={() => open(null)}>
                    + {addLabel}
                  </button>
                )}
              </>
            }
          >
            {band.below}
          </SectionBand>
          {band.notice}
          <section className="home-needs home-list">
            <header>
              <h2>{listTitle}</h2>
              {toolbar && <div className="home-list-tools">{toolbar}</div>}
            </header>
            {items.length === 0 ? <p className="muted">{emptyText}</p> : homeTable()}
          </section>
        </>
      ) : (
        <>
          <div className="dashboard-heading">
            <div>
              <h1>{title}</h1>
              {intro && <p className="muted">{intro}</p>}
            </div>
            {canAdd && (
              <button className="btn btn-primary" onClick={() => open(null)}>
                + {addLabel}
              </button>
            )}
          </div>

          {toolbar && <div className="record-toolbar">{toolbar}</div>}

          {items.length === 0 ? (
            <div className="empty-state">
              <p>{emptyText}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className={compact ? "record-table record-table-compact" : "record-table"}>
                <thead>
                  <tr>
                    {onMove && <th aria-label="Reorder" className="drag-col" />}
                    {columns.map((c) =>
                      c.sortKey && onSort ? (
                        <th key={c.label} aria-sort={sort?.key === c.sortKey ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="th-sort" onClick={() => onSort(c.sortKey)}>
                            {c.label}
                            <span className="th-sort-arrow" aria-hidden="true">
                              {sort?.key === c.sortKey ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}
                            </span>
                          </button>
                        </th>
                      ) : (
                        <th key={c.label}>{c.label}</th>
                      )
                    )}
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={rowKey(item)}
                      className={rowClasses(item)}
                      {...rowProps(item)}
                    >
                      {onMove && (
                        <td className="drag-handle" title="Drag to reorder" aria-hidden="true">
                          ☰
                        </td>
                      )}
                      {columns.map((c) => (
                        <td key={c.label}>{c.render(item)}</td>
                      ))}
                      <td className="row-actions">
                        {canEdit(item) && (
                          <IconButton icon="edit" label="Edit" onClick={() => open(item)} />
                        )}
                        {canDelete(item) && (
                          <IconButton icon="trash" label="Delete" className="danger" onClick={() => askDelete(item)} />
                        )}
                        {rowActions?.(item)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {footer}
      {error && !editing && !deleting && <p className="error-text">{error}</p>}

      {editing && (
        <Modal
          title={editing.record ? `Edit ${addLabel.toLowerCase()}` : `Add ${addLabel.toLowerCase()}`}
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)} disabled={busy}>
                Cancel
              </button>
              {addAnother && !editing.record && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => run(() => onSave(editing.values, null), () => setEditing({ record: null, values: addAnother(editing.values), added: true }))}
                >
                  Save and add another
                </button>
              )}
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => run(() => onSave(editing.values, editing.record), () => setEditing(null))}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </>
          }
        >
          <div className="stack">
            {editing.added && <p className="muted" role="status">Saved. Now the next one.</p>}
            <FieldList
              fields={fields(editing.record, editing.values)}
              values={editing.values}
              onChange={(values) => setEditing((e) => ({ ...e, values: adjustValues ? adjustValues(values, e.values, e.record) : values }))}
            />
            {error && <p className="error-text">{error}</p>}
          </div>
        </Modal>
      )}

      {deleting && (
        <ConfirmModal
          title={`Delete ${addLabel.toLowerCase()}?`}
          message={deleteMessage(deleting)}
          busy={busy}
          error={error}
          onConfirm={() => run(() => onDelete(deleting), () => setDeleting(null))}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
