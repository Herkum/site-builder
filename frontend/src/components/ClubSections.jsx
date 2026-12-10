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
      fields={() => [
        { name: "name", label: "Season name", type: "text", hint: "e.g. Winter 2027" },
        { name: "start_date", label: "Starts", type: "date" },
        { name: "end_date", label: "Ends", type: "date" },
        { name: "registration_opens", label: "Registration opens", type: "date", hint: "Optional" },
        { name: "registration_closes", label: "Registration closes", type: "date", hint: "Optional" },
      ]}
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
      intro="Admins manage everything. Coaches can view the club and edit the teams they coach. People you add see this club as soon as they sign in with that email."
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
        { label: "Role", render: (m) => ROLE_LABELS[m.role] || m.role },
        { label: "Coaches", render: (m) => coachedTeams(m.email) },
      ]}
      fields={(member) => [
        member
          ? { name: "email", label: "Email", type: "text", readOnly: true }
          : { name: "email", label: "Email", type: "text", hint: "They sign in with this address." },
        { name: "name", label: "Name", type: "text", hint: "Optional" },
        { name: "role", label: "Role", type: "select", options: [["coach", "Coach"], ["admin", "Admin"]] },
      ]}
      newRecord={{ email: "", name: "", role: "coach" }}
      addLabel="Staff member"
      emptyText="No staff."
      deleteMessage={(m) =>
        m.email === myEmail
          ? "You'll lose access to this club."
          : `${m.email} will lose access to this club and be removed as coach from their teams.`
      }
      onSave={async (values, member) => {
        const saved = member
          ? await api.updateStaff(site.site_id, member.email, { name: values.name, role: values.role })
          : await api.addStaff(site.site_id, { email: values.email, name: values.name, role: values.role });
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
