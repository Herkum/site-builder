# Messaging permissions by role

Who can read, post, attach, and remove in team messaging. Source of truth:
`backend/functions/messages/handler.py` (`CHANNELS`, `_club`, `_access`,
`_post`, `_remove`). The summary lives in architecture.md ("Messages");
this page is the full matrix.

## Who is on a team

Membership is worked out from club data on **every request**, never
stored on message rows. One person can hold several roles on a team; their
access is the **union** of those roles.

| Role | How you get it, per team | Not included |
| --- | --- | --- |
| **Coach** | Coach-role staff whose email is in the team's `coach_emails` | Coach-role staff not assigned to the team |
| **Team Manager** (a coach's channels and posting, shown as Team Manager) | Team Manager-role staff in the team's `manager_emails` | Team Managers not assigned to the team |
| **Parent** | Sign-in email (family `parent`, or a contact with `can_sign_in`) of an **open** family (`family_open`) with a child on the team | Contacts without `can_sign_in`; closed families (`sign_in: off`, `access_until` passed) |
| **Team Parent** | A **Parent** of the team whose email is in `team_parent_emails`. Always a Parent too | A flagged email that is no longer a parent of the team (stale flag grants nothing) |
| **Player** | A player on the team signing in with their own `email`, 13+ by `birth_date` or `sign_in_allowed` (`player_may_sign_in`) | Under-13 players without approval; players on no team |
| **Admin** | Admin staff of the club | Not a team member: reads everything, posts only through a membership of their own |

Everyone else on **staff**, and parents whose children aren't on a team,
have Messages with only their own club announcements (`club`/`inbox`:
read only, seen by them alone) and their notification choices. **Disabled**
people (Edit Access: Staff `disabled` or an AccessBlocks row) are in no
team, are not admins and get 404 on `GET .../messages`, like anyone who
isn't in the club.

## Channel matrix

A channel is who a message goes to; in the inbox its messages are mail
threads by subject (architecture.md, Messages). A thread is readable and
answerable by whoever can read and post in its channel.

R = reads, P = reads and posts, — = no access.

| Channel (`id`) | Coach | Team Parent | Parent | Player | Admin (not a member) |
| --- | --- | --- | --- | --- | --- |
| Announcements (`announcements`) | P | P | R | R | R |
| Parents & Coaches (`team`) | P | P (as Parent) | P | — | R |
| Parents (`parents`) | — | P (as Parent) | P | — | R |
| Coaches & Team Parents (`coaches`) | P | P | — | — | R |
| Coaches (`coaches_only`): the team's coaches and Team Managers | P | — | — | — | R |
| Players + Coaches (`players`), only when `players_group` is on, never 13U and younger | P + attach | — | — | P | R |
| Chosen people (`dm-<id>`) | P (own) | P (own) | P (own) | — | R (all) |

Notes:

- **Team Parent = Parent + extras**: everything a Parent has, plus posting
  in Announcements and the Coaches & Team Parents channel.
- **Players + Coaches** exists only where an admin turned on
  `players_group` (Teams). Switched off, members lose it entirely;
  admins can still read old messages (it shows only if it has any).
- **No Players + Coaches group for 13U and younger.** A division naming such
  an age (`13U`, `U12`, `U-10`, `Under 13`, `12 & Under`;
  `division_age`/`players_group_allowed` in common.py, `divisionAge`/
  `playersGroupAllowed` in `frontend/src/teams.js`) can't turn it on, and
  a team can't move to such a division with it on (teams Lambda, 400).
  A flag left on from before counts as off (same as switched off above).
  Divisions without an age (`Varsity`, blank) may have one. Only the
  division is checked, not the team name or players' ages.
- **An admin who is also a member** (say, a coach on the team) gets that
  role's access on that team, with `joined: true` and unread counts; on
  other teams they read as an admin (`joined: false`, no unread counts).

## Messages to chosen people (`dm-<id>`)

- Between two or more **adults on the same team** (up to 50 recipients):
  Coach or Parent (Team Parents count as Parents), in any mix.
- **Never a player by name**, from anyone. Players talk only in Players +
  Coaches.
- Started by posting with `channel: "direct"` and `to` = one opaque person
  id (`_person_id`) or a list of them; the id is `dm-<hash of team + every
  email>`, so the same people always share the same one. Everyone in it
  sees who else is.
- Someone who leaves the team (family closed, coach unassigned, disabled)
  is out of it. The rest go on while **at least two** are left; the last
  one can only read.
- Admins read every one of every team; they can't post in them.
- Picked from different teams (New message, All groups), people get one
  thread for each team (`sharedBy`, mail.js).

## Actions

| Action | Who |
| --- | --- |
| See a team in Messages | Members of the team; admins see every team |
| Read a channel | Its readers (matrix above); admins always |
| Post | Its posters, while the season is open |
| Attach files (PDF, JPEG, PNG, 10 MB, 5 per message) | Coaches, in Players + Coaches only |
| Download an attachment (5-minute link, logged in FileLog) | Anyone who reads the channel, admins included |
| Remove a message | The writer (own messages) or any admin; the remover must be able to read the channel. Text is blanked, the row kept (`removed_by` writer/admin), attachments deleted (every version) |
| See the team's people list (to write to chosen people) | Adult members (coaches, parents); shows name and role only, never emails |
| Unread counts | Channels you've joined as a member; your own posts count as read |

## Season end

Based on the team's season `end_date` in the club's time zone:

| State | When | Effect |
| --- | --- | --- |
| Open | No end date, or today ≤ end date | Normal |
| Closed | Up to `RETENTION_DAYS` (90) after the end | **Read-only** for everyone; removing still works |
| Expired | After that | Hidden; the daily cleanup deletes messages, conversations, read markers and files |

Teams that no longer exist are cleaned up the same way. Uploads never
attached to a message are deleted after a day.

## Privacy

- Responses carry opaque person ids and names, **never sign-in emails**.
- A member with no name on file shows as their role ("Coach", "Parent").
- Players never see parent-only channels; parents never see Players +
  Coaches.
- Email and text notifications of a conversation say who wrote and where,
  never what, and go only to people who turned them on. Announcements go
  whole, the way each person chose (architecture.md, Announcements).
- Adults and staff pick for themselves (Messages › Notifications; My
  Family), a family's original parent for the children. Players have no
  choices of their own.
