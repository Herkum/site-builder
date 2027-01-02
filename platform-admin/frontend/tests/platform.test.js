// node --test platform-admin/frontend/tests/*.test.js (from the repo root)
//
// Platform Admin's words and small rules (platform.js), the copy made by the
// refactor (platform-admin/architecture.md). drift.test.js keeps it the same
// as the original the app still uses.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import * as copy from "../platform.js";

describe("Platform Admin words (platform.js copy)", () => {
  test("a name typed to confirm ignores capitals and extra spaces, never empty", () => {
    assert.ok(copy.sameName("  e2e   HOOPS ", "E2E Hoops"));
    assert.ok(!copy.sameName("", ""));
    assert.ok(!copy.sameName("E2E Hoop", "E2E Hoops"));
  });

  test("what a purchase was, in a line", () => {
    assert.equal(copy.purchaseWhat({ kind: "club", clubs: 3, plan: { name: "Team" } }), "New club · 3 clubs · Team");
    assert.equal(copy.purchaseWhat({ kind: "more", add_clubs: 2, plan: { name: "Team" } }), "2 more clubs · Team");
    assert.equal(copy.purchaseWhat({ kind: "addon", quantity: 2, addon: { name: "25 more families" } }), "2 × 25 more families");
    assert.equal(copy.purchaseWhat({ kind: "change", from_plan: { name: "Basic" }, plan: { name: "Plus" } }), "Moved from Basic · Plus");
  });

  test("what a refund takes back", () => {
    assert.match(copy.refundText({ kind: "club", club: "Hoops" }), /taken back from Hoops/);
    assert.match(copy.refundText({ kind: "change", club: "Hoops", from_plan: { name: "Basic" } }), /back to the Basic bundle/);
  });

  test("how it was paid", () => {
    assert.equal(copy.paidWith({ amount_cents: 0 }), "nothing to pay");
    assert.equal(copy.paidWith({ amount_cents: 100, last4: "4242" }), "Card ending 4242");
    assert.equal(copy.paidWith({ amount_cents: 100, method: "check", reference: "1001" }), "Check (1001)");
  });

  test("a club's state", () => {
    assert.equal(copy.clubState({ takedown: {} })[0], "Taken down");
    assert.equal(copy.clubState({ approval: "pending" })[0], "Waiting for approval");
    assert.equal(copy.clubState({ published_at: 1 })[0], "Live");
    assert.equal(copy.clubState({})[0], "Draft");
  });

  test("a discount code's state on a given day", () => {
    const code = { active: true, max_uses: 2, uses: 0, starts: "2027-01-01", ends: "2027-01-31" };
    assert.equal(copy.codeState(code, "2026-12-31"), "Not started");
    assert.equal(copy.codeState(code, "2027-01-15"), "Usable");
    assert.equal(copy.codeState(code, "2027-02-01"), "Ended");
    assert.equal(copy.codeState({ ...code, uses: 2 }, "2027-01-15"), "Used up");
    assert.equal(copy.codeState({ ...code, active: false }, "2027-01-15"), "Disabled");
    assert.equal(copy.codeOff({ kind: "percent", percent: 20 }), "20% off");
    assert.equal(copy.codeOff({ kind: "amount", amount_cents: 2500 }), "$25.00 off");
  });

  test("prices typed in forms: empty is no price, 0 is free", () => {
    assert.equal(copy.centsText(null), "");
    assert.equal(copy.centsText(0), "0");
    assert.equal(copy.centsText(1250), "12.5");
  });
});
