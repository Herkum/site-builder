// Buying clubs (sites/purchases.py): on once Terraform has a yearly price.
// The signed-out page reads it from config.js; the Lambda sets what's charged.
const MANAGER_ROUTE_RE = /^#\/manager(?:\/(buy|pay|paid)(?:\/([\w-]+))?)?$/;

export const clubPriceCents = () => Number(window.APP_CONFIG?.clubPriceCents) || 0;

// "$500", "$499.50"
export const priceLabel = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

export function managerRoute(hash) {
  const match = hash.match(MANAGER_ROUTE_RE);
  if (match) return { name: "manager", step: match[1] || "", purchaseId: match[2] || "" };
  return hash === "#/register" && clubPriceCents() ? { name: "manager", step: "buy", purchaseId: "" } : null;
}

// The ones to pay for first.
const ORDER = ["stopped", "grace", "unpaid", "due", "paid"];
export const byUrgency = (clubs) => [...clubs].sort((a, b) =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.paid_through || "").localeCompare(b.paid_through || "") || a.name.localeCompare(b.name));
