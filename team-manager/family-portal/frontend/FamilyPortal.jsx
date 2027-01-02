// COPY of frontend/src/components/FamilyPortal.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useCallback, useEffect, useState } from "react";
import {
  ACTIONS, FAMILY_ROLES, MAX_CONTACTS, WORKSPACES, api, cartCount, currentAction, currentEmail, familyFiles,
  clubRow, formatDate, gameMatchup, gameResult, guardianExtraFields, localDate, localRow, openActions, playerFiles, prefersLabel, pullCart,
  relationshipField, replaceIn, seesFiles, seesStatement, setClubZone, teamLabel, timeRange, todayIso, useCart,
  workspaceBySlug, workspaceHref,
} from "../../../frontend/src/common.js";
import { ConfirmModal, FieldList, IconButton, ImageField, RecordSection, ScreenBar } from "../../../frontend/src/components/ui.js";
import ContactPreferences from "../../communications/frontend/ContactPreferences.jsx";
import PlayersPage, { Contact, EditDetails, PlayerEditor } from "../../club-operations/frontend/PlayersPage.jsx";
import { roster } from "../../club-operations/frontend/playerFields.js";
import Registration from "./Registration.jsx";
import Messages from "../../communications/frontend/Messages.jsx";
import Signups from "../../communications/frontend/Signups.jsx";
import TeamAlbums from "../../communications/frontend/TeamAlbums.jsx";
import { StoreSection } from "./StoreOrder.jsx";
import { CartSection } from "./Cart.jsx";
import { FamilyBilling } from "../../club-operations/frontend/Billing.jsx";
import { FilesModal } from "../../club-operations/frontend/PlayerFiles.jsx";

// The family portal (Parents and Players), served by the family
// Lambda, in the Editor's shell.

const fullName = (p) => [p.first_name, p.last_name].filter(Boolean).join(" ") || "Player";

// Where a game, practice or event is: a link to Google Maps when it has an
// address, as on the website.
function Place({ row, places }) {
  const saved = places[row.location_id];
  const name = saved?.name || row.location;
  const address = saved ? saved.address : row.address;
  if (!name && !address) return null;
  return (
    <div className="muted small">
      {address ? (
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">
          {name || address}
        </a>
      ) : (
        name
      )}
    </div>
  );
}

