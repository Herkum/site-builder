import { useState } from "react";
import { EMAIL_ONLY_NOTE, MAX_BODY, MAX_SUBJECT, PACIFIC, TEAM_GROUPS, api, wayOut, withSubject } from "../common.js";
import { ConfirmModal, DateCell, IconButton, InfoTip, Modal, NoteIcon, TipLabel } from "./ui.js";

// Announcements, inside Messages (messages Lambda, outbox.py): admins and
// Club Managers to the whole club or any team; a team's coaches and Team
// Parent to that team. Now, or at a set time (a one-minute sweep sends it;
// edit or cancel until then). Who gets it is worked out when it goes out, and
// each person gets it the way they chose (ContactPreferences.jsx).

// "2026-12-24T18:30" (the browser's time) <-> epoch ms.
const toLocalInput = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).getTime() : Number.NaN);

export function whenLabel(ms) {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Texts before 8am or from 9pm club time still go: this only warns.
export function quietHoursWarning(ms, timezone) {
  if (!Number.isFinite(ms)) return "";
  let hour;
  try {
    hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: timezone || PACIFIC }).format(new Date(ms)));
  } catch {
    hour = new Date(ms).getHours();
  }
  return hour >= 8 && hour < 21 ? "" : "That's before 8am or after 9pm in the club's time zone: texts may wake people up. They'll still go.";
}

