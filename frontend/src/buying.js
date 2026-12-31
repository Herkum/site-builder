// Buying clubs (sites/purchases.py): on while a plan is on sale (Platform ›
// Bundles) or pick and choose is on. The app reads what's for sale once, before it draws (main.jsx), from
// GET /plans, which needs no sign-in; the Lambda sets what's charged.
const MANAGER_ROUTE_RE = /^#\/manager(?:\/(buy|pay|paid|club)(?:\/([\w-]+))?)?$/;
const OFFER_WAIT_MS = 4000;

let offer = { plans: [], custom: null, from_cents: 0 };
export const setOffer = (next) => { offer = { plans: next?.plans || [], custom: next?.custom || null, from_cents: Number(next?.from_cents) || 0 }; };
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
export function offerText(plans = offer.plans, fromCents = offer.from_cents, custom = offer.custom) {
  if (!plans?.length && !custom) return "";
  return plans?.length === 1 && !custom ? planPrice(plans[0]) : `from ${priceLabel(Number(fromCents))} a year`;
}
// Album space: "500 GB", "1 TB", "1.5 TB".
export const space = (gb) => (Number(gb) >= 1000 ? `${Number(gb) / 1000} TB` : `${gb} GB`);

export function managerRoute(hash) {
  const match = hash.match(MANAGER_ROUTE_RE);
  if (match) return { name: "manager", step: match[1] || "", purchaseId: match[2] || "" };
  return hash === "#/register" && clubPriceCents() ? { name: "manager", step: "buy", purchaseId: "" } : null;
}

// --- Default prices (Platform › Default prices; sites/prices.py) ---
// What each option costs one club for a year on its own: the baseline a
// bundle is compared with, and what a pick-and-choose bundle costs.
export const CUSTOM_PLAN = "custom"; // the plan_id of a pick-and-choose bundle
export const FEATURES = [["site_builder", "Site Builder"], ["store", "Online Store"], ["albums", "Photo Albums"]];
// The features with a default price of their own (prices.FEATURES): albums
// are charged only by their space.
export const PRICED_FEATURES = FEATURES.filter(([key]) => key !== "albums");
export const soldOut = (plan) => plan?.left === 0;
const isSet = (cents) => cents !== null && cents !== undefined;
// Whether a count is sold by amount at all; if not, pick and choose has no limit on it.
export const countPriced = (price) => isSet(price?.cents) || isSet(price?.unlimited);

// The same sums as prices.parts: {lines [{key, label, cents}], missing
// [labels with no default price], cents}.
export function priceParts(limits = {}, prices = {}, integrations = {}) {
  const lines = [];
  const missing = [];
  const add = (key, label, cents) => (isSet(cents) ? lines.push({ key, label, cents: Number(cents) }) : missing.push({ key, label }));
  if (isSet(prices.base)) add("base", "Club communications", prices.base);
  for (const [key, label] of PRICED_FEATURES) if (limits[key]) add(key, label, prices[key]);
  const count = (key, one) => {
    const n = Number(limits[key]) || 0;
    const price = prices[key] || {};
    add(key, n ? one(n) : { families: "Unlimited families", storage_gb: "Unlimited album space" }[key],
      n ? (isSet(price.cents) ? Math.ceil(n / Number(price.per || 1)) * Number(price.cents) : null) : price.unlimited);
  };
  count("families", (n) => `Up to ${n.toLocaleString()} families`);
  if (limits.albums) count("storage_gb", (n) => `${space(n)} of album space`);
  // Migrate domain name and Purchase domain name, each its own price (prices.py DOMAIN_WAYS).
  if (["connect", "either"].includes(limits.own_domain)) add("own_domain", "Migrate domain name", typeof prices.own_domain === "number" ? prices.own_domain : null);
  if (["register", "either"].includes(limits.own_domain)) add("register_domain", "Purchase domain name", typeof prices.register_domain === "number" ? prices.register_domain : null);
  for (const key of limits.integrations || []) add(`integrations.${key}`, integrations[key] || key, prices.integrations?.[key]);
  return { lines, missing, cents: lines.reduce((sum, line) => sum + line.cents, 0) };
}

// A preset bundle against default prices: `cents` for as many clubs as its
// price is for (`clubs`; 1 when it's priced per club).
export function baseline(plan, prices, integrations) {
  const one = priceParts(plan.limits, prices, integrations);
  const clubs = perClub(plan) ? 1 : clubsRange(plan)[1];
  return { ...one, each: one.cents, clubs, cents: one.cents * clubs };
}
// "$20 (25%) less than default prices", "Same as default prices". "": nothing to compare.
export function againstBaseline(price, base) {
  if (!base) return "";
  const diff = base - price;
  if (!diff) return "Same as default prices";
  return `${priceLabel(Math.abs(diff))} (${Math.round((Math.abs(diff) / base) * 100)}%) ${diff > 0 ? "less" : "more"} than default prices`;
}

