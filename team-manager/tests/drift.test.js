// node --test team-manager/tests/*.test.js (from the repo root)
//
// Every frontend file team-manager/copies.json lists has its copy in its
// sub-part's frontend/ folder, and each copy is its original word for word
// but for the two-line COPY header and its import paths (which point from
// the copy's folder). Until step 6 deletes the originals: change both, or
// this fails. common/tools/copy_component.py wrote them.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("team-manager/copies.json", root), "utf8"));
const read = (path) => readFileSync(new URL(path, root), "utf8");

// frontend/src/components/builder/X.jsx -> team-manager/<part>/frontend/builder/X.jsx
const copyOf = (part, original) =>
  `team-manager/${part}/frontend/${original.replace(/^frontend\/src\//, "").replace(/^components\//, "")}`;
// An import path becomes its file name: where it points differs in a copy.
const IMPORT = /((?:\bfrom|^import|\bimport\()\s*)(["'])(\.{1,2}\/[^"']*)\2/gm;
const plain = (text) => text.replace(IMPORT, (_, lead, q, spec) => `${lead}${q}${spec.split("/").pop()}${q}`);
const byName = (a, b) => a.localeCompare(b);

function filesUnder(folder) {
  const found = [];
  let names;
  try {
    names = readdirSync(new URL(folder, root));
  } catch {
    return found;
  }
  for (const name of names) {
    const path = `${folder}/${name}`;
    if (statSync(new URL(path, root)).isDirectory()) found.push(...filesUnder(path));
    else if (/\.jsx?$/.test(name)) found.push(path);
  }
  return found;
}

for (const [part, spec] of Object.entries(manifest.parts)) {
  describe(`Team Manager ${part}: copies match their originals`, () => {
    const wanted = spec.frontend.map((original) => copyOf(part, original));
    test("each listed file has a copy, and no other file is there", () => {
      assert.deepEqual(filesUnder(`team-manager/${part}/frontend`).sort(byName), [...wanted].sort(byName));
    });
    for (const original of spec.frontend) {
      test(original, () => {
        const copy = read(copyOf(part, original)).split("\n");
        assert.ok(copy[0].startsWith(`// COPY of ${original} `), "no COPY line");
        assert.equal(plain(copy.slice(2).join("\n")), plain(read(original)));
      });
    }
  });
}
