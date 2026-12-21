import { useEffect, useRef, useState } from "react";
import { FILE_TYPES, api, playerFiles } from "../api.js";
import { IconButton } from "./Icons.jsx";
import { Modal } from "./Modal.jsx";

// Private files of a player or a family (files Lambda; `owner` is
// playerFiles(id) or familyFiles(id) from api.js). Admins add, replace,
// rename, delete, and see old versions, deleted files, and the log; the
// player's coaches and families, or the family itself, download the current
// version. Linked parents can also add new documents. Every download is logged.

const ACCEPT = Object.keys(FILE_TYPES).join(",");
const ACTION_LABELS = {
  player_created: "Player added", player_updated: "Player edited", player_deleted: "Player deleted",
  team_parent_updated: "Team parent changed",
  family_created: "Family added", family_updated: "Family edited", family_deleted: "Family deleted",
  renamed: "Renamed", created: "Added", replaced: "Replaced", deleted: "Deleted", downloaded: "Downloaded",
};

function fileSize(bytes) {
  const n = Number(bytes) || 0;
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

function when(ms) {
  return ms
    ? new Date(Number(ms)).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "";
}

// Hidden file input behind a button.
function PickFile({ label, className = "btn btn-sm", disabled, onPick }) {
  const input = useRef(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files[0];
          e.target.value = "";
          if (file) onPick(file);
        }}
      />
    </>
  );
}

// The current files, each with a Download button (everyone who can see
// them); `actions` adds admin controls per file.
export function FilesList({ siteId, owner, files, actions, emptyText = "No files." }) {
  const [error, setError] = useState("");
  if (!files.length) return <p className="muted small">{emptyText}</p>;
  return (
    <>
      <ul className="file-list">
        {files.map((f) => (
          <li key={f.file_id}>
            <div className="file-name">
              <strong>{f.name}</strong>
              <span className="muted small">
                {f.filename} · {fileSize(f.size)} · updated {when(f.updated_at)}
              </span>
            </div>
            <span className="item-actions">
              <IconButton
                icon="download"
                label={`Download ${f.name}`}
                onClick={() => api.downloadFile(siteId, owner, f.file_id).catch((e) => setError(e.message))}
              />
              {actions?.(f)}
            </span>
          </li>
        ))}
      </ul>
      {error && <p className="error-text">{error}</p>}
    </>
  );
}

export function PlayerFilesModal({ siteId, player, isAdmin, onClose }) {
  const name = [player.first_name, player.last_name].filter(Boolean).join(" ") || "Player";
  return (
    <FilesModal
      siteId={siteId}
      owner={playerFiles(player.player_id)}
      title={name}
      isAdmin={isAdmin}
      onClose={onClose}
      who={`only club admins, ${name}'s coaches, and the parents of families ${name} is linked to (Parents) can download these.`}
      emptyText="No files yet. Add a contract, medical form, or anything else for this player."
    />
  );
}

