// COPY of frontend/src/components/entities.js,
// the app uses this one since 2027-01-01; the original stays until Club
// Manager's step 6: change both; tests/drift.test.js compares them.
// Whether the organization is filled in: one picked, or a name and a type.
export const entityReady = (value) => Boolean(value?.entity_id || (value?.name?.trim() && value?.kind));

// The entity a form sends, or throws what's missing.
export function entityBody(value) {
  if (value.entity_id) return { entity_id: value.entity_id };
  if (!value.name?.trim() || !value.kind) throw new Error("Name the business, school or non-profit the club belongs to, and pick which it is.");
  return { name: value.name.trim(), kind: value.kind };
}

// Its first organization, picked to start with.
export const firstEntity = (mine) => (mine?.length ? { entity_id: mine[0].entity_id } : { name: "", kind: "" });
