// COPY of frontend/src/components/UsagePanels.jsx,
// the app uses this one since 2027-01-01; the original stays until Club
// Manager's step 6: change both; tests/drift.test.js compares them.
import { formatDate, spaceText } from "../../frontend/src/common.js";

// The club website's visits over the last 30 days (sites/visits.py, from the
// sites distribution's logs): Club Info › Usage (Admins), the club page in My
// Clubs (Club Managers) and Platform › Management (Platform Admins).
export function WebsiteVisits({ visits }) {
  if (!visits) return null;
  if (!visits.counted) {
    return <p className="muted small">No visits counted in the last 30 days. Each day&apos;s visits are counted the next morning (UTC).</p>;
  }
  const most = Math.max(1, ...visits.days.map((d) => d.views));
  const first = visits.days[0]?.day;
  const last = visits.days.at(-1)?.day;
  return (
    <div className="visits">
      <p className="visits-summary">
        <strong>{visits.views.toLocaleString()}</strong> page views and <strong>{visits.visitors.toLocaleString()}</strong> visits
        {first ? <span className="muted"> from {formatDate(first)} to {formatDate(last)}</span> : null}
      </p>
      <div className="visits-chart" role="img" aria-label={`Page views a day, ${visits.views.toLocaleString()} in all`}>
        {visits.days.map((d) => (
          <span key={d.day} className="visits-bar" title={`${formatDate(d.day)}: ${d.views.toLocaleString()} page views, ${d.visitors.toLocaleString()} visits`}>
            <span style={{ height: `${Math.round((d.views / most) * 100)}%` }} />
          </span>
        ))}
      </div>
      <p className="muted small">
        A visit is one device on one day. Days are UTC, counted the next morning. The club&apos;s own domain, if it has one, isn&apos;t counted yet.
      </p>
      {visits.pages.length ? (
        <table className="home-table home-table-compact">
          <thead><tr><th>Most viewed pages</th><th className="num">Views</th></tr></thead>
          <tbody>
            {visits.pages.map((p) => (
              <tr key={p.path}><td className="clip">{p.path === "/" ? "Home" : p.path}</td><td className="num">{p.views.toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

// Album space album by album (common.album_catalog: website and team
// albums), biggest first, with files no album uses and the total.
export function AlbumSpace({ catalog, limitBytes }) {
  if (!catalog) return null;
  const rows = catalog.albums.filter((a) => a.files);
  if (!rows.length && !catalog.loose.files) return <p className="muted small">No album photos or videos yet.</p>;
  return (
    <table className="home-table home-table-compact">
      <thead><tr><th>Album</th><th>Where</th><th className="num">Files</th><th className="num">Space</th></tr></thead>
      <tbody>
        {rows.map((a) => (
          <tr key={`${a.kind}-${a.album_id}`}>
            <td>{a.title || "Untitled album"}</td>
            <td>{a.kind === "team" ? `Team album · ${a.team}` : "Website"}</td>
            <td className="num">{a.files.toLocaleString()}</td>
            <td className="num">{spaceText(a.bytes)}</td>
          </tr>
        ))}
        {catalog.loose.files ? (
          <tr>
            <td title="Photos taken out of an album, or uploaded and never saved: they still take space until they are cleaned up">Not in any album</td>
            <td className="muted">Website</td>
            <td className="num">{catalog.loose.files.toLocaleString()}</td>
            <td className="num">{spaceText(catalog.loose.bytes)}</td>
          </tr>
        ) : null}
      </tbody>
      <tfoot>
        <tr>
          <th colSpan={3}>Total{limitBytes ? ` (the plan allows ${spaceText(limitBytes)})` : ""}</th>
          <th className="num">{spaceText(catalog.total)}</th>
        </tr>
      </tfoot>
    </table>
  );
}
