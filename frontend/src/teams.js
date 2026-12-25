// A team's name in pickers, with its division when set ("Black (14U)"): clubs
// reuse names across age groups.
export function teamLabel(team) {
  const name = team?.name || "";
  const division = (team?.division || "").trim();
  return division ? `${name} (${division})` : name;
}

// No Players + Coaches group for Under-14 teams: a division naming an age of
// 14 or younger ("14U", "U12", "U-10", "Under 14", "12 & Under"). Same
// patterns as players_group_allowed in backend/common/common.py.
export const PLAYERS_GROUP_MIN_AGE = 15;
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

// Guardian extras (common.guardian_extras): how a parent or contact would
// like to be reached, and whether they're an emergency contact.
export const PREFERS = [["", "No preference"], ["email", "Email"], ["call", "Phone call"], ["text", "Text message"]];
export const prefersLabel = (value) => (PREFERS.find(([k]) => k && k === value) || [])[1] || "";
export const guardianExtraFields = (half = true) => [
  { name: "prefers", label: "Best way to reach", type: "select", options: PREFERS, half },
  { name: "emergency", label: "Emergency", type: "checkbox", text: "Emergency contact", half },
];
