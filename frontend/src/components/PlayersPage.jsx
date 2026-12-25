import { useState } from "react";
import { api, familyFiles, playerFiles } from "../api.js";
import { currentEmail } from "../auth.js";
import { workspaceHref } from "../workspaces.js";
import { guardianExtraFields, prefersLabel, teamLabel } from "../teams.js";
import { familyGuardians, familyPlayers, PlayersSection, replaceIn } from "./ClubSections.jsx";
import { FieldList, ImageField } from "./Fields.jsx";
import { Modal } from "./Modal.jsx";
import { FilesModal } from "./PlayerFiles.jsx";
import { IconButton } from "./Icons.jsx";

const nameOf = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";
export const roster = [
  ["number", "Number"], ["position", "Position"], ["grade", "Grade"], ["height", "Height"], ["weight", "Weight (lb)"],
];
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
      {(person.relationship || person.emergency) && (
        <span className="small muted">{[person.relationship, person.emergency && "Emergency contact"].filter(Boolean).join(" · ")}</span>
      )}
      {email && <a href={`mailto:${email}`}>{email}</a>}
      {person.phone && <a href={`tel:${person.phone}`}>{person.phone}</a>}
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
        <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || uploading} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
      </>
    }>
      {children}
      {error && <p role="alert" className="error-text">{error}</p>}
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
        <div key={i}>
          <h3 className="modal-subheading">{i ? "Contact " + i : "Parent"}</h3>
          <FieldList
            fields={fields.map((f) => f.name === "contact_email" ? { ...f, placeholder: person.email || "Email" } : f)}
            values={person}
            onChange={(next) => setValues(values.map((v, j) => j === i ? next : v))}
          />
        </div>
      ))}
      {admin && <p className="muted small">Manage sign-in, family membership and additional contacts in Parents.</p>}
    </EditDetails>
  );
}

