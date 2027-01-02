// COPY of frontend/src/components/ClubSections.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";
import {
  DIVISIONS, FAMILY_ROLES, ROLE_ORDER, STATES, WORKSPACES, addressParts, api, planAllows, clubLevels, clubTimeZone,
  dateRange, divisionOptions, eventUsage, familyFiles, familyGuardians, familyPlayers, formatDate,
  gameMatchup, gameResult, guardianExtraFields, joinAddress, lastFirst, levelLabel, levelOf, offsetIso,
  playersGroupAllowed, relationshipField, replaceIn, rolesOf, teamLabel, timeRange, todayIso, workspaceHref,
  clubRow, localDate, localRow, spaceText,
} from "../../../frontend/src/common.js";
import {
  BandTabs, ConfirmModal, DateCell, FieldList, Icon, IconButton, IconLabel, IconTile, Modal, NoteIcon,
  RecordSection, WithTooltip, some, usePages,
} from "../../../frontend/src/components/ui.js";
import { CSV_COLUMNS, gamesFromCsv, sampleCsv } from "./csvGames.js";
import { FileLog, FilesPanel } from "./PlayerFiles.jsx";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Club data screens. Each gets the club's state from the Editor and
// replaces records in it after the API confirms a save.

function staffLabel(member) {
  return member.name ? `${member.name} (${member.email})` : member.email;
}

// The Teams form. Coaches may edit only the description and photo of teams
// they coach; Team Managers their teams' coaches, Team Parents and
// Scorekeepers.
function teamFields({ club, isAdmin, myEmail, manages, staffList, seasonName, teamParentOptions, parentNames }) {
  const { seasons } = club;
  const coaches = (team) => team.coach_emails || [];
  return (team, values) => {
    const groupAllowed = playersGroupAllowed(values);
    // Coaches may edit only the description and photo of teams they coach;
    // Team Managers their teams' coaches, Team Parents and Scorekeepers.
    const locked = !isAdmin;
    const staffLocked = !isAdmin && !manages(team);
    return [
      { name: "name", label: "Team name", type: "text", readOnly: locked },
      {
        name: "season_id",
        label: "Season",
        type: "select",
        options: [["", "No season"], ...seasons.map((s) => [s.season_id, s.name])],
        readOnly: locked,
        display: seasonName,
        half: true,
      },
      { name: "division", label: "Division", type: "select", options: [["", "Not set"], ...divisionOptions()], readOnly: locked, display: (v) => v || "—", half: true },
      ...(isAdmin || (team?.manager_emails || []).length ? [staffList("manager_emails", "Team Managers", "team_manager", "Team Manager", team)] : []),
      { ...staffList("coach_emails", "Coaches", "coach", "Coach", team), emptyText: "Give someone the Coach role in Edit Access first." },
      // Scorekeepers aren't staff (decided 2026-12-26): any email, tagged
      // here by Admins and the team's Team Managers; they're emailed.
      ...(isAdmin || manages(team) || (team?.scorekeeper_emails || []).length
        ? [{
            name: "scorekeeper_emails",
            label: "Scorekeepers",
            type: "multiselect",
            typed: true,
            max: 6,
            options: (club.staff || []).filter((m) => m.email).map((m) => [m.email, m.name ? `${m.name} · ${m.email}` : m.email]),
            placeholder: "Their email…",
            hint: "They enter and correct the scores of this team's games, nothing else. Anyone with an email: they're not staff, and are emailed how to start.",
            readOnly: staffLocked,
            display: (emails = []) => emails.join(", ") || "—",
          }]
        : []),
      {
        name: "team_parent_emails",
        label: "Team parents",
        type: "multiselect",
        options: teamParentOptions(team),
        placeholder: "Add a team parent…",
        max: 6,
        emptyText: team
          ? "Link a player on this team to a family with parent sign-in enabled."
          : "Save the team and put children on it in Parents first; team parents are chosen from their parents.",
        hint: "Adds My Team to an existing parent’s workspace for this team’s contacts and events.",
        staleLabel: (email) => `${email} (inactive or no child on this team — remove)`,
        readOnly: staffLocked,
        display: (emails = []) => emails.map((e) => parentNames[e] || e).join(", ") || "—",
      },
      // Players + Coaches messaging (the messages Lambda): admins only.
      ...(isAdmin
        ? [
            {
              name: "players_group",
              label: "Players + Coaches messaging",
              type: "checkbox",
              text: "Turn on the Players + Coaches group",
              // Never for 13U and younger; a flag left on can still be turned off.
              disabled: !groupAllowed && values?.players_group !== true,
              hint: groupAllowed
                ? "A private group for this team's players and coaches (no parents), where coaches can share plays as PDFs or images. " +
                  "For 14U and older. Players under 13 join only once a parent allows their sign-in."
                : "Not available for teams of 13U and younger.",
            },
          ]
        : []),
      // Cropped to 3:2 when picked: a group photo's usual shape.
      { name: "photo", label: "Team photo", type: "image", crop: 3 / 2, readOnly: !isAdmin && !coaches(team || {}).includes(myEmail) },
      { name: "description", label: "Description", type: "textarea", rows: 3, readOnly: !isAdmin && !coaches(team || {}).includes(myEmail) },
    ].filter((f) => team || !f.readOnly);
  };
}

function teamColumns({ isAdmin, anyManaged, seasonName, size, coachNames, eligible }) {
  const coaches = (team) => team.coach_emails || [];
  return [
    {
      label: "Team",
      lead: true,
      render: (t) => (
        <span className="game-name">
          {t.photo ? <img className="news-thumb" src={t.photo} alt="" /> : <IconTile icon="shield" />}
          <strong>{t.name}</strong>
          {t.description ? <NoteIcon text={t.description} /> : null}
          {t.players_group === true && playersGroupAllowed(t) && <IconLabel className="grid-icon" icon="message" label="Players + Coaches messaging is on" />}
        </span>
      ),
    },
    { label: "Division", render: (t) => <span className="clip">{t.division || "—"}</span> },
    { label: "Season", render: (t) => <span className="clip">{seasonName(t.season_id)}</span> },
    { label: "Players", named: true, render: size },
    { label: "Coaches", named: true, render: (t) => coachNames(coaches(t)) },
    ...(isAdmin || anyManaged
      ? [{
          label: "Team Parents",
          named: true,
          render: (t) => (t.team_parent_emails || []).map((e) => eligible.get(t.team_id)?.get(lower(e))?.name || e).join(", ") || "—",
        }]
      : []),
  ];
}

