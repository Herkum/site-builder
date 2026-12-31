# Access: how it's assigned and what each role can do

Use this guide to check who grants access, what each role allows and how
access ends. The backend enforces permissions. The editor uses
[workspaces.js](../frontend/src/workspaces.js) to display the available tools.
See also [role workflows](workflows/README.md) and [messaging](messaging.md).

## How the app determines access

| Kind | Roles | Stored as | Checked by |
| --- | --- | --- | --- |
| **Staff** | Admin, Club Manager, Web Builder, Content Editor, Team Manager, Coach, Accounting | A Staff row (club + email, `roles`) | `staff_member()`, `club_for_role()`: not staff = 404 |
| **Family and other assignments** | Parent, Team Parent, Player, Sponsor, Scorekeeper | Family, player, sponsor and team records | `caller_families()`, `_access` and `_family_roles` verify the underlying records. The Family table indexes them. |

Club access requires a verified email that matches the club's records.
People can hold several roles in one club. Their permissions combine.
For example, each organization's Club Managers also hold the Admin role
in all its clubs. The tables below describe what each role grants on its own.

Staff and family invitations can be sent before the recipient has an
account. The recipient signs in with the invited email. In test mode,
invitations go to the configured test inbox.

## How access is assigned

| Access | Granted by | Where | Rules | Ends when |
| --- | --- | --- | --- | --- |
| **New club** | The creator becomes a Club Manager and Admin | Home or My Clubs | The default free club limit is three per account. When `platform_admins` is set, publishing requires approval. | Organization membership ends |
| **Platform Admin** | Terraform configuration | `platform_admins` in `infra/terraform.tfvars` | Manages approvals, takedowns, organizations, plans and purchases in [Platform](workflows/platform-admin.md) | Terraform applies the updated list |
| **Club Manager** | Club creation, a Platform Admin or an existing Club Manager in the organization | Platform › Management or My Clubs › Organizations | Includes Admin access in every current and future club in the organization. Edit Access cannot remove either role. | Removal from the organization revokes both roles across its clubs |
| **Other staff roles** | Admins grant staff roles. Club Managers can also grant Admin access. | Edit Access | Reassigning roles does not restore disabled access. The last Admin must keep the role. | An Admin removes the role |
| **Sponsor** | A signed-in buyer purchases a sponsorship | Sponsor packages | The Sponsors record must match the buyer's email (`owner_email`). Manually adding a sponsor does not grant access. | The ownership record no longer matches |
| **Team Manager of a team** | Admins | Teams (`manager_emails`) | Only staff with the Team Manager role | Removed from the team, or loses the role (unassigned from every team) |
| **Coach of a team** | Admins; the team's Team Managers | Teams (`coach_emails`) | Only staff with the Coach role | Removed from the team, or loses the Coach role (unassigned from every team) |
| **Scorekeeper of a team** | Admins; the team's Team Managers | Teams (`scorekeeper_emails`) | Any email, up to 6 a team; not staff (since 2026-12-27); emailed when tagged | Removed from the team (or access disabled) |
| **Parent** | Admins | Parents (family's parent email) | A parent email heads one family per club (`_email_taken`); contacts may be in several | Family `sign_in` off, `access_until` passed (club time zone), email changed, or access disabled |
| **Sign-in contact** (signs in as a Parent) | Admins, or the family's parent | Parents (Contacts, `can_sign_in`); My Family (adding a contact with an email lets them sign in) | Up to 3 contacts; each person in a family needs their own email. Parents can't change a sign-in email already on file | Removed from the family (by an admin or a parent), `can_sign_in` off, or the family's sign-in ends |
| **Family sign-in on/off, end date** | Admins | Parents (Access/Logs: `sign_in`, `access_until`) | Applies to everyone in the family | Admin turns it back on or moves the date |
| **Children linked to a family** | Admins; parents add children; accepting a registration | Parents (Children); My Family, Registration ("Add a child", no team); Registration (Accept puts the child on the team) | Up to 20 per family; parents' new children have no team until the club places them | Admin takes the child out of the family (the player stays on the roster) |
| **Player sign-in** | Automatic at 13+; a parent approves younger players | Player email: admins (Players) or parents (My Family). Approval: parents only (`sign_in_allowed`) | The app treats a missing birth date as under 13. Changing the sign-in email clears the approval; `contact_email` doesn't. Admins can't approve | Approval revoked, email cleared or changed, or access disabled |
| **Team Parent** | Admins; the team's Team Managers (Teams) | Parents (family modal, Access/Logs) or Teams (`team_parent_emails`) | Up to 6 per team; must be an active parent with a child on the team when assigned | Active only while still eligible. A stale flag grants nothing, stays until an admin removes it, and works again if eligibility returns |
| **Team membership** (schedule, rosters, messaging) | Nobody directly: follows rosters | Players, Parents, Registration | Coaches from `coach_emails`, Team Managers from `manager_emails` (with a coach's channels); parents from their children's teams; players from their own row | Child moves team, family closes, coach unassigned |
| **Players + Coaches group** | Admins | Teams (`players_group`) | Never for 13U and younger (`docs/messaging.md`) | Admin turns it off, or the division becomes 13U or younger |
| **Volunteer Sign-up manager** | Nobody directly: Team Parents of the team, and admins | Volunteer Sign-up | Comes with the Team Parent flag (their teams) or the Admin role (every team) | The flag or role ends |
| **Disable / enable access** | Admins | Edit Access | Turns off everything the email can do in that club, staff and family, keeping roles and links. You can't disable yourself or the last enabled admin | Admin enables access again |

## What each role can do

### Home tools

Home combines tools across roles. Availability depends on the club's
plan and the family's status. Staff can also edit their own profile.

| Role | Tiles |
| --- | --- |
| Admin | Tasks, Activity (audit log), Club Info, Web Builder, Content, Sponsors, Players, Parents, Teams, Registration, Messages, Team Albums, Volunteer Sign-up, Store, Billing (read-only), Edit Access |
| Club Manager | Edit Access (the club's Admins only); My Clubs in the account menu (pay for the club each year; Organizations: add and remove its Club Managers). Running the club is its Admin's (decided 2026-12-26) |
| Web Builder | Web Builder, Messages |
| Content Editor | Content, Messages |
| Coach | Content (their teams' schedule), Players (their teams), Teams (their teams), Messages, Team Albums, Volunteer Sign-up (their teams, read-only) |
| Accounting | Tasks (registrations to review, overdue balances, refunds), Registration (accept, waitlist, decline, notes, discount codes; no fees, no program changes), Billing, Messages |
| Team Manager | Teams (coaches, Team Parents, Scorekeepers of their teams), Players (their teams' rosters and files; place accepted children), Messages, Team Albums |
| Scorekeeper | Scores (the games of the teams that tag them, scores only; not staff, no other club data; a coach tagged on another team scores it in Content) |
| Parent | My Family, Players, Messages, Team Albums, Registration, Volunteer Sign-up, Billing, Store and Cart. Pending families can use Registration, Billing and Cart. Home hides an empty Cart. |
| Team Parent | Parent tools plus My Team. Team Parents can manage sign-ups, create team albums and submit a team photo for approval. |
| Player | My Profile, Messages, Team Albums |
| Sponsor | My Sponsorship |

### Staff and Scorekeeper permissions

**Yes** allows changes. **Read** permits viewing only. A dash indicates no access through that role.

| Area | Admin | Club Manager | Web Builder | Content Editor | Team Manager | Coach | Scorekeeper | Accounting |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Club Info (name, description, logo, contacts, socials, payments, analytics, legal) | Yes | — | Read | Read | Read | Read | — | Read |
| Transactions › Store (products, prices and sale dates) | Yes | — | — | — | — | — | — | — |
| Own website profile (My Staff Profile: name, title, photo, bio, phone, show on site) | Yes | Yes | Yes | Yes | Yes | Yes | — (not staff) | Yes |
| Pages, Website Style, Publish / Unpublish | Yes | — | Yes | — | — | — | — | — |
| Games: add, schedule (date, time, opponent, place), delete | All teams | — | Read | All teams | Read | Assigned teams | — | Read |
| Games: scores | All teams | — | Read | All teams | Read | Assigned teams | Teams that tag them (Scores) | Read |
| Practices, team events | All teams | — | Read | All teams | Read | Assigned teams | — | Read |
| Club-wide events; linking an event to a sponsor | Yes | — | — | Yes | — | — | — | — |
| News, Locations, Albums | Yes | — | Read | Yes | Read | Read | — | Read |
| Sponsors and sponsor levels | Yes | — | Read | Read (links events) | Read | Read | — | Read |
| Sponsors' posts (name, logo, link, message, events): approve | Yes | — | — | — | — | — | — | — |
| Teams: add, rename, division, Team Managers, Players + Coaches | Yes | — | Read | Read | Read | Read | — | Read |
| Teams: coaches, Team Parents, Scorekeepers | Yes | — | Read | Read | Assigned teams | Read | — | Read |
| Teams: description and photo | Yes | — | — | — | — | Assigned teams | — | — |
| Seasons | Yes | — | Read | Read | Read | Read | — | Read |
| Players: public roster fields | Edit all | — | Read all | Read all | Read assigned teams; place accepted children on them, move between them | Read assigned teams | — | Read all |
| Players: private details, guardian contacts (hidden ones too) | All | — | — | — | Assigned teams (read) | Assigned teams (read) | — | — |
| Player files | Manage all | — | — | — | Assigned teams (read, download) | — | — | — |
| Families (Parents screen) and family files | Manage | — | — | — | — | — | — | Family records for Registration only, no family files |
| Registration: programs (waivers, questions, donation ask), seasons, moves | Yes | — | — | — | — | — | — | Read |
| Registration: fees (program, division, monthly, registration until billed) | Yes | — | — | — | — | — | — | Read |
| Registration: accept / waitlist / decline (accepting bills the fee), notes | Yes | — | — | — | — | — | — | Yes |
| Registration: discount codes | Yes | — | — | — | — | — | — | Yes |
| Billing: bill families, record payments and credits, void, CSV | Read | — | — | — | — | — | — | Yes |
| Team albums (team-only) | Read every team, remove anything | — | — | — | Read their teams' | Read their teams' | — | — |
| Team photo: approve a Team Parent's | Yes | — | — | — | — | — | — | — |
| Volunteer Sign-up: see sign-ups and who's volunteering | Every team | — | — | — | — | Assigned teams | — | — |
| Volunteer Sign-up: post, edit, delete sign-ups; remove volunteers | Every team | — | — | — | — | — | — | — |
| Messages | Read every team, remove any message; post only through their own team role | — | Their own club announcements | Their own club announcements | A coach's channels on assigned teams (`docs/messaging.md`) | See `docs/messaging.md` | — | Their own club announcements |
| Messages: send announcements (now or scheduled) | Whole club or any team | — | — | — | Their teams | Their teams | — | — |
| Edit Access: staff, roles, disable / enable | Yes | Admins only: add someone as Admin, give or take the role, delete an Admin-only row | — | — | — | — | — | — |
| Delete the club | Yes | — | — | — | — | — | — | — |

The [sites Lambda](../backend/functions/sites/handler.py) returns private
player details and guardian contacts to Admins and to Coaches and Team
Managers for their assigned teams. Coaches and Team Managers who also
hold Web Builder access can see public roster fields for other teams.
Admins and Accounting receive family, program and registration records.
Only Admins receive access blocks and family sign-in history.

### Administrative tasks

| Task | Who can perform it |
| --- | --- |
| Approve a family that joined online | Admin |
| Review registrations and waitlists | Admin and Accounting |
| Review overdue balances and refunds in Tasks | Accounting |
| View Activity and access blocks | Admin |
| Review club contact preferences and record written text consent | Admin |

### Family permissions

An eligible contact for Billing is a spouse, mother or father. Adults
manage their own notification preferences. Staff can upload public images.
Parents and players can upload profile photos within their permissions.

| Area | Parent | Team Parent | Player |
| --- | --- | --- | --- |
| Family record | Own family | Same as Parent | — |
| Family files | Original parent only (download, upload new); not other contacts | Same as Parent | — |
| Team albums | View albums for their children's teams | Create for their team; change their own | View their team's albums |
| Team photo | — | Upload one; public after an Admin approves | — |
| Statement, paying, Cart | Original parent, and contacts who are its Spouse, Mother or Father | Same as Parent | — |
| Own contact details (name, phone, contact email, visibility) and email/text choices | Self (each adult) | Same as Parent | Self |
| Relationship (pick list: Spouse, Mother, Father, Grandparent, Guardian, Other; one Spouse) | Original parent only, for everyone | Same as Parent | — |
| Contacts who don't sign in (details, choices); add or remove contacts; add children (no team) | Original parent only (a contact can remove themselves) | Same as Parent | — |
| Change sign-in emails on file, sign-in settings, teams | — | — | — |
| Children's profiles: roster details, phone, contact email, photo, email/text choices | Original parent only (other contacts read) | Same as Parent | Self |
| Name, birth date, team, bio | — | — | — |
| Player's sign-in email | Linked children | Same as Parent | — |
| Approve / revoke an under-13 child's sign-in | Original parent only | Same as Parent | — |
| Player files | Linked children, original parent only (download, upload new) | Same as Parent | — |
| Teammates | Public roster details; guardian contacts they shared | Same as Parent | — |
| Schedule | Children's teams + club-wide events | Same as Parent | Own team + club-wide events |
| Manage team events (not games, practices or club-wide events) | — | Their flagged teams | — |
| My Team: the team's shared contacts | — | Their flagged teams | — |
| Volunteer Sign-up: see the team's sign-ups and who's volunteering (names) | Children's teams | Same as Parent | — |
| Volunteer Sign-up: take a spot, drop out (until the date) | Children's teams | Same as Parent | — |
| Volunteer Sign-up: post, edit, delete sign-ups; remove volunteers | — | Their flagged teams | — |
| Join the club online (Join form: their own family, children on no team); until approved only Registration and paying for it | Anyone signed in whose email the club doesn't have | — | — |
| Registration: register children (sign waivers, answer questions, use a discount code), withdraw until accepted | Yes | Same as Parent | — |
| Registration: pay the fee at registration, plus an optional donation (non-profit clubs) | Own family | Same as Parent | — |
| Billing: family statement (balance, charges, payments and credits) | Original parent or eligible contact | Same as Parent | — |
| Billing: pay online (all or part of the balance; test mode until Stripe) | Original parent or eligible contact | Same as Parent | — |
| Messages | See `docs/messaging.md` | See `docs/messaging.md` | See `docs/messaging.md` |
| Messages: send announcements (now or scheduled) | — | Their team | — |
| Replace, rename, delete files; activity logs; old versions | — | — | — |

Privacy rules that apply to every family role: `hide_contact` hides a
person from other parents (Team Parents too); teammates' private phone,
email, birth date and documents never reach parents; photos are public,
files private. Full table: architecture.md, "Player and family
permissions".

## Checklist for a new role or permission

- Enforce it in the Lambda; tiles and buttons are presentation only.
- Check disabled access (`staff_member()` / `club_for_role()` for staff,
  `access_blocked()` before any family role).
- Never grant from the Family table alone: re-check the family, player or
  team row.
- Update this page, architecture.md's API table, and `workspaces.js`.