function ScheduleList({ schedule, teamId, locations, limit = 12 }) {
  const today = todayIso();
  const places = Object.fromEntries((locations || []).map((l) => [l.location_id, l]));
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
            <strong>{formatDate(localDate(g))}</strong>
            {g.time ? <div className="muted small">{timeRange(g)}</div> : null}
          </span>
          <span>
            {gameMatchup(g)}
            {g.kind === "event" && !g.team_id && <span className="muted small"> · every team</span>}
            {gameResult(g) !== "—" && <span className="pill">{gameResult(g)}</span>}
            <Place row={g} places={places} />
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

// My Family, laid out like Players: people and children in a directory,
// details beside, edits in modals. Sign-in emails on file and sign-in
// settings stay with admins.
const PERSON_FIELDS = ["name", "relationship", "phone", "contact_email"];
const blankContact = { name: "", relationship: "", email: "", phone: "", contact_email: "", hide_contact: false };
const blankChild = { first_name: "", last_name: "", birth_date: "" };
const personForm = (p) => ({ ...Object.fromEntries(PERSON_FIELDS.map((f) => [f, p[f] || ""])), hide_contact: p.hide_contact === true,
  prefers: p.prefers || "", emergency: p.emergency === true });
// `head`: the family's original parent, who alone sets relationships.
const personFields = (email, { relationship = "", head = true } = {}) => [
  { name: "name", label: "Name", type: "text", half: true },
  relationshipField(relationship, { disabled: !head }),
  { name: "phone", label: "Phone", type: "text", half: true },
  { name: "contact_email", label: "Contact email", type: "text", half: true, placeholder: email || "If different from the sign-in email" },
  ...guardianExtraFields(),
  { name: "hide_contact", type: "checkbox", text: "Hide phone and email from other families" },
];
const signsIn = (person, i) => i === 0 || person.can_sign_in;

// `own`: may edit their details (their own, or the original parent for
// contacts who don't sign in); `head`: sets the relationship. The original
// parent opening a contact who signs in sets only that.
function PersonModal({ person, index, own, head, onSave, onClose }) {
  const [values, setValues] = useState(() => personForm(person));
  const fields = own ? personFields(person.email, { relationship: person.relationship, head }) : [relationshipField(person.relationship, { half: false })];
  const changes = () => {
    const { relationship, ...rest } = values;
    const sent = own ? (head ? values : rest) : { relationship };
    return index === 0 ? { parent: sent } : { contacts: { [index - 1]: sent } };
  };
  return (
    <EditDetails title={person.name || (index ? "Contact" : "Parent")} onClose={onClose} onSave={() => onSave(changes())}>
      <p className="muted small">
        {!own ? "They manage their own details; you set their relationship to the family (a Spouse, Mother or Father also sees the statement)." :
          signsIn(person, index) ? `Signs in with ${person.email || "—"}. Ask a Club Manager to change a sign-in email.` : "Gets club updates; doesn't sign in."}
      </p>
      <FieldList fields={fields} values={values} onChange={setValues} />
    </EditDetails>
  );
}

function AddContactModal({ onSave, onClose }) {
  const [values, setValues] = useState({ ...blankContact });
  const fields = [
    ...personFields().slice(0, 2),
    { name: "email", label: "Sign-in email", type: "text", placeholder: "Optional" },
    ...personFields().slice(2),
  ];
  return (
    <EditDetails title="Add a contact" onClose={onClose} onSave={() => onSave({ add_contacts: [values] })}>
      <p className="muted small">With a sign-in email, they can sign in and see your children's details. Files stay yours; a Spouse, Mother or Father also sees the family's statement. One Spouse per family.</p>
      <FieldList fields={fields} values={values} onChange={setValues} />
    </EditDetails>
  );
}

function AddChildModal({ onSave, onClose }) {
  const [values, setValues] = useState({ ...blankChild });
  const fields = [
    { name: "first_name", label: "First name", type: "text", half: true },
    { name: "last_name", label: "Last name", type: "text", half: true },
    { name: "birth_date", label: "Birth date", type: "date", half: true },
  ];
  return (
    <EditDetails title="Add a child" onClose={onClose} onSave={() => onSave({ add_children: [values] })}>
      <p className="muted small">The club puts children on teams, or register them for a program.</p>
      <FieldList fields={fields} values={values} onChange={setValues} />
    </EditDetails>
  );
}

function PersonProfile({ person, index, family, multiple, onEdit, onRemove, onFiles }) {
  return (
    <article className="player-profile">
      <div className="players-heading">
        <div>
          <h2>{person.name || person.email || (index ? "Contact" : "Parent")}</h2>
          <span className="muted">
            {[person.relationship || (index ? "Contact" : "Parent"), multiple && (family.parent.name || "Family")].filter(Boolean).join(" · ")}
          </span>
        </div>
        <span className="players-actions">
          {index > 0 && onRemove && <IconButton icon="trash" label="Remove contact" className="danger outline" onClick={onRemove} />}
          {onEdit ? <IconButton icon="edit" label="Edit contact" className="outline" onClick={onEdit} /> : <span className="pill">They manage their own details</span>}
        </span>
      </div>
      <dl className="player-stats">
        <div><dt>Phone</dt><dd>{person.phone || "—"}</dd></div>
        <div><dt>Contact email</dt><dd>{person.contact_email || person.email || "—"}</dd></div>
        <div><dt>Sign-in</dt><dd>{signsIn(person, index) ? person.email || "—" : "Doesn't sign in"}</dd></div>
        <div><dt>Other families</dt><dd>{person.hide_contact ? "Hidden" : "Shared"}</dd></div>
        <div><dt>Best way to reach</dt><dd>{prefersLabel(person.prefers) || "—"}</dd></div>
        <div><dt>Emergency contact</dt><dd>{person.emergency ? "Yes" : "No"}</dd></div>
      </dl>
      {family.access_until ? <p className="muted small">Your family's access runs through {formatDate(family.access_until)}.</p> : null}
      {onFiles ? <section>
          <h3>Family files</h3>
          <p className="muted small">Club Managers, Admins and the family's main parent can download these files.</p>
          <button type="button" className="btn" onClick={onFiles}>Family files</button>
        </section> : null}
    </article>
  );
}

function ChildProfile({ siteId, child, team, data, onSaved, onEdit, onFiles }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const first = child.first_name || "your child";

  async function approve(allowed) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      onSaved(await api.updateChild(siteId, child.player_id, { sign_in_allowed: allowed }));
      setMessage(allowed ? `${first} can now sign in.` : `${first} can no longer sign in.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="player-profile">
      <div className="players-heading">
        {child.photo ? <img src={child.photo} alt="" /> : null}
        <div>
          <h2>{fullName(child)}</h2>
          <span className="muted">{team ? teamLabel(team) : "No team yet"}</span>
        </div>
        {onEdit ? <IconButton icon="edit" label="Edit player" className="outline" onClick={onEdit} /> : <span className="pill">The main parent manages this</span>}
      </div>
      <dl className="player-stats">
        {roster.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{child[key] || "—"}</dd></div>)}
      </dl>
      {child.bio ? <p>{child.bio}</p> : null}
      <h3>Player contact</h3>
      <div className="player-contacts">
        <Contact person={child} title={fullName(child)} />
        <div className="player-contact"><strong>Birth date</strong>{child.birth_date ? formatDate(child.birth_date) : "—"}</div>
      </div>
      {child.needs_approval ? <section>
          <h3>Sign-in</h3>
          {child.email ? (
            <label className="checkbox">
              <input type="checkbox" checked={child.sign_in_allowed === true} disabled={busy || !onEdit} onChange={(e) => approve(e.target.checked)} />
              Allow {first} to sign in with {child.email} and see their profile and team schedule.
            </label>
          ) : (
            <p className="muted small">
              {first} is under 13 (or has no birth date on file). To let them sign in, add their sign-in email with the pencil above, then allow it here.
            </p>
          )}
          {message ? <p className="muted small">{message}</p> : null}
          {error ? <p className="error-text">{error}</p> : null}
        </section> : null}
      <section>
        <h3>Upcoming</h3>
        <ScheduleList schedule={data.schedule} teamId={child.team_id} locations={data.locations} />
      </section>
      {onFiles ? <button type="button" className="btn" onClick={onFiles}>Player files</button> : null}
    </article>
  );
}

// My Family's list: one entry per person and per child (a child listed by
// two families once).
function familyEntries(families, children, teamById, multiple) {
  const seen = new Set();
  return families.flatMap((fam) => [
    ...[fam.parent, ...(fam.contacts || [])].map((person, index) => ({
      key: `${fam.family_id}:${index}`, kind: "person", family: fam, person, index,
      name: person.name || person.email || (index ? "Contact" : "Parent"),
      sub: [person.relationship || (index ? "Contact" : "Parent"), signsIn(person, index) ? "Signs in" : "Club updates", multiple && (fam.parent.name || "Family")],
    })),
    ...(fam.player_ids || []).map((id) => children.find((c) => c.player_id === id))
      .filter((c) => c && !seen.has(c.player_id) && seen.add(c.player_id))
      .map((child) => ({
        key: `child:${child.player_id}`, kind: "child", family: fam, child,
        name: fullName(child),
        sub: [child.number && `#${child.number}`, teamById[child.team_id] ? teamLabel(teamById[child.team_id]) : "No team yet", "Your child"],
      })),
  ]);
}

