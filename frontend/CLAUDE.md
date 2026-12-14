# Frontend (the editor)

Loaded for work under `frontend/`. Shared notes (data, API, roles,
rendering, deploy) are in the root CLAUDE.md and `docs/`. The preview
renderer `src/render/render.js` must match `renderer.py` byte for byte:
see docs/rendering.md.

## Workspaces and actions

After sign-in the home screen lists the person's clubs. Each shows one
set of **action** tiles from all of their roles there, without
duplicates: Web Builder (pages, design, publishing), Edit Content
(schedule, events, news), Sponsors, Edit Players, Edit Teams, Edit Seasons, Edit
Access (staff and roles), and the family portal's My Family, My Team,
and My Profile. An action several roles share opens through the first
role in `clubRoles` order (staff before family, Admin first), the one
with the most access. There's no role picker. Planned actions are listed
with `soon: true` and show as "Coming soon" tiles that don't open:
Billing (Admin) and Volunteer Sign-up (Admin, Parent, Team Parent).
Each action opens its own screen at
`#/sites/<site_id>/<admin|site-builder|content|coach>/<action>`
(`frontend/src/workspaces.js`: `WORKSPACES` lists each role's actions,
`ACTIONS` names them). The editor's header shows only the current task:
a Home button, "Club · Action" with the role underneath, and that task's
own tools (Web Builder's save state, preview size, View live, Publish).
Web Builder has two modes, toggled in its header: **Pages** (one side
panel with **Outline** - pages, with the current page's blocks nested
under it, draggable - and **Settings** - the form for the selected page
or block, under a "Page › Block" trail - beside the preview, with a page
picker and the Desktop/Phone switch above it) and **Style**
(`builder/WebsiteStyle.jsx`: the same preview with the Website Style in
the side panel, in four tabs: Colors - ready-made looks
(`COLOR_SCHEMES`), colors, fonts, and a contrast warning; Header - menu
layout, the header settings, the Sign-in link, and footer extras; Blocks -
layout defaults; Text - text styles; `WebsiteStyleSections.jsx`). Both are drafts until Publish.
The club's name, description, and icon are in Club Info, not here; the
site address and Unpublish are in the menu beside Publish.
Switching task goes through Home. Workspaces are presentation (a Coach's
Edit Players shows only their teams); the Lambdas decide what each role
may actually do.

## Edit Access screen

Edit Access lists **everyone who can sign in to the club** in one table,
with a name/email search, Role and Team filters, sortable headers
(RecordSection's `sort`/`onSort`), and paging (10/25/50 rows): staff (edited here),
plus parents and guardians, players with their own email, and team
parents, derived from club data. The editor builds it from the club GET.
**Parent info** (any row with the Parent role) edits the person's
guardian entry on every child's player record at once (name, email,
phone; relationship per child) through the players Lambda; a changed
email also moves their team-parent assignments and any disabled-access
block. Players with their own email get a read-only **View** (they're
edited in Edit Players).

Disabling and enabling access are server rules: see "Disabling access"
in docs/architecture.md.

## Editor (`src/`)

React 19 + Vite, plain JS. Hash routes (`App.jsx`): `#/` (Home: the
person's clubs and their action tiles), `#/sites/<site_id>/<role>/<action>`
(one action's screen, see "Workspaces and actions" below), and
`#/club/<site_id>` (a club website's Sign-in link). Each action is one
screen; switching goes through Home.
Schedule (games and practices) is an inline-editable grid (`GamesGrid` in `ClubSections.jsx`:
per-row drafts, Save / Enter / Save all, address-label-notes behind
"More"); the other lists use `RecordSection`'s table + modal form.
`FieldList` lays fields out two columns wide; `half: true` pairs short
fields (date | time). Players is the same kind of grid, one team at a
time, with photo/bio/private contacts behind "More". Coaches get Edit
Content (Schedule and Events for their teams), Edit Players (every roster
visible, theirs editable), and Edit Teams. The club data screens are `ClubSections.jsx`, built
on the generic list + form `RecordSection.jsx`. `auth.js` is basketball-website's PKCE flow, with
the `?code=` callback handled on the root URL. The Editor keeps the whole
site in state; edits update the preview immediately and `useAutosave`
writes dirty pages/site back 800ms after the last change, one save at a
time. Publish flushes first and refuses to publish if a save failed.
Clicking a block or nav link in the preview selects it in the editor via
`postMessage` (the preview-only script in `Preview.jsx`), which also adds
"+ Add block here" points between blocks (preview only, never published).

Web Builder's parts are in `components/builder/`: `useAutosave.js`
(saving, and conflicts), `useEditHistory.js` (undo/redo),
`PageOutline.jsx`, `PageSettings.jsx` (with the address check),
`BlockSettings.jsx`, `WebsiteStyle.jsx`, `NewPageModal.jsx`,
`PublishMenu.jsx`, `publishStatus.js`, `inlineEdit.js`, and `pageLinks.js`;
`Editor.jsx` keeps the state, the edit actions, and the layout.

More of the Editor:
- **Two people editing at once**: pages carry `updated_at`/`updated_by`
  and the site `theme_updated_at`/`theme_updated_by`. Saves send the
  version they were based on (`base_updated_at`, `base_theme_updated_at`);
  if someone saved since, the pages/sites Lambda answers 409
  `{conflict: true, updated_by}` and the editor shows a banner: reload
  to get their version, or keep mine (the same save without the base).
  Club Info works the same way (`info_updated_at`/`info_updated_by`,
  `base_info_updated_at`; its screen offers reload or save anyway). The
  check is part of the DynamoDB write itself (a ConditionExpression on the
  version the request read), so two saves landing together can't both
  win, and a club save is an UpdateItem of only the fields it changes, so a
  Website Style save can't undo a Club Info save or a publish. A page
  deleted elsewhere answers 404 `{deleted: true}`: the banner offers
  reload, or keep mine (saved as a new page).
- **A page's address** can't change while any block (any page, any text)
  links to `/<slug>/<path>`: the pages Lambda answers 409 with the
  blocks (`_links_to`), and Page settings checks first (`pageLinks.js`).
- **Typing in the preview**: two clicks on a block's heading, a Content
  block's paragraph, or its button make it editable (Preview.jsx's
  script). The editor checks at the start that the element shows exactly
  that setting (`inlineEdit.js`; not text from Club Info tags), saves as
  you type, and the frame holds back redraws until the typing ends.
  Enter ends a one-line edit, Escape cancels.
- **Undo/redo** (`remember`/`stepHistory` in Editor.jsx): each step holds
  the page fields or site fields to put back; quick edits to one setting
  (`changedKeys`) join one step. Creating and deleting pages aren't
  undoable (the server does them at once). ⌘Z / ⇧⌘Z outside text boxes.
- **Publish status and review**: `GET /sites/{site_id}/publish` lists
  what's changed since the last Publish (draft pages and theme against
  `published_table` and `published_site`); the top bar shows the count
  and Publish opens `PublishReview.jsx`. If that request fails, the
  status falls back to comparing `updated_at` with `published_at`.
- **Block settings** use `FieldList` with `visual`: picture cards for
  layouts, a stepper for how many, buttons/option cards for short choices,
  chips for checklists (`visualKind` in Fields.jsx), and icon buttons with
  tooltips for Layout's block alignment, width, and spacing (a field's
  `icons`). Text alignment (`content_align`) is a Layout field marked
  `content`, shown in the Content box; for a block from before it the box
  shows its old `layout_align`, which the first change clears.
  A block's background and border (Layout's `background` fields) are set in
  its Content section, each a box with a switch in its title (`ToggleBox`),
  after a box of the block's own fields; the background's color is a drop-down with a swatch of each site color
  (`colorselect`, Custom adds a picker beside it). List fields with `collapsible` (Features cards) fold each item
  to its title. Same saved values.
