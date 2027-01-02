// COPY of frontend/src/components/PlayersPage.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useState } from "react";
import {
  api, currentEmail, familyFiles, familyGuardians, familyPlayers, formatDate, guardianExtraFields, lastFirst,
  playerFiles, prefersLabel, relationshipField, replaceIn, seesFiles, teamLabel, workspaceHref,
} from "../../../frontend/src/common.js";
import { ConfirmModal, FieldList, Icon, IconButton, IconLabel, ImageField, Modal, RecordSection, TipLabel, WithTooltip, some } from "../../../frontend/src/components/ui.js";
import { FilesModal } from "./PlayerFiles.jsx";
import { roster } from "./playerFields.js";

const DIGITS_RE = /^\d+$/;

const nameOf = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";
const text = (name, label) => ({ name, label, type: "text", half: true });
const personEmail = (p) => p.contact_email || p.email || "";

// One person across teams (common.PERSON_FIELDS): a save on one row
// changes these on the person's other rows (`also_changed`).
const PERSON_FIELDS = ["first_name", "last_name", "birth_date", "birth_date_public", "email", "contact_email", "phone", "photo", "photo_preview",
  "bio", "grade", "height", "weight", "sign_in_allowed", "hide_contact"];
const personOf = (p) => p.person_id || p.player_id;

export function Contact({ person, title }) {
  const email = personEmail(person);
  return (
    <div className="player-contact">
      <strong>{title || person.name || "Contact"}</strong>
      {person.relationship || person.emergency ? <span className="small muted">{[person.relationship, person.emergency && "Emergency contact"].filter(Boolean).join(" · ")}</span> : null}
      {email && <a href={`mailto:${email}`}>{email}</a>}
      {person.phone ? <a href={`tel:${person.phone}`}>{person.phone}</a> : null}
      {!email && !person.phone && <span className="muted">No contact details</span>}
      {prefersLabel(person.prefers) && <span className="small muted">Prefers {prefersLabel(person.prefers).toLowerCase()}</span>}
    </div>
  );
}

export function EditDetails({ title, onClose, onSave, children, uploading = false }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave();
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={title} wide onClose={() => !busy && onClose()} footer={
      <>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || uploading} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
      </>
    }>
      {children}
      {error ? <p role="alert" className="error-text">{error}</p> : null}
    </Modal>
  );
}

export function PlayerEditor({ player, teams, admin, self = false, onSave, onClose }) {
  const [uploading, setUploading] = useState(false);
  const [values, setValues] = useState(player);
  const fields = [
    ...(admin ? [
      text("first_name", "First name"), text("last_name", "Last name"),
      { name: "team_id", label: "Team", type: "select", options: [["", "No team"], ...teams.map((t) => [t.team_id, teamLabel(t)])], half: true },
    ] : []),
    ...roster.map(([key, label]) => text(key, label)),
    text("phone", "Player phone"),
    { ...text("contact_email", "Contact email"), placeholder: values.email || "Email" },
    ...(!self ? [text("email", "Player sign-in email")] : []),
    ...(admin ? [
      { name: "birth_date", label: "Birth date", type: "date", half: true },
      { name: "birth_date_public", label: "Birth date on website", type: "checkbox", text: "Show in roster", half: true },
      { name: "bio", label: "Bio", type: "textarea", rows: 4, half: true },
    ] : []),
  ];
  const save = () => onSave(Object.fromEntries([...fields, { name: "photo" }, { name: "photo_preview" }].filter(({ name }) => values[name] !== player[name]).map(({ name }) => [name, values[name]])));
  return (
    <EditDetails title={nameOf(player)} uploading={uploading} onSave={save} onClose={onClose}>
      <p className="muted small">Player photos are public uploads. Photos and roster details may appear on the club website. Email and phone stay private.</p>
      <div className="field">
        <strong>Player photo</strong>
        <ImageField field={{ crop: 1, uploadOnly: !admin, preview: true }} value={values.photo} onBusy={setUploading}
          onChange={(photo, preview) => setValues((current) => ({ ...current, photo, photo_preview: preview || "" }))} />
      </div>
      <FieldList fields={fields} values={values} onChange={setValues} />
      <p className="muted small">Leave contact email blank to use the sign-in address. {self ? "Your sign-in stays the same." : "Changing the sign-in email resets approval."}</p>
    </EditDetails>
  );
}

