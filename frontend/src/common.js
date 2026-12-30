// Shared code in one import, as `common` is for the Lambdas:
//   import { api, formatDate, teamLabel } from "../common.js";
// Screens import from here (and the shared pieces of screens from
// components/ui.js). The files listed here import each other directly, never
// this one, so nothing loads in a circle. Not here: files with one job (CSV
// games, revenue, the page templates) and the website's renderer.
import { CLUB_TIME_ZONES, PACIFIC } from "./constants.js";

export * from "./constants.js";
export * from "./format.js";
export * from "./api.js";
export * from "./auth.js";
export * from "./cart.js";
export * from "./cartSync.js";
export * from "./workspaces.js";
export * from "./teams.js";
export * from "./registration.js";
export * from "./mail.js";
export * from "./announce.js";
export * from "./address.js";
export * from "./sponsors.js";
export * from "./familyAccess.js";
export * from "./buying.js";
export * from "./home.js";
export * from "./manager.js";

export function clubTimeZone(zone) {
  return CLUB_TIME_ZONES.some(([id]) => id === zone) ? zone : PACIFIC;
}

// A list with this record in place of the one with its `key`, or added.
export function replaceIn(list, key, record) {
  return list.some((r) => r[key] === record[key])
    ? list.map((r) => (r[key] === record[key] ? record : r))
    : [...list, record];
}
