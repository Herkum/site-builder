// One club in My Clubs (#/manager/club/<site_id>; the sites Lambda's
// manager.py): the words for its renewal, usage and Admins history.
import { formatDate } from "./format.js";
import { priceLabel } from "./buying.js";
import { WORKSPACES } from "./workspaces.js";

const SPACE_DIGITS = { maximumFractionDigits: 1 };
export const usageAmount = (u) => (u.what === "storage_gb" ? Number(u.used).toLocaleString(undefined, SPACE_DIGITS) : Number(u.used).toLocaleString());
// 0-100, for the bar (no limit: none).
export const usagePercent = (u) => (Number(u.limit) ? Math.min(100, Math.round((Number(u.used) / Number(u.limit)) * 100)) : 0);
export const USAGE_LEVEL = { near: ["Near the limit", "pill pill-warn"], full: ["Full", "pill pill-danger"] };

// When the club comes up for renewal, and why: sentences, most important first.
export function renewalLines(r) {
  if (!r) return [];
  const lines = [];
  const through = formatDate(r.paid_through);
  if (r.canceled !== null && r.canceled !== undefined) {
    lines.push(`Site Builder canceled the subscription${r.canceled ? ` (${r.canceled})` : ""}, so it can't be renewed. It runs until ${through}, then stops.`);
  }
  if (r.status === "unpaid") lines.push("No plan yet: choose one to start the club's first year.");
  else if (r.status === "no_year") lines.push(`On the ${r.plan} plan, never paid for: pay for a year to start it.`);
  else if (r.status === "stopped") {
    lines.push(`The year ended ${through} and the grace period ended ${formatDate(r.grace_until)}: the club is stopped. Renew to turn it back on. `
      + `Not renewed by ${formatDate(r.deletes_on)}, the club and its data are deleted.`);
  } else if (r.status === "grace") {
    lines.push(`The year ended ${through}. Everything keeps working until ${formatDate(r.grace_until)}; then the website goes offline and the club stops until it's renewed.`);
  } else if (r.payable) {
    lines.push(`Paid through ${through} (${r.days_left} days left). Renewal is open: paying now adds a year after ${through}.`);
  } else {
    lines.push(`Paid through ${through}. Renewing opens ${formatDate(r.opens)}, ${r.renew_days} days before the year ends, and adds a year after ${through}.`);
  }
  if (r.plan && !r.plan_on_sale && r.selling) lines.push(`The ${r.plan} plan isn't sold any more: pick another plan when you renew.`);
  if (r.bundle?.length > 1) lines.push(`It renews with its bundle: all ${r.bundle.length} clubs together (${r.bundle.join(", ")}).`);
  if (r.cleanup) lines.push(`Waiting for a clean-up to move to the ${r.cleanup} plan: its Admins see what's over on Home.`);
  if (r.total_cents !== undefined && r.status !== "unpaid") {
    const extra = (r.addons || []).reduce((n, a) => n + a.cents, 0);
    lines.push(`Renewing costs ${priceLabel(r.total_cents)} at today's prices${r.clubs > 1 ? ` for ${r.clubs} clubs` : ""}${
      extra ? `: ${priceLabel(r.plan_cents)} for the plan and ${priceLabel(extra)} for add-ons (${r.addons.map((a) => `${a.quantity} × ${a.name}`).join(", ")})` : ""}.`);
  }
  return lines;
}

const roleNames = (roles) => roles.map((r) => WORKSPACES[r]?.label || r).join(", ");

// One row of the Admins history: "Added as Admin, Club Manager",
// "Admin → Web Builder", "Removed (was Admin)", "Access turned off".
export function roleChange(row) {
  if (row.access) return row.access === "disabled" ? "Access turned off" : "Access turned back on";
  const before = row.before || [];
  const after = row.after || [];
  if (!before.length) return `Added as ${roleNames(after)}`;
  if (!after.length) return `Removed (was ${roleNames(before)})`;
  return `${roleNames(before)} → ${roleNames(after)}`;
}
export const touchesAdmin = (row) => [...(row.before || []), ...(row.after || [])].some((r) => r === "admin" || r === "club_manager");

// "+25 families, +10 GB of album space"
export const addsText = (adds, labels, quantity = 1) =>
  Object.entries(adds || {}).map(([k, n]) => `+${(Number(n) * quantity).toLocaleString()} ${labels?.[k] || k}`).join(", ");

// The website's own domain, in a sentence.
export function domainText(d) {
  if (!d) return "";
  const state = { live: "live", pending: "waiting for its DNS record", failed: "not working", registering: "being registered" }[d.status] || d.status;
  return `${d.name}: ${state}${d.error ? ` (${d.error})` : ""}`;
}
