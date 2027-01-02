import assert from "node:assert/strict";
import { test } from "node:test";
import { attention, periodDates, revenue } from "../../team-manager/club-operations/frontend/revenue.js";

const club = {
  programs: [{ program_id: "p1", name: "Spring" }, { program_id: "p2", name: "Camp" }],
  registrations: [{ registration_id: "r1", program_id: "p1" }, { registration_id: "r2", program_id: "p2" }],
  schedules: [{ schedule_id: "s1", description: "Dues" }],
};
let n = 0;
const entry = (kind, cents, date, more = {}) => {
  n += 1;
  return { entry_id: `e${n}`, kind, amount_cents: cents, date, created_at: n, family_id: "f1", ...more };
};
const received = (rows) => Object.fromEntries(rows.map((r) => [r.name, r.received_cents]));

test("a payment counts for the program whose charge it covers, oldest first", () => {
  const entries = [
    entry("charge", 100, "2026-01-01", { registration_id: "r1" }), entry("charge", 50, "2026-02-01", { monthly_registration_id: "r2" }),
    entry("charge", 30, "2026-03-01", { schedule_id: "s1" }), entry("charge", 20, "2026-04-01"),
    entry("payment", 120, "2026-02-05"), entry("credit", 30, "2026-02-06"), entry("payment", 10, "2026-03-02"), entry("payment", 99, "2026-03-02", { voided_at: 1 }),
  ];
  const rows = revenue(entries, club, ["", ""]);
  assert.deepEqual(received(rows), { Spring: 100, Camp: 20, Dues: 10, "Other bills": 0 });
  assert.deepEqual(rows.map((r) => [r.name, r.credited_cents, r.owed_cents]), [["Spring", 0, 0], ["Camp", 30, 0], ["Dues", 0, 20], ["Other bills", 0, 20]]);
  // Money counts in the month it came in, billing in the month it was billed.
  const march = revenue(entries, club, ["2026-03-01", "2026-03-31"]);
  assert.deepEqual(march.map((r) => [r.name, r.billed_cents, r.received_cents]), [["Dues", 30, 10], ["Other bills", 0, 0]]);
});

test("paid ahead, refunds, gifts and sales add up to the money received", () => {
  const entries = [
    entry("charge", 100, "2026-01-01", { registration_id: "r1" }), entry("payment", 150, "2026-01-02"), entry("refund", 70, "2026-01-03"),
    entry("donation", 25, "2026-01-04", { family_id: "" }), entry("donation", 5, "2026-01-04", { purpose: "support" }), entry("sale", 40, "2026-01-05", { family_id: "" }),
  ];
  const rows = revenue(entries, club, ["", ""]);
  assert.deepEqual(received(rows), { Spring: 80, "Store sales": 40, Donations: 25, "Support payments": 5 });
  assert.equal(rows.find((r) => r.name === "Spring").owed_cents, 20);
  // A deleted registration's charge goes by its description.
  assert.equal(revenue([entry("charge", 9, "2026-01-01", { registration_id: "x", description: "Camp · 14U registration" })], club, ["", ""])[0].key, "program:p2");
});

test("what needs attention, most urgent first", () => {
  const charge = (cents, date, due, more) => entry("charge", cents, date, { due_date: due, paid_cents: 0, description: "Dues", ...more });
  const entries = [
    charge(100, "2026-12-01", "2026-12-10", { paid_cents: 40 }), charge(50, "2026-12-01", "2026-12-20"),
    charge(70, "2026-12-20", "2026-12-30", { family_id: "f2" }), charge(70, "2026-12-20", "2027-02-01", { family_id: "f2" }),
    charge(80, "2026-11-01", "", { family_id: "f3" }), charge(80, "2026-12-20", "", { family_id: "f3" }),
    charge(10, "2026-12-01", "2026-12-02", { family_id: "f4", paid_cents: 10 }),
  ];
  const failed = [entry("failed", 30, "2026-12-24", { outcome: "declined", family_id: "f2" }), entry("failed", 30, "2026-12-01", { outcome: "declined", family_id: "f3" })];
  const rows = attention(entries, failed, "2026-12-26");
  assert.deepEqual(rows.map((r) => [r.kind, r.family_id, r.amount_cents, r.days]), [["overdue", "f1", 110, 16], ["declined", "f2", 30, 2], ["unpaid", "f3", 80, 55], ["soon", "f2", 70, 4]]);
  assert.equal(attention([...entries, entry("payment", 5, "2026-12-25", { family_id: "f2" })], failed, "2026-12-26").some((r) => r.kind === "declined"), false);
});

test("periods", () => {
  assert.deepEqual(periodDates("last_month", "2027-01-15"), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual(periodDates("year", "2026-12-26"), ["2026-01-01", "2026-12-31"]);
});
