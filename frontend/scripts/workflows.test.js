import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { FAMILY_ROLES, RELATIONSHIPS, ROLE_ORDER } from "../src/constants.js";
import { addonHelps, againstBaseline, baseline, byUrgency, clubPriceCents, customPlan, customPrice, managerRoute, offerText, planSummary, priceLabel, setOffer, startCustom } from "../src/buying.js";
import { homeTools, mySchedule, scheduleSources, toolGroups } from "../src/home.js";
import { relationshipField, seesFiles, seesStatement } from "../src/familyAccess.js";
import { ACTIONS, WORKSPACES, clubRoles, openActions, workspaceBySlug, workspaceHref } from "../src/workspaces.js";

// node --test scripts/workflows.test.js
//
// Role workflows (docs/workflows/*.md), the editor's side: which screens
// each role gets, as Home shows them (presentation only; the Lambdas decide
// what each role may do: backend/tests/test_workflows.py). One `describe`
// per role page; test names start with the step they cover.
//
// A step planned later is a skipped test ({ skip: "Planned: ..." }) holding
// the assertion it should pass once built (none now: all built 2026-12-27).

const sorted = (list) => [...list].sort((a, b) => a.localeCompare(b));
const actions = (role, teamParent = false, pending = false) => sorted(openActions(role, teamParent, pending));
const homeActions = (site) => sorted(homeTools({ site_id: "club1", ...site }).map((t) => t.action));

describe("Platform Admin (platform-admin.md)", () => {
  test("not a club role: nothing on a club's Home", () => {
    assert.deepEqual(homeActions({ roles: ["platform_admin"] }), []);
    assert.ok(!ROLE_ORDER.includes("platform_admin"));
  });

  test("02 a Platform Admin login that lands in Platform", () => {
    assert.equal(WORKSPACES.platform_admin.slug, "platform"); // #/platform
  });

  test("06, 08 Platform › Management: organizations, their clubs and Club Managers on one tab", () => {
    assert.equal(ACTIONS.clubs.label, "Management");
    assert.ok(!WORKSPACES.platform_admin.actions.includes("entities"));
    assert.ok(!WORKSPACES.platform_admin.actions.includes("club_managers"));
  });

  test("09-10 Purchases are reviewed in Platform › Management (no Purchases tab)", () => {
    assert.ok(!WORKSPACES.platform_admin.actions.includes("purchases"));
  });
});

describe("Club Manager (club-manager.md)", () => {
  test("01 Buy a club, once a plan is on sale", () => {
    setOffer({ plans: [{ plan_id: "p", price_cents: 50000 }], from_cents: 50000 });
    assert.equal(priceLabel(clubPriceCents()), "$500");
    assert.deepEqual(managerRoute("#/register"), { name: "manager", step: "buy", purchaseId: "" });
    setOffer({}); // none on sale: registering a club stays
    assert.equal(managerRoute("#/register"), null);
    assert.equal(managerRoute("#/manager/pay/p-1").purchaseId, "p-1");
  });

  const PRICES = { base: null, site_builder: 2000, store: 7500, albums: null, families: { per: 25, cents: 2500, unlimited: null }, storage_gb: { per: 10, cents: null, unlimited: null },
    retention: {}, own_domain: null, integrations: {} };

  test("A bundle against default prices", () => {
    const only = { price_cents: 1500, limits: { site_builder: true, families: 0, retention_days: 90, clubs: 1 } };
    const base = baseline(only, PRICES);
    assert.equal(base.cents, 2000); // the Website alone, at $20
    assert.deepEqual(base.missing.map((m) => m.key), ["families"]);
    assert.equal(againstBaseline(1500, base.cents), "$5 (25%) less than default prices");
    assert.equal(baseline({ limits: { ...only.limits, clubs: 3 } }, PRICES).cents, 6000); // one price for three clubs
    assert.equal(baseline({ limits: { ...only.limits, clubs: 3, clubs_min: 2 } }, PRICES).cents, 2000); // priced per club
  });

  test("Pick and choose adds up its options", () => {
    const start = startCustom(PRICES);
    assert.equal(customPrice(start, PRICES).cents, 2500); // 25 families
    assert.equal(customPrice({ ...start, families: 26, store: true }, PRICES).cents, 12500);
    const prices = { ...PRICES, storage_gb: { per: 100, cents: 1000, unlimited: null } };
    const empty = customPlan(startCustom(prices), { prices });
    assert.equal(empty.limits.storage_gb, 0);
    assert.equal(empty.limits.albums, false);
    assert.equal(empty.price_cents, 2500);
    const selected = customPlan({ ...start, storage_gb: 200 }, { prices });
    assert.equal(selected.limits.albums, true);
    assert.equal(selected.price_cents, 4500);
    const renewal = startCustom(prices, selected.limits);
    assert.equal(renewal.storage_gb, 200);
    assert.equal(customPlan({ ...renewal, storage_gb: 0 }, { prices }).limits.albums, false);
    setOffer({ plans: [], custom: { prices: PRICES }, from_cents: 2000 });
    assert.equal(offerText(), "from $20 a year");
    setOffer({});
  });

  test("Renewing leaves out add-ons the bundle covers", () => {
    assert.equal(addonHelps({ store: 1 }, { store: false }), true);
    assert.equal(addonHelps({ store: 1 }, { store: true }), false);
    assert.equal(addonHelps({ storage_gb: 10 }, { albums: true, storage_gb: 0 }), false); // no limit already
  });

  test("Package summaries ignore legacy team limits", () => {
    const limits = { teams: 5, families: 100, retention_days: 90 };
    assert.doesNotMatch(planSummary(limits).join(" "), /teams/i);
    for (const clubs_min of [0, 1]) {
      const summary = planSummary({ ...limits, clubs: 3, clubs_min });
      assert.ok(summary.includes("100 families"));
      assert.doesNotMatch(summary.join(" "), /teams/i);
    }
  });

  test("04 what needs paying comes first", () => {
    const club = (name, status, paid_through) => ({ name, status, paid_through });
    const order = byUrgency([club("D", "paid", "2028-01-01"), club("C", "due", "2027-01-10"), club("B", "unpaid"), club("A", "stopped", "2026-01-01")]);
    assert.deepEqual(order.map((c) => c.name), ["A", "B", "C", "D"]);
  });

  test("04-07 only pays for clubs (My Clubs) and manages their Admins", () => {
    assert.deepEqual(actions("club_manager"), sorted(["staff", "profile"]));
    assert.equal(WORKSPACES.club_manager.slug, "manager");
  });
});