function ContactsEditor({ family, admin, onSave, onClose }) {
  const [values, setValues] = useState(() => [family.parent, ...family.contacts].map((p) => ({
    ...p, contact_email: p.contact_email || "",
  })));
  const fields = [
    text("name", "Name"), text("relationship", "Relationship"),
    text("phone", "Phone"), text("contact_email", "Contact email"),
    ...guardianExtraFields(),
    { name: "hide_contact", type: "checkbox", text: "Hide from other parents" },
  ];
  async function save() {
    const [parent, ...contacts] = values;
    await onSave({ parent, contacts, family_revision: family.family_revision });
  }
  return (
    <EditDetails title="Family contacts" onSave={save} onClose={onClose}>
      <p className="muted small">These details apply to all children in this family. Leave contact email blank to use the email on file. Changing contact email keeps sign-in access unchanged.</p>
      {values.map((person, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
          key={i}>
          <h3 className="modal-subheading">{i ? `Contact ${i}` : "Parent"}</h3>
          <FieldList
            fields={fields.map((f) => f.name === "contact_email" ? { ...f, placeholder: person.email || "Email" }
              : f.name === "relationship" ? relationshipField([family.parent, ...family.contacts][i]?.relationship) : f)}
            values={person}
            onChange={(next) => setValues(values.map((v, j) => j === i ? next : v))}
          />
        </div>
      ))}
      {admin ? <p className="muted small">Manage sign-in, family membership and additional contacts in Parents.</p> : null}
    </EditDetails>
  );
}

// A family contact's name in the table; their details are its tooltip.
function Guardian({ person }) {
  const details = [person.relationship, person.phone, person.name && personEmail(person), prefersLabel(person.prefers) && `Prefers ${prefersLabel(person.prefers).toLowerCase()}`];
  return <WithTooltip className="clip" label={details.filter(Boolean).join(" · ") || "No contact details"}>{person.name || personEmail(person) || "Contact"}</WithTooltip>;
}

const numeric = (value) => (DIGITS_RE.test(value || "") ? Number(value) : Number.POSITIVE_INFINITY);
const SORTS = {
  number: (a, b) => numeric(a.number) - numeric(b.number),
  name: () => 0,
  position: (a, b) => (a.position || "~").localeCompare(b.position || "~"),
  grade: (a, b) => numeric(a.grade) - numeric(b.grade),
};
const byName = (a, b) => lastFirst({ name: nameOf(a) }).localeCompare(lastFirst({ name: nameOf(b) }), undefined, { sensitivity: "base" });

// Who sees which teams and players, and what they may do with each: from the
// club data and the role (admins, parents, Team Managers, coaches).
function rosterView({ club, role, myEmail, team, search, sort }) {
  const admin = role === "admin";
  const parent = role === "parent";
  // Team Managers: their teams' rosters and player files (download only),
  // and placing accepted children on them (players Lambda `_place`).
  const manager = role === "team_manager";
  const { families = [] } = club;
  const teams = club.teams
    .filter((t) => admin || parent || (manager ? (t.manager_emails || []).includes(myEmail) : (t.coach_emails || []).includes(myEmail)))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  const teamNames = new Map(teams.map((t) => [t.team_id, teamLabel(t)]));
  const teamOrder = new Map(teams.map((t, i) => [t.team_id, i]));
  const children = new Set((club.children || []).map((p) => p.player_id));
  const players = parent ? [...club.children, ...(club.teammates || [])] : club.players.filter((p) => admin || teamNames.has(p.team_id));
  // Rows go under their team; a parent's own children come first, together.
  const place = (p) => (children.has(p.player_id) ? -1 : teamOrder.get(p.team_id) ?? Number.POSITIVE_INFINITY);
  const flip = sort.dir === "asc" ? 1 : -1;
  const list = players
    .filter((p) => (!team || team === p.team_id || (team === "none" && !p.team_id)) &&
      [nameOf(p), p.number, p.position].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)) || flip * SORTS[sort.key](a, b) || (sort.key === "name" ? flip : 1) * byName(a, b));
  const me = (currentEmail() || "").toLowerCase();
  const own = (p) => parent && children.has(p.player_id);
  const linksOf = (p) => (admin || own(p) ? families.filter((f) => familyPlayers(f).includes(p.player_id)) : []);
  return {
    admin, parent, manager, teams, teamNames, children, players, list, me, own, linksOf,
    toPlace: manager ? club.to_place || [] : [],
    groupName: (p) => (children.has(p.player_id) ? "Your children" : teamNames.get(p.team_id) || "No team"),
    // Families: only the original parent edits the children (family Lambda,
    // is_head); each person edits their own contact details in My Family.
    mayEdit: (p) => admin || (own(p) && linksOf(p).some((f) => (f.parent?.email || "").toLowerCase() === me)),
    mayRead: (p) => own(p) || !parent, // their private details
    // Files: admins and the child's family's main parent (not its other
    // contacts, not coaches).
    mayFiles: (p) => admin || (manager && teamNames.has(p.team_id)) || (own(p) && linksOf(p).some((f) => seesFiles(f, me))),
    contactsOf: (p) => {
      const linked = linksOf(p);
      return linked.length ? linked.flatMap((f) => [f.parent, ...(f.contacts || [])]) : p.guardians || [];
    },
  };
}