export default function PlayersPage({ club, setClub, role, myEmail }) {
  const admin = role === "admin" || role === "club_manager";
  const parent = role === "parent";
  const { site, families = [] } = club;
  const [selected, setSelected] = useState("");
  const [team, setTeam] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [files, setFiles] = useState(null);
  const [bulk, setBulk] = useState(false);

  const teams = club.teams.filter((t) => admin || parent || (t.coach_emails || []).includes(myEmail));
  const teamNames = new Map(teams.map((t) => [t.team_id, teamLabel(t)]));
  const children = new Set((club.children || []).map((p) => p.player_id));
  const players = parent ? [...club.children, ...(club.teammates || [])] : club.players.filter((p) => admin || teamNames.has(p.team_id));
  const list = players.filter((p) => (!team || team === p.team_id || (team === "none" && !p.team_id)) &&
    [nameOf(p), p.number, p.position].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(children.has(b.player_id)) - Number(children.has(a.player_id)) || nameOf(a).localeCompare(nameOf(b)));
  const player = list.find((p) => p.player_id === selected) || list[0];
  const own = parent && children.has(player?.player_id);
  const links = player && (admin || own) ? families.filter((f) => familyPlayers(f).includes(player.player_id)) : [];
  // Families: only the original parent edits the children (family Lambda,
  // is_head); each person edits their own contact details in My Family.
  const me = (currentEmail() || "").toLowerCase();
  const head = own && links.some((f) => (f.parent?.email || "").toLowerCase() === me);

  async function savePlayer(fields) {
    const saved = parent ? await api.updateChild(site.site_id, player.player_id, fields) : await api.updatePlayer(site.site_id, player.player_id, fields);
    const key = parent ? "children" : "players";
    const shared = Object.fromEntries(PERSON_FIELDS.filter((k) => k in saved).map((k) => [k, saved[k]]));
    const also = new Set(saved.also_changed || []);
    setClub((c) => ({
      ...c,
      [key]: replaceIn(c[key], "player_id", { ...player, ...saved }).map((p) => (also.has(p.player_id) ? { ...p, ...shared } : p)),
    }));
    if (team && saved.team_id !== player.team_id) setTeam("");
    setSearch("");
    setSelected(saved.player_id);
  }

  // Admins: the same person on another team (players Lambda `same_as`).
  const [addError, setAddError] = useState("");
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
  const otherRows = player ? players.filter((p) => p.player_id !== player.player_id && personOf(p) === personOf(player)) : [];

  async function saveFamily(fields) {
    const update = parent ? api.updateMyFamily : api.updateFamily;
    const saved = await update(site.site_id, editing.family.family_id, fields);
    setClub((c) => {
      const next = replaceIn(c.families, "family_id", saved);
      if (parent) return { ...c, families: next };
      return { ...c, families: next, players: c.players.map((p) => ({ ...p, guardians: familyGuardians(next, p.player_id) })) };
    });
  }

  if (bulk && admin) return (
    <>
      <button className="btn" onClick={() => setBulk(false)}>← Player directory</button>
      <PlayersSection club={club} setClub={setClub} isAdmin myEmail={myEmail} />
    </>
  );

  return (
    <div className="players-page">
      <div className="players-heading">
        <h1>Players</h1>
        {admin && <button className="btn" onClick={() => setBulk(true)}>Add or manage roster</button>}
      </div>
      <p className="muted">{admin ? "Manage player details, family contacts and documents. Changes are logged." :
        parent ? "Your children appear first. Teammates and their shared contacts are read-only." :
          "Read-only profiles, contacts and files for the teams you coach."}</p>
      <div className="player-layout">
        <aside className="player-directory">
          <input type="search" aria-label="Search players" placeholder="Name, number or position" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Filter by team" value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {teams.map((t) => <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>)}
            {players.some((p) => !p.team_id) && <option value="none">No team</option>}
          </select>
          <div className="player-list" aria-label="Players">
            {list.map((p) => (
              <button key={p.player_id} aria-pressed={player === p} onClick={() => setSelected(p.player_id)}>
                <strong>{nameOf(p)}</strong>
                <span>{[p.number && "#" + p.number, teamNames.get(p.team_id) || "No team", children.has(p.player_id) && "Your child"].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        </aside>
        {!player ? <p className="muted">{players.length ? "No players match these filters." : "No players available."}</p> : (
          <article className="player-profile">
            <div className="players-heading">
              {player.photo && <img src={player.photo} alt="" />}
              <div>
                <h2>{nameOf(player)}</h2>
                <span className="muted">{teamNames.get(player.team_id) || "No team"}</span>
                {otherRows.length > 0 && (
                  <div className="small">
                    Also on:{" "}
                    {otherRows.map((r, i) => (
                      <span key={r.player_id}>
                        {i > 0 && ", "}
                        <button className="link-button" onClick={() => setSelected(r.player_id)}>{teamNames.get(r.team_id) || "No team"}</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {admin || head ? <IconButton icon="edit" label="Edit player" className="outline" onClick={() => setEditing({})} /> : <span className="pill">Read only</span>}
            </div>
            <dl className="player-stats">
              {roster.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{player[key] || "—"}</dd></div>)}
            </dl>
            {player.bio && <p>{player.bio}</p>}
            {admin && (
              <div className="player-add-team">
                <select aria-label="Add to another team" value="" onChange={(e) => addToTeam(e.target.value)}>
                  <option value="">+ Add to another team…</option>
                  {teams.filter((t) => t.team_id !== player.team_id && !otherRows.some((r) => r.team_id === t.team_id)).map((t) => (
                    <option key={t.team_id} value={t.team_id}>{teamLabel(t)}</option>
                  ))}
                </select>
                <span className="muted small">Same person, profile and files; their own number and position on each team.</span>
                {addError && <span className="error-text">{addError}</span>}
              </div>
            )}
            {(own || !parent) && (
              <>
                <h3>Player contact</h3>
                <div className="player-contacts">
                  <Contact person={player} title={nameOf(player)} />
                  <div className="player-contact"><strong>Birth date</strong>{player.birth_date || "—"}</div>
                </div>
              </>
            )}
            {links.map((family) => (
              <section key={family.family_id}>
                <div className="players-heading">
                  <h3>Family contacts</h3>
                  {admin ? (
                    <IconButton icon="edit" label="Edit contacts" className="outline" onClick={() => setEditing({ family })} />
                  ) : (
                    <a className="btn btn-sm" href={workspaceHref(site.site_id, "parent", "family")}>Edit in My Family</a>
                  )}
                </div>
                <div className="player-contacts">
                  {[family.parent, ...family.contacts].map((person, i) => <Contact key={i} person={person} />)}
                </div>
                <button className="btn btn-sm" onClick={() => setFiles({ owner: familyFiles(family.family_id), title: "Family", who: "Club admins and this family can download these files." })}>Family files</button>
              </section>
            ))}
            {!links.length && (
              <>
                <h3>Family contacts</h3>
                <div className="player-contacts">
                  {(player.guardians || []).map((person, i) => <Contact key={i} person={person} />)}
                  {!player.guardians?.length && <span className="muted">No contacts shared.</span>}
                </div>
              </>
            )}
            {(own || !parent) && (
              <button className="btn" onClick={() => setFiles({ owner: playerFiles(player.player_id), title: nameOf(player), who: "Club admins, assigned coaches and linked families can download these files." })}>
                {admin ? "Player files & activity" : "Player files"}
              </button>
            )}
          </article>
        )}
      </div>
      {editing && (editing.family
        ? <ContactsEditor family={editing.family} admin={admin} onSave={saveFamily} onClose={() => setEditing(null)} />
        : <PlayerEditor player={player} teams={teams} admin={admin} onSave={savePlayer} onClose={() => setEditing(null)} />)}
      {files && <FilesModal siteId={site.site_id} {...files} isAdmin={admin} canAdd={own} emptyText="No files yet." onClose={() => setFiles(null)} />}
    </div>
  );
}
