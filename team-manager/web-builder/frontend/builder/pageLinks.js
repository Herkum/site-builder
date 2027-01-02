// COPY of frontend/src/components/builder/pageLinks.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { blockSummary, BLOCK_TYPES } from "../blockTypes.js";
import { sortPages } from "../render/render.js";

// Links to a page start with the club's address ("/my-club/about/" or a full
// URL), so a page's address can't change while one exists. Mirrors _links_to
// in the pages Lambda.

function mentions(value, pattern) {
  if (typeof value === "string") return pattern.test(value);
  if (Array.isArray(value)) return value.some((v) => mentions(v, pattern));
  if (value && typeof value === "object") return Object.values(value).some((v) => mentions(v, pattern));
  return false;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Where blocks link to the page at `path`: ["“Join us” on Home", ...].
export function linksTo(slug, path, pages) {
  const pattern = new RegExp(`/${escapeRegExp(slug)}/${escapeRegExp(path)}(?=[/?#"'\\s<>)]|$)`);
  const found = [];
  for (const page of sortPages(pages)) {
    for (const block of page.blocks || []) {
      if (mentions(block.props, pattern)) {
        const name = blockSummary(block);
        found.push(`${name ? `“${name}”` : `a ${BLOCK_TYPES[block.type]?.label || block.type} block`} on ${page.title || "Untitled"}`);
      }
    }
  }
  return found;
}

// The same rule as the server's for an address.
export const PATH_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
