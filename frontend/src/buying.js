// Buying clubs (sites/purchases.py): on while a plan is on sale (Platform ›
// Plans). The app reads what's for sale once, before it draws (main.jsx), from
// GET /plans, which needs no sign-in; the Lambda sets what's charged.
const MANAGER_ROUTE_RE = /^#\/manager(?:\/(buy|pay|paid|club)(?:\/([\w-]+))?)?$/;
const OFFER_WAIT_MS = 4000;

let offer = { plans: [], from_cents: 0 };
export const setOffer = (next) => { offer = { plans: next?.plans || [], from_cents: Number(next?.from_cents) || 0 }; };
export async function loadOffer() {
  try {
    const response = await fetch(`${window.APP_CONFIG.apiBase}/plans`, { signal: AbortSignal.timeout(OFFER_WAIT_MS) });
    if (response.ok) setOffer(await response.json());
  } catch {
    // Unreachable: nothing shown for sale; My Clubs asks again.
  }
}
// The cheapest plan on sale, or 0: clubs aren't sold (anyone registers one).
export const clubPriceCents = () => offer.from_cents;
export const plansOnSale = () => offer.plans;

// "$500", "$499.50"
export const priceLabel = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

// A plan's clubs: a range (clubs_min to clubs) is priced per club, and the
// buyer picks how many; else a fixed number for the one price (plans.py).
export function clubsRange(plan) {
  const most = Number(plan?.limits?.clubs) || 1;
  const fewest = Number(plan?.limits?.clubs_min) || 0;
  return fewest >= 1 && fewest < most ? [fewest, most] : [most, most];
}
export const perClub = (plan) => clubsRange(plan)[0] < clubsRange(plan)[1];
// A year of the plan for `clubs` clubs, in cents.
export const planTotal = (plan, clubs) => (plan ? Number(plan.price_cents) * (perClub(plan) ? Number(clubs) || 0 : 1) : 0);
// "$500 a year", "$200 per club a year"
export const planPrice = (plan) => `${priceLabel(Number(plan.price_cents))}${perClub(plan) ? " per club" : ""} a year`;
// What a club costs, in a sentence: one plan's price ("$200 per club a
// year"), else "from $X a year" (GET /plans' from_cents). "" = nothing on sale.
export function offerText(plans = offer.plans, fromCents = offer.from_cents) {
  if (!plans?.length) return "";
  return plans.length === 1 ? planPrice(plans[0]) : `from ${priceLabel(Number(fromCents))} a year`;
}
// Album space: "500 GB", "1 TB", "1.5 TB".
const space = (gb) => (Number(gb) >= 1000 ? `${Number(gb) / 1000} TB` : `${gb} GB`);

export function managerRoute(hash) {
  const match = hash.match(MANAGER_ROUTE_RE);
  if (match) return { name: "manager", step: match[1] || "", purchaseId: match[2] || "" };
  return hash === "#/register" && clubPriceCents() ? { name: "manager", step: "buy", purchaseId: "" } : null;
}

// The ones to pay for first.
const ORDER = ["stopped", "grace", "no_year", "unpaid", "due", "paid"];
export const byUrgency = (clubs) => [...clubs].sort((a, b) =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.paid_through || "").localeCompare(b.paid_through || "") || a.name.localeCompare(b.name));

// Whether the club's plan includes a feature (site_builder, store, albums).
// No plan (clubs from before plans, free set-ups): everything. Presentation
// only: the Lambdas refuse what the plan leaves out.
export const planAllows = (site, feature) => site?.plan?.limits?.[feature] !== false;

// What a plan includes, in short (Platform › Plans; sites/plans.py): limits
// of 0 are no limit.
export const RETENTION_LABELS = { 30: "30 days", 90: "90 days", 180: "6 months", 365: "1 year", 730: "2 years", 1095: "3 years" };
const upTo = (n, one, many) => (Number(n) ? `${Number(n).toLocaleString()} ${Number(n) === 1 ? one : many}` : `Unlimited ${many}`);
function clubsText(limits) {
  const [fewest, most] = clubsRange({ limits });
  if (fewest < most) return `${fewest}–${most} clubs`;
  return most > 1 ? `${most} clubs` : "";
}
export function planSummary(limits = {}, integrations = {}) {
  return [
    clubsText(limits),
    limits.site_builder ? "Website" : "No website",
    upTo(limits.teams, "team", "teams"),
    upTo(limits.families, "family", "families"),
    limits.store ? "Store" : "",
    { connect: "Own domain (connect one)", register: "Own domain (registered for you)", either: "Own domain" }[limits.own_domain] || "",
    limits.albums ? `Photo albums${Number(limits.storage_gb) ? ` (${space(limits.storage_gb)})` : ""}` : "",
    `Albums and messages kept ${RETENTION_LABELS[limits.retention_days] || `${limits.retention_days} days`} after a season`,
    ...(limits.integrations || []).map((i) => integrations[i] || i),
  ].filter(Boolean);
}