const FILES_WHO = "Club Managers, Admins and the family's main parent can download these files.";

// The chosen person's or child's profile, with what this person may do.
function FamilyEntry({ entry, hasEntries, siteId, data, setData, multiple, rights, setModal, setFiles, askRemove }) {
  const { me, isHead, mayEdit } = rights;
  if (!entry) return <p className="muted">{hasEntries ? "No one matches this search." : "Your family isn't set up yet. Ask a Club Manager."}</p>;
  const { family } = entry;
  const files = seesFiles(family, me);
  if (entry.kind === "person") {
    const editable = mayEdit(family, entry.index) || (isHead(family) && entry.index > 0);
    const removable = isHead(family) || String(entry.person.email || "").trim().toLowerCase() === me;
    return (
      <PersonProfile person={entry.person} index={entry.index} family={family} multiple={multiple}
        onEdit={editable ? () => setModal({ person: entry.person, index: entry.index, family }) : null}
        onRemove={removable ? () => askRemove(entry) : null}
        onFiles={files ? () => setFiles({ owner: familyFiles(family.family_id), title: "Family", who: FILES_WHO }) : null} />
    );
  }
  const teamById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));
  return (
    <ChildProfile siteId={siteId} child={entry.child} team={teamById[entry.child.team_id]} data={data}
      onSaved={(saved) => setData((d) => ({ ...d, children: replaceIn(d.children, "player_id", saved) }))}
      onEdit={isHead(family) ? () => setModal({ child: entry.child }) : null}
      onFiles={files ? () => setFiles({ owner: playerFiles(entry.child.player_id), title: fullName(entry.child), who: FILES_WHO }) : null} />
  );
}

