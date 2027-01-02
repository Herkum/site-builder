// COPY of frontend/src/revenue.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Billing's figures worked out from the ledger (billing Lambda's entries):
// what needs attention, and what each program brought in.

const TRAILING_PARENS_RE = / \([^()]*\)$/;

const DAY = 86400000;
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const owed = (e) => e.amount_cents - (e.paid_cents || 0);

// What to act on, most urgent first, a line per family and kind:
// `overdue` (past its received-by date), `unpaid` (no such date, a month
// old), `declined` (a card, with nothing paid since), `soon` (within a week).
export function attention(entries, failed, today) {
  const rows = new Map();
  const add = (kind, e, date, cents) => {
    const key = `${kind}|${e.family_id}`;
    const row = rows.get(key) || { key, kind, family_id: e.family_id, date, amount_cents: 0, what: [] };
    row.amount_cents += cents;
    if (date < row.date) row.date = date;
    row.what.push([e.description, e.player_name].filter(Boolean).join(" · "));
    rows.set(key, row);
  };
  for (const e of entries) {
    if (e.kind !== "charge" || e.voided_at || !e.family_id || owed(e) <= 0) continue;
    if (e.due_date) {
      if (e.due_date < today) add("overdue", e, e.due_date, owed(e));
      else if (daysBetween(today, e.due_date) <= 7) add("soon", e, e.due_date, owed(e));
    } else if (daysBetween(e.date, today) >= 30) add("unpaid", e, e.date, owed(e));
  }
  for (const e of failed) {
    if (e.outcome !== "declined" || !e.family_id || daysBetween(e.date, today) > 14) continue;
    const since = entries.some((p) => p.kind === "payment" && !p.voided_at && p.family_id === e.family_id && (p.created_at || 0) > (e.created_at || 0));
    const key = `declined|${e.family_id}`;
    // The latest try only: they're all for the same money.
    if (!since && (!rows.has(key) || rows.get(key).date <= e.date)) {
      rows.set(key, { key, kind: "declined", family_id: e.family_id, date: e.date, amount_cents: e.amount_cents, what: [e.reason || e.description] });
    }
  }
  const order = ["overdue", "declined", "unpaid", "soon"];
  return [...rows.values()]
    .map((r) => ({ ...r, days: Math.abs(daysBetween(r.date, today)) }))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export const PERIODS = [["year", "This year"], ["month", "This month"], ["last_month", "Last month"], ["last_year", "Last year"], ["all", "All time"]];
// [first, last] day of a period ("" = no limit); days compare as text.
export function periodDates(period, today) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const text = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
  if (period === "month") return [`${today.slice(0, 7)}-01`, `${today.slice(0, 7)}-31`];
  if (period === "last_month") {
    const last = month === 1 ? text(year - 1, 12) : text(year, month - 1);
    return [`${last}-01`, `${last}-31`];
  }
  if (period === "year") return [`${year}-01-01`, `${year}-12-31`];
  if (period === "last_year") return [`${year - 1}-01-01`, `${year - 1}-12-31`];
  return ["", ""];
}

// Where a charge comes from: { key, name, type }.
function chargeSource(e, { programs, registrations, schedules }) {
  const registration = e.registration_id || e.monthly_registration_id;
  if (registration) {
    const id = e.program_id || registrations.find((r) => r.registration_id === registration)?.program_id;
    const written = (e.description || "").split(" · ")[0]; // a deleted registration's
    const program = programs.find((p) => (id ? p.program_id === id : p.name === written));
    return program ? { key: `program:${program.program_id}`, name: program.name, type: "Program" } : { key: `gone:${written}`, name: written || "Deleted program", type: "Program" };
  }
  if (e.schedule_id) {
    const name = schedules.find((s) => s.schedule_id === e.schedule_id)?.description || (e.description || "").replace(TRAILING_PARENS_RE, "");
    return { key: `schedule:${e.schedule_id}`, name, type: "Recurring bill" };
  }
  return { key: "other", name: "Other bills", type: "Bills" };
}

