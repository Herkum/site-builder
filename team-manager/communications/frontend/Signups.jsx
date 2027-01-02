// COPY of frontend/src/components/Signups.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import { MAX_NEEDED, MAX_SLOTS, api, clubRow, formatDate, localDate, localRow, teamLabel, timeRange, todayIso } from "../../../frontend/src/common.js";
import { BandTabs, ConfirmModal, DateCell, Icon, IconButton, Modal, NoteIcon, RecordSection, WithTooltip, some, usePages } from "../../../frontend/src/components/ui.js";

const TIME_RE = /^[0-2][0-9]:[0-5][0-9]$/;
const FORMULA_START_RE = /^[=+\-@\t\r]/;

// Volunteer sign-ups (the signups Lambda decides who may do what). A sheet
// may be club-wide (team_id "": admins post, any parent volunteers) and may
// be for a game or event (game_id; picking one fills date, time, place).
// Volunteers get a confirmation and a reminder the day before by email. Team
// Parents (their teams) and admins (every team) post a sign-up: date, time,
// place, and what's needed with how many; parents of the team take a spot
// or give it up; its coaches see them. Shared by Editor (admins) and FamilyPortal (parents), so
// it does its own GET.

// In the browser's zone (format.js), like every time in the app.
const START = "start_time";
const END = "end_time";
function sheetTime(sheet) {
  if (sheet.start_time) return timeRange(sheet, START, END);
  return sheet.end_time ? `Until ${timeRange({ date: sheet.date, start_time: sheet.end_time }, START)}` : "";
}
const sheetDate = (sheet) => localDate(sheet, START);

function place(sheet, locations) {
  const saved = locations.find((l) => l.location_id === sheet.location_id);
  return saved ? { name: saved.name, address: saved.address } : { name: sheet.location, address: "" };
}

// The form's values: the sheet's, or a new one for the first team.
function sheetValues(sheet, managed) {
  if (sheet) return { ...sheet, slots: sheet.slots.map((x) => ({ slot_id: x.slot_id, task: x.task, needed: x.needed, filled: x.filled })) };
  return {
    team_id: (managed.find((t) => t.team_id) || managed[0])?.team_id || "",
    title: "",
    date: todayIso(),
    start_time: "",
    end_time: "",
    location_id: "",
    location: "",
    notes: "",
    game_id: "",
    slots: [{ task: "", needed: 1, filled: 0 }],
  };
}

// What saving sends, with the times in the club's zone.
function sheetBody(values, sheet) {
  const when = clubRow({ date: values.date, start_time: values.start_time, end_time: values.end_time, zoned: values.zoned }, START, END);
  return {
    team_id: values.team_id,
    title: values.title,
    date: when.date,
    start_time: when.start_time,
    end_time: when.end_time,
    location_id: values.location_id,
    location: values.location_id ? "" : values.location,
    game_id: values.game_id || "",
    notes: values.notes,
    slots: values.slots.map(({ slot_id, task, needed }) => ({ ...(slot_id ? { slot_id } : {}), task, needed: Number(needed) })),
    ...(sheet ? { revision: sheet.revision } : {}),
  };
}

