// COPY of frontend/src/components/builder/inlineEdit.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
// Typing in the preview: which setting an element's text is, and the props
// with new text. The preview names the element by role ("heading", "para",
// "button") and index; editing is refused unless the element shows exactly
// that setting (not tag-filled text).

// A Content block's text as the renderers split it into paragraphs.
const BLANK_LINE_RE = /\n\s*\n/;

function paragraphsOf(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split(BLANK_LINE_RE)
    .map((p) => p.trim())
    .filter((p) => p);
}

const squash = (text) => String(text).replace(/\s+/g, " ").trim();
const tagged = (text) => String(text).includes("{{");

// The start of an edit: the setting it changes, or null if it can't be
// typed in the preview. { blockId, role, index, paras? }
export function startInlineEdit(block, { role, index, text }) {
  const p = block?.props || {};
  if (role === "heading") {
    return typeof p.heading === "string" && !tagged(p.heading) && squash(p.heading) === squash(text) ? { blockId: block.id, role } : null;
  }
  if (block?.type !== "content") return null;
  if (role === "button") {
    return typeof p.buttonText === "string" && !tagged(p.buttonText) && squash(p.buttonText) === squash(text) ? { blockId: block.id, role } : null;
  }
  if (role === "para") {
    const paras = paragraphsOf(p.text);
    const ok = Number.isInteger(index) && index < paras.length && !tagged(paras[index]) && squash(paras[index]) === squash(text);
    return ok ? { blockId: block.id, role, index, paras } : null;
  }
  return null;
}

// The block's props with the typed text in place. Headings and buttons are
// one line; a paragraph keeps its line breaks.
export function applyInlineEdit(session, props, text) {
  if (session.role === "heading") return { ...props, heading: text.replace(/\s*\n\s*/g, " ") };
  if (session.role === "button") return { ...props, buttonText: text.replace(/\s*\n\s*/g, " ") };
  const paras = [...session.paras];
  paras[session.index] = text.trim();
  return { ...props, text: paras.filter((p) => p).join("\n\n") };
}
