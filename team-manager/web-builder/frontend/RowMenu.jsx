// COPY of frontend/src/components/RowMenu.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../../frontend/src/components/ui.js";

// A row's one ⋯ button and its menu. `items`: { label, onClick, disabled,
// danger, title }, or { label, items } for a second list ("Move to another
// page"); empty ones are skipped. Drawn fixed beside the button, so a
// scrolling panel can't cut it off.
export default function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(null); // the item whose own list shows
  const [place, setPlace] = useState({ top: 0, left: 0 });
  const button = useRef(null);
  const list = useRef(null);
  const id = useId();
  const shown = (sub ? sub.items : items).filter(Boolean);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures when a sub-menu opens
  useLayoutEffect(() => {
    if (!open) return;
    const at = button.current.getBoundingClientRect();
    const box = list.current.getBoundingClientRect();
    const below = at.bottom + 4;
    const fits = below + box.height <= window.innerHeight - 8;
    setPlace({
      top: fits ? below : Math.max(8, at.top - box.height - 4),
      left: Math.max(8, Math.min(at.right - box.width, window.innerWidth - box.width - 8)),
    });
    list.current.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [open, sub]);

  useEffect(() => {
    const close = () => setOpen(false);
    const away = (e) => !list.current?.contains(e.target) && !button.current?.contains(e.target) && close();
    const scrolled = (e) => !list.current?.contains(e.target) && close();
    if (open) {
      document.addEventListener("mousedown", away);
      window.addEventListener("blur", close); // a click in the preview's frame
      window.addEventListener("resize", close);
      window.addEventListener("scroll", scrolled, true);
    }
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [open]);

  function onKeyDown(e) {
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      button.current?.focus();
      setOpen(false);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...list.current.querySelectorAll("button:not(:disabled)")];
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
  }

  function choose(item) {
    if (item.items) {
      setSub(item);
      return;
    }
    button.current?.focus({ preventScroll: true });
    setOpen(false);
    item.onClick();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={open ? "row-menu-button on" : "row-menu-button"}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setSub(null);
          setOpen(!open);
        }}
      >
        <Icon name="more" size={18} />
      </button>
      {open ? <div ref={list} id={id} className="row-menu" role="menu" aria-label={sub ? sub.label : label} style={place} onKeyDown={onKeyDown}>
          {sub ? <p className="row-menu-title">{sub.label}</p> : null}
          {shown.map((item, i) => (
            <button

                // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
                key={`${item.label}${i}`}
              type="button"
              role="menuitem"
              className={item.danger ? "danger" : undefined}
              disabled={item.disabled}
              title={item.title}
              onClick={() => choose(item)}
            >
              {item.label}
              {item.items ? <span aria-hidden="true">›</span> : null}
            </button>
          ))}
        </div> : null}
    </>
  );
}
