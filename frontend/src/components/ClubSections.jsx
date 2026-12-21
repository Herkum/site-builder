import { useState } from "react";
import { clubTimeZone } from "../clubTimeZones.js";
import { teamLabel } from "../teams.js";
import { api, familyFiles } from "../api.js";
import { FieldList } from "./Fields.jsx";
import { FileLog, FilesPanel, PlayerFilesModal } from "./PlayerFiles.jsx";
import { IconButton, IconLabel } from "./Icons.jsx";
import { ConfirmModal, Modal } from "./Modal.jsx";
import RecordSection from "./RecordSection.jsx";
import { sponsorActive } from "../render/render.js";
import { FAMILY_ROLES, ROLE_ORDER, WORKSPACES, rolesOf, workspaceHref } from "../workspaces.js";

// Club data screens. Each gets the club's state from the Editor and
// replaces records in it after the API confirms a save.


export function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function dateRange(start, end) {
  return start || end ? `${formatDate(start)} – ${formatDate(end)}` : "—";
}

export function replaceIn(list, key, record) {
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
  const coachNames = (emails = []) => (emails.length ? emails.map((e) => staffByEmail[e]?.name || e).join(", ") : "—");
  const sorted = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const coaches = (team) => team.coach_emails || [];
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
        half: true,
      },
      { name: "division", label: "Age group / division", type: "text", placeholder: "e.g. 14U, Varsity", readOnly: locked, half: true },
      {
        name: "coach_emails",
        label: "Coaches",
        type: "multiselect",
        options: staff
          .filter((m) => rolesOf(m).includes("coach"))
          .map((m) => [m.email, staffLabel(m)])
          .sort((a, b) => a[1].localeCompare(b[1])),
        placeholder: "Add a coach…",
        emptyText: "Give someone the Coach role on the Staff tab first.",
        staleLabel: (email) => `${staffByEmail[email] ? staffLabel(staffByEmail[email]) : email} (no Coach role: remove, or give them the role)`,
        readOnly: locked,
        display: coachNames,
      },
      {
        name: "team_parent_emails",
        label: "Team parents",
        type: "multiselect",
        options: teamParentOptions(team),
        placeholder: "Add a team parent…",
        max: 6,
        emptyText: team
          ? "Link a player on this team to a family with parent sign-in enabled."
          : "Save the team and add its players first; team parents are chosen from their parents.",
        hint: "Adds My Team to an existing parent’s workspace for this team’s contacts and events.",
        staleLabel: (email) => email + " (inactive or no child on this team — remove)",
        readOnly: locked,
        display: (emails = []) => emails.map((e) => parentNames[e] || e).join(", ") || "—",
      },
      // Cropped to 3:2 when picked: a group photo's usual shape.
      { name: "photo", label: "Team photo", type: "image", crop: 3 / 2 },
      { name: "description", label: "Description", type: "textarea", rows: 3 },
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
      newRecord={{
        name: "",
        season_id: seasons[0]?.season_id || "",
        division: "",
        coach_emails: [],
        team_parent_emails: [],
        photo: "",
        description: "",
      }}
      addLabel="Team"
      emptyText={isAdmin ? "No teams yet. Add your first team to start building rosters and schedules." : "No teams yet."}
      canAdd={isAdmin}
      canEdit={(t) => isAdmin || coaches(t).includes(myEmail)}
      canDelete={() => isAdmin}
      deleteMessage={(t) => `“${t.name}” will be removed from the club. This can't be undone.`}
      onSave={async (values, team) => {
        const { name, season_id, division, coach_emails, team_parent_emails, photo, description } = values;
        const body = isAdmin
          ? { name, season_id, division, coach_emails, team_parent_emails: team_parent_emails || [], photo, description }
          : { photo, description };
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
          { name: "name", label: "Season name", type: "text", placeholder: "e.g. Winter 2027" },
          { name: "start_date", label: "Starts", type: "date", min: tomorrow, half: true },
          { name: "end_date", label: "Ends", type: "date", min: tomorrow, half: true },
          { name: "registration_opens", label: "Registration opens", type: "date", min: today, half: true },
          { name: "registration_closes", label: "Registration closes", type: "date", min: today, half: true },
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

// Under 13 by birth date (no birth date counts as under 13): the family
// Lambda lets them sign in only once a parent approves.
function needsApproval(player) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(player.birth_date || "");
  if (!m) return true;
  const now = new Date();
  const age = now.getFullYear() - Number(m[1]) - (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3])) ? 1 : 0);
  return age < 13;
}

const ALL_ROLES = [...ROLE_ORDER, ...FAMILY_ROLES];
const lower = (email) => String(email || "").trim().toLowerCase();
const childName = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";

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
        <button className="btn" onClick={onClose}>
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
              {p.number && ` · #${p.number}`}
              {p.position && ` · ${p.position}`}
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
// Families saved before children were player links have `children`
// [{player_ids}] (common.family_players); the next save converts them.
export const familyPlayers = (f) => f.player_ids ?? (f.children || []).flatMap((c) => c.player_ids || []);

export function familyGuardians(families, playerId) {
  const out = [];
  for (const f of families) {
    if (!familyPlayers(f).includes(playerId)) continue;
    for (const person of [f.parent || {}, ...(f.contacts || [])]) {
      const entry = Object.fromEntries(["name", "relationship", "phone", "email"].map((k) => [k, person[k] || ""]));
      entry.email = person.contact_email || entry.email;
      if (Object.values(entry).some(Boolean)) out.push(entry);
    }
  }
  return out;
}

