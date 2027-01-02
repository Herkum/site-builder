# Team Manager (the club app)

**Status: waiting** (after Platform Admin; TODO.md). Inventory only: the
checklist is filled in when this component becomes active.

Everything a club's staff and families use day to day: Home, teams,
seasons, players, families, schedule, registration, billing records,
messages and announcements, sign-ups, albums, files, sponsors, tasks,
activity, the family portal, and the Web Builder with publishing. Named
after the product, not the Team Manager staff role (which is one part of
it). Rules: [docs/architecture.md](../docs/architecture.md) and
[docs/rendering.md](../docs/rendering.md).

This is most of the codebase, so it will be split again when it becomes
active (for example Club operations, Family portal, Communications, Web
Builder and publishing).

## Where the code is today

### Backend

- Lambdas: `albums`, `audit`, `billing` (records; checkouts are Payment
  Processing), `contacts`, `families`, `family`, `files`, `locations`,
  `media`, `messages`, `news`, `pages`, `players`, `publish` (with
  `renderer.py`, 3,970 lines), `registrations`, `schedule`, `seasons`,
  `signups`, `sponsors`, `staff`, `tasks`, `teams`, `uploads`.
- The sites Lambda's club routes: `GET/PUT/DELETE /sites/{id}`, `GET
  .../usage`, the domain routes (`domains.py`, `domain_buy.py` shared with
  Club Manager).
- Sign-in: `signin`, `authorizer`, `impersonate` (dev), `common/session.py`.
- `backend/common/common.py` and `constants.py`: shared by every Lambda.

### Frontend

- Home and navigation: `App.jsx`, `Dashboard.jsx`, `ClubHome.jsx`,
  `TopBar.jsx`, `home.js`, `workspaces.js`.
- Club screens: `Editor.jsx`, `ClubSections.jsx` (2,278), `PlayersPage.jsx`,
  `RegistrationAdmin.jsx`, `Billing.jsx` (1,468; its checkout parts are
  Payment Processing), `Messages.jsx`, `SendMessage.jsx`, `Signups.jsx`,
  `TeamAlbums.jsx`, `Sponsors.jsx`, `Tasks.jsx`, `Activity.jsx`,
  `ClubInfo.jsx`, `StaffProfile.jsx`.
- Family portal: `FamilyPortal.jsx`, `Registration.jsx`, `Cart.jsx`,
  `JoinClub.jsx`, `MySponsorship.jsx`, `Scores.jsx`, `Give.jsx`.
- Web Builder: `components/builder/*`, `Preview.jsx`, `BlockMenu.jsx`,
  `Fields.jsx`, `WebsiteStyleSections.jsx`, `render/render.js` (3,727,
  byte-for-byte with `renderer.py`), `shared/site.css`.
- Shared building blocks: `ui.js`, `RecordSection.jsx`, `HomeLook.jsx`,
  `Modal.jsx`, `common.js`, `constants.js`, `format.js` (used by every
  component).

### Tests

- Backend: most of `test_handlers.py`, `test_workflows.py` (every role
  workflow but Platform Admin and Club Manager), `test_registrations.py`,
  `test_renderer_parity.py`, `test_site_css.py`, `test_domains.py`, the
  script tests.
- Frontend unit: `scripts/*.test.js`.
- Browser: most of `e2e/roles/`.

## Checklist (when active)

- [ ] Decide the sub-parts and their order.
- [ ] Shared building blocks (`ui.js`, `common.js`, `common.py`) stay shared:
      decide their home before copying any screen.
- [ ] Then the copy / test / switch / remove steps as in
      [Platform Admin](../platform-admin/architecture.md#checklist), one
      sub-part at a time.
