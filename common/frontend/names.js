// A name typed out to confirm something that can't be undone.
// COPY of frontend/src/components/platform/platform.js,
// the app uses this one since 2027-01-01; the original stays until Platform
// Admin's step 6: change both; tests/drift.test.js compares them.

// A name typed out to confirm something (common.same_name): capitals and extra spaces don't matter.
const plain = (text) => String(text || "").trim().replace(/\s+/g, " ").toLowerCase();

export const sameName = (typed, name) => plain(typed) !== "" && plain(typed) === plain(name);
