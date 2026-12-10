import { useState } from "react";
import { api } from "../api.js";
import RecordSection from "./RecordSection.jsx";

// Club data screens. Each gets the club's state from the Editor and
// replaces records in it after the API confirms a save.

const ROLE_LABELS = { admin: "Admin", coach: "Coach" };

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function dateRange(start, end) {
  return start || end ? `${formatDate(start)} – ${formatDate(end)}` : "—";
}

function replaceIn(list, key, record) {
  return list.some((r) => r[key] === record[key])
    ? list.map((r) => (r[key] === record[key] ? record : r))
    : [...list, record];
}

function staffLabel(member) {
  return member.name ? `${member.name} (${member.email})` : member.email;
}

export function TeamsSection({ club, setClub, isAdmin, myEmail }) {
  const { site, seasons, teams, staff } = club;
  const seasonName = (id) => seasons.find((s) => s.season_id === id)?.name || "—";
  const staffByEmail = Object.fromEntries(staff.map((m) => [m.email, m]));
  const coachNames = (emails = []) =>
    emails.length ? emails.map((e) => staffByEmail[e]?.name || e).join(", ") : "—";
  const sorted = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const coaches = (team) => team.coach_emails || [];

  const fields = (team) => {
    // Coaches may edit only the description and photo of teams they coach.
    const locked = !isAdmin;
    return [
      { name: "name", label: "Team name", type: "text", readOnly: locked },
      {
        name: "season_id",
        label: "Season",
        type: "select",
        options: [["", "No season"], ...seasons.map((s) => [s.season_id, s.name])],
        readOnly: locked,
        display: seasonName,
      },
      { name: "division", label: "Age group / division", type: "text", hint: "e.g. 14U, Varsity, Girls 10-12", readOnly: locked },
      {
        name: "coach_emails",
        label: "Coaches",
        type: "checklist",
        options: staff.map((m) => [m.email, staffLabel(m)]),
        emptyText: "Add people on the Staff tab first.",
        readOnly: locked,
        display: coachNames,
      },
      { name: "photo", label: "Team photo", type: "image" },
      { name: "description", label: "Description", type: "textarea", rows: 4 },
    ].filter((f) => team || !f.readOnly);
  };

  return (
    <RecordSection
      title="Teams"
      intro={isAdmin ? "Every team in the club. Coaches can update the teams assigned to them." : "Teams you coach can be edited here."}
      items={sorted}
      rowKey={(t) => t.team_id}
      columns={[
        { label: "Team", render: (t) => <strong>{t.name}</strong> },
        { label: "Division", render: (t) => t.division || "—" },
        { label: "Season", render: (t) => seasonName(t.season_id) },
        { label: "Coaches", render: (t) => coachNames(coaches(t)) },
      ]}
      fields={fields}
      newRecord={{ name: "", season_id: seasons[0]?.season_id || "", division: "", coach_emails: [], photo: "", description: "" }}
      addLabel="Team"
      emptyText={isAdmin ? "No teams yet. Add your first team to start building rosters and schedules." : "No teams yet."}
      canAdd={isAdmin}
      canEdit={(t) => isAdmin || coaches(t).includes(myEmail)}
      canDelete={() => isAdmin}
      deleteMessage={(t) => `“${t.name}” will be removed from the club. This can't be undone.`}
      onSave={async (values, team) => {
        const { name, season_id, division, coach_emails, photo, description } = values;
        const body = isAdmin ? { name, season_id, division, coach_emails, photo, description } : { photo, description };
        const saved = team ? await api.updateTeam(site.site_id, team.team_id, body) : await api.createTeam(site.site_id, body);
        setClub((c) => ({ ...c, teams: replaceIn(c.teams, "team_id", saved) }));
      }}
      onDelete={async (team) => {
        await api.deleteTeam(site.site_id, team.team_id);
        setClub((c) => ({ ...c, teams: c.teams.filter((t) => t.team_id !== team.team_id) }));
      }}
    />
  );
}