describe("Admin (admin.md)", () => {
  test("04-19 every club screen: Club Info, Web Builder, Content, Sponsors, Teams, Players, Parents, Registration, Messages, Edit Access, Sign-ups, Billing, Store, Tasks, Activity", () => {
    assert.deepEqual(actions("admin"), sorted([
      "tasks", "info", "pages", "schedule", "sponsors", "teams", "players", "parents", "registration",
      "messages", "staff", "signups", "team_albums", "billing", "manage_store", "activity", "profile",
    ]));
    const ws = WORKSPACES.admin;
    for (const flag of ["scheduleAll", "teamsAll", "pages", "publish"]) assert.equal(ws[flag], true, flag);
  });

  test("Home groups the tools", () => {
    const groups = toolGroups(homeTools({ site_id: "club1", roles: ["admin"] })).map((g) => g.key);
    assert.deepEqual(groups, ["settings", "website", "money", "teams", "communication"]);
  });

  test("an admin who is also a parent keeps both sets", () => {
    const tools = homeTools({ site_id: "club1", roles: ["admin"], family_roles: ["parent"] });
    assert.ok(tools.some((t) => t.role === "parent" && t.action === "family"));
    assert.ok(tools.some((t) => t.role === "admin" && t.action === "billing"));
    assert.ok(tools.some((t) => t.role === "parent" && t.label === "My billing"));
  });

  test("Admins change Billing, as Accounting does", () => {
    assert.equal(WORKSPACES.admin.describe.billing, WORKSPACES.accounting.describe.billing);
  });
});

describe("Web Builder (web-builder.md)", () => {
  test("02-11 the Web Builder only: pages, look, publishing", () => {
    assert.deepEqual(actions("site_builder"), sorted(["pages", "messages", "profile"]));
    assert.equal(WORKSPACES.site_builder.pages, true);
    assert.equal(WORKSPACES.site_builder.publish, true);
    assert.ok(!WORKSPACES.site_builder.scheduleAll);
  });

  test("no Club Info, teams, schedule or news", () => {
    for (const a of ["info", "teams", "schedule"]) assert.ok(!actions("site_builder").includes(a), a);
  });
});

describe("Content Editor (content-editor.md)", () => {
  test("02-08 Content for every team", () => {
    assert.ok(actions("content_editor").includes("schedule"));
    assert.ok(WORKSPACES.content_editor.scheduleAll);
    assert.ok(!WORKSPACES.content_editor.pages);
  });

  test("02 Sponsors moved to the Admin", () => {
    assert.ok(!actions("content_editor").includes("sponsors"));
    assert.ok(actions("admin").includes("sponsors"));
  });
});

