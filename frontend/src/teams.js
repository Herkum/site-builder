// A team's name in pickers, with its division when set ("Black (14U)"): clubs
// reuse names across age groups.
export function teamLabel(team) {
  const name = team?.name || "";
  const division = (team?.division || "").trim();
  return division ? `${name} (${division})` : name;
}

// No Players + Coaches group for teams of 13U and younger: a division naming
// such an age ("13U", "U12", "U-10", "Under 13", "12 & Under"). Same
// patterns as players_group_allowed in backend/common/common.py.
export const PLAYERS_GROUP_MIN_AGE = 14;
const DIVISION_AGE_RES = [/\b(\d{1,2})[ -]?u\b/i, /\bu[ -]?(\d{1,2})\b/i, /\bunder[ -]?(\d{1,2})\b/i, /\b(\d{1,2}) ?(?:&|and) ?under\b/i];

export function divisionAge(division) {
  const text = String(division || "");
  for (const re of DIVISION_AGE_RES) {
    const match = text.match(re);
    if (match) return Number(match[1]);
  }
  return null;
}

export function playersGroupAllowed(team) {
  const age = divisionAge(team?.division);
  return age === null || age >= PLAYERS_GROUP_MIN_AGE;
}

// The divisions teams and programs pick from. `kept`: others to offer too (a
// program's older ones that children are registered in).
export const DIVISIONS = Array.from({ length: 11 }, (_, i) => `${i + 7}U`);
export const divisionOptions = (...kept) =>
  [...new Set([...DIVISIONS, ...kept.filter(Boolean)])].map((name) => [name, name]);

// The teams a child accepted into `division` may join: [exact, near]: those
// of that division in the program's season (first, the one an older program
// set on it), else those of the same age ("12U" for "12U Boys").
export function teamsFor(program, division, teams = []) {
  if (!division) return [[], []];
  const lower = (v) => (v || "").trim().toLowerCase();
  const own = teams.filter((t) => t.team_id === division.team_id);
  const rest = teams.filter((t) => t.team_id !== division.team_id && (!program?.season_id || !t.season_id || t.season_id === program.season_id));
  const exact = [...own, ...rest.filter((t) => t.division && lower(t.division) === lower(division.name))];
  const age = divisionAge(division.name);
  return [exact, exact.length || age === null ? [] : rest.filter((t) => divisionAge(t.division) === age)];
}

// Guardian extras (common.guardian_extras): how a parent or contact would
// like to be reached, and whether they're an emergency contact.
export const PREFERS = [["", "No preference"], ["email", "Email"], ["call", "Phone call"], ["text", "Text message"]];
export const prefersLabel = (value) => (PREFERS.find(([k]) => k && k === value) || [])[1] || "";
export const guardianExtraFields = (half = true) => [
  { name: "prefers", label: "Best way to reach", type: "select", options: PREFERS, half },
  { name: "emergency", label: "Emergency", type: "checkbox", text: "Emergency contact", half },
];
