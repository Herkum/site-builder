import { useState } from "react";
import { FieldList } from "./Fields.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";

// The shared list + form used by every club data screen (teams, seasons,
// staff): a table of records, an Add button, and an edit/delete dialog.
//
// fields(record | null, values) -> field definitions for the form (null =
//   adding); values are the form's current values, so a form can change
//   with them (e.g. by type)
// onSave(values, record | null) -> resolves when saved; throw to show an error
// toolbar: optional controls (e.g. a filter) shown above the table
// rowActions(record) -> optional extra buttons for a row (after Edit and
//   Delete, so a risky one like Disable access can come last)
// rowClass(record) -> optional class for a row
// sort / onSort: sortable headers. Columns with a `sortKey` become buttons;
//   sort is { key, dir: "asc" | "desc" } and onSort(key) is called on a
//   click. The caller sorts `items` (so it can page after sorting).
// footer: optional content under the table (e.g. paging)
// buttonClass: class for the row's Edit and Delete buttons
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
  buttonClass = "btn btn-sm btn-ghost",
  deleteMessage,
  onSave,
  onDelete,
  // Optional, as basketball-website's lists: a click anywhere on a row
  // edits it, and rows can be dragged by their ☰ handle onto another row
  // (canMove(dragged, target) says where; onMove saves the new place).
  rowOpens = false,
  canMove,
  onMove,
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

  async function run(action, close) {
    setBusy(true);
    setError("");
    try {
      await action();
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="record-section">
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
          <table className="record-table">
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
                  className={[rowClass?.(item), rowOpens && canEdit(item) ? "row-opens" : "", dragKey === rowKey(item) ? "row-dragging" : ""]
                    .filter(Boolean)
                    .join(" ")}
                  // A click on the row edits it, unless it was on a button or link in it.
                  onClick={rowOpens && canEdit(item) ? (e) => !e.target.closest("button, a, input") && open(item) : undefined}
                  draggable={!!onMove && canMove?.(item, item) !== false}
                  onDragStart={onMove ? (e) => {
                    e.dataTransfer.effectAllowed = "move";
                    setDragKey(rowKey(item));
                  } : undefined}
                  onDragEnd={onMove ? () => setDragKey(null) : undefined}
                  onDragOver={onMove ? (e) => {
                    if (dragged && dragged !== item && (!canMove || canMove(dragged, item))) e.preventDefault();
                  } : undefined}
                  onDrop={onMove ? (e) => {
                    e.preventDefault();
                    const from = dragged;
                    setDragKey(null);
                    if (from && from !== item) run(() => onMove(from, item), () => {});
                  } : undefined}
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
                      <button className={buttonClass} onClick={() => open(item)}>
                        Edit
                      </button>
                    )}
                    {canDelete(item) && (
                      <button
                        className={`${buttonClass} danger-text`}
                        onClick={() => {
                          setError("");
                          setDeleting(item);
                        }}
                      >
                        Delete
                      </button>
                    )}
                    {rowActions?.(item)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
            <FieldList
              fields={fields(editing.record, editing.values)}
              values={editing.values}
              onChange={(values) => setEditing((e) => ({ ...e, values }))}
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
