// COPY of frontend/src/components/RecipientPicker.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";
import { byPosition, lastFirst } from "../../../frontend/src/common.js";

// New message's recipients: everyone (`value` null), or the ids picked, by
// position, last name, first name. `max`: how many can be picked (an older
// backend takes one).
export default function RecipientPicker({ people, value, onChange, everyone, max, disabled }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    const outside = (e) => !ref.current?.contains(e.target) && setOpen(false);
    if (open) document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const picked = new Set(value || []);
  const chosen = byPosition(people).flatMap(([, list]) => list).filter((p) => picked.has(p.id));
  const label = value === null ? everyone : !chosen.length ? "Pick recipients" : chosen.length > 2 ? `${chosen.length} people` : chosen.map(lastFirst).join("; ");
  const words = find.trim().toLowerCase();
  const shown = byPosition(people.filter((p) => !words || `${p.name} ${lastFirst(p)}`.toLowerCase().includes(words)));

  // Ticks or unticks them all; in the list's order.
  function tick(list, on) {
    if (max === 1) {
      onChange(on ? [list[0].id] : []);
      return;
    }
    const next = new Set(picked);
    for (const p of list) {
      if (on) next.add(p.id);
      else next.delete(p.id);
    }
    onChange([...next]);
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing)
    <div className="recipients" ref={ref}
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.preventDefault(); // closes the list, not the message
        e.stopPropagation();
        setOpen(false);
        ref.current.querySelector("button").focus();
      }}>
      <button type="button" className="recipients-button" aria-label={`Recipients: ${label}`} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open ? 
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <div className="recipients-list" role="group" aria-label="Recipients">
          {people.length > 10 && (
            // biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it
            <input type="search" aria-label="Find a person" placeholder="Find" value={find} autoFocus onChange={(e) => setFind(e.target.value)} />
          )}
          <label className="checkbox">
            <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.target.checked ? null : [])} /> {everyone}
          </label>
          {shown.map(([heading, list]) => (
            <div key={heading}>
              {max > 1 ? (
                <label className="checkbox recipients-heading">
                  <input type="checkbox" checked={list.every((p) => picked.has(p.id))} onChange={(e) => tick(list, e.target.checked)} /> {heading}
                </label>
              ) : (
                <div className="recipients-heading">{heading}</div>
              )}
              {list.map((p) => (
                <label key={p.id} className="checkbox recipients-person">
                  <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => tick([p], e.target.checked)} /> {lastFirst(p)}
                </label>
              ))}
            </div>
          ))}
          {max === 1 && <p className="muted small">One person at a time until the latest backend is deployed.</p>}
        </div> : null}
    </div>
  );
}
