// COPY of frontend/src/components/TeamAlbums.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useRef, useState } from "react";
import { TEAM_ALBUM_TYPES, api, formatDate, teamLabel } from "../../../frontend/src/common.js";
import { BandTabs, ConfirmModal, IconButton, Modal, RecordSection, some } from "../../../frontend/src/components/ui.js";

// Team albums (messages Lambda, team_albums.py): photos and videos the
// team's Team Parents share with the team. Team-only, never on the website:
// the files are private and the links last an hour. Everyone on the team
// sees them; the Team Parent who made an album changes it; admins remove.
export default function TeamAlbums({ site }) {
  const siteId = site.site_id;
  const [teams, setTeams] = useState(null);
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(""); // the album showing
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api.getMessages(siteId)
      .then((m) => {
        const mine = (m.teams || []).filter((t) => m.admin || (t.roles || []).length);
        setTeams(mine);
        setTeamId((id) => id || mine[0]?.team_id || "");
      })
      .catch((e) => setError(e.message));
  }, [siteId]);

  const load = useCallback(() => {
    if (!teamId) return;
    api.getTeamAlbums(siteId, teamId).then(setData).catch((e) => setError(e.message));
  }, [siteId, teamId]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const replace = (updated) => setData((d) => ({ ...d, albums: d.albums.map((a) => (a.album_id === updated.album_id ? updated : a)) }));

  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!teams) return <p className="muted">Loading…</p>;
  if (!teams.length) return <div className="empty-state"><p>You aren't on a team yet.</p></div>;
  const albums = data?.albums || [];
  const album = albums.find((a) => a.album_id === open);
  const tabs = (
    <BandTabs label="Teams" tabs={teams.map((t) => [t.team_id, teamLabel(t), "image", null])} value={teamId}
      onChange={(id) => { setOpen(""); setTeamId(id); }} />
  );
  return (
    <>
      <RecordSection
        title="Team Albums"
        intro="Photos and videos from the team's Team Parents, for the team only: they never go on the website."
        band={{
          site,
          below: tabs,
          note: data ? `${some(albums.length, "album")}.` : "Loading…",
          actions: data?.can_create && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>+ New album</button>,
        }}
        listTitle="Albums"
        compact
        canAdd={false}
        canEdit={() => false}
        canDelete={() => false}
        items={albums}
        rowKey={(a) => a.album_id}
        onOpen={(a) => setOpen(a.album_id)}
        columns={[
          {
            label: "Album",
            lead: true,
            render: (a) => (
              <span className="game-name">
                {a.items.some((i) => i.type === "image") ? <img className="news-thumb" src={a.items.find((i) => i.type === "image").url} alt="" /> : null}
                <strong>{a.title}</strong>
              </span>
            ),
          },
          { label: "Photos and videos", render: (a) => a.items.length },
          { label: "By", render: (a) => <span className="clip">{a.created_by_name || "Team Parent"}</span> },
          { label: "Made", render: (a) => (a.created_at ? formatDate(new Date(a.created_at).toLocaleDateString("en-CA")) : "—") },
        ]}
        emptyText={data?.can_create ? "No albums yet. Start one for a game or a tournament." : "No albums yet. The team's Team Parents add them."}
      />
      {album && <AlbumModal siteId={siteId} teamId={teamId} album={album} limits={data.limits} onChange={replace}
        onDeleted={() => { setOpen(""); setData((d) => ({ ...d, albums: d.albums.filter((a) => a.album_id !== album.album_id) })); }}
        onClose={() => setOpen("")} />}
      {creating ? <NewAlbum onClose={() => setCreating(false)} onSave={async (title) => {
        const made = await api.createTeamAlbum(siteId, teamId, title);
        setData((d) => ({ ...d, albums: [made, ...d.albums] }));
        setCreating(false);
        setOpen(made.album_id);
      }} /> : null}
    </>
  );
}

