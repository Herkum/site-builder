// Shared by the admins' Registration section and the parents' portal tab.
// Fees are whole cents (registrations Lambda); forms take dollars.

export const STATUSES = [
  ["pending", "Pending"],
  ["accepted", "Accepted"],
  ["waitlisted", "Waitlisted"],
  ["declined", "Declined"],
  ["withdrawn", "Withdrawn"],
];
export const statusLabel = (status) => STATUSES.find(([s]) => s === status)?.[1] || status;
export const statusClass = (status) =>
  ({ accepted: "pill pill-live", declined: "pill pill-danger", withdrawn: "pill reg-muted" })[status] || "pill reg-waiting";

export function money(cents) {
  const amount = (Number(cents) || 0) / 100;
  return amount ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: amount % 1 ? 2 : 0 }) : "Free";
}

// "900", "$1,050.50" -> cents; throws on anything else.
export function toCents(text, what) {
  const clean = String(text ?? "").replace(/[$,\s]/g, "");
  if (!clean) return 0;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) throw new Error(`${what}: enter a dollar amount, like 900 or 950.50.`);
  return Math.round(Number(clean) * 100);
}

export const toDollars = (cents) => (cents ? String((Number(cents) / 100).toFixed(cents % 100 ? 2 : 0)) : "");

// A division's own fee, or "" when it uses the program's (0 shows as "0").
export const overrideDollars = (cents) => (cents === undefined || cents === null ? "" : toDollars(cents) || "0");

// "$150 + $90/month for 4 months", "$90/month", "Free".
export function priceText({ fee_cents: fee = 0, monthly_cents: monthly = 0, months = 0 }, short = false) {
  const per = monthly ? `${money(monthly)}${short ? "/mo" : "/month"}${months ? (short ? ` × ${months}` : ` for ${months} months`) : ""}` : "";
  if (fee && per) return `${money(fee)} + ${per}`;
  return per || money(fee);
}

export const ordinal = (n) => `${n}${n > 10 && n < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;

// The club's payment terms for a division's fees, a line each:
// { fee, due, received }. `received` is "" while the club has set no
// date (Billing, Payment terms). Nothing from a server without terms.
export function termLines({ fee_cents: fee = 0, monthly_cents: monthly = 0 }, terms) {
  if (!terms) return [];
  return [
    fee > 0 && { fee: "Registration fee", due: "When the club accepts", received: terms.fee_days ? `Within ${terms.fee_days} days` : "" },
    monthly > 0 && {
      fee: "Monthly fee",
      due: `${ordinal(terms.due_day)} of each month`,
      received: terms.received_day ? `${ordinal(terms.received_day)} of the month` : "",
    },
  ].filter(Boolean);
}

export const personName = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(" ") || "Child";
