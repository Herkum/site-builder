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
  deleteMessage,
  onSave,
  onDelete,
}) {
  const [editing, setEditing] = useState(null); // { record | null, values }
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
                {columns.map((c) => (
                  <th key={c.label}>{c.label}</th>
                ))}
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={rowKey(item)}>
                  {columns.map((c) => (
                    <td key={c.label}>{c.render(item)}</td>
                  ))}
                  <td className="row-actions">
                    {canEdit(item) && (
                      <button className="btn btn-sm btn-ghost" onClick={() => open(item)}>
                        Edit
                      </button>
                    )}
                    {canDelete(item) && (
                      <button
                        className="btn btn-sm btn-ghost danger-text"
                        onClick={() => {
                          setError("");
                          setDeleting(item);
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
