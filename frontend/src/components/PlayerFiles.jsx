import { useEffect, useRef, useState } from "react";
import { FILE_TYPES, api } from "../api.js";
import { IconButton } from "./Icons.jsx";
import { Modal } from "./Modal.jsx";

// Private player files (contracts, forms): see the files Lambda. Admins
// add, replace, rename, and delete, and see old versions, deleted files,
// and the log. Coaches of the player's team and the player's guardians
// only download the current version. Every download is logged.

const ACCEPT = Object.keys(FILE_TYPES).join(",");
const ACTION_LABELS = { created: "Added", replaced: "Replaced", deleted: "Deleted", downloaded: "Downloaded" };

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
export function FilesList({ siteId, playerId, files, actions, emptyText = "No files." }) {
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
                onClick={() => api.downloadFile(siteId, playerId, f.file_id).catch((e) => setError(e.message))}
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
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(null); // { file_id, name }
  const [deleting, setDeleting] = useState(null); // file_id awaiting confirmation
  const playerId = player.player_id;
  const name = [player.first_name, player.last_name].filter(Boolean).join(" ") || "Player";

  const load = () => api.listFiles(siteId, playerId).then(setData, (e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, playerId]);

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
        <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => run(() => api.deleteFile(siteId, playerId, f.file_id)).then(() => setDeleting(null))}>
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
          onPick={(file) => run(() => api.uploadPlayerFile(siteId, playerId, file, { fileId: f.file_id }))}
        />
        <button className="btn btn-sm" disabled={busy} onClick={() => setRenaming({ file_id: f.file_id, name: f.name })}>
          Rename
        </button>
        <IconButton icon="trash" label={`Delete ${f.name}`} className="danger" disabled={busy} onClick={() => setDeleting(f.file_id)} />
      </>
    );

  return (
    <Modal
      title={`${name} · Files`}
      wide
      onClose={onClose}
      footer={
        <button className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <p className="muted small">
        Private: only club admins, {name}'s coaches, and their parents or guardians (by the emails on the player) can download
        these. {isAdmin ? "Every change and download is logged below." : "Downloads are logged."}
      </p>
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <FilesList
          siteId={siteId}
          playerId={playerId}
          files={data.files}
          actions={isAdmin ? adminActions : undefined}
          emptyText={isAdmin ? "No files yet. Add a contract, medical form, or anything else for this player." : "No files."}
        />
      )}

      {renaming && (
        <div className="file-add">
          <input value={renaming.name} maxLength={100} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
          <button
            className="btn btn-sm btn-primary"
            disabled={busy || !renaming.name.trim()}
            onClick={() => run(() => api.renameFile(siteId, playerId, renaming.file_id, renaming.name)).then(() => setRenaming(null))}
          >
            Save name
          </button>
          <button className="btn btn-sm" onClick={() => setRenaming(null)}>
            Cancel
          </button>
        </div>
      )}

      {isAdmin && data && (
        <div className="file-add">
          <input
            value={newName}
            maxLength={100}
            placeholder="Name, e.g. 2027 player contract"
            onChange={(e) => setNewName(e.target.value)}
          />
          <PickFile
            label={busy ? "Uploading…" : "Choose file and add"}
            className="btn btn-sm btn-primary"
            disabled={busy || !newName.trim()}
            onPick={(file) => run(() => api.uploadPlayerFile(siteId, playerId, file, { name: newName.trim() })).then(() => setNewName(""))}
          />
          <span className="muted small">PDF, JPEG, or PNG up to 10 MB.</span>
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
                          onClick={() => api.downloadFile(siteId, playerId, f.file_id, v.version_id).catch((e) => setError(e.message))}
                        />
                      </li>
                    ))
                )}
              </ul>
            </details>
          )}
          <details className="file-history">
            <summary>Log ({data.log.length})</summary>
            {data.log.length === 0 ? (
              <p className="muted small">Nothing yet.</p>
            ) : (
              <table className="record-table file-log">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>What</th>
                    <th>File</th>
                    <th>Who</th>
                  </tr>
                </thead>
                <tbody>
                  {data.log.map((e) => (
                    <tr key={e.log_id}>
                      <td>{when(e.at)}</td>
                      <td>{ACTION_LABELS[e.action] || e.action}</td>
                      <td>
                        {e.name} <span className="muted small">{e.filename}</span>
                      </td>
                      <td>{e.email}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>
        </>
      )}
    </Modal>
  );
}
