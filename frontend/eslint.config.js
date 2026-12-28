// Lint for the editor: `npm run lint` (from frontend/).
import js from "@eslint/js";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default [
  { ignores: ["dist/", "public/config.js", "test-results/", "playwright-report/"] },
  js.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat["jsx-runtime"],
  {
    files: ["**/*.{js,jsx}"],
    languageOptions: { globals: globals.browser },
    settings: { react: { version: "detect" } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // The two classic hooks rules (the plugin's newer presets add React
      // Compiler rules this code wasn't written for).
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Components take plain props; there are no PropTypes.
      "react/prop-types": "off",
      // Plain apostrophes and quotes in JSX text render fine.
      "react/no-unescaped-entities": "off",
      // `({ [key]: _, ...rest }) => rest` drops a key on purpose.
      "no-unused-vars": ["error", { varsIgnorePattern: "^_$", argsIgnorePattern: "^_$" }],
    },
  },
  {
    files: ["vite.config.js", "eslint.config.js", "playwright.config.js", "scripts/**", "dev/**", "e2e/**"],
    languageOptions: { globals: globals.node },
  },
];
