# Role workflows

One page and one diagram per role: what each person does, in order, and
where in the app. The diagrams are drawn by `make_diagrams.py` (edit its
`ROLES`, then `python3 docs/workflows/make_diagrams.py`); keep each page's
numbered steps in step with its diagram. Permissions in full:
`docs/access.md` and `docs/messaging.md`. **The Lambdas decide what each
role may do**; these pages describe it.

Dashed amber boxes are **planned, not built** (TODO.md, "Members and
portal"). The grey **Can see (read-only)** column (and section on
each page) is what the role sees but can't change: what the Lambdas
return to it, though some of it ("Club data") shows only where a screen
uses it, such as the preview or a block.

![Who grants each role](overview.svg)

| Role | Page | Kind | In short |
| --- | --- | --- | --- |
| Platform Admin | [platform-admin.md](platform-admin.md) | Platform | Its own sign-in; approves new clubs, takes sites down, adds and removes Club Managers. Planned: their purchases |
| Club Manager | [club-manager.md](club-manager.md) | Staff | Planned: pays for clubs (Admin of each) and manages their Admins, nothing else. Today runs the club like an Admin |
| Admin | [admin.md](admin.md) | Staff | Club Info, staff and roles, programs, fees, store, sponsors. Planned: approves sponsors' posts; can't create clubs; Billing read-only (give them Accounting to change it) |
| Web Builder | [web-builder.md](web-builder.md) | Staff | Website pages, look and publishing |
| Content Editor | [content-editor.md](content-editor.md) | Staff | News, every team's schedule, albums. Planned: sponsors move to the Admin |
| Accounting | [accounting.md](accounting.md) | Staff | Billing, discount codes, fees. Planned: no fees; manages registrations |
| Scorekeeper | [scorekeeper.md](scorekeeper.md) | Staff (planned: not staff) | Every team's games and scores. Planned: tagged per team; scores of those teams' scheduled games only |
| Team Manager | [team-manager.md](team-manager.md) | Staff | On assigned teams, what coaches and parents can't: places accepted kids; assigns coaches, Team Parents, Scorekeepers; coach's channels and private details; player files. Doesn't create teams |
| Coach | [coach.md](coach.md) | Staff | Their teams: roster, schedule, messages, no player files |
| Team Parent | [team-parent.md](team-parent.md) | Family | A parent who messages the team and runs its volunteer sign-ups. Planned: the team's own photo albums and team photo |
| Parent | [parent.md](parent.md) | Family | Joins, registers children, pays, manages contacts |
| Alternate Contact | [alternate-contact.md](alternate-contact.md) | Family | Signs in to see the family; manages their own contact info. Planned: no files; statement only for a spouse, mother or father |
| Player (child) | [player.md](player.md) | Family | Own profile, team schedule, team announcements |
| Sponsor | [sponsor.md](sponsor.md) | Public (planned) | Buys a sponsorship; posts a message and events the Admin approves, locked once posted |
| Supporter | [supporter.md](supporter.md) | Signed in, no role | Donates or supports, buys store items; planned: buys a sponsorship. Every payment needs a login |
| Visitor | [visitor.md](visitor.md) | Public | Browses only; paying or joining starts with signing in |

## Things every signed-in person does

- **Sign up and sign in**: email and password (Cognito); the email must be
  verified before any club shows. With a yearly price set, the sign-in page
  has **Buy a club** and **Club Manager sign-in**. One account can hold several roles in
  several clubs; Home shows one club at a time with the tiles of all of
  them.
- **Invites**: adding staff, or a new sign-in email on a family, emails
  "You've been added" (test mode: to the test inbox). Access works before
  the person has an account.
- **My Staff Profile** (every staff member): name, title, photo, bio,
  phone, whether they show on the website (Scorekeeper-only: name).
- **Losing access**: a role removed, a family's sign-in turned off or
  ended, or **Disable access** (Edit Access) for everything in that club.
  Planned: a club whose yearly subscription isn't renewed stops for
  everyone after a 30-day grace period (the Club Manager can still renew)
  and is deleted after a year without renewal.