function SheetEditor({ siteId, data, sheet, onSaved, onClose, onConflict }) {
  const managed = data.teams.filter((t) => t.can_manage);
  // Times in the browser's zone while editing; saved in the club's (clubRow).
  const [values, setValues] = useState(() => localRow(sheetValues(sheet, managed), START, END));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const setSlot = (i, patch) => set({ slots: values.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const sortedLocations = [...data.locations].sort((a, b) => a.name.localeCompare(b.name));
  // The team's upcoming games and events, plus club-wide events.
  const games = (data.games || []).filter((g) => g.team_id === values.team_id || g.team_id === "");
  function pickGame(gameId) {
    const game = games.find((g) => g.game_id === gameId);
    if (!game) {
      set({ game_id: "" });
      return;
    }
    const when = localRow(game); // saved in the club's zone, like the sheet
    set({ game_id: gameId, date: when.date, ...(TIME_RE.test(when.time || "") ? { start_time: when.time } : {}),
      title: values.title || game.label });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = sheetBody(values, sheet);
      onSaved(await api.saveSignup(siteId, sheet?.sheet_id, body));
    } catch (e) {
      setBusy(false);
      if (e.status === 409 && sheet) {
        // Someone changed it meanwhile (a parent took a spot): reload the
        // list, so reopening Edit starts from the current sign-up.
        onConflict();
        setError("Someone changed this sign-up meanwhile. It has been reloaded: close and open Edit again.");
      } else {
        setError(e.message);
      }
    }
  }

  return (
    <Modal
      title={sheet ? "Edit sign-up" : "New sign-up"}
      onClose={onClose}
      busy={busy}
      wide
      footer={
        <>
          {error ? <span className="error-text">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="field-grid">
        <label className="field half">
          <span>Team</span>
          <select value={values.team_id} disabled={!!sheet?.slots?.some((s) => s.volunteers?.length)}
            title={sheet?.slots?.some((s) => s.volunteers?.length) ? "People have signed up, so the team can't change." : undefined}
            onChange={(e) => {
              const team_id = e.target.value;
              // A game of the old team can't stay linked.
              const keeps = (data.games || []).some((g) => g.game_id === values.game_id && (g.team_id === team_id || g.team_id === ""));
              set({ team_id, ...(keeps ? {} : { game_id: "" }) });
            }}>
            {managed.map((t) => (
              <option key={t.team_id || "club"} value={t.team_id}>{teamLabel(t)}</option>
            ))}
          </select>
        </label>
        <label className="field half">
          <span>Title</span>
          <input value={values.title} maxLength={100} placeholder="e.g. Home game vs Eagles" onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="field">
          <span>For a game or event <span className="muted small">(optional)</span></span>
          <select value={values.game_id || ""} onChange={(e) => pickGame(e.target.value)}>
            <option value="">Not tied to one</option>
            {games.map((g) => (
              <option key={g.game_id} value={g.game_id}>{[formatDate(localDate(g)), g.time ? timeRange(g) : "", g.label].filter(Boolean).join(" · ")}</option>
            ))}
            {values.game_id && !games.some((g) => g.game_id === values.game_id) && <option value={values.game_id}>{sheet?.game?.label || "Linked game"}</option>}
          </select>
        </label>
        <label className="field half">
          <span>Date</span>
          <input type="date" value={values.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <div className="field half">
          <span>Time</span>
          <div className="signup-times">
            <input type="time" aria-label="Start time" value={values.start_time} onChange={(e) => set({ start_time: e.target.value })} />
            <span className="muted">to</span>
            <input type="time" aria-label="End time" value={values.end_time} onChange={(e) => set({ end_time: e.target.value })} />
          </div>
        </div>
        <label className="field half">
          <span>Location</span>
          <select value={values.location_id} onChange={(e) => set({ location_id: e.target.value })}>
            <option value="">Somewhere else (type it)</option>
            {sortedLocations.map((l) => (
              <option key={l.location_id} value={l.location_id}>{l.name}</option>
            ))}
          </select>
        </label>
        {!values.location_id && (
          <label className="field half">
            <span>Where</span>
            <input value={values.location} maxLength={200} placeholder="e.g. Snack bar, Lincoln Park" onChange={(e) => set({ location: e.target.value })} />
          </label>
        )}
      </div>
      <div className="field">
        <span>What volunteers are needed for</span>
        <div className="signup-slot-rows">
          {values.slots.map((slot, i) => (
            <div key={slot.slot_id || i} className="signup-slot-row">
              <input
                value={slot.task}
                maxLength={100}
                aria-label="Volunteering for"
                placeholder="e.g. Snacks, Scorebook, Clock"
                onChange={(e) => setSlot(i, { task: e.target.value })}
              />
              <input
                type="number"
                min={Math.max(1, slot.filled || 0)}
                max={MAX_NEEDED}
                aria-label="How many volunteers"
                value={slot.needed}
                onChange={(e) => setSlot(i, { needed: e.target.value })}
              />
              <span className="muted small">{slot.filled ? `${slot.filled} signed up` : "people"}</span>
              <IconButton
                icon="trash"
                label="Remove"
                className="danger outline"
                disabled={values.slots.length === 1 || slot.filled > 0}
                title={slot.filled > 0 ? "Remove its volunteers first" : undefined}
                onClick={() => set({ slots: values.slots.filter((_, j) => j !== i) })}
              />
            </div>
          ))}
        </div>
        <div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={values.slots.length >= MAX_SLOTS}
            onClick={() => set({ slots: [...values.slots, { task: "", needed: 1, filled: 0 }] })}
          >
            + Add another
          </button>
        </div>
      </div>
      <label className="field">
        <span>Notes (optional)</span>
        <textarea rows={3} maxLength={2000} value={values.notes} onChange={(e) => set({ notes: e.target.value })} />
      </label>
    </Modal>
  );
}

// Who's helping, as a spreadsheet (names only: emails stay private).
function csvHref(sheet) {
  // A cell starting with = + - @ (or tab / CR) would run as a formula in a
  // spreadsheet; family names are typed by parents, so prefix those with '.
  const cell = (v) => {
    const text = String(v ?? "");
    return `"${(FORMULA_START_RE.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  const rows = [["Sign-up", "Date", "Time", "Task", "Volunteer"]];
  for (const slot of sheet.slots) {
    const names = slot.volunteers.length ? slot.volunteers.map((v) => v.name) : ["(open)"];
    for (const name of names) rows.push([sheet.title, sheetDate(sheet), sheetTime(sheet), slot.task, name]);
  }
  return `data:text/csv;charset=utf-8,${encodeURIComponent(rows.map((r) => r.map(cell).join(",")).join("\n"))}`;
}

function MessageVolunteers({ siteId, sheet, onClose }) {
  const [subject, setSubject] = useState(`About ${sheet.title}`);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  async function send() {
    setBusy(true);
    setError("");
    try {
      const { sent, volunteers } = await api.messageVolunteers(siteId, sheet.sheet_id, { subject, body });
      setDone(`Sent to ${sent} of ${volunteers} volunteer${volunteers === 1 ? "" : "s"}${sent < volunteers ? " (others turned club emails off)" : ""}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Message volunteers" onClose={onClose}
      footer={
        <>
          {error ? <span className="error-text">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>{done ? "Close" : "Cancel"}</button>
          {!done && <button type="button" className="btn btn-primary" disabled={busy || !body.trim()} onClick={send}>{busy ? "Sending…" : "Send email"}</button>}
        </>
      }>
      {done ? <p>{done}</p> : (
        <>
          <label className="field"><span>Subject</span><input value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} /></label>
          <label className="field"><span>Message</span><textarea rows={6} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
          <p className="muted small">Emailed to everyone signed up for {sheet.title}.</p>
        </>
      )}
    </Modal>
  );
}

const openSpots = (sheet) => sheet.slots.reduce((n, slot) => n + Math.max(0, slot.needed - slot.filled), 0);
const mySpots = (sheet) => sheet.slots.filter((slot) => slot.mine).map((slot) => slot.task);
const canHelp = (sheet) => sheet.slots.some((slot) => slot.can_sign_up);

function Place({ sheet, locations }) {
  const where = place(sheet, locations);
  if (!where.name) return "—";
  if (!where.address) return <span className="clip">{where.name}</span>;
  return (
    <a className="clip" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where.address)}`} target="_blank" rel="noreferrer">
      {where.name}
    </a>
  );
}

// One sign-up: what's needed, who's helping, and taking or giving up a spot.
function SheetModal({ siteId, sheet, team, locations, onChange, onClose }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function act(slotId, joining, person) {
    setBusy(slotId + (person || ""));
    setError("");
    try {
      onChange(await api.volunteer(siteId, sheet.sheet_id, slotId, joining, person));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Modal title={sheet.title} onClose={onClose}
      footer={
        <>
          {error ? <span className="modal-footer-error">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </>
      }>
      <p className="muted">
        {[team ? teamLabel(team) : "", sheet.game?.label && `For: ${sheet.game.label}`, formatDate(sheetDate(sheet)), sheetTime(sheet)].filter(Boolean).join(" · ")}
        {place(sheet, locations).name ? <> · <Place sheet={sheet} locations={locations} /></> : null}
      </p>
      {sheet.notes ? <p className="signup-notes">{sheet.notes}</p> : null}
      <ul className="signup-slots">
        {sheet.slots.map((slot) => {
          const open = slot.needed - slot.filled;
          return (
            <li key={slot.slot_id} className="signup-slot">
              <div className="signup-slot-main">
                <strong>{slot.task}</strong>
                <span className={open > 0 ? "pill pill-warn" : "pill pill-live"}>{open > 0 ? `${open} of ${slot.needed} open` : "Full"}</span>
                <span className="signup-slot-action">
                  {slot.mine && !sheet.past && (
                    <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act(slot.slot_id, false)}>{busy === slot.slot_id ? "…" : "I can't make it"}</button>
                  )}
                  {slot.can_sign_up ? <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => act(slot.slot_id, true)}>{busy === slot.slot_id ? "…" : "I'll do it"}</button> : null}
                </span>
              </div>
              {slot.volunteers.length > 0 && (
                <div className="signup-volunteers">
                  {slot.volunteers.map((v) => (
                    <span key={v.id} className="signup-volunteer">
                      {v.mine ? `${v.name} (you)` : v.name}
                      {sheet.can_manage && !v.mine && (
                        <button type="button" className="signup-volunteer-remove" aria-label={`Remove ${v.name}`} disabled={!!busy} onClick={() => act(slot.slot_id, false, v.id)}>
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

export default function Signups({ site }) {
  const siteId = site.site_id;
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // { sheet | null }
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [messaging, setMessaging] = useState(null);
  const [teamFilter, setTeamFilter] = useState("");
  const [view, setView] = useState("upcoming");
  const [openId, setOpenId] = useState("");

  const load = useCallback(() => api.getSignups(siteId).then(setData, (e) => setError(e.message)), [siteId]);
  useEffect(() => {
    load();
  }, [load]);

  // "" is the club-wide "team", so the filter calls it "club".
  const order = (a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time);
  const shown = (data?.sheets || []).filter((s) => !teamFilter || (s.team_id || "club") === teamFilter);
  const upcoming = shown.filter((s) => !s.past).sort(order);
  const past = shown.filter((s) => s.past).sort((a, b) => order(b, a));
  const [rows, pager] = usePages(view === "past" ? past : upcoming, `${view}|${teamFilter}`);

  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!data) return <p className="muted">Loading…</p>;

  const replace = (sheet) => setData((d) => ({ ...d, sheets: [...d.sheets.filter((s) => s.sheet_id !== sheet.sheet_id), sheet] }));
  const canManage = data.teams.some((t) => t.can_manage);
  const teamOf = (id) => data.teams.find((t) => t.team_id === id);
  const needed = upcoming.reduce((n, s) => n + openSpots(s), 0);
  const opened = data.sheets.find((s) => s.sheet_id === openId);

  return (
    <>
      <RecordSection
        title="Volunteer Sign-up"
        intro={canManage
          ? "Post what your team needs help with, and see who's signed up. Parents on the team pick a spot."
          : data.teams.some((t) => t.parent)
            ? "Pick a spot to help your team. You can drop out until the day."
            : "Your teams' volunteer sign-ups and who's helping. Team Parents post them; parents pick a spot."}
        band={{
          site,
          note: !upcoming.length ? "No sign-ups coming up." : needed ? `${some(needed, "volunteer")} still needed.` : "Every spot is taken.",
          actions: canManage && <button type="button" className="home-band-button solid" onClick={() => setEditing({ sheet: null })}>+ Sign-up</button>,
          below: (
            <BandTabs label="Volunteer Sign-up" value={view} onChange={setView}
              tabs={[["upcoming", "Upcoming", "calendar", upcoming.length], ["past", "Past", "clock", past.length]]} />
          ),
        }}
        listTitle={view === "past" ? "Past" : "Upcoming"}
        compact
        canAdd={false}
        canEdit={() => false}
        canDelete={() => false}
        toolbar={data.teams.length > 1 && (
          <div className="list-filters">
            <select aria-label="Team" value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
              <option value="">All teams</option>
              {data.teams.map((t) => (
                <option key={t.team_id || "club"} value={t.team_id || "club"}>{teamLabel(t)}</option>
              ))}
            </select>
          </div>
        )}
        items={rows}
        rowKey={(s) => s.sheet_id}
        rowClass={(s) => (s.past ? "past" : "")}
        onOpen={(s) => setOpenId(s.sheet_id)}
        emptyText={view === "past" ? "No past sign-ups." : canManage ? "No sign-ups coming up. Post one for snacks, the scorebook, or anything else the team needs." : "No sign-ups coming up."}
        footer={pager}
        columns={[
          { label: "Date", render: (s) => <DateCell date={sheetDate(s)} /> },
          { label: "Time", render: (s) => <span className="one-line">{sheetTime(s) || "—"}</span> },
          { label: "Sign-up", lead: true, render: (s) => <span className="game-name"><strong>{s.title}</strong>{s.notes ? <NoteIcon text={s.notes} /> : null}</span> },
          { label: "Team", render: (s) => <span className="clip">{teamOf(s.team_id) ? teamLabel(teamOf(s.team_id)) : "—"}</span> },
          { label: "Where", render: (s) => <Place sheet={s} locations={data.locations} /> },
          { label: "Needed for", render: (s) => <span className="clip">{s.slots.map((slot) => slot.task).join(", ")}</span> },
          ...(data.teams.some((t) => t.parent) ? [{ label: "You", render: (s) => <span className="clip">{mySpots(s).join(", ") || "—"}</span> }] : []),
          {
            label: "Spots",
            render: (s) => {
              const open = openSpots(s);
              const total = s.slots.reduce((n, slot) => n + slot.needed, 0);
              return s.past ? <span className="one-line">{total - open} of {total}</span>
                : <span className={`one-line pill ${open ? "pill-warn" : "pill-live"}`}>{open ? `${open} of ${total} open` : "Full"}</span>;
            },
          },
        ]}
        rowActions={(s) => (
          <>
            {canHelp(s) && <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpenId(s.sheet_id)}>Help</button>}
            {s.can_manage ? <>
                <IconButton icon="edit" label="Edit sign-up" onClick={() => setEditing({ sheet: s })} />
                {s.slots.some((slot) => slot.filled) && <IconButton icon="send" label="Message volunteers" onClick={() => setMessaging(s)} />}
                <WithTooltip label="Download CSV">
                  <a className="icon-button" aria-label="Download CSV" href={csvHref(s)} download={`${s.title || "sign-up"} volunteers.csv`}><Icon name="download" /></a>
                </WithTooltip>
                <IconButton icon="trash" label="Delete sign-up" className="danger" onClick={() => { setDeleteError(""); setDeleting(s); }} />
              </> : null}
          </>
        )}
      />
      {opened && <SheetModal siteId={siteId} sheet={opened} team={teamOf(opened.team_id)} locations={data.locations} onChange={replace} onClose={() => setOpenId("")} />}
      {editing ? <SheetEditor
          siteId={siteId}
          data={data}
          sheet={editing.sheet}
          onClose={() => setEditing(null)}
          onConflict={load}
          onSaved={(sheet) => {
            replace(sheet);
            setEditing(null);
          }}
        /> : null}
      {messaging ? <MessageVolunteers siteId={siteId} sheet={messaging} onClose={() => setMessaging(null)} /> : null}
      {deleting ? <ConfirmModal
          title="Delete sign-up"
          message={`“${deleting.title}” and everyone signed up for it will be removed. This can't be undone.`}
          error={deleteError}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await api.deleteSignup(siteId, deleting.sheet_id);
              setData((d) => ({ ...d, sheets: d.sheets.filter((s) => s.sheet_id !== deleting.sheet_id) }));
              setDeleting(null);
            } catch (e) {
              setDeleteError(e.message);
            }
          }}
        /> : null}
    </>
  );
}