const INTROS = {
  admin: "Every team's roster, with family contacts and files. New players are added in Parents, as a family's children. Click a player for the whole profile. Contact details, families and hidden birth dates never appear on the website; a Roster block shows a team there. Changes are logged.",
  parent: "Your children appear first. Teammates and their shared contacts are read-only.",
  team_manager: "The rosters of the teams you manage, with family contacts and player files. Place children whose registration was accepted, or move a child between your teams.",
};
const clipped = (value) => <span className="clip">{value || "—"}</span>;

function rosterColumns(v, show) {
  return [
    { label: "#", sortKey: "number", render: (p) => clipped(p.number) },
    {
      label: "Player",
      sortKey: "name",
      lead: true,
      render: (p) => (
        <span className="game-name">
          {p.photo ? <img className="player-face" src={p.photo_preview || p.photo} alt="" /> : <span className="player-face" aria-hidden="true"><Icon name="shirt" /></span>}
          <button type="button" className="link-button player-name" onClick={() => show(p)}>{lastFirst({ name: nameOf(p) })}</button>
          {p.bio ? <IconLabel className="grid-icon" icon="note" label={p.bio} /> : null}
        </span>
      ),
    },
    ...(v.parent ? [{ label: "Team", render: (p) => clipped(v.teamNames.get(p.team_id) || "No team") }] : []),
    { label: "Position", sortKey: "position", render: (p) => clipped(p.position) },
    { label: "Grade", sortKey: "grade", render: (p) => clipped(p.grade) },
    { label: "Height", render: (p) => clipped(p.height) },
    { label: "Weight", hint: "In pounds.", render: (p) => clipped(p.weight) },
    ...(v.parent ? [] : [{
      label: "Birth date",
      render: (p) => (!p.birth_date ? "—" : p.birth_date_public === true ? clipped(formatDate(p.birth_date)) :
        <IconLabel className="grid-icon" icon="lock" label={`${formatDate(p.birth_date)}, hidden on the website`} />),
    }]),
    {
      label: "Family contacts",
      render: (p) => {
        const people = v.contactsOf(p);
        return people.length ? <span className="contact-names">{people.map((person, i) => <Guardian
          // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
          key={i} person={person} />)}</span> : "—";
      },
    },
  ];
}

// A family's contacts in the profile, with its files and where to edit.
function FamilyContacts({ v, site, family, setFiles, setEditing }) {
  return (
    <section>
      <div className="players-heading">
        <h3>Family contacts</h3>
        <div className="heading-actions">
          {(v.admin || seesFiles(family, v.me)) && (
            <IconButton icon="file" label="Family files" className="outline"
              onClick={() => setFiles({ owner: familyFiles(family.family_id), title: "Family", who: "Club Managers, Admins and the family's main parent can download these files." })} />
          )}
          {v.admin ? (
            <IconButton icon="edit" label="Edit contacts" className="outline" onClick={() => setEditing({ family })} />
          ) : (
            <a className="btn btn-sm" href={workspaceHref(site.site_id, "parent", "family")}>Edit in My Family</a>
          )}
        </div>
      </div>
      <div className="player-contacts">
        {[family.parent, ...(family.contacts || [])].map((person, i) => <Contact
          // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
          key={i} person={person} />)}
      </div>
    </section>
  );
}

