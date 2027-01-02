// COPY of frontend/src/components/Messages.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALL_GROUPS, CLUB_INBOX, FILE_ACCEPT, MAX_BODY, MAX_FILES, MAX_SUBJECT, allGroups, allPeople, api, canReply,
  filterInbox, formatDate, inboxOf, peopleIn, placeLabel, sharedBy, subjectOf, withSubject,
} from "../../../frontend/src/common.js";
import { BandTabs, ConfirmModal, IconButton, IconLabel, InfoTip, Modal, SectionBand } from "../../../frontend/src/components/ui.js";
import { Announcements, Composer, ListsModal } from "./SendMessage.jsx";
import { results, whenLabel } from "./sendMessage.js";
import ContactPreferences from "./ContactPreferences.jsx";
import RecipientPicker from "./RecipientPicker.jsx";

// Messages (the messages Lambda decides who reads and posts what), in tabs:
// - Inbox: mail threads. Each message has a subject and goes to one of a
//   team's groups or one adult on it; replies stay under it. Announcements
//   are there too (no replies). Admins read every team's and remove messages.
// - Announcements (who may send): to the club, teams, groups and saved
//   lists, sent and scheduled (SendMessage.jsx).
// - Notifications: what they also get by email or text (ContactPreferences.jsx).
// Shared by every role (Editor and FamilyPortal), so it does its own GETs.

const WHO_READS = {
  inbox: "Sent to you by the club.",
  announcements: "Everyone on the team, players too. Announcements can't be answered.",
  team: "Coaches and parents of this team.",
  parents: "Parents of this team. Coaches aren't in this group.",
  coaches: "Coaches and the Team Parent.",
  coaches_only: "This team's coaches and Team Managers only: no Team Parent, parents or players.",
  players: "This team's players and coaches only: parents aren't in this group. Coaches can attach plays.",
  direct: "Just the people in it, Club Managers and Admins.",
};
const whoReads = (channel) => WHO_READS[channel.kind === "direct" ? "direct" : channel.id];
const REFRESH_MS = 30000;

function fileSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// The inbox's date: a time today, else the day.
function shortWhen(ms) {
  const d = new Date(Number(ms));
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

// Files for the next message (coaches, Players + Coaches): uploaded as soon
// as they're picked.
function useFiles(siteId, teamId, channelId) {
  const [files, setFiles] = useState([]);
  function add(list) {
    for (const file of [...list].slice(0, MAX_FILES - files.length)) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      setFiles((prev) => [...prev, { key, name: file.name, size: file.size, status: "uploading" }]);
      api.attachMessageFile(siteId, teamId, channelId, file).then(
        (id) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, id, status: "ready" } : f))),
        (err) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: "error", error: err.message } : f)))
      );
    }
  }
  return {
    files, add,
    remove: (key) => setFiles((prev) => prev.filter((f) => f.key !== key)),
    clear: () => setFiles([]),
    uploading: files.some((f) => f.status === "uploading"),
    ids: files.filter((f) => f.status === "ready").map((f) => f.id),
  };
}