// The files of one owner in a dialog: `who` says who can download them.
export function FilesModal({ siteId, owner, title, who, emptyText, isAdmin, canAdd, onClose }) {
  return (
    <Modal
      title={`${title} · Files`}
      wide
      onClose={onClose}
      footer={
        <button className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <FilesPanel siteId={siteId} owner={owner} who={who} emptyText={emptyText} isAdmin={isAdmin} canAdd={canAdd} />
    </Modal>
  );
}

// The files of one owner, for a dialog or a tab (the family's Parent tab).
// `showLog={false}` leaves the log out (the family's Access/Logs tab shows it).
export function FilesPanel({ siteId, owner, who, emptyText, isAdmin, canAdd, showLog = true }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(null); // { file_id, name }
  const [deleting, setDeleting] = useState(null); // file_id awaiting confirmation
  const load = () => api.listFiles(siteId, owner).then(setData, (e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, owner]);

  async function run(work) {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const adminActions = (f) =>
    deleting === f.file_id ? (
      <>
        <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => run(() => api.deleteFile(siteId, owner, f.file_id)).then(() => setDeleting(null))}>
          Delete
        </button>
        <button className="btn btn-sm" onClick={() => setDeleting(null)}>
          Keep
        </button>
      </>
    ) : (
      <>
        <PickFile
          label="Replace"
          disabled={busy}
          onPick={(file) => run(() => api.uploadFile(siteId, owner, file, { fileId: f.file_id }))}
        />
        <button className="btn btn-sm" disabled={busy} onClick={() => setRenaming({ file_id: f.file_id, name: f.name })}>
          Rename
        </button>
        <IconButton icon="trash" label={`Delete ${f.name}`} className="danger" disabled={busy} onClick={() => setDeleting(f.file_id)} />
      </>
    );

  return (
    <>
      <p className="muted small">
        Private: {who} {isAdmin ? "Every change and download is logged below." : "Downloads are logged."}
      </p>
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <FilesList
          siteId={siteId}
          owner={owner}
          files={data.files}
          actions={isAdmin ? adminActions : undefined}
          emptyText={isAdmin ? emptyText : "No files."}
        />
      )}

      {renaming && (
        <div className="file-add">
          <input value={renaming.name} maxLength={100} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
          <button
            className="btn btn-sm btn-primary"
            disabled={busy || !renaming.name.trim()}
            onClick={() => run(() => api.renameFile(siteId, owner, renaming.file_id, renaming.name)).then(() => setRenaming(null))}
          >
            Save name
          </button>
          <button className="btn btn-sm" onClick={() => setRenaming(null)}>
            Cancel
          </button>
        </div>
      )}

      {(isAdmin || canAdd) && data && (
        <div className="file-add">
          <input
            aria-label="Document name"
            value={newName}
            maxLength={100}
            placeholder="Name, e.g. 2027 contract or release form"
            onChange={(e) => setNewName(e.target.value)}
          />
          <PickFile
            label={busy ? "Uploading…" : "Choose file and add"}
            className="btn btn-sm btn-primary"
            disabled={busy || !newName.trim()}
            onPick={(file) => run(() => api.uploadFile(siteId, owner, file, { name: newName.trim() })).then(() => setNewName(""))}
          />
          <span className="muted small">PDF, JPEG, or PNG up to 10 MB. {!isAdmin && "Only admins can replace existing documents."}</span>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}

      {isAdmin && data && (
        <>
          {(data.files.some((f) => f.versions.length > 1) || data.deleted.length > 0) && (
            <details className="file-history">
              <summary>Old versions and deleted files</summary>
              <ul className="file-list">
                {[...data.files, ...data.deleted].flatMap((f) =>
                  f.versions
                    .slice(0, f.status === "deleted" ? undefined : -1)
                    .reverse()
                    .map((v) => (
                      <li key={`${f.file_id}/${v.version_id}`}>
                        <div className="file-name">
                          <strong>
                            {f.name} {f.status === "deleted" && <span className="pill">Deleted {when(f.deleted_at)}</span>}
                          </strong>
                          <span className="muted small">
                            {v.filename} · {fileSize(v.size)} · uploaded {when(v.at)} by {v.by}
                          </span>
                        </div>
                        <IconButton
                          icon="download"
                          label={`Download this version of ${f.name}`}
                          onClick={() => api.downloadFile(siteId, owner, f.file_id, v.version_id).catch((e) => setError(e.message))}
                        />
                      </li>
                    ))
                )}
              </ul>
            </details>
          )}
          {showLog && (
            <details className="file-history">
              <summary>Log ({data.log.length})</summary>
              <FileLogTable log={data.log} />
            </details>
          )}
        </>
      )}
    </>
  );
}

// Who changed or downloaded an owner's files, newest first (admins).
function FileLogTable({ log }) {
  if (!log.length) return <p className="muted small">Nothing yet.</p>;
  return (
    <table className="record-table file-log">
      <thead>
        <tr>
          <th>When</th>
          <th>What</th>
          <th>File or fields</th>
          <th>Who</th>
        </tr>
      </thead>
      <tbody>
        {log.map((e) => (
          <tr key={e.log_id}>
            <td>{when(e.at)}</td>
            <td>{ACTION_LABELS[e.action] || e.action}</td>
            <td>
              {e.fields ? e.fields.map((k) => k.replaceAll("_", " ")).join(", ") : <>{e.name} <span className="muted small">{e.filename}</span></>}
            </td>
            <td>{e.email}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// The file log alone, loaded on its own (the family's Access/Logs tab).
export function FileLog({ siteId, owner }) {
  const [log, setLog] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.listFiles(siteId, owner).then((r) => setLog(r.log), (e) => setError(e.message));
  }, [siteId, owner]);
  if (error) return <p className="error-text">{error}</p>;
  return log ? <FileLogTable log={log} /> : <p className="muted small">Loading…</p>;
}
