// CSV import for the Schedule grid: a season's games and practices become
// new, unsaved grid rows the person reviews, then saves (Save all), so the
// schedule Lambda checks each one as if typed.

export const CSV_TEMPLATE =
  "Date,Time,End time,Team,Type,Opponent,Home/Away,Location,Notes\n" +
  "2027-01-09,10:00 AM,,14U Black,Game,Eagles,Home,Main Gym,\n" +
  "1/12/2027,6:00 PM,7:30 PM,14U Black,Practice,,,Main Gym,Bring both jerseys\n";

// RFC 4180: commas, quoted fields with "" for a quote, CRLF or LF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, "");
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
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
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
  const m = v.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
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
  for (const t of teams) [t.name, teamLabel(t), `${t.name} ${t.division || ""}`].forEach((k) => k && teamKeys.set(norm(k), t.team_id));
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
    if (!date) return problems.push(`${line}: "${get("date")}" isn't a date (use 2027-01-09 or 1/9/2027).`);
    if (!team_id) return problems.push(`${line}: no team "${get("team")}" you can add to.`);
    if (time === null || end === null) return problems.push(`${line}: check the time.`);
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
