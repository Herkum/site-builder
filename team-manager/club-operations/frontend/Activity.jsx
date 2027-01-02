// COPY of frontend/src/components/Activity.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import { api, dollars } from "../../../frontend/src/common.js";
import { DateCell, RecordSection, usePages } from "../../../frontend/src/components/ui.js";

const ROUTE_PREFIX_RE = /^[A-Z]+ \/sites\/\{site_id\}\/?/;

// The audit log (audit Lambda), newest first, admins only: who changed what
// and when, with the names of the fields sent (never their values). Written
// by every Lambda that changes data (common.audited).
const AREAS = {
  sites: "Club", pages: "Web Builder", publish: "Publishing", staff: "Edit Access", seasons: "Seasons", teams: "Teams",
  news: "News", schedule: "Schedule", players: "Players", locations: "Locations", albums: "Albums", family: "Family portal",
  families: "Parents", registrations: "Registration", files: "Files", sponsors: "Sponsors", messages: "Messages",
  billing: "Billing", signups: "Volunteer Sign-up", uploads: "Uploads",
};
// Payments that didn't happen (billing Lambda, _not_paid).
const OUTCOMES = { declined: "Card declined", stopped: "Payment stopped" };
const VERBS = { POST: "Added", PUT: "Changed", DELETE: "Deleted" };

function what(row) {
  if (row.outcome) return [dollars(row.amount_cents), row.about, row.last4 && `card ···· ${row.last4}`].filter(Boolean).join(" · ");
  const route = String(row.route || "").replace(ROUTE_PREFIX_RE, "");
  return route.replace(/\{[a-z_]+\}/g, "…") || "club";
}

const localDay = (at) => new Date(at).toLocaleDateString("en-CA"); // YYYY-MM-DD

export default function Activity({ site }) {
  const siteId = site.site_id;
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
    (r) => (!area || r.function === area) && (!term || [r.actor, r.route, OUTCOMES[r.outcome], r.reason, r.about, r.last4, ...(r.fields || []), ...Object.values(r.targets || {})].join(" ").toLowerCase().includes(term)),
  );
  const areas = [...new Set(entries.map((r) => r.function))].filter(Boolean).sort((a, b) => a.localeCompare(b));

  const [rows, pager] = usePages(shown, `${area}|${term}`, 25);

  return (
    <RecordSection
      title="Activity"
      intro="Every change made in the club: who, when, and which fields (not their values). Declined cards and stopped payments too. Kept when the club is deleted (archived)."
      band={{ site, note: "Who changed what, and when.", notice: error && <p className="error-text" role="alert">{error}</p> }}
      listTitle="Changes"
      compact
      canAdd={false}
      canEdit={() => false}
      canDelete={() => false}
      toolbar={
        <div className="list-filters">
          <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">All areas</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {AREAS[a] || a}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Person or field" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search activity" />
        </div>
      }
      items={rows}
      rowKey={(r) => r.log_id}
      emptyText={loading ? "Loading…" : `No activity${term || area ? " matches" : " yet"}.`}
      columns={[
        { label: "Date", render: (r) => <DateCell date={localDay(r.at)} /> },
        { label: "Time", render: (r) => <span className="one-line">{new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> },
        { label: "Who", lead: true, render: (r) => <span className="clip">{r.actor || "System"}</span> },
        {
          label: "Action",
          render: (r) => (r.outcome ? <span className="pill pill-danger">{OUTCOMES[r.outcome] || r.outcome}</span> : <span className="one-line">{VERBS[r.method] || r.method}</span>),
        },
        { label: "Area", render: (r) => <span className="one-line">{AREAS[r.function] || r.function}</span> },
        { label: "What", render: (r) => <span className="clip">{what(r)}</span> },
        { label: "Fields", render: (r) => <span className="clip">{r.outcome ? r.reason : (r.fields || []).filter((f) => !f.startsWith("base_")).join(", ") || "—"}</span> },
      ]}
      footer={
        <>
          {pager}
          {next ? <button type="button" className="btn" disabled={loading} onClick={() => load(next)}>
              {loading ? "Loading…" : "Load older"}
            </button> : null}
        </>
      }
    />
  );
}