describe("Accounting (accounting.md)", () => {
  test("03-11 Registration (fees), Billing and Tasks", () => {
    assert.deepEqual(actions("accounting"), sorted(["tasks", "registration", "billing", "messages", "profile"]));
  });

  test("Home puts Registration and Billing under Transactions", () => {
    const groups = toolGroups(homeTools({ site_id: "club1", roles: ["accounting"] }));
    assert.deepEqual(groups.find((g) => g.name === "Transactions").tools.map((t) => t.action), ["registration", "billing"]);
  });

  test("03, 06 manages registrations, no fees", () => {
    assert.doesNotMatch(WORKSPACES.accounting.describe.registration, /fees/i);
    assert.match(WORKSPACES.accounting.describe.registration, /Accept/);
  });
});

describe("Scorekeeper (scorekeeper.md)", () => {
  test("02-05 only Scores: their teams' games, no other club screens", () => {
    assert.deepEqual(actions("scorekeeper"), ["scores"]);
    assert.equal(WORKSPACES.scorekeeper.scores, true);
    assert.ok(!WORKSPACES.scorekeeper.scheduleAll);
  });

  test("06 scores only", () => {
    assert.match(ACTIONS.scores.description, /scores/i);
    assert.doesNotMatch(ACTIONS.scores.description, /add/i);
  });

  test("07 not staff: a family role from the club list, no My Staff Profile, no staff week", () => {
    assert.ok(!ROLE_ORDER.includes("scorekeeper"));
    assert.ok(FAMILY_ROLES.includes("scorekeeper"));
    const site = { site_id: "s", roles: [], family_roles: ["scorekeeper"] };
    assert.deepEqual(homeActions(site), ["scores"]);
    assert.ok(!actions("scorekeeper").includes("profile"));
    assert.equal(scheduleSources(site).staff, false); // no club GET: they aren't staff
  });
});

describe("Team Manager (team-manager.md)", () => {
  test("01 the role exists, after Content Editor", () => {
    assert.ok(ROLE_ORDER.includes("team_manager"));
    assert.equal(WORKSPACES.team_manager.slug, "team-manager");
    assert.equal(workspaceBySlug("team-manager"), "team_manager");
  });

  test("02-09 teams, players and messages for assigned teams", () => {
    assert.deepEqual(actions("team_manager"), sorted(["teams", "players", "messages", "team_albums", "profile"]));
    assert.ok(!WORKSPACES.team_manager.teamsAll && !WORKSPACES.team_manager.scheduleAll);
    assert.match(WORKSPACES.team_manager.describe.players, /files/);
  });

  test("their teams' games on Home, not the club's", () => {
    const club = { roles: ["team_manager"], teams: [{ team_id: "a", manager_emails: ["tm@example.com"] }, { team_id: "b" }],
      schedule: [{ game_id: "1", team_id: "a", date: "2027-01-02" }, { game_id: "2", team_id: "b", date: "2027-01-02" }] };
    assert.deepEqual(mySchedule({ club, email: "TM@example.com", clubWide: false }).events.map((e) => e.game_id), ["1"]);
    assert.equal(scheduleSources({ site_id: "s", roles: ["team_manager"] }).staff, true);
  });
});

describe("Coach (coach.md)", () => {
  test("03-12 their teams: schedule, team page, roster, messages, sign-ups", () => {
    assert.deepEqual(actions("coach"), sorted(["schedule", "teams", "players", "messages", "signups", "team_albums", "profile"]));
    assert.ok(!WORKSPACES.coach.scheduleAll && !WORKSPACES.coach.teamsAll);
  });

  test("05 no player files for coaches", () => {
    assert.doesNotMatch(WORKSPACES.coach.describe.players, /files/);
  });

  test("a coach who is also a parent: messages and sign-ups are shared", () => {
    const shared = toolGroups(homeTools({ site_id: "club1", roles: ["coach"], family_roles: ["parent"] })).find((g) => g.key === "shared");
    assert.deepEqual(shared.tools.map((t) => t.action), ["messages", "signups", "team_albums"]);
  });
});

describe("Team Parent (team-parent.md)", () => {
  test("03 My Team only with the flag", () => {
    assert.ok(!actions("parent").includes("team"));
    assert.ok(actions("parent", true).includes("team"));
    assert.ok(homeActions({ family_roles: ["parent"], team_parent: true }).includes("team"));
  });

  test("old team-parent links open the parent workspace", () => {
    assert.equal(workspaceBySlug("team-parent"), "parent");
  });

  test("11-14 team albums: the whole team has them, under Communications", () => {
    for (const role of ["parent", "player", "coach", "team_manager", "admin"]) assert.ok(WORKSPACES[role].actions.includes("team_albums"), role);
    assert.ok(!WORKSPACES.site_builder.actions.includes("team_albums")); // never on the website
    assert.match(ACTIONS.team_albums.description, /never on the website/);
  });
});