export function TeamsSection({ club, setClub, isAdmin, myEmail }) {
  const { site, seasons, teams, staff } = club;
  const seasonName = (id) => seasons.find((s) => s.season_id === id)?.name || "—";
  const staffByEmail = Object.fromEntries(staff.map((m) => [m.email, m]));
  const coachNames = (emails = []) => (emails.length ? emails.map((e) => staffByEmail[e]?.name || e).join(", ") : "—");
  const sorted = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const coaches = (team) => team.coach_emails || [];
  // A Team Manager on this team (the Lambda checks the role too).
  const manages = (team) => !!team && (team.manager_emails || []).includes(myEmail) && rolesOf(staffByEmail[myEmail] || {}).includes("team_manager");
  const anyManaged = teams.some(manages);
  // Staff with a role, as multiselect options.
  const holders = (role) =>
    staff
      .filter((m) => rolesOf(m).includes(role) && !m.disabled)
      .map((m) => [m.email, staffLabel(m)])
      .sort((a, b) => a[1].localeCompare(b[1]));
  const staffList = (name, label, role, roleName, team) => ({
    name,
    label,
    type: "multiselect",
    options: holders(role),
    placeholder: `Add a ${roleName}…`,
    emptyText: `An Admin gives someone the ${roleName} role in Edit Access first.`,
    staleLabel: (email) => `${staffByEmail[email] ? staffLabel(staffByEmail[email]) : email} (no ${roleName} role: remove)`,
    readOnly: !(isAdmin || (name !== "manager_emails" && manages(team))),
    display: coachNames,
  });
  const today = todayIso();
  const over = (team) => {
    const end = seasons.find((s) => s.season_id === team.season_id)?.end_date;
    return !!end && end < today;
  };
  const size = (team) => (club.players || []).filter((p) => p.team_id === team.team_id).length;
  // Flags belong to active parents of a child on this team.
  const parentNames = {};
  const eligible = activeTeamParents(club);
  const teamParentOptions = (team) => {
    const byEmail = eligible.get(team?.team_id) || new Map();
    return [...byEmail]
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([email, { name, children }]) => {
        parentNames[email] = name;
        return [email, `${name} (${children.join(", ")}) · ${email}`];
      });
  };

  const fields = teamFields({ club, isAdmin, myEmail, manages, staffList, seasonName, teamParentOptions, parentNames });

  return (
    <RecordSection
      title="Teams"
      intro={`${
        isAdmin
          ? "Every team in the club. Team Managers assign their teams' coaches, Team Parents and Scorekeepers; coaches update the photo and description."
          : anyManaged
            ? "Assign the coaches, Team Parents and Scorekeepers of the teams you manage."
            : "You can edit the photo and description of teams you coach."
      } A team whose season is over is gray.`}
      band={{ site, note: `${some(sorted.length, "team")}, ${some((club.players || []).filter((p) => p.team_id).length, "player")}.` }}
      listTitle="Teams"
      compact
      rowOpens
      rowClass={(t) => (over(t) ? "past" : "")}
      items={sorted}
      rowKey={(t) => t.team_id}
      columns={teamColumns({ isAdmin, anyManaged, seasonName, size, coachNames, eligible })}
      fields={fields}
      newRecord={{
        name: "",
        season_id: seasons[0]?.season_id || "",
        division: "",
        coach_emails: [],
        manager_emails: [],
        scorekeeper_emails: [],
        team_parent_emails: [],
        players_group: false,
        photo: "",
        description: "",
      }}
      addLabel="Team"
      emptyText={isAdmin ? "No teams yet. Add your first team to start building rosters and schedules." : "No teams yet."}
      canAdd={isAdmin}
      canEdit={(t) => isAdmin || coaches(t).includes(myEmail) || manages(t)}
      canDelete={() => isAdmin}
      deleteMessage={(t) => `“${t.name}” will be removed from the club. This can't be undone.`}
      onSave={async (values, team) => {
        const { name, season_id, division, coach_emails, manager_emails, scorekeeper_emails, team_parent_emails, players_group, photo, description } = values;
        const staffing = { coach_emails, scorekeeper_emails: scorekeeper_emails || [], team_parent_emails: team_parent_emails || [] };
        const body = isAdmin
          ? { name, season_id, division: DIVISIONS.includes(division) ? division : "", ...staffing, manager_emails: manager_emails || [], players_group: players_group === true, photo, description }
          : {
              ...(manages(team) ? staffing : {}),
              ...(coaches(team || {}).includes(myEmail) ? { photo, description } : {}),
            };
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

// readOnly: Accounting sees seasons in Registration but doesn't change them.
export function SeasonsSection({ club, setClub, readOnly = false, tabs }) {
  const { site, seasons, teams } = club;
  // Newest first; ISO dates sort as strings.
  const sorted = [...seasons].sort((a, b) => (b.start_date || "").localeCompare(a.start_date || ""));
  const teamCount = (id) => teams.filter((t) => t.season_id === id).length;

  return (
    <RecordSection
      title="Seasons"
      intro="Seasons group your teams and set when registration is open. One that's over is gray."
      band={{ site, note: `${some(sorted.length, "season")}.`, below: tabs }}
      listTitle="Seasons"
      compact
      rowOpens
      rowClass={(s) => (s.end_date && s.end_date < todayIso() ? "past" : "")}
      items={sorted}
      rowKey={(s) => s.season_id}
      columns={[
        { label: "Season", lead: true, render: (s) => <strong>{s.name}</strong> },
        { label: "Dates", render: (s) => <span className="one-line">{dateRange(s.start_date, s.end_date)}</span> },
        { label: "Registration", named: true, render: (s) => <span className="one-line">{dateRange(s.registration_opens, s.registration_closes)}</span> },
        { label: "Teams", named: true, render: (s) => teamCount(s.season_id) },
      ]}
      fields={(season) => {
        // New seasons must be in the future (the seasons Lambda enforces
        // it); existing ones can be corrected freely.
        const tomorrow = season ? undefined : offsetIso(1);
        const today = season ? undefined : todayIso();
        return [
          { name: "name", label: "Season name", type: "text", placeholder: "e.g. Winter 2027" },
          { name: "start_date", label: "Starts", type: "date", min: tomorrow, half: true },
          { name: "end_date", label: "Ends", type: "date", min: tomorrow, half: true },
          { name: "registration_opens", label: "Registration opens", type: "date", min: today, half: true },
          { name: "registration_closes", label: "Registration closes", type: "date", min: today, half: true },
        ];
      }}
      newRecord={{ name: "", start_date: "", end_date: "", registration_opens: "", registration_closes: "" }}
      addLabel="Season"
      canAdd={!readOnly}
      canEdit={() => !readOnly}
      canDelete={() => !readOnly}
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

// Under 13 by birth date (no birth date counts as under 13): the family
// Lambda lets them sign in only once a parent approves.
function needsApproval(player) {
  const m = ISO_DATE_RE.exec(player.birth_date || "");
  if (!m) return true;
  const now = new Date();
  const age = now.getFullYear() - Number(m[1]) - (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3])) ? 1 : 0);
  return age < 13;
}

const ALL_ROLES = [...ROLE_ORDER, ...FAMILY_ROLES];
// Roles only an admin grants or removes (common.py PROTECTED_ROLES).
const PROTECTED = new Set(["admin", "accounting", "team_manager"]);

// Whether a staff member can have a public profile: anyone but
// Scorekeeper-only staff (the Staff block skips them, render.js).
function onSite(values) {
  const roles = values.roles || rolesOf(values);
  return !(roles.length > 0 && roles.every((r) => r === "scorekeeper"));
}
const lower = (email) => String(email || "").trim().toLowerCase();
const childName = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";

function familyTeamLabel(team, children) {
  const names = children.filter((child) => child.team_id === team.team_id).map(childName);
  return [teamLabel(team), names.join(", ")].filter(Boolean).join(" — ");
}

// A player with their own email: read-only here (players are edited in
// Players).
function PlayerInfoModal({ club, email, onClose }) {
  const { players, teams } = club;
  const rows = players.filter((p) => lower(p.email) === email);
  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "—";
  return (
    <Modal
      title={rows[0] ? childName(rows[0]) : email}
      wide
      onClose={onClose}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      {rows.map((p) => (
        <div key={p.player_id} className="field-grid">
          <div className="field half">
            <span>Team</span>
            <p className="read-only">
              {teamName(p.team_id)}
              {p.number ? ` · #${p.number}` : null}
              {p.position ? ` · ${p.position}` : null}
            </p>
          </div>
          <div className="field half">
            <span>Birth date</span>
            <p className="read-only">{p.birth_date ? formatDate(p.birth_date) : "—"}</p>
          </div>
          <div className="field half">
            <span>Email (sign-in)</span>
            <p className="read-only">{p.email}</p>
          </div>
          <div className="field half">
            <span>Phone</span>
            <p className="read-only">{p.phone || "—"}</p>
          </div>
          <div className="field half">
            <span>Sign-in</span>
            <p className="read-only">
              {!needsApproval(p) ? "13 or older" : p.sign_in_allowed === true ? "Approved by a parent" : "Waiting for a parent's OK"}
            </p>
          </div>
          <div className="field half">
            <span>Family</span>
            <p className="read-only">
              {(p.guardians || []).map((g) => [g.name, g.relationship && `(${g.relationship})`].filter(Boolean).join(" ")).join(", ") || "—"}
            </p>
          </div>
        </div>
      ))}
      <p className="muted small">Edit players in Players.</p>
    </Modal>
  );
}

// Families (the Parents section, admins; families Lambda). A family is a
// parent who signs in, other contacts (spouses, grandparents...: who gets
// notified, who may sign in), and children: `player_ids`, their player rows
// (one per team; Players has the details). Sign-in can be switched off
// or end on a date. Players' `guardians` are made from these by the club
// GET; familyGuardians() keeps them in step after a save here.

const BLANK_PERSON = { name: "", relationship: "", email: "", phone: "", hide_contact: false, prefers: "", emergency: false };
const NEW_FAMILY = { parent: BLANK_PERSON, contacts: [], children: [], sign_in: "on", access_until: "" };
// A child's player-row fields the Parents form edits (families Lambda's
// _apply_children).
const CHILD_KEYS = ["first_name", "last_name", "team_id", "birth_date", "email", "phone"];
const FAMILY_TABS = [
  ["parent", "Parent"],
  ["contacts", "Contacts"],
  ["children", "Children"],
  ["access", "Access/Logs"],
];

// "On", "Off", "Ended Jan 5, 2027", or "Until ..." (common.family_open).
function familyAccess(f, today) {
  if (f.sign_in === "off") return { label: "Access off", off: true };
  if (f.access_until && f.access_until < today) return { label: `Ended ${formatDate(f.access_until)}`, off: true };
  if (f.access_until) return { label: `Until ${formatDate(f.access_until)}`, off: false };
  return { label: "Can sign in", off: false };
}

function familyToday(site) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: clubTimeZone(site.info?.timezone) }).format(new Date());
}

function signInParents(family) {
  return [family.parent, ...(family.contacts || []).filter((c) => c.can_sign_in)].filter((p) => lower(p?.email));
}

function activeTeamParents({ site, families = [], players = [], blocks = [] }) {
  const today = familyToday(site);
  const blocked = new Set(blocks.map((b) => b.email));
  const byId = new Map(players.map((p) => [p.player_id, p]));
  const teams = new Map();
  for (const family of families) {
    if (familyAccess(family, today).off) continue;
    const parents = signInParents(family);
    for (const id of familyPlayers(family)) {
      const child = byId.get(id);
      if (!child?.team_id) continue;
      if (!teams.has(child.team_id)) teams.set(child.team_id, new Map());
      const people = teams.get(child.team_id);
      for (const parent of parents) {
        const email = lower(parent?.email);
        if (!email || blocked.has(email)) continue;
        if (!people.has(email)) people.set(email, { name: parent.name || email, children: [] });
        people.get(email).children.push(childName(child));
      }
    }
  }
  return teams;
}

function ParentTab({ club, family, values, setValues, personFields }) {
  return (
    <>
      <FieldList
        fields={personFields.map((f) => (f.name === "email" ? { ...f, label: "Email (signs in with this)" }
          : f.name === "relationship" ? relationshipField(values.parent.relationship) : f))}
        values={values.parent}
        onChange={(parent) => setValues((v) => ({ ...v, parent }))}
      />
      <h3 className="modal-subheading">Files</h3>
      {family ? (
        <FilesPanel
          siteId={club.site.site_id}
          owner={familyFiles(family.family_id)}
          isAdmin
          showLog={false}
          who="only Club Managers, Admins and this family (the parent and contacts who can sign in) can download these."
          emptyText="No files yet. Add a contract, release form, or anything else for this family."
        />
      ) : (
        <p className="muted small">Save the family first, then add contracts and release forms here.</p>
      )}
    </>
  );
}

function ContactsTab({ values, setValues, personFields }) {
  return (
    <>
      <p className="muted small">
        Spouses, partners, grandparents… Notified ones get club messages; those who can sign in see this family's children and files.
      </p>
      <FieldList
        fields={[
          {
            name: "contacts",
            type: "list",
            itemLabel: "Contact",
            collapsible: true,
            max: 3,
            fields: [
              ...personFields,
              { name: "notify", type: "checkbox", text: "Notify (club messages)", half: true },
              { name: "can_sign_in", type: "checkbox", text: "Can sign in (needs an email)", half: true },
            ],
            newItem: { ...BLANK_PERSON, notify: true, can_sign_in: false },
          },
        ]}
        values={values}
        onChange={(next) => setValues((v) => ({ ...v, contacts: next.contacts }))}
      />
    </>
  );
}