export function SeasonsSection({ club, setClub }) {
  const { site, seasons, teams } = club;
  // Newest first; ISO dates sort as strings.
  const sorted = [...seasons].sort((a, b) => (b.start_date || "").localeCompare(a.start_date || ""));
  const teamCount = (id) => teams.filter((t) => t.season_id === id).length;

  return (
    <RecordSection
      title="Seasons"
      intro="Seasons group your teams and set when registration is open."
      items={sorted}
      rowKey={(s) => s.season_id}
      columns={[
        { label: "Season", render: (s) => <strong>{s.name}</strong> },
        { label: "Dates", render: (s) => dateRange(s.start_date, s.end_date) },
        { label: "Registration", render: (s) => dateRange(s.registration_opens, s.registration_closes) },
        { label: "Teams", render: (s) => teamCount(s.season_id) },
      ]}
      fields={(season) => {
        // New seasons must be in the future (the seasons Lambda enforces
        // it); existing ones can be corrected freely.
        const tomorrow = season ? undefined : offsetIso(1);
        const today = season ? undefined : todayIso();
        return [
          { name: "name", label: "Season name", type: "text", hint: "e.g. Winter 2027" },
          { name: "start_date", label: "Starts", type: "date", min: tomorrow, hint: season ? undefined : "After today" },
          { name: "end_date", label: "Ends", type: "date", min: tomorrow },
          { name: "registration_opens", label: "Registration opens", type: "date", min: today, hint: "Optional" },
          { name: "registration_closes", label: "Registration closes", type: "date", min: today, hint: "Optional" },
        ];
      }}
      newRecord={{ name: "", start_date: "", end_date: "", registration_opens: "", registration_closes: "" }}
      addLabel="Season"
      emptyText="No seasons yet. Add one, then assign teams to it."
      deleteMessage={(s) => `“${s.name}” will be deleted. Seasons that still have teams can't be deleted.`}
      onSave={async (values, season) => {
        const { name, start_date, end_date, registration_opens, registration_closes } = values;
        const body = { name, start_date, end_date, registration_opens, registration_closes };
        const saved = season
          ? await api.updateSeason(site.site_id, season.season_id, body)
          : await api.createSeason(site.site_id, body);
        setClub((c) => ({ ...c, seasons: replaceIn(c.seasons, "season_id", saved) }));
      }}
      onDelete={async (season) => {
        await api.deleteSeason(site.site_id, season.season_id);
        setClub((c) => ({ ...c, seasons: c.seasons.filter((s) => s.season_id !== season.season_id) }));
      }}
    />
  );
}

export function StaffSection({ club, setClub, myEmail }) {
  const { site, staff, teams } = club;
  const sorted = [...staff].sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email));
  const coachedTeams = (email) =>
    teams
      .filter((t) => (t.coach_emails || []).includes(email))
      .map((t) => t.name)
      .join(", ") || "—";

  return (
    <RecordSection
      title="Staff"
      intro="Admins manage everything. Coaches can view the club and edit the teams they coach. People you add see this club as soon as they sign in with that email. Turn on “Show on the website” to list someone, with their photo and profile, on Contact blocks."
      items={sorted}
      rowKey={(m) => m.email}
      columns={[
        {
          label: "Person",
          render: (m) => (
            <>
              <strong>{m.name || m.email}</strong>
              {m.name && <div className="muted small">{m.email}</div>}
              {m.email === myEmail && <span className="pill">You</span>}
            </>
          ),
        },
        { label: "Role", render: (m) => m.title || ROLE_LABELS[m.role] || m.role },
        { label: "Coaches", render: (m) => coachedTeams(m.email) },
        { label: "On website", render: (m) => (m.show_on_site ? "Shown" : "Hidden") },
      ]}
      fields={(member) => [
        member
          ? { name: "email", label: "Email", type: "text", readOnly: true }
          : { name: "email", label: "Email", type: "text", hint: "They sign in with this address." },
        { name: "name", label: "Name", type: "text" },
        {
          name: "role",
          label: "Access",
          type: "select",
          options: [["coach", "Coach"], ["admin", "Admin"]],
          hint: "Admins manage everything; coaches edit only their teams.",
        },
        {
          name: "show_on_site",
          label: "Website",
          type: "checkbox",
          text: "Show on the website",
          hint: "Listed by Contact blocks set to list staff. Needs a name.",
        },
        { name: "title", label: "Title", type: "text", hint: "e.g. Head Coach, 14U Girls or Club President. Empty shows their access level." },
        { name: "photo", label: "Photo", type: "image" },
        { name: "bio", label: "Profile", type: "textarea", rows: 5, hint: "Background, experience, what they love about the game." },
        { name: "phone", label: "Public phone", type: "text", hint: "Optional, shown on the website" },
        { name: "show_email", label: "Public email", type: "checkbox", text: "Show their email on the website" },
      ]}
      newRecord={{ email: "", name: "", role: "coach", show_on_site: false, title: "", photo: "", bio: "", phone: "", show_email: false }}
      addLabel="Staff member"
      emptyText="No staff."
      deleteMessage={(m) =>
        m.email === myEmail
          ? "You'll lose access to this club."
          : `${m.email} will lose access to this club and be removed as coach from their teams.`
      }
      onSave={async (values, member) => {
        const { name, role, show_on_site, title, photo, bio, phone, show_email } = values;
        const profile = { name, role, show_on_site: show_on_site === true, title, photo, bio, phone, show_email: show_email === true };
        const saved = member
          ? await api.updateStaff(site.site_id, member.email, profile)
          : await api.addStaff(site.site_id, { email: values.email, ...profile });
        setClub((c) => ({ ...c, staff: replaceIn(c.staff, "email", saved) }));
        // Demoting yourself takes effect immediately.
        if (member?.email === myEmail && saved.role !== "admin") window.location.reload();
      }}
      onDelete={async (member) => {
        await api.removeStaff(site.site_id, member.email);
        if (member.email === myEmail) {
          window.location.hash = "#/";
          return;
        }
        setClub((c) => ({
          ...c,
          staff: c.staff.filter((m) => m.email !== member.email),
          teams: c.teams.map((t) => ({ ...t, coach_emails: (t.coach_emails || []).filter((e) => e !== member.email) })),
        }));
      }}
    />
  );
}