function NewAlbum({ onSave, onClose }) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(title);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title="New album" onClose={onClose} footer={
      <>
        {error ? <span className="error-text">{error}</span> : null}
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !title.trim()} onClick={save}>Create</button>
      </>
    }>
      <label className="field">
        <span>Title</span>
        {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
        <input value={title} maxLength={100} placeholder="e.g. Spring tournament" onChange={(e) => setTitle(e.target.value)} autoFocus />
      </label>
    </Modal>
  );
}

function AlbumModal({ siteId, teamId, album, limits, onChange, onDeleted, onClose }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const manage = album.may_manage;

  async function add(files) {
    setError("");
    let latest = album;
    for (const [n, file] of [...files].entries()) {
      setBusy(`Uploading ${n + 1} of ${files.length}…`);
      try {
        latest = await api.addTeamAlbumItem(siteId, teamId, album.album_id, file);
        onChange(latest);
      } catch (e) {
        setError(e.message);
        break;
      }
    }
    setBusy("");
    if (fileRef.current) fileRef.current.value = "";
  }
  async function save(fields) {
    setError("");
    try {
      onChange(await api.updateTeamAlbum(siteId, teamId, album.album_id, fields));
    } catch (e) {
      setError(e.message);
    }
  }
  const keep = (items) => items.map((i) => ({ item_id: i.item_id, caption: i.caption }));
  const full = album.items.length >= (limits?.items || 100);

  return (
    <Modal title={album.title} wide onClose={onClose} footer={
      <>
        {error ? <span role="alert" className="error-text">{error}</span> : null}
        {busy ? <span className="muted small">{busy}</span> : null}
        {manage ? <>
            <input ref={fileRef} type="file" multiple hidden accept={[...TEAM_ALBUM_TYPES.image, ...TEAM_ALBUM_TYPES.video].join(",")}
              onChange={(e) => e.target.files?.length && add(e.target.files)} />
            <button type="button" className="btn" disabled={!!busy || full} onClick={() => fileRef.current?.click()}>Add photos and videos</button>
            <IconButton icon="trash" label="Delete album" className="danger outline" onClick={() => setDeleting(true)} />
          </> : null}
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </>
    }>
      {manage ? <p className="muted small">
          Up to {limits?.items || 100} an album; photos up to {limits?.image_mb || 10} MB, videos up to {limits?.video_mb || 30} MB
          (MP4 or MOV). Only the team sees them.
        </p> : null}
      {album.items.length === 0 ? (
        <p className="muted">No photos or videos yet.</p>
      ) : (
        <div className="team-album-grid">
          {album.items.map((item, i) => (
            <figure key={item.item_id}>
              {item.type === "video"
                ? 
                  // biome-ignore lint/a11y/useMediaCaption: families' own uploads; no captions exist for them
                  <video src={item.url} controls preload="metadata" />
                : <a href={item.url} target="_blank" rel="noreferrer"><img src={item.url} alt={item.caption || `Photo ${i + 1}`} loading="lazy" /></a>}
              <figcaption>
                {manage ? (
                  <input aria-label="Caption" defaultValue={item.caption} maxLength={300} placeholder="Caption"
                    onBlur={(e) => e.target.value !== item.caption &&
                      save({ items: keep(album.items.map((x) => (x.item_id === item.item_id ? { ...x, caption: e.target.value } : x))) })} />
                ) : item.caption}
                {manage ? <IconButton icon="x" label="Remove" className="danger" onClick={() => save({ items: keep(album.items.filter((x) => x.item_id !== item.item_id)) })} /> : null}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {deleting ? <ConfirmModal title="Delete this album?" message={`“${album.title}” and its ${some(album.items.length, "photo or video", "photos and videos")} will be deleted.`}
          onConfirm={async () => { await api.deleteTeamAlbum(siteId, teamId, album.album_id); onDeleted(); }} onClose={() => setDeleting(false)} /> : null}
    </Modal>
  );
}
