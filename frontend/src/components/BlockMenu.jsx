import { useState } from "react";
import { BLOCK_TYPES } from "../blockTypes.js";
import { Modal } from "./Modal.jsx";

// "Add a block": the block types in groups, with an icon each and a search.
// Types not listed in a group (a new one, say) show under Other.
const GROUPS = [
  ["Text & media", ["content", "features", "image", "video"]],
  ["Club data · updates by itself", ["feed", "roster", "staff", "sponsors", "packages", "registration", "store", "albums"]],
  ["Other", ["contact", "html"]],
];

// Stroke icons (24×24), one per block type; also the Settings header's.
const ICONS = {
  content: "M4 6h16M4 11h16M4 16h10",
  features: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  image: "M3 5h18v14H3zM21 16l-5-5-9 8M9 10a1.5 1.5 0 1 0 0-.01",
  photos: "M3 8h14v12H3zM7 4h14v12",
  video: "M3 5h18v14H3zM10 9l5 3-5 3z",
  schedule: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
  feed: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4M7 14h4M7 17h7",
  news: "M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5",
  roster: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 6",
  staff: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  sponsors: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z",
  albums: "M3 3h18v18H3zM3 15l5-5 4 4 3-3 6 6",
  packages: "M20 12v9H4v-9M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z",
  registration: "M9 4h6v3H9zM6 5H5v16h14V5h-1M8 12l2 2 5-5M8 18h8",
  store: "M3 9l2-5h14l2 5M3 9h18M3 9v11h18V9M9 20v-6h6v6",
  contact: "M3 5h18v14H3zM3 7l9 6 9-6",
  html: "M8 8l-4 4 4 4M16 8l4 4-4 4",
};
const GROUP_TINT = ["tint-media", "tint-data", "tint-other"];

export function BlockIcon({ type }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[type] || ICONS.content} />
    </svg>
  );
}

// where: a sentence saying where the new block will go.
export default function BlockMenu({ where, onAdd, onClose }) {
  const [query, setQuery] = useState("");
  const visible = Object.keys(BLOCK_TYPES).filter((type) => !BLOCK_TYPES[type].hidden);
  const grouped = GROUPS.map(([title, types], i) => [title, types.filter((t) => visible.includes(t)), i]);
  const listed = new Set(grouped.flatMap(([, types]) => types));
  grouped[grouped.length - 1][1].push(...visible.filter((t) => !listed.has(t)));
  const q = query.trim().toLowerCase();
  const matches = (type) => !q || `${BLOCK_TYPES[type].label} ${BLOCK_TYPES[type].description}`.toLowerCase().includes(q);
  const shown = grouped.map(([title, types, i]) => [title, types.filter(matches), i]).filter(([, types]) => types.length);

  return (
    <Modal title="Add a block" onClose={onClose} wide>
      <div className="block-menu-head">
        <p className="muted small">{where}</p>
        <input
          type="search"
          className="block-menu-search"
          placeholder="Search blocks"
          aria-label="Search blocks"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the block whose name starts with the search, or
            // else the first match.
            const all = shown.flatMap(([, types]) => types);
            const pick = all.find((t) => BLOCK_TYPES[t].label.toLowerCase().startsWith(q)) || all[0];
            if (e.key === "Enter" && pick) onAdd(pick);
          }}
        />
      </div>
      {shown.length === 0 && <p className="muted">No blocks match “{query}”.</p>}
      {shown.map(([title, types, i]) => (
        <section key={title} className="block-menu-group">
          <h3>{title}</h3>
          <div className="block-menu">
            {types.map((type) => (
              <button key={type} className="block-menu-item" onClick={() => onAdd(type)}>
                <span className={`block-menu-icon ${GROUP_TINT[i]}`}>
                  <BlockIcon type={type} />
                </span>
                <span className="block-menu-text">
                  <strong>{BLOCK_TYPES[type].label}</strong>
                  <span>{BLOCK_TYPES[type].description}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </Modal>
  );
}
