import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { ConfirmModal, Modal } from "./Modal.jsx";
import { IconButton } from "./Icons.jsx";

// Send email/text (messages Lambda, outbox.py): admins and Club Managers to
// the whole club or any team; a team's coaches and Team Parent to that team.
// Now, or at a set time (a one-minute sweep sends it; edit or cancel until
// then). Who gets it is worked out when it goes out. Emails skip people who
// turned club updates off; texts go only to phones that agreed to them.

const MAX_SUBJECT = 120;
const MAX_BODY = 2000;
const DEFAULT_TZ = "America/Los_Angeles";

// "2026-12-24T18:30" (the browser's time) <-> epoch ms.
const toLocalInput = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).getTime() : NaN);

export function whenLabel(ms) {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Texts before 8am or from 9pm club time still go: this only warns.
export function quietHoursWarning(ms, timezone) {
  if (!Number.isFinite(ms)) return "";
  let hour;
  try {
    hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: timezone || DEFAULT_TZ }).format(new Date(ms)));
  } catch {
    hour = new Date(ms).getHours();
  }
  return hour >= 8 && hour < 21 ? "" : "That's before 8am or after 9pm in the club's time zone: texts may wake people up. They'll still go.";
}

// Now, or a date and time (shared with Messages' "also email/text").
export function SendTime({ later, value, onChange, timezone, sms }) {
  const ms = fromLocalInput(value);
  const warning = sms ? quietHoursWarning(later ? ms : Date.now(), timezone) : "";
  return (
    <div className="field send-time">
      <span>When</span>
      <div className="segmented" role="group" aria-label="When">
        <button type="button" className={later ? "" : "active"} onClick={() => onChange({ later: false })}>Send now</button>
        <button type="button" className={later ? "active" : ""}
          onClick={() => onChange({ later: true, value: value || toLocalInput(Date.now() + 3600 * 1000) })}>
          Schedule
        </button>
      </div>
      {later && (
        <input type="datetime-local" aria-label="Send at" value={value} min={toLocalInput(Date.now())}
          onChange={(e) => onChange({ later: true, value: e.target.value })} />
      )}
      {later && <span className="muted small">Your device's time. It goes out within a minute of it.</span>}
      {warning && <span className="warn-text small">{warning}</span>}
    </div>
  );
}

export const sendAt = (when) => (when.later ? fromLocalInput(when.value) : null);

function Composer({ siteId, data, row, onSaved, onClose }) {
  const [values, setValues] = useState(() => ({
    team_id: row ? row.team_id : data.club ? "" : data.teams[0]?.team_id || "",
    groups: row ? row.groups : ["parents"],
    email: row ? row.channels.includes("email") : true,
    sms: row ? row.channels.includes("sms") : false,
    subject: row?.subject || "",
    body: row?.body || "",
    text: row?.text || "",
    later: !!row,
    when: row ? toLocalInput(row.send_at) : "",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const groupKeys = values.team_id ? data.team_groups : Object.keys(data.groups);
  const smsLength = (values.text || values.body.split(/\s+/).join(" ").trim()).length;

  async function save() {
    setBusy(true);
    setError("");
    const body = {
      team_id: values.team_id,
      groups: values.groups.filter((g) => groupKeys.includes(g)),
      channels: [values.email && "email", values.sms && "sms"].filter(Boolean),
      subject: values.subject,
      body: values.body,
      text: values.sms ? values.text : "",
      send_at: sendAt({ later: values.later, value: values.when }),
    };
    if (values.later && !Number.isFinite(body.send_at)) {
      setBusy(false);
      setError("Pick a date and time.");
      return;
    }
    try {
      onSaved(row ? await api.updateOutbox(siteId, row.outbox_id, body) : await api.sendOutbox(siteId, body));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={row ? "Edit scheduled message" : "Send email or text"}
      onClose={onClose}
      wide
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Sending…" : values.later ? "Schedule" : "Send now"}
          </button>
        </>
      }
    >
      <div className="field-grid">
        <label className="field half">
          <span>To</span>
          <select value={values.team_id} onChange={(e) => set({ team_id: e.target.value })}>
            {data.club && <option value="">Whole club</option>}
            {data.teams.map((t) => <option key={t.team_id} value={t.team_id}>{t.name}</option>)}
          </select>
        </label>
        <div className="field half">
          <span>Who</span>
          <div className="chips">
            {groupKeys.map((g) => (
              <button key={g} type="button" className={`chip${values.groups.includes(g) ? " on" : ""}`} aria-pressed={values.groups.includes(g)}
                onClick={() => set({ groups: values.groups.includes(g) ? values.groups.filter((x) => x !== g) : [...values.groups, g] })}>
                {data.groups[g]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="field">
        <span>Send as</span>
        <div className="send-channels">
          <label className="checkbox"><input type="checkbox" checked={values.email} onChange={(e) => set({ email: e.target.checked })} /> Email</label>
          <label className="checkbox"><input type="checkbox" checked={values.sms} onChange={(e) => set({ sms: e.target.checked })} /> Text message</label>
        </div>
      </div>
      {values.email && (
        <label className="field">
          <span>Subject</span>
          <input value={values.subject} maxLength={MAX_SUBJECT} onChange={(e) => set({ subject: e.target.value })} />
        </label>
      )}
      <label className="field">
        <span>Message</span>
        <textarea rows={7} maxLength={MAX_BODY} value={values.body} onChange={(e) => set({ body: e.target.value })} />
      </label>
      {values.sms && (
        <label className="field">
          <span>Text version <span className="muted small">(optional; blank = the message · {smsLength}/{data.max_text})</span></span>
          <textarea rows={2} maxLength={data.max_text} value={values.text} onChange={(e) => set({ text: e.target.value })} />
          <span className="muted small">Texts start with the club's name and end "Reply STOP to opt out". Only phones that agreed to texts get them.</span>
        </label>
      )}
      <SendTime later={values.later} value={values.when} sms={values.sms} timezone={data.timezone}
        onChange={({ later, value }) => set({ later, when: value ?? values.when })} />
      {values.email && <p className="muted small">Emails skip people who turned club updates off, and include an unsubscribe link.</p>}
    </Modal>
  );
}

function results(row) {
  const r = row.results || {};
  const parts = [];
  if (row.channels.includes("email")) parts.push(`${r.emails || 0} email${r.emails === 1 ? "" : "s"}`);
  if (row.channels.includes("sms")) parts.push(`${r.texts || 0} text${r.texts === 1 ? "" : "s"}`);
  const skipped = Object.values(r.skipped || {}).reduce((a, b) => a + b, 0);
  if (skipped) parts.push(`${skipped} phone${skipped === 1 ? "" : "s"} skipped (no consent or STOP)`);
  return parts.join(" · ");
}

const STATUS = { scheduled: "Scheduled", sending: "Sending", sent: "Sent", canceled: "Canceled", failed: "Failed" };

// Saved lists (admins, Club Managers): chosen families and staff to send to
// by name; plus "Families who owe" and "overdue" from Billing.
function ListsModal({ siteId, data, onSaved, onClose }) {
  const [lists, setLists] = useState(() => (data.lists || []).map((l) => ({ ...l })));
  const [open, setOpen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (i, patch) => setLists((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const toggle = (i, key, value) => {
    const current = lists[i][key] || [];
    update(i, { [key]: current.includes(value) ? current.filter((x) => x !== value) : [...current, value] });
  };
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api.saveSendLists(siteId, lists);
      onSaved();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  const list = lists[open];
  return (
    <Modal title="Lists" onClose={onClose} wide
      footer={
        <>
          {error && <span className="error-text">{error}</span>}
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save lists"}</button>
        </>
      }>
      <p className="muted small">Lists show as groups when sending to the whole club. Families who owe and families overdue come from Billing on their own.</p>
      <div className="segmented">
        {lists.map((l, i) => (
          <button key={l.list_id || i} type="button" className={open === i ? "active" : ""} onClick={() => setOpen(i)}>{l.name || "New list"}</button>
        ))}
        <button type="button" onClick={() => { setLists((ls) => [...ls, { name: "", family_ids: [], staff_emails: [] }]); setOpen(lists.length); }}>+ List</button>
      </div>
      {list && (
        <div className="send-list-edit">
          <label className="field"><span>Name</span><input value={list.name} maxLength={60} onChange={(e) => update(open, { name: e.target.value })} /></label>
          <h3>Families</h3>
          <div className="chip-grid">
            {data.families.map((f) => (
              <button key={f.family_id} type="button" className={`chip${list.family_ids.includes(f.family_id) ? " on" : ""}`}
                onClick={() => toggle(open, "family_ids", f.family_id)}>{f.name}</button>
            ))}
          </div>
          <h3>Staff</h3>
          <div className="chip-grid">
            {data.staff.map((s) => (
              <button key={s.email} type="button" className={`chip${list.staff_emails.includes(s.email) ? " on" : ""}`}
                onClick={() => toggle(open, "staff_emails", s.email)}>{s.name}</button>
            ))}
          </div>
          <IconButton icon="trash" label="Delete list" className="danger outline" onClick={() => { setLists((ls) => ls.filter((_, j) => j !== open)); setOpen(0); }} />
        </div>
      )}
    </Modal>
  );
}

export default function SendMessage({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // { row | null }
  const [canceling, setCanceling] = useState(null);
  const [cancelError, setCancelError] = useState("");
  const [notice, setNotice] = useState("");
  const [lists, setLists] = useState(false);

  const load = useCallback(() => api.getOutbox(siteId).then(setData, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div className="empty-state"><p>{error === "not found" ? "You can send to the teams you coach or are Team Parent for." : error}</p></div>;
  if (!data) return <p className="muted">Loading…</p>;

  const put = (row) => setData((d) => ({ ...d, rows: [row, ...d.rows.filter((r) => r.outbox_id !== row.outbox_id)] }));

  async function cancel() {
    setCancelError("");
    try {
      put(await api.cancelOutbox(siteId, canceling.outbox_id));
      setCanceling(null);
    } catch (e) {
      setCancelError(e.message);
    }
  }

  const scheduled = data.rows.filter((r) => r.status === "scheduled").sort((a, b) => a.send_at - b.send_at);
  const done = data.rows.filter((r) => r.status !== "scheduled");
  const card = (row) => (
    <article key={row.outbox_id} className="family-card send-card">
      <div className="players-heading">
        <div>
          <h3>{row.subject || row.body.slice(0, 60)}</h3>
          <p className="muted small">
            {row.audience} · {row.channels.map((c) => (c === "sms" ? "Text" : "Email")).join(" + ")}
            {row.source === "announcement" && " · from an Announcement"}
            {row.created_by_name && ` · by ${row.created_by_name}`}
          </p>
        </div>
        <span className={`pill${row.status === "scheduled" ? " pill-warn" : row.status === "sent" ? " pill-live" : ""}`}>{STATUS[row.status] || row.status}</span>
      </div>
      <p className="send-body">{row.body}</p>
      <p className="muted small">
        {row.status === "scheduled" ? `Goes out ${whenLabel(row.send_at)}` : row.sent_at ? `Sent ${whenLabel(row.sent_at)} · ${results(row)}` :
          row.canceled_at ? `Canceled ${whenLabel(row.canceled_at)}` : ""}
      </p>
      {row.warning && <p className="warn-text small">{row.warning}</p>}
      {row.status === "scheduled" && (
        <div className="heading-actions">
          <IconButton icon="edit" label="Edit message" className="outline" onClick={() => setEditing({ row })} />
          <button className="btn btn-sm btn-ghost" onClick={() => { setCancelError(""); setCanceling(row); }}>Cancel sending</button>
        </div>
      )}
    </article>
  );

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Send email/text</h1>
          <p className="muted">
            {data.club ? "Email or text the whole club or a team" : "Email or text your team"}, now or at a set time. Who gets it is worked out when it goes out.
          </p>
        </div>
        <div className="heading-actions">
          {data.club && <button className="btn" onClick={() => setLists(true)}>Lists</button>}
          <button className="btn btn-primary" onClick={() => { setNotice(""); setEditing({ row: null }); }}>+ New message</button>
        </div>
      </div>
      {notice && <p className="muted">{notice}</p>}
      <h2>Scheduled</h2>
      {scheduled.length ? <div className="family-cards">{scheduled.map(card)}</div> : <p className="muted">Nothing scheduled.</p>}
      <h2>Sent and canceled</h2>
      {done.length ? <div className="family-cards">{done.map(card)}</div> : <p className="muted">Nothing sent yet.</p>}
      {lists && <ListsModal siteId={siteId} data={data} onClose={() => setLists(false)} onSaved={() => { setLists(false); load(); }} />}
      {editing && (
        <Composer siteId={siteId} data={data} row={editing.row} onClose={() => setEditing(null)}
          onSaved={(row) => {
            put(row);
            setEditing(null);
            setNotice(row.status === "sent" ? `Sent: ${results(row)}.` : `Scheduled for ${whenLabel(row.send_at)}.`);
          }} />
      )}
      {canceling && (
        <ConfirmModal title="Cancel sending" confirmLabel="Cancel sending" error={cancelError}
          message="This message won't go out. It stays listed as canceled."
          onConfirm={cancel} onClose={() => setCanceling(null)} />
      )}
    </div>
  );
}
