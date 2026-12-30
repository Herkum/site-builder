import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_ORDER } from "../src/constants.js";
import { bandColors, contrastRatio, eventDetail, eventTitle, forSale, homeTools, mySchedule, planRows, scheduleSources, taskRows, todayIn, toolGroups, upcoming, weekDays } from "../src/home.js";
import { WORKSPACES } from "../src/workspaces.js";

// node --test scripts/home.test.js

const labels = (site) => toolGroups(homeTools(site)).map((g) => [g.key, g.tools.map((t) => t.label)]);
const teams = [
  { team_id: "red", name: "U10 Red", coach_emails: ["Sam@example.com"] },
  { team_id: "gold", name: "U14 Gold", coach_emails: [] },
];
const schedule = [
  { game_id: "1", kind: "practice", team_id: "red", date: "2027-03-11", time: "17:30", location: "South Field" },
  { game_id: "2", kind: "game", team_id: "gold", date: "2027-03-14", time: "13:00", opponent: "Eastside" },
  { game_id: "3", kind: "event", team_id: "", title: "Picture day", date: "2027-03-12", end_date: "2027-03-13" },
  { game_id: "4", kind: "game", team_id: "red", date: "2027-03-13", time: "09:00", opponent: "Lakeside", home_away: "away" },
];
const family = { teams, schedule: schedule.filter((g) => g.team_id !== "red"), children: [{ first_name: "Nora", team_id: "gold" }] };

test("every staff action is on Home: a tool, the Tasks panel or the account menu", () => {
  for (const role of ROLE_ORDER) {
    const shown = toolGroups(homeTools({ roles: [role] })).flatMap((g) => g.tools.map((t) => t.action));
    const wanted = WORKSPACES[role].actions.filter((a) => a !== "tasks" && a !== "profile");
    assert.deepEqual([...shown].sort((a, b) => a.localeCompare(b)), [...wanted].sort((a, b) => a.localeCompare(b)), role);
  }
});

test("a coach who is a parent gets both sets, shared tools once", () => {
  assert.deepEqual(labels({ roles: ["coach"], family_roles: ["parent"] }), [
    ["family", ["My Family", "My players", "Registration", "Billing"]],
    ["coaching", ["Content", "Teams", "Players"]],
    ["shared", ["Messages", "Volunteer Sign-up", "Team Albums"]],
  ]);
});

test("an admin who is a parent keeps their family's own screens", () => {
  assert.deepEqual(labels({ roles: ["admin"], family_roles: ["parent"] })[0], ["family", ["My Family", "My players", "My registrations", "My billing"]]);
});

test("a family waiting for approval gets Registration and Billing, and no schedule", () => {
  const site = { roles: [], family_roles: ["parent"], family_pending: true };
  assert.deepEqual(labels(site), [["family", ["Registration", "Billing"]]]);
  assert.deepEqual(scheduleSources(site), { clubWide: false, staff: false, family: false });
});

test("a coach-parent's week merges both sides, once each, and says who it's for", () => {
  const { events, coached } = mySchedule({ club: { roles: ["coach"], teams, schedule }, family, email: "sam@example.com", clubWide: false });
  assert.deepEqual(events.map((e) => e.game_id), ["1", "3", "4", "2"]);
  assert.deepEqual(coached, ["U10 Red"]);
  assert.deepEqual(events.map((e) => eventTitle(e, true)), ["U10 Red practice", "Picture day", "U10 Red at Lakeside", "Nora vs Eastside"]);
  assert.equal(eventDetail(events[0]), "You're coaching, South Field");
  assert.equal(eventDetail(events[3]), "U14 Gold");
});

test("a coach doesn't see other teams' games; club-wide roles do", () => {
  const club = { roles: ["coach"], teams, schedule };
  const ids = (clubWide) => mySchedule({ club, family: null, email: "sam@example.com", clubWide }).events.map((e) => e.game_id);
  assert.deepEqual(ids(false), ["1", "3", "4"]);
  assert.equal(ids(true).length, 4);
});

test("the week runs Monday to Sunday and repeats events of several days", () => {
  for (const today of ["2027-03-08", "2027-03-11", "2027-03-14"]) {
    const week = weekDays(schedule, today);
    assert.equal(week[0].date, "2027-03-08");
    assert.equal(week[6].date, "2027-03-14");
    assert.deepEqual(week.filter((d) => d.today).map((d) => d.date), [today]);
  }
  const week = weekDays(schedule, "2027-03-11");
  assert.ok(week[4].events.some((e) => e.game_id === "3") && week[5].events.some((e) => e.game_id === "3"));
});

