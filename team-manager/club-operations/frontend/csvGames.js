// COPY of frontend/src/csvGames.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// CSV import for the Schedule grid: a season's games and practices become
// new, unsaved grid rows the person reviews, then saves (Save all), so the
// schedule Lambda checks each one as if typed.

// The file's columns, for the Import CSV dialog: [name, needed, what goes in].
const CSV_QUOTE_RE = /[",\n]/;
const BOM_RE = /^\uFEFF/;
const CSV_ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const CSV_US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
const CSV_TIME_RE = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/;

export const CSV_COLUMNS = [
  ["Date", "Yes", "2027-01-09 or 1/9/2027"],
  ["Team", "Yes", "The team's name, as in your club"],
  ["Type", "", "Game or Practice. Empty means Game"],
  ["Opponent", "Games", "Who you play"],
  ["Home/Away", "", "Home, Away or Neutral. Empty means Home"],
  ["Time", "", "6:00 PM or 18:00"],
  ["End time", "", "Practices only"],
  ["Location", "", "One of your saved locations, or any other place"],
  ["Notes", "", "Anything families should know"],
];

const csvCell = (value) => (CSV_QUOTE_RE.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

// A file that imports as it is: the club's own teams and locations, from a
// week after `today` (YYYY-MM-DD).
export function sampleCsv({ teams, locations, teamLabel, today }) {
  const team = (i) => (teams.length ? teamLabel(teams[i % teams.length]) : "14U Black");
  const place = (i) => (locations.length ? locations[i % locations.length].name : "Main Gym");
  const day = (n) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const rows = [
    { Date: day(7), Team: team(0), Type: "Game", Opponent: "Eagles", "Home/Away": "Home", Time: "10:00 AM", Location: place(0), Notes: "Wear white" },
    { Date: day(8), Team: team(1), Type: "Game", Opponent: "Riverside Hawks", "Home/Away": "Away", Time: "1:30 PM", Location: "Riverside High School" },
    { Date: day(10), Team: team(0), Type: "Practice", Time: "6:00 PM", "End time": "7:30 PM", Location: place(0), Notes: "Bring both jerseys, and water" },
    { Date: day(14), Team: team(0), Type: "Game", Opponent: "Lions", "Home/Away": "Neutral", Time: "9:00 AM", Location: place(1) },
  ];
  const names = CSV_COLUMNS.map(([name]) => name);
  return [names, ...rows.map((row) => names.map((name) => csvCell(row[name] || "")))].map((cells) => `${cells.join(",")}\n`).join("");
}

// RFC 4180: commas, quoted fields with "" for a quote, CRLF or LF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const src = String(text).replace(BOM_RE, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim()));
}

const pad = (n) => String(n).padStart(2, "0");

export function csvDate(value) {
  const v = String(value || "").trim();
  let m = v.match(CSV_ISO_DATE_RE);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = v.match(CSV_US_DATE_RE);
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  return "";
}

function valid(y, mo, d) {
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : "";
}

// "6:30 PM", "6pm", "18:30" -> "18:30"; "" stays "".
export function csvTime(value) {
  const v = String(value || "").trim().toLowerCase().replace(/\./g, "");
  if (!v) return "";
  const m = v.match(CSV_TIME_RE);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].startsWith("p") ? 12 : 0);
  }
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

const HEADERS = {
  date: ["date", "day"],
  time: ["time", "start", "start time"],
  end_time: ["end", "end time"],
  team: ["team"],
  kind: ["type", "kind"],
  opponent: ["opponent", "vs", "against"],
  home_away: ["home/away", "home or away", "home_away", "where"],
  location: ["location", "place", "venue", "gym", "field"],
  notes: ["notes", "note", "details"],
};
const HOME_AWAY = { home: "home", h: "home", vs: "home", away: "away", a: "away", at: "away", "@": "away", neutral: "neutral", n: "neutral" };
const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

// teams: [{team_id, name, division}] the person may add rows for;
// locations: [{location_id, name}]. Returns { rows: [grid values], problems: ["Line 3: …"] }.
export function gamesFromCsv(text, { teams, locations, teamLabel }) {
  const [header, ...lines] = parseCsv(text);
  if (!header) return { rows: [], problems: ["The file is empty."] };
  const col = {};
  header.forEach((h, i) => {
    const key = Object.keys(HEADERS).find((k) => HEADERS[k].includes(norm(h)));
    if (key && !(key in col)) col[key] = i;
  });
  if (!("date" in col) || !("team" in col)) return { rows: [], problems: ["The first row needs Date and Team columns (download the template)."] };
  const teamKeys = new Map();
  for (const t of teams) {
    for (const k of [t.name, teamLabel(t), `${t.name} ${t.division || ""}`]) if (k) teamKeys.set(norm(k), t.team_id);
  }
  const venue = new Map(locations.map((l) => [norm(l.name), l.location_id]));
  const rows = [];
  const problems = [];
  lines.forEach((cells, n) => {
    const get = (key) => (key in col ? String(cells[col[key]] || "").trim() : "");
    const line = `Line ${n + 2}`;
    const date = csvDate(get("date"));
    const team_id = teamKeys.get(norm(get("team")));
    const time = csvTime(get("time"));
    const end = csvTime(get("end_time"));
    const kind = norm(get("kind")).startsWith("prac") ? "practice" : "game";
    if (!date) { problems.push(`${line}: "${get("date")}" isn't a date (use 2027-01-09 or 1/9/2027).`); return; }
    if (!team_id) { problems.push(`${line}: no team "${get("team")}" you can add to.`); return; }
    if (time === null || end === null) { problems.push(`${line}: check the time.`); return; }
    const place = get("location");
    rows.push({
      kind, team_id, date, time, end_time: kind === "practice" ? end : "",
      opponent: kind === "game" ? get("opponent") : "",
      home_away: HOME_AWAY[norm(get("home_away"))] || "home",
      title: "", tags: [], location_id: venue.get(norm(place)) || "", location: venue.has(norm(place)) ? "" : place, address: "",
      our_score: "", opponent_score: "", notes: get("notes"), album_id: "",
    });
  });
  return { rows, problems };
}
