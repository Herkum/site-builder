# Team Manager (the club app)

**Status: live since 2027-01-02** (all 4 sub-parts, steps 1-5: checks
passed, deployed, browser tests passed). Step 6 after it has run a while.

Everything a club's staff and families use day to day: Home, teams,
seasons, players, families, schedule, registration, billing records,
messages and announcements, sign-ups, albums, files, sponsors, tasks,
activity, the family portal, and the Web Builder with publishing. Named
after the product, not the Team Manager staff role (which is one part of
it). Rules: [docs/architecture.md](../docs/architecture.md) and
[docs/rendering.md](../docs/rendering.md).

## How it differs from Platform Admin and Club Manager

Its backend was already a Lambda a folder, so each Lambda is copied
**whole** (no routes pulled out of another Lambda, no callgraph), keeps its
name, routes and IAM, and only changes where Terraform packs it from. Its
screens move whole too. So one manifest, [`copies.json`](copies.json),
lists every part's files, and one tool,
[`common/tools/copy_component.py`](../common/tools/copy_component.py), writes
the copies (`copy`) and points the app at them (`switch`).

## Layout (as built)

| Sub-part | Lambdas (`<part>/backend/<name>/`) | Screens (`<part>/frontend/`) |
| --- | --- | --- |
| `communications` | messages (outbox, reminders, team albums), contacts, signups | Messages, SendMessage, sendMessage.js, RecipientPicker, ContactPreferences, Signups, TeamAlbums, Unsubscribe |
| `web-builder` | pages, publish (renderer, sport_art), media, albums, uploads | `builder/*` (18), Preview, PublishReview, BlockMenu, RowMenu, WebsiteStyleSections, websiteStyle.js, blockTypes.js, pageTemplates.js, `render/render.js`, `render/sportArt.js` |
| `club-operations` | teams, seasons, players, families, schedule, news, locations, staff, files, sponsors, tasks, audit, registrations, billing | Editor, ClubSections, PlayersPage, playerFields.js, PlayerFiles, RegistrationAdmin, Billing, storeLinks.js, ClubInfo, Sponsors, Tasks, Activity, StaffProfile, csvGames.js, revenue.js |
| `family-portal` | family | FamilyPortal, Registration, Cart, cartData.js, JoinClub, MySponsorship, Scores, Give, StoreOrder |

60 frontend files and 23 Lambdas. Each copy has a two-line `COPY of …`
header; the rest is its original word for word but for relative import
paths.

**Stay where they are** (every component uses them): the app shell
(`App.jsx`, `main.jsx`, `Dashboard.jsx`, `ClubHome.jsx`, `TopBar.jsx`,
`DevImpersonation.jsx`, `Marketing.jsx`), the building blocks (`ui.js` and
what it re-exports: `Fields`, `RecordSection`, `Modal`, `Icons`, ...),
`common.js` and every `src/*.js` helper it re-exports, `clubInfoFields.js`
(Club Manager and `common/frontend` use it), `shared/site.css` (the build and
Terraform read it there), sign-in (`signin`, `authorizer`, `impersonate`,
`auth.js`), and `backend/common`.

**Sub-parts import each other** (one component): Editor imports every
part's screens, FamilyPortal imports Messages, Billing and PlayersPage,
Billing imports `cartData.js`, ClubInfo and Sponsors import `render.js`.
Other components never import Team Manager, with one existing exception:
Club Manager's My Clubs takes `ReceiptModal` and `TestCardForm` from
Billing (it took them from `frontend/src` before; Payment Processing is
their eventual home).

**Not moved**: the sites Lambda's club routes (`GET/PUT/DELETE
/sites/{id}`, `GET .../usage`, the domain routes). They share a Lambda with
the Home list, the Stripe webhook and the daily jobs, so they need routes
pulled out as Club Manager did: later work.

## Checklist

Nothing below deletes existing code until step 6. After each step, when
asked (team-checks): backend and component tests, frontend unit and
component tests, Ruff and Biome; ESLint any time; browser tests after a
deploy.

1. **Inventory and sub-parts** (done 2027-01-02)
   - [x] The 4 sub-parts above, from the frontend's import graph (who
         imports each file) and the Lambdas' folders.
   - [x] Shared building blocks stay in `frontend/src` and `backend/common`,
         as Platform Admin and Club Manager already import them.
2. **Copy the frontend** (done 2027-01-02): `copy_component.py
   team-manager/copies.json <part> copy`, one part after another. A copy's
   import of a file an earlier part moved points at that copy.
3. **Copy the backend** (done 2027-01-02): the same command copies each
   Lambda folder whole.
4. **Tests** (written and passed 2027-01-02)
   - [x] `tests/drift.test.js`: each listed frontend file has its copy and
         no other file is in a part's folder; each copy equals its original
         but for the header and import paths (which are compared by file
         name).
   - [x] `tests/test_drift.py`: each Lambda's copy has the same `.py` files,
         each its original under the header; a switched part has its copies.
   - [x] No tests copied: the backend tests load a switched part's Lambdas
         from the copies (`COMPONENTS` in `backend/tests/test_handlers.py`,
         from `copies.json`), so all of them, `test_routes.py` included, test
         what will be deployed. The renderer tests (`test_renderer_parity.py`,
         `test_club_sports.py`, `test_site_css.py`, `scripts/render-fixture.mjs`)
         read the copies of `render.js` and the publish Lambda. Frontend unit
         tests that imported a moved file (`autosave.test.js`,
         `revenue.test.js`) import its copy.
   - [x] Lint: `eslint.config.js` and `biome.json` here (like Club
         Manager's, for `*/frontend/**`; `render/` has no size limits, as in
         the editor); Ruff covers `team-manager` (`ruff.toml`: the renderer
         copy's exemption). team-checks runs all of it.
   - [x] Ran 2027-01-02: backend 502, component backend 3/56/231/2,
         frontend unit 102, component frontend 103 (64 Team Manager drift
         tests); Ruff clean; Biome warnings only (the originals' own).
5. **Switch over** (done and deployed 2027-01-02)
   - [x] Frontend: `copy_component.py … <part> switch` rewrote the imports
         of `App.jsx` (the only file changed in `frontend/src`), the copies
         themselves, club-manager's `MyClubs.jsx`, `render-fixture.mjs` and
         two unit tests. Originals (of any component) untouched.
   - [x] Checked: a source-mapped build bundles 59 copies and **no**
         original (the 60th, `builder/EditingHeader.jsx`, was never imported);
         one React. ESLint clean on `team-manager/`, `club-manager/` and
         `npm run lint` (the 3 older warnings, now in the copies too).
   - [x] Backend: each part's `"switched": true` in `copies.json` makes
         `infra/lambda.tf`'s `function_sources` pack its Lambdas from the
         copies and the tests load them. `terraform plan`: 23 Lambdas change
         only `source_code_hash` (the header lines), nothing added or
         destroyed.
   - [x] Deployed 2027-01-02 (the 23 Lambdas; the editor's build was
         byte-identical, so no upload). Browser tests: 84 passed, 1 skipped.
   - **Revert** one part: set its `"switched"` to false (Lambdas and tests
     go back to `backend/functions`), and `git checkout` the frontend files
     its switch changed (listed above); redeploy.
6. **Remove the old code** (after it has run a while)
   - [ ] Delete the 60 originals in `frontend/src` and the 23
         `backend/functions/<name>` folders; `copies.json`'s `switched` flags
         and `COMPONENTS`' Team Manager entries become the only paths (or
         Terraform's default moves); the drift tests go; the COPY headers go.
   - [ ] Update the docs that name `src/components/…` paths.
