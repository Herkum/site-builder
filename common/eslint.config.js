// Lint for a component folder beside frontend/ (common/, platform-admin/, ...): the
// editor's rules (frontend/eslint.config.js), plus Node's globals for tests.
// From the repo root: (cd common && ../frontend/node_modules/.bin/eslint .)
import { readFileSync } from "node:fs";
import globals from "../frontend/node_modules/globals/index.js";
import editor from "../frontend/eslint.config.js";

export default [
  ...editor,
  // React is installed in frontend/ only, so "detect" can't find it here.
  { settings: { react: { version: JSON.parse(readFileSync(new URL("../frontend/node_modules/react/package.json", import.meta.url))).version } } },
  { files: ["eslint.config.js", "frontend/tests/**"], languageOptions: { globals: globals.node } },
];