- **Website Style > Colors** (`SiteColors` in builder/WebsiteStyle.jsx):
  the six site colors (the "accent" is labelled Primary) as numbered rows beside a sample page tagged with
  the same numbers; hovering a row lights up its parts (`data-focus` /
  `data-c` in styles.css). Fonts are their own box. Text styles' Font is
  `FontSelect` with "Heading font" / "Body font" ahead of every font.
- **Your club colors** (`ClubColors`/`clubPalette` in
  WebsiteStyleSections.jsx): two or three colors in, a whole readable look
  out (near-white = page, near-black = text, colorful = primary,
  secondary, Event tag; colors nudged until words on them read, links and
  tags too).
- **Typing a color** (a CSS name or hex code, `parseColor`) is only on the
  Colors tab (`ColorInput`: the site colors and club colors). Elsewhere a
  color is a drop-down (`ColorSelect`, whose Custom opens the system
  picker) or a bare picker (`ColorInput typed={false}`).
- **Add a block** (`BlockMenu.jsx`) groups the types with icons and a
  search; **New page** offers templates (`pageTemplates.js`), whose blocks
  go in the create request.

Block form fields may give `options` as a function of the club data
(the Schedule block's team picker); the Editor resolves it.

## Local dev

```
cd frontend && npm run dev     # http://127.0.0.1:5173
```

Runs against the **real deployed** Cognito/API/DynamoDB. Needs
`frontend/public/config.js` (gitignored, and excluded from the S3 upload
so it can never overwrite the deployed one). Create it from the deployed
copy (`curl <app_url>/config.js`) with `redirectUri` and `logoutUri` both
set to `http://127.0.0.1:5173/`.

`http://127.0.0.1:5173` is allowed in the Cognito callback/logout URLs,
the API CORS config, and the sites bucket's upload CORS (all from
`local.local_dev_origin` in `infra/main.tf`). The port is pinned with
`--strictPort` so it can't silently drift.

