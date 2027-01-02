// COPY of frontend/src/components/BlockMenu.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import { Icon, Modal } from "../../../frontend/src/components/ui.js";
import { BLOCK_KINDS, KIND_GROUPS } from "./builder/blockKinds.js";

// A kind's drawing, in the club's own colors.
function KindPicture({ picture, theme }) {
  const fill = { c: theme.primary, a: theme.secondary || "#f4c430", g: "#b9c2cd", l: "#dde2e8" };
  return (
    <svg viewBox="0 0 160 90" aria-hidden="true">
      {picture.map(([x, y, width, height, color, r = 1], i) => (
        <rect
          // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
          key={i} x={x} y={y} width={width} height={height} rx={r} fill={fill[color]} />
      ))}
    </svg>
  );
}

// "Add a block": a picture of each kind, in groups, with a search. `where`:
// a sentence saying where the new block goes. onAdd(kind).
export default function BlockMenu({ where, theme, onAdd, onClose }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = (kind) => {
    const { label, description, words } = BLOCK_KINDS[kind];
    return !q || `${label} ${description} ${words}`.toLowerCase().includes(q);
  };
  const shown = KIND_GROUPS.map(([title, kinds]) => [title, kinds.filter(matches)]).filter(([, kinds]) => kinds.length);

  return (
    <Modal title="Add a block" onClose={onClose} className="modal-blocks">
      <button type="button" className="icon-button modal-close" aria-label="Close" onClick={onClose}>
        <Icon name="x" size={18} />
      </button>
      <div className="block-menu-head">
        <p className="muted">{where}</p>
        <input
          type="search"
          className="block-menu-search"
          placeholder="Search blocks"
          aria-label="Search blocks"
          // biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the kind whose name starts with the search, or else
            // the first match.
            const all = shown.flatMap(([, kinds]) => kinds);
            const pick = all.find((k) => BLOCK_KINDS[k].label.toLowerCase().startsWith(q)) || all[0];
            if (e.key === "Enter" && q && pick) onAdd(pick);
          }}
        />
      </div>
      {shown.length === 0 && <p className="muted">No blocks match “{query}”. Try “games”, “photos” or “pay”.</p>}
      {shown.map(([title, kinds]) => (
        <section key={title} className="block-menu-group">
          <h3>{title}</h3>
          <div className="block-menu">
            {kinds.map((kind) => (
              <button key={kind} type="button" className="block-menu-item" onClick={() => onAdd(kind)}>
                <KindPicture picture={BLOCK_KINDS[kind].picture} theme={theme} />
                <strong>{BLOCK_KINDS[kind].label}</strong>
                <span>{BLOCK_KINDS[kind].description}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </Modal>
  );
}
