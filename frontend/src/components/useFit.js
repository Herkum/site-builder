import { useEffect, useLayoutEffect, useRef } from "react";

// Keeps a table inside its box. While it's too wide: narrower gaps, then
// the longest text (`.clip`, and a row's own name, which keeps more)
// shortens to "…" with the whole of it on hover, then lines may wrap.
const NAME_WIDTHS = [320, 260, 220, 190, 160, 140, 120, 100, 80];

function fitNames(table) {
  const box = table?.parentElement;
  if (!box?.clientWidth) return; // on a tab not showing
  const fits = () => table.offsetWidth <= box.clientWidth;
  table.classList.remove("home-table-tight", "home-table-wraps");
  table.style.removeProperty("--name-width");
  if (!fits()) table.classList.add("home-table-tight");
  for (const width of NAME_WIDTHS) {
    if (fits()) break;
    table.style.setProperty("--name-width", `${width}px`);
  }
  if (!fits()) table.classList.add("home-table-wraps");
  for (const el of table.querySelectorAll(".clip, .game-name strong")) {
    if (el.scrollWidth > el.clientWidth) el.title = el.textContent;
    else el.removeAttribute("title");
  }
}

export function useFit() {
  const ref = useRef(null);
  useLayoutEffect(() => fitNames(ref.current));
  // Also when its tab opens, the window changes, or the font arrives.
  useEffect(() => {
    const el = ref.current;
    const watch = el ? new ResizeObserver(() => fitNames(ref.current)) : null;
    if (el) {
      watch.observe(el.parentElement);
      document.fonts?.ready.then(() => fitNames(ref.current));
    }
    return () => watch?.disconnect();
  });
  return ref;
}
