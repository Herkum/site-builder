// COPY of frontend/src/components/storeLinks.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { workspaceHref } from "../../../frontend/src/common.js";

// Buying from the club's store (Transactions › Store): pick an item's size and
// color, add it to the order, pay online. On the public page (Give.jsx) and
// parents' Store screen (StoreSection). The billing Lambda prices it.
// Checkout is a page of its own; a parent who left the club for it goes back
// to their Store screen, anyone else to the public one.
export const FROM = "store-from-club";

export function cameFromClub(siteId) {
  try {
    return sessionStorage.getItem(FROM) === siteId;
  } catch {
    return false;
  }
}

export const storeHash = (siteId) => (cameFromClub(siteId) ? workspaceHref(siteId, "parent", "store") : `#/club/${siteId}/store`);
