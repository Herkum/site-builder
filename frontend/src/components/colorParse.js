const HEX_DIGITS_RE = /^[0-9a-f]{3}([0-9a-f]{3})?$/i;

export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

// A typed color (hex with or without #, or a CSS name) as #rrggbb, via the
// browser's parser; "" if it isn't one.
export function parseColor(text) {
  let t = String(text || "").trim();
  if (!t) return "";
  if (HEX_DIGITS_RE.test(t)) t = `#${t}`;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return "";
  // Set two different colors first: one that doesn't parse leaves the
  // previous one, so it can't be told apart only if both runs agree.
  const read = (start) => {
    ctx.fillStyle = start;
    ctx.fillStyle = t;
    return ctx.fillStyle;
  };
  const a = read("#000000");
  const b = read("#ffffff");
  return a === b && HEX_COLOR_RE.test(a) ? a.toLowerCase() : "";
}
