// What a bundle or a club's plan includes (Platform, My Clubs).
// COPY of frontend/src/components/platform/Shared.jsx,
// the app uses this one since 2027-01-01; the original stays until Platform
// Admin's step 6: change both; tests/drift.test.js compares them.
import { planTags } from "../../frontend/src/common.js";

// What a bundle (or a club's plan) includes, as small tags (Bundles, Management).
export function PlanTags({ limits, integrations }) {
  return <span className="plan-tags">{planTags(limits, integrations).map((t) => <span key={t} className="pill">{t}</span>)}</span>;
}
