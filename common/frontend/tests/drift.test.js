// node --test common/frontend/tests/*.test.js (from the repo root)
//
// Each shared piece here is a copy of a definition the app still uses, in
// frontend/src/components/platform/ (common/README.md). Until the
// switch-over, each must match its original, comments included: change
// both, or this fails.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").split("\n");
const PLATFORM = "../../../frontend/src/components/platform/";

// A top-level definition by name, with the comment lines right above it.
function definition(lines, name) {
  const start = lines.findIndex((l) => new RegExp(`^(export )?(function ${name}\\(|const ${name} =)`).test(l));
  if (start < 0) throw new Error(`${name} not found`);
  const end = lines[start].trimEnd().endsWith(";") ? start : lines.findIndex((l, k) => k > start && l === "}");
  let first = start;
  while (first > 0 && lines[first - 1].startsWith("//") && !lines[first - 1].startsWith("// ---")) first -= 1;
  return lines.slice(first, end + 1).join("\n");
}

const PIECES = {
  "dates.js": ["platform.js", ["day", "moment"]],
  "names.js": ["platform.js", ["plain", "sameName"]],
  "purchases.js": ["platform.js", ["KIND", "purchaseWhat"]],
  "confirm.jsx": ["Shared.jsx", ["ReasonModal", "TypeName"]],
  "plans.jsx": ["Shared.jsx", ["PlanTags"]],
  "domain.jsx": ["../ManagedClub.jsx", ["DomainOwner"]],
};

// Whole files (Club Manager, 2027-01-01): the same code as the original in
// frontend/src/components, comments and imports aside.
const WHOLE = ["EntityManagers.jsx", "entities.js", "UsagePanels.jsx"];
const code = (lines) => lines.filter((l) => l.trim() && !l.trim().startsWith("//") && !l.startsWith("import ")).join("\n");

describe("Shared pieces match their originals (until the switch-over)", () => {
  for (const file of WHOLE) {
    test(`${file} (whole)`, () => {
      assert.equal(code(read(`../${file}`)), code(read(`${PLATFORM}../${file}`)));
    });
  }
  for (const [file, [original, names]] of Object.entries(PIECES)) {
    for (const name of names) {
      test(`${file} ${name}`, () => {
        assert.equal(definition(read(`../${file}`), name), definition(read(`${PLATFORM}${original}`), name));
      });
    }
  }
});
