// A location's address in parts: street, city, state, zip. The locations
// Lambda keeps them beside `address`, the whole line that maps and the
// website use. Tests: scripts/address.test.js.
import { STATES } from "./constants.js";

const COUNTRY_RE = /,? (USA|U\.S\.A\.|United States)$/i;
const ZIP_RE = /[, ](\d{5}(?:-\d{4})?)$/;
const TRAILING_COMMAS_RE = /[, ]+$/;
const TRAILING_COMMA_RE = /[, ]$/;
const COMMA_SPACE_END_RE = /, $/;
const DIGIT_RE = /\d/;

const PARTS = ["street", "city", "state", "zip"];
// Longest first, so "West Virginia" isn't read as "Virginia".
const STATE_WORDS = STATES.flatMap(([code, name]) => [[name, code], [code, code]]).sort((a, b) => b[0].length - a[0].length);

// "200 Arena Dr, Springfield, IL 62701" in parts. What can't be told apart
// for sure stays in the street, so nothing is lost or guessed.
export function splitAddress(address) {
  const whole = String(address || "").trim().replace(/\s+/g, " ");
  let rest = whole.replace(COUNTRY_RE, "");
  const zip = (ZIP_RE.exec(rest) || [])[1] || "";
  if (zip) rest = rest.slice(0, -zip.length).replace(TRAILING_COMMAS_RE, "");
  // Without a zip after it, only after a comma: "9 Oak Ct" isn't Connecticut.
  let state = "";
  const upper = rest.toUpperCase();
  for (const [word, code] of STATE_WORDS) {
    const before = rest.slice(0, -word.length);
    if (upper.endsWith(word.toUpperCase()) && (zip ? TRAILING_COMMA_RE : COMMA_SPACE_END_RE).test(before)) {
      state = code;
      rest = before.replace(TRAILING_COMMAS_RE, "");
      break;
    }
  }
  const comma = rest.lastIndexOf(",");
  const last = rest.slice(comma + 1).trim();
  // The last part is the city, unless it's a suite or the like.
  if (comma > 0 && last && !DIGIT_RE.test(last)) return { street: rest.slice(0, comma).trim(), city: last, state, zip };
  return state || zip ? { street: rest, city: "", state, zip } : { street: whole, city: "", state: "", zip: "" };
}

export const joinAddress = ({ street, city, state, zip }) =>
  [street, city, [state, zip].map((x) => (x || "").trim()).filter(Boolean).join(" ")].map((x) => (x || "").trim()).filter(Boolean).join(", ");

// A saved location's parts: its own, else (from before it had them) read
// from its address.
export function addressParts(location) {
  if (!PARTS.some((part) => location[part])) return splitAddress(location.address);
  return Object.fromEntries(PARTS.map((part) => [part, location[part] || ""]));
}
