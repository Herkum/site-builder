// Before the run: a throwaway club built through the deployed API, with one
// test person per role (e2e/support.js PEOPLE). Saved to e2e/.state/club.json
// for the specs; global-teardown.js deletes it.
//
// Every staff and family invite goes to the test inbox (`email_test_to`,
// infra/email.tf): about a dozen emails a run.
import { mkdirSync, writeFileSync } from "node:fs";
import { ME, PEOPLE as P, STATE_FILE, api, must } from "./support.js";

const iso = (date) => date.toISOString().slice(0, 10);

// Clubs an earlier run left behind (a crash before teardown): only ours.
async function removeLeftovers() {
  const { status, body } = await api(P.admin, "GET", "/sites");
  if (status !== 200) return;
  for (const club of body.filter((c) => (c.slug || "").startsWith("e2e-") && (c.roles || []).includes("admin"))) {
    await api(P.admin, "DELETE", `/sites/${club.site_id}`);
  }
}

// While bundles are on sale only Platform Admins and people given a free
// set-up make clubs: you (a Platform Admin) give the test admin one, unless
// an earlier run's is still unused. Each one emails the test inbox.
async function freeSetUp() {
  const { grants = [] } = await must(ME, "GET", "/platform/purchases");
  if (!grants.some((g) => g.email === P.admin && g.status === "granted")) {
    await must(ME, "POST", "/platform/grants", { email: P.admin });
  }
}

export default async function globalSetup() {
  await removeLeftovers();
  await freeSetUp();
  const slug = `e2e-${Date.now().toString(36)}`;
  // Every club belongs to an organization: the same one each run (the test
  // admin's own, found by name and type).
  const made = await must(P.admin, "POST", "/sites", { name: "E2E Hoops", slug, entity: { name: "E2E Hoops LLC", kind: "business" } });
  const sid = made.site.site_id;
  const club = (path) => `/sites/${sid}${path}`;

  // Staff (Edit Access), one per role. Not Club Manager: that comes from
  // buying a club or from a Platform Admin (the club's maker, P.admin, is one).
  for (const [email, roles] of [
    [P.web, ["site_builder"]], [P.content, ["content_editor"]],
    [P.accounting, ["accounting"]], [P.coach, ["coach"]],
    [P.teamManager, ["team_manager"]],
  ]) {
    await must(P.admin, "POST", club("/staff"), { email, roles });
  }

  // A season (future dates; registration open from today) and two teams.
  const now = new Date();
  // Registration opens on today's date at UTC-12, the earliest anywhere: the
  // seasons Lambda's floor, and never after the club's own day (the UTC date
  // is tomorrow's in Pacific time from 4pm, when registration wasn't open yet).
  const earliestToday = new Date(now.getTime() - 12 * 3600000);
  const start = new Date(now.getTime() + 30 * 86400000);
  const end = new Date(now.getTime() + 150 * 86400000);
  const season = await must(P.admin, "POST", club("/seasons"), {
    name: "E2E Season", start_date: iso(start), end_date: iso(end), registration_opens: iso(earliestToday), registration_closes: iso(end),
  });
  // Blue: coached, managed and scored (the Scorekeeper is a tag, not
  // staff); Gold has none of them.
  const blue = await must(P.admin, "POST", club("/teams"), {
    name: "Blue", season_id: season.season_id, division: "12U", coach_emails: [P.coach],
    manager_emails: [P.teamManager], scorekeeper_emails: [P.scorekeeper],
  });
  const gold = await must(P.admin, "POST", club("/teams"), { name: "Gold", season_id: season.season_id, division: "14U" });

  // Players: Sam (13+, signs in without a parent's approval) and Jo.
  const sam = await must(P.admin, "POST", club("/players"), {
    team_id: blue.team_id, first_name: "Sam", last_name: "Lee", email: P.player, birth_date: "2012-05-01", number: "7",
  });
  const jo = await must(P.admin, "POST", club("/players"), { team_id: blue.team_id, first_name: "Jo", last_name: "Park" });

  // Families: the Lees (a parent and a sign-in contact) and the Parks (the Team Parent).
  const lees = await must(P.admin, "POST", club("/families"), {
    parent: { name: "Dan Lee", relationship: "Father", email: P.parent, phone: "555-0101" },
    contacts: [{ name: "Fran Lee", relationship: "Mother", email: P.contact, phone: "555-0102", can_sign_in: true, notify: true },
      { name: "Ann Lee", relationship: "Other", email: P.aunt, can_sign_in: true, notify: true }],
    player_ids: [sam.player_id],
  });
  await must(P.admin, "POST", club("/families"), { parent: { name: "Erin Park", email: P.teamParent }, player_ids: [jo.player_id] });
  await must(P.admin, "PUT", club(`/teams/${blue.team_id}`), { team_parent_emails: [P.teamParent] });

  // The schedule (tomorrow, so it's in Home's week): a game and a practice
  // for Blue, a club-wide event.
  const soon = iso(new Date(now.getTime() + 86400000));
  const game = await must(P.admin, "POST", club("/schedule"), { team_id: blue.team_id, date: soon, time: "18:00", opponent: "Hawks" });
  await must(P.admin, "POST", club("/schedule"), { kind: "practice", team_id: blue.team_id, date: soon, time: "16:00" });
  await must(P.admin, "POST", club("/schedule"), { kind: "event", team_id: "", title: "Picture day", date: soon });

  // An open program, a store item, non-profit (donations), a family bill.
  const program = await must(P.admin, "POST", club("/programs"), {
    name: "E2E Spring", status: "open", season_id: season.season_id, fee_cents: 15000, divisions: [{ name: "12U" }],
  });
  await must(P.admin, "PUT", club(""), {
    info: { email: "club@example.com", nonprofit: "on", store: [{ name: "Team shirt", price_cents: 2500, on: "on" }] },
  });
  // A sponsorship anyone signed in can buy (Sponsor packages' Buy).
  await must(P.admin, "PUT", club("/sponsor-tiers"), {
    levels: [{ name: "E2E Banner", price_cents: 50000, event_limit: 2, message_limit: 200 }],
  });
  // A bill, recorded by Accounting.
  const billing = await api(P.accounting, "POST", club("/billing"), {
    kind: "charge", family_id: lees.family_id, amount_cents: 5000, description: "Tournament", date: iso(now),
  });

  // Published, when the platform allows it (approval is off unless
  // platform_admins is set).
  const published = (await api(P.admin, "POST", club("/publish"))).status === 200;

  mkdirSync(new URL("./.state/", import.meta.url), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({
    siteId: sid, slug, published, seasonId: season.season_id,
    teams: { blue: blue.team_id, gold: gold.team_id },
    players: { sam: sam.player_id, jo: jo.player_id },
    families: { lees: lees.family_id },
    gameId: game.game_id, programId: program.program_id, billed: billing.status === 201,
  }, null, 2));
}