// Now, or a date and time.
function SendTime({ later, value, onChange, timezone }) {
  const ms = fromLocalInput(value);
  const warning = quietHoursWarning(later ? ms : Date.now(), timezone);
  return (
    <div className="field send-time">
      <span>When</span>
      {/* biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout */}
      <div className="segmented" role="group" aria-label="When">
        <button type="button" className={later ? "" : "active"} onClick={() => onChange({ later: false })}>Send now</button>
        <button type="button" className={later ? "active" : ""}
          onClick={() => onChange({ later: true, value: value || toLocalInput(Date.now() + 3600 * 1000) })}>
          Schedule
        </button>
      </div>
      {later ? <input type="datetime-local" aria-label="Send at" value={value} min={toLocalInput(Date.now())}
          onChange={(e) => onChange({ later: true, value: e.target.value })} /> : null}
      {later ? <span className="muted small">Your device's time. It goes out within a minute of it.</span> : null}
      {warning && <span className="warn-text small">{warning}</span>}
    </div>
  );
}

const sendAt = (when) => (when.later ? fromLocalInput(when.value) : null);

export function Composer({ siteId, data, row, onSaved, onClose }) {
  const [values, setValues] = useState(() => ({
    team_id: row ? row.team_id : data.club ? "" : data.teams[0]?.team_id || "",
    groups: row ? row.groups : data.club ? ["parents"] : TEAM_GROUPS,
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

  async function save() {
    setBusy(true);
    setError("");
    const body = {
      team_id: values.team_id,
      groups: values.groups.filter((g) => groupKeys.includes(g)),
      subject: values.subject,
      body: values.body,
      ...wayOut(data.by_preference, values.body, values.text.trim(), row, values.later),
      send_at: sendAt({ later: values.later, value: values.when }),
    };
    if (values.later && !Number.isFinite(body.send_at)) {
      setBusy(false);
      setError("Pick a date and time.");
      return;
    }
    try {
      // An older backend shows a team's announcement in the app only when it's
      // posted there; its emails can wait for the time.
      if (!row && !data.by_preference && values.team_id && TEAM_GROUPS.every((g) => body.groups.includes(g))) {
        const { outbox } = await api.postMessage(siteId, values.team_id, "announcements", withSubject(false, values.subject.trim(), values.body.trim()).body, null, [],
          { also: { email: true, sms: !values.later, text: body.text, send_at: body.send_at } });
        if (outbox?.error) throw new Error(`Posted to the team, but no emails or texts went out: ${outbox.error}`);
        onSaved(outbox);
        return;
      }
      onSaved(row ? await api.updateOutbox(siteId, row.outbox_id, body) : await api.sendOutbox(siteId, body));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={row ? "Edit announcement" : "New announcement"}
      onClose={onClose}
      wide
      footer={
        <>
          {error ? <span className="error-text">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Sending…" : values.later ? "Schedule" : "Send now"}
          </button>
        </>
      }
    >
      <div className="field-grid">
        <label className="field half">
          <span>To</span>
          <select value={values.team_id} onChange={(e) => set({ team_id: e.target.value, groups: e.target.value ? TEAM_GROUPS : ["parents"] })}>
            {data.club ? <option value="">Whole club</option> : null}
            {data.teams.map((t) => <option key={t.team_id} value={t.team_id}>{t.name}</option>)}
          </select>
        </label>
        <div className="field half">
          <span className="label-with-tip">Who <InfoTip>Each person gets it the way they chose: by email, by text, or only in Messages.</InfoTip></span>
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
      <label className="field">
        <span>Subject</span>
        <input value={values.subject} maxLength={MAX_SUBJECT} onChange={(e) => set({ subject: e.target.value })} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea rows={7} maxLength={MAX_BODY} value={values.body} onChange={(e) => set({ body: e.target.value })} />
      </label>
      <label className="field">
        <TipLabel hint="Optional, for the people who get texts. Left blank, they get the message, or its start if it's long. Texts begin with the club's name and end with how to stop them.">
          Short version for texts
        </TipLabel>
        <textarea rows={2} maxLength={data.max_text} value={values.text} onChange={(e) => set({ text: e.target.value })} />
      </label>
      <SendTime later={values.later} value={values.when} timezone={data.timezone}
        onChange={({ later, value }) => set({ later, when: value ?? values.when })} />
      {values.later && !data.by_preference && <p className="muted small">{EMAIL_ONLY_NOTE}</p>}
    </Modal>
  );
}

export function results(row) {
  const r = row.results || {};
  const parts = [];
  if (r.people) parts.push(`${r.people} in Messages`);
  if (row.channels.includes("email")) parts.push(`${r.emails || 0} email${r.emails === 1 ? "" : "s"}`);
  if (row.channels.includes("sms")) parts.push(`${r.texts || 0} text${r.texts === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

// Why some phones got no text: "3 hasn't agreed to texts".
const skippedPhones = (row) => Object.entries(row.results?.skipped || {}).map(([why, n]) => `${n}: ${why}`).join("\n");

const STATUS = { scheduled: "Scheduled", sending: "Sending", sent: "Sent", canceled: "Canceled", failed: "Failed" };

// Saved lists (admins, Club Managers): chosen families and staff to send to
// by name; plus "Families who owe" and "overdue" from Billing.
export function ListsModal({ siteId, data, onSaved, onClose }) {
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
          {error ? <span className="error-text">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save lists"}</button>
        </>
      }>
      <p className="muted small">Lists show as groups when sending to the whole club. Families who owe and families overdue come from Billing on their own.</p>
      <div className="segmented">
        {lists.map((l, i) => (
          <button key={l.list_id || i} type="button" className={open === i ? "active" : ""} onClick={() => setOpen(i)}>{l.name || "New list"}</button>
        ))}
        <button type="button" onClick={() => { setLists((ls) => [...ls, { name: "", family_ids: [], staff_emails: [] }]); setOpen(lists.length); }}>+ List</button>
      </div>
      {list ? <div className="send-list-edit">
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
        </div> : null}
    </Modal>
  );
}

const dayOf = (ms) => toLocalInput(ms).slice(0, 10);
const timeOf = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const rowTime = (row) => (row.status === "scheduled" ? row.send_at : row.sent_at || row.canceled_at || row.send_at);

// One announcement: when, subject, to whom, by whom, and what it reached
// (or, while waiting, Edit and Cancel).
function AnnouncementRow({ row, waiting, setReading, onEdit, onCancel }) {
  return (
    <tr className={row.status === "canceled" ? "past" : ""}>
      <td><DateCell date={dayOf(rowTime(row))} /></td>
      <td><span className="one-line">{timeOf(rowTime(row))}</span></td>
      <td className="home-table-lead">
        <span className="game-name">
          <button type="button" className="link-button" onClick={() => setReading(row)}>{row.subject || row.body.slice(0, 60)}</button>
          <NoteIcon text={row.body} />
          {!waiting && row.status !== "sent" ? <span className={`pill${row.status === "failed" ? " pill-warn" : ""}`}>{STATUS[row.status] || row.status}</span> : null}
        </span>
        {row.warning ? <span className="warn-text small">{row.warning}</span> : null}
      </td>
      <td>{row.audience}</td>
      <td>{row.created_by_name || "—"}</td>
      {!waiting && (
        <>
          <td>{row.results?.people ?? "—"}</td>
          <td>{row.results && row.channels.includes("email") ? row.results.emails : "—"}</td>
          <td>
            {row.results && row.channels.includes("sms") ? row.results.texts : "—"}
            {skippedPhones(row) ? <> <InfoTip>{`No text for ${skippedPhones(row)}.`}</InfoTip></> : null}
          </td>
        </>
      )}
      {waiting ? <td className="home-table-actions">
          <div className="home-list-actions">
            <IconButton icon="edit" label="Edit" onClick={() => onEdit(row)} />
            <IconButton icon="trash" label="Cancel sending" className="danger" onClick={() => onCancel(row)} />
          </div>
        </td> : null}
    </tr>
  );
}

// Messages › Announcements. `rows` from getOutbox; `onEdit(row)` opens
// the composer, `onChanged(row)` takes a canceled one.
export function Announcements({ siteId, data, onEdit, onChanged }) {
  const [canceling, setCanceling] = useState(null);
  const [cancelError, setCancelError] = useState("");
  const [reading, setReading] = useState(null);

  async function cancel() {
    setCancelError("");
    try {
      onChanged(await api.cancelOutbox(siteId, canceling.outbox_id));
      setCanceling(null);
    } catch (e) {
      setCancelError(e.message);
    }
  }

  const scheduled = data.rows.filter((r) => r.status === "scheduled").sort((a, b) => a.send_at - b.send_at);
  const done = data.rows.filter((r) => r.status !== "scheduled");
  const table = (rows, waiting) => (
    <table className="home-table home-table-compact">
      <thead>
        <tr>
          <th>Date</th><th>Time</th><th>Announcement</th><th>To</th><th>From</th>
          {!waiting && (
            <>
              <th><TipLabel hint="People who sign in and have it in Messages.">In Messages</TipLabel></th>
              <th>Emails</th>
              <th>Texts</th>
            </>
          )}
          {waiting ? <th aria-label="Actions" /> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <AnnouncementRow key={row.outbox_id} row={row} waiting={waiting} setReading={setReading} onEdit={onEdit} onCancel={(r) => { setCancelError(""); setCanceling(r); }} />
        ))}
      </tbody>
    </table>
  );

  return (
    <>
      <section className="home-needs home-list">
        <header><h2>Scheduled</h2></header>
        {scheduled.length ? table(scheduled, true) : <p className="muted">Nothing scheduled.</p>}
      </section>
      <section className="home-needs home-list">
        <header><h2>Sent</h2></header>
        {done.length ? table(done, false) : <p className="muted">Nothing sent yet.</p>}
      </section>
      {reading ? <Modal title={reading.subject || "Announcement"} onClose={() => setReading(null)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setReading(null)}>Close</button>}>
          <p className="muted">
            {reading.audience}
            {reading.created_by_name ? ` · from ${reading.created_by_name}` : null}
            {` · ${reading.status === "scheduled" ? "goes out" : (STATUS[reading.status] || reading.status).toLowerCase()} ${whenLabel(rowTime(reading))}`}
          </p>
          <p className="send-body">{reading.body}</p>
          {reading.text ? <p className="send-body"><strong>For texts:</strong> {reading.text}</p> : null}
          {reading.status === "sent" && <p className="muted">{results(reading)}</p>}
        </Modal> : null}
      {canceling ? <ConfirmModal title="Cancel sending" confirmLabel="Cancel sending" error={cancelError}
          message="This announcement won't go out. It stays listed as canceled."
          onConfirm={cancel} onClose={() => setCanceling(null)} /> : null}
    </>
  );
}
