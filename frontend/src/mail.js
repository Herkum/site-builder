// The inbox (messages Lambda): a message with a subject starts a thread, its
// replies stay in it. Tests: scripts/mail.test.js.

export const CLUB = "club"; // the person's own club announcements, as a team with one channel

// Threads with where they are (their team and channel), newest first. A
// backend from before threads has one running list a channel: each is a
// thread, named for its channel.
export function inboxOf(data) {
  const places = new Map(data.teams.flatMap((t) => t.channels.map((c) => [`${t.team_id}/${c.id}`, { team: t, channel: c }])));
  const rows = data.threads || data.teams.flatMap((t) => t.channels.filter((c) => c.last_at > 0).map((c) => ({
    team_id: t.team_id, channel: c.id, thread: "", subject: c.label, snippet: "", names: [], count: 0, at: c.last_at, unread: c.unread > 0,
  })));
  return rows.flatMap((r) => {
    const place = places.get(`${r.team_id}/${r.channel}`);
    return place ? [{ ...r, ...place, key: `${r.team_id}/${r.channel}/${r.thread}` }] : [];
  }).sort((a, b) => b.at - a.at);
}

// Who it went to: a team's group, or the other person.
export const placeLabel = ({ team, channel }) => (channel.kind === "inbox" ? team.name : `${team.name} · ${channel.label}`);

// An announcement from before subjects is named by its first words; messages
// from before threads share one.
export function subjectOf(row) {
  if (row.subject) return row.subject;
  if (row.thread === "earlier") return "Earlier messages";
  return row.snippet || (row.removed ? "Removed message" : row.files ? "Files" : "No subject");
}

// Who in a team's group can be written to alone: its coaches and parents,
// never a player. A coach who's also a parent goes by Coach.
const IN_GROUP = { parents: ["Parent", "Team Parent"], coaches: ["Coach", "Team Parent"], players: ["Coach"] };
export const peopleIn = (channelId, people) => people.filter((p) => !IN_GROUP[channelId] || IN_GROUP[channelId].includes(p.role));

// "Lee Jr., Dan" from "Dan Lee Jr."; one word, or a role standing in for a
// missing name, stays as it is.
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
export function lastFirst(person) {
  const words = String(person.name || "").trim().split(/\s+/);
  const last = words.length > 2 && SUFFIX.test(words.at(-1)) ? words.length - 2 : words.length - 1;
  if (last < 1 || person.name === person.role) return words.join(" ");
  return `${words.slice(last).join(" ")}, ${words.slice(0, last).join(" ")}`;
}

// The recipients to pick from, by position, then last name and first name:
// [[heading, people]].
const POSITIONS = [["Coach", "Coaches"], ["Team Parent", "Team Parents"], ["Parent", "Parents"]];
export function byPosition(people) {
  const order = (a, b) => lastFirst(a).localeCompare(lastFirst(b), undefined, { sensitivity: "base" });
  return POSITIONS.map(([role, heading]) => [heading, people.filter((p) => p.role === role).sort(order)]).filter(([, list]) => list.length);
}

// "All groups": every team's Parents & Coaches (all its adults), and Players
// + Coaches where the writer posts there. `book`: [{ team, groups, people }].
export const ALL = "all";
export const allGroups = (book) => book.flatMap(({ team, groups }) =>
  groups.filter((c) => c.id === "team" || c.id === "players").map((channel) => ({ team, channel })));

// Everyone on those teams once, in their highest position.
export function allPeople(book) {
  const rank = (p) => POSITIONS.findIndex(([role]) => role === p.role);
  const found = new Map();
  for (const p of book.flatMap((t) => t.people)) if (!found.has(p.id) || rank(p) < rank(found.get(p.id))) found.set(p.id, p);
  return [...found.values()];
}

// Picked people as the threads to start: one shared by all of them when one
// team has everybody, else as few teams as cover them. [{ team, ids }].
export function sharedBy(book, ids) {
  const left = new Set(ids);
  const out = [];
  while (left.size) {
    const on = book.map(({ team, people }) => ({ team, ids: people.filter((p) => left.has(p.id)).map((p) => p.id) }))
      .reduce((best, t) => (t.ids.length > best.ids.length ? t : best), { ids: [] });
    if (!on.ids.length) break;
    out.push(on);
    on.ids.forEach((id) => left.delete(id));
  }
  return out;
}

// Announcements and an admin reading along can't be answered.
export const canReply = ({ channel }) => channel.can_post && channel.id !== "announcements";

export function filterInbox(rows, { show = "", find = "" } = {}) {
  const words = find.trim().toLowerCase();
  return rows.filter((r) => {
    if (show === "unread" ? !r.unread : show === "mine" ? !r.channel.joined : show && r.team_id !== show) return false;
    return !words || [subjectOf(r), r.snippet, placeLabel(r), ...r.names].join(" ").toLowerCase().includes(words);
  });
}

// An older backend has no subjects: the subject goes on top of the message.
export const withSubject = (threads, subject, body) =>
  threads ? { body, extra: { subject } } : { body: subject ? `${subject}\n\n${body}` : body, extra: {} };
