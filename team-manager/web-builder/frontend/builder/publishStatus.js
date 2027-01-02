// COPY of frontend/src/components/builder/publishStatus.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Web Builder's status: saving first, then whether visitors see the
// latest pages and style. `changes` is the publish Lambda's diff (null until
// it answers, "unavailable" if it can't); without it, save and publish times
// decide.
export function publishStatus({ saveState, site, changes, editedSinceLoad }) {
  if (saveState === "error") return ["error", "Couldn't save"];
  if (saveState === "conflict") return ["error", "Changed somewhere else"];
  if (saveState === "saving") return ["busy", "Saving…"];
  if (saveState === "unsaved") return ["busy", "Unsaved changes"];
  if (!site.published_at) return ["saved", "Saved, not live yet"];
  if (changes && changes !== "unavailable") {
    const n = changes.count;
    return n > 0 ? ["saved", "Saved"] : ["live", "Live · up to date"];
  }
  const notLive = editedSinceLoad || (site.updated_at || 0) > site.published_at;
  return notLive ? ["saved", "Saved, not live yet"] : ["live", "Live · up to date"];
}

// The Publish button's words: how much is waiting, when that's known.
export function publishLabel({ site, changes }) {
  if (!site.published_at) return "Publish website";
  const n = changes && changes !== "unavailable" ? changes.count : 0;
  return n > 0 ? `Publish ${n} ${n === 1 ? "change" : "changes"}` : "Publish";
}
