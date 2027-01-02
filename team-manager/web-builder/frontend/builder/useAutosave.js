// COPY of frontend/src/components/builder/useAutosave.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";
import { api } from "../../../../frontend/src/common.js";
import { createAutosave, guardNavigation } from "./autosave.js";

export const SAVE_DELAY_MS = 800;
export const SAVE_LABELS = {
  saved: "All changes saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Couldn't save",
  conflict: "Changed elsewhere",
};

export function useAutosave(siteId, latest, onSaved) {
  const timer = useRef(null);
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  const [status, setStatus] = useState({ state: "saved", error: "", conflict: null });
  const [queue] = useState(() => createAutosave(api, siteId, latest, (...args) => savedRef.current(...args), setStatus));

  function flush(choice) {
    clearTimeout(timer.current);
    return queue.flush(choice, status.conflict);
  }

  function markDirty(change) {
    queue.markDirty(change);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => queue.flush(), SAVE_DELAY_MS);
  }

  useEffect(() => {
    const warn = (e) => {
      if (queue.pending()) e.preventDefault();
    };
    const navigate = (event) => guardNavigation(event, window, queue, timer.current);
    window.addEventListener("hashchange", navigate, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("hashchange", navigate, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [queue]);

  return {
    ...status, markDirty, flush, version: queue.version, forgetPage: queue.forgetPage,
    keepMine: () => flush("mine"), reloadTheirs: () => flush("theirs"),
  };
}