const AHEAD = { key: "ahead", name: "Paid ahead (not used yet)", type: "Credit" };
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byDue = (a, b) => byText(a.due_date || a.date, b.due_date || b.date) || (a.created_at || 0) - (b.created_at || 0);
const byDay = (a, b) => byText(a.date, b.date) || (a.created_at || 0) - (b.created_at || 0);

// Gifts and store sales: outside every family's balance. True if `e` is one.
function countGift(e, row, within) {
  if (e.kind === "donation") {
    const source = e.purpose === "support" ? { key: "support", name: "Support payments", type: "Giving" } : { key: "donation", name: "Donations", type: "Giving" };
    if (within(e.date)) row(source).received_cents += e.amount_cents;
    return true;
  }
  if (e.kind === "sale") {
    if (within(e.date)) row({ key: "sale", name: "Store sales", type: "Store" }).received_cents += e.amount_cents;
    return true;
  }
  return false;
}

// Money back: what was paid ahead first, then the last covered.
function refund(e, used, count) {
  let left = e.amount_cents;
  while (left > 0 && used.length) {
    const last = used.at(-1);
    const cents = Math.min(left, last.cents);
    if (last.charge) last.charge.left += cents;
    count(last.charge?.source || AHEAD, "payment", -cents, e.date);
    last.cents -= cents;
    left -= cents;
    if (!last.cents) used.pop();
  }
}

// A payment or credit covers the oldest charges left; the rest is paid ahead.
function cover(e, charges, used, count) {
  let left = e.amount_cents;
  for (const charge of charges) {
    const cents = Math.min(left, charge.left);
    if (cents <= 0) continue;
    charge.left -= cents;
    left -= cents;
    count(charge.source, e.kind, cents, e.date);
    used.push({ charge, kind: e.kind, cents });
  }
  if (left > 0) {
    if (e.kind === "payment") count(AHEAD, "payment", left, e.date);
    used.push({ charge: null, kind: e.kind, cents: left });
  }
}

// One family's entries onto the sources' rows.
function familyRevenue(own, club, row, within) {
  const charges = own.filter((e) => e.kind === "charge").sort(byDue)
    .map((e) => ({ source: row(chargeSource(e, club)), left: e.amount_cents, e }));
  for (const c of charges) if (within(c.e.date)) c.source.billed_cents += c.e.amount_cents;
  const used = []; // { charge or null (paid ahead), kind, cents }, in order
  const count = (source, kind, cents, date) => {
    if (within(date)) row(source)[kind === "payment" ? "received_cents" : "credited_cents"] += cents;
  };
  for (const e of own.filter((x) => x.kind !== "charge").sort(byDay)) {
    if (e.kind === "refund") refund(e, used, count);
    else cover(e, charges, used, count);
  }
  for (const c of charges) c.source.owed_cents += c.left;
}

// What each source billed and brought in from `from` to `to`. A family's
// payments cover its charges oldest first, as the Lambda's `statement` does,
// so a payment counts for the program whose charge it covered, on the day it
// was paid. `owed_cents` is as of now.
export function revenue(entries, club, [from, to]) {
  const rows = new Map();
  const within = (date) => (!from || date >= from) && (!to || date <= to);
  const row = (s) => {
    if (!rows.has(s.key)) rows.set(s.key, { ...s, billed_cents: 0, credited_cents: 0, received_cents: 0, owed_cents: 0 });
    return rows.get(s.key);
  };
  const byFamily = new Map();
  for (const e of entries) {
    if (e.voided_at || countGift(e, row, within)) continue;
    byFamily.set(e.family_id, [...(byFamily.get(e.family_id) || []), e]);
  }
  for (const own of byFamily.values()) familyRevenue(own, club, row, within);
  return [...rows.values()].filter((r) => r.billed_cents || r.received_cents || r.credited_cents || r.owed_cents)
    .sort((a, b) => b.received_cents - a.received_cents || b.billed_cents - a.billed_cents || a.name.localeCompare(b.name));
}
