// Buying clubs (sites/purchases.py): on once Terraform has a yearly price.
// The signed-out page reads it from config.js; the Lambda sets what's charged.
export const clubPriceCents = () => Number(window.APP_CONFIG?.clubPriceCents) || 0;

// "$500", "$499.50"
export const priceLabel = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

export const MY_CLUBS = "#/manager"; // also /buy, /pay/<purchase_id>, /paid/<purchase_id>
export function managerRoute(hash) {
  const match = hash.match(/^#\/manager(?:\/(buy|pay|paid)(?:\/([\w-]+))?)?$/);
  if (match) return { name: "manager", step: match[1] || "", purchaseId: match[2] || "" };
  return hash === "#/register" && clubPriceCents() ? { name: "manager", step: "buy", purchaseId: "" } : null;
}

export const STATUS = {
  paid: ["Paid", "pill pill-live"],
  due: ["Due soon", "pill pill-warn"],
  // Not renewed (common.subscription_state): 30 days still working, then
  // stopped (website offline, nobody in) until renewed; deleted at a year.
  grace: ["Ended: renew within 30 days", "pill pill-danger"],
  stopped: ["Stopped: renew to turn it back on", "pill pill-danger"],
  unpaid: ["Not paid", "pill pill-warn"],
};
// The ones to pay for first.
const ORDER = ["stopped", "grace", "unpaid", "due", "paid"];
export const byUrgency = (clubs) => [...clubs].sort((a, b) =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.paid_through || "").localeCompare(b.paid_through || "") || a.name.localeCompare(b.name));