function FamilySection({ siteId, data, setData }) {
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(null);
  const [files, setFiles] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState("");
  const [busy, setBusy] = useState(false);
  const families = data.families || [];
  const multiple = families.length > 1;
  // Each person manages their own details; the family's original parent
  // also those who don't sign in, the children, and who's in the family
  // (family Lambda: is_head, may_edit_person).
  const me = (currentEmail() || "").toLowerCase();
  const lower = (v) => String(v || "").trim().toLowerCase();
  const isHead = (f) => lower(f?.parent?.email) === me;
  const mayEdit = (f, index) => {
    const person = [f.parent, ...(f.contacts || [])][index] || {};
    return lower(person.email) === me || (isHead(f) && index > 0 && !(person.can_sign_in && person.email));
  };
  const teamById = Object.fromEntries(data.teams.map((t) => [t.team_id, t]));

  const entries = familyEntries(families, data.children, teamById, multiple);
  const list = entries.filter((e) => e.name.toLowerCase().includes(search.trim().toLowerCase()));
  const entry = list.find((e) => e.key === selected) || list[0];
  const family = entry?.family || families[0];

  // Every family edit is one save: only the changes it names (the Lambda
  // keeps whatever a body leaves out).
  async function saveFamily(target, { contacts: edits, ...changes }, select) {
    const count = (target.contacts || []).length;
    const body = { family_revision: target.family_revision, ...changes };
    if (edits) body.contacts = Array.from({ length: count }, (_, i) => edits[i] || {});
    const { added_children: addedKids = [], ...saved } = await api.updateMyFamily(siteId, target.family_id, body);
    setData((d) => ({ ...d, families: replaceIn(d.families, "family_id", saved), children: [...d.children, ...addedKids] }));
    if (select === "contact") setSelected(`${saved.family_id}:${(saved.contacts || []).length}`);
    if (select === "child" && addedKids[0]) setSelected(`child:${addedKids[0].player_id}`);
    setSearch("");
  }

  async function remove() {
    setBusy(true);
    setRemoveError("");
    try {
      await saveFamily(removing.family, { remove_contacts: [removing.index - 1] });
      setSelected(`${removing.family.family_id}:0`);
      setRemoving(null);
    } catch (e) {
      setRemoveError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveChild(fields) {
    const child = modal.child;
    const saved = await api.updateChild(siteId, child.player_id, fields);
    setData((d) => ({ ...d, children: replaceIn(d.children, "player_id", { ...child, ...saved }) }));
  }

  const contactCount = (family?.contacts || []).length;
  return (
    <div className="players-page">
      <div className="players-heading">
        <h1>My Family</h1>
      </div>
      <p className="muted">Your family's contacts, children and files. Changes are shared with the club right away.</p>
      <div className="player-layout">
        <aside className="player-directory">
          <input type="search" aria-label="Search family" placeholder="Name" value={search} onChange={(e) => setSearch(e.target.value)} />
          <section className="player-list" aria-label="Family">
            {list.map((e) => (
              <button type="button" key={e.key} aria-pressed={entry === e} onClick={() => setSelected(e.key)}>
                <strong>{e.name}</strong>
                <span>{e.sub.filter(Boolean).join(" · ")}</span>
              </button>
            ))}
            {!list.length && <p className="muted small">No one matches.</p>}
          </section>
          {family && isHead(family) && (
            <div className="player-directory-actions">
              <button type="button" className="btn btn-sm" disabled={contactCount >= MAX_CONTACTS} onClick={() => setModal({ add: "contact" })}>
                + Add contact
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setModal({ add: "child" })}>+ Add child</button>
            </div>
          )}
        </aside>
        <FamilyEntry entry={entry} hasEntries={entries.length > 0} siteId={siteId} data={data} setData={setData} multiple={multiple}
          rights={{ me, isHead, mayEdit }} setModal={setModal} setFiles={setFiles} askRemove={(e) => { setRemoveError(""); setRemoving(e); }} />
      </div>
      {modal?.person ? <PersonModal person={modal.person} index={modal.index} own={mayEdit(modal.family, modal.index)} head={isHead(modal.family)}
          onClose={() => setModal(null)} onSave={(changes) => saveFamily(modal.family, changes)} /> : null}
      {modal?.child ? <PlayerEditor player={modal.child} onSave={saveChild} onClose={() => setModal(null)} /> : null}
      {modal?.add === "contact" && <AddContactModal onClose={() => setModal(null)} onSave={(changes) => saveFamily(family, changes, "contact")} />}
      {modal?.add === "child" && <AddChildModal onClose={() => setModal(null)} onSave={(changes) => saveFamily(family, changes, "child")} />}
      {removing ? <ConfirmModal title="Remove contact" confirmLabel="Remove" busy={busy} error={removeError}
          message={`${removing.name} will lose access to this family. Their own account stays.`}
          onConfirm={remove} onClose={() => setRemoving(null)} /> : null}
      {files ? <FilesModal siteId={siteId} {...files} canAdd emptyText="No files yet." onClose={() => setFiles(null)} /> : null}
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
      {editing ? <PlayerEditor player={editing} self onSave={save} onClose={() => setEditing(null)} /> : null}
      {data.me.map((p) => (
        <article key={p.player_id} className="family-card">
          <div className="players-heading">
            {p.photo ? <img className="image-thumb" src={p.photo} alt="" /> : null}
            <h2>{fullName(p)}</h2>
            <IconButton icon="edit" label="Edit player" className="outline" onClick={() => setEditing(p)} />
          </div>
          <PlayerFacts player={p} team={teamById[p.team_id]} />
          <p>{[p.height, p.weight && `${p.weight} lb`, p.contact_email || p.email, p.phone].filter(Boolean).join(" · ")}</p>
          {p.bio ? <p>{p.bio}</p> : null}
          <h3>Upcoming</h3>
          <ScheduleList schedule={data.schedule} teamId={p.team_id} locations={data.locations} />
        </article>
      ))}
    </div>
  );
}

// A Team Parent uploads or changes the team photo (teams Lambda
// `_suggest_photo`): it goes on the website once an Admin approves it.
function TeamPhoto({ siteId, team, setData }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function suggest(photo) {
    setError("");
    try {
      const saved = await api.updateTeam(siteId, team.team_id, { photo });
      const pending = saved.photo_pending?.src || "";
      setData((d) => ({ ...d, teams: d.teams.map((t) => (t.team_id === team.team_id ? { ...t, photo_pending: pending } : t)) }));
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <section className="team-photo">
      <h3>Team photo</h3>
      {team.photo ? <img className="news-thumb" src={team.photo} alt={`${team.name} team`} /> : <p className="muted small">No team photo on the website yet.</p>}
      {team.photo_pending ? (
        <p className="small">
          Waiting for an Admin to approve your new photo. <a href={team.photo_pending} target="_blank" rel="noreferrer">View it</a>{" "}
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => suggest("")}>Withdraw</button>
        </p>
      ) : (
        <p className="muted small">Upload a new one: it goes on the website once an Admin approves it.</p>
      )}
      <ImageField field={{ crop: 3 / 2, uploadOnly: true }} value="" onBusy={setBusy} onChange={(url) => url && suggest(url)} />
      {error ? <p role="alert" className="error-text">{error}</p> : null}
    </section>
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
        const teamRoster = [...(data.rosters[team.team_id] || [])].sort(
          (a, b) => (Number(a.number) || 999) - (Number(b.number) || 999) || (a.last_name || "").localeCompare(b.last_name || "")
        );
        const events = data.schedule
          .filter((g) => g.kind === "event" && g.team_id === team.team_id)
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
        return (
          <article key={team.team_id} className="family-card">
            <h2>{team.name}</h2>
            <TeamPhoto siteId={siteId} team={team} setData={setData} />
            <h3>Contact list</h3>
            {teamRoster.length === 0 ? (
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
                    {teamRoster.map((p) => (
                      <tr key={p.player_id}>
                        <td>
                          {p.number ? <span className="muted">#{p.number} </span> : null}
                          <strong>{fullName(p)}</strong>
                        </td>
                        <td>
                          {(p.guardians || []).length === 0
                            ? "—"
                            : p.guardians.map((g, i) => (
                                <div
                                  // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
                                  key={i}>
                                  {g.name || "—"}
                                  {g.relationship ? <span className="muted"> ({g.relationship})</span> : null}
                                  {g.phone ? <>
                                      {" · "}
                                      <a href={`tel:${g.phone}`}>{g.phone}</a>
                                    </> : null}
                                  {g.email ? <>
                                      {" · "}
                                      <a href={`mailto:${g.email}`}>{g.email}</a>
                                    </> : null}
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
                      <strong>{formatDate(localDate(g))}</strong>
                      {g.time ? <div className="muted small">{timeRange(g)}</div> : null}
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
              toForm={localRow}
              fromForm={clubRow}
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

// The screen for each family action.
const PORTAL_SECTIONS = {
  registration: ({ data, load }) => <Registration site={data.site} onFamilyChanged={load} />,
  players: ({ data, setData }) => <PlayersPage club={data} setClub={setData} role="parent" />,
  family: ({ siteId, data, setData }) => (
    <>
      <FamilySection siteId={siteId} data={data} setData={setData} />
      <ContactPreferences siteId={siteId} />
    </>
  ),
  me: ({ data, setData }) => <PlayerSection data={data} setData={setData} />,
  team: ({ siteId, data, setData }) => <TeamParentSection siteId={siteId} data={data} setData={setData} />,
  messages: ({ siteId, data, action }) => <Messages siteId={siteId} site={data.site} startTab={action === "send" ? "sent" : undefined} />,
  signups: ({ data }) => <Signups site={data.site} />,
  team_albums: ({ data }) => <TeamAlbums site={data.site} />,
  billing: ({ data }) => <FamilyBilling site={data.site} />,
  cart: ({ data }) => <CartSection site={data.site} />,
  store: ({ data }) => <StoreSection site={data.site} />,
};

function PortalSection(props) {
  const draw = Object.hasOwn(PORTAL_SECTIONS, props.section) ? PORTAL_SECTIONS[props.section] : null;
  return draw ? draw(props) : null;
}

// A parent's section buttons; Cart only while something's in it.
function ParentNav({ siteId, role, actions, section, inCart }) {
  return (
    <nav className="parent-sections" aria-label="Parent sections">
      {actions.filter((key) => key !== "cart" || inCart || section === key).map((key) => (
        <a key={key} href={workspaceHref(siteId, role, key)} aria-current={section === key ? "page" : undefined}
          className={section === key ? "btn btn-sm btn-primary" : "btn btn-sm"}>
          {ACTIONS[key].label}{key === "cart" && inCart ? ` (${inCart})` : ""}
        </a>
      ))}
    </nav>
  );
}

export default function FamilyPortal({ siteId, workspace, action }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const inCart = cartCount(useCart(siteId));

  const load = useCallback(
    () => api.getFamily(siteId).then(setData, (e) => setError(e.message === "not found" ? "This club isn't linked to your email." : e.message)),
    [siteId]
  );
  useEffect(() => {
    load();
  }, [load]);

  const roles = FAMILY_ROLES.filter((r) => data?.roles.includes(r));
  const asked = workspaceBySlug(workspace);
  const role = roles.includes(asked) ? asked : roles[0];
  const me = (currentEmail() || "").toLowerCase();
  if (data?.site) setClubZone(data.site.timezone); // times show in the browser's zone (format.js)
  const statement = !data || (data.families || []).some((f) => seesStatement(f, me)) || data.pending === true;
  const actions = openActions(role, data?.teams.some((team) => team.team_parent), data?.pending === true, statement);
  const section = actions.includes(currentAction(action)) ? currentAction(action) : actions[0];
  // Only someone who sees a statement has a cart (a player, or a contact
  // without the statement, would get 404).
  const hasCart = !!data && statement;
  useEffect(() => {
    if (hasCart) void pullCart(siteId); // they may have filled it on another device
  }, [siteId, hasCart]);

  // Keep the URL on what's shown, so reloads and links land here.
  useEffect(() => {
    if (role && section) window.history.replaceState(null, "", workspaceHref(siteId, role, section));
  }, [siteId, role, section]);

  if (error || (data && !role)) {
    return (
      <div className="centered-page">
        <div className="login-card">
          <p className="error-text">{error || "Ask a Club Manager to check your family sign-in and player links in Parents."}</p>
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
      <ScreenBar site={data.site} name={ACTIONS[section]?.label || ""} role={WORKSPACES[role].label} />
      <main className="club-section">
        {role === "parent" ? <ParentNav siteId={siteId} role={role} actions={actions} section={section} inCart={inCart} /> : null}
        {data.pending ? <p className="family-pending-banner">
            Thanks for joining! The club will approve your family soon. Until then you can register your children and pay for
            registrations; messages, sign-ups and the rest open once you're approved.
          </p> : null}
        <PortalSection section={section} siteId={siteId} data={data} setData={setData} load={load} action={action} />
      </main>
    </div>
  );
}
