// What a purchase was, in a line (Platform; My Clubs has its own words, boughtText).
// COPY of frontend/src/components/platform/platform.js,
// the app uses this one since 2027-01-01; the original stays until Platform
// Admin's step 6: change both; tests/drift.test.js compares them.

const KIND = { club: "New club", year: "Another year", more: "More clubs", change: "Bundle change", addon: "Add-on", grant: "Free set-up" };

// "New club · 3 clubs · Team", "2 more clubs · Team"
export function purchaseWhat(p) {
  const what = p.kind === "more" ? `${p.add_clubs} more clubs` : p.kind === "change" ? `Moved from ${p.from_plan?.name || "?"}`
    : p.kind === "addon" ? `${p.quantity || 1} × ${p.addon?.name || "add-on"}` : KIND[p.kind] || p.kind;
  return [what, p.clubs > 1 ? `${p.clubs} clubs` : "", p.plan?.name || ""].filter(Boolean).join(" · ");
}