test("upcoming keeps today and events still running, and finds the next one after a quiet week", () => {
  assert.deepEqual(upcoming(schedule, "2027-03-13").soon.map((e) => e.game_id).sort(), ["2", "3", "4"]);
  const quiet = upcoming([{ game_id: "9", date: "2027-04-01" }], "2027-03-11");
  assert.equal(quiet.soon.length, 0);
  assert.equal(quiet.next.game_id, "9");
});

test("today is the club's date, not the browser's", () => {
  const now = new Date("2027-03-12T06:30:00Z");
  assert.equal(todayIn("America/Los_Angeles", now), "2027-03-11");
  assert.equal(todayIn("America/New_York", now), "2027-03-12");
});

test("tasks become short rows", () => {
  const reg = (id) => ({ kind: "registration_review", id, title: `Kid ${id}`, detail: "Spring Rec" });
  const fam = (id) => ({ kind: "family_approval", id, title: `Family ${id}` });
  const rows = taskRows([...["a", "b", "c", "d"].map(fam), reg(1), reg(2), { kind: "overdue", id: "x", title: "Reyes", amount_cents: 8550 }]);
  assert.deepEqual(rows.map((r) => r.title), ["Approve Family a", "Approve Family b", "Approve Family c", "Approve 1 more family", "Review 2 registrations", "Reyes is overdue"]);
  assert.equal(rows[4].detail, "Spring Rec");
  assert.equal(rows[5].detail, "$85.50 past due");
});

test("words on the club's color stay readable", () => {
  for (const color of ["#0f3d2e", "#2f5bea", "#f59e0b", "#ffd400", "#ffffff", "#000000", "#e11d48", "#7f7f7f", "#1d9bf0"]) {
    const { "--band": band, "--band-text": text } = bandColors(color);
    assert.ok(contrastRatio(band, text) >= 4, `${color}: ${contrastRatio(band, text).toFixed(2)}`);
  }
  assert.equal(bandColors("red;}")["--band"], "#2f5bea");
});

test("a store item is on sale from its start date through its end date", () => {
  const item = { on: "on", start_date: "2026-11-01", end_date: "2026-11-30" };
  assert.deepEqual(["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"].map((day) => forSale(item, day)), [false, true, true, false]);
  assert.ok(forSale({ on: "on" }, "2026-12-26"));
  assert.ok(!forSale({ ...item, on: "" }, "2026-11-10"));
});

test("Admins manage an empty Store in Transactions and can shop separately as parents", () => {
  const site = { roles: ["admin"], family_roles: ["parent"] };
  const transactions = toolGroups(homeTools(site)).find((g) => g.name === "Transactions");
  assert.deepEqual(transactions.tools.map((t) => t.label), ["Registration", "Billing", "Store"]);
  assert.ok(!homeTools(site).some((t) => t.action === "store"));
  const stocked = { ...site, info: { store: [{ on: "on" }] } };
  assert.deepEqual(homeTools(stocked).filter((t) => t.label === "Store").map((t) => t.action), ["manage_store", "store"]);
});

test("a club's plan leaves out Web Builder, Team Albums and the Store", () => {
  const site = { site_id: "c1", roles: ["admin"], info: { store: [{ on: "on" }] } };
  const actions = (s) => homeTools(s).map((t) => t.action);
  assert.ok(actions(site).includes("pages"));
  const limited = { ...site, plan: { limits: { site_builder: false, albums: false, store: false } } };
  assert.ok(actions(limited).includes("manage_store")); // Existing items remain visible.
  assert.ok(!actions({ ...limited, info: {} }).includes("manage_store"));
  for (const gone of ["pages", "team_albums", "store"]) assert.ok(!actions(limited).includes(gone), gone);
});

test("planRows: what to clean up before a smaller plan, and when it fits", () => {
  assert.deepEqual(planRows(null), []);
  const over = { what: "teams", label: "teams (seasons not over yet)", used: 3, limit: 2 };
  const space = { what: "storage_gb", label: "GB of album photos and videos", used: 2.345, limit: 1 };
  const rows = planRows({ wanted: { plan_id: "s", name: "Small", over: [over, space] }, current: { plan_id: "p", name: "Pro", over: [] } });
  assert.deepEqual(rows.map((r) => [r.title, r.action]), [
    ["3 teams (seasons not over yet): the Small plan allows 2", "teams"],
    ["2.3 GB of album photos and videos: the Small plan allows 1", "schedule"],
  ]);
  const ready = planRows({ wanted: { plan_id: "s", name: "Small", over: [] } });
  assert.equal(ready[0].title, "The club fits the Small plan now");
  assert.equal(ready[0].action, undefined);
  assert.equal(planRows({ current: { plan_id: "p", name: "Basic", over: [over] } })[0].detail, "No new ones until the club is under its plan");
});
