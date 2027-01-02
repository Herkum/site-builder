// Dates as Platform's screens write them, and My Clubs' (ManagedClub's `when`).
// COPY of frontend/src/components/platform/platform.js,
// the app uses this one since 2027-01-01; the original stays until Platform
// Admin's step 6: change both; tests/drift.test.js compares them.

export const day = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

export const moment = (ms) => (ms ? new Date(Number(ms)).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
