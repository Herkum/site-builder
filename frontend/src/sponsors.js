// Sponsor levels, shared by the Sponsors action and the Events form.
// A club's levels: `sponsor_levels` ({level_id, name, period, price_cents,
// description, benefits, start_date, end_date, event_limit, message_limit};
// the sponsors Lambda's _clean_level) with `sponsor_tiers` (the names, in
// order) beside them. The same name can be there more than once, for
// different dates. Levels saved before ids go by their name; clubs that saved
// only names, or nothing, have levels without details: no limits.

export const DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];
// Mirrors the sponsors Lambda.
export const MAX_LEVELS = 30;
export const MAX_BENEFITS = 12;
export const MESSAGE_MAX = 1000;

export function clubLevels(club) {
  const names = club.sponsor_tiers || DEFAULT_SPONSOR_TIERS;
  const levels = (club.sponsor_levels || []).filter((l) => l && l.name).map((l) => ({ ...l, level_id: l.level_id || l.name }));
  const known = new Set(levels.map((l) => l.name));
  return [...levels, ...names.filter((name) => !known.has(name)).map((name) => ({ level_id: name, name }))];
}

// A sponsor's level: by its `level_id`, or by name for sponsors saved before
// ids (common.py sponsor_level).
export function levelOf(club, sponsor) {
  const levels = clubLevels(club);
  if (sponsor.level_id) return levels.find((l) => l.level_id === sponsor.level_id);
  return levels.find((l) => l.level_id === sponsor.tier) || levels.find((l) => l.name === sponsor.tier);
}

// Where a level is in its dates (start_date/end_date, either open): "" while
// it's on, else "Upcoming" or "Ended".
export function levelStatus(level, today) {
  if (level.start_date && today < level.start_date) return "Upcoming";
  if (level.end_date && level.end_date < today) return "Ended";
  return "";
}

// Sponsors with the dates they show on the website: their level's. Dates of a
// sponsor's own, from before, can only shorten that (common.py
// with_level_dates).
export function withLevelDates(club, sponsors) {
  return (sponsors || []).map((s) => {
    const level = levelOf(club, s) || {};
    const starts = [level.start_date, s.start_date].filter(Boolean).sort();
    const ends = [level.end_date, s.end_date].filter(Boolean).sort();
    return { ...s, start_date: starts[starts.length - 1] || "", end_date: ends[0] || "" };
  });
}

// "Banner · 2026-27 season", or its dates when the timeframe has no name.
export function levelLabel(level) {
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const { start_date: start, end_date: end } = level;
  const dates = start && end ? `${day(start)} – ${day(end)}` : start ? `from ${day(start)}` : end ? `until ${day(end)}` : "";
  return [level.name, level.period || dates].filter(Boolean).join(" · ");
}

// A sponsor's events that count against its level: events linked to it and
// dated within its level's dates (the schedule Lambda's _sponsor_limit_error).
export function sponsorEvents(club, sponsor) {
  const [{ start_date: start, end_date: end }] = withLevelDates(club, [sponsor]);
  return (club.schedule || []).filter(
    (g) => g.kind === "event" && g.sponsor_id === sponsor.sponsor_id && (!start || (g.date || "") >= start) && (!end || (g.date || "") <= end)
  );
}

// "1 of 3", "2" (no limit), or "" when it has none and none are allowed.
export function eventUsage(club, sponsor) {
  const used = sponsorEvents(club, sponsor).length;
  const limit = levelOf(club, sponsor)?.event_limit;
  if (limit === undefined || limit === null) return used ? String(used) : "";
  return limit || used ? `${used} of ${limit}` : "";
}
