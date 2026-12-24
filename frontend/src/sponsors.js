// Sponsor levels, shared by the Sponsors action and the Events form.
// A club's levels: `sponsor_levels` ({name, price_cents, description,
// benefits, event_limit, message_limit}; the sponsors Lambda's
// _clean_level) with `sponsor_tiers` (the names, in order) beside them.
// Clubs that saved only names, or nothing, have levels without details: no
// limits.

export const DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];
// Mirrors the sponsors Lambda.
export const MAX_LEVELS = 10;
export const MAX_BENEFITS = 12;
export const MESSAGE_MAX = 1000;

export function clubLevels(club) {
  const names = club.sponsor_tiers || DEFAULT_SPONSOR_TIERS;
  const details = new Map((club.sponsor_levels || []).filter((l) => l && l.name).map((l) => [l.name, l]));
  return names.map((name) => details.get(name) || { name });
}

export const levelOf = (club, name) => clubLevels(club).find((l) => l.name === name);

// When a level is offered (its start_date/end_date, either open): "" while
// it is, else "Upcoming" or "Ended".
export function levelStatus(level, today) {
  if (level.start_date && today < level.start_date) return "Upcoming";
  if (level.end_date && level.end_date < today) return "Ended";
  return "";
}

// A sponsor's events that count against its level: events linked to it and
// dated within its sponsorship (the schedule Lambda's _sponsor_limit_error).
export function sponsorEvents(club, sponsor) {
  const start = sponsor.start_date || "";
  const end = sponsor.end_date || "";
  return (club.schedule || []).filter(
    (g) => g.kind === "event" && g.sponsor_id === sponsor.sponsor_id && (!start || (g.date || "") >= start) && (!end || (g.date || "") <= end)
  );
}

// "1 of 3", "2" (no limit), or "" when it has none and none are allowed.
export function eventUsage(club, sponsor) {
  const used = sponsorEvents(club, sponsor).length;
  const limit = levelOf(club, sponsor.tier)?.event_limit;
  if (limit === undefined || limit === null) return used ? String(used) : "";
  return limit || used ? `${used} of ${limit}` : "";
}