const BLANK_PERSON = { name: "", relationship: "", email: "", phone: "", hide_contact: false };
const NEW_FAMILY = { parent: BLANK_PERSON, contacts: [], children: [], sign_in: "on", access_until: "" };
// A child's player-row fields the Parents form edits (families Lambda's
// _apply_children).
const CHILD_KEYS = ["first_name", "last_name", "team_id", "birth_date", "email", "phone"];
const FAMILY_TABS = [
  ["parent", "Parent"],
  ["contacts", "Contacts"],
  ["children", "Children"],
  ["teamParent", "Team Parent"],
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
  const [parentEmail, setParentEmail] = useState("");
  const [changes, setChanges] = useState({});
  const parents = signInParents(values);
  const dirty = Object.keys(changes).length > 0;
  const email = dirty || parents.some((p) => lower(p.email) === parentEmail) ? parentEmail : lower(parents[0]?.email);
  const available = club.teams.filter((t) => values.children.some((child) => child.team_id === t.team_id));
  const inactive = familyAccess(values, familyToday(club.site)).off || club.blocks?.some((b) => b.email === email);
  const invalidSelection = dirty && (!parents.some((p) => lower(p.email) === email) ||
    Object.keys(changes).some((id) => !available.some((t) => t.team_id === id)));

  function toggle(id, value) {
    setParentEmail(email);
    setChanges((current) => {
      const next = { ...current };
      if (id in current) delete next[id];
      else next[id] = value;
      return next;
    });
  }

  const teamOptions = [...club.teams].sort((a, b) => (a.order || 0) - (b.order || 0)).map((t) => [t.team_id, teamLabel(t)]);
  const teamName = (id) => club.teams.find((t) => t.team_id === id)?.name || "";
  const personFields = [
    { name: "name", label: "Name", type: "text", half: true },
    { name: "relationship", label: "Relationship", type: "text", placeholder: "e.g. Mother", half: true },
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
  ];

  async function save() {
    // A parent heads one family; contacts may be in several (the families
    // Lambda checks too).
    if (invalidSelection) {
      setTab("teamParent");
      setError("The parent or team changed. Reset the team selection and choose again.");
      return;
    }
    const mine = lower(values.parent.email);
    if (mine && (club.families || []).some((f) => f.family_id !== family?.family_id && lower(f.parent?.email) === mine)) {
      setError(`${values.parent.email.trim()} is already the parent of another family. Add them as a contact instead.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave(values, dirty ? { email, changes } : undefined);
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
          {error && <p className="error-text modal-footer-error">{error}</p>}
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="tabs" role="tablist" aria-label="Family">
        {FAMILY_TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
            {key === "contacts" && values.contacts.length > 0 && ` (${values.contacts.length})`}
            {key === "children" && values.children.length > 0 && ` (${values.children.length})`}
          </button>
        ))}
      </div>
      {tab === "parent" && (
        <>
          <FieldList
            fields={personFields.map((f) => (f.name === "email" ? { ...f, label: "Email (signs in with this)" } : f))}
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
              who="only club admins and this family (the parent and contacts who can sign in) can download these."
              emptyText="No files yet. Add a contract, release form, or anything else for this family."
            />
          ) : (
            <p className="muted small">Save the family first, then add contracts and release forms here.</p>
          )}
        </>
      )}
      {tab === "contacts" && (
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
                max: 6,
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
      )}
      {tab === "children" && (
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
      )}
      {tab === "teamParent" && (
        <>
          <p className="muted small">Choose where this parent can manage team events and view shared team contacts. Leave all teams unchecked for regular parent access.</p>
          {!parents.length ? <p>Add a parent sign-in email on the Parent tab first.</p> : (
            <>
              <label className="field">Parent
                <select value={email} disabled={busy || dirty} onChange={(e) => setParentEmail(e.target.value)}>
                  {parents.map((p) => <option key={lower(p.email)} value={lower(p.email)}>{p.name || p.email}{p === values.parent ? " (Primary)" : ""}</option>)}
                </select>
                <span className="small muted team-parent-email">{email}</span>
              </label>
              {inactive && <p className="muted small">Access is inactive. You can remove assignments or enable access before adding teams.</p>}
              {!available.length && <p>Link a child to a team on the Children tab first.</p>}
              <div className="team-parent-options">
                {available.map((t) => {
                  const emails = t.team_parent_emails || [];
                  const assigned = emails.includes(email);
                  const full = !assigned && emails.length >= 6;
                  const kids = values.children.filter((p) => p.team_id === t.team_id).map(childName);
                  return (
                    <label className="checkbox" key={t.team_id}>
                      <input type="checkbox" checked={changes[t.team_id] ?? assigned} disabled={busy || (!assigned && inactive && !changes[t.team_id]) || full}
                        onChange={(e) => toggle(t.team_id, e.target.checked)} />
                      <span><strong>{teamLabel(t)}</strong><br />
                        <span className="small muted">{kids.join(", ")}{full && " · All six team parent spots are filled"}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
          {dirty && (
            <button type="button" className="btn btn-sm" onClick={() => {
              setChanges({});
              setParentEmail("");
              setError("");
            }}>Reset team selection</button>
          )}
        </>
      )}
      {tab === "access" && (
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
            ]}
            values={values}
            onChange={(next) => setValues((v) => ({ ...v, sign_in: next.sign_in, access_until: next.access_until }))}
          />
          <p className="muted small">Billing will be set up per family (coming soon).</p>
          <h3 className="modal-subheading">File log</h3>
          {family ? <FileLog siteId={club.site.site_id} owner={familyFiles(family.family_id)} /> : <p className="muted small">Nothing yet.</p>}
        </>
      )}
    </Modal>
  );
}

export function ParentsSection({ club, setClub }) {
  const { site, teams, players = [], families = [], blocks = [] } = club;
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [accessFilter, setAccessFilter] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [editing, setEditing] = useState(null); // { family | null }
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const today = familyToday(site);
  const blocked = new Set(blocks.map((b) => b.email));
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const playerById = Object.fromEntries(players.map((p) => [p.player_id, p]));
  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "";
  const kids = (f) =>
    familyPlayers(f)
      .map((id) => playerById[id])
      .filter(Boolean);
  const parentName = (f) => f.parent?.name || f.parent?.email || "No name";

  const rows = families.map((f) => ({
      ...f, kids: kids(f), access: familyAccess(f, today) }))
    .map((f) => ({ ...f,
      teamIds: [...new Set(f.kids.map((p) => p.team_id).filter(Boolean)) ] }))
  ;
  const words = search.trim().toLowerCase();
  const shown = rows.filter(
    (f) =>
      (!words || [f.parent, ...(f.contacts || [])]
          .flatMap((p) => [p.name, p.email, p.phone])
          .concat(f.kids.map(childName))
          .join(" ")
          .toLowerCase().includes(words)) &&
      (!teamFilter || (teamFilter === "none" ? f.teamIds.length === 0 : f.teamIds.includes(teamFilter)))
  &&
      (!accessFilter || (accessFilter === "off") === f.access.off),
  );
  const sortValue = {
    name: (f) => parentName (f).toLowerCase(),
    email: (f) => (f.parent?.email|| "").toLowerCase(),
    children: (f) => f.kids.map(childName).sort().join(", ").toLowerCase(),
    }[sort.key];
  shown.sort((a, b) => {
    const [x, y] = [sortValue(a), sortValue(b)];
    if (!x !== !y) return x ? -1 : 1;
    return (sort.dir === "asc" ? x.localeCompare(y) : y.localeCompare(x)) || parentName(a).localeCompare(parentName(b));
  });
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages - 1);
  const pageRows = shown.slice(current * pageSize, (current + 1) * pageSize);
  const refilter = (set) => (value) => {
    set(value);
    setPage(0);
  };

  // A saved family, and the players' parents made from the families.
  const keep = (saved, removedId) =>
    setClub((c) => {
      const next = removedId ? (c.families || []).filter((f) => f.family_id !== removedId) : replaceIn(c.families || [], "family_id", saved);
      return { ...c, families: next, players: c.players.map((p) => ({ ...p, guardians: familyGuardians(next, p.player_id) })) };
    });

  async function save(values, teamParent) {
    const { parent, contacts, children, sign_in, access_until } = values;
    const body = {
      parent,
      contacts,
      children: children.map(({ hide_birth_date, ...c }) => ({ ...c, birth_date_public: !hide_birth_date })),
      sign_in,
      access_until,
      ...(teamParent ? { team_parent: teamParent } : {}),
    };
    const { players: changed = [], teams: updatedTeams = [], ...saved } = editing.family
      ? await api.updateFamily(site.site_id, editing.family.family_id, { ...body, family_revision: editing.family.family_revision })
      : await api.createFamily(site.site_id, body);
    if (teamParent && !updatedTeams.length) throw new Error("Team assignments were unavailable. Reload to check saved family details.");
    if (updatedTeams.length) setClub((c) => ({ ...c, teams: updatedTeams.reduce((list, t) => replaceIn(list, "team_id", t), c.teams) }));
    // The children's player rows it added or changed.
    if (changed.length) setClub((c) => ({ ...c, players: changed.reduce((list, p) => replaceIn(list, "player_id", p), c.players) }));
    keep(saved);
    setEditing(null);
  }

  const person = (p, extra) => (
    <div key={p.email || p.name} className="small">
      {p.name || p.email}
      {p.relationship && <span className="muted"> ({p.relationship})</span>}
      {extra}
    </div>
  );

  return (
    <>
      <RecordSection
        title="Parents"
        intro="Each family: the parent who signs in, other contacts, and the children (added to their teams' rosters). Parents see their children's teams, schedules, and files; you choose which contacts are notified and which can sign in. Turn a family's access off, or set the day it ends (when their term is up, say)."
        toolbar={
          <>
            <input
              className="access-search"
              type="search"
              value={search}
              placeholder="Search by name, child, email, or phone"
              aria-label="Search families"
              onChange={(e) => refilter(setSearch)(e.target.value)}
            />
            <label className="inline-field">
              Team
              <select value={teamFilter} onChange={(e) => refilter(setTeamFilter)(e.target.value)}>
                <option value="">All teams</option>
                {sortedTeams.map((t) => (
                  <option key={t.team_id} value={t.team_id}>
                    {teamLabel(t)}
                  </option>
                ))}
                <option value="none">No team</option>
              </select>
            </label>
            <label className="inline-field">
              User access
              <select value={accessFilter} onChange={(e) => refilter(setAccessFilter)(e.target.value)}>
                <option value="">All</option>
                <option value="on">Can sign in</option>
                <option value="off">Off or ended</option>
              </select>
            </label>
            <span className="muted small">{shown.length === rows.length ? `${rows.length} families` : `${shown.length} of ${rows.length} families`}</span>
          </>
        }
        items={pageRows}
        rowKey={(f) => f.family_id}
        addLabel="Family"
        canAdd={false}
        canEdit={() => false}
        canDelete={() => false}
        emptyText={rows.length ? "No families match." : "No families yet. Add one with + Family."}
        sort={sort}
        onSort={(key) => {
          setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }));
          setPage(0);
        }}
        buttonClass="btn btn-sm"
        compact
        rowClass={(f) => (f.access.off ? "row-disabled" : "")}
        footer={
          <div className="pager">
            <button className="btn btn-primary btn-sm" onClick={() => setEditing({ family: null })}>
              + Family
            </button>
            {shown.length > 0 && (
              <>
                <span className="muted small">
                  {current * pageSize + 1}–{Math.min(shown.length, (current + 1) * pageSize)} of {shown.length}
                </span>
                <label className="inline-field">
                  Rows
                  <select value={pageSize} onChange={(e) => refilter(setPageSize)(Number(e.target.value))}>
                    {[10, 25, 50].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  ‹ Previous
                </button>
                <span className="small">
                  Page {current + 1} of {pages}
                </span>
                <button className="btn btn-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                  Next ›
                </button>
              </>
            )}
          </div>
        }
        columns={[
          {
            label: "Parent",
            sortKey: "name",
            render: (f) => (
              <>
                <strong>{parentName(f)}</strong>
                {f.parent?.relationship && <span className="muted small"> ({f.parent.relationship})</span>}
                {f.parent?.phone && <span className="muted small"> · {f.parent.phone}</span>}
                {signInParents(f).map((person) => {
                  const email = lower(person.email);
                  const names = sortedTeams.filter((t) => f.teamIds.includes(t.team_id) && t.team_parent_emails?.includes(email)).map(teamLabel);
                  return names.length > 0 && (
                    <div key={email}>
                      <span className="pill team-parent-label">
                        {person !== f.parent && (person.name || email) + " · "}Team Parent · {names.join(", ")}
                        {(f.access.off || blocked.has(email)) && " (inactive)"}
                      </span>
                    </div>
                  );
                })}
                {(f.access.off || f.access_until) && <span className={f.access.off ? "pill pill-danger" : "pill"}>{f.access.label}</span>}
                {blocked.has((f.parent?.email || "").toLowerCase()) && <span className="pill pill-danger">Access disabled</span>}
              </>
            ),
          },
          { label: "Email", sortKey: "email", render: (f) => f.parent?.email || <span className="muted">No email: can't sign in</span> },
          {
            label: "Contacts",
            render: (f) =>
              (f.contacts || []).length
                ? f.contacts.map((c) =>
                    person(
                      c,
                      <span className="muted">
                        {c.notify ? " · notified" : ""}
                        {c.can_sign_in ? " · signs in" : ""}
                      </span>,
                    ),
                  )
                : "—",
          },
          {
            label: "Children",
            sortKey: "children",
            render: (f) =>
              f.kids.length
                ? f.kids.map((p) => (
                    <div key={p.player_id} className="small">
                      {childName(p)}
                      <span className="muted"> · {teamName(p.team_id) || "No team"}</span>
                    </div>
                  ))
                : "—",
          },
        ]}
        rowActions={(f) => (
          <>
            <button className="btn btn-sm" onClick={() => setEditing({ family: f })}>
              Edit
            </button>
            <IconButton
              icon="trash"
              label="Delete family"
              className="danger"
              onClick={() => {
                setDeleteError("");
                setDeleting(f);
              }}
            />
          </>
        )}
      />
      {editing && <FamilyModal club={club} family={editing.family} onSave={save} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmModal
          title="Delete this family?"
          message={`${parentName(deleting)}'s family, its contacts, and its sign-in will be removed. Players stay on their teams.`}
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
        />
      )}
    </>
  );
}