// The player's other rows (the same person on other teams), and admins'
// Add to another team.
function PlayerTeams({ v, player, otherRows, show, addToTeam, addError }) {
  return (
    <>
      <div className="player-card-head">
        {player.photo ? <img src={player.photo} alt="" /> : null}
        <div>
          <span>{v.teamNames.get(player.team_id) || "No team"}</span>
          {otherRows.length > 0 && (
            <div>
              Also on:{" "}
              {otherRows.map((r, i) => (
                <span key={r.player_id}>
                  {i > 0 && ", "}
                  <button type="button" className="link-button" onClick={() => show(r)}>{v.teamNames.get(r.team_id) || "No team"}</button>
                </span>
              ))}
            </div>
          )}
        </div>
        {!v.mayEdit(player) && <span className="pill">Read only</span>}
      </div>
      <dl className="player-stats">
        {roster.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{player[key] || "—"}</dd></div>)}
      </dl>
      {player.bio ? <p>{player.bio}</p> : null}
      {v.admin ? (
        <label className="field">
          <TipLabel hint="Same person, profile and files; their own number and position on each team.">Add to another team</TipLabel>
          <select value="" onChange={(e) => addToTeam(e.target.value)}>
            <option value="">Pick a team…</option>
            {v.teams.filter((t) => t.team_id !== player.team_id && !otherRows.some((r) => r.team_id === t.team_id)).map((t) => (
              <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>
            ))}
          </select>
          {addError ? <span className="error-text">{addError}</span> : null}
        </label>
      ) : null}
    </>
  );
}

