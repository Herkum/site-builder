// COPY of frontend/src/components/Scores.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useState } from "react";
import { api, clubTimeZone, localDate, setClubZone, teamLabel, timeRange, todayIn } from "../../../frontend/src/common.js";
import { ScreenBar } from "../../../frontend/src/components/ui.js";

// A Scorekeeper's screen (#/sites/<id>/scorekeeper/scores): the games of the
// teams that tag them (the schedule Lambda's GET .../scores), each with its
// score to enter or correct. Not staff (decided 2026-12-26): nothing else
// of the club, and only the scores change (the Lambda's scores_only).
export default function Scores({ siteId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getScores(siteId).then(setData, (e) => setError(e.message === "not found" ? "You don't keep score for any of this club's teams." : e.message));
  }, [siteId]);
  const site = data?.club || { site_id: siteId, name: "" };
  setClubZone(data?.club?.timezone); // times show in the browser's zone (format.js)
  const replace = (game) => setData((d) => ({ ...d, games: d.games.map((g) => (g.game_id === game.game_id ? { ...g, ...game } : g)) }));

  let body;
  if (error) body = <div className="empty-state"><p>{error}</p></div>;
  else if (!data) body = <p className="muted">Loading…</p>;
  else {
    const today = todayIn(clubTimeZone(data.club.timezone));
    const places = new Map((data.locations || []).map((l) => [l.location_id, l.name]));
    body = data.teams.map((team) => {
      const games = data.games.filter((g) => g.team_id === team.team_id);
      // Played (today and before) first, newest first; then what's coming.
      const played = games.filter((g) => g.date && g.date <= today).sort((a, b) => b.date.localeCompare(a.date));
      const coming = games.filter((g) => !g.date || g.date > today).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      return (
        <section key={team.team_id} className="record-section">
          <h2>{teamLabel(team)}</h2>
          {!games.length ? (
            <p className="muted">No games scheduled yet.</p>
          ) : (
            <table className="record-table scores-table">
              <thead>
                <tr><th>Date</th><th>Game</th><th>Where</th><th>{team.name || "Us"}</th><th>Them</th><th aria-label="Save" /></tr>
              </thead>
              <tbody>
                {[...played, ...coming].map((g) => (
                  <ScoreRow key={g.game_id} siteId={siteId} game={g} place={places.get(g.location_id) || g.location || ""}
                    onSaved={replace} />
                ))}
              </tbody>
            </table>
          )}
        </section>
      );
    });
    if (!data.teams.length) body = <div className="empty-state"><p>You don't keep score for any team yet.</p></div>;
  }
  return (
    <div className="editor">
      <ScreenBar site={site} name="Scores" role="Scorekeeper" />
      <main className="club-section">
        <p className="muted">Enter the score after each game; you can correct it any time. The website updates by itself.</p>
        {body}
      </main>
    </div>
  );
}

const day = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "—");

function ScoreRow({ siteId, game, place, onSaved }) {
  const [ours, setOurs] = useState(game.our_score || "");
  const [theirs, setTheirs] = useState(game.opponent_score || "");
  const [state, setState] = useState("");
  const changed = ours !== (game.our_score || "") || theirs !== (game.opponent_score || "");
  const digits = (set) => (e) => set(e.target.value.replace(/\D/g, "").slice(0, 3));
  async function save() {
    setState("saving");
    try {
      onSaved(await api.updateGame(siteId, game.game_id, { our_score: ours, opponent_score: theirs }));
      setState("saved");
    } catch (e) {
      setState(e.message);
    }
  }
  const matchup = `${game.home_away === "away" ? "at" : "vs"} ${game.opponent || "TBD"}`;
  return (
    <tr>
      <td><span className="one-line">{day(localDate(game))}{game.time ? ` · ${timeRange(game)}` : ""}</span></td>
      <td>{matchup}</td>
      <td>{place || "—"}</td>
      <td><input className="score-input" inputMode="numeric" aria-label={`Our score ${matchup}`} value={ours} onChange={digits(setOurs)} /></td>
      <td><input className="score-input" inputMode="numeric" aria-label={`Their score ${matchup}`} value={theirs} onChange={digits(setTheirs)} /></td>
      <td>
        <button type="button" className="btn btn-sm btn-primary" disabled={!changed || state === "saving"} onClick={save}>{state === "saving" ? "Saving…" : "Save"}</button>
        {state === "saved" && !changed && <span className="muted small"> Saved</span>}
        {state && !["saving", "saved"].includes(state) && <span className="error-text small" role="alert"> {state}</span>}
      </td>
    </tr>
  );
}