// Edit Access: everyone who can sign in. Staff are edited here; family come
// from club data (Players, Edit Teams). Anyone's access can be disabled
// and re-enabled without losing roles or links.
export function StaffSection({ club, setClub, myEmail }) {
  const { site, staff, teams, players = [], families = [], blocks = [] } = club;
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [disabling, setDisabling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [viewing, setViewing] = useState(null); // { kind: "player", row }
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const teamName = (id) => teams.find((t) => t.team_id === id)?.name || "";
  const blocked = new Set(blocks.map((b) => b.email));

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
    rolesOf(m).forEach((r) => p.roles.add(r));
    teams.filter((t) => (t.coach_emails || []).includes(m.email)).forEach((t) => p.teamIds.add(t.team_id));
  }
  // Parents: each family's parent and the contacts who may sign in (Parents).
  const playerById = Object.fromEntries(players.map((pl) => [pl.player_id, pl]));
  for (const f of families) {
    const signIn = signInParents(f);
    const linked = familyPlayers(f)
      .map((id) => playerById[id])
      .filter(Boolean);
    const kids = [...new Set(linked.map(childName))];
    const teamIds = linked.map((pl) => pl.team_id).filter(Boolean);
    const access = familyAccess(f, familyToday(site));
    for (const x of signIn) {
      const p = person(x.email);
      p.name ||= x.name || "";
      p.roles.add("parent");
      teamIds.forEach((id) => p.teamIds.add(id));
      if (kids.length) p.notes.push(`Family of ${kids.join(", ")}`);
      if (access.off) p.notes.push(`Family ${access.label.toLowerCase()}`);
    }
  }
  for (const pl of players) {
    const child = [pl.first_name, pl.last_name].filter(Boolean).join(" ") || "a player";
    if (pl.email) {
      const p = person(pl.email);
      p.name ||= child;
      p.roles.add("player");
      p.teamIds.add(pl.team_id);
      if (needsApproval(pl) && pl.sign_in_allowed !== true) p.notes.push("Under 13: needs a parent's OK to sign in");
    }
  }
  const eligible = activeTeamParents(club);
  for (const team of teams) {
    for (const email of team.team_parent_emails || []) {
      if (eligible.get(team.team_id)?.has(email)) people.get(email)?.notes.push("Team parent for " + teamLabel(team));
    }
  }

  const rows = [...people.values()].map((p) => ({
    ...(p.member || {}),
    email: p.email,
    name: p.name,
    allRoles: ALL_ROLES.filter((r) => p.roles.has(r)),
    teamIds: [...p.teamIds].filter(Boolean),
    notes: p.notes,
    isStaff: !!p.member,
    accessDisabled: blocked.has(p.email) || p.member?.disabled === true,
  }));
  const words = search.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!words || `${r.name} ${r.email}`.toLowerCase().includes(words)) &&
      (!roleFilter || r.allRoles.includes(roleFilter)) &&
      (!teamFilter || (teamFilter === "none" ? r.teamIds.length === 0 : r.teamIds.includes(teamFilter))),
  );
  // Sorted by the chosen header (empty values last either way), then by
  // name, then paged.
  const sortValue = {
    name: (r) => (r.name || r.email).toLowerCase(),
    roles: (r) =>
      r.allRoles
        .map((role) => WORKSPACES[role].label)
        .join(", ")
        .toLowerCase(),
    teams: (r) => r.teamIds.map(teamName).filter(Boolean).sort().join(", ").toLowerCase(),
    details: (r) => [r.accessDisabled ? "access disabled" : "", ...r.notes].join(" ").trim().toLowerCase(),
  }[sort.key];
  const byName = (a, b) => (a.name || a.email).localeCompare(b.name || b.email);
  shown.sort((a, b) => {
    const [x, y] = [sortValue(a), sortValue(b)];
    if (!x !== !y) return x ? -1 : 1;
    return (sort.dir === "asc" ? x.localeCompare(y) : y.localeCompare(x)) || byName(a, b);
  });
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages - 1);
  const pageRows = shown.slice(current * pageSize, (current + 1) * pageSize);
  // A new search, filter, or sort starts again at the first page.
  const refilter = (set) => (value) => {
    set(value);
    setPage(0);
  };

  // Everyone but yourself can be disabled, and re-enabled.
  const accessButton = (r) =>
    r.email === myEmail ? null : r.accessDisabled ? (
      <button className="btn btn-sm" disabled={busy} onClick={() => setAccess(r, false)}>
        Enable access
      </button>
    ) : (
      <button
        className="btn btn-sm"
        onClick={() => {
          setAccessError("");
          setDisabling(r);
        }}
      >
        Disable access
      </button>
    );

  async function setAccess(row, disabled) {
    setBusy(true);
    setAccessError("");
    try {
      const result = await api.setAccess(site.site_id, row.email, disabled);
      setClub((c) => ({
        ...c,
        blocks: disabled ? [...(c.blocks || []).filter((b) => b.email !== row.email), { email: row.email }] : (c.blocks || []).filter((b) => b.email !== row.email),
        staff: result.staff ? replaceIn(c.staff, "email", result.staff) : c.staff,
      }));
      setDisabling(null);
    } catch (e) {
      setAccessError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <RecordSection
        title="Access"
        intro="Everyone who can sign in to this club. Staff get roles here: Admins manage everything; Web Builders do pages, design, and publishing; Content Editors do the schedule, events, and news; Coaches manage their own teams. Parents come from Parents (each family's parent and the contacts who can sign in), players from Players (player emails), and team parent flags from Edit Teams. Disabling access blocks someone from this club only (not their account or other clubs) and keeps their roles and links, so you can turn it back on."
        toolbar={
          <>
            <input
              className="access-search"
              type="search"
              value={search}
              placeholder="Search by name or email"
              aria-label="Search by name or email"
              onChange={(e) => refilter(setSearch)(e.target.value)}
            />
            <label className="inline-field">
              Role
              <select value={roleFilter} onChange={(e) => refilter(setRoleFilter)(e.target.value)}>
                <option value="">All roles</option>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {WORKSPACES[r].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-field">
              Team
              <select value={teamFilter} onChange={(e) => refilter(setTeamFilter)(e.target.value)}>
                <option value="">All teams</option>
                {sortedTeams.map((t) => (
                  <option key={t.team_id} value={t.team_id}>
                    {teamLabel(t)}
                  </option>
                ))}
                <option value="none">No team</option>
              </select>
            </label>
            <span className="muted small">{shown.length === rows.length ? `${rows.length} people` : `${shown.length} of ${rows.length} people`}</span>
          </>
        }
        items={pageRows}
        sort={sort}
        onSort={(key) => {
          setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }));
          setPage(0);
        }}
        footer={
          shown.length > 0 && (
            <div className="pager">
              <span className="muted small">
                {current * pageSize + 1}–{Math.min(shown.length, (current + 1) * pageSize)} of {shown.length}
              </span>
              <label className="inline-field">
                Rows
                <select value={pageSize} onChange={(e) => refilter(setPageSize)(Number(e.target.value))}>
                  {[10, 25, 50].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                ‹ Previous
              </button>
              <span className="small">
                Page {current + 1} of {pages}
              </span>
              <button className="btn btn-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                Next ›
              </button>
            </div>
          )
        }
        rowKey={(r) => r.email}
        buttonClass="btn btn-sm"
        rowClass={(r) => (r.accessDisabled ? "row-disabled" : "")}
        columns={[
          {
            label: "Person",
            sortKey: "name",
            render: (r) => (
              <>
                <strong>{r.name || r.email}</strong>
                {r.name && <div className="muted small">{r.email}</div>}
                {r.email === myEmail && <span className="pill">You</span>}
                {r.accessDisabled && <span className="pill pill-danger">Access disabled</span>}
              </>
            ),
          },
          {
            label: "Roles",
            sortKey: "roles",
            render: (r) => (
              <>
                {r.allRoles.map((role) => WORKSPACES[role].label).join(", ") || "—"}
                {r.title && <div className="muted small">{r.title}</div>}
              </>
            ),
          },
          { label: "Teams", sortKey: "teams", render: (r) => r.teamIds.map(teamName).filter(Boolean).join(", ") || "—" },
          {
            label: "Details",
            sortKey: "details",
            render: (r) => (
              <>
                {r.notes.map((n) => (
                  <div key={n} className="small">
                    {n}
                  </div>
                ))}
                {r.isStaff && <div className="muted small">{r.show_on_site ? "Shown on the website" : "Not on the website"}</div>}
              </>
            ),
          },
        ]}
        rowActions={(r) => (
          <>
            {r.allRoles.includes("parent") && (
              <a className="btn btn-sm" href={workspaceHref(site.site_id, "admin", "parents")}>
                Family
              </a>
            )}
            {r.allRoles.includes("player") && !r.allRoles.includes("parent") && !r.isStaff && (
              <button className="btn btn-sm" onClick={() => setViewing({ kind: "player", row: r })}>
                View
              </button>
            )}
            {accessButton(r)}
          </>
        )}
        fields={(member) => [
          member
            ? { name: "email", label: "Sign-in email", type: "text", readOnly: true, half: true }
            : { name: "email", label: "Sign-in email", type: "text", placeholder: "They sign in with this", half: true },
          { name: "name", label: "Name", type: "text", half: true },
          { name: "roles", label: "Roles", type: "checklist", options: ROLE_ORDER.map((r) => [r, `${WORKSPACES[r].label}: ${WORKSPACES[r].description}`]) },
          { name: "title", label: "Title on the website", type: "text", placeholder: "e.g. Head Coach, 14U" },
          { name: "show_on_site", label: "Website", type: "checkbox", text: "Show on the website (Contact blocks)", half: true },
          { name: "show_email", label: "Public email", type: "checkbox", text: "Show their email", half: true },
          { name: "phone", label: "Public phone", type: "text", placeholder: "Optional", half: true },
          // Cropped square when picked, as Staff and Contact blocks show it.
          { name: "photo", label: "Photo", type: "image", crop: 1 },
          { name: "bio", label: "Profile", type: "textarea", rows: 3, placeholder: "Background, experience, what they love about the game" },
        ]}
        newRecord={{ email: "", name: "", roles: ["coach"], show_on_site: false, title: "", photo: "", bio: "", phone: "", show_email: false }}
        addLabel="Staff member"
        emptyText={rows.length ? "No one matches." : "No one yet."}
        canEdit={(r) => r.isStaff}
        canDelete={() => false}
        onSave={async (values, member) => {
          const { name, show_on_site, title, photo, bio, phone, show_email } = values;
          // Older rows have a single `role`; the form edits `roles`.
          const roles = values.roles || rolesOf(values);
          const profile = { name, roles, show_on_site: show_on_site === true, title, photo, bio, phone, show_email: show_email === true };
          const saved = member
            ? await api.updateStaff(site.site_id, member.email, profile)
            : await api.addStaff(site.site_id, { email: values.email, ...profile });
          setClub((c) => ({
            ...c,
            staff: replaceIn(c.staff, "email", saved),
            // Losing the Coach role unassigns someone from their teams.
            teams: rolesOf(saved).includes("coach")
              ? c.teams
              : c.teams.map((t) => ({ ...t, coach_emails: (t.coach_emails || []).filter((e) => e !== saved.email) })),
          }));
          // Dropping your own Admin role takes effect immediately: back home.
          if (member?.email === myEmail && !rolesOf(saved).includes("admin")) window.location.hash = "#/";
        }}
      />
      {accessError && !disabling && <p className="error-text">{accessError}</p>}
      {viewing?.kind === "player" && <PlayerInfoModal club={club} email={viewing.row.email} onClose={() => setViewing(null)} />}
      {disabling && (
        <ConfirmModal
          title={`Disable access for ${disabling.name || disabling.email}?`}
          message={`They won't be able to open ${site.name}${disabling.isStaff ? " or appear on its website" : ""}. Their account and any other clubs aren't affected. Their roles here (${disabling.allRoles.map((r) => WORKSPACES[r].label).join(", ")}) and links stay, so you can enable access again later.`}
          confirmLabel="Disable access"
          busy={busy}
          error={accessError}
          onConfirm={() => setAccess(disabling, true)}
          onClose={() => setDisabling(null)}
        />
      )}
    </>
  );
}

