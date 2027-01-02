// COPY of frontend/src/components/sendMessage.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { PACIFIC } from "../../../frontend/src/common.js";

export function whenLabel(ms) {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Texts before 8am or from 9pm club time still go: this only warns.
export function quietHoursWarning(ms, timezone) {
  if (!Number.isFinite(ms)) return "";
  let hour;
  try {
    hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: timezone || PACIFIC }).format(new Date(ms)));
  } catch {
    hour = new Date(ms).getHours();
  }
  return hour >= 8 && hour < 21 ? "" : "That's before 8am or after 9pm in the club's time zone: texts may wake people up. They'll still go.";
}

export function results(row) {
  const r = row.results || {};
  const parts = [];
  if (r.people) parts.push(`${r.people} in Messages`);
  if (row.channels.includes("email")) parts.push(`${r.emails || 0} email${r.emails === 1 ? "" : "s"}`);
  if (row.channels.includes("sms")) parts.push(`${r.texts || 0} text${r.texts === 1 ? "" : "s"}`);
  return parts.join(" · ");
}
