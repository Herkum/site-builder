// What a family's people may see (common.py: RELATIONSHIPS, sees_statement,
// sees_files; the Lambdas decide, this only hides what they'd refuse).
export const RELATIONSHIPS = ["Spouse", "Mother", "Father", "Grandparent", "Guardian", "Other"];
const STATEMENT = new Set(["Spouse", "Mother", "Father"]);
const lower = (v) => String(v || "").trim().toLowerCase();

export const isHead = (family, email) => !!email && lower(family?.parent?.email) === lower(email);

// The original parent, or a sign-in contact who is a Spouse, Mother or Father.
export function seesStatement(family, email) {
  if (isHead(family, email)) return true;
  return (family?.contacts || []).some((c) => lower(c.email) === lower(email) && c.can_sign_in === true &&
    STATEMENT.has(RELATIONSHIPS.find((r) => lower(r) === lower(c.relationship))));
}

// Family and player files: the original parent only.
export const seesFiles = isHead;

// The Relationship field: a pick list; an older free-text value stays listed
// until it's changed. `disabled`: set by the family's original parent only.
export function relationshipField(current = "", { disabled = false, half = true } = {}) {
  const value = String(current || "").trim();
  const known = RELATIONSHIPS.some((r) => lower(r) === lower(value));
  return {
    name: "relationship", label: "Relationship", type: "select", half, disabled,
    hint: disabled ? "Set by the family's main parent." : undefined,
    options: [["", "Choose…"], ...(value && !known ? [[value, value]] : []), ...RELATIONSHIPS.map((r) => [r, r])],
  };
}
