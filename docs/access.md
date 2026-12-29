# Access: how it's assigned and what each role can do

Covers every role in a club: who grants it, where, how it ends, and what
it allows. Details and edge cases live in architecture.md ("Clubs, staff,
and roles", "Family roles", "Player and family permissions", "Disabling
access"); messaging has its own matrix in `docs/messaging.md`. **The
Lambdas decide what each role may do**; the editor's tiles
(`frontend/src/workspaces.js`) only follow them.

## Two kinds of access

| Kind | Roles | Stored as | Checked by |
| --- | --- | --- | --- |
| **Staff** | Admin, Club Manager, Web Builder, Content Editor, Team Manager, Coach, Accounting | A Staff row (club + email, `roles`) | `staff_member()`, `club_for_role()`: not staff = 404 |
| **Family** (and other tags) | Parent, Team Parent, Player, Sponsor, Scorekeeper | Nothing of its own: worked out from Families, Players and Teams rows on every request | `caller_families()`, the family Lambda's `_access`, sites' `_family_roles` (the Family table is only an index) |

Every role needs a **verified email** (JWT `email` + `email_verified`) that
matches the club data. One person can hold several roles, staff and
family, in the same club; they get the union, and Home shows the tiles of
all of them.

**Granting access writes club data and emails an invite** ("You've been
added": new staff, and sign-in emails new on a family; test mode sends it
to the test inbox). The person sees the club the next time they sign in
(or sign up) with that email, so someone can be given access before they
have an account. Step-by-step workflows per role: `docs/workflows/`.

## How access is assigned

| Access | Granted by | Where | Rules | Ends when |
| --- | --- | --- | --- | --- |
| **Admin of a new club** | Whoever creates it, or buys it once clubs have a price, or a Platform Admin lets set one up free (also its Club Manager) | Home, new club (`POST /sites`); or My Clubs, Buy a club | Only Club Managers (someone on no club's staff starts as one), up to 3 clubs per account (no limit once real money is paid); with `platform_admins` set the club can't publish until a platform admin approves it | Another admin removes the role (never the last admin) |
| **Platform admin** (outside any club) | Terraform `platform_admins` (terraform.tfvars) | `#/platform` (Platform Admin sign-in) | Approves new clubs, takes sites down (with a reason) and restores them; makes and removes an entity's Club Managers (Club Manager and Admin of all its clubs); cancels or resumes a club's subscription; sees every purchase and refunds one; lets someone set up a club free; sees every club's name, address, creator and Club Managers, no club data | Removed from the variable and applied |
| **Staff roles** (Admin, Club Manager, Web Builder, Content Editor, Team Manager, Coach, Accounting) | Admins, every role but Club Manager; Club Managers, the Admin role only, and their entity's Club Managers; Platform Admins, an entity's Club Managers (with Admin) | Edit Access; My Clubs › Organizations; `#/platform` | Club Managers belong to the entity: Club Manager and Admin of every club it has (decided 2026-12-28). It comes only from buying a club, a Platform Admin or the entity's other Club Managers, never Edit Access, which can't take their Admin role either. Club Managers can't change profiles, other roles or access. One or more roles per person; adding writes the Staff row only. Re-adding a disabled person keeps them disabled | Role removed in Edit Access. The last admin can't lose the role or be deleted. Edit Access has no Delete (the API route exists) |
| **Team Manager of a team** | Admins | Teams (`manager_emails`) | Only staff with the Team Manager role | Removed from the team, or loses the role (unassigned from every team) |
| **Coach of a team** | Admins; the team's Team Managers | Teams (`coach_emails`) | Only staff with the Coach role | Removed from the team, or loses the Coach role (unassigned from every team) |
| **Scorekeeper of a team** | Admins; the team's Team Managers | Teams (`scorekeeper_emails`) | Any email, up to 6 a team; not staff (since 2026-12-27); emailed when tagged | Removed from the team (or access disabled) |
| **Parent** | Admins | Parents (family's parent email) | A parent email heads one family per club (`_email_taken`); contacts may be in several | Family `sign_in` off, `access_until` passed (club time zone), email changed, or access disabled |
| **Sign-in contact** (signs in as a Parent) | Admins, or the family's parent | Parents (Contacts, `can_sign_in`); My Family (adding a contact with an email lets them sign in) | Up to 3 contacts; each person in a family needs their own email. Parents can't change a sign-in email already on file | Removed from the family (by an admin or a parent), `can_sign_in` off, or the family's sign-in ends |
| **Family sign-in on/off, end date** | Admins | Parents (Access/Logs: `sign_in`, `access_until`) | Applies to everyone in the family | Admin turns it back on or moves the date |
| **Children linked to a family** | Admins; parents add children; accepting a registration | Parents (Children); My Family, Registration ("Add a child", no team); Registration (Accept puts the child on the team) | Up to 20 per family; parents' new children have no team until the club places them | Admin takes the child out of the family (the player stays on the roster) |
| **Player sign-in** | Automatic at 13+; a parent approves younger players | Player email: admins (Players) or parents (My Family). Approval: parents only (`sign_in_allowed`) | No birth date counts as under 13 (COPPA). Changing the sign-in email clears the approval; `contact_email` doesn't. Admins can't approve | Approval revoked, email cleared or changed, or access disabled |
| **Team Parent** | Admins; the team's Team Managers (Teams) | Parents (family modal, Access/Logs) or Teams (`team_parent_emails`) | Up to 6 per team; must be an active parent with a child on the team when assigned | Active only while still eligible. A stale flag grants nothing, stays until an admin removes it, and works again if eligibility returns |
| **Team membership** (schedule, rosters, messaging) | Nobody directly: follows rosters | Players, Parents, Registration | Coaches from `coach_emails`, Team Managers from `manager_emails` (with a coach's channels); parents from their children's teams; players from their own row | Child moves team, family closes, coach unassigned |
| **Players + Coaches group** | Admins | Teams (`players_group`) | Never for 13U and younger (`docs/messaging.md`) | Admin turns it off, or the division becomes 13U or younger |
| **Volunteer Sign-up manager** | Nobody directly: Team Parents of the team, and admins | Volunteer Sign-up | Comes with the Team Parent flag (their teams) or the Admin role (every team) | The flag or role ends |
| **Disable / enable access** | Admins | Edit Access | Turns off everything the email can do in that club, staff and family, keeping roles and links. You can't disable yourself or the last enabled admin | Admin enables access again |

## What each role can do

### Home tools

What each workspace shows (`WORKSPACES`). A person with several roles sees
each once (a parent who is also staff keeps their family's Players,
Registration and Billing as "My …").

| Role | Tiles |
| --- | --- |
| Admin | Tasks, Activity (audit log), Club Info, Web Builder, Content, Sponsors, Players, Parents, Teams, Registration, Messages, Volunteer Sign-up, Billing, Edit Access |
| Club Manager | Edit Access (the club's Admins only); My Clubs in the account menu (pay for the club each year; Organizations: add and remove its Club Managers). Running the club is its Admin's (decided 2026-12-26) |
| Web Builder | Web Builder |
| Content Editor | Content |
| Coach | Content (their teams' schedule), Players (their teams), Teams (their teams), Messages, Volunteer Sign-up (their teams, read-only) |
| Accounting | Tasks (registrations to review, overdue balances, refunds), Registration (accept, waitlist, decline, notes, discount codes; no fees, no program changes), Billing |
| Team Manager | Teams (coaches, Team Parents, Scorekeepers of their teams), Players (their teams' rosters and files; place accepted children), Messages |
| Scorekeeper | Scores (the games of the teams that tag them, scores only; not staff, no other club data; a coach tagged on another team scores it in Content) |
| Parent | My Family, Players, Messages, Registration, Volunteer Sign-up, Billing (their statement). A family that joined online and isn't approved yet: Registration and Billing only |
| Team Parent | Parent's tiles + My Team (and they post sign-ups from Volunteer Sign-up, create Team Albums, and suggest the team photo for Admin approval) |
| Player | My Profile, Messages |

### Staff permissions

Yes = may change. Read = sees it, can't change it. — = no access.

| Area | Admin | Club Manager | Web Builder | Content Editor | Team Manager | Coach | Scorekeeper | Accounting |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Club Info (name, description, logo, contacts, socials, payments, store, analytics, legal) | Yes | — | Read | Read | Read | Read | — | Read |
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
| Families (Parents screen) and family files | Manage | — | — | — | — | — | — | Read (for Registration) |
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

"Read" for staff means the club GET returns the data to every staff role;
private player fields and guardians are stripped for everyone but admins
and a coach's own teams; families, programs and registrations reach
admins and Accounting only; access blocks admins only (a Coach-only person gets only their teams'
players); families, registrations and access blocks are
admins' only.

### Family permissions

| Area | Parent | Team Parent | Player |
| --- | --- | --- | --- |
| Family record | Own family | Same as Parent | — |
| Family files | Original parent only (download, upload new); not other contacts | Same as Parent | — |
| Team albums | Read their children's teams' | Create for their team; change their own | Read their team's |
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
| Approve a family that joined online (Parents or Tasks: Approve) | Admin | — | — |
| Tasks: families to approve | Admin | — | — |
| Tasks: registrations to review, waitlisted with room | Admin, Accounting | — | — |
| Tasks: overdue balances, refunds to decide | Accounting | — | — |
| Activity (audit log: who changed what) | Admin | — | — |
| Email choices for people on their family; texts on for their own phone only | — | Parent | — |
| Read everyone's email and text choices; record written text consent | Admin | — | — |
| Upload public images | The club's staff | Parents, players (their own photos) | — |
| Registration: register children (sign waivers, answer questions, use a discount code), withdraw until accepted | Yes | Same as Parent | — |
| Registration: pay the fee at registration, plus an optional donation (non-profit clubs) | Own family | Same as Parent | — |
| Billing: their family's statement (balance, charges, payments, credits; no internal notes) | Own family | Same as Parent | — |
| Billing: pay online (all or part of the balance; test mode until Stripe) | Own family | Same as Parent | — |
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
