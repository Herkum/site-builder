// Lint for the Team Manager component: the same as every component folder
// (common/eslint.config.js), plus Node's globals for its tests. From the
// repo root: (cd team-manager && ../frontend/node_modules/.bin/eslint .)
import globals from "../frontend/node_modules/globals/index.js";
import shared from "../common/eslint.config.js";

export default [...shared, { files: ["tests/**"], languageOptions: { globals: globals.node } }];