describe("Parent (parent.md)", () => {
  test("04 waiting for approval: Registration, Billing and Cart only", () => {
    assert.deepEqual(actions("parent", false, true), sorted(["registration", "billing", "cart"]));
    assert.deepEqual(actions("parent", true, true), sorted(["registration", "billing", "cart"]));  // no My Team either
  });

  test("05-15 approved: family, players, messages, registration, sign-ups, billing, store, cart", () => {
    assert.deepEqual(actions("parent"), sorted(["family", "players", "messages", "registration", "signups", "team_albums", "billing", "store", "cart"]));
    assert.ok(WORKSPACES.parent.family);
  });

  test("07 Store shows only while something is for sale", () => {
    const today = new Date().toLocaleDateString("en-CA");
    assert.ok(!homeActions({ family_roles: ["parent"] }).includes("store"));
    assert.ok(homeActions({ family_roles: ["parent"], info: { store: [{ on: "on", start_date: today }] } }).includes("store"));
  });

  test("routes: parent screens open at #/sites/<id>/parent/<action>", () => {
    assert.equal(workspaceHref("club1", "parent", "registration"), "#/sites/club1/parent/registration");
  });
});

describe("Alternate contact (alternate-contact.md)", () => {
  test("01-10 today: the same parent workspace (the Lambdas limit edits)", () => {
    assert.deepEqual(clubRoles({ family_roles: ["parent"] }), ["parent"]);
  });

  test("06 the statement only for a Spouse, Mother or Father (the club list's `statement`)", () => {
    assert.ok(!homeActions({ family_roles: ["parent"], statement: false }).includes("billing"));
    assert.ok(homeActions({ family_roles: ["parent"], statement: true }).includes("billing"));
    const family = { parent: { email: "dan@x.com" }, contacts: [
      { email: "fran@x.com", relationship: "mother", can_sign_in: true },
      { email: "gran@x.com", relationship: "Grandparent", can_sign_in: true }] };
    assert.ok(seesStatement(family, "dan@x.com") && seesStatement(family, "Fran@x.com"));
    assert.ok(!seesStatement(family, "gran@x.com"));
  });

  test("files: the original parent only", () => {
    const family = { parent: { email: "dan@x.com" }, contacts: [{ email: "fran@x.com", relationship: "Mother", can_sign_in: true }] };
    assert.ok(seesFiles(family, "dan@x.com"));
    assert.ok(!seesFiles(family, "fran@x.com"));
  });

  test("09 relationship is a pick list; old free text stays listed until changed", () => {
    assert.deepEqual(RELATIONSHIPS, ["Spouse", "Mother", "Father", "Grandparent", "Guardian", "Other"]);
    const values = (f) => f.options.map(([v]) => v);
    assert.deepEqual(values(relationshipField("Aunt")), ["", "Aunt", ...RELATIONSHIPS]);
    assert.deepEqual(values(relationshipField("mother")), ["", ...RELATIONSHIPS]);
    assert.equal(relationshipField("", { disabled: true }).disabled, true);
  });
});

describe("Player (player.md)", () => {
  test("04-08 My Profile and Messages only", () => {
    assert.deepEqual(actions("player"), sorted(["me", "messages", "team_albums"]));
    assert.ok(WORKSPACES.player.family);
    assert.match(WORKSPACES.player.describe.messages, /announcements/i);
  });

  test("family roles come after staff roles", () => {
    assert.deepEqual(clubRoles({ roles: ["coach"], family_roles: ["player", "parent"] }), ["coach", "parent", "player"]);
  });
});

describe("Sponsor (sponsor.md)", () => {
  test("01-09 a Sponsor workspace: only their sponsorship, posts and receipts", () => {
    assert.ok(FAMILY_ROLES.includes("sponsor"));
    assert.deepEqual(actions("sponsor"), ["sponsorship"]);
    assert.equal(workspaceBySlug("sponsor"), "sponsor");
    assert.deepEqual(clubRoles({ roles: [], family_roles: ["sponsor"] }), ["sponsor"]);
  });
});

describe("Supporter and Visitor (supporter.md, visitor.md)", () => {
  test("no club role: nothing on Home (they give and buy from the public site's Give and Store)", () => {
    assert.deepEqual(homeTools({ site_id: "club1" }), []);
    assert.deepEqual(clubRoles({}), []);
  });
});
