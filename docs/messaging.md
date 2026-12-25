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
| **Parent** | Sign-in email (family `parent`, or a contact with `can_sign_in`) of an **open** family (`family_open`) with a child on the team | Contacts without `can_sign_in`; closed families (`sign_in: off`, `access_until` passed) |
| **Team Parent** | A **Parent** of the team whose email is in `team_parent_emails`. Always a Parent too | A flagged email that is no longer a parent of the team (stale flag grants nothing) |
| **Player** | A player on the team signing in with their own `email`, 13+ by `birth_date` or `sign_in_allowed` (`player_may_sign_in`) | Under-13 players without approval; players on no team |
| **Admin** | Admin staff of the club | Not a team member: reads everything, posts only through a membership of their own |

Nobody else is in messaging: **Web Builder** and **Content Editor** staff
see nothing unless they also hold one of the roles above. **Disabled**
people (Edit Access: Staff `disabled` or an AccessBlocks row) are in no
team and are not admins. Someone with no team and no admin role gets 404
on `GET .../messages`.

## Channel matrix

R = reads, P = reads and posts, — = no access.

| Channel (`id`) | Coach | Team Parent | Parent | Player | Admin (not a member) |
| --- | --- | --- | --- | --- | --- |
| Announcements (`announcements`) | P | P | R | R | R |
| Parents & Coaches (`team`) | P | P (as Parent) | P | — | R |
| Parents (`parents`) | — | P (as Parent) | P | — | R |
| Coaches & Team Parents (`coaches`) | P | P | — | — | R |
| Players + Coaches (`players`), only when `players_group` is on, never Under-14 | P + attach | — | — | P | R |
| One-to-one (`dm-<id>`) | P (own) | P (own) | P (own) | — | R (all) |

Notes:

- **Team Parent = Parent + extras**: everything a Parent has, plus posting
  in Announcements and the Coaches & Team Parents channel.
- **Players + Coaches** exists only where an admin turned on
  `players_group` (Edit Teams). Switched off, members lose it entirely;
  admins can still read old messages (it shows only if it has any).
- **No Players + Coaches group for Under-14 teams.** A division naming an
  age of 14 or younger (`14U`, `U12`, `U-10`, `Under 14`, `12 & Under`;
  `division_age`/`players_group_allowed` in common.py, `divisionAge`/
  `playersGroupAllowed` in `frontend/src/teams.js`) can't turn it on, and
  a team can't move to such a division with it on (teams Lambda, 400).
  A flag left on from before counts as off (same as switched off above).
  Divisions without an age (`Varsity`, blank) may have one. Only the
  division is checked, not the team name or players' ages.
- **An admin who is also a member** (say, a coach on the team) gets that
  role's access on that team, with `joined: true` and unread counts; on
  other teams they read as an admin (`joined: false`, no unread counts).

## One-to-one conversations

- Only between two **adults on the same team**: Coach or Parent (Team
  Parents count as Parents). Coach-coach, coach-parent and parent-parent
  are all allowed.
- **Players never have one-to-ones**: no message to a single player, from
  anyone. Players talk only in Players + Coaches.
- Started by posting with `channel: "direct"` and `to` = the other
  person's opaque id (`_person_id`); the id is `dm-<hash of team + both
  emails>`, so the same pair always lands in the same conversation.
- Both can post **only while both are still adults on the team**; if
  either leaves (family closed, coach unassigned, disabled), it becomes
  read-only for the one left.
- Admins read every one-to-one of every team; they can't post in them.

## Actions

| Action | Who |
| --- | --- |
| See a team in Messages | Members of the team; admins see every team |
| Read a channel | Its readers (matrix above); admins always |
| Post | Its posters, while the season is open |
| Attach files (PDF, JPEG, PNG, 10 MB, 5 per message) | Coaches, in Players + Coaches only |
| Download an attachment (5-minute link, logged in FileLog) | Anyone who reads the channel, admins included |
| Remove a message | The writer (own messages) or any admin; the remover must be able to read the channel. Text is blanked, the row kept (`removed_by` writer/admin), attachments deleted (every version) |
| See the team's people list (to start a one-to-one) | Adult members (coaches, parents); shows name and role only, never emails |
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
- No email or SMS notifications yet (TODO.md).