// Local dates as YYYY-MM-DD, `days` from today.
function offsetIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function todayIso() {
  return offsetIso(0);
}

// Mirrors the renderers' windows (currentPosts in render.js).
function postStatus(post, today) {
  if (post.kind === "event") return (post.end_date || post.date) >= today ? "Upcoming" : "Past";
  if (post.date > today) return "Scheduled";
  return post.end_date && post.end_date < today ? "Ended" : "Showing";
}

export function NewsSection({ club, setClub }) {
  const { site, news } = club;
  const today = todayIso();
  // Newest first, like the editor's other date lists.
  const sorted = [...news].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const when = (p) => (p.end_date && p.end_date !== p.date ? dateRange(p.date, p.end_date) : formatDate(p.date));

  return (
    <RecordSection
      title="News & Events"
      intro="Stories and upcoming events for the club's site. Add a News & Events block to any page to show them. The live site updates automatically, and stories appear and expire on their dates."
      items={sorted}
      rowKey={(p) => p.post_id}
      columns={[
        { label: "Title", render: (p) => <strong>{p.title}</strong> },
        { label: "Type", render: (p) => (p.kind === "event" ? "Event" : "News") },
        { label: "Date", render: when },
        { label: "On the site", render: (p) => postStatus(p, today) },
      ]}
      fields={() => [
        { name: "kind", label: "Type", type: "select", options: [["news", "News story"], ["event", "Event"]] },
        { name: "title", label: "Title", type: "text" },
        { name: "date", label: "Date", type: "date", hint: "News: the day it goes up. Event: the day it happens." },
        {
          name: "end_date",
          label: "End date",
          type: "date",
          hint: "Optional. News: the last day it shows. Event: the last day of a multi-day event.",
        },
        { name: "time", label: "Time", type: "text", hint: "Events, optional: e.g. 6:00 PM" },
        { name: "location", label: "Location", type: "text", hint: "Events, optional" },
        { name: "image", label: "Photo", type: "image" },
        { name: "body", label: "Story", type: "textarea", rows: 8, hint: "Leave a blank line between paragraphs" },
      ]}
      newRecord={{ kind: "news", title: "", date: today, end_date: "", time: "", location: "", image: "", body: "" }}
      addLabel="Post"
      emptyText="No news or events yet."
      deleteMessage={(p) => `“${p.title}” will be deleted and removed from the live site.`}
      onSave={async (values, post) => {
        const { kind, title, date, end_date, time, location, image, body } = values;
        const fields = { kind, title, date, end_date, time, location, image, body };
        const saved = post ? await api.updatePost(site.site_id, post.post_id, fields) : await api.createPost(site.site_id, fields);
        setClub((c) => ({ ...c, news: replaceIn(c.news, "post_id", saved) }));
      }}
      onDelete={async (post) => {
        await api.deletePost(site.site_id, post.post_id);
        setClub((c) => ({ ...c, news: c.news.filter((p) => p.post_id !== post.post_id) }));
      }}
    />
  );
}

const KIND_LABELS = { game: "Game", practice: "Practice", event: "Event" };

function gameMatchup(g) {
  if (g.kind === "practice") return g.title || "Practice";
  if (g.kind === "event") return g.title || "Event";
  return `${g.home_away === "away" ? "at" : "vs"} ${g.opponent}`;
}

function gameResult(g) {
  if (g.kind !== "game" || g.our_score === "" || g.opponent_score === "" || g.our_score == null) return "—";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  return `${us > them ? "W" : us < them ? "L" : "T"} ${us}–${them}`;
}

