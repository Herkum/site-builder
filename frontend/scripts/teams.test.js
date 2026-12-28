import test from "node:test";
import assert from "node:assert/strict";
import { divisionOptions, playersGroupAllowed, teamsFor } from "../src/teams.js";

// node --test scripts/teams.test.js (the backend's twin: test_messages_no_players_group_for_13u_and_younger)

test("Players + Coaches is for 14U and older, and divisions without an age", () => {
  const allowed = (division) => playersGroupAllowed({ division });
  assert.deepEqual(["14U", "U14", "Under 14", "Girls 16U", "Varsity", ""].map(allowed), new Array(6).fill(true));
  assert.deepEqual(["13U", "U13", "Under 13", "12 & Under", "U-10"].map(allowed), new Array(5).fill(false));
});

test("divisions are 7U to 17U, plus one saved before", () => {
  const names = (...kept) => divisionOptions(...kept).map(([v]) => v);
  assert.equal(names().join(" "), "7U 8U 9U 10U 11U 12U 13U 14U 15U 16U 17U");
  assert.equal(names("Varsity", "14U", "").length, 12);
});

test("teams an accepted child may join", () => {
  const teams = [
    { team_id: "a", division: "14U", season_id: "s1" }, { team_id: "b", division: "14u", season_id: "s1" },
    { team_id: "c", division: "14U", season_id: "old" }, { team_id: "d", division: "12U" }];
  const ids = (prog, division) => teamsFor(prog, division, teams).map((l) => l.map((t) => t.team_id));
  const program = { season_id: "s1" };
  assert.deepEqual(ids(program, { name: "14U" }), [["a", "b"], []]);
  assert.deepEqual(ids(program, { name: "12U Boys" }), [[], ["d"]]);
  assert.deepEqual(ids(program, { name: "14U", team_id: "c" }), [["c", "a", "b"], []]);
  assert.deepEqual(ids(program, { name: "9U" }), [[], []]);
});