// Local dates as YYYY-MM-DD, `days` from today.
function offsetIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

export function todayIso() {
  return offsetIso(0);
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

function NewsList({ club, setClub }) {
  const { site, news } = club;
  const today = todayIso();
  const sorted = [...news].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const when = (p) => (p.end_date ? dateRange(p.date, p.end_date) : formatDate(p.date));

  return (
    <RecordSection
      title="News"
      intro="Stories for the club's site, shown by News & Events blocks (with upcoming events from Events). They appear and expire on their dates, and the live site updates automatically."
      items={sorted}
      rowKey={(p) => p.post_id}
      columns={[
        { label: "Title", render: (p) => <strong>{p.title}</strong> },
        { label: "Dates", render: when },
        { label: "On the site", render: (p) => postStatus(p, today) },
      ]}
      fields={() => [
        { name: "title", label: "Headline", type: "text" },
        { name: "date", label: "Goes up", type: "date", half: true },
        { name: "end_date", label: "Comes down (optional)", type: "date", half: true },
        { name: "image", label: "Photo", type: "image" },
        { name: "body", label: "Story", type: "textarea", rows: 6, placeholder: "Leave a blank line between paragraphs" },
        {
          name: "album_id",
          label: "Photo album",
          type: "select",
          options: albumOptions(club.albums),
          hint: "Adds a Photos link to the story on the site. Make albums under Photos.",
        },
      ]}
      newRecord={{ title: "", date: today, end_date: "", image: "", body: "", album_id: "" }}
      addLabel="Story"
      emptyText="No news yet."
      deleteMessage={(p) => `“${p.title}” will be deleted and removed from the live site.`}
      onSave={async (values, post) => {
        const { title, date, end_date, image, body, album_id = "" } = values;
        const fields = { title, date, end_date, image, body, album_id };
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

export function gameMatchup(g) {
  if (g.kind === "practice") return "Practice";
  if (g.kind === "event") return g.title || "Event";
  return `${g.home_away === "away" ? "at" : "vs"} ${g.opponent}`;
}

export function gameResult(g) {
  if (g.kind !== "game" || !g.our_score || !g.opponent_score) return "—";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  return `${us > them ? "W" : us < them ? "L" : "T"} ${us}–${them}`;
}

// Shared by Games and Events: the teams, which ones the user may schedule
// (the Lambda enforces it), and saving/deleting rows.
function useScheduleData({ club, setClub, isAdmin, myEmail }) {
  const { site, teams } = club;
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const myTeams = isAdmin ? sortedTeams : sortedTeams.filter((t) => (t.coach_emails || []).includes(myEmail));
  const myTeamIds = new Set(myTeams.map((t) => t.team_id));
  const locations = club.locations || [];
  const sortedLocations = [...locations].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return {
    sortedTeams,
    myTeams,
    myTeamIds,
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
      Team
      <select value={value} onChange={(e) => onChange(e.target.value)}>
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

// Click-to-cycle toggles in the games grid.
const KIND_TOGGLE = {
  game: { icon: "trophy", label: "Game (click for practice)", next: "practice" },
  practice: { icon: "timer", label: "Practice (click for game)", next: "game" },
};
const HOME_AWAY_TOGGLE = {
  home: { icon: "home", label: "Home: vs (click for away)", next: "away" },
  away: { icon: "car", label: "Away: at (click for neutral site)", next: "neutral" },
  neutral: { icon: "pin", label: "Neutral site: vs (click for home)", next: "home" },
};

const GAME_FIELDS = ["kind", "team_id", "date", "time", "end_time", "location_id", "opponent", "tags", "home_away", "title", "location", "address", "our_score", "opponent_score", "notes", "album_id"];

function pickGame(values) {
  return Object.fromEntries(GAME_FIELDS.map((f) => [f, values[f] ?? (f === "tags" ? [] : "")]));
}

function sameGame(a, b) {
  return JSON.stringify(pickGame(a)) === JSON.stringify(pickGame(b));
}

// Only fields that differ from `original`, so a stale copy can't overwrite
// the rest. New rows send everything.
function changedFields(values, original, pick) {
  const next = pick(values);
  if (!original) return next;
  const before = pick(original);
  return Object.fromEntries(Object.entries(next).filter(([f, v]) => JSON.stringify(v) !== JSON.stringify(before[f])));
}

// "18:00" -> "6:00 PM" (the renderers' clock()); older free text as-is.
function clockLabel(value) {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value || "");
  if (!m) return value || "";
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? "AM" : "PM"}`;
}

export function timeRange(g) {
  const start = clockLabel(g.time);
  const end = g.kind !== "game" ? clockLabel(g.end_time) : "";
  return start && end ? `${start} – ${end}` : start;
}

// Game tags: chips with ×; Enter or comma adds; suggestions are the club's
// tags. Enter in an empty box falls through to `onKeyDown` (saves the row).
function TagInput({ value, onChange, suggestions, onKeyDown, listId }) {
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
        placeholder={tags.length ? "" : "Add tag"}
        aria-label="Add a tag"
        onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
        onBlur={() => text.trim() && add(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && text.trim()) {
            e.preventDefault();
            add(text);
          } else if (e.key === "Backspace" && !text && tags.length) {
            onChange(tags.slice(0, -1));
          } else {
            onKeyDown?.(e);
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

// Games and practices as an editable grid (Save, Enter, or Save all). Teams a
// coach doesn't coach are read-only (the Lambda enforces it).
function GamesGrid(props) {
  const { club, isAdmin } = props;
  const { sortedTeams, myTeams, myTeamIds, teamName, save, remove, sortedLocations, venueLabel } = useScheduleData(props);
  const [teamFilter, setTeamFilter] = useState("");
  const [drafts, setDrafts] = useState({}); // game_id -> edited values
  const [newRows, setNewRows] = useState([]); // [{ key, values }]
  const [errors, setErrors] = useState({}); // row key -> message
  const [saving, setSaving] = useState({}); // row key -> true
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [albumRow, setAlbumRow] = useState(null); // row key whose album is being picked
  const today = todayIso();
  const albumTitle = (id) => (club.albums || []).find((a) => a.album_id === id)?.title;

  // Every tag used in the club, for suggestions.
  const allTags = [...new Set(club.schedule.flatMap((g) => g.tags || []))].sort();
  const games = club.schedule
    .filter((g) => g.kind !== "event" && (!teamFilter || g.team_id === teamFilter))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const rows = [
    ...games.map((g) => ({ key: g.game_id, game: g, values: drafts[g.game_id] || g })),
    ...newRows.map((r) => ({ key: r.key, game: null, values: r.values })),
  ];
  const dirty = (row) => !row.game || (drafts[row.key] && !sameGame(drafts[row.key], row.game));
  const dirtyRows = rows.filter(dirty);
  const editable = (row) => !row.game || isAdmin || myTeamIds.has(row.game.team_id);

  function setValues(row, patch) {
    const values = { ...row.values, ...patch };
    if (row.game) setDrafts((d) => ({ ...d, [row.key]: values }));
    else setNewRows((all) => all.map((r) => (r.key === row.key ? { ...r, values } : r)));
  }

  function undo(row) {
    if (row.game) setDrafts(({ [row.key]: _, ...rest }) => rest);
    else setNewRows((all) => all.filter((r) => r.key !== row.key));
    setErrors(({ [row.key]: _, ...rest }) => rest);
  }

  function addRow() {
    // Repeat the last new row's team, type, time, and place: entering a
    // season usually means several similar rows in a row.
    const last = newRows[newRows.length - 1]?.values;
    const values = {
      kind: last?.kind || "game",
      team_id: last?.team_id || (teamFilter && myTeamIds.has(teamFilter) ? teamFilter : myTeams[0]?.team_id || ""),
      date: last?.date || today,
      time: last?.time || "",
      end_time: last?.end_time || "",
      opponent: "",
      home_away: last?.home_away || "home",
      title: "",
      tags: [],
      location_id: last?.location_id || "",
      location: "",
      address: "",
      our_score: "",
      opponent_score: "",
      notes: "",
      album_id: "",
    };
    setNewRows((all) => [...all, { key: `new-${crypto.randomUUID()}`, values }]);
  }

  async function saveRow(row) {
    setSaving((s) => ({ ...s, [row.key]: true }));
    setErrors(({ [row.key]: _, ...rest }) => rest);
    try {
      await save(changedFields(row.values, row.game, pickGame), row.game);
      undo(row);
      return true;
    } catch (e) {
      setErrors((all) => ({ ...all, [row.key]: e.message }));
      return false;
    } finally {
      setSaving(({ [row.key]: _, ...rest }) => rest);
    }
  }

  async function saveAll() {
    for (const row of dirtyRows) await saveRow(row);
  }

  function cell(row, field, input) {
    return editable(row) ? input : <span>{field}</span>;
  }

  function rowView(row) {
    const v = row.values;
    const isPractice = v.kind === "practice";
    const onKeyDown = (e) => {
      if (e.key === "Enter" && dirty(row)) {
        e.preventDefault();
        saveRow(row);
      }
    };
    const text = (field, placeholder, extra = {}) => (
      <input
        className="grid-input"
        value={v[field] || ""}
        placeholder={placeholder}
        onChange={(e) => setValues(row, { [field]: e.target.value })}
        onKeyDown={onKeyDown}
        {...extra}
      />
    );
    const teamOptions = myTeams.some((t) => t.team_id === v.team_id) ? myTeams : [...myTeams, { team_id: v.team_id, name: teamName(v.team_id) }];
    return (
      <tr key={row.key} className={[dirty(row) ? "dirty" : "", errors[row.key] ? "has-error" : ""].join(" ")}>
        <td>
          {cell(
            row,
            formatDate(v.date),
            <input className="grid-input" type="date" value={v.date || ""} onChange={(e) => setValues(row, { date: e.target.value })} onKeyDown={onKeyDown} />
          )}
          {row.game && v.date < today && !dirty(row) && <span className="pill">Past</span>}
        </td>
        <td className="grid-time">
          {isPractice
            ? cell(
                row,
                timeRange(v),
                <>
                  {text("time", "", { type: "time", "aria-label": "Start time" })}
                  <span>–</span>
                  {text("end_time", "", { type: "time", "aria-label": "End time" })}
                </>
              )
            : cell(row, clockLabel(v.time), text("time", "", { type: "time", "aria-label": "Start time" }))}
        </td>
        <td>
          {cell(
            row,
            teamName(v.team_id),
            <select className="grid-input" value={v.team_id} onChange={(e) => setValues(row, { team_id: e.target.value })}>
              {!v.team_id && <option value="">Team…</option>}
              {teamOptions.map((t) => (
                <option key={t.team_id} value={t.team_id}>
                  {teamLabel(t)}
                </option>
              ))}
            </select>
          )}
        </td>
        <td className="grid-icon-cell">
          {(() => {
            const toggle = KIND_TOGGLE[v.kind] || KIND_TOGGLE.game;
            return editable(row) ? (
              <IconButton icon={toggle.icon} label={toggle.label} className="toggle" onClick={() => setValues(row, { kind: toggle.next })} />
            ) : (
              <IconLabel className="grid-icon" icon={toggle.icon} label={isPractice ? "Practice" : "Game"} />
            );
          })()}
        </td>
        <td className="grid-matchup">
          {isPractice ? (
            <span className="muted">Practice</span>
          ) : (
            cell(
              row,
              gameMatchup(v),
              <>
                {(() => {
                  const toggle = HOME_AWAY_TOGGLE[v.home_away] || HOME_AWAY_TOGGLE.home;
                  return (
                    <IconButton
                      icon={toggle.icon}
                      label={toggle.label}
                      className="toggle"
                      onClick={() => setValues(row, { home_away: toggle.next })}
                    />
                  );
                })()}
                {text("opponent", "Opponent")}
              </>
            )
          )}
        </td>
        <td>
          {cell(
            row,
            venueLabel(v),
            <select
              className="grid-input"
              value={v.location_id || ""}
              aria-label="Location"
              onChange={(e) => setValues(row, { location_id: e.target.value })}
            >
              {/* Rows from before saved locations keep their old text until a
                  venue is picked. */}
              <option value="">{v.location || (!isPractice && v.home_away !== "away" && v.home_away !== "neutral" ? "Home" : "—")}</option>
              {sortedLocations.map((l) => (
                <option key={l.location_id} value={l.location_id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
        </td>
        <td>
          {isPractice ? (
            <span className="muted">—</span>
          ) : (
            cell(
              row,
              (v.tags?.length ? v.tags : v.title ? [v.title] : []).join(", "),
              <TagInput
                value={v.tags?.length ? v.tags : v.title ? [v.title] : []}
                onChange={(tags) => setValues(row, { tags, title: "" })}
                suggestions={allTags}
                onKeyDown={onKeyDown}
                listId="game-tags"
              />
            )
          )}
        </td>
        <td>{cell(row, v.notes, text("notes", isPractice ? "e.g. Bring both jerseys" : "e.g. Wear white"))}</td>
        <td className="grid-score">
          {isPractice ? (
            <span className="muted">—</span>
          ) : (
            cell(
              row,
              gameResult(v),
              <>
                {text("our_score", "Us", { inputMode: "numeric", "aria-label": "Our score" })}
                <span>–</span>
                {text("opponent_score", "Them", { inputMode: "numeric", "aria-label": "Their score" })}
              </>
            )
          )}
        </td>
        <td className="row-actions">
          {editable(row) && (
            <>
              {!isPractice && (
                <IconButton
                  icon="image"
                  label={v.album_id ? `Photo album: ${albumTitle(v.album_id) || "?"}` : "Link a photo album"}
                  className={v.album_id ? "album-link linked" : "album-link"}
                  onClick={() => setAlbumRow(row.key)}
                />
              )}
              {dirty(row) ? (
                <>
                  <IconButton
                    icon="check"
                    label={saving[row.key] ? "Saving…" : "Save"}
                    className="primary"
                    disabled={saving[row.key]}
                    onClick={() => saveRow(row)}
                  />
                  <IconButton
                    icon={row.game ? "undo" : "x"}
                    label={row.game ? "Undo changes" : "Remove row"}
                    disabled={saving[row.key]}
                    onClick={() => undo(row)}
                  />
                </>
              ) : (
                <IconButton
                  icon="trash"
                  label="Delete"
                  className="danger"
                  onClick={() => {
                    setDeleteError("");
                    setDeleting(row.game);
                  }}
                />
              )}
            </>
          )}
          {errors[row.key] && <div className="error-text small grid-error">{errors[row.key]}</div>}
        </td>
      </tr>
    );
  }

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Schedule</h1>
          <p className="muted">
            {isAdmin
              ? "Games and practices for every team. Edit right in the table, then Save (or press Enter). Coaches can add and score their own teams' games."
              : "Games and practices for the teams you coach. Edit right in the table, then Save (or press Enter)."}
          </p>
        </div>
        <div className="heading-actions">
          {dirtyRows.length > 1 && (
            <button className="btn btn-primary" onClick={saveAll}>
              Save all ({dirtyRows.length})
            </button>
          )}
          {myTeams.length > 0 && (
            <button className="btn" onClick={addRow}>
              + Add row
            </button>
          )}
        </div>
      </div>

      <div className="record-toolbar">
        <TeamFilter teams={sortedTeams} value={teamFilter} onChange={setTeamFilter} />
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          <p>{myTeams.length ? "No games yet. Add a row to start." : isAdmin ? "Add a team on the Teams tab first." : "You aren't coaching any teams yet."}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="record-table games-grid">
            {/* Fixed widths for everything but Notes, which takes the rest. */}
            <colgroup>
              <col className="col-date" />
              <col className="col-time" />
              <col className="col-team" />
              <col className="col-type" />
              <col className="col-opponent" />
              <col className="col-location" />
              <col className="col-label" />
              <col />
              <col className="col-score" />
              <col className="col-actions" />
            </colgroup>
            <thead>
              <tr>
                <th>Date</th>
                <th>Time</th>
                <th>Team</th>
                <th aria-label="Type" />
                <th>Opponent</th>
                <th>Location</th>
                <th>Tags</th>
                <th>Notes</th>
                <th>Score</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>{rows.map(rowView)}</tbody>
          </table>
        </div>
      )}

      {albumRow &&
        (() => {
          const row = rows.find((r) => r.key === albumRow);
          if (!row) return null;
          return (
            <Modal title="Photo album" onClose={() => setAlbumRow(null)}>
              <p className="muted">
                The game shows a Photos link to this album on the site. Choose, then save the row. Make albums under Photos.
              </p>
              <select
                autoFocus
                value={row.values.album_id || ""}
                onChange={(e) => {
                  setValues(row, { album_id: e.target.value });
                  setAlbumRow(null);
                }}
              >
                {albumOptions(club.albums).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Modal>
          );
        })()}

      {deleting && (
        <ConfirmModal
          title="Delete from the schedule?"
          message={`${gameMatchup(deleting)} on ${formatDate(deleting.date)} will be removed.`}
          error={deleteError}
          onConfirm={async () => {
            try {
              await remove(deleting);
              setDeleting(null);
            } catch (e) {
              setDeleteError(e.message);
            }
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function EventsList(props) {
  const { club, isAdmin } = props;
  const { sortedTeams, myTeams, myTeamIds, teamName, save, remove, sortedLocations, venueLabel } = useScheduleData(props);
  const [teamFilter, setTeamFilter] = useState("");
  const today = todayIso();
  // A team's view includes the club-wide events, as on the site.
  const sorted = club.schedule
    .filter((g) => g.kind === "event" && (!teamFilter || g.team_id === teamFilter || !g.team_id))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const teamOptions = [...(isAdmin ? [["", "All teams"]] : []), ...myTeams.map((t) => [t.team_id, teamLabel(t)])];
  const mayChange = (g) => isAdmin || (g.team_id && myTeamIds.has(g.team_id));

  return (
    <RecordSection
      title="Events"
      intro="Tryouts, clinics, picture day, fundraisers: anything that isn't a game. An event can be for every team or just one, and shows on Schedule blocks and in the upcoming events of News & Events blocks."
      toolbar={<TeamFilter teams={sortedTeams} value={teamFilter} onChange={setTeamFilter} />}
      items={sorted}
      rowKey={(g) => g.game_id}
      columns={[
        {
          label: "Date",
          render: (g) => (
            <>
              <strong>{g.end_date && g.end_date !== g.date ? dateRange(g.date, g.end_date) : formatDate(g.date)}</strong>
              {g.time && <div className="muted small">{timeRange(g)}</div>}
              {(g.end_date || g.date) < today && <span className="pill">Past</span>}
            </>
          ),
        },
        { label: "Event", render: (g) => <strong>{g.title}</strong> },
        { label: "For", render: (g) => teamName(g.team_id) },
        { label: "Location", render: venueLabel },
      ]}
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
        details: "",
        link: "",
      }}
      addLabel="Event"
      emptyText="No events yet."
      canAdd={isAdmin || myTeams.length > 0}
      canEdit={mayChange}
      canDelete={mayChange}
      deleteMessage={(g) => `“${g.title}” will be removed from the schedule.`}
      onSave={async (values, game) => {
        const { team_id, title, date, end_date, time, end_time, location_id, album_id = "", details, link } = values;
        await save({ kind: "event", team_id, title, date, end_date, time, end_time, location_id, album_id, details, link }, game);
      }}
      onDelete={remove}
    />
  );
}

// Schedule, Events, News, Photos, and Locations, a button each. Coaches get
// Schedule and Events for their teams.
function LocationsList({ club, setClub }) {
  const { site, locations, schedule } = club;
  const sorted = [...locations].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const uses = (id) => schedule.filter((g) => g.location_id === id).length;
  return (
    <RecordSection
      title="Locations"
      intro="Your gyms, fields, and other venues. Games, practices, and events pick one instead of retyping it, and renaming a venue updates everything that uses it."
      items={sorted}
      rowKey={(l) => l.location_id}
      columns={[
        { label: "Name", render: (l) => <strong>{l.name}</strong> },
        { label: "Address", render: (l) => l.address || "—" },
        { label: "Used by", render: (l) => uses(l.location_id) || "—" },
      ]}
      fields={() => [
        { name: "name", label: "Name", type: "text", placeholder: "e.g. Main Gym", half: true },
        { name: "address", label: "Address", type: "text", placeholder: "Adds a map link on the site", half: true },
      ]}
      newRecord={{ name: "", address: "" }}
      addLabel="Location"
      emptyText="No locations yet. Add your home gym first."
      deleteMessage={(l) =>
        uses(l.location_id)
          ? `“${l.name}” is used by ${uses(l.location_id)} scheduled item(s). Change those first.`
          : `“${l.name}” will be deleted.`
      }
      onSave={async (values, location) => {
        const fields = { name: values.name, address: values.address };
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

function AlbumsList({ club, setClub }) {
  const { site, albums = [], news, schedule } = club;
  const sorted = [...albums].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const links = (id) => [...news, ...schedule].filter((row) => row.album_id === id).length;
  return (
    <RecordSection
      title="Photos"
      intro="Photo and video albums. Each album gets its own page on the site, a Photo albums block lists them, and news stories, games, and events can link to one. The live site updates automatically."
      items={sorted}
      rowKey={(a) => a.album_id}
      columns={[
        {
          label: "Album",
          render: (a) => (
            <span className="album-cell">
              {(() => {
                const cover = (a.photos || []).map((p) => p.preview || (p.type !== "video" ? p.src : "")).find(Boolean);
                return cover ? <img src={cover} alt="" className="album-thumb" /> : <span className="album-thumb empty" />;
              })()}
              <strong>{a.title}</strong>
            </span>
          ),
        },
        { label: "Date", render: (a) => (a.date ? formatDate(a.date) : "—") },
        { label: "Photos", render: (a) => a.photos?.length || "—" },
        { label: "Linked from", render: (a) => links(a.album_id) || "—" },
      ]}
      fields={() => [
        { name: "title", label: "Title", type: "text", placeholder: "e.g. Opening Night vs Valley Hawks", half: true },
        { name: "date", label: "Date", type: "date", half: true },
        { name: "description", label: "Description", type: "textarea", rows: 2, placeholder: "Optional" },
        { name: "photos", label: "Photos", type: "photos", max: 200 },
      ]}
      newRecord={{ title: "", date: todayIso(), description: "", photos: [] }}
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
      }}
      onDelete={async (album) => {
        await api.deleteAlbum(site.site_id, album.album_id);
        setClub((c) => ({ ...c, albums: c.albums.filter((a) => a.album_id !== album.album_id) }));
      }}
    />
  );
}

// Tiers until a club names its own.
const DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];

function SponsorTiers({ club, setClub }) {
  const saved = club.sponsor_tiers || DEFAULT_SPONSOR_TIERS;
  const [tiers, setTiers] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = JSON.stringify(tiers) !== JSON.stringify(saved);
  const move = (i, d) => {
    const next = [...tiers];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setTiers(next);
  };

  async function save() {
    setBusy(true);
    setError("");
    try {
      const { sponsor_tiers } = await api.setSponsorTiers(club.site.site_id, tiers);
      setTiers(sponsor_tiers);
      setClub((c) => ({ ...c, sponsor_tiers }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sponsor-tiers">
      <h3>Levels</h3>
      <p className="muted small">Sponsors blocks list sponsors by these levels, top first. Rename, reorder, add, or remove them.</p>
      <ol>
        {tiers.map((tier, i) => (
          <li key={i}>
            <input value={tier} maxLength={60} aria-label={`Level ${i + 1}`} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? e.target.value : t)))} />
            <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button className="icon-btn" title="Move down" disabled={i === tiers.length - 1} onClick={() => move(i, 1)}>
              ↓
            </button>
            <button className="icon-btn" title="Remove" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
              ×
            </button>
          </li>
        ))}
      </ol>
      <div className="sponsor-tiers-actions">
        <button className="btn btn-sm" disabled={tiers.length >= 10} onClick={() => setTiers([...tiers, ""])}>
          + Level
        </button>
        <button className="btn btn-sm btn-primary" disabled={busy || !changed} onClick={save}>
          {busy ? "Saving…" : "Save levels"}
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

// The Sponsors action: a searchable table by tier then order; click to edit,
// drag ☰ to reorder within a tier.
export function SponsorsSection({ club, setClub }) {
  const tiers = club.sponsor_tiers || DEFAULT_SPONSOR_TIERS;
  const [query, setQuery] = useState("");
  const rank = (s) => (tiers.includes(s.tier) ? tiers.indexOf(s.tier) : tiers.length);
  const sorted = [...(club.sponsors || [])].sort(
    (a, b) => rank(a) - rank(b) || (a.order || 0) - (b.order || 0) || (a.name || "").localeCompare(b.name || "")
  );
  const q = query.trim().toLowerCase();
  const shown = q ? sorted.filter((s) => [s.name, s.kind, s.tier, s.website].some((v) => (v || "").toLowerCase().includes(q))) : sorted;
  const siteId = club.site.site_id;
  const save = async (sponsor, body) => {
    const saved = await api.updateSponsor(siteId, sponsor.sponsor_id, body);
    setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
  };

  // Dropped on `target`: takes its place. Only the moved sponsor's order
  // changes (between its neighbours), unless they're too close and the tier
  // is renumbered.
  async function move(dragged, target) {
    const tier = sorted.filter((s) => rank(s) === rank(dragged) && s !== dragged);
    const at = tier.indexOf(target) + (sorted.indexOf(dragged) < sorted.indexOf(target) ? 1 : 0);
    const before = tier[at - 1]?.order;
    const after = tier[at]?.order;
    let order;
    if (before === undefined && after === undefined) return;
    if (before === undefined) order = after - 1000;
    else if (after === undefined) order = before + 1000;
    else if (after - before >= 2) order = Math.floor((before + after) / 2);
    if (order !== undefined) return save(dragged, { order });
    const next = [...tier.slice(0, at), dragged, ...tier.slice(at)];
    for (const [i, s] of next.entries()) {
      if (s.order !== (i + 1) * 1000) await save(s, { order: (i + 1) * 1000 });
    }
  }

  return (
    <>
      <SponsorTiers key={JSON.stringify(tiers)} club={club} setClub={setClub} />
      <RecordSection
        title="Sponsors"
        intro="Businesses and families supporting the club, listed by level. Add a Sponsors block to a page to show them by level, or one at a time as a Spotlight; changes go live on their own."
        toolbar={
          <>
            <input type="search" className="access-search" placeholder="Search sponsors" aria-label="Search sponsors" value={query} onChange={(e) => setQuery(e.target.value)} />
            <span className="muted small">
              {q ? `${shown.length} of ${sorted.length}` : sorted.length} sponsor{sorted.length === 1 ? "" : "s"}
              {!q && sorted.length > 1 ? " · Drag ☰ to reorder within a level · click a row to edit" : ""}
            </span>
          </>
        }
        items={shown}
        rowKey={(s) => s.sponsor_id}
        rowOpens
        // Reordering is within a level, and not while a search hides rows.
        canMove={q ? () => false : (dragged, target) => rank(dragged) === rank(target)}
        onMove={q ? undefined : move}
        columns={[
          {
            label: "Sponsor",
            render: (s) => (
              <span className="sponsor-cell">
                {s.logo && <img src={s.logo} alt="" />}
                <strong>{s.name}</strong>
              </span>
            ),
          },
          {
            label: "Level",
            render: (s) => (tiers.includes(s.tier) ? <span className="tag">{s.tier}</span> : <span className="muted">{s.tier || "—"} (not a level)</span>),
          },
          { label: "Business", render: (s) => s.kind || <span className="muted">—</span> },
          {
            // When it shows on the website (start and end dates, either optional).
            label: "Dates",
            render: (s) => {
              const today = todayIso();
              const when =
                s.start_date && s.end_date
                  ? dateRange(s.start_date, s.end_date)
                  : s.start_date
                    ? `From ${formatDate(s.start_date)}`
                    : s.end_date
                      ? `Until ${formatDate(s.end_date)}`
                      : "Always";
              const status = sponsorActive(s, today) ? "" : s.end_date && s.end_date < today ? "Ended" : "Not started";
              return (
                <span>
                  {when}
                  {status && <span className="tag tag-stale"> {status}</span>}
                </span>
              );
            },
          },
          { label: "Website", render: (s) => (s.website ? <a href={s.website} target="_blank" rel="noreferrer">{s.website.replace(/^https?:\/\//, "")}</a> : "—") },
        ]}
        fields={(sponsor) => [
          { name: "name", label: "Sponsor name", type: "text", half: true },
          {
            name: "tier",
            label: "Level",
            type: "select",
            options: [...tiers.map((t) => [t, t]), ...(sponsor?.tier && !tiers.includes(sponsor.tier) ? [[sponsor.tier, `${sponsor.tier} (not a level)`]] : [])],
            half: true,
          },
          { name: "kind", label: "Business", type: "text", placeholder: "e.g. Orthodontics · Thousand Oaks" },
          { name: "website", label: "Website", type: "url", placeholder: "https://…" },
          { name: "start_date", label: "Start date", type: "date", half: true, hint: "Shows on the website from this day. Empty: right away." },
          { name: "end_date", label: "End date", type: "date", half: true, hint: "Last day it shows. Empty: until removed." },
          { name: "logo", label: "Logo", type: "image" },
        ]}
        newRecord={{ name: "", tier: tiers[0] || "", kind: "", website: "", start_date: "", end_date: "", logo: "" }}
        addLabel="Sponsor"
        emptyText="No sponsors yet. Add a sponsor and Sponsors blocks on the website show them."
        deleteMessage={(s) => `“${s.name}” will be removed from the website.`}
        onSave={async (values, sponsor) => {
          const { name, tier, kind, website, logo, start_date, end_date } = values;
          const body = { name, tier, kind, website, logo, start_date: start_date || "", end_date: end_date || "" };
          const saved = sponsor ? await api.updateSponsor(siteId, sponsor.sponsor_id, body) : await api.createSponsor(siteId, body);
          setClub((c) => ({ ...c, sponsors: replaceIn(c.sponsors || [], "sponsor_id", saved) }));
        }}
        onDelete={async (sponsor) => {
          await api.deleteSponsor(siteId, sponsor.sponsor_id);
          setClub((c) => ({ ...c, sponsors: c.sponsors.filter((s) => s.sponsor_id !== sponsor.sponsor_id) }));
        }}
      />
    </>
  );
}

export function ScheduleNewsSection(props) {
  const views = props.isAdmin
    ? [["games", "Schedule"], ["events", "Events"], ["news", "News"], ["photos", "Photos"], ["locations", "Locations"]]
    : [["games", "Schedule"], ["events", "Events"]];
  const [view, setView] = useState("games");
  return (
    <>
      <div className="section-switcher">
        <div className="segmented" role="tablist" aria-label="Schedule and news">
          {views.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={view === key} className={view === key ? "active" : ""} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* Kept mounted (hidden) so unsaved grid edits survive switching. */}
      <div hidden={view !== "games"}>
        <GamesGrid {...props} />
      </div>
      <div hidden={view !== "events"}>
        <EventsList {...props} />
      </div>
      {props.isAdmin && (
        <div hidden={view !== "news"}>
          <NewsList club={props.club} setClub={props.setClub} />
        </div>
      )}
      {props.isAdmin && (
        <div hidden={view !== "photos"}>
          <AlbumsList club={props.club} setClub={props.setClub} />
        </div>
      )}
      {props.isAdmin && (
        <div hidden={view !== "locations"}>
          <LocationsList club={props.club} setClub={props.setClub} />
        </div>
      )}
    </>
  );
}

const PLAYER_FIELDS = [
  "team_id",
  "number",
  "first_name",
  "last_name",
  "position",
  "grade",
  "height",
  "weight",
  "photo",
  "bio",
  "birth_date",
  "birth_date_public",
  "email",
  "phone",
  ];

const PLAYER_BLANKS = { birth_date_public: false };

function pickPlayer(values) {
  return Object.fromEntries(PLAYER_FIELDS.map((f) => [f, values[f] ?? PLAYER_BLANKS[f] ?? ""]));
}

function samePlayer(a, b) {
  return JSON.stringify(pickPlayer(a)) === JSON.stringify(pickPlayer(b));
}

function numberOrder(p) {
  return /^[0-9]{1,3}$/.test(p.number || "") ? Number(p.number) : 1000;
}

// One team's roster as an editable grid like Schedule; photo, bio, and
// private details behind "More". Coaches see every roster but edit, and get
// private details for, only theirs (the sites Lambda strips the rest).
export function PlayersSection({ club, setClub, isAdmin, myEmail }) {
  const { site, teams, players } = club;
  const sortedTeams = [...teams].sort((a, b) => (a.order || 0) - (b.order || 0));
  const myTeamIds = new Set(
    sortedTeams.filter((t) => isAdmin || (t.coach_emails || []).includes(myEmail)).map((t) => t.team_id)
  );
  const [picked, setTeamId] = useState("");
  // Default to the first team the user can edit (and recover if the picked
  // team is deleted).
  const teamId = sortedTeams.some((t) => t.team_id === picked)
    ? picked
    : sortedTeams.find((t) => myTeamIds.has(t.team_id))?.team_id || sortedTeams[0]?.team_id || "";
  const [drafts, setDrafts] = useState({});
  const [newRows, setNewRows] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState({});
  const [more, setMore] = useState(null); // { key, values }
  const [filesFor, setFilesFor] = useState(null); // a saved player
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  // Rows whose parents' phones and emails are showing (per row, this visit).
  const [contactsShown, setContactsShown] = useState(() => new Set());
  const toggleContacts = (key) =>
    setContactsShown((was) => {
      const next = new Set(was);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  const canEdit = myTeamIds.has(teamId);

  const roster = players
    .filter((p) => p.team_id === teamId)
    .sort((a, b) => numberOrder(a) - numberOrder(b) || (a.last_name || "").localeCompare(b.last_name || ""));
  const rows = [
    ...roster.map((p) => ({ key: p.player_id, player: p, values: drafts[p.player_id] || p })),
    ...newRows.filter((r) => r.values.team_id === teamId).map((r) => ({ key: r.key, player: null, values: r.values })),
  ];
  const dirty = (row) => !row.player || (drafts[row.key] && !samePlayer(drafts[row.key], row.player));
  const allDirty = [
    ...players.filter((p) => drafts[p.player_id] && !samePlayer(drafts[p.player_id], p)).map((p) => ({ key: p.player_id, player: p, values: drafts[p.player_id] })),
    ...newRows.map((r) => ({ key: r.key, player: null, values: r.values })),
  ];

  function setValues(row, patch) {
    const values = { ...row.values, ...patch };
    if (row.player) setDrafts((d) => ({ ...d, [row.key]: values }));
    else setNewRows((all) => all.map((r) => (r.key === row.key ? { ...r, values } : r)));
  }

  function undo(row) {
    if (row.player) setDrafts(({ [row.key]: _, ...rest }) => rest);
    else setNewRows((all) => all.filter((r) => r.key !== row.key));
    setErrors(({ [row.key]: _, ...rest }) => rest);
  }

  function addRow() {
    const values = { ...pickPlayer({}), team_id: teamId, };
    setNewRows((all) => [...all, { key: `new-${crypto.randomUUID()}`, values }]);
  }

  async function saveRow(row) {
    setSaving((s) => ({ ...s, [row.key]: true }));
    setErrors(({ [row.key]: _, ...rest }) => rest);
    try {
      const fields = changedFields(row.values, row.player, pickPlayer);
      const saved = row.player
        ? await api.updatePlayer(site.site_id, row.player.player_id, fields)
        : await api.createPlayer(site.site_id, fields);
      // Parents come from Families (the club GET adds them); keep them.
      setClub((c) => ({ ...c, players: replaceIn(c.players, "player_id", { ...saved, guardians: row.player?.guardians || [] }) }));
      undo(row);
    } catch (e) {
      setErrors((all) => ({ ...all, [row.key]: e.message }));
    } finally {
      setSaving(({ [row.key]: _, ...rest }) => rest);
    }
  }

  async function saveAll() {
    for (const row of allDirty) await saveRow(row);
  }

  function rowView(row) {
    const v = row.values;
    const onKeyDown = (e) => {
      if (e.key === "Enter" && dirty(row)) {
        e.preventDefault();
        saveRow(row);
      }
    };
    const input = (field, placeholder, extra = {}) =>
      canEdit ? (
        <input
          className="grid-input"
          value={v[field] || ""}
          placeholder={placeholder}
          onChange={(e) => setValues(row, { [field]: e.target.value })}
          onKeyDown={onKeyDown}
          {...extra}
        />
      ) : (
        <span>{v[field] || ""}</span>
      );
    const filled = v.photo || v.bio || v.birth_date || v.email || v.phone || (row.player?.guardians || []).length;
    // "Show contact information": every parent's phone and email, the
    // player's own phone and email, and a birth date hidden from the website.
    const guardians = row.player?.guardians || [];
    const ownDetails = [v.phone, v.email].filter(Boolean);
    const hiddenBirthDate = v.birth_date && v.birth_date_public !== true;
    const hasContactInfo = ownDetails.length > 0 || hiddenBirthDate || guardians.some((g) => g.phone || (g.name && g.email));
    const shown = contactsShown.has(row.key);
    return (
      <tr key={row.key} className={[dirty(row) ? "dirty" : "", errors[row.key] ? "has-error" : ""].join(" ")}>
        <td className="photo-cell">
          {/* The player's public photo; click to add or change it (with bio and contacts). */}
          <button
            type="button"
            className={v.photo ? "player-thumb" : "player-thumb empty"}
            aria-label={v.photo ? "Change photo" : "Add a photo"}
            title={v.photo ? "Change photo" : "Add a photo"}
            disabled={!canEdit}
            onClick={() => setMore({ key: row.key, values: { ...v, } })}
          >
            {v.photo ? <img src={v.photo} alt="" /> : <span aria-hidden="true">+</span>}
          </button>
        </td>
        <td>{input("number", "#", { inputMode: "numeric", "aria-label": "Jersey number" })}</td>
        <td>{input("first_name", "First name")}</td>
        <td>{input("last_name", "Last name")}</td>
        <td>{input("position", "e.g. Guard")}</td>
        <td>{input("grade", "e.g. 8", { inputMode: "numeric", "aria-label": "Grade" })}</td>
        <td>{input("height", "5'10\"")}</td>
        <td>{input("weight", "e.g. 150", { inputMode: "numeric", "aria-label": "Weight in pounds" })}</td>
        <td className="small">
          {/* Public birth dates show; hidden ones wait for "Show contact information". */}
          {!v.birth_date ? (
            <span className="muted">—</span>
          ) : !hiddenBirthDate ? (
            formatDate(v.birth_date)
          ) : shown ? (
            <>
              {formatDate(v.birth_date)}
              <div className="muted">Hidden on website</div>
            </>
          ) : (
            <span className="muted">Hidden</span>
          )}
        </td>
        <td className="parents-cell">
          {/* Parents from Families (linking this player); coaches get them, and
              the player's private details, for their own teams only. */}
          {guardians.length ? (
            guardians.map((g, i) => (
              <div key={i} className="small">
                {g.name || g.email}
                {g.relationship && <span className="muted"> ({g.relationship})</span>}
                {shown &&
                  [g.phone, g.name && g.email].filter(Boolean).map((x) => (
                    <div key={x} className="muted">
                      {x}
                    </div>
                  ))}
              </div>
            ))
          ) : (
            <span className="muted small">No parents linked</span>
          )}
          {shown && ownDetails.length > 0 && (
            <div className="small">
              Player
              {ownDetails.map((x) => (
                <div key={x} className="muted">
                  {x}
                </div>
              ))}
            </div>
          )}
          {hasContactInfo && (
            <button type="button" className="link-button small" aria-expanded={shown} onClick={() => toggleContacts(row.key)}>
              {shown ? "Hide contact information" : "Show contact information"}
            </button>
          )}
        </td>
        <td className="row-actions">
          {canEdit && row.player && (
            <IconButton icon="file" label="Files (contracts, forms)" onClick={() => setFilesFor(row.player)} />
          )}
          {canEdit && (
            <>
              <IconButton
                icon="more"
                label={filled ? "Photo, bio, contacts (filled in)" : "Photo, bio, contacts"}
                className={filled ? "has-more" : ""}
                onClick={() => setMore({ key: row.key, values: { ...v, } })}
              />
              {dirty(row) ? (
                <>
                  <IconButton
                    icon="check"
                    label={saving[row.key] ? "Saving…" : "Save"}
                    className="primary"
                    disabled={saving[row.key]}
                    onClick={() => saveRow(row)}
                  />
                  <IconButton
                    icon={row.player ? "undo" : "x"}
                    label={row.player ? "Undo changes" : "Remove row"}
                    disabled={saving[row.key]}
                    onClick={() => undo(row)}
                  />
                </>
              ) : (
                <IconButton
                  icon="trash"
                  label="Delete"
                  className="danger"
                  onClick={() => {
                    setDeleteError("");
                    setDeleting(row.player);
                  }}
                />
              )}
            </>
          )}
          {errors[row.key] && <div className="error-text small grid-error">{errors[row.key]}</div>}
        </td>
      </tr>
    );
  }

  const moreRow = more && [...rows, ...newRows.map((r) => ({ key: r.key, player: null, values: r.values }))].find((r) => r.key === more.key);

  return (
    <div className="record-section">
      <div className="dashboard-heading">
        <div>
          <h1>Players</h1>
          <p className="muted">
            Each team's roster. Edit right in the table, then Save (or press Enter). Contact details, birth dates, and
            parents never appear on the website; add a Roster block to a page to show a team.
          </p>
        </div>
        <div className="heading-actions">
          {allDirty.length > 1 && (
            <button className="btn btn-primary" onClick={saveAll}>
              Save all ({allDirty.length})
            </button>
          )}
          {canEdit && (
            <button className="btn" onClick={addRow}>
              + Add player
            </button>
          )}
        </div>
      </div>

      {sortedTeams.length === 0 ? (
        <div className="empty-state">
          <p>{isAdmin ? "Add a team on the Teams tab first." : "No teams yet."}</p>
        </div>
      ) : (
        <>
          <div className="record-toolbar">
            <label className="inline-field">
              Team
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                {sortedTeams.map((t) => (
                  <option key={t.team_id} value={t.team_id}>
                    {teamLabel(t)}
                  </option>
                ))}
              </select>
            </label>
            {!canEdit && <span className="muted small">You can view this roster; only its coaches and admins can edit it.</span>}
          </div>

          {rows.length === 0 ? (
            <div className="empty-state">
              <p>{canEdit ? "No players yet. Add a player to start the roster." : "No players on this team yet."}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="record-table games-grid players-grid">
                <colgroup>
                  <col className="col-photo" />
                  <col className="col-number" />
                  <col />
                  <col />
                  <col className="col-position" />
                  <col className="col-grade" />
                  <col className="col-size" />
                  <col className="col-size" />
                  <col className="col-birth" />
                  <col className="col-parents" />
                  <col className="col-actions" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Photo</th>
                    <th>#</th>
                    <th>First name</th>
                    <th>Last name</th>
                    <th>Position</th>
                    <th>Grade</th>
                    <th>Height</th>
                    <th>Weight (lb)</th>
                    <th>Birth date</th>
                    <th>Parents &amp; contacts</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>{rows.map(rowView)}</tbody>
              </table>
            </div>
          )}
        </>
      )}

      {filesFor && <PlayerFilesModal siteId={site.site_id} player={filesFor} isAdmin={isAdmin} onClose={() => setFilesFor(null)} />}

      {more && moreRow && (
        <Modal
          title={[more.values.first_name, more.values.last_name].filter(Boolean).join(" ") || "Player details"}
          onClose={() => setMore(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setMore(null)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  const { photo, bio, birth_date, birth_date_public, email, phone } = more.values;
                  setValues(moreRow, { photo, bio, birth_date, birth_date_public, email, phone });
                  setMore(null);
                }}
              >
                Done
              </button>
            </>
          }
        >
          <FieldList
            fields={[
              // Cropped square when picked, as Roster cards show it.
              { name: "photo", label: "Photo (public)", type: "image", crop: 1 },
              { name: "bio", label: "Bio (public)", type: "textarea", rows: 2, placeholder: "Shown on Roster cards" },
              { name: "birth_date", label: "Birth date", type: "date", half: true },
              { name: "birth_date_public", label: "Birth date on website", type: "checkbox", text: "Public (shown on Roster blocks)", half: true },
              { name: "phone", label: "Player phone (private)", type: "text", half: true },
              { name: "email", label: "Player email (private)", type: "text", half: true },
            ]}
            values={more.values}
            onChange={(values) => setMore((m) => ({ ...m, values }))}
          />
          <h3 className="modal-subheading">Family (private)</h3>
          {(moreRow.player?.guardians || []).length ? (
            <ul className="family-children">
              {moreRow.player.guardians.map((g, i) => (
                <li key={i}>
                  {[g.name || g.email, g.relationship && `(${g.relationship})`].filter(Boolean).join(" ")}
                  {g.phone && <span className="muted small"> · {g.phone}</span>}
                  {g.email && g.name && <span className="muted small"> · {g.email}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No family linked yet.</p>
          )}
          <p className="muted small">
            Parents and contacts are kept in <strong>Parents</strong> (club admins), where a child is linked to this player. Save the row to keep the changes
            above.
          </p>
        </Modal>
      )}

      {deleting && (
        <ConfirmModal
          title="Remove from the roster?"
          message={`${[deleting.first_name, deleting.last_name].filter(Boolean).join(" ") || "This player"} and their contact details will be deleted.`}
          error={deleteError}
          onConfirm={async () => {
            try {
              await api.deletePlayer(site.site_id, deleting.player_id);
              setClub((c) => ({ ...c, players: c.players.filter((p) => p.player_id !== deleting.player_id) }));
              setDeleting(null);
            } catch (e) {
              setDeleteError(e.message);
            }
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