// A player's whole profile: teams, stats, contact, family contacts.
function PlayerProfile({ v, site, player, a }) {
  const links = v.linksOf(player);
  const otherRows = v.players.filter((p) => p.player_id !== player.player_id && personOf(p) === personOf(player));
  const close = () => a.setOpen("");
  return (
    <Modal title={nameOf(player)} wide onClose={close} footer={
      <>
        {a.placeError ? <span role="alert" className="error-text">{a.placeError}</span> : null}
        {v.manager && v.teams.length > 1 && v.teamNames.has(player.team_id) && a.teamPicker(player, "Move to")}
        {v.mayFiles(player) && <IconButton icon="file" label={v.admin ? "Player files and activity" : "Player files"} className="outline" onClick={() => a.showFiles(player)} />}
        {v.mayEdit(player) && <IconButton icon="edit" label="Edit player" className="outline" onClick={() => a.setEditing({ player })} />}
        <button type="button" className="btn btn-primary" onClick={close}>Close</button>
      </>
    }>
      <div className="player-card">
        <PlayerTeams v={v} player={player} otherRows={otherRows} show={a.show} addToTeam={a.addToTeam} addError={a.addError} />
        {v.mayRead(player) && (
          <section>
            <h3>Player contact</h3>
            <div className="player-contacts">
              <Contact person={player} title={nameOf(player)} />
              <div className="player-contact">
                <strong>Birth date</strong>
                {player.birth_date ? formatDate(player.birth_date) : "—"}
                {player.birth_date && player.birth_date_public !== true && <span className="small muted">Hidden on the website</span>}
              </div>
            </div>
          </section>
        )}
        {links.map((family) => (
          <FamilyContacts key={family.family_id} v={v} site={site} family={family} setFiles={a.setFiles} setEditing={a.setEditing} />
        ))}
        {!links.length && (
          <section>
            <h3>Family contacts</h3>
            <div className="player-contacts">
              {(player.guardians || []).map((person, i) => <Contact
                // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
                key={i} person={person} />)}
              {!player.guardians?.length && <span className="muted">{v.admin ? "No family linked yet. Link one in Parents." : "No contacts shared."}</span>}
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}

// Team Managers: accepted children on no team, to put on one of theirs.
function PlaceModal({ toPlace, placeError, teamPicker, onClose }) {
  return (
    <Modal title="Children to place" onClose={onClose} footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}>
      <p className="muted small">Their registration was accepted with no team picked. Put each one on one of your teams.</p>
      {placeError ? <p role="alert" className="error-text">{placeError}</p> : null}
      {toPlace.length ? (
        <table className="home-table home-table-compact">
          <tbody>
            {toPlace.map((w) => (
              <tr key={w.player_id}>
                <td><strong>{[w.first_name, w.last_name].filter(Boolean).join(" ")}</strong></td>
                <td className="muted">{[w.program, w.division].filter(Boolean).join(" · ")}</td>
                <td>{teamPicker({ player_id: w.player_id, team_id: "" }, "Place on")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p>Everyone is placed.</p>}
    </Modal>
  );
}

// The saves: a player, a family's contacts, deleting, adding to another
// team, placing on a team.
function usePlayerActions({ site, setClub, v, editing, team, setTeam }) {
  const { parent } = v;
  const [open, setOpen] = useState(""); // the profile showing
  const [files, setFiles] = useState(null);
  const [addError, setAddError] = useState("");
  const [placeError, setPlaceError] = useState("");
  const player = v.players.find((p) => p.player_id === open);

  async function savePlayer(fields) {
    const was = editing.player;
    const saved = parent ? await api.updateChild(site.site_id, was.player_id, fields) : await api.updatePlayer(site.site_id, was.player_id, fields);
    const key = parent ? "children" : "players";
    const shared = Object.fromEntries(PERSON_FIELDS.filter((k) => k in saved).map((k) => [k, saved[k]]));
    const also = new Set(saved.also_changed || []);
    setClub((c) => ({
      ...c,
      [key]: replaceIn(c[key], "player_id", { ...was, ...saved }).map((p) => (also.has(p.player_id) ? { ...p, ...shared } : p)),
    }));
    if (team && saved.team_id !== was.team_id) setTeam("");
  }

  // Admins: the same person on another team (players Lambda `same_as`).
  async function addToTeam(teamId) {
    if (!teamId) return;
    setAddError("");
    try {
      const row = await api.createPlayer(site.site_id, { team_id: teamId, same_as: player.player_id });
      setClub((c) => ({ ...c, players: [...c.players, { ...row, guardians: player.guardians }] }));
    } catch (e) {
      setAddError(e.message);
    }
  }

  async function saveFamily(fields) {
    const update = parent ? api.updateMyFamily : api.updateFamily;
    const saved = await update(site.site_id, editing.family.family_id, fields);
    setClub((c) => {
      const next = replaceIn(c.families, "family_id", saved);
      if (parent) return { ...c, families: next };
      return { ...c, families: next, players: c.players.map((p) => ({ ...p, guardians: familyGuardians(next, p.player_id) })) };
    });
  }

  // Team Managers: onto one of their teams; only the team changes.
  async function placeOn(row, teamId) {
    if (!teamId) return;
    setPlaceError("");
    try {
      const saved = await api.updatePlayer(site.site_id, row.player_id, { team_id: teamId });
      setClub((c) => ({
        ...c,
        players: c.players.some((p) => p.player_id === saved.player_id)
          ? replaceIn(c.players, "player_id", { ...c.players.find((p) => p.player_id === saved.player_id), team_id: saved.team_id })
          : [...c.players, saved],
        to_place: (c.to_place || []).filter((w) => w.player_id !== saved.player_id),
      }));
    } catch (e) {
      setPlaceError(e.message);
    }
  }

  return {
    open, setOpen, player, files, setFiles, addError, placeError, setPlaceError, savePlayer, addToTeam, saveFamily,
    teamPicker: (row, label) => (
      <select aria-label={label} value="" onChange={(e) => placeOn(row, e.target.value)}>
        <option value="">{label}…</option>
        {v.teams.filter((t) => t.team_id !== row.team_id).map((t) => <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>)}
      </select>
    ),
    show: (p) => { setAddError(""); setPlaceError(""); setOpen(p.player_id); },
    showFiles: (p) => setFiles({ player: p, owner: playerFiles(p.player_id), title: nameOf(p), who: "Club Managers, Admins, the team's Team Managers and the child's parent can download these files." }),
  };
}

// Players by team (admins every team, coaches theirs, parents their children
// first and then teammates). A row opens the player's profile. Players are added as
// a family's children, in Parents; admins edit and delete; a family's original parent edits its children; the rest
// read.
export default function PlayersPage({ club, setClub, role, myEmail }) {
  const { site } = club;
  const [team, setTeam] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [editing, setEditing] = useState(null); // { player } | { family }
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [placing, setPlacing] = useState(false); // the Children to place window
  const v = rosterView({ club, role, myEmail, team, search, sort });
  const a = { ...usePlayerActions({ site, setClub, v, editing, team, setTeam }), setEditing };
  const { admin, parent, manager, players, list, children, teams, toPlace } = v;

  async function remove() {
    setDeleteError("");
    try {
      await api.deletePlayer(site.site_id, deleting.player_id);
      setClub((c) => ({ ...c, players: c.players.filter((p) => p.player_id !== deleting.player_id) }));
      setDeleting(null);
    } catch (e) {
      setDeleteError(e.message);
    }
  }
  const onTeams = players.filter((p) => p.team_id).length;

  return (
    <>
      <RecordSection
        title="Players"
        intro={INTROS[role] || "Profiles and contacts for the teams you coach, read-only."}
        band={{
          site,
          note: parent ? `${some(children.size, "child", "children")}, ${some(players.length - children.size, "teammate")}.`
            : `${some(onTeams, "player")} on ${some(teams.length, "team")}${players.length > onTeams ? `, ${players.length - onTeams} on no team` : ""}.`,
          actions: manager && toPlace.length > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => { a.setPlaceError(""); setPlacing(true); }}>Children to place ({toPlace.length})</button>
          ),
        }}
        listTitle="Roster"
        toolbar={
          <div className="list-filters">
            {list.length !== players.length && <span className="muted small">{list.length} of {players.length}</span>}
            <select aria-label="Filter by team" value={team} onChange={(e) => setTeam(e.target.value)}>
              <option value="">All teams</option>
              {teams.map((t) => <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>)}
              {players.some((p) => !p.team_id) && <option value="none">No team</option>}
            </select>
            <input type="search" aria-label="Search players" placeholder="Name, number or position" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        }
        items={list}
        rowKey={(p) => p.player_id}
        groupBy={v.groupName}
        compact
        canAdd={false}
        canEdit={() => false}
        canDelete={() => false}
        onOpen={a.show}
        emptyText={players.length ? "No players match these filters." : admin ? "No players yet. Add a family in Parents, then its children." : "No players available."}
        sort={sort}
        onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }))}
        columns={rosterColumns(v, a.show)}
        rowActions={(p) => (
          <>
            {v.mayFiles(p) && <IconButton icon="file" label={admin ? "Files and activity" : "Files"} onClick={() => a.showFiles(p)} />}
            {v.mayEdit(p) && <IconButton icon="edit" label="Edit" onClick={() => setEditing({ player: p })} />}
            {admin ? <IconButton icon="trash" label="Delete" className="danger" onClick={() => { setDeleteError(""); setDeleting(p); }} /> : null}
          </>
        )}
      />
      {a.player ? <PlayerProfile v={v} site={site} player={a.player} a={a} /> : null}
      {editing ? editing.family
        ? <ContactsEditor family={editing.family} admin={admin} onSave={a.saveFamily} onClose={() => setEditing(null)} />
        : <PlayerEditor player={editing.player} teams={teams} admin={admin} onSave={a.savePlayer} onClose={() => setEditing(null)} /> : null}
      {a.files ? <FilesModal siteId={site.site_id} owner={a.files.owner} title={a.files.title} who={a.files.who} isAdmin={admin} canAdd={a.files.player ? v.own(a.files.player) : parent} emptyText="No files yet." onClose={() => a.setFiles(null)} /> : null}
      {placing ? <PlaceModal toPlace={toPlace} placeError={a.placeError} teamPicker={a.teamPicker} onClose={() => setPlacing(false)} /> : null}
      {deleting ? <ConfirmModal title="Remove from the roster?" message={`${nameOf(deleting)} and their contact details will be deleted.`} error={deleteError} onConfirm={remove} onClose={() => setDeleting(null)} /> : null}
    </>
  );
}
