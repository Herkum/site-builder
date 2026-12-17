// CSS lint for the editor's styles.css and the sites' shared/site.css:
// `npm run lint:css`. Mistakes and duplication only, not formatting.
export default {
  rules: {
    "block-no-empty": true,
    "color-no-invalid-hex": true,
    "declaration-block-no-duplicate-properties": [true, { ignore: ["consecutive-duplicates-with-different-syntaxes"] }],
    "declaration-block-no-redundant-longhand-properties": true,
    "declaration-block-no-shorthand-property-overrides": true,
    "font-family-no-duplicate-names": true,
    "function-calc-no-unspaced-operator": true,
    "keyframe-declaration-no-important": true,
    "media-feature-name-no-unknown": true,
    "no-duplicate-at-import-rules": true,
    "no-duplicate-selectors": true,
    "no-invalid-double-slash-comments": true,
    "property-no-unknown": true,
    "selector-pseudo-class-no-unknown": true,
    "selector-pseudo-element-no-unknown": true,
    "shorthand-property-no-redundant-values": true,
    "unit-no-unknown": true,
    // Whole pixels only, in values and media queries.
    "declaration-property-value-disallowed-list": { "/.*/": ["/\\d\\.\\d+px/"] },
    "media-feature-name-value-allowed-list": { "/width$/": ["/^\\d+px$/"] },
  },
  // Sizes and corners come from each file's scale (tokens in :root).
  overrides: [
    {
      files: ["**/shared/site.css"],
      rules: {
        "declaration-property-value-allowed-list": {
          // 1rem, plus the site title's sizes (HEADING_SCALE in the renderers).
          "font-size": ["/^(var|clamp|calc)\\(/", "/^[0-9.]+em$/", "1rem", "1.2rem", "1.35rem", "1.75rem", "3rem"],
          // 28px: Background's "large" corners (a block setting).
          "border-radius": ["/^var\\(/", "0", "50%", "999px", "28px"],
        },
      },
    },
    {
      files: ["**/src/styles.css"],
      rules: {
        "declaration-property-value-allowed-list": {
          "font-size": ["/^var\\(/", "/^[0-9.]+em$/", "inherit"],
          "border-radius": ["/^(0|50%|var\\(--[\\w-]+\\))( (0|var\\(--[\\w-]+\\)))*$/"],
        },
      },
    },
  ],
};
