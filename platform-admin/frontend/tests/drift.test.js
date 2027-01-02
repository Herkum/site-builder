// node --test platform-admin/frontend/tests/*.test.js (from the repo root)
//
// Until the switch-over (platform-admin/architecture.md, step 5) the app
// still uses frontend/src/components/Platform.jsx and platform/*. Each copy
// here must have the same code as its original (comments and imports
// aside), less what moved to common/frontend: change both, or this fails.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const here = new URL("../", import.meta.url);
const originals = new URL("../../../frontend/src/components/", import.meta.url);
const copies = readdirSync(here).filter((f) => /\.jsx?$/.test(f) && f !== "eslint.config.js");
const originalOf = (file) => new URL(file === "Platform.jsx" ? file : `platform/${file}`, originals);

// Definitions copied to common/frontend (common/README.md): the copies here
// re-export them, and common/frontend/tests/drift.test.js compares them.
const IN_COMMON = {
  "platform.js": ["day", "moment", "plain", "sameName", "KIND", "purchaseWhat"],
  "Shared.jsx": ["ReasonModal", "TypeName", "PlanTags"],
};
function withoutCommon(text, file) {
  const lines = text.split("\n");
  for (const name of IN_COMMON[file] || []) {
    const start = lines.findIndex((l) => new RegExp(`^(export )?(function ${name}\\(|const ${name} =)`).test(l));
    if (start < 0) continue;
    const end = lines[start].trimEnd().endsWith(";") ? start : lines.findIndex((l, k) => k > start && l === "}");
    lines.splice(start, end - start + 1);
  }
  return lines.join("\n");
}
// The code itself: comments, blank lines and imports (which point elsewhere
// in a copy) aren't compared.
const plain = (text, file) => withoutCommon(text, file).split("\n")
  .filter((l) => l.trim() && !l.trim().startsWith("//") && !/^(import |export \{.*\} from )/.test(l)).join("\n");

describe("Platform Admin copies match their originals", () => {
  test("every original file has a copy", () => {
    const wanted = ["Platform.jsx", ...readdirSync(new URL("platform/", originals)).filter((f) => /\.jsx?$/.test(f))].sort();
    assert.deepEqual(copies.sort(), wanted);
  });
  for (const file of copies) {
    test(file, () => {
      const copy = readFileSync(new URL(file, here), "utf8");
      assert.ok(copy.includes("// COPY of frontend/src/components/"), `${file} has no COPY line`);
      assert.equal(plain(copy, file), plain(readFileSync(originalOf(file), "utf8"), file));
    });
  }
});
