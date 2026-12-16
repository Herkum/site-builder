// A team's name in pickers, with its division when set ("Black (14U)"): clubs
// reuse names across age groups.
export function teamLabel(team) {
  const name = team?.name || "";
  const division = (team?.division || "").trim();
  return division ? `${name} (${division})` : name;
}