function FilePicker({ files: { files, add, remove } }) {
  const pickRef = useRef(null);
  return (
    <div className="mail-files">
      <input ref={pickRef} type="file" hidden multiple accept={FILE_ACCEPT} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      <IconButton icon="clip" label="Attach files: PDF, JPEG or PNG up to 10 MB, 5 per message" className="outline" disabled={files.length >= MAX_FILES}
        onClick={() => pickRef.current?.click()} />
      {files.length > 0 && (
        <ul className="message-files message-files-pending">
          {files.map((f) => (
            <li key={f.key} className={f.status === "error" ? "error-text" : ""}>
              <span>
                {f.name} <span className="muted small">{f.status === "uploading" ? "Uploading…" : f.status === "error" ? f.error : fileSize(f.size)}</span>
              </span>
              <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${f.name}`} onClick={() => remove(f.key)}>×</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Who they can write to: their teams' groups, and the people in them.
function addressBook(teams) {
  return teams.filter((t) => t.state === "open").map((team) => ({
    team,
    groups: team.channels.filter((c) => c.kind === "group" && c.can_post && c.id !== "announcements"),
    people: team.people,
  })).filter((t) => t.groups.length);
}

// Where a new message goes: one thread per team for picked people, else
// each group (or the one group).
function sendTargets({ all, book, place, people, channel, picked }) {
  const names = (ids) => people.filter((p) => ids.includes(p.id)).map((p) => p.name).join(", ");
  if (picked) {
    return sharedBy(all ? book : [{ ...place, people }], picked).map(({ team, ids }) => ({ team, channel: "direct", to: ids.length > 1 ? ids : ids[0], label: names(ids) }));
  }
  return (all ? allGroups(book) : [place && { team: place.team, channel }]).map(({ team, channel: c }) => ({ team, channel: c.id, label: c.label }));
}

// Posts to each target not already in `done` (so trying again sends only
// the rest); the last one posted.
async function postAll(targets, done, post) {
  let sent;
  for (const { team, channel: id, to, label } of targets) {
    const key = `${team.team_id}/${id}`;
    if (done.has(key)) continue;
    try {
      sent = { team_id: team.team_id, ...(await post(team, id, to)) };
    } catch (e) {
      throw targets.length === 1 ? e : new Error(`${done.size ? `Sent ${done.size} of ${targets.length}. ` : ""}${team.name}, ${label}: ${e.message}`);
    }
    done.add(key);
  }
  return sent;
}

function NewMessage({ siteId, book, threads, maxRecipients, onSent, onClose }) {
  // A group (or all of them), then everyone in it (null) or the people picked.
  const [group, setGroup] = useState(() => (book.length === 1 && book[0].groups.length === 1 ? `${book[0].team.team_id}/${book[0].groups[0].id}` : ""));
  const [picked, setPicked] = useState(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const all = group === ALL_GROUPS;
  const done = useRef(new Set()); // what it reached, if it goes out as several and some failed
  const [teamId, channelId] = all ? [] : group.split("/");
  const place = book.find((t) => t.team.team_id === teamId);
  const channel = place?.groups.find((c) => c.id === channelId);
  const people = all ? allPeople(book) : channel ? peopleIn(channelId, place.people) : [];
  const canAttach = channel?.can_attach && !picked;
  const files = useFiles(siteId, teamId, channel?.id);

  async function send() {
    setBusy(true);
    setError("");
    try {
      const mail = withSubject(threads, subject.trim(), body.trim());
      const targets = sendTargets({ all, book, place, people, channel, picked });
      const sent = await postAll(targets, done.current, (team, id, to) => api.postMessage(siteId, team.team_id, id, mail.body, to || null, canAttach ? files.ids : [], mail.extra));
      if (targets.length > 1) {
        onSent(null, `Sent to ${targets.map(({ team, label }) => `${team.name} · ${label}`).join("; ")}.`);
        return;
      }
      onSent(`${sent.team_id}/${sent.channel}/${sent.thread || ""}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="New message" onClose={onClose} wide
      footer={
        <>
          {error ? <span className="error-text">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={send} disabled={busy || (canAttach && files.uploading) || !(all || channel) || picked?.length === 0 || !subject.trim() || !(body.trim() || (canAttach && files.ids.length))}>
            {busy ? "Sending…" : "Send"}
          </button>
        </>
      }>
      <div className="field-grid">
        <label className="field half">
          <span className="label-with-tip">Group {all || channel ? <InfoTip>{all ? "Everyone in all your groups. Each group gets its own copy, so its replies stay with it." : whoReads(channel)}</InfoTip> : null}</span>
          <select value={group} disabled={done.current.size > 0} onChange={(e) => { setGroup(e.target.value); setPicked(null); files.clear(); }}>
            <option value="" disabled>Pick a group</option>
            {book.flatMap((t) => t.groups).length > 1 && <option value={ALL_GROUPS}>All groups</option>}
            {book.length === 1
              ? book[0].groups.map((c) => <option key={c.id} value={`${book[0].team.team_id}/${c.id}`}>{c.label}</option>)
              : book.map(({ team, groups }) => (
                <optgroup key={team.team_id} label={team.name}>
                  {groups.map((c) => <option key={c.id} value={`${team.team_id}/${c.id}`}>{`${team.name} · ${c.label}`}</option>)}
                </optgroup>
              ))}
          </select>
        </label>
        <div className="field half">
          <span className="label-with-tip">Recipients <InfoTip>{`Everyone, or the people you pick: they share one thread and can all see who's in it.${all ? " People on different teams get one for each team." : ""} Club Managers and Admins can read every message.`}</InfoTip></span>
          <RecipientPicker key={group} people={people} value={picked} onChange={setPicked} max={maxRecipients}
            everyone={all ? "Everyone in all groups" : "Everyone in the group"} disabled={!(all || channel) || done.current.size > 0} />
        </div>
      </div>
      <label className="field">
        <span>Subject</span>
        <input value={subject} maxLength={MAX_SUBJECT} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea rows={8} maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      {canAttach ? <FilePicker files={files} /> : null}
    </Modal>
  );
}

// One message of a thread, like an email: who and when, then the text. One
// already read folds to a line.
function Mail({ m, folded, onToggle, onRemove, onDownload }) {
  const name = m.mine ? "You" : m.author_name;
  const time = whenLabel(m.at);
  if (folded) {
    return (
      <button type="button" className="mail mail-folded" onClick={onToggle} aria-expanded={false}>
        <strong>{name}</strong>
        <span className="mail-snippet">{m.removed ? "Removed message" : m.body || "Files"}</span>
        <span className="muted">{shortWhen(m.at)}</span>
      </button>
    );
  }
  return (
    <article className="mail">
      <header>
        <button type="button" className="mail-from" onClick={onToggle} aria-expanded={true}>
          <strong>{name}</strong>
          {m.author_role ? <span className="pill">{m.author_role}</span> : null}
        </button>
        <span className="muted">{time}</span>
        {onRemove && !m.removed && <IconButton icon="trash" label="Remove message" className="danger" onClick={onRemove} />}
      </header>
      {m.removed ? (
        <p className="muted message-removed">{m.removed_by === "admin" ? "Removed by a Club Manager or Admin." : "Removed by the writer."}</p>
      ) : (
        <>
          {m.body ? <p className="message-body">{m.body}</p> : null}
          {m.attachments?.length > 0 && (
            <ul className="message-files">
              {m.attachments.map((a) => (
                <li key={a.id}>
                  <button type="button" className="btn btn-sm" onClick={() => onDownload(a)}>{a.name}</button>
                  <span className="muted small">{fileSize(a.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

function Thread({ siteId, row, admin, onBack, onChanged }) {
  const { team, channel, thread } = row;
  const [messages, setMessages] = useState(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(null); // ids shown whole
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState("");
  const files = useFiles(siteId, team.team_id, channel.id);
  const older = useRef(false);
  const known = useRef(new Set());

  const load = useCallback(async () => {
    const page = await (thread ? api.getMail(siteId, team.team_id, channel.id, thread) : api.getChannel(siteId, team.team_id, channel.id));
    setMessages((prev) => {
      if (!prev || thread) return page.messages;
      // An older backend's running list: older pages already loaded stay above.
      const ids = new Set(page.messages.map((m) => m.message_id));
      return [...prev.filter((m) => !ids.has(m.message_id) && m.message_id < (page.messages[0]?.message_id || "")), ...page.messages];
    });
    if (!older.current) setMore(page.more);
    // The last one and what's new are open; the rest fold. Later checks for
    // new ones leave alone what the reader folded.
    const last = page.messages.at(-1);
    const fresh = page.messages.filter((m) => !known.current.has(m.message_id) && (m === last || !("read_to" in page) || m.message_id > page.read_to));
    page.messages.forEach((m) => { known.current.add(m.message_id); });
    setOpen((prev) => new Set([...(prev || []), ...fresh.map((m) => m.message_id)]));
  }, [siteId, team.team_id, channel.id, thread]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads when the channel (load) changes; onChanged is the parent's callback
  useEffect(() => {
    load().then(onChanged, (e) => setError(e.message));
    const id = setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), REFRESH_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function loadOlder() {
    older.current = true;
    const page = await api.getChannel(siteId, team.team_id, channel.id, messages[0].message_id);
    setMessages((prev) => [...page.messages, ...prev]);
    setMore(page.more);
  }

  const ready = !busy && !files.uploading && (draft.trim() || files.ids.length > 0);
  async function reply(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const { message } = await api.postMessage(siteId, team.team_id, channel.id, draft.trim(), null, files.ids, thread ? { thread } : {});
      setMessages((prev) => [...(prev || []), message]);
      setOpen((prev) => new Set([...(prev || []), message.message_id]));
      setDraft("");
      files.clear();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setRemoveError("");
    try {
      const { message } = await api.removeMessage(siteId, team.team_id, channel.id, removing.message_id);
      setMessages((prev) => prev.map((m) => (m.message_id === message.message_id ? message : m)));
      setRemoving(null);
      onChanged();
    } catch (e) {
      setRemoveError(e.message);
    }
  }

  const toggle = (id) => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const folded = messages?.filter((m) => !open?.has(m.message_id)).length || 0;

  return (
    <section className="home-needs home-list mail-thread">
      <header>
        <div className="mail-title">
          <IconButton icon="back" label="Back to the inbox" onClick={onBack} />
          <div>
            <h2>{subjectOf(row)}</h2>
            <span className="label-with-tip muted">
              {placeLabel(row)} <InfoTip>{whoReads(channel)}{admin && !channel.joined ? " You can read it because you run the club." : ""}</InfoTip>
            </span>
          </div>
        </div>
        {folded > 0 && <button type="button" className="btn btn-sm" onClick={() => setOpen(new Set(messages.map((m) => m.message_id)))}>Open all</button>}
      </header>
      {team.state === "closed" && (
        <p className="message-closed">
          This team&apos;s season ended {formatDate(team.season_end)}: messages are read-only, and are deleted 90 days after the season ends.
        </p>
      )}
      <div className="mail-list" aria-live="polite">
        {more ? <button type="button" className="btn btn-sm message-older" onClick={() => loadOlder().catch((e) => setError(e.message))}>Earlier messages</button> : null}
        {messages === null && !error && <p className="muted">Loading…</p>}
        {messages?.map((m) => (
          <Mail key={m.message_id} m={m} folded={!open?.has(m.message_id)} onToggle={() => toggle(m.message_id)}
            onRemove={(m.mine || admin) && channel.kind !== "inbox" ? () => { setRemoveError(""); setRemoving(m); } : null}
            onDownload={(a) => api.downloadMessageFile(siteId, team.team_id, channel.id, m.message_id, a.id).catch((err) => setError(err.message))} />
        ))}
      </div>
      {error ? <p className="error-text">{error}</p> : null}
      {canReply(row) && messages && (
        <form className="mail-reply" onSubmit={reply}>
          <label className="field">
            <span>Reply to {channel.label}</span>
            <textarea rows={4} maxLength={MAX_BODY} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void reply(e);
              }} />
          </label>
          <div className="message-compose-bar">
            {channel.can_attach ? <FilePicker files={files} /> : <span />}
            <button type="submit" className="btn btn-primary" disabled={!ready}>{busy ? "Sending…" : "Reply"}</button>
          </div>
        </form>
      )}
      {removing ? <ConfirmModal title="Remove message" confirmLabel="Remove" error={removeError}
          message="Its text is removed for everyone. The message's place stays, marked as removed."
          onConfirm={remove} onClose={() => setRemoving(null)} /> : null}
    </section>
  );
}

function Inbox({ rows, teams, admin, view, setView, onOpen }) {
  const shown = filterInbox(rows, view);
  return (
    <section className="home-needs home-list">
      <header>
        <h2>Inbox</h2>
        <div className="home-list-tools mail-tools">
          <select aria-label="Show" value={view.show} onChange={(e) => setView({ ...view, show: e.target.value })}>
            <option value="">All messages</option>
            <option value="unread">Unread</option>
            {admin ? <option value="mine">Sent to me</option> : null}
            {teams.length > 1 && teams.map((t) => <option key={t.team_id} value={t.team_id}>{[t.name, t.division].filter(Boolean).join(" · ")}</option>)}
          </select>
          <input type="search" aria-label="Find a message" placeholder="Find" value={view.find} onChange={(e) => setView({ ...view, find: e.target.value })} />
        </div>
      </header>
      {!shown.length ? (
        <p className="muted">{rows.length ? "No messages match." : teams.length ? "No messages yet." : "No teams to message yet. You'll see your team here once you're its coach, or a parent or player on it."}</p>
      ) : (
        <table className="home-table home-table-compact mail-table">
          <thead>
            <tr><th>From</th><th>Subject</th><th>With</th><th>Date</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className={`row-opens${r.unread ? " unread" : ""}`} onClick={() => onOpen(r)}>
                <td>
                  <span className="mail-names">
                    <span>{r.names.length > 3 ? `${r.names.slice(0, 2).join(", ")} and ${r.names.length - 2} more` : r.names.join(", ") || "—"}</span>
                    {r.count > 1 && <span className="muted">({r.count})</span>}
                  </span>
                </td>
                <td className="home-table-lead">
                  <span className="mail-subject">
                    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r); }} aria-label={`${subjectOf(r)}${r.unread ? ", unread" : ""}`}>
                      {subjectOf(r)}
                    </button>
                    {r.files ? <IconLabel className="grid-icon" icon="clip" label="Has files" /> : null}
                    {r.snippet && r.snippet !== subjectOf(r) && <span className="mail-snippet">{r.snippet}</span>}
                  </span>
                </td>
                <td><span className="one-line" title={placeLabel(r)}>{placeLabel(r)}</span></td>
                <td><span className="one-line" title={whenLabel(r.at)}>{shortWhen(r.at)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const isSender = (t) => t.roles?.some((r) => r === "coach" || r === "team_parent");

// Who has no choices of their own: players (a parent picks), and on an
// older backend staff without a family.
const noChoicesText = (data) => (data.by_preference || data.teams.some((t) => t.roles?.includes("player"))
  ? "Your parent picks how you hear from the club, in My Family."
  : "Choosing your own notifications needs the latest backend deploy.");

function SentTab({ siteId, outbox, onEdit, onChanged }) {
  return outbox ? <Announcements siteId={siteId} data={outbox} onEdit={onEdit} onChanged={onChanged} /> : <p className="muted">Loading…</p>;
}

function InboxTab({ siteId, data, rows, open, view, setView, go, load }) {
  if (open) return <Thread key={open.key} siteId={siteId} row={open} admin={data.admin} onBack={() => go("inbox")} onChanged={load} />;
  return <Inbox rows={rows} teams={data.teams} admin={data.admin} view={view} setView={setView} onOpen={(r) => go("inbox", r.key)} />;
}

// The messages, refreshed every minute or two while the screen is visible.
function useMessages(siteId, site) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api.getMessages(siteId).then((found) => {
        const inbox = { id: "inbox", label: "Announcements", kind: "inbox", joined: true, can_post: false, ...found.inbox };
        const club = { team_id: CLUB_INBOX, name: site?.name || "Club", state: "open", roles: [], people: [], channels: [inbox] };
        setData({ ...found, teams: [...(found.inbox ? [club] : []), ...found.teams] });
      }, (e) => {
        if (e.status === 404) setData({ teams: [], admin: false });
        else setError(e.message);
      }),
    [siteId, site?.name]
  );
  useEffect(() => {
    load();
    const id = setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS * 2);
    return () => clearInterval(id);
  }, [load]);

  return { data, error, load };
}

// New message, the announcement composer and Lists, each when open.
function MessageModals({ m }) {
  const { siteId, data, book, outbox, put, load, loadOutbox, go, setNotice, writing, setWriting, composing, setComposing, lists, setLists } = m;
  return (
    <>
    {writing ? <NewMessage siteId={siteId} book={book} threads={!!data.threads} maxRecipients={data.max_recipients || 1} onClose={() => setWriting(false)}
        onSent={async (key, said = "") => {
          setWriting(false);
          await load();
          go("inbox", key);
          setNotice(said);
        }} /> : null}
    {composing ? <Composer siteId={siteId} data={outbox} row={composing.row} onClose={() => setComposing(null)}
        onSaved={(row) => {
          put(row);
          setComposing(null);
          go("sent");
          setNotice(row.status === "sent" ? `Sent: ${results(row)}.` : `Scheduled for ${whenLabel(row.send_at)}.`);
          load();
        }} /> : null}
    {lists ? <ListsModal siteId={siteId} data={outbox} onClose={() => setLists(false)} onSaved={() => { setLists(false); loadOutbox(); }} /> : null}
    </>
  );
}

// `site`: for the band; `startTab`: "sent" from an old Send email/text link.
export default function Messages({ siteId, site, startTab }) {
  const [tab, setTab] = useState(startTab || "inbox");
  const [openKey, setOpenKey] = useState(null); // the thread that's open
  const [view, setView] = useState({ show: "", find: "" });
  const [writing, setWriting] = useState(false);
  const [outbox, setOutbox] = useState(null); // sent and scheduled announcements, for who may send
  const [composing, setComposing] = useState(null); // { row | null }
  const [lists, setLists] = useState(false);
  const [notice, setNotice] = useState("");

  const { data, error, load } = useMessages(siteId, site);

  const canSend = !!data && (data.can_send ?? (data.admin || data.teams.some(isSender)));
  const loadOutbox = useCallback(() => api.getOutbox(siteId).then(setOutbox, (e) => setNotice(e.message)), [siteId]);
  useEffect(() => {
    if (canSend) loadOutbox();
  }, [canSend, loadOutbox]);

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const put = (row) => setOutbox((o) => ({ ...o, rows: [row, ...o.rows.filter((r) => r.outbox_id !== row.outbox_id)] }));
  const rows = inboxOf(data);
  const open = rows.find((r) => r.key === openKey);
  const unread = rows.filter((r) => r.unread && r !== open).length;
  const waiting = outbox?.rows.filter((r) => r.status === "scheduled").length || 0;
  const book = addressBook(data.teams);
  const tabs = [
    ["inbox", "Inbox", "message", unread ? `${unread} unread` : null],
    ...(canSend ? [["sent", "Announcements", "send", waiting ? `${waiting} scheduled` : null]] : []),
    ["notify", "Notifications", "bell", null],
  ];
  const shown = tabs.some(([key]) => key === tab) ? tab : "inbox";
  const noChoices = noChoicesText(data);
  const go = (next, key = null) => {
    setNotice("");
    setTab(next);
    setOpenKey(key);
  };

  return (
    <div className="home-look">
      <SectionBand site={site || {}} title="Messages" note={unread ? `${unread} unread.` : "You're all caught up."}
        tip={data.admin ? "Messages from every team, and the club's announcements." : "Messages with your teams, and the club's announcements. Club Managers and Admins can read every message."}
        actions={
          <>
            {canSend && outbox?.club ? <button type="button" className="home-band-button" onClick={() => setLists(true)}>Lists</button> : null}
            {canSend && outbox ? <button type="button" className="home-band-button" onClick={() => { setNotice(""); setComposing({ row: null }); }}>+ New announcement</button> : null}
            {book.length > 0 ? <button type="button" className="home-band-button solid" onClick={() => { setNotice(""); setWriting(true); }}>+ New message</button> : null}
          </>
        }>
        <BandTabs label="Messages" value={shown} onChange={(t) => go(t)} tabs={tabs} />
      </SectionBand>
      {notice ? <p className="muted" role="status">{notice}</p> : null}
      {shown === "notify" ? <ContactPreferences siteId={siteId} missing={noChoices} /> : null}
      {shown === "sent" ? <SentTab siteId={siteId} outbox={outbox} onEdit={(row) => { setNotice(""); setComposing({ row }); }} onChanged={put} /> : null}
      {shown === "inbox" ? <InboxTab siteId={siteId} data={data} rows={rows} open={open} view={view} setView={setView} go={go} load={load} /> : null}
      <MessageModals m={{ siteId, data, book, outbox, put, load, loadOutbox, go, setNotice, writing, setWriting, composing, setComposing, lists, setLists }} />
    </div>
  );
}
