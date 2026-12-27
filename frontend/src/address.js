// A location's address in parts: street, city, state, zip. The locations
// Lambda keeps them beside `address`, the whole line that maps and the
// website use. Tests: scripts/address.test.js.

export const STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"],
  ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"],
  ["OR", "Oregon"], ["PA", "Pennsylvania"], ["PR", "Puerto Rico"], ["RI", "Rhode Island"], ["SC", "South Carolina"],
  ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

const PARTS = ["street", "city", "state", "zip"];
// Longest first, so "West Virginia" isn't read as "Virginia".
const STATE_WORDS = STATES.flatMap(([code, name]) => [[name, code], [code, code]]).sort((a, b) => b[0].length - a[0].length);

// "200 Arena Dr, Springfield, IL 62701" in parts. What can't be told apart
// for sure stays in the street, so nothing is lost or guessed.
export function splitAddress(address) {
  const whole = String(address || "").trim().replace(/\s+/g, " ");
  let rest = whole.replace(/,? (USA|U\.S\.A\.|United States)$/i, "");
  const zip = (/[, ](\d{5}(?:-\d{4})?)$/.exec(rest) || [])[1] || "";
  if (zip) rest = rest.slice(0, -zip.length).replace(/[, ]+$/, "");
  // Without a zip after it, only after a comma: "9 Oak Ct" isn't Connecticut.
  let state = "";
  const upper = rest.toUpperCase();
  for (const [word, code] of STATE_WORDS) {
    const before = rest.slice(0, -word.length);
    if (upper.endsWith(word.toUpperCase()) && (zip ? /[, ]$/ : /, $/).test(before)) {
      state = code;
      rest = before.replace(/[, ]+$/, "");
      break;
    }
  }
  const comma = rest.lastIndexOf(",");
  const last = rest.slice(comma + 1).trim();
  // The last part is the city, unless it's a suite or the like.
  if (comma > 0 && last && !/\d/.test(last)) return { street: rest.slice(0, comma).trim(), city: last, state, zip };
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
