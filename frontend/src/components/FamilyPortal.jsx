import { useEffect, useState } from "react";
import { api, familyFiles, playerFiles } from "../api.js";
import { ACTIONS, FAMILY_ROLES, WORKSPACES, openActions, workspaceBySlug, workspaceHref } from "../workspaces.js";
import { formatDate, gameMatchup, gameResult, replaceIn, timeRange, todayIso } from "./ClubSections.jsx";
import PlayersPage, { PlayerEditor } from "./PlayersPage.jsx";
import { FilesPanel } from "./PlayerFiles.jsx";
import { Icon } from "./Icons.jsx";
import RecordSection from "./RecordSection.jsx";

// The family portal (Parents and Players), served by the family
// Lambda, in the Editor's shell.

const fullName = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";

function ScheduleList({ schedule, teamId, locations, limit = 12 }) {
  const today = todayIso();
  const places = Object.fromEntries((locations || []).map((l) => [l.location_id, l.name]));
  const rows = schedule
    .filter((g) => g.team_id === teamId || (g.kind === "event" && !g.team_id))
    .filter((g) => (g.end_date || g.date) >= today)
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))
    .slice(0, limit);
  if (!rows.length) return <p className="muted small">Nothing on the schedule yet.</p>;
  return (
    <ul className="family-schedule">
      {rows.map((g) => (
        <li key={g.game_id}>
          <span>
            <strong>{formatDate(g.date)}</strong>
            {g.time && <div className="muted small">{timeRange(g)}</div>}
          </span>
          <span>
            {gameMatchup(g)}
            {g.kind === "event" && !g.team_id && <span className="muted small"> · every team</span>}
            {gameResult(g) !== "—" && <span className="pill">{gameResult(g)}</span>}
            {(places[g.location_id] || g.location) && <div className="muted small">{places[g.location_id] || g.location}</div>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PlayerFacts({ player, team }) {
  const facts = [
    team?.name,
    player.number && `#${player.number}`,
    player.position,
    player.grade && `Grade ${player.grade}`,
    player.birth_date && `Born ${formatDate(player.birth_date)}`,
  ].filter(Boolean);
  return (
    <p className="family-facts muted">
      {facts.map((f) => (
        <span key={f}>{f}</span>
      ))}
    </p>
  );
}

// The family the club keeps (Parents section): its people, with phone
// numbers the parent can change, its children, and its files.
function FamilyCard({ siteId, family, kids, teamById, onSaved }) {
  const people = [family.parent, ...(family.contacts || [])];
  const [phones, setPhones] = useState(() => people.map((p) => p.phone || ""));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      onSaved(
        await api.updateMyFamily(siteId, family.family_id, {
          family_revision: family.family_revision,
          parent: { phone: phones[0] },
          contacts: phones.slice(1).map((phone) => ({ phone })),
        })
      );
      setMessage("Phone numbers saved.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="family-card">
      <h2>{family.parent.name || family.parent.email || "Your family"}</h2>
      {family.access_until && <p className="muted small">Your family's access runs through {formatDate(family.access_until)}.</p>}
      <h3>Family contacts</h3>
      <div className="field-grid">
        {people.map((p, i) => (
          <label key={i} className="field half">
            <span>
              {p.name || "Parent"}
              {p.relationship && ` (${p.relationship})`}
            </span>
            <input
              value={phones[i]}
              maxLength={40}
              placeholder="Phone"
              onChange={(e) => setPhones(phones.map((x, j) => (j === i ? e.target.value : x)))}
            />
            <small>{p.contact_email || p.email || "No email"}</small>
          </label>
        ))}
      </div>
      <p className="muted small">Edit names and contact details in Players. Ask an admin to update sign-in emails or family membership.</p>
      <button
        className="btn btn-primary btn-sm"
        disabled={busy || phones.every((x, i) => x === (people[i].phone || ""))}
        onClick={save}
      >
        {busy ? "Saving…" : "Save phone numbers"}
      </button>
      {message && <p className="muted small">{message}</p>}
      {error && <p className="error-text">{error}</p>}
      {kids.length > 0 && (
        <>
          <h3>Children</h3>
          <ul className="family-children">
            {kids.map((c) => (
              <li key={c.player_id}>
                {fullName(c)}
                <span className="muted small"> · {teamById[c.team_id]?.name || "No team"}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Family files</h3>
      <FilesPanel siteId={siteId} owner={familyFiles(family.family_id)} canAdd who="Club admins and this family can download these files." />
    </article>
  );
}

// A parent's child: facts, the child's own contacts, approving the child's
// own sign-in, files, and the team's schedule.
function ChildCard({ siteId, child, team, data, onSaved }) {
  const [values, setValues] = useState(() => ({
    phone: child.phone || "",
    email: child.email || "",
  }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const first = child.first_name || "your child";

  async function save(fields, done) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      onSaved(await api.updateChild(siteId, child.player_id, fields));
      setMessage(done);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const changed = values.phone !== (child.phone || "") || values.email !== (child.email || "");

  return (
    <article className="family-card">
      <h2>{fullName(child)}</h2>
      <PlayerFacts player={child} team={team} />

      <h3>{first}'s contacts</h3>
      <div className="field-grid">
        <label className="field half">
          <span>{first}'s phone</span>
          <input value={values.phone} maxLength={40} onChange={(e) => setValues({ ...values, phone: e.target.value })} />
        </label>
        <label className="field half">
          <span>{first}'s email</span>
          <input value={values.email} maxLength={254} onChange={(e) => setValues({ ...values, email: e.target.value })} />
        </label>
      </div>
      <button className="btn btn-primary btn-sm" disabled={busy || !changed} onClick={() => save(values, "Contacts saved.")}>
        {busy ? "Saving…" : "Save contacts"}
      </button>

      {child.needs_approval && (
        <div className="family-approval">
          {child.email ? (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={child.sign_in_allowed}
                disabled={busy || values.email !== (child.email || "")}
                onChange={(e) =>
                  save(
                    { sign_in_allowed: e.target.checked },
                    e.target.checked ? `${first} can now sign in.` : `${first} can no longer sign in.`
                  )
                }
              />
              Allow {first} to sign in with {child.email} and see their profile and team schedule.
            </label>
          ) : (
            <span className="muted small">
              {first} is under 13 (or has no birth date on file). To let them sign in, add their email above, then allow it here.
            </span>
          )}
        </div>
      )}
      {message && <p className="muted small">{message}</p>}
      {error && <p className="error-text">{error}</p>}

      <h3>Files</h3>
      <FilesPanel siteId={siteId} owner={playerFiles(child.player_id)} canAdd who="Club admins, assigned coaches and linked families can download these files." />

      <h3>Upcoming</h3>
      <ScheduleList schedule={data.schedule} teamId={child.team_id} locations={data.locations} />
    </article>
  );
}

function FamilySection({ siteId, data, setData }) {
  const teamById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));
  return (
    <div className="family-cards">
      {(data.families || []).map((family) => (
        <FamilyCard
          key={family.family_id}
          siteId={siteId}
          family={family}
          kids={(family.player_ids || []).map((id) => data.children.find((c) => c.player_id === id)).filter(Boolean)}
          teamById={teamById}
          onSaved={(saved) => setData((d) => ({ ...d, families: replaceIn(d.families, "family_id", saved) }))}
        />
      ))}
      {data.children.map((child) => (
        <ChildCard
          key={child.player_id}
          siteId={siteId}
          child={child}
          team={teamById[child.team_id]}
          data={data}
          onSaved={(saved) => setData((d) => ({ ...d, children: replaceIn(d.children, "player_id", saved) }))}
        />
      ))}
    </div>
  );
}

function PlayerSection({ data, setData }) {
  const [editing, setEditing] = useState(null);
  async function save(fields) {
    const saved = await api.updateChild(data.site.site_id, editing.player_id, fields);
    setData((d) => ({ ...d, me: replaceIn(d.me, "player_id", saved) }));
  }
  const teamById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));
  return (
    <div className="family-cards">
      {editing && <PlayerEditor player={editing} self onSave={save} onClose={() => setEditing(null)} />}
      {data.me.map((p) => (
        <article key={p.player_id} className="family-card">
          <div className="players-heading">
            {p.photo && <img className="image-thumb" src={p.photo} alt="" />}
            <h2>{fullName(p)}</h2>
            <button className="btn btn-primary" onClick={() => setEditing(p)}>Edit player</button>
          </div>
          <PlayerFacts player={p} team={teamById[p.team_id]} />
          <p>{[p.height, p.weight && p.weight + " lb", p.contact_email || p.email, p.phone].filter(Boolean).join(" · ")}</p>
          {p.bio && <p>{p.bio}</p>}
          <h3>Upcoming</h3>
          <ScheduleList schedule={data.schedule} teamId={p.team_id} locations={data.locations} />
        </article>
      ))}
    </div>
  );
}

// A Team Parent's teams: the contact list, and the team's events (the
// schedule Lambda lets them add and change events, not games).
function TeamParentSection({ siteId, data, setData }) {
  const teams = data.teams.filter((t) => t.team_parent);
  const today = todayIso();
  const locations = [...(data.locations || [])].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return (
    <div className="family-cards">
      {teams.map((team) => {
        const roster = [...(data.rosters[team.team_id] || [])].sort(
          (a, b) => (Number(a.number) || 999) - (Number(b.number) || 999) || (a.last_name || "").localeCompare(b.last_name || "")
        );
        const events = data.schedule
          .filter((g) => g.kind === "event" && g.team_id === team.team_id)
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
        return (
          <article key={team.team_id} className="family-card">
            <h2>{team.name}</h2>
            <h3>Contact list</h3>
            {roster.length === 0 ? (
              <p className="muted small">No players yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="record-table">
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>Family contacts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roster.map((p) => (
                      <tr key={p.player_id}>
                        <td>
                          {p.number && <span className="muted">#{p.number} </span>}
                          <strong>{fullName(p)}</strong>
                        </td>
                        <td>
                          {(p.guardians || []).length === 0
                            ? "—"
                            : p.guardians.map((g, i) => (
                                <div key={i}>
                                  {g.name || "—"}
                                  {g.relationship && <span className="muted"> ({g.relationship})</span>}
                                  {g.phone && (
                                    <>
                                      {" · "}
                                      <a href={`tel:${g.phone}`}>{g.phone}</a>
                                    </>
                                  )}
                                  {g.email && (
                                    <>
                                      {" · "}
                                      <a href={`mailto:${g.email}`}>{g.email}</a>
                                    </>
                                  )}
                                </div>
                              ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <RecordSection
              title="Team events"
              intro="Team dinners, fundraisers, picture day: they show on the club's schedule. Games and practices are set by the coaches."
              items={events}
              rowKey={(g) => g.game_id}
              columns={[
                {
                  label: "Date",
                  render: (g) => (
                    <>
                      <strong>{formatDate(g.date)}</strong>
                      {g.time && <div className="muted small">{timeRange(g)}</div>}
                      {(g.end_date || g.date) < today && <span className="pill">Past</span>}
                    </>
                  ),
                },
                { label: "Event", render: (g) => <strong>{g.title}</strong> },
              ]}
              fields={(event) => [
                { name: "title", label: "Event name", type: "text", placeholder: "e.g. Team dinner" },
                { name: "date", label: "Starts", type: "date", half: true },
                { name: "end_date", label: "Ends (multi-day events)", type: "date", half: true },
                { name: "time", label: "Starts at", type: "time", half: true },
                { name: "end_time", label: "Ends at", type: "time", half: true },
                {
                  name: "location_id",
                  label: "Location",
                  type: "select",
                  options: [["", event?.location || "—"], ...locations.map((l) => [l.location_id, l.name])],
                },
                { name: "details", label: "Details", type: "textarea", rows: 3, placeholder: "What families need to know" },
                { name: "link", label: "More info link", type: "url", placeholder: "Optional, e.g. https://… sign-up form" },
              ]}
              newRecord={{ title: "", date: today, end_date: "", time: "", end_time: "", location_id: "", details: "", link: "" }}
              addLabel="Event"
              emptyText="No team events yet."
              canAdd
              canEdit={() => true}
              canDelete={() => true}
              deleteMessage={(g) => `“${g.title}” will be removed from the schedule.`}
              onSave={async (values, game) => {
                const { title, date, end_date, time, end_time, location_id, details, link } = values;
                const body = { kind: "event", team_id: team.team_id, title, date, end_date, time, end_time, location_id, details, link };
                const saved = game ? await api.updateGame(siteId, game.game_id, body) : await api.createGame(siteId, body);
                setData((d) => ({ ...d, schedule: replaceIn(d.schedule, "game_id", saved) }));
              }}
              onDelete={async (game) => {
                await api.deleteGame(siteId, game.game_id);
                setData((d) => ({ ...d, schedule: d.schedule.filter((g) => g.game_id !== game.game_id) }));
              }}
            />
          </article>
        );
      })}
    </div>
  );
}

export default function FamilyPortal({ siteId, workspace, action }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getFamily(siteId).then(setData, (e) => setError(e.message === "not found" ? "This club isn't linked to your email." : e.message));
  }, [siteId]);

  const roles = FAMILY_ROLES.filter((r) => data?.roles.includes(r));
  const asked = workspaceBySlug(workspace);
  const role = roles.includes(asked) ? asked : roles[0];
  const actions = openActions(role, data?.teams.some((team) => team.team_parent));
  const section = actions.includes(action) ? action : actions[0];

  // Keep the URL on what's shown, so reloads and links land here.
  useEffect(() => {
    if (role && section) window.history.replaceState(null, "", workspaceHref(siteId, role, section));
  }, [siteId, role, section]);

  if (error || (data && !role)) {
    return (
      <div className="centered-page">
        <div className="login-card">
          <p className="error-text">{error || "Ask a club admin to check your family sign-in and player links in Parents."}</p>
          <a className="btn" href="#/">
            Home
          </a>
        </div>
      </div>
    );
  }
  if (!data) return <div className="centered-page">Loading…</div>;

  return (
    <div className="editor">
      <header className="topbar">
        <div className="topbar-left">
          <a className="btn home-button" href="#/">
            <Icon name="home" />
            Home
          </a>
          <div className="task-title">
            <strong>
              {data.site.name} · {ACTIONS[section]?.label || ""}
            </strong>
            {role && <span className="muted small">{WORKSPACES[role].label}</span>}
          </div>
        </div>
      </header>
      <main className="club-section">
        {role === "parent" && (
          <nav className="parent-sections" aria-label="Parent sections">
            {actions.map((key) => (
              <a key={key} href={workspaceHref(siteId, role, key)} aria-current={section === key ? "page" : undefined}
                className={section === key ? "btn btn-sm btn-primary" : "btn btn-sm"}>
                {ACTIONS[key].label}
              </a>
            ))}
          </nav>
        )}
        {section === "players" && <PlayersPage club={data} setClub={setData} role="parent" />}
        {section === "family" && <FamilySection siteId={siteId} data={data} setData={setData} />}
        {section === "me" && <PlayerSection data={data} setData={setData} />}
        {section === "team" && <TeamParentSection siteId={siteId} data={data} setData={setData} />}
      </main>
    </div>
  );
}
