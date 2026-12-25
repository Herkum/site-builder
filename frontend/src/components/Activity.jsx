import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

// The audit log (audit Lambda), newest first, admins only: who changed what
// and when, with the names of the fields sent (never their values). Written
// by every Lambda that changes data (common.audited).
const AREAS = {
  sites: "Club", pages: "Web Builder", publish: "Publishing", staff: "Edit Access", seasons: "Seasons", teams: "Teams",
  news: "News", schedule: "Schedule", players: "Players", locations: "Locations", albums: "Albums", family: "Family portal",
  families: "Parents", registrations: "Registration", files: "Files", sponsors: "Sponsors", messages: "Messages",
  billing: "Billing", signups: "Volunteer Sign-up", uploads: "Uploads",
};
const VERBS = { POST: "Added", PUT: "Changed", DELETE: "Deleted" };

function what(row) {
  const route = String(row.route || "").replace(/^[A-Z]+ \/sites\/\{site_id\}\/?/, "");
  return route.replace(/\{[a-z_]+\}/g, "…") || "club";
}

export default function Activity({ siteId }) {
  const [entries, setEntries] = useState([]);
  const [next, setNext] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("");

  const load = useCallback(
    (before) => {
      setLoading(true);
      api.getAudit(siteId, before).then(
        (r) => {
          setEntries((old) => (before ? [...old, ...r.entries] : r.entries));
          setNext(r.next);
          setLoading(false);
        },
        (e) => {
          setError(e.message);
          setLoading(false);
        },
      );
    },
    [siteId],
  );
  useEffect(() => {
    load();
  }, [load]);

  const term = search.trim().toLowerCase();
  const shown = entries.filter(
    (r) => (!area || r.function === area) && (!term || [r.actor, r.route, ...(r.fields || []), ...Object.values(r.targets || {})].join(" ").toLowerCase().includes(term)),
  );
  const areas = [...new Set(entries.map((r) => r.function))].filter(Boolean).sort();

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Activity</h1>
          <p className="muted">Every change made in the club: who, when, and which fields (not their values). Kept when the club is deleted (archived).</p>
        </div>
      </div>
      <div className="record-toolbar">
        <input type="search" placeholder="Search people, fields, ids" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search activity" />
        <label className="inline-field">
          Area
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">All</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {AREAS[a] || a}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="error-text">{error}</p>}
      <table className="record-table">
        <thead>
          <tr>
            <th>When</th>
            <th>Who</th>
            <th>What</th>
            <th>Fields</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.log_id}>
              <td className="small">{new Date(r.at).toLocaleString()}</td>
              <td>{r.actor || <span className="muted">System</span>}</td>
              <td>
                {VERBS[r.method] || r.method} · {AREAS[r.function] || r.function}
                <div className="muted small">{what(r)}</div>
              </td>
              <td className="small">{(r.fields || []).join(", ") || "—"}</td>
            </tr>
          ))}
          {!shown.length && !loading && (
            <tr>
              <td colSpan={4} className="muted">
                No activity{term || area ? " matches" : " yet"}.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {loading && <p className="muted">Loading…</p>}
      {next && !loading && (
        <button className="btn" onClick={() => load(next)}>
          Load older
        </button>
      )}
    </div>
  );
}
