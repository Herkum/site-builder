# Frontend (the editor)

Loads under `frontend/`. `src/render/render.js` must match `renderer.py`
byte for byte (docs/rendering.md). React 19 + Vite, plain JS. Lint:
`npm run lint`, `npm run lint:css`.

## Routes, workspaces, and actions

Hash routes (`App.jsx`): `#/` (Home: the person's clubs and action tiles),
`#/sites/<site_id>/<admin|site-builder|content|coach>/<action>` (one
screen per action; switching goes through Home), `#/club/<site_id>` (a
site's Sign-in link).

Each club shows one set of tiles from all the person's roles, no
duplicates, no role picker: Web Builder, Edit Content, Sponsors, Edit
Players, Edit Teams, Edit Seasons, Edit Access, and the family's My Family,
My Team, My Profile. A shared action opens through the first role in
`clubRoles` order (staff first, Admin first). `soon: true` tiles (Billing;
Volunteer Sign-up) show "Coming soon". `WORKSPACES` lists each role's
actions, `ACTIONS` names them (`src/workspaces.js`). The header shows Home,
"Club · Action" over the role, and the task's tools.

## Web Builder

Two modes: **Pages** (side panel with **Outline**, pages with the current
page's blocks nested and draggable, and **Settings**, the selected page or
block under a "Page › Block" trail; page picker and Desktop/Phone above the
preview) and **Style** (`builder/WebsiteStyle.jsx`, tabs Colors, Header,
Blocks, Text; sections in `WebsiteStyleSections.jsx`). Both are drafts
until Publish. Site address and Unpublish are in the menu beside Publish.

Parts in `components/builder/`: `useAutosave.js`, `useEditHistory.js`,
`PageOutline.jsx`, `PageSettings.jsx`, `BlockSettings.jsx`,
`WebsiteStyle.jsx`, `NewPageModal.jsx`, `PublishMenu.jsx`,
`publishStatus.js`, `inlineEdit.js`, `pageLinks.js`. `Editor.jsx` holds the
state, edit actions, and layout.

- **Autosave**: edits update the preview at once; `useAutosave` saves dirty
  pages/site 800ms after the last change, one save at a time. Publish
  flushes first and refuses if a save failed.
- **Two editors at once**: pages carry `updated_at`/`updated_by`, the site
  `theme_updated_at`/`theme_updated_by` and `info_updated_at`/
  `info_updated_by`. Saves send `base_updated_at` / `base_theme_updated_at`
  / `base_info_updated_at`; if someone saved since, the Lambda answers 409
  `{conflict: true, updated_by}` and a banner offers reload or keep mine
  (resend without the base). The check is a ConditionExpression, and club
  saves are UpdateItems of only the changed fields. A page deleted
  elsewhere answers 404 `{deleted: true}` (keep mine = save as new).
- **Page address** can't change while any block links to
  `/<slug>/<path>`: the pages Lambda answers 409 with the blocks
  (`_links_to`); Page settings checks first (`pageLinks.js`).
- **Preview**: clicks select blocks and nav links via `postMessage`
  (`Preview.jsx`'s preview-only script, which also adds "+ Add block here"
  points, standing ones between blocks in a row). The selected block's
  toolbar has a drag handle (drop before/after another block: `move`,
  `dropBlock`), ↑ ↓ (← → in a row), duplicate, delete. Double-clicking a heading, Content paragraph, or button edits it
  in place if `inlineEdit.js` confirms the element shows exactly that
  setting (not tag text); the frame holds redraws until typing ends. Enter
  ends one-line edits, Escape cancels.
- **Undo/redo** (`remember`/`stepHistory`): each step stores the fields to
  put back; quick edits to one setting (`changedKeys`) merge. Creating and
  deleting pages aren't undoable. ⌘Z / ⇧⌘Z outside text boxes.
- **Publish review**: `GET .../publish` lists changes since the last
  Publish (`PublishReview.jsx`); if it fails, the status compares
  `updated_at` with `published_at`.
- **Block settings**: `FieldList` with `visual` (`visualKind` in
  Fields.jsx: picture cards, stepper, option buttons, chips, `icons` with
  tooltips). Fields may have `half: true` (paired), `showIf`, `onlyIfSet`,
  `fallback`, `options` as a function of club data. `content_align` shows
  in the Content box (old `layout_align` until changed). Background and
  Border are `ToggleBox`es; colors are `colorselect` (site swatches,
  Custom adds a picker). `collapsible` list items fold to their title.
- **Colors tab** (`SiteColors`): six numbered site colors beside a sample
  page; hovering lights its parts (`data-focus`/`data-c` in styles.css).
  **Your club colors** (`ClubColors`/`clubPalette`) turns 2-3 colors into a
  readable look. Typed colors (`parseColor`, `ColorInput`) are only on this
  tab; elsewhere `ColorSelect` or `ColorInput typed={false}`.
- **Add a block** (`BlockMenu.jsx`): grouped, searchable. **New page**
  offers templates (`pageTemplates.js`).

## Club data screens

`ClubSections.jsx`, mostly on `RecordSection.jsx` (table + modal form).
Schedule (`GamesGrid`) and Players are inline-editable grids (per-row
drafts, Save / Enter / Save all, details behind "More"); Players shows one
team at a time, with Birth date and Parents & contacts columns (players'
`guardians`; a birth date hidden from the website reads "Hidden", and each
row's "Show contact information" reveals it plus every phone and email,
the player's own included). Coaches get Edit Content (their teams), Edit Players (all
rosters visible, theirs editable), Edit Teams.

**Parents** (Admins, `ParentsSection`): one row per family (search, Team
and Sign-in filters, sortable, paged 10/25/50, `compact` rows): parent, email, contacts,
children. `FamilyModal` edits the parent, contacts (notify, can sign in),
children (their player rows, edited like contacts: name, team or none,
birth date, email, phone; saved to the rosters by the families Lambda;
`familyPlayers` reads older rows), in tabs Parent (+ `FilesPanel`),
Contacts, Children, Access/Logs (sign-in, end date, `FileLog`), at a
fixed size (`modal-tabbed`); files go
on its Parent tab (`familyFiles`). After a save, `familyGuardians`
rebuilds players' read-only `guardians`.

**Registration** (Admins, `RegistrationAdmin`; tabs Programs (opens
first), Registrations, Seasons): programs with a registration fee, monthly
fee, and months, and divisions (team or none, their own fees or blank for
the program's, capacity, schedule); registrations filtered by program and
status, with Accept / Waitlist / Decline and a Paid box per row (edit:
division, status, fee, admin note). Parents' **Registration** tab
(`Registration.jsx`, its own GET): the Players directory layout, open
programs or My registrations on the left; on the right, Your registrations:
each child's active registrations (withdraw until accepted), then the
divisions they can still take (several per program, each once), and
"Register another child" (pick or add one). **My Family** (`FamilyPortal.jsx`) uses the
same layout: people and children on the left, edits in modals
(`EditDetails`, `PlayerEditor` from PlayersPage). Fees are
cents in the API (`registration.js`: `money`, `toCents`).

**Edit Access**: everyone who can sign in, in one table (search, Role and
Team filters, sortable, paged 10/25/50): staff (edited here), family
parents and sign-in contacts (**Family** opens Parents), players with
their own email, team parents. Players get a read-only View. Disabling
rules: docs/architecture.md.

`auth.js` is basketball-website's PKCE flow (`?code=` handled on the root
URL).

## Local dev

`npm run dev` (http://127.0.0.1:5173, `--strictPort`) uses the **real**
Cognito/API/DynamoDB. Needs `public/config.js` (gitignored, never
uploaded): `curl <app_url>/config.js` and set `redirectUri` and
`logoutUri` to `http://127.0.0.1:5173/`. That origin is allowed by Cognito,
API CORS, and upload CORS (`local.local_dev_origin` in `infra/main.tf`).

**Impersonation** (dev only): with `DEV_IMPERSONATORS=you@example.com`
(and optional `DEV_AWS_PROFILE`) in `.env.local`, Home shows **Switch
account**: any pool account (with its roles) or a new `@example.com` test
persona; the app reloads as them under a "Viewing as …" bar. The dev server
(`dev/impersonation.js`, `apply: "serve"`) uses your AWS login to run
Cognito's custom auth flow; its secret is in SSM
(`/site-builder/impersonation-secret`), checked by the `impersonate`
trigger, one try. Only the dev origin with a listed impersonator's token is
accepted. Actions are recorded as that person (FileLog too). Restart after
editing `.env.local`.

## Gotchas

- **`config.js` isn't bundled**: a plain `<script>` so Terraform injects
  values; Vite's warning is expected.
- **No `alert()`/`confirm()`/`prompt()`**: use `Modal`/`ConfirmModal`.
- **Limits match the Lambdas**: `UPLOAD_LIMITS` (api.js) = uploads Lambda;
  `FILE_TYPES` = files Lambda's `TYPES`.
- **Use the `:root` tokens in styles.css**: colors (`--danger-soft`,
  `--ok-text`, ...), font sizes (`--fs-*`), radii (`--radius-*`).
  `npm run lint:css` rejects literal sizes and radii.
- **Keep the preview sandboxed**: `sandbox="allow-scripts"` only.