function ChildrenTab({ club, values, setValues }) {
  const teams = [...club.teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const teamOptions = teams.map((t) => [t.team_id, teamLabel(t)]);
  const teamName = (id) => club.teams.find((t) => t.team_id === id)?.name || "";
  return (
    <>
      <p className="muted small">One entry per team a child plays on, or one with no team. Number, position, photo, and the rest are in Players.</p>
      <FieldList
        fields={[
          {
            name: "children",
            type: "list",
            itemLabel: "Child",
            itemTitle: (c) => `${childName(c)} · ${teamName(c.team_id) || "No team"}`,
            collapsible: true,
            max: 20,
            fields: [
              { name: "first_name", label: "First name", type: "text", half: true },
              { name: "last_name", label: "Last name", type: "text", half: true },
              { name: "team_id", label: "Team", type: "select", options: [["", "None (not on a team)"], ...teamOptions], half: true },
              { name: "birth_date", label: "Birth date", type: "date", half: true },
              {
                name: "hide_birth_date",
                type: "checkbox",
                text: "Hide birth date on the website",
                hint: 'Unchecked, Roster blocks show it (Players\' "Birth date on website").',
                half: true,
              },
              {
                name: "email",
                label: "Email",
                type: "text",
                hint: "The child's own sign-in (13+, or with a parent's OK). Never shown on the website.",
                half: true,
              },
              { name: "phone", label: "Phone", type: "text", half: true },
              {
                name: "hide_contact",
                type: "checkbox",
                text: "Hide contact information",
                hint: "Hide this child’s guardian details from other parents in Players.",
                half: true,
              },
            ],
            newItem: { player_id: "", ...Object.fromEntries(CHILD_KEYS.map((k) => [k, ""])), hide_birth_date: true, hide_contact: false },
          },
        ]}
        values={values}
        onChange={(next) => setValues((v) => ({ ...v, children: next.children }))}
      />
    </>
  );
}

// Access/Logs: sign-in, end date, Team Parent (`t`: the teams it can be for).
function AccessTab({ club, family, values, setValues, t, busy }) {
  const { email, inactive, available, assigned, selected, chooseTeams } = t;
  return (
    <>
      <FieldList
        fields={[
          {
            name: "sign_in",
            label: "Access enabled",
            hint: "No stops everyone in this family from signing in: the parent and any contact marked Can sign in.",
            type: "select",
            options: [
              ["on", "Yes"],
              ["off", "No"],
            ],
            half: true,
          },
          {
            name: "access_until",
            label: "Access ends after (optional)",
            type: "date",
            hint: "After this day nobody in the family can sign in, e.g. when their term ends. The family stays on file.",
            half: true,
          },
          {
            name: "teamParentTeams",
            label: "Team Parent",
            type: "multiselect",
            placeholder: !email ? "Add a parent email first" : inactive ? "Enable parent access first" : "Select a team…",
            emptyText: "Assign a child to a team on the Children tab first.",
            allSelectedText: "All teams selected",
            disabled: busy || !email || inactive,
            options: available.map((team) => {
              const full = !assigned(team) && (team.team_parent_emails || []).length >= 6;
              return [team.team_id, familyTeamLabel(team, values.children) + (full ? " (full)" : ""), full];
            }),
          },
        ]}
        values={{ ...values, teamParentTeams: selected }}
        onChange={(next) => {
          if (next.teamParentTeams !== selected) chooseTeams(next.teamParentTeams);
          else setValues((v) => ({ ...v, sign_in: next.sign_in, access_until: next.access_until }));
        }}
      />
      <p className="muted small">Billing will be set up per family (coming soon).</p>
      <h3>Activity log</h3>
      <div className="table-wrap">
        {family ? <FileLog siteId={club.site.site_id} owner={familyFiles(family.family_id)} /> : <p className="muted small">Nothing yet.</p>}
      </div>
    </>
  );
}

function FamilyModal({ club, family, onSave, onClose }) {
  // Children are the family's player rows, edited here like contacts (the
  // families Lambda writes them to the rosters).
  const [values, setValues] = useState(() => {
    const byId = Object.fromEntries((club.players || []).map((p) => [p.player_id, p]));
    const children = (family ? familyPlayers(family) : [])
      .map((id) => byId[id])
      .filter(Boolean)
      .map((p) => ({
        ...Object.fromEntries(["player_id", ...CHILD_KEYS].map((k) => [k, p[k] || ""])),
        hide_birth_date: p.birth_date_public !== true,
        hide_contact: p.hide_contact === true,
      }));
    return structuredClone({ ...NEW_FAMILY, ...(family || {}), children });
  });
  const [tab, setTab] = useState("parent");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState(null);
  const email = lower(values.parent.email);
  const teams = [...club.teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const childTeams = new Set(values.children.map((child) => child.team_id).filter(Boolean));
  const available = teams.filter((team) => childTeams.has(team.team_id));
  const assigned = (team) => !!email && (team.team_parent_emails || []).includes(email);
  const inactive = familyAccess(values, familyToday(club.site)).off || club.blocks?.some((b) => b.email === email);
  // Only submit differences for the current primary parent and their children's teams.
  const selected = available.filter((team) => {
    const pending = selection?.email === email ? selection.changes[team.team_id] : undefined;
    return assigned(team) ? pending !== false : pending === true && !inactive;
  }).map((team) => team.team_id);

  function chooseTeams(ids) {
    const changes = {};
    for (const team of available) {
      const checked = ids.includes(team.team_id);
      if (checked !== assigned(team)) changes[team.team_id] = checked;
    }
    setSelection({ email, changes });
  }
  const teamParent = { email, inactive, available, assigned, selected, chooseTeams };

  const personFields = [
    { name: "name", label: "Name", type: "text", half: true },
    relationshipField(""),
    { name: "email", label: "Email on file", type: "text", half: true },
    { name: "contact_email", label: "Contact email override", type: "text", half: true },
    { name: "phone", label: "Phone", type: "text", half: true },
    {
      name: "hide_contact",
      type: "checkbox",
      text: "Hide contact information",
      hint: "Hide this contact from other parents in Players.",
      half: true,
    },
    ...guardianExtraFields(),
  ];

  async function save() {
    // A parent heads one family; contacts may be in several (the families
    // Lambda checks too).
    if (email && (club.families || []).some((f) => f.family_id !== family?.family_id && lower(f.parent?.email) === email)) {
      setError(`${values.parent.email.trim()} is already the parent of another family. Add them as a contact instead.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const changes = Object.fromEntries(available
        .filter((team) => selected.includes(team.team_id) !== assigned(team))
        .map((team) => [team.team_id, selected.includes(team.team_id)]));
      await onSave(values, Object.keys(changes).length ? { email, changes } : undefined);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={family ? family.parent.name || family.parent.email || "Family" : "New family"}
      wide
      className="modal-tabbed"
      onClose={onClose}
      footer={
        <>
          {/* In the footer, so it shows however far down the form is scrolled. */}
          {error ? <p className="error-text modal-footer-error">{error}</p> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="tabs" role="tablist" aria-label="Family">
        {FAMILY_TABS.map(([key, label]) => (
          <button type="button" key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
            {key === "contacts" && values.contacts.length > 0 && ` (${values.contacts.length})`}
            {key === "children" && values.children.length > 0 && ` (${values.children.length})`}
          </button>
        ))}
      </div>
      {tab === "parent" ? <ParentTab club={club} family={family} values={values} setValues={setValues} personFields={personFields} /> : null}
      {tab === "contacts" ? <ContactsTab values={values} setValues={setValues} personFields={personFields} /> : null}
      {tab === "children" ? <ChildrenTab club={club} values={values} setValues={setValues} /> : null}
      {tab === "access" ? <AccessTab club={club} family={family} values={values} setValues={setValues} t={teamParent} busy={busy} /> : null}
    </Modal>
  );
}

// When a family sign-in email last opened the portal (sites GET `seen`):
// "Never signed in" often means a typo.
function SeenIcon({ day }) {
  return day
    ? <IconLabel className="grid-icon" icon="check" label={`Last signed in ${formatDate(day)}`} />
    : <IconLabel className="grid-icon warn" icon="alert" label="Never signed in: check the email" />;
}

// Does a family match the Parents filters?
function familyMatches(f, { words, teamFilter, accessFilter, seenFilter }, seen) {
  const text = () => [f.parent, ...(f.contacts || [])]
    .flatMap((p) => [p.name, p.email, p.phone])
    .concat(f.kids.map(childName))
    .join(" ")
    .toLowerCase();
  if (words && !text().includes(words)) return false;
  if (teamFilter && !matchesTeam(f, teamFilter)) return false;
  if (accessFilter && (accessFilter === "off") !== f.access.off) return false;
  return !seenFilter || signInParents(f).some((person) => lower(person.email) && !seen[lower(person.email)]);
}

const familyParentName = (f) => f.parent?.name || f.parent?.email || "No name";
const familyListed = (f) => (f.parent?.name ? lastFirst(f.parent) : familyParentName(f));

function sortFamilies(rows, sort) {
  const sortValue = {
    name: (f) => familyListed(f).toLowerCase(),
    email: (f) => (f.parent?.email || "").toLowerCase(),
    children: (f) => f.kids.map((p) => lastFirst({ name: childName(p) })).sort().join(", ").toLowerCase(),
  }[sort.key];
  return rows.sort((a, b) => {
    const [x, y] = [sortValue(a), sortValue(b)];
    if (!x !== !y) return x ? -1 : 1;
    return (sort.dir === "asc" ? x.localeCompare(y) : y.localeCompare(x)) || familyListed(a).localeCompare(familyListed(b));
  });
}

// Team Parent lines for a family's sign-in people, for the star's tooltip.
function teamParentLines(f, sortedTeams, blocked) {
  return signInParents(f).flatMap((person) => {
    const email = lower(person.email);
    const names = sortedTeams
      .filter((t) => f.teamIds.includes(t.team_id) && t.team_parent_emails?.includes(email))
      .map((t) => familyTeamLabel(t, f.kids));
    const inactive = f.access.off || blocked.has(email) ? " (inactive)" : "";
    return names.length ? [`${person !== f.parent ? `${person.name || email} · ` : ""}Team Parent · ${names.join(" · ")}${inactive}`] : [];
  });
}

function FamilyStatus({ f, approving, approve, blocked }) {
  const pills = [
    f.approval === "pending" && (
      <span key="wait" className="game-name">
        <WithTooltip className="pill pill-warn" label="Joined online: only Registration is open to them until you approve">Waiting</WithTooltip>
        <button type="button" className="btn btn-sm btn-primary" disabled={approving === f.family_id} onClick={() => approve(f)}>
          {approving === f.family_id ? "Approving…" : "Approve"}
        </button>
      </span>
    ),
    (f.access.off || f.access_until) && <span key="access" className={f.access.off ? "pill pill-danger" : "pill"}>{f.access.label}</span>,
    blocked.has(lower(f.parent?.email)) && <span key="off" className="pill pill-danger">Access disabled</span>,
    f.source === "online" && f.approval !== "pending" && <span key="online" className="pill">Joined online</span>,
  ].filter(Boolean);
  return pills.length ? pills : "—";
}

function familyColumns({ sortedTeams, blocked, seen, teamName, approving, approve }) {
  const listed = familyListed;
  return [
    {
      label: "Parent",
      sortKey: "name",
      lead: true,
      render: (f) => {
        const teamParents = teamParentLines(f, sortedTeams, blocked);
        return (
          <span className="game-name">
            <strong>{listed(f)}</strong>
            {f.parent?.relationship ? <span className="muted">{f.parent.relationship}</span> : null}
            {teamParents.length > 0 ? <IconLabel className="grid-icon" icon="star" label={teamParents.join("\n")} /> : null}
          </span>
        );
      },
    },
    { label: "Phone", render: (f) => <span className="one-line">{f.parent?.phone || "—"}</span> },
    {
      label: "Email",
      sortKey: "email",
      render: (f) => f.parent?.email ? (
        <span className="game-name"><span className="clip">{f.parent.email}</span> <SeenIcon day={seen[lower(f.parent.email)]} /></span>
      ) : <span className="muted">No email: can't sign in</span>,
    },
    {
      label: "Contacts",
      named: true,
      render: (f) =>
        (f.contacts || []).length
          ? f.contacts.map((c, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
                key={i} className="game-name">
                <WithTooltip className="clip" label={[c.name && c.email, c.phone, c.relationship, c.notify && "Notified", c.can_sign_in && "Signs in"].filter(Boolean).join(" · ") || "No details"}>
                  {c.name || c.email}
                </WithTooltip>
                {c.can_sign_in && c.email ? <SeenIcon day={seen[lower(c.email)]} /> : null}
              </span>
            ))
          : "—",
    },
    {
      label: "Children",
      sortKey: "children",
      named: true,
      render: (f) =>
        f.kids.length
          ? f.kids.map((p) => (
              <div key={p.player_id} className="one-line">
                <span className="clip">{childName(p)}</span>
                <span className="muted clip">&nbsp;· {teamName(p.team_id) || "No team"}</span>
              </div>
            ))
          : "—",
    },
    {
      label: "Status",
      named: true,
      render: (f) => <FamilyStatus f={f} approving={approving} approve={approve} blocked={blocked} />,
    },
  ];
}

function ParentFilters({ f, teams, shown, total }) {
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  return (
    <div className="list-filters">
      {shown !== total ? <span className="muted small">{shown} of {total}</span> : null}
      <select aria-label="Team" value={f.teamFilter} onChange={(e) => f.refilter(f.setTeamFilter)(e.target.value)}>
        <option value="">All teams</option>
        {sortedTeams.map((t) => (
          <option key={t.team_id} value={t.team_id}>
            {teamLabel(t)}
          </option>
        ))}
        <option value="none">No team</option>
      </select>
      <select aria-label="User access" value={f.accessFilter} onChange={(e) => f.refilter(f.setAccessFilter)(e.target.value)}>
        <option value="">Any access</option>
        <option value="on">Can sign in</option>
        <option value="off">Off or ended</option>
      </select>
      <select aria-label="Signed in" value={f.seenFilter} onChange={(e) => f.refilter(f.setSeenFilter)(e.target.value)}>
        <option value="">Signed in or not</option>
        <option value="never">Someone never signed in</option>
      </select>
      <input type="search" value={f.search} placeholder="Name, child, email, phone" aria-label="Search families" onChange={(e) => f.refilter(f.setSearch)(e.target.value)} />
    </div>
  );
}

// Parents' own pager: rows per page (10/25/50) and page arrows.
function ParentsPager({ f, count, current, pages }) {
  const { pageSize } = f;
  if (!count) return <div className="pager" />;
  return (
    <div className="pager">
      <span className="muted small">
        {current * pageSize + 1}–{Math.min(count, (current + 1) * pageSize)} of {count}
      </span>
      <label className="inline-field">
        Rows
        <select value={pageSize} onChange={(e) => f.refilter(f.setPageSize)(Number(e.target.value))}>
          {[10, 25, 50].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn btn-sm" disabled={current === 0} onClick={() => f.setPage(current - 1)}>
        ‹ Previous
      </button>
      <span className="small">
        Page {current + 1} of {pages}
      </span>
      <button type="button" className="btn btn-sm" disabled={current >= pages - 1} onClick={() => f.setPage(current + 1)}>
        Next ›
      </button>
    </div>
  );
}

function useParentFilters() {
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [accessFilter, setAccessFilter] = useState("");
  const [seenFilter, setSeenFilter] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const refilter = (set) => (value) => {
    set(value);
    setPage(0);
  };
  return { search, setSearch, teamFilter, setTeamFilter, accessFilter, setAccessFilter, seenFilter, setSeenFilter, page, setPage, pageSize, setPageSize, refilter };
}

// Saves a family (new or edited) and puts what came back in the club: the
// family, its children's player rows, and teams whose Team Parents changed.
async function saveFamily({ site, setClub, keep }, family, values, teamParent) {
  const { parent, contacts, children, sign_in, access_until } = values;
  const body = {
    parent,
    contacts,
    children: children.map(({ hide_birth_date, ...c }) => ({ ...c, birth_date_public: !hide_birth_date })),
    sign_in,
    access_until,
    ...(teamParent ? { team_parent: teamParent } : {}),
  };
  const { players: changed = [], teams: updatedTeams = [], ...saved } = family
    ? await api.updateFamily(site.site_id, family.family_id, { ...body, family_revision: family.family_revision })
    : await api.createFamily(site.site_id, body);
  if (teamParent && !updatedTeams.length) throw new Error("Team assignments were unavailable. Reload to check saved family details.");
  if (updatedTeams.length) setClub((c) => ({ ...c, teams: updatedTeams.reduce((list, t) => replaceIn(list, "team_id", t), c.teams) }));
  // The children's player rows it added or changed.
  if (changed.length) setClub((c) => ({ ...c, players: changed.reduce((list, p) => replaceIn(list, "player_id", p), c.players) }));
  keep(saved);
}

export function ParentsSection({ club, setClub }) {
  const { site, teams, players = [], families = [], blocks = [], seen = {} } = club;
  const f = useParentFilters();
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [editing, setEditing] = useState(null); // { family | null }
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const today = familyToday(site);
  const blocked = new Set(blocks.map((b) => b.email));
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const playerById = Object.fromEntries(players.map((p) => [p.player_id, p]));
  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "";

  const rows = families.map((x) => {
    const kids = familyPlayers(x).map((id) => playerById[id]).filter(Boolean);
    return { ...x, kids, access: familyAccess(x, today), teamIds: [...new Set(kids.map((p) => p.team_id).filter(Boolean))] };
  });
  const words = f.search.trim().toLowerCase();
  const shown = sortFamilies(rows.filter((x) => familyMatches(x, { ...f, words }, seen)), sort);
  const pages = Math.max(1, Math.ceil(shown.length / f.pageSize));
  const current = Math.min(f.page, pages - 1);
  const pageRows = shown.slice(current * f.pageSize, (current + 1) * f.pageSize);

  // A saved family, and the players' parents made from the families.
  const keep = (saved, removedId) =>
    setClub((c) => {
      const next = removedId ? (c.families || []).filter((x) => x.family_id !== removedId) : replaceIn(c.families || [], "family_id", saved);
      return { ...c, families: next, players: c.players.map((p) => ({ ...p, guardians: familyGuardians(next, p.player_id) })) };
    });

  const waiting = rows.filter((x) => x.approval === "pending").length;

  // A family that joined online gets its parent roles (messages, sign-ups,
  // My Family, ...) only once approved.
  const [approving, setApproving] = useState("");
  async function approve(family) {
    setApproving(family.family_id);
    try {
      const { players: _, ...saved } = await api.updateFamily(site.site_id, family.family_id, {
        approval: "approved",
        family_revision: family.family_revision,
      });
      keep(saved);
    } finally {
      setApproving("");
    }
  }

  async function save(values, teamParent) {
    await saveFamily({ site, setClub, keep }, editing.family, values, teamParent);
    setEditing(null);
  }

  return (
    <>
      <RecordSection
        title="Parents"
        intro="Each family: the parent who signs in, other contacts, and the children (added to their teams' rosters). Parents see their children's teams, schedules, and files; you choose which contacts are notified and which can sign in. Turn a family's access off, or set the day it ends (when their term is up, say)."
        band={{
          site,
          note: `${some(rows.length, "family", "families")}${waiting ? `, ${waiting} waiting for approval` : ""}.`,
          actions: <button type="button" className="home-band-button solid" onClick={() => setEditing({ family: null })}>+ Family</button>,
        }}
        listTitle="Families"
        toolbar={<ParentFilters f={f} teams={teams} shown={shown.length} total={rows.length} />}
        items={pageRows}
        rowKey={(x) => x.family_id}
        addLabel="Family"
        canAdd={false}
        canEdit={() => false}
        canDelete={() => false}
        onOpen={(x) => setEditing({ family: x })}
        emptyText={rows.length ? "No families match." : "No families yet. Add one with + Family."}
        sort={sort}
        onSort={(key) => {
          setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }));
          f.setPage(0);
        }}
        compact
        rowClass={(x) => (x.access.off ? "past" : "")}
        footer={<ParentsPager f={f} count={shown.length} current={current} pages={pages} />}
        columns={familyColumns({ sortedTeams, blocked, seen, teamName, approving, approve })}
        rowActions={(x) => (
          <>
            <IconButton icon="edit" label="Edit family" onClick={() => setEditing({ family: x })} />
            <IconButton
              icon="trash"
              label="Delete family"
              className="danger"
              onClick={() => {
                setDeleteError("");
                setDeleting(x);
              }}
            />
          </>
        )}
      />
      {editing ? <FamilyModal club={club} family={editing.family} onSave={save} onClose={() => setEditing(null)} /> : null}
      {deleting ? <ConfirmModal
          title="Delete this family?"
          message={`${familyParentName(deleting)}'s family, its contacts, and its sign-in will be removed. Players stay on their teams.`}
          error={deleteError}
          onConfirm={async () => {
            try {
              await api.deleteFamily(site.site_id, deleting.family_id);
              keep(null, deleting.family_id);
              setDeleting(null);
            } catch (e) {
              setDeleteError(e.message);
            }
          }}
          onClose={() => setDeleting(null)}
        /> : null}
    </>
  );
}

// Everyone who can sign in to the club, one row a person: staff, sign-in
// parents, players with an email, and active Team Parents (as notes).
function accessPeople(club) {
  const { site, staff, teams, players = [], families = [], blocks = [] } = club;
  const people = new Map();
  const person = (email) => {
    const key = String(email).trim().toLowerCase();
    if (!people.has(key)) people.set(key, { email: key, name: "", roles: new Set(), teamIds: new Set(), notes: [], member: null });
    return people.get(key);
  };
  for (const m of staff) {
    const p = person(m.email);
    // Rows written before people could hold several roles have a single
    // `role`; give every row a `roles` list for the form.
    p.member = { ...m, roles: rolesOf(m) };
    p.name = m.name || p.name;
    rolesOf(m).forEach((r) => { p.roles.add(r); });
    teams.filter((t) => (t.coach_emails || []).includes(m.email)).forEach((t) => { p.teamIds.add(t.team_id); });
  }
  addParents(person, families, players, familyToday(site));
  for (const pl of players) {
    if (!pl.email) continue;
    const p = person(pl.email);
    p.name ||= [pl.first_name, pl.last_name].filter(Boolean).join(" ") || "a player";
    p.roles.add("player");
    p.teamIds.add(pl.team_id);
    if (needsApproval(pl) && pl.sign_in_allowed !== true) p.notes.push("Under 13: needs a parent's OK to sign in");
  }
  const eligible = activeTeamParents(club);
  for (const team of teams) {
    for (const email of team.team_parent_emails || []) {
      if (eligible.get(team.team_id)?.has(email)) people.get(email)?.notes.push(`Team parent for ${teamLabel(team)}`);
    }
  }
  const blocked = new Set(blocks.map((x) => x.email));
  return [...people.values()].map((p) => ({
    ...(p.member || {}),
    email: p.email,
    name: p.name,
    allRoles: ALL_ROLES.filter((r) => p.roles.has(r)),
    teamIds: [...p.teamIds].filter(Boolean),
    notes: p.notes,
    isStaff: !!p.member,
    accessDisabled: blocked.has(p.email) || p.member?.disabled === true,
  }));
}

// Parents: each family's parent and the contacts who may sign in (Parents).
function addParents(person, families, players, today) {
  const playerById = Object.fromEntries(players.map((pl) => [pl.player_id, pl]));
  for (const f of families) {
    const linked = familyPlayers(f).map((id) => playerById[id]).filter(Boolean);
    const kids = [...new Set(linked.map(childName))];
    const teamIds = linked.map((pl) => pl.team_id).filter(Boolean);
    const access = familyAccess(f, today);
    for (const x of signInParents(f)) {
      const p = person(x.email);
      p.name ||= x.name || "";
      p.roles.add("parent");
      teamIds.forEach((id) => { p.teamIds.add(id); });
      if (kids.length) p.notes.push(`Family of ${kids.join(", ")}`);
      if (access.off) p.notes.push(`Family ${access.label.toLowerCase()}`);
    }
  }
}

const roleLabels = (r) => r.allRoles.map((role) => WORKSPACES[role].label).join(", ");

// Sorted by the chosen header (empty values last either way), then by name.
function sortPeople(rows, sort, teamName) {
  const sortValue = {
    name: (r) => (lastFirst(r) || r.email).toLowerCase(),
    roles: (r) => roleLabels(r).toLowerCase(),
    teams: (r) => r.teamIds.map(teamName).filter(Boolean).sort().join(", ").toLowerCase(),
    details: (r) => [r.accessDisabled ? "access disabled" : "", ...r.notes].join(" ").trim().toLowerCase(),
  }[sort.key];
  const byName = (a, b) => (lastFirst(a) || a.email).localeCompare(lastFirst(b) || b.email);
  return rows.sort((a, b) => {
    const [x, y] = [sortValue(a), sortValue(b)];
    if (!x !== !y) return x ? -1 : 1;
    return (sort.dir === "asc" ? x.localeCompare(y) : y.localeCompare(x)) || byName(a, b);
  });
}

const matchesTeam = (r, teamFilter) => !teamFilter || (teamFilter === "none" ? r.teamIds.length === 0 : r.teamIds.includes(teamFilter));

function staffColumns(myEmail, teamName) {
  return [
    {
      label: "Person",
      lead: true,
      sortKey: "name",
      render: (r) => (
        <span className="game-name">
          <strong>{lastFirst(r) || r.email}</strong>
          {r.email === myEmail ? <span className="pill">You</span> : null}
          {r.accessDisabled ? <span className="pill pill-danger">Access off</span> : null}
        </span>
      ),
    },
    { label: "Email", render: (r) => <span className="clip">{r.email}</span> },
    { label: "Roles", sortKey: "roles", render: (r) => <span className="clip">{roleLabels(r) || "—"}</span> },
    { label: "Teams", sortKey: "teams", render: (r) => <span className="clip">{r.teamIds.map(teamName).filter(Boolean).join(", ") || "—"}</span> },
    {
      label: "Details",
      sortKey: "details",
      render: (r) => {
        const shown = r.isStaff && r.show_on_site;
        return (
          <span className="game-name">
            {r.title || r.notes.length > 0 ? <span className="clip">{[r.title, ...r.notes].filter(Boolean).join(" · ")}</span> : null}
            {shown && onSite(r.member || {}) ? <IconLabel className="grid-icon" icon="layout" label="Shown on the website" /> : null}
            {!r.title && !r.notes.length && !shown ? "—" : null}
          </span>
        );
      },
    },
  ];
}

// The add or edit form for a staff member.
function staffFields({ givable, managerOnly, isAdmin }) {
  return (member) => [
    // Scorekeeper-only staff aren't on the website (renderers skip them).
    member
      ? { name: "email", label: "Sign-in email", type: "text", readOnly: true, half: true }
      : { name: "email", label: "Sign-in email", type: "text", placeholder: "They sign in with this", half: true },
    { name: "name", label: "Name", type: "text", half: true, readOnly: managerOnly && !!member },
    {
      name: "roles",
      label: "Roles",
      type: "checklist",
      chips: true,
      options: givable.map((r) => [r, WORKSPACES[r].label]),
      hint: managerOnly
        ? "As Club Manager you add and remove the club's Admins. Its Admins give every other role."
        : givable.map((r) => `${WORKSPACES[r].label}: ${WORKSPACES[r].description}`).join("\n") + (isAdmin ? "" : "\nOnly Admins give the Admin and Accounting roles."),
    },
    ...(managerOnly ? [] : [
    { name: "title", label: "Title on the website", showIf: onSite, type: "text", placeholder: "e.g. Head Coach, 14U" },
    { name: "show_on_site", label: "Website", showIf: onSite, type: "checkbox", text: "Show on the website (Contact blocks)", half: true },
    { name: "show_email", label: "Public email", showIf: onSite, type: "checkbox", text: "Show their email", half: true },
    { name: "phone", label: "Public phone", showIf: onSite, type: "text", placeholder: "Optional", half: true },
    // Cropped square when picked, as Staff and Contact blocks show it.
    { name: "photo", label: "Photo", type: "image", crop: 1, preview: true, showIf: onSite },
    { name: "bio", label: "Profile", showIf: onSite, type: "textarea", rows: 3, placeholder: "Background, experience, what they love about the game" },
    ]),
  ];
}

// Saves a staff member and puts the answer in the club. Losing the Coach
// role unassigns someone from their teams.
async function saveStaff({ site, setClub, myEmail, managerOnly }, values, member) {
  const { name, show_on_site, title, photo, photo_preview = "", bio, phone, show_email } = values;
  // Older rows have a single `role`; the form edits `roles`.
  let roles = values.roles || rolesOf(values);
  let profile = { name, roles, show_on_site: show_on_site === true, title, photo, photo_preview, bio, phone, show_email: show_email === true };
  if (managerOnly) {
    // Only the Admin role changes; their other roles stay as they are.
    const kept = rolesOf(member || {}).filter((r) => r !== "admin");
    roles = [...kept, ...(roles.includes("admin") ? ["admin"] : [])];
    profile = member ? { roles } : { name, roles };
  }
  const saved = member
    ? await api.updateStaff(site.site_id, member.email, profile)
    : await api.addStaff(site.site_id, { email: values.email, ...profile });
  setClub((c) => ({
    ...c,
    staff: replaceIn(c.staff, "email", saved),
    teams: rolesOf(saved).includes("coach")
      ? c.teams
      : c.teams.map((t) => ({ ...t, coach_emails: (t.coach_emails || []).filter((e) => e !== saved.email) })),
  }));
  // Losing your own Edit Access (Admin or Club Manager) takes effect
  // immediately: back home.
  if (member?.email === myEmail && !rolesOf(saved).some((r) => r === "admin" || r === "club_manager")) window.location.hash = "#/";
}

// Disabling and enabling someone's access, with the confirm step.
function useAccessSwitch(site, setClub) {
  const [disabling, setDisabling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [accessError, setAccessError] = useState("");
  async function setAccess(row, disabled) {
    setBusy(true);
    setAccessError("");
    try {
      const result = await api.setAccess(site.site_id, row.email, disabled);
      setClub((c) => {
        const others = (c.blocks || []).filter((x) => x.email !== row.email);
        return {
          ...c,
          blocks: disabled ? [...others, { email: row.email }] : others,
          staff: result.staff ? replaceIn(c.staff, "email", result.staff) : c.staff,
        };
      });
      setDisabling(null);
    } catch (e) {
      setAccessError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const askDisable = (r) => {
    setAccessError("");
    setDisabling(r);
  };
  return { disabling, setDisabling, busy, accessError, setAccess, askDisable };
}

function StaffFilters({ f, teams }) {
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  return (
    <div className="list-filters">
      <select aria-label="Role" value={f.roleFilter} onChange={(e) => f.setRoleFilter(e.target.value)}>
        <option value="">All roles</option>
        {ALL_ROLES.map((r) => (
          <option key={r} value={r}>
            {WORKSPACES[r].label}
          </option>
        ))}
      </select>
      <select aria-label="Team" value={f.teamFilter} onChange={(e) => f.setTeamFilter(e.target.value)}>
        <option value="">All teams</option>
        {sortedTeams.map((t) => (
          <option key={t.team_id} value={t.team_id}>
            {teamLabel(t)}
          </option>
        ))}
        <option value="none">No team</option>
      </select>
      <input type="search" value={f.search} placeholder="Name or email" aria-label="Search by name or email" onChange={(e) => f.setSearch(e.target.value)} />
    </div>
  );
}

// Edit Access's row buttons: Open Parents, View player, and the access switch.
function StaffRowActions({ r, site, setViewing, accessButton }) {
  return (
    <>
      {r.allRoles.includes("parent") ? (
        <IconButton icon="users" label="Open Parents" onClick={() => { window.location.hash = workspaceHref(site.site_id, "admin", "parents"); }} />
      ) : null}
      {r.allRoles.includes("player") && !r.allRoles.includes("parent") && !r.isStaff ? (
        <IconButton icon="info" label="View player" onClick={() => setViewing({ kind: "player", row: r })} />
      ) : null}
      {accessButton(r)}
    </>
  );
}

function useStaffFilters() {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  return { search, setSearch, roleFilter, setRoleFilter, teamFilter, setTeamFilter };
}

// Edit Access: everyone who can sign in. Staff are edited here; family come
// from club data (Players, Teams). Anyone's access can be disabled
// and re-enabled without losing roles or links.
// isAdmin: Club Managers can't grant Admin or Accounting, or change anyone
// who has one (the staff Lambda refuses).
// `managerOnly`: a Club Manager who isn't the club's Admin adds and removes
// Admins, nothing else (decided 2026-12-26; the staff Lambda enforces it).
export function StaffSection({ club, setClub, myEmail, isAdmin = true, managerOnly = false }) {
  const { site, teams } = club;
  const f = useStaffFilters();
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [viewing, setViewing] = useState(null); // { kind: "player", row }
  const access = useAccessSwitch(site, setClub);
  const { disabling, busy, accessError } = access;

  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "";
  const rows = accessPeople(club);
  const words = f.search.trim().toLowerCase();
  const shown = rows.filter(
    (r) => (!words || `${r.name} ${r.email}`.toLowerCase().includes(words)) && (!f.roleFilter || r.allRoles.includes(f.roleFilter)) && matchesTeam(r, f.teamFilter),
  );
  sortPeople(shown, sort, teamName);
  const [pageRows, pager] = usePages(shown, [words, f.roleFilter, f.teamFilter, sort.key, sort.dir].join("|"), 25);

  // Everyone but yourself can be disabled, and re-enabled.
  const protectedRow = (r) => !isAdmin && !managerOnly && rolesOf(r.member || {}).some((role) => PROTECTED.has(role));
  // Club Manager comes from buying a club or Team Manager, never from here.
  const givable = managerOnly ? ["admin"] : ROLE_ORDER.filter((r) => r !== "club_manager" && (isAdmin || !PROTECTED.has(r)));
  const accessButton = (r) => {
    if (managerOnly || r.email === myEmail || protectedRow(r)) return null;
    return r.accessDisabled
      ? <IconButton icon="check" label="Enable access" disabled={busy} onClick={() => access.setAccess(r, false)} />
      : <IconButton icon="lock" label="Disable access" className="danger" onClick={() => access.askDisable(r)} />;
  };

  return (
    <>
      <RecordSection
        title="Edit Access"
        intro="Everyone who can sign in to this club. Give staff their roles here. Parents come from Parents (each family's parent and the contacts who can sign in), players from Players (player emails), and team parents from Teams. Disabling access blocks someone from this club only (not their account or other clubs) and keeps their roles and links, so you can turn it back on."
        band={{ site, note: `${some(rows.filter((r) => !r.accessDisabled).length, "person", "people")} can sign in.`, notice: accessError && !disabling && <p className="error-text" role="alert">{accessError}</p> }}
        listTitle="People"
        compact
        rowOpens
        toolbar={<StaffFilters f={f} teams={teams} />}
        items={pageRows}
        sort={sort}
        onSort={(key) => setSort((x) => ({ key, dir: x.key === key && x.dir === "asc" ? "desc" : "asc" }))}
        footer={pager}
        rowKey={(r) => r.email}
        rowClass={(r) => (r.accessDisabled ? "past" : "")}
        columns={staffColumns(myEmail, teamName)}
        rowActions={(r) => <StaffRowActions r={r} site={site} setViewing={setViewing} accessButton={accessButton} />}
        fields={staffFields({ givable, managerOnly, isAdmin })}
        newRecord={{ email: "", name: "", roles: [managerOnly ? "admin" : "coach"], show_on_site: false, title: "", photo: "", bio: "", phone: "", show_email: false }}
        addLabel="Staff member"
        emptyText={rows.length ? "No one matches." : "No one yet."}
        canEdit={(r) => r.isStaff && !protectedRow(r)}
        canDelete={() => false}
        onSave={(values, member) => saveStaff({ site, setClub, myEmail, managerOnly }, values, member)}
      />
      {viewing?.kind === "player" ? <PlayerInfoModal club={club} email={viewing.row.email} onClose={() => setViewing(null)} /> : null}
      {disabling ? <ConfirmModal
          title={`Disable access for ${disabling.name || disabling.email}?`}
          message={`They won't be able to open ${site.name}${disabling.isStaff ? " or appear on its website" : ""}. Their account and any other clubs aren't affected. Their roles here (${roleLabels(disabling)}) and links stay, so you can enable access again later.`}
          confirmLabel="Disable access"
          busy={busy}
          error={accessError}
          onConfirm={() => access.setAccess(disabling, true)}
          onClose={() => access.setDisabling(null)}
        /> : null}
    </>
  );
}

// Mirrors the renderers' window for stories (currentPosts in render.js).
// The album picker on stories, games, and events: newest first.
function albumOptions(albums) {
  const sorted = [...(albums || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return [["", "None"], ...sorted.map((a) => [a.album_id, a.date ? `${a.title} (${formatDate(a.date)})` : a.title])];
}

function postStatus(post, today) {
  if (post.date > today) return "Scheduled";
  return post.end_date && post.end_date < today ? "Ended" : "Showing";
}

function AlbumIcon({ club, id }) {
  return <IconLabel className="grid-icon" icon="image" label={`Photo album: ${(club.albums || []).find((a) => a.album_id === id)?.title || "?"}`} />;
}

const STATUS_PILLS = { Showing: "pill pill-live", Scheduled: "pill pill-warn" };

function NewsList({ club, setClub, tabs }) {
  const { site, news } = club;
  const today = todayIso();
  const sorted = [...news].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return (
    <RecordSection
      title="News"
      intro="Stories for the club's site, shown by News & Events blocks (with upcoming events from Events). They appear and expire on their dates, and the live site updates automatically."
      band={{ site, note: `${some(news.filter((p) => postStatus(p, today) === "Showing").length, "story", "stories")} showing on the website.`, below: tabs }}
      listTitle="Stories"
      items={sorted}
      rowKey={(p) => p.post_id}
      compact
      rowClass={(p) => (postStatus(p, today) === "Ended" ? "past" : "")}
      columns={[
        { label: "Goes up", render: (p) => <DateCell date={p.date} /> },
        { label: "Comes down", render: (p) => <DateCell date={p.end_date} /> },
        {
          label: "Headline",
          lead: true,
          render: (p) => (
            <span className="game-name">
              {p.image_preview || p.image ? <img className="news-thumb" src={p.image_preview || p.image} alt="" /> : null}
              <strong title={p.title}>{p.title}</strong>
              {p.body ? <NoteIcon text={p.body} /> : null}
              {p.album_id ? <AlbumIcon club={club} id={p.album_id} /> : null}
            </span>
          ),
        },
        LABELS_COLUMN,
        {
          label: "On the site",
          render: (p) => (postStatus(p, today) === "Ended" ? "" : <span className={STATUS_PILLS[postStatus(p, today)]}>{postStatus(p, today)}</span>),
        },
      ]}
      fields={() => [
        { name: "title", label: "Headline", type: "text" },
        { name: "date", label: "Goes up", type: "date", half: true },
        { name: "end_date", label: "Comes down (optional)", type: "date", half: true },
        { name: "image", label: "Photo", type: "image", preview: true },
        { name: "body", label: "Story", type: "textarea", rows: 6, placeholder: "Leave a blank line between paragraphs" },
        {
          name: "album_id",
          label: "Photo album",
          type: "select",
          options: albumOptions(club.albums),
          hint: "Adds a Photos link to the story on the site. Make albums under Photos.",
          half: true,
        },
        labelsField(club, "Fundraiser"),
      ]}
      newRecord={{ title: "", date: today, end_date: "", image: "", body: "", album_id: "", tags: [] }}
      addLabel="Story"
      emptyText="No news yet."
      deleteMessage={(p) => `“${p.title}” will be deleted and removed from the live site.`}
      onSave={async (values, post) => {
        const { title, date, end_date, image, image_preview = "", body, album_id = "", tags = [] } = values;
        const fields = { title, date, end_date, image, image_preview, body, album_id, tags };
        const saved = post ? await api.updatePost(site.site_id, post.post_id, fields) : await api.createPost(site.site_id, fields);
        setClub((c) => ({ ...c, news: replaceIn(c.news, "post_id", saved) }));
        return labelsNotice(tags, saved);
      }}
      onDelete={async (post) => {
        await api.deletePost(site.site_id, post.post_id);
        setClub((c) => ({ ...c, news: c.news.filter((p) => p.post_id !== post.post_id) }));
      }}
    />
  );
}

// Shared by Games and Events: the teams, which ones the user may schedule
// (the Lambda enforces it), and saving/deleting rows.
function useScheduleData({ club, setClub, isAdmin, gamesAll, myEmail }) {
  const { site, teams } = club;
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  // myTeams: every row kind (admins, content editors: all; coaches: theirs).
  // gameTeams: the teams games can be added to. Scorekeepers (gamesAll) only
  // enter scores of the teams that tag them (scoreTeamIds; decided
  // 2026-12-26), so they add none of their own.
  const myTeams = isAdmin ? sortedTeams : sortedTeams.filter((t) => (t.coach_emails || []).includes(myEmail));
  const myTeamIds = new Set(myTeams.map((t) => t.team_id));
  const gameTeams = gamesAll && !myTeams.length ? [] : myTeams;
  const scoreTeamIds = new Set(gamesAll ? sortedTeams.filter((t) => (t.scorekeeper_emails || []).includes(myEmail)).map((t) => t.team_id) : []);
  const locations = club.locations || [];
  const sortedLocations = [...locations].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return {
    sortedTeams,
    myTeams,
    myTeamIds,
    gameTeams,
    scoreTeamIds,
    sortedLocations,
    // What a row shows for its place: the saved venue's name, else the old
    // free text, else "Home" for home games.
    venueLabel: (g) =>
      locations.find((l) => l.location_id === g.location_id)?.name ||
      g.location ||
      (g.kind === "game" && g.home_away !== "away" && g.home_away !== "neutral" ? "Home" : "—"),
    teamName: (id) => (id ? teams.find((t) => t.team_id === id)?.name || "—" : "All teams"),
    save: async (fields, game) => {
      const saved = game ? await api.updateGame(site.site_id, game.game_id, fields) : await api.createGame(site.site_id, fields);
      setClub((c) => ({ ...c, schedule: replaceIn(c.schedule, "game_id", saved) }));
    },
    remove: async (game) => {
      await api.deleteGame(site.site_id, game.game_id);
      setClub((c) => ({ ...c, schedule: c.schedule.filter((g) => g.game_id !== game.game_id) }));
    },
  };
}

function TeamFilter({ teams, value, onChange }) {
  if (teams.length < 2) return null;
  return (
    <label className="inline-field">
      <span>Team</span>
      <select aria-label="Team" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All teams</option>
        {teams.map((t) => (
          <option key={t.team_id} value={t.team_id}>
            {teamLabel(t)}
          </option>
        ))}
      </select>
    </label>
  );
}

const GAME_KINDS = [["game", "Game", "trophy"], ["practice", "Practice", "timer"]];
const HOME_AWAY = [["home", "Home", "home"], ["away", "Away", "car"], ["neutral", "Neutral", "pin"]];

// Two or three choices as buttons, each with its icon.
function IconChoice({ label, options, value, onChange }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
    <div className="segmented icon-choice" role="group" aria-label={label}>
      {options.map(([key, name, icon]) => (
        <button key={key} type="button" aria-pressed={value === key} className={value === key ? "active" : ""} onClick={() => onChange(key)}>
          <Icon name={icon} />
          {name}
        </button>
      ))}
    </div>
  );
}

const GAME_FIELDS = ["kind", "team_id", "date", "time", "end_time", "location_id", "opponent", "tags", "home_away", "title", "location", "address", "our_score", "opponent_score", "notes", "album_id"];

function pickGame(values) {
  return Object.fromEntries(GAME_FIELDS.map((f) => [f, values[f] ?? (f === "tags" ? [] : "")]));
}

// Only fields that differ from `original`, so a stale copy can't overwrite
// the rest. New rows send everything.
function changedFields(values, original, pick) {
  const next = pick(values);
  if (!original) return next;
  const before = pick(original);
  return Object.fromEntries(Object.entries(next).filter(([f, v]) => JSON.stringify(v) !== JSON.stringify(before[f])));
}

// Labels (`tags`): chips with ×; Enter or comma adds; suggestions are the
// club's labels.
function TagInput({ value, onChange, suggestions, listId }) {
  const [text, setText] = useState("");
  const tags = Array.isArray(value) ? value : [];
  function add(raw) {
    const tag = raw.trim().slice(0, 30);
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase()) && tags.length < 6) onChange([...tags, tag]);
    setText("");
  }
  return (
    <div className="tag-input">
      {tags.map((t) => (
        <span key={t} className="tag">
          {t}
          <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>
            ×
          </button>
        </span>
      ))}
      <input
        value={text}
        list={listId}
        placeholder={tags.length ? "" : "Add label"}
        aria-label="Add a label"
        onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
        onBlur={() => text.trim() && add(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && text.trim()) {
            e.preventDefault();
            add(text);
          } else if (e.key === "Backspace" && !text && tags.length) {
            onChange(tags.slice(0, -1));
          }
        }}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.filter((s) => !tags.includes(s)).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  );
}

// An old game's one label is its `title`.
const labelsOf = (x) => (x.tags?.length ? x.tags : x.kind === "game" && x.title ? [x.title] : []);

// Every label in the club, for suggestions.
const allLabels = (club) => [...new Set([...club.schedule, ...club.news, ...(club.albums || [])].flatMap((x) => x.tags || []))].sort((a, b) => a.localeCompare(b));

const LABELS_COLUMN = {
  label: "Labels",
  render: (x) =>
    labelsOf(x).map((t) => (
      <span key={t} className="pill game-tag">
        {t}
      </span>
    )),
};

// The Labels field of the edit forms.
const labelsField = (club, example) => ({
  name: "tags",
  label: "Labels",
  half: true,
  hint: `Shown beside the name on the website, e.g. ${example}.`,
  control: (value, onChange) => <TagInput value={value || []} onChange={onChange} suggestions={allLabels(club)} listId="labels" />,
});

// A backend from before labels on events, stories and albums drops them.
const NO_LABELS = "Saved, but without its labels: they need the latest backend deploy.";
const labelsNotice = (tags, saved) => (tags.length && !saved.tags?.length ? NO_LABELS : "");

const isGame = (v) => v.kind !== "practice";
const gamePlace = (g) => HOME_AWAY.find(([key]) => key === g.home_away) || HOME_AWAY[0];

// The Schedule form: only the scores for a Scorekeeper's game.
function gameFields({ club, scoreOnly, allKinds, teamName, gameTeams, myTeams, sortedLocations }) {
  const place = gamePlace;
  return (game, v) => {
    if (scoreOnly(game)) {
      return [
        { name: "game", label: "Game", readOnly: true, display: () => `${teamName(game.team_id)} ${gameMatchup(game)} · ${formatDate(localDate(game))}` },
        { name: "our_score", label: "Our score", type: "number", min: 0, half: true },
        { name: "opponent_score", label: "Their score", type: "number", min: 0, half: true },
      ];
    }
    const choices = isGame(v) ? gameTeams : myTeams;
    const teams = choices.some((t) => t.team_id === v.team_id) ? choices : [...choices, { team_id: v.team_id, name: v.team_id ? teamName(v.team_id) : "Team…" }];
    return [
      ...(allKinds(v.team_id)
        ? [{ name: "kind", label: "Type", half: true, control: (value, onChange) => <IconChoice label="Type" options={GAME_KINDS} value={value} onChange={onChange} /> }]
        : []),
      { name: "team_id", label: "Team", type: "select", options: teams.map((t) => [t.team_id, teamLabel(t)]), half: true },
      { name: "opponent", label: "Opponent", type: "text", half: true, showIf: isGame },
      {
        name: "home_away",
        label: "Where",
        half: true,
        showIf: isGame,
        control: (value, onChange) => <IconChoice label="Where" options={HOME_AWAY} value={value || "home"} onChange={onChange} />,
      },
      { name: "date", label: "Date", type: "date", half: true },
      { name: "time", label: isGame(v) ? "Time" : "Starts at", type: "time", half: true },
      { name: "end_time", label: "Ends at", type: "time", half: true, showIf: (x) => !isGame(x) },
      {
        name: "location_id",
        label: "Location",
        type: "select",
        // A game from before saved locations keeps its old text until a venue
        // is picked.
        options: [["", v.location || (isGame(v) && place(v)[0] === "home" ? "Home" : "—")], ...sortedLocations.map((l) => [l.location_id, l.name])],
        half: true,
      },
      {
        ...labelsField(club, "Playoff"),
        showIf: isGame,
        control: (_, onChange) => <TagInput value={labelsOf(v)} onChange={onChange} suggestions={allLabels(club)} listId="labels" />,
      },
      { name: "our_score", label: "Our score", type: "number", min: 0, half: true, showIf: isGame },
      { name: "opponent_score", label: "Their score", type: "number", min: 0, half: true, showIf: isGame },
      {
        name: "album_id",
        label: "Photo album",
        type: "select",
        options: albumOptions(club.albums),
        half: true,
        showIf: isGame,
        hint: "Adds a Photos link to the game on the site. Make albums under Photos.",
      },
      { name: "notes", label: "Notes", type: "text", half: true, placeholder: isGame(v) ? "e.g. Wear white" : "e.g. Bring both jerseys" },
    ];
  };
}

// After a CSV import: how many rows wait, and what couldn't be read.
function CsvNotice({ imported, sample, onDismiss }) {
  return (
    <div className="csv-import-note">
      <p>
        {imported.count ? `${some(imported.count, "row")} added below, not saved yet: check them, then Save all.` : "No rows were added."}{" "}
        <a href={sample} download="schedule-sample.csv">Download a sample</a>
        {" · "}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
      </p>
      {imported.problems.length > 0 ? (
        <ul className="error-text small">{imported.problems.slice(0, 20).map((m) => <li key={m}>{m}</li>)}</ul>
      ) : null}
      {imported.problems.length > 20 ? <p className="muted small">…and {imported.problems.length - 20} more.</p> : null}
    </div>
  );
}

// Rows from a CSV, unsaved ({ ...values, game_id: its key, draft: true,
// error }), until Save all.
function useCsvDrafts({ save, gameTeams, sortedLocations }) {
  const [drafts, setDrafts] = useState([]);
  const [savingAll, setSavingAll] = useState(false);
  const [imported, setImported] = useState(null); // { count, problems } after a CSV import
  const [importing, setImporting] = useState(false); // the Import CSV dialog
  // CSV: each line becomes an unsaved row to review, then Save all.
  async function importCsv(file) {
    try {
      const { rows, problems } = gamesFromCsv(await file.text(), { teams: gameTeams, locations: sortedLocations, teamLabel });
      setDrafts((all) => [...all, ...rows.map((values) => ({ ...values, game_id: `new-${crypto.randomUUID()}`, draft: true }))]);
      setImported({ count: rows.length, problems });
    } catch (e) {
      setImported({ count: 0, problems: [`Couldn't read ${file.name}: ${e.message}`] });
    }
  }

  const dropDraft = (draft) => setDrafts((all) => all.filter((d) => d.game_id !== draft.game_id));

  async function saveAll() {
    setSavingAll(true);
    for (const draft of drafts) {
      try {
        await save(pickGame(draft), null);
        dropDraft(draft);
      } catch (e) {
        setDrafts((all) => all.map((d) => (d.game_id === draft.game_id ? { ...d, error: e.message } : d)));
      }
    }
    setSavingAll(false);
  }

  return { drafts, savingAll, imported, setImported, importing, setImporting, importCsv, saveAll, dropDraft };
}

function gameColumns({ club, teamName, venueLabel }) {
  return [
    {
      label: "Date",
      render: (g) => (
        <>
          <DateCell date={localDate(g)} /> {g.draft ? <span className="pill pill-warn">Not saved</span> : null}
        </>
      ),
    },
    { label: "Time", render: (g) => <span className="one-line">{timeRange(g) || "—"}</span> },
    { label: "Team", render: (g) => teamName(g.team_id) },
    {
      label: "Opponent",
      lead: true,
      render: (g) => (
        <>
          <span className="game-name">
            {isGame(g) ? <IconLabel className="grid-icon" icon={gamePlace(g)[2]} label={gamePlace(g)[1]} /> : <IconLabel className="grid-icon" icon="timer" label="Practice" />}
            <strong title={gameMatchup(g)}>{gameMatchup(g)}</strong>
            {g.notes ? <NoteIcon text={g.notes} /> : null}
            {isGame(g) && g.album_id && <AlbumIcon club={club} id={g.album_id} />}
          </span>
          {g.error ? <span className="game-notes error-text">{g.error}</span> : null}
        </>
      ),
    },
    LABELS_COLUMN,
    { label: "Location", render: venueLabel },
    { label: "Score", named: true, render: (g) => <span className="one-line">{gameResult(g)}</span> },
  ];
}

// Games and practices: a table, edited in a dialog. Teams a coach doesn't
// coach are read-only (the Lambda enforces it).
function GamesList(props) {
  const { club, isAdmin, gamesAll, tabs } = props;
  const { sortedTeams, myTeams, myTeamIds, gameTeams, scoreTeamIds, teamName, save, remove, sortedLocations, venueLabel } = useScheduleData(props);
  const [teamFilter, setTeamFilter] = useState("");
  const [last, setLast] = useState(null); // the last game added
  const { drafts, savingAll, imported, setImported, importing, setImporting, importCsv, saveAll, dropDraft } = useCsvDrafts({ save, gameTeams, sortedLocations });
  const csvRef = useRef(null);
  const today = todayIso();
  const games = club.schedule
    .filter((g) => g.kind !== "event" && (!teamFilter || g.team_id === teamFilter))
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.time || "").localeCompare(b.time || ""));
  const coming = (practice) => games.filter((g) => g.date >= today && (g.kind === "practice") === practice).length;
  // Practices need a team you coach (or admin); Scorekeepers score the games
  // of the teams that tag them.
  const allKinds = (teamId) => isAdmin || myTeamIds.has(teamId);
  const scoreOnly = (g) => !!g && !g.draft && !allKinds(g.team_id) && scoreTeamIds.has(g.team_id) && g.kind === "game";
  const mayChange = (g) => g.draft || allKinds(g.team_id) || scoreOnly(g);
  const mayDelete = (g) => g.draft || allKinds(g.team_id);

  // Repeats the last game's team, type, date, time, and place: entering a
  // season usually means several similar ones in a row.
  const nextGame = (from) => ({
    ...pickGame({}),
    kind: from?.kind || "game",
    team_id: from?.team_id || (gameTeams.some((t) => t.team_id === teamFilter) ? teamFilter : gameTeams[0]?.team_id || ""),
    date: from?.date || today,
    time: from?.time || "",
    end_time: from?.end_time || "",
    home_away: from?.home_away || "home",
    location_id: from?.location_id || "",
  });

  const sample = `data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv({ teams: gameTeams, locations: sortedLocations, teamLabel, today }))}`;

  const fields = gameFields({ club, scoreOnly, allKinds, teamName, gameTeams, myTeams, sortedLocations });

  return (
    <>
      <RecordSection
        title="Schedule"
        intro={
          isAdmin
            ? "Games and practices for every team. Coaches can add and score their own teams' games."
            : gamesAll
              ? `Scores of the games of the teams you keep score for${myTeams.length ? ", and the schedule of the teams you coach" : ". The teams' coaches add and change games"}.`
              : "Games and practices for the teams you coach."
        }
        band={{
          site: club.site,
          note: `${some(coming(false), "game")} and ${some(coming(true), "practice")} coming up.`,
          below: tabs,
          actions: gameTeams.length > 0 && (
            <>
              {drafts.length > 0 && (
                <button type="button" className="home-band-button solid" disabled={savingAll} onClick={saveAll}>
                  {savingAll ? "Saving…" : `Save all (${drafts.length})`}
                </button>
              )}
              <input
                ref={csvRef}
                type="file"
                accept=".csv,text/csv"
                hidden
                onChange={(e) => {
                  if (e.target.files[0]) void importCsv(e.target.files[0]);
                  setImporting(false);
                  e.target.value = "";
                }}
              />
              <button type="button" className="home-band-button" onClick={() => setImporting(true)}>
                Import CSV
              </button>
            </>
          ),
          notice: imported ? <CsvNotice imported={imported} sample={sample} onDismiss={() => setImported(null)} /> : null,
        }}
        listTitle="Games and practices"
        toolbar={<TeamFilter teams={sortedTeams} value={teamFilter} onChange={setTeamFilter} />}
        items={[...drafts, ...games]}
        rowKey={(g) => g.game_id}
        compact
        rowClass={(g) => (g.draft ? "draft" : g.date < today ? "past" : "")}
        columns={gameColumns({ club, teamName, venueLabel })}
        fields={fields}
        newRecord={nextGame(last)}
        // The form shows times in the browser's zone; saved in the club's.
        toForm={localRow}
        fromForm={clubRow}
        addAnother={(values) => localRow(nextGame(clubRow(values)))}
        addLabel="Game or practice"
        emptyText={gameTeams.length || gamesAll ? "No games yet." : isAdmin ? "Add a team under Teams first." : "You aren't coaching any teams yet."}
        canAdd={gameTeams.length > 0}
        canEdit={mayChange}
        canDelete={mayDelete}
        deleteMessage={(g) => `${gameMatchup(g)} on ${formatDate(localDate(g))} will be removed.`}
        // An old game's title shows as a tag; changing the labels replaces it.
        adjustValues={(next, previous) => (next.tags !== previous.tags ? { ...next, title: "" } : next)}
        onSave={async (values, game) => {
          const saved = game && !game.draft ? game : null;
          await save(changedFields(values, saved, pickGame), saved);
          if (game?.draft) dropDraft(game);
          else if (!game) setLast(values);
        }}
        onDelete={async (game) => (game.draft ? dropDraft(game) : remove(game))}
      />
      {importing ? <Modal
          title="Import a schedule"
          onClose={() => setImporting(false)}
          wide
          footer={
            <>
              <a className="btn" href={sample} download="schedule-sample.csv">
                Download a sample
              </a>
              <button type="button" className="btn btn-primary" onClick={() => csvRef.current?.click()}>
                Choose your file
              </button>
            </>
          }
        >
          <p className="muted">A CSV file with one game or practice a line, and these names in its first line. You check the rows before anything is saved.</p>
          <table className="home-table csv-columns">
            <thead>
              <tr>
                <th>Column</th>
                <th>Needed</th>
                <th>What to put</th>
              </tr>
            </thead>
            <tbody>
              {CSV_COLUMNS.map(([name, needed, what]) => (
                <tr key={name}>
                  <td>
                    <strong>{name}</strong>
                  </td>
                  <td>{needed}</td>
                  {/* biome-ignore lint/suspicious/noLeakedRender: text either way, never a stray 0 */}
                  <td>{name === "Team" && gameTeams.length > 0 ? gameTeams.map(teamLabel).join(", ") : what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal> : null}
    </>
  );
}

const sponsorName = (club, id) => (club.sponsors || []).find((s) => s.sponsor_id === id)?.name || "a removed sponsor";

// Sponsors by level for an event's Sponsor field, with the events each has
// used ("Bright Smiles · Gold (1 of 3 events)").
function sponsorOptions(club, event) {
  const levels = clubLevels(club).map((l) => l.level_id);
  const rank = (s) => (levels.indexOf(levelOf(club, s)?.level_id) + levels.length + 1) % (levels.length + 1);
  const sponsors = [...(club.sponsors || [])].sort((a, b) => rank(a) - rank(b) || (a.name || "").localeCompare(b.name || ""));
  const options = sponsors.map((s) => {
    const usage = eventUsage(club, s);
    const level = levelOf(club, s);
    const name = level ? levelLabel(level) : s.tier;
    return [s.sponsor_id, `${s.name}${name ? ` · ${name}` : ""}${usage ? ` (${usage} events)` : ""}`];
  });
  if (event?.sponsor_id && !sponsors.some((s) => s.sponsor_id === event.sponsor_id)) options.push([event.sponsor_id, "A removed sponsor"]);
  return [["", "None"], ...options];
}

function EventsList(props) {
  const { club, isAdmin, tabs } = props;
  const { sortedTeams, myTeams, myTeamIds, teamName, save, remove, sortedLocations, venueLabel } = useScheduleData(props);
  const [teamFilter, setTeamFilter] = useState("");
  const today = todayIso();
  // A team's view includes the club-wide events, as on the site.
  const sorted = club.schedule
    .filter((g) => g.kind === "event" && (!teamFilter || g.team_id === teamFilter || !g.team_id))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const teamOptions = [...(isAdmin ? [["", "All teams"]] : []), ...myTeams.map((t) => [t.team_id, teamLabel(t)])];
  const past = (g) => (g.end_date || g.date) < today;
  const mayChange = (g) => isAdmin || (g.team_id && myTeamIds.has(g.team_id));

  return (
    <RecordSection
      title="Events"
      intro="Tryouts, clinics, picture day, fundraisers: anything that isn't a game. An event can be for every team or just one, and shows on Schedule blocks and in the upcoming events of News & Events blocks."
      band={{ site: club.site, note: `${some(sorted.filter((g) => !past(g)).length, "event")} coming up.`, below: tabs }}
      listTitle="All events"
      toolbar={<TeamFilter teams={sortedTeams} value={teamFilter} onChange={setTeamFilter} />}
      items={sorted}
      compact
      rowClass={(g) => (past(g) ? "past" : "")}
      columns={[
        { label: "Starts", render: (g) => <DateCell date={localDate(g)} /> },
        { label: "Ends", render: (g) => <DateCell date={g.end_date !== g.date && localRow(g).end_date} /> },
        { label: "Time", render: (g) => <span className="one-line">{timeRange(g) || "—"}</span> },
        {
          label: "Event",
          lead: true,
          render: (g) => (
            <span className="game-name">
              <strong title={g.title}>{g.title}</strong>
              {g.details ? <NoteIcon text={g.details} /> : null}
              {g.sponsor_id ? <IconLabel className="grid-icon" icon="star" label={`Sponsored by ${sponsorName(club, g.sponsor_id)}`} /> : null}
              {g.album_id ? <AlbumIcon club={club} id={g.album_id} /> : null}
            </span>
          ),
        },
        { label: "For", render: (g) => teamName(g.team_id) },
        LABELS_COLUMN,
        { label: "Location", render: venueLabel },
      ]}
      rowKey={(g) => g.game_id}
      fields={(event) => [
        { name: "title", label: "Event name", type: "text", placeholder: "e.g. Fall tryouts, Picture day, Car wash", half: true },
        { name: "team_id", label: "For", type: "select", options: teamOptions, half: true },
        { name: "date", label: "Starts", type: "date", half: true },
        { name: "end_date", label: "Ends (multi-day events)", type: "date", half: true },
        { name: "time", label: "Starts at", type: "time", half: true },
        { name: "end_time", label: "Ends at", type: "time", half: true },
        {
          name: "location_id",
          label: "Location",
          type: "select",
          // An event from before saved locations keeps its old text until a
          // venue is picked.
          options: [["", event?.location || "—"], ...sortedLocations.map((l) => [l.location_id, l.name])],
          half: true,
        },
        { name: "album_id", label: "Photo album", type: "select", options: albumOptions(club.albums), half: true },
        // A sponsor's event (admins and content editors): counts against
        // its level's event limit, and says "Sponsored by" on the website.
        ...(isAdmin
          ? [
              {
                name: "sponsor_id",
                label: "Sponsor",
                type: "select",
                options: sponsorOptions(club, event),
                half: true,
                hint: "Makes this a sponsor's event: it shows “Sponsored by” on the website and counts toward the events its level includes.",
              },
            ]
          : []),
        labelsField(club, "Fundraiser"),
        { name: "details", label: "Details", type: "textarea", rows: 4, placeholder: "What families need to know" },
        { name: "link", label: "More info link", type: "url", placeholder: "Optional, e.g. https://… sign-up form" },
      ]}
      newRecord={{
        kind: "event",
        team_id: isAdmin ? "" : myTeams[0]?.team_id || "",
        title: "",
        date: today,
        end_date: "",
        time: "",
        end_time: "",
        location_id: "",
        album_id: "",
        sponsor_id: "",
        tags: [],
        details: "",
        link: "",
      }}
      toForm={localRow}
      fromForm={clubRow}
      addLabel="Event"
      emptyText="No events yet."
      canAdd={isAdmin || myTeams.length > 0}
      canEdit={mayChange}
      canDelete={mayChange}
      deleteMessage={(g) => `“${g.title}” will be removed from the schedule.`}
      onSave={async (values, game) => {
        const { team_id, title, date, end_date, time, end_time, location_id, album_id = "", sponsor_id = "", tags = [], details, link } = values;
        // Only admins and content editors may change the sponsor.
        const sponsor = isAdmin ? { sponsor_id } : {};
        const fields = { kind: "event", team_id, title, date, end_date, time, end_time, location_id, album_id, ...sponsor, details, link };
        try {
          await save({ ...fields, tags }, game);
          return "";
        } catch (e) {
          // What a backend from before event labels says to one with any.
          if (!tags.length || !title.trim() || e.message !== "Give the event a name.") throw e;
          await save(fields, game);
          return NO_LABELS;
        }
      }}
      onDelete={remove}
    />
  );
}

// Schedule, Events, News, Photos, and Locations, a button each. Coaches get
// Schedule and Events for their teams.
function LocationsList({ club, setClub, tabs }) {
  const { site, locations, schedule } = club;
  // With the address in its parts, for the columns and the form.
  const sorted = locations.map((l) => ({ ...l, ...addressParts(l) })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const uses = (id) => schedule.filter((g) => g.location_id === id).length;
  const noMap = locations.filter((l) => !l.address).length;
  return (
    <RecordSection
      title="Locations"
      intro="Your gyms, fields, and other venues. Games, practices, and events pick one instead of retyping it, and renaming a venue updates everything that uses it."
      band={{ site, note: noMap ? `${some(noMap, "location has", "locations have")} no address, so no map link.` : "Every location has a map link.", below: tabs }}
      listTitle="Gyms, fields and other venues"
      items={sorted}
      rowKey={(l) => l.location_id}
      compact
      columns={[
        { label: "Name", lead: true, render: (l) => <strong>{l.name}</strong> },
        { label: "Street", render: (l) => l.street || "—" },
        { label: "City", named: true, render: (l) => l.city || "—" },
        { label: "State", named: true, render: (l) => l.state || "—" },
        { label: "Zip code", named: true, render: (l) => <span className="one-line">{l.zip || "—"}</span> },
        { label: "Used by", named: true, hint: "How many games, practices and events are there.", render: (l) => uses(l.location_id) },
      ]}
      fields={(location) => [
        { name: "name", label: "Name", type: "text", placeholder: "e.g. Main Gym" },
        { name: "street", label: "Street", type: "text", hint: "An address adds a map link on the website." },
        { name: "city", label: "City", type: "text", half: true },
        {
          name: "state",
          label: "State",
          type: "select",
          options: [["", "—"], ...STATES, ...(location?.state && !STATES.some(([code]) => code === location.state) ? [[location.state, location.state]] : [])],
          half: true,
        },
        { name: "zip", label: "Zip code", type: "text", half: true },
      ]}
      newRecord={{ name: "", street: "", city: "", state: "", zip: "" }}
      addLabel="Location"
      emptyText="No locations yet. Add your home gym first."
      deleteMessage={(l) =>
        uses(l.location_id)
          ? `“${l.name}” is used by ${uses(l.location_id)} scheduled item(s). Change those first.`
          : `“${l.name}” will be deleted.`
      }
      onSave={async (values, location) => {
        const { name, street, city, state, zip } = values;
        // `address` is for a backend from before the parts.
        const fields = { name, street, city, state, zip, address: joinAddress(values) };
        const saved = location
          ? await api.updateLocation(site.site_id, location.location_id, fields)
          : await api.createLocation(site.site_id, fields);
        setClub((c) => ({ ...c, locations: replaceIn(c.locations, "location_id", saved) }));
      }}
      onDelete={async (location) => {
        await api.deleteLocation(site.site_id, location.location_id);
        setClub((c) => ({ ...c, locations: c.locations.filter((l) => l.location_id !== location.location_id) }));
      }}
    />
  );
}

// The album space (GET .../storage), shared with team albums: the note
// ("1.2 GB of 5 GB used", when the plan has a limit) and each website album's size.
function useAlbumSpace(site, albums) {
  const [space, setSpace] = useState(null);
  const limited = Number(site?.plan?.limits?.storage_gb) > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: albums: re-read after an album changes
  useEffect(() => {
    void api.getStorage(site.site_id).then(setSpace, () => setSpace(null));
  }, [site?.site_id, albums]);
  const sizes = Object.fromEntries((space?.albums || []).filter((a) => a.kind === "website").map((a) => [a.album_id, a.bytes]));
  const note = limited && space ? ` ${spaceText(space.used_bytes)} of ${spaceText(space.limit_bytes)} used (website and team albums).` : "";
  return { note, size: (id) => (space ? spaceText(sizes[id] || 0) : "…") };
}

function AlbumsList({ club, setClub, tabs }) {
  const { site, albums = [], news, schedule } = club;
  const space = useAlbumSpace(site, albums);
  const sorted = [...albums].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const links = (id) => [...news, ...schedule].filter((row) => row.album_id === id).length;
  return (
    <RecordSection
      title="Photos"
      intro="Photo and video albums. Each album gets its own page on the site, a Photo albums block lists them, and news stories, games, and events can link to one. The live site updates automatically."
      band={{ site, note: `${some(albums.length, "album")}, ${some(albums.reduce((n, a) => n + (a.photos?.length || 0), 0), "photo or video", "photos and videos")}.${space.note}`, below: tabs }}
      listTitle="Albums"
      items={sorted}
      rowKey={(a) => a.album_id}
      compact
      columns={[
        { label: "Date", render: (a) => <DateCell date={a.date} /> },
        {
          label: "Album",
          lead: true,
          render: (a) => {
            const cover = (a.photos || []).map((p) => p.preview || (p.type !== "video" ? p.src : "")).find(Boolean);
            return (
              <span className="game-name">
                {cover && <img className="news-thumb" src={cover} alt="" />}
                <strong title={a.title}>{a.title}</strong>
                {a.description ? <NoteIcon text={a.description} /> : null}
              </span>
            );
          },
        },
        LABELS_COLUMN,
        { label: "Photos", named: true, render: (a) => a.photos?.length || 0 },
        { label: "Space", named: true, hint: "Its photos and videos, with their previews and converted copies.", render: (a) => space.size(a.album_id) },
        { label: "Linked from", named: true, hint: "How many stories, games and events link to the album.", render: (a) => links(a.album_id) },
      ]}
      fields={() => [
        { name: "title", label: "Title", type: "text", placeholder: "e.g. Opening Night vs Valley Hawks", half: true },
        { name: "date", label: "Date", type: "date", half: true },
        labelsField(club, "Tournament"),
        { name: "description", label: "Description", type: "textarea", rows: 2, placeholder: "Optional" },
        { name: "photos", label: "Photos", type: "photos", max: 200 },
      ]}
      newRecord={{ title: "", date: todayIso(), tags: [], description: "", photos: [] }}
      addLabel="Album"
      emptyText="No photo albums yet."
      deleteMessage={(a) =>
        links(a.album_id)
          ? `“${a.title}” is linked from ${links(a.album_id)} news or schedule item(s). Unlink those first.`
          : `“${a.title}” and its page on the site will be deleted. The photo files stay in your uploads.`
      }
      onSave={async (values, album) => {
        const fields = {
          title: values.title,
          date: values.date,
          tags: values.tags || [],
          description: values.description,
          photos: (values.photos || []).map(({ src, caption, type, preview }) => ({
            src,
            caption: caption || "",
            type: type || "image",
            preview: preview || "",
          })),
        };
        const saved = album ? await api.updateAlbum(site.site_id, album.album_id, fields) : await api.createAlbum(site.site_id, fields);
        setClub((c) => ({ ...c, albums: replaceIn(c.albums || [], "album_id", saved) }));
        return labelsNotice(fields.tags, saved);
      }}
      onDelete={async (album) => {
        await api.deleteAlbum(site.site_id, album.album_id);
        setClub((c) => ({ ...c, albums: c.albums.filter((a) => a.album_id !== album.album_id) }));
      }}
    />
  );
}

export function ScheduleNewsSection(props) {
  const { club } = props;
  const events = club.schedule.filter((g) => g.kind === "event").length;
  const all = [
    ["games", "Schedule", "calendar", club.schedule.length - events],
    ["events", "Events", "star", events],
    ["news", "News", "file", club.news.length],
    // Not on the club's plan: only while it still has albums to clean up.
    ...(planAllows(club.site, "albums") || club.albums?.length ? [["photos", "Photos", "image", (club.albums || []).length]] : []),
    ["locations", "Locations", "pin", club.locations.length],
  ];
  const coaches = club.teams.some((t) => (t.coach_emails || []).includes(props.myEmail));
  const [view, setView] = useState("games");
  const views = props.isAdmin ? all : all.slice(0, props.gamesAll && !coaches ? 1 : 2);
  const tabs = <BandTabs label="Schedule and news" tabs={views} value={view} onChange={setView} />;
  return (
    <>
      {/* Kept mounted (hidden) so unsaved CSV rows survive switching. */}
      <div hidden={view !== "games"}>
        <GamesList {...props} tabs={tabs} />
      </div>
      <div hidden={view !== "events"}>
        <EventsList {...props} tabs={tabs} />
      </div>
      {props.isAdmin ? <div hidden={view !== "news"}>
          <NewsList club={club} setClub={props.setClub} tabs={tabs} />
        </div> : null}
      {props.isAdmin ? <div hidden={view !== "photos"}>
          <AlbumsList club={club} setClub={props.setClub} tabs={tabs} />
        </div> : null}
      {props.isAdmin ? <div hidden={view !== "locations"}>
          <LocationsList club={club} setClub={props.setClub} tabs={tabs} />
        </div> : null}
    </>
  );
}
