import test from "node:test";
import assert from "node:assert/strict";
import { allGroups, allPeople, byPosition, canReply, filterInbox, inboxOf, lastFirst, peopleIn, placeLabel, sharedBy, subjectOf, withSubject } from "../src/mail.js";

// node --test scripts/mail.test.js

const team = (id, name, ...channels) => ({ team_id: id, name, channels });
const group = { id: "team", label: "Parents & Coaches", kind: "group", joined: true, can_post: true, last_at: 20, unread: 2 };
const news = { id: "announcements", label: "Announcements", kind: "group", joined: true, can_post: true, last_at: 30, unread: 0 };
const other = { ...group, joined: false, can_post: false, last_at: 0, unread: 0 };
const teams = [team("red", "Red", news, group), team("blue", "Blue", other)];
const row = (team_id, channel, thread, extra) => ({ team_id, channel, thread, subject: "", snippet: "", names: [], count: 1, at: 1, unread: false, ...extra });

test("threads are listed newest first with where they are; one from a channel they can't see isn't", () => {
  const rows = inboxOf({ teams, threads: [row("red", "team", "a", { at: 1 }), row("blue", "team", "b", { at: 5 }), row("red", "coaches", "c", { at: 9 })] });
  assert.deepEqual(rows.map((r) => r.thread), ["b", "a"]);
  assert.equal(placeLabel(rows[1]), "Red · Parents & Coaches");
});

test("a backend without threads: one a channel that has messages", () => {
  const rows = inboxOf({ teams });
  assert.deepEqual(rows.map((r) => [subjectOf(r), r.unread]), [["Announcements", false], ["Parents & Coaches", true]]);
  assert.deepEqual(withSubject(false, "Snacks", "Who?"), { body: "Snacks\n\nWho?", extra: {} });
  assert.deepEqual(withSubject(true, "Snacks", "Who?"), { body: "Who?", extra: { subject: "Snacks" } });
});

test("subjects, replying, and finding", () => {
  assert.equal(subjectOf(row("", "", "earlier", { snippet: "Hi" })), "Earlier messages");
  assert.equal(subjectOf(row("", "", "1", { snippet: "Game moved" })), "Game moved");
  const rows = inboxOf({ teams, threads: [row("red", "team", "a", { subject: "Snack duty", unread: true, names: ["Casey"] }), row("red", "announcements", "b", {}), row("blue", "team", "c", {})] });
  assert.deepEqual(rows.map((r) => canReply(r)), [true, false, false]);
  const found = (f) => filterInbox(rows, f).map((r) => r.thread);
  assert.deepEqual([found({}), found({ show: "unread" }), found({ show: "mine" }), found({ show: "blue" }), found({ find: "CASEY" })],
    [["a", "b", "c"], ["a"], ["a", "b"], ["c"], ["a"]]);
});

test("the people offered are the group's", () => {
  const people = [{ id: 1, role: "Coach" }, { id: 2, role: "Team Parent" }, { id: 3, role: "Parent" }];
  const ids = (group) => peopleIn(group, people).map((p) => p.id);
  assert.deepEqual([ids("team"), ids("parents"), ids("coaches"), ids("players")], [[1, 2, 3], [2, 3], [1, 2], [1]]);
});

test("recipients go by position, then last name, then first", () => {
  const p = (name, role) => ({ id: name, name, role });
  const list = byPosition([p("Zoe Adams", "Parent"), p("Amy Adams", "Parent"), p("Pat Young", "Coach"), p("Al De Lee Jr.", "Parent"), p("Kim Bell", "Team Parent"), p("Coach", "Coach")]);
  assert.deepEqual(list.map(([heading, people]) => [heading, people.map(lastFirst)]), [
    ["Coaches", ["Coach", "Young, Pat"]], ["Team Parents", ["Bell, Kim"]], ["Parents", ["Adams, Amy", "Adams, Zoe", "Lee Jr., Al De"]],
  ]);
});

test("all groups reach everyone once: each team's adults, and players where they can be written to", () => {
  const groups = ["team", "coaches", "players"].map((id) => ({ id }));
  const book = [{ team: { team_id: "red" }, groups, people: [{ id: 1, role: "Parent" }, { id: 2, role: "Parent" }] },
    { team: { team_id: "blue" }, groups: groups.slice(0, 2), people: [{ id: 1, role: "Coach" }] }];
  assert.deepEqual(allGroups(book).map((t) => `${t.team.team_id}/${t.channel.id}`), ["red/team", "red/players", "blue/team"]);
  assert.deepEqual(allPeople(book), [{ id: 1, role: "Coach" }, { id: 2, role: "Parent" }]);
});

test("picked people share one thread when a team has them all", () => {
  const on = (id, ...ids) => ({ team: { team_id: id }, people: ids.map((n) => ({ id: n })) });
  const split = (ids) => sharedBy([on("red", 1, 2), on("blue", 2, 3, 4)], ids).map((t) => [t.team.team_id, t.ids]);
  assert.deepEqual(split([1, 2]), [["red", [1, 2]]]);
  assert.deepEqual(split([2]), [["red", [2]]]);
  assert.deepEqual(split([1, 2, 3]), [["red", [1, 2]], ["blue", [3]]]);
});
