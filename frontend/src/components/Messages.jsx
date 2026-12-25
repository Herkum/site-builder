import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { ConfirmModal, Modal } from "./Modal.jsx";
import { formatDate } from "./ClubSections.jsx";
import { SendTime, sendAt, whenLabel } from "./SendMessage.jsx";

// Team messages (the messages Lambda decides who reads and posts what):
// each team's group channels and one-to-one conversations between adults,
// in-app only. Admins read everything and remove messages. Shared by every
// role (Editor and FamilyPortal), so it does its own GET.

const WHO_READS = {
  announcements: "Coaches and the Team Parent post; everyone on the team reads, players too.",
  team: "Coaches and parents of this team.",
  parents: "Parents of this team. Coaches aren't in this group.",
  coaches: "Coaches and the Team Parent.",
  players: "This team's players and coaches only: parents aren't in this group. Coaches can attach plays.",
  direct: "Just the people in this conversation.",
};
const MAX_BODY = 2000;
const MAX_FILES = 5;
const ATTACH_ACCEPT = "application/pdf,image/jpeg,image/png";

function fileSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
const REFRESH_MS = 30000;

function when(ms) {
  const d = new Date(Number(ms));
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

function NewConversation({ team, onSend, onClose }) {
  const [to, setTo] = useState(team.people[0]?.id || "");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send() {
    setBusy(true);
    setError("");
    try {
      await onSend(to, body.trim());
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`New message · ${team.name}`}
      onClose={onClose}
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={busy || !to || !body.trim()}>
            {busy ? "Sending…" : "Send"}
          </button>
        </>
      }
    >
      <label className="field">
        <span>To</span>
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          {team.people.map((p) => (
            <option key={p.id} value={p.id}>{`${p.name} (${p.role})`}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Message</span>
        <textarea rows={5} maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <p className="muted small">Conversations are between adults on the team. Club admins can read every team message.</p>
    </Modal>
  );
}

function Thread({ siteId, team, channel, onPosted, admin, timezone }) {
  const [messages, setMessages] = useState(null);
  const [more, setMore] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState("");
  // Files for the next message: uploaded as soon as they're picked.
  const [files, setFiles] = useState([]);
  // Announcements: also email and/or text the team, now or at a set time.
  const [also, setAlso] = useState({ email: false, sms: false, later: false, value: "" });
  const [sentNote, setSentNote] = useState("");
  const pickRef = useRef(null);
  const endRef = useRef(null);
  const older = useRef(false);

  // The newest page; older pages already loaded stay above it.
  const load = useCallback(async () => {
    const page = await api.getChannel(siteId, team.team_id, channel.id);
    setMessages((prev) => {
      if (!prev) return page.messages;
      const ids = new Set(page.messages.map((m) => m.message_id));
      return [...prev.filter((m) => !ids.has(m.message_id) && m.message_id < (page.messages[0]?.message_id || "")), ...page.messages];
    });
    setMore((prev) => (older.current ? prev : page.more));
  }, [siteId, team.team_id, channel.id]);

  useEffect(() => {
    older.current = false;
    setMessages(null);
    setError("");
    load().catch((e) => setError(e.message));
    const id = setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const count = messages?.length || 0;
  useEffect(() => {
    if (!older.current) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count]);

  async function loadOlder() {
    older.current = true;
    const page = await api.getChannel(siteId, team.team_id, channel.id, messages[0].message_id);
    setMessages((prev) => [...page.messages, ...prev]);
    setMore(page.more);
  }

  async function addFiles(list) {
    setError("");
    const picked = [...list].slice(0, MAX_FILES - files.length);
    for (const file of picked) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      setFiles((prev) => [...prev, { key, name: file.name, size: file.size, status: "uploading" }]);
      api.attachMessageFile(siteId, team.team_id, channel.id, file).then(
        (id) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, id, status: "ready" } : f))),
        (err) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: "error", error: err.message } : f)))
      );
    }
  }

  const uploading = files.some((f) => f.status === "uploading");
  const ready = files.filter((f) => f.status === "ready");
  const canSend = !busy && !uploading && (draft.trim() || ready.length > 0);

  async function send(e) {
    e.preventDefault();
    if (!canSend) return;
    setBusy(true);
    setError("");
    try {
      const copy = channel.id === "announcements" && (also.email || also.sms)
        ? { email: also.email, sms: also.sms, send_at: sendAt(also) } : null;
      const { message, outbox } = await api.postMessage(siteId, team.team_id, channel.id, draft.trim(), null, ready.map((f) => f.id), copy);
      older.current = false;
      setMessages((prev) => [...(prev || []), message]);
      setDraft("");
      setFiles([]);
      setAlso({ email: false, sms: false, later: false, value: "" });
      setSentNote(!outbox ? "" : outbox.error ? `Posted, but the email/text wasn't sent: ${outbox.error}` :
        outbox.status === "scheduled" ? `Email/text scheduled for ${whenLabel(outbox.send_at)} (Send email/text lists it).` :
          "Also sent by email/text.");
      onPosted();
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
    } catch (e) {
      setRemoveError(e.message);
    }
  }

  return (
    <article className="player-profile message-thread">
      <div className="players-heading">
        <div>
          <h2>{channel.label}</h2>
          <span className="muted small">
            {team.name} · {WHO_READS[channel.kind === "direct" ? "direct" : channel.id]}
          </span>
        </div>
      </div>
      {team.state === "closed" && (
        <p className="message-closed">
          This team&apos;s season ended {formatDate(team.season_end)}: messages are read-only, and are deleted 90 days after the season ends.
        </p>
      )}
      {admin && !channel.joined && <p className="muted small">You&apos;re reading as a club admin.</p>}
      <div className="message-list" aria-live="polite">
        {more && (
          <button className="btn btn-sm message-older" onClick={() => loadOlder().catch((e) => setError(e.message))}>
            Earlier messages
          </button>
        )}
        {messages === null && !error && <p className="muted small">Loading…</p>}
        {messages?.length === 0 && <p className="muted small">No messages yet.</p>}
        {messages?.map((m) => (
          <div key={m.message_id} className={m.mine ? "message message-mine" : "message"}>
            <div className="message-meta">
              <strong>{m.mine ? "You" : m.author_name}</strong>
              {m.author_role && <span className="pill">{m.author_role}</span>}
              <span className="muted small">{when(m.at)}</span>
              {!m.removed && (m.mine || admin) && (
                <button className="btn btn-ghost btn-sm message-remove" onClick={() => setRemoving(m)} aria-label="Remove message">
                  Remove
                </button>
              )}
            </div>
            {m.removed ? (
              <p className="muted small message-removed">{m.removed_by === "admin" ? "Removed by a club admin." : "Removed by the writer."}</p>
            ) : (
              <>
                {m.body && <p className="message-body">{m.body}</p>}
                {m.attachments?.length > 0 && (
                  <ul className="message-files">
                    {m.attachments.map((a) => (
                      <li key={a.id}>
                        <button
                          className="btn btn-sm"
                          onClick={() => api.downloadMessageFile(siteId, team.team_id, channel.id, m.message_id, a.id).catch((err) => setError(err.message))}
                        >
                          {a.name}
                        </button>
                        <span className="muted small">{fileSize(a.size)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {error && <p className="error-text">{error}</p>}
      {channel.can_post && (
        <form className="message-compose" onSubmit={send}>
          <textarea
            rows={3}
            maxLength={MAX_BODY}
            placeholder={channel.id === "announcements" ? "Write an announcement for the whole team" : "Write a message"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(e);
            }}
          />
          {files.length > 0 && (
            <ul className="message-files message-files-pending">
              {files.map((f) => (
                <li key={f.key} className={f.status === "error" ? "error-text" : ""}>
                  <span>
                    {f.name} <span className="muted small">{f.status === "uploading" ? "Uploading…" : f.status === "error" ? f.error : fileSize(f.size)}</span>
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${f.name}`}
                    onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {channel.id === "announcements" && (
            <div className="message-also">
              <label className="checkbox"><input type="checkbox" checked={also.email} onChange={(e) => setAlso({ ...also, email: e.target.checked })} /> Also email it</label>
              <label className="checkbox"><input type="checkbox" checked={also.sms} onChange={(e) => setAlso({ ...also, sms: e.target.checked })} /> Also text it</label>
              {(also.email || also.sms) && (
                <SendTime later={also.later} value={also.value} sms={also.sms} timezone={timezone}
                  onChange={({ later, value }) => setAlso({ ...also, later, value: value ?? also.value })} />
              )}
            </div>
          )}
          {sentNote && <p className="muted small">{sentNote}</p>}
          <div className="message-compose-bar">
            <span className="message-compose-tools">
              {channel.can_attach && (
                <>
                  <input ref={pickRef} type="file" hidden multiple accept={ATTACH_ACCEPT}
                    onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  <button type="button" className="btn btn-sm" disabled={files.length >= MAX_FILES} onClick={() => pickRef.current?.click()}>
                    Attach file
                  </button>
                </>
              )}
              <span className="muted small">
                {draft.length > MAX_BODY - 200
                  ? `${draft.length} / ${MAX_BODY}`
                  : channel.can_attach
                    ? "PDF, JPEG or PNG up to 10 MB, 5 per message"
                    : "⌘/Ctrl + Enter to send"}
              </span>
            </span>
            <button className="btn btn-primary" disabled={!canSend}>
              {busy ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      )}
      {removing && (
        <ConfirmModal
          title="Remove message"
          confirmLabel="Remove"
          error={removeError}
          message="Its text is removed for everyone. The message's place stays, marked as removed."
          onConfirm={remove}
          onClose={() => setRemoving(null)}
        />
      )}
    </article>
  );
}

export default function Messages({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null); // {teamId, channel}
  const [starting, setStarting] = useState(null);

  const load = useCallback(
    () =>
      api.getMessages(siteId).then(setData, (e) => {
        if (e.status === 404) setData({ teams: [], admin: false });
        else setError(e.message);
      }),
    [siteId]
  );
  useEffect(() => {
    load();
    const id = setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS * 2);
    return () => clearInterval(id);
  }, [load]);

  const teams = data?.teams || [];
  const pick = selected && teams.find((t) => t.team_id === selected.teamId);
  const team = pick || teams[0];
  const channel =
    (pick && team.channels.find((c) => c.id === selected.channel)) ||
    team?.channels.find((c) => c.unread) ||
    team?.channels[0];

  // Opening a channel reads it.
  const open = (teamId, channelId) => {
    setSelected({ teamId, channel: channelId });
    setData((d) => ({
      ...d,
      teams: d.teams.map((t) => (t.team_id !== teamId ? t : { ...t, channels: t.channels.map((c) => (c.id === channelId ? { ...c, unread: 0 } : c)) })),
    }));
  };

  async function startConversation(to, body) {
    const result = await api.postMessage(siteId, starting.team_id, "direct", body, to);
    setStarting(null);
    await load();
    setSelected({ teamId: starting.team_id, channel: result.channel });
  }

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  return (
    <div className="players-page">
      <div className="players-heading">
        <h1>Messages</h1>
      </div>
      <p className="muted">
        Team announcements and conversations, seen here when you sign in (no emails yet). Club admins can read every team&apos;s messages.
      </p>
      {!teams.length ? (
        <p className="muted">
          No teams to message yet. You&apos;ll see your team here once you&apos;re its coach, or a parent or player on it.
        </p>
      ) : (
        <div className="player-layout">
          <aside className="player-directory">
            <div className="player-list message-teams" aria-label="Teams and conversations">
              {teams.map((t) => (
                <section key={t.team_id} className="message-team">
                  <h3>
                    {t.name}
                    {t.division && <span className="muted small"> · {t.division}</span>}
                  </h3>
                  {t.state === "closed" && <span className="pill">Season ended · read-only</span>}
                  {t.channels.map((c) => (
                    <button key={c.id} aria-pressed={team === t && channel?.id === c.id} onClick={() => open(t.team_id, c.id)}>
                      <span className="message-channel">
                        <strong>{c.label}</strong>
                        {c.unread > 0 && <span className="message-unread" aria-label={`${c.unread} unread`}>{c.unread}</span>}
                      </span>
                      {c.last_at > 0 && <span>{when(c.last_at)}</span>}
                    </button>
                  ))}
                  {t.people.length > 0 && t.state === "open" && (
                    <button className="btn btn-sm message-new" onClick={() => setStarting(t)}>+ New message</button>
                  )}
                </section>
              ))}
            </div>
          </aside>
          {team && channel ? (
            <Thread key={`${team.team_id}/${channel.id}`} siteId={siteId} team={team} channel={channel} admin={data.admin} timezone={data.timezone} onPosted={load} />
          ) : (
            <p className="muted">Nothing to read on this team yet.</p>
          )}
        </div>
      )}
      {starting && <NewConversation team={starting} onSend={startConversation} onClose={() => setStarting(null)} />}
    </div>
  );
}
