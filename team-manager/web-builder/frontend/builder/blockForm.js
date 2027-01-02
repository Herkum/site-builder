// COPY of frontend/src/components/builder/blockForm.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { BLOCK_TYPES } from "../blockTypes.js";

// The form a block edits with: its own, or for a retired block the one
// `becomes(props)` gives. A field's `fallback` is what the renderers use when
// the prop is unset.
export function blockForm(block) {
  const def = BLOCK_TYPES[block.type];
  const becomes = def.becomes ? def.becomes(block.props || {}) : null;
  const type = becomes ? becomes.type : block.type;
  const props = becomes ? becomes.props : block.props || {};
  const values = {
    ...Object.fromEntries(
      BLOCK_TYPES[type].fields
        .filter((f) => f.fallback !== undefined)
        .map((f) => [f.name, typeof f.fallback === "function" ? f.fallback(props) : f.fallback])
    ),
    ...props,
  };
  return { type, values };
}
