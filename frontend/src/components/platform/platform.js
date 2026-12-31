// Words and small rules shared by Platform's tabs (Platform.jsx).
import { dollars } from "../../common.js";

export const day = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
export const moment = (ms) => (ms ? new Date(Number(ms)).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");

// A name typed out to confirm something (common.same_name): capitals and extra spaces don't matter.
const plain = (text) => String(text || "").trim().replace(/\s+/g, " ").toLowerCase();
export const sameName = (typed, name) => plain(typed) !== "" && plain(typed) === plain(name);

// The Lambda is from before 2026-12-30 (the local dev server uses the
// deployed one): say so rather than fail.
export const OLD_BACKEND = "The deployed backend doesn't have this yet. Run terraform apply, then reload the page.";

// --- Purchases ---
export const METHODS = { check: "Check", cash: "Cash" };
export const waitingFor = (p) => p.status === "pending" || (p.status === "open" && Boolean(p.approved_at));
const KIND = { club: "New club", year: "Another year", more: "More clubs", change: "Bundle change", addon: "Add-on", grant: "Free set-up" };
// "New club · 3 clubs · Team", "2 more clubs · Team"
export function purchaseWhat(p) {
  const what = p.kind === "more" ? `${p.add_clubs} more clubs` : p.kind === "change" ? `Moved from ${p.from_plan?.name || "?"}`
    : p.kind === "addon" ? `${p.quantity || 1} × ${p.addon?.name || "add-on"}` : KIND[p.kind] || p.kind;
  return [what, p.clubs > 1 ? `${p.clubs} clubs` : "", p.plan?.name || ""].filter(Boolean).join(" · ");
}
export function refundText(p) {
  if (p.kind === "change") return `${p.club} goes back to the ${p.from_plan?.name} bundle. Its paid year stays.`;
  if (p.kind === "addon") return `${p.quantity || 1} × ${p.addon?.name} comes off ${p.club}.`;
  if (p.kind === "more") return `The bundle loses the ${p.add_clubs} places this paid for, but not clubs already set up.`;
  return `The year this paid for is taken back from ${p.club}, if it's the club's latest. That can stop the club.`;
}
export const paidWith = (p) => (!Number(p.amount_cents) ? "nothing to pay" : p.last4 ? `Card ending ${p.last4}` : p.method ? `${METHODS[p.method] || p.method}${p.reference ? ` (${p.reference})` : ""}` : "—");

// --- Clubs ---
export function clubState(c) {
  if (c.takedown) return ["Taken down", "pill pill-danger"];
  if (c.approval === "pending") return ["Waiting for approval", "pill pill-warn"];
  return c.published_at ? ["Live", "pill pill-live"] : ["Draft", "pill"];
}
export const entityLabel = (entity, kinds) => (entity ? `${entity.name} · ${kinds?.[entity.kind] || entity.kind}` : "No organization");

// --- Discounts ---
export const codeOff = (c) => (c.kind === "percent" ? `${c.percent}% off` : `${dollars(c.amount_cents)} off`);

// --- Prices typed in forms: empty is "no price", 0 is free ---
export const centsText = (cents) => (cents === null || cents === undefined ? "" : String(Number(cents) / 100));