export function ScheduleSection({ club, setClub, isAdmin, myEmail }) {
  const { site, schedule, teams } = club;
  const [teamFilter, setTeamFilter] = useState("");
  const today = todayIso();
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  // Coaches schedule only the teams they coach; the Lambda enforces it.
  const myTeams = isAdmin ? sortedTeams : sortedTeams.filter((t) => (t.coach_emails || []).includes(myEmail));
  const myTeamIds = new Set(myTeams.map((t) => t.team_id));
  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "—";
  const sorted = [...schedule]
    .filter((g) => !teamFilter || g.team_id === teamFilter)
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  return (
    <RecordSection
      title="Schedule"
      intro={
        isAdmin
          ? "Games, practices, and events for every team. Coaches can add and score their own teams' games. Schedule blocks on your pages show this list, and the live site updates automatically."
          : "Games, practices, and events for the teams you coach, including scores."
      }
      toolbar={
        teams.length > 1 && (
          <label className="inline-field">
            Team
            <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
              <option value="">All teams</option>
              {sortedTeams.map((t) => (
                <option key={t.team_id} value={t.team_id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )
      }
      items={sorted}
      rowKey={(g) => g.game_id}
      columns={[
        {
          label: "Date",
          render: (g) => (
            <>
              <strong>{formatDate(g.date)}</strong>
              {g.time && <div className="muted small">{g.time}</div>}
              {g.date < today && <span className="pill">Past</span>}
            </>
          ),
        },
        { label: "Team", render: (g) => teamName(g.team_id) },
        {
          label: "Event",
          render: (g) => (
            <>
              {gameMatchup(g)}
              {g.kind === "game" && g.title && <div className="muted small">{g.title}</div>}
            </>
          ),
        },
        { label: "Location", render: (g) => g.location || (g.kind === "game" && g.home_away === "home" ? "Home" : "—") },
        { label: "Result", render: gameResult },
      ]}
      fields={() => [
        {
          name: "team_id",
          label: "Team",
          type: "select",
          options: [["", "Choose a team"], ...myTeams.map((t) => [t.team_id, t.name])],
        },
        { name: "kind", label: "Type", type: "select", options: Object.entries(KIND_LABELS) },
        { name: "date", label: "Date", type: "date" },
        { name: "time", label: "Time", type: "text", hint: "e.g. 6:00 PM, or TBA" },
        { name: "opponent", label: "Opponent", type: "text", hint: "Games only" },
        {
          name: "home_away",
          label: "Home or away",
          type: "select",
          options: [["home", "Home (vs)"], ["away", "Away (at)"], ["neutral", "Neutral site (vs)"]],
          hint: "Games only",
        },
        { name: "title", label: "Name", type: "text", hint: "Events: the event's name. Games: an optional label, e.g. League or Holiday Classic." },
        { name: "location", label: "Location", type: "text", hint: "e.g. Main Gym. Empty for a home game shows “Home”." },
        { name: "address", label: "Address", type: "text", hint: "Optional: adds a map link" },
        { name: "our_score", label: "Our score", type: "text", hint: "After the game" },
        { name: "opponent_score", label: "Their score", type: "text" },
        { name: "notes", label: "Notes", type: "textarea", rows: 2, hint: "Optional, shown in the schedule table" },
      ]}
      newRecord={{
        team_id: teamFilter && myTeamIds.has(teamFilter) ? teamFilter : myTeams[0]?.team_id || "",
        kind: "game",
        date: today,
        time: "",
        opponent: "",
        home_away: "home",
        title: "",
        location: "",
        address: "",
        our_score: "",
        opponent_score: "",
        notes: "",
      }}
      addLabel="Game or event"
      emptyText={
        myTeams.length
          ? "Nothing on the schedule yet."
          : isAdmin
            ? "Add a team on the Teams tab first."
            : "You aren't coaching any teams yet."
      }
      canAdd={myTeams.length > 0}
      canEdit={(g) => isAdmin || myTeamIds.has(g.team_id)}
      canDelete={(g) => isAdmin || myTeamIds.has(g.team_id)}
      deleteMessage={(g) => `${gameMatchup(g)} on ${formatDate(g.date)} will be removed from the schedule.`}
      onSave={async (values, game) => {
        const { team_id, kind, date, time, opponent, home_away, title, location, address, our_score, opponent_score, notes } = values;
        const fields = { team_id, kind, date, time, opponent, home_away, title, location, address, our_score, opponent_score, notes };
        const saved = game ? await api.updateGame(site.site_id, game.game_id, fields) : await api.createGame(site.site_id, fields);
        setClub((c) => ({ ...c, schedule: replaceIn(c.schedule, "game_id", saved) }));
      }}
      onDelete={async (game) => {
        await api.deleteGame(site.site_id, game.game_id);
        setClub((c) => ({ ...c, schedule: c.schedule.filter((g) => g.game_id !== game.game_id) }));
      }}
    />
  );
}
