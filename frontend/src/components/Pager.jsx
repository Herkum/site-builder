import { useState } from "react";

// A page of a long list, and the pager under it. `reset` (the filters): a
// change goes back to the first page.
export function usePages(items, reset, first = 10) {
  const [size, setSize] = useState(first);
  const [at, go] = useState(0);
  const [filters, setFilters] = useState(reset);
  if (filters !== reset) {
    setFilters(reset);
    go(0);
  }
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(at, pages - 1);
  const pager = items.length > 10 && (
    <div className="pager">
      <span className="muted small">{page * size + 1}–{Math.min(items.length, (page + 1) * size)} of {items.length}</span>
      <label className="inline-field">
        Rows
        <select value={size} onChange={(e) => { setSize(Number(e.target.value)); go(0); }}>
          {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => go(page - 1)}>‹ Previous</button>
      <span className="small">Page {page + 1} of {pages}</span>
      <button type="button" className="btn btn-sm" disabled={page >= pages - 1} onClick={() => go(page + 1)}>Next ›</button>
    </div>
  );
  return [items.slice(page * size, (page + 1) * size), pager];
}
