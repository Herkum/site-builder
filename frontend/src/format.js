// How dates, times, games and money read on screen.
import { CLUB_TIME_ZONES, PACIFIC } from "./constants.js";

const YEAR_END_RE = /,? \d{4}$/;
const CLOCK_RE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function dateRange(start, end) {
  // "Dec 1 – Dec 31, 2026": the year once when it's the same.
  const from = start && end && start.slice(0, 4) === end.slice(0, 4) ? formatDate(start).replace(YEAR_END_RE, "") : formatDate(start);
  return start || end ? `${from} – ${formatDate(end)}` : "—";
}

// Local dates as YYYY-MM-DD, `days` from today.
export function offsetIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

export function todayIso() {
  return offsetIso(0);
}

// "18:00" -> "6:00 PM" (the renderers' clock()); older free text as-is.
export function clockLabel(value) {
  const m = CLOCK_RE.exec(value || "");
  if (!m) return value || "";
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? "AM" : "PM"}`;
}

// --- Times in the browser's time zone ---
// Games, practices, events and sign-ups are saved with the club's wall-clock
// date and time (Club Info's time zone; the website shows them so). The app
// shows and edits them in the browser's time zone: `localRow` before showing
// a row, `clubRow` before saving a form. A screen names its club's zone
// with `setClubZone` as the club loads (one club is open at a time).
let clubZone = PACIFIC;
let viewerZone = null; // null = the browser's; tests set one

export function setClubZone(zone) {
  clubZone = CLUB_TIME_ZONES.some(([id]) => id === zone) ? zone : PACIFIC;
}
export function setViewerZone(zone) {
  viewerZone = zone || null;
}
function browserZone() {
  return viewerZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

// The wall clock in `zone` at `ms`: { date: "YYYY-MM-DD", time: "HH:MM" }.
function wallClock(ms, zone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// The moment a wall-clock date and time in `zone` names. Twice round, for
// a guess on the other side of a daylight-saving change.
function moment(date, time, zone) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let ms = wanted;
  for (let round = 0; round < 2; round++) {
    const seen = wallClock(ms, zone);
    const [sy, smo, sd] = seen.date.split("-").map(Number);
    const [sh, smi] = seen.time.split(":").map(Number);
    ms += wanted - Date.UTC(sy, smo - 1, sd, sh, smi);
  }
  return ms;
}

// A date and time moved from one zone to another; no time (or text from
// before times were picked) moves nothing.
function shift(date, time, from, to) {
  if (from === to || !ISO_DAY_RE.test(date || "") || !CLOCK_RE.test(time || "")) return { date, time };
  return wallClock(moment(date, time, from), to);
}

// A row's start and end (`end_date`, else its date) moved between zones.
// Keys: date + `start`, `end` (games and events "time"/"end_time", sign-ups
// "start_time"/"end_time").
function moveRow(row, from, to, start, end) {
  if (!row || from === to) return row;
  const moved = { ...row };
  const begin = shift(row.date, row[start], from, to);
  moved.date = begin.date;
  moved[start] = begin.time;
  if (row[end]) {
    const finish = shift(row.end_date || row.date, row[end], from, to);
    moved[end] = finish.time;
    if (row.end_date) moved.end_date = finish.date;
  }
  return moved;
}

// A saved row as the browser's clock reads it (marked, so it isn't moved twice).
export function localRow(row, start = "time", end = "end_time") {
  if (!row || row.zoned === "local") return row;
  return { ...moveRow(row, clubZone, browserZone(), start, end), zoned: "local" };
}

// A form's values (in the browser's clock) as the club's, to save.
export function clubRow(values, start = "time", end = "end_time") {
  const { zoned: _, ...rest } = values;
  return values?.zoned === "local" ? moveRow(rest, browserZone(), clubZone, start, end) : rest;
}

// " EST" after a time when the browser's zone isn't the club's (the website
// and emails say the club's).
function zoneNote(row, time) {
  const zone = browserZone();
  if (zone === clubZone || !CLOCK_RE.test(time || "") || !ISO_DAY_RE.test(row.date || "")) return "";
  const [h, mi] = time.split(":").map(Number);
  const [y, mo, d] = row.date.split("-").map(Number);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(new Date(Date.UTC(y, mo - 1, d, h, mi)))
    .find((x) => x.type === "timeZoneName");
  return name ? ` ${name.value}` : "";
}

// "6:00 PM" or "6:00 PM – 7:30 PM" in the browser's zone, from a saved row.
export function timeRange(g, start = "time", end = "end_time") {
  const row = localRow(g, start, end);
  const from = clockLabel(row[start]);
  const to = g.kind !== "game" ? clockLabel(row[end]) : "";
  return (from && to ? `${from} – ${to}` : from) + zoneNote(row, row[start]);
}

// The day a saved row starts on, by the browser's clock.
export function localDate(g, start = "time") {
  return localRow(g, start).date;
}

export function gameMatchup(g) {
  if (g.kind === "practice") return "Practice";
  if (g.kind === "event") return g.title || "Event";
  return `${g.home_away === "away" ? "at" : "vs"} ${g.opponent}`;
}

export function gameResult(g) {
  if (g.kind !== "game" || !g.our_score || !g.opponent_score) return "—";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  return `${us > them ? "W" : us < them ? "L" : "T"} ${us}–${them}`;
}

// Dollars with cents, and negatives for money in: "$1,050.00", "-$20.00".
export function dollars(cents) {
  const n = Number(cents) || 0;
  const text = Math.abs(n / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return n < 0 ? `-${text}` : text;
}