### Impersonation (local dev only)

Signed in as a developer listed in `frontend/.env.local` (gitignored):

```
DEV_IMPERSONATORS=you@example.com      # comma-separated; unset = off
DEV_AWS_PROFILE=basketball-website     # optional
```

the Home page shows **Switch account**: a drop-down of the accounts in
the user pool, each with its roles per club (from Staff and the Family
index; a Player listed there may still need a parent's approval) (its
last option, "New @example.com test account…",
creates a test persona, with no email sent), and the app reloads as that person, with a "Viewing as …
Switch back" bar on every screen. The API sees genuine Cognito tokens for
that account, so what you see is exactly what they see.

It's the Vite dev server (`frontend/dev/impersonation.js`, `apply:
"serve"`, so never in the build) calling Cognito's custom auth flow with
your **local AWS login**: the flow's one challenge is a secret in SSM
(`/site-builder/impersonation-secret`, `infra/cognito.tf`), checked by
the `impersonate` trigger Lambda, one try only. Nobody's password
changes. The dev endpoints accept only requests from the dev origin,
carrying a verified id token of a listed impersonator. Restart `npm run
dev` after changing `.env.local`.

Actions taken while impersonating are recorded as that person, including
player file downloads in FileLog; the dev server's console logs each
switch.

## Gotchas

- **`config.js` is never built into the bundle.** It's loaded by a plain
  `<script>` so Terraform can inject deployed values without a rebuild;
  Vite's "can't be bundled" warning about it is expected.
- **No `alert()`/`confirm()`/`prompt()`.** They block the tab, including
  for browser automation; use `Modal`/`ConfirmModal`.
- **Upload and file limits are checked on both sides.** `UPLOAD_LIMITS`
  in `api.js` must match the uploads Lambda (images 10 MB, videos 30 MB),
  and `FILE_TYPES` must match the files Lambda's `TYPES`.
- **Keep the preview sandboxed.** `Preview.jsx`'s iframe is
  `sandbox="allow-scripts"` only; never add `allow-same-origin` (see "Two
  origins" in docs/architecture.md).