// What a pick-and-choose bundle starts with: the least of everything sold by
// amount, nothing extra. `from`: a club's own options, to renew or change.
export function startCustom(prices, from) {
  const least = (key) => (isSet(prices[key]?.cents) ? Number(prices[key].per) : 0);
  const start = { site_builder: false, store: false, albums: false, families: least("families"), storage_gb: least("storage_gb"), own_domain: "" };
  if (!from) return start;
  return Object.fromEntries(Object.entries(start).map(([k, v]) => [k, from[k] === undefined || (k === "storage_gb" && !from.albums) ? v : from[k]]));
}
// A pick-and-choose bundle's year, or why it can't be bought yet (plans.custom_plan).
const MIN_CENTS = 100;
export function customPrice(limits, prices) {
  const sold = Object.fromEntries(["families", "storage_gb"].filter((k) => !countPriced(prices[k])).map((k) => [k, 0]));
  const parts = priceParts({ ...limits, ...sold }, prices);
  const missing = parts.missing.filter((m) => !(m.key in sold));
  const problem = missing.length ? `Not sold on its own now: ${missing.map((m) => m.label.toLowerCase()).join(", ")}.` : parts.cents < MIN_CENTS ? "Pick something to buy." : "";
  return { ...parts, problem };
}
// The plan a pick-and-choose bundle is, for the screens that take a plan.
export const customPlan = (limits, custom) => ({ plan_id: CUSTOM_PLAN, name: "Pick and choose", price_cents: customPrice(limits, custom.prices).cents, approval: custom.approval, limits: { ...limits, clubs: 1 } });

// Whether an add-on gives a club on `limits` anything (addons.helps): Renew
// leaves out the ones the plan picked already covers. `given`: what the
// club's other add-ons turn on.
export function addonHelps(adds, limits, given = new Set()) {
  if (["site_builder", "store", "albums"].some((k) => adds[k] && limits[k] === false)) return true;
  if (domainWith(limits.own_domain, adds) !== domainWith(limits.own_domain, {})) return true;
  if (adds.families && Number(limits.families)) return true;
  if (!adds.storage_gb) return false;
  return limits.albums === false ? given.has("albums") : Number(limits.storage_gb) > 0;
}
export function renewalAddons(lines, limits) {
  if (!limits) return lines || [];
  const given = new Set((lines || []).flatMap((line) => Object.keys(line.adds || {})));
  return (lines || []).filter((line) => addonHelps(line.adds || {}, limits, given));
}

// The ones to pay for first.
const ORDER = ["stopped", "grace", "no_year", "unpaid", "due", "paid"];
export const byUrgency = (clubs) => [...clubs].sort((a, b) =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.paid_through || "").localeCompare(b.paid_through || "") || a.name.localeCompare(b.name));

// Whether the club's plan includes a feature (site_builder, store, albums).
// No plan (clubs from before plans, free set-ups): everything. Presentation
// only: the Lambdas refuse what the plan leaves out.
export const planAllows = (site, feature) => site?.plan?.limits?.[feature] !== false;

const DOMAIN_TEXT = { connect: "Migrate domain name", register: "Purchase domain name", either: "Migrate or purchase domain name" };
const DOMAIN_TAGS = { connect: "Migrate domain", register: "Purchase domain", either: "Migrate or purchase domain" };

// A plan's own_domain with an add-on's (common.domain_with): own_domain lets
// it connect one, register_domain register one; both make "either".
export function domainWith(current, adds = {}) {
  const connect = ["connect", "either"].includes(current) || Boolean(adds.own_domain);
  const register = ["register", "either"].includes(current) || Boolean(adds.register_domain);
  return connect && register ? "either" : connect ? "connect" : register ? "register" : "";
}

// What a plan includes, in short (Platform › Bundles; sites/plans.py): limits
// of 0 are no limit.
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
    upTo(limits.families, "family", "families"),
    limits.store ? "Store" : "",
    DOMAIN_TEXT[limits.own_domain] || "",
    limits.albums ? `Photo albums${Number(limits.storage_gb) ? ` (${space(limits.storage_gb)})` : ""}` : "",
    ...(limits.integrations || []).map((i) => integrations[i] || i),
  ].filter(Boolean);
}

// What a bundle includes, as short tags.
export function planTags(limits = {}, integrations = {}) {
  const [fewest, most] = clubsRange({ limits });
  const n = (v) => Number(v || 0).toLocaleString();
  return [
    fewest < most ? `${fewest}–${most} clubs` : most > 1 ? `${most} clubs` : "",
    limits.site_builder ? "Website" : "",
    limits.store ? "Store" : "",
    limits.albums ? (Number(limits.storage_gb) ? `Albums ${space(limits.storage_gb)}` : "Albums") : "",
    Number(limits.families) ? `${n(limits.families)} families` : "Any families",
    DOMAIN_TAGS[limits.own_domain] || "",
    ...(limits.integrations || []).map((i) => integrations[i] || i),
  ].filter(Boolean);
}
