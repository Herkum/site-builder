// How a team is named in drop-downs and pick lists: its name and, when it
// has one, its division ("Black (14U)"), since clubs reuse names like
// "Black" across age groups.
export function teamLabel(team) {
  const name = team?.name || "";
  const division = (team?.division || "").trim();
  return division ? `${name} (${division})` : name;
}
