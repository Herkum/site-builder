// node --test common/frontend/tests/*.test.js (from the repo root)
//
// The shared pieces' rules (common/README.md). The React pieces
// (confirm.jsx, plans.jsx) are covered by drift.test.js and the build.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { day, moment } from "../dates.js";
import { sameName } from "../names.js";
import { purchaseWhat } from "../purchases.js";

describe("Shared pieces", () => {
  test("dates: a dash when there's none, else the year is in it", () => {
    assert.equal(day(0), "—");
    assert.equal(moment(undefined), "—");
    const at = Date.UTC(2027, 0, 15, 20, 0);
    assert.match(day(at), /2027/);
    assert.match(moment(at), /2027/);
  });

  test("a name typed to confirm: capitals and spaces don't matter, empty never matches", () => {
    assert.ok(sameName("  e2e   HOOPS ", "E2E Hoops"));
    assert.ok(!sameName("", ""));
    assert.ok(!sameName("E2E Hoop", "E2E Hoops"));
  });

  test("what a purchase was, in a line", () => {
    assert.equal(purchaseWhat({ kind: "club", clubs: 3, plan: { name: "Team" } }), "New club · 3 clubs · Team");
    assert.equal(purchaseWhat({ kind: "grant" }), "Free set-up");
    assert.equal(purchaseWhat({ kind: "addon", addon: { name: "Store" } }), "1 × Store");
  });
});
