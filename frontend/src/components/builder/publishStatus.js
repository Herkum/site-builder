// Pages mode's one status, for the pill in the top bar: saving first, then
// whether visitors see the latest pages and style. `changes` is the publish
// Lambda's "what's changed" (null until it answers, "unavailable" if it
// can't); without it, save and publish times decide (Club Info saves also
// move updated_at, so that fallback can say "not live" after one).
export function publishStatus({ saveState, site, changes, editedSinceLoad }) {
  if (saveState === "error") return ["error", "Couldn't save"];
  if (saveState === "conflict") return ["error", "Changed somewhere else"];
  if (saveState === "saving") return ["busy", "Saving…"];
  if (saveState === "unsaved") return ["busy", "Unsaved changes"];
  if (!site.published_at) return ["pending", "Not published yet"];
  if (changes && changes !== "unavailable") {
    const n = changes.count;
    return n > 0 ? ["pending", `${n} ${n === 1 ? "change" : "changes"} not live`] : ["live", "Live · up to date"];
  }
  const notLive = editedSinceLoad || (site.updated_at || 0) > site.published_at;
  return notLive ? ["pending", "Changes not live yet"] : ["live", "Live · up to date"];
}
