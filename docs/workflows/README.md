# Role workflows

Each guide pairs a numbered workflow with a diagram. The backend enforces
[access permissions](../access.md) and [messaging permissions](../messaging.md).
The read-only sections include data that may appear only in a preview or block.

![Who grants each role](overview.svg)

| Role | Access | Responsibilities |
| --- | --- | --- |
| [Platform Admin](platform-admin.md) | Platform | Approves clubs, manages organizations and plans, reviews purchases and handles refunds. |
| [Club Manager](club-manager.md) | Staff | Manages subscriptions and organization membership. Also holds Admin access in each club. |
| [Admin](admin.md) | Staff | Manages club operations, fees, staff, sponsors and website addresses. Can view Billing. |
| [Web Builder](web-builder.md) | Staff | Designs pages and publishes the website. |
| [Content Editor](content-editor.md) | Staff | Maintains news, schedules, locations and public albums. |
| [Accounting](accounting.md) | Staff | Updates Billing, manages discount codes and reviews registrations. Only Admins set fees. |
| [Scorekeeper](scorekeeper.md) | Team assignment | Enters scores for scheduled games on assigned teams. |
| [Team Manager](team-manager.md) | Staff | Assigns team roles, places accepted players and accesses player files for assigned teams. |
| [Coach](coach.md) | Staff | Manages assigned teams’ schedules and messages. Can view rosters but cannot access player files. |
| [Team Parent](team-parent.md) | Family | Coordinates volunteer sign-ups, manages team albums and submits team photos for approval. |
| [Parent](parent.md) | Family | Registers children, manages contacts and pays family bills. |
| [Alternate Contact](alternate-contact.md) | Family | Manages personal details. Only a spouse, mother or father can also see the statement. No file access. |
| [Player](player.md) | Family | Views a personal profile, team schedule, announcements and team albums. |
| [Sponsor](sponsor.md) | Online purchase | Submits a listing, message and events for Admin approval. |
| [Supporter](supporter.md) | Signed in | Donates, buys store items or purchases a sponsorship. |
| [Visitor](visitor.md) | Public | Browses the website. Joining or paying requires sign-in. |

## Sign-in and access

- Sign in with a verified email using a password or an enabled provider.
  Home combines all roles for the selected club.
- Staff and family invitations can precede account creation. Sign in with
  the invited email to access the club. In test mode, invitations go to
  the configured test inbox.
- Staff can update **My Staff Profile**. A Scorekeeper assignment alone
  does not create a staff profile.
- Removing a role or ending family sign-in revokes the corresponding access.
  **Disable access** blocks the email across the entire club.
- After a paid subscription expires, the club has a 30-day grace period.
  Access stops after that period. Club Managers can renew unless a Platform
  Admin has canceled renewal. An unrenewed club is scheduled for deletion
  one year after expiration.

## Updating diagrams

Edit `ROLES` in [make_diagrams.py](make_diagrams.py), then run
`python3 docs/workflows/make_diagrams.py` from the repository root.
Keep the step numbers in each guide aligned with its diagram.
