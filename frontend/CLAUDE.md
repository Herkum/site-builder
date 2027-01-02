# Frontend (the editor)

The editor uses React 19, Vite and plain JavaScript. The preview in
`src/render/render.js` must match the HTML from `renderer.py` byte for
byte. See [Rendering](../docs/rendering.md). Use `npm run lint` for ESLint
and `npm run lint:css` for Stylelint. Follow the
[verification policy](../CLAUDE.md#verification) for tests and Biome.

**The club app's screens are built from copies** (since 2027-01-02):
`team-manager/<part>/frontend/` (communications, web-builder with `render/`,
club-operations, family-portal; `team-manager/copies.json`). File names
below are the same there. Until step 6 deletes the originals in `src/`,
change both; `team-manager/tests/drift.test.js` fails otherwise.

## Shared code and imports

- **`src/common.js`**: one import for shared code (`api`, `formatDate`,
  `teamLabel`, `workspaceHref`...) and every constant.
- **`src/components/ui.js`**: one import for the pieces screens are built
  from (`Icon`, `Modal`, `RecordSection`, `FieldList`, `SectionBand`...).
- **`src/constants.js`**: fixed values more than one file uses, and limits
  that mirror the Lambdas. Look there before adding one. A list only one
  screen uses stays in the screen; the website's stay in `render.js`.
- **`src/format.js`**: how dates, times, games and money read.

Screens import from `common.js` and `ui.js`. To avoid circular imports,
the modules they re-export must import one another directly. Keep exported
names unique within each entry point. If two modules export the same name,
`export *` omits the ambiguous export.

## Routes and workspaces

`main.jsx` serves the public marketing page at `/`. The shared club sign-in
uses `/login` and the Platform Admin sign-in uses `/admin`. App links and
provider callbacks load the editor bundle and current plan offers.

Hash routes (`App.jsx`): `#/` (Home),
`#/sites/<site_id>/<admin|manager|site-builder|content|team-manager|coach|scorekeeper|accounting|parent|player|sponsor>/<action>`
(one screen per action; `parent`/`player` open `FamilyPortal`, `sponsor` `MySponsorship`,
`scorekeeper` `Scores` (a team tag, not staff: `GET .../scores`), the rest
`Editor`), `#/club/<site_id>` (a site's Sign-in link; `/register` from a
Registration block: Registration for parents, else `JoinClub`),
`#/club/<site_id>/give[/…]`, `/store[/<item_id>]` and
`/sponsor[/<level_id>]` (`Give.jsx`: any signed-in person gives, orders or
buys a sponsorship; the mock checkout is Billing.jsx's
`MockCheckout` with `give`). A family
waiting for approval (`family_pending` / portal `pending`) gets only
Registration, Billing and Cart (`PENDING_ACTIONS`, workspaces.js); Admins
approve the family in Parents.

**Home** (`Dashboard.jsx`; `TopBar.jsx`: club menu and account menu, also on
every screen but Web Builder, with a Home button; `ClubHome.jsx`:
one club; rules in `src/home.js`, tests `node --test scripts/home.test.js`)
shows one club at a time (the last one chosen, `home_club` in
localStorage), combining all the person's roles, no role picker:

- **Band** in the club's `theme.primary` (`bandColors` picks readable
  words): just the schedule, no heading or logo. Club-wide roles (Admin,
  Content Editor) get Monday-Sunday for every team; coaches, parents and
  players get their own next 7 days in one list, each event saying who it's
  for. ‹ › move a week at a time (`weekDays(events, today, from)`), with a
  button back to this week. Times and "today" are the browser's
  (format.js `localRow`). From `getSite` (staff) and/or `getFamily` (family), so opening Home
  counts as the family's "Last signed in". Web Builder and Accounting: no
  schedule.
- **View website** is in the top bar (`TopBar.jsx` `WebsiteLink`) for
  people with Web Builder: a link once the site is live, else why not.
- **Body**: Needs you on the left, Tools on the right (960px and wider;
  Tools take the width when there's no Needs you).
- **Needs you**: open tasks (Approve a family right there; the rest link to
  their screen) and unread messages. Hidden when empty, except for roles
  with Tasks.
- **Tools**, each once, grouped (`toolGroups`): Your family, Coaching,
  Family and team, Website, Players and Teams, Transactions,
  Communications, Club settings; one group alone has no heading. A shared
  action opens through the first role in `clubRoles` order, except Players,
  Registration and Billing, which a parent also gets as "My players" / "My
  registrations" / "My billing" (`PARENT_COPIES`). Short lines: `HINTS`.
  My Staff Profile is in the account menu. `soon: true` actions (none now)
  show "Coming soon". `WORKSPACES`/`ACTIONS` in `src/workspaces.js`.

Delete club is in Club Info › Overview (admins).

The header shows Home, "Club · Action" over the role, and the task's tools.

## Web Builder

Two modes, both drafts until Publish, each one side panel beside a
full-width preview:

- **Pages** (`PageOutline`): a page menu (every page and divider; its
  settings button beside it) over that page's blocks. Rows drag; the rest is
  in each row's ⋯ (`RowMenu`). A block's settings open in place under it
  (`BlockSettings`): heading, display (with its own options), the rest, then
  the Layout section (alignment, width, spacing) and Background and button. Choices are pictures or icons
  with the detail as a tooltip, never descriptions: a new `layout` choice
  needs a drawing in `PICTURES` (Fields.jsx). Picking a block there scrolls the preview to it.
- **Add a block** (`BlockMenu`) offers *kinds* (`builder/blockKinds.js`): a
  block type, or one set up for a job (Hero, Call to action; Schedule, News).
  `blockKind(block)` names a block by what it's set up as now; nothing extra
  is saved.
- **Style** (`builder/WebsiteStyle.jsx`): club color, highlight color
  (`secondary`) and headline font (`FONT_PAIRS`), then screens for header
  and menu, footer, and fine-tuning (`WebsiteStyleSections.jsx`). Ready-made
  looks show only while a site has no style of its own (or after Reset all).

The Publish button counts what's waiting; Help, the address and Unpublish
sit in the ⋯ beside it. `Editor.jsx` holds
state, edit actions and layout; parts in `components/builder/`.

- **Autosave** (`useAutosave`): the preview updates at once; dirty
  pages/site save 800ms after the last change, one at a time. Publish
  flushes first and refuses if a save failed.
- **Two editors at once**: saves send `base_updated_at` /
  `base_theme_updated_at` / `base_info_updated_at`; if someone saved since,
  the Lambda answers 409 `{conflict, updated_by}` and a banner offers
  reload or keep mine (resend without the base). Club saves are UpdateItems
  of only the changed fields. A page deleted elsewhere answers 404
  `{deleted: true}` (keep mine = save as new).
- **Page address** can't change while a block links to `/<slug>/<path>`
  (pages Lambda 409 with the blocks, `_links_to`; `pageLinks.js` checks
  first).
- **Preview** (`Preview.jsx`'s preview-only script, `postMessage`): clicks
  select blocks and nav links; "+ Add block here" points. The selected
  block's toolbar: drag handle (`move`, `dropBlock`), ↑ ↓ (← → in a row),
  duplicate, delete. Double-click edits a heading, Content paragraph or
  button in place when `inlineEdit.js` confirms it shows exactly that
  setting; redraws wait until typing ends; Enter ends one-line edits,
  Escape cancels.
- **Undo/redo** (`remember`/`stepHistory`): each step stores fields to put
  back; quick edits to one setting merge (`changedKeys`). Creating and
  deleting pages aren't undoable. ⌘Z / ⇧⌘Z outside text boxes.
- **Publish review** (`PublishReview.jsx`): `GET .../publish` lists changes
  since Publish; if it fails, status compares `updated_at`/`published_at`.
- **Block settings**: `FieldList` with `visual` (`visualKind` in
  Fields.jsx: picture cards, stepper, option buttons, chips, `icons`).
  Field options: `half`, `showIf`, `onlyIfSet`, `fallback`, `options` as a
  function of club data. `content_align` shows in the Content box.
  Background and Border are `ToggleBox`es; colors are `colorselect` (site
  swatches, Custom adds a picker); `collapsible` list items fold.
- **Colors tab** (`SiteColors`): six numbered colors beside a sample page
  (hover lights its parts, `data-focus`/`data-c`); **Your club colors**
  (`ClubColors`/`clubPalette`) turns 2-3 colors into a readable look. Typed
  colors (`parseColor`, `ColorInput`) only here; elsewhere `ColorSelect`
  or `ColorInput typed={false}`.
- **Add a block** (`BlockMenu.jsx`): grouped, searchable. **New page**
  offers templates (`pageTemplates.js`).
- **Help** (top bar, `builder/HelpModal.jsx`): topics as tabs; Website
  tags (each `{{club.*}}` tag with its current value, click to copy) and
  Policies. New topics go in `TOPICS`.

## Club data screens

`ClubSections.jsx`, mostly `RecordSection.jsx` (table + modal form).
Schedule (`GamesList`) is a table too; CSV rows wait in it, unsaved, for Save all.
Content, Sponsors, Teams, Players, Parents, Registration, Billing, Messages, Club Info, Edit Access and Activity have Home's look (`HomeLook.jsx`: the club-color
band with tabs; `RecordSection` with `band` puts its table in a `.home-needs` box;
`compact`: a line a row, longer text behind icons with tooltips; `useFit`
keeps the table in its box by shortening `.clip` text and row names;
`formTabs(values)` + a field's `tab` split the form into tabs with one Save).

- **Teams** (`TeamsSection`): one row a team (photo, description and
  Players + Coaches icons, division, season, players, coaches, Team
  Parents); a team whose season is over is gray. Admins also assign Team
  Managers and Scorekeepers; a team's Team Managers edit its coaches,
  Team Parents and Scorekeepers (`manages`).
- **Players** (`PlayersPage.jsx`; admins, coaches, parents): one table by
  team (search, team filter, sorted by last name, number, position or
  grade); a row opens the profile (stats, contacts, family contacts,
  files, "Add to another team"). No adding here: a new player is a
  family's child (Parents, Children tab; same name + team links an existing
  player). Editing in `PlayerEditor`, `ContactsEditor`, `EditDetails`.
  Admins edit and delete; coaches read their teams; Team Managers read
  theirs, download player files, and place accepted children (**Children
  to place**, the club GET's `to_place`) or move a child between their
  teams; parents edit their children, who come first, and read teammates.
- **Parents** (admins, `ParentsSection`): one row per family (search, Team,
  access and signed-in filters, sortable, paged 10/25/50; icons for Team
  Parent and never signed in; Approve in Status); a row opens `FamilyModal` (fixed
  size, `modal-tabbed`): Parent (+ `FilesPanel`, `familyFiles`), Contacts
  (notify, can sign in), Children (their player rows: name, team or none,
  birth date, email, phone), Access/Logs (sign-in, end date, Team Parent,
  `FileLog`). After a save `familyGuardians` rebuilds players' read-only
  `guardians`.
- **Registration** (admins, `RegistrationAdmin`; tabs Programs,
  Registrations, Discount codes, Seasons): programs (form tabs Program,
  Waivers, Questions, and Donations when Non-profit is on in Club Info:
  `programTabs`; divisions are buttons, 7U-17U (`DIVISIONS` in constants.js, the
  Teams form's list too); fees, capacity and schedule are the program's; Accept
  asks which team when the club has any of the division, `teamsFor`); registrations filtered by program and
  status with Accept / Waitlist / Decline and a Billing column (fees post to Billing on accept). Admins edit all (`canManage`) and only they set fees (`canSetFees`), Accounting accepts, waitlists, declines and keeps notes (`canDecide`; discount codes `canCodes`); each sees the rest read-only. Fees are cents in the
  API (`registration.js`: `money`, `toCents`).
- **Billing** (Admins and Accounting; `Billing.jsx`; tabs Needs attention,
  Families (who owes, first), Carts (what each parent picked and hasn't paid for), Activity, Revenue, Recurring & terms): paged
  tables (`Pager.jsx`); `revenue.js` works out what needs attention and what
  each program brought in (payments cover the oldest bill first, as
  `statement` does); a family's row
  opens its statement (`FamilyModal`). Families are last name first in lists,
  as written on receipts and the CSV. Parents' is `FamilyBilling`
  (same table, a page at a time; no Void).
- **Edit Access**: everyone who can sign in, one table (search, Role and
  Team filters, sorted by last name, paged): staff (edited here), parents and sign-in
  contacts (the people icon opens Parents), players with an email (View only),
  team parents. Disabling: docs/architecture.md.

- **Club Info** (`ClubInfo.jsx`): Overview, Web & social and Policies are one
  draft, saved from the bar at the bottom (`.settings-save`; a tab with changes
  says Unsaved). Payments and **Transactions › Store** (the separate
  `manage_store` Admin action) use `RecordSection` and `saveClubList` to
  save immediately. The Parent `store` action is for shopping.
  The band is only its tabs (`band.bare`: tip and Add button on the table's box).
  An address is saved as two lines of text and edited in parts (`AddressInputs`);
  "Same as mailing address" saves the same text in both. **Usage** (admins,
  `ClubUsage`, `GET .../usage`): website visits and album space, totals and
  album by album (`WebsiteVisits`, `AlbumSpace` in `UsagePanels.jsx`, shared
  with the club page in My Clubs and Platform). Content › Photos has each
  album's Space (`GET .../storage`). **Web address**
  (admins, `WebAddress`): the usual address and the club's own domain
  (connect, the CNAME to add, Check now, Remove; or Get a new domain:
  search, then `RegisterOwner`: the club's organization owns it, with Club Info's email,
  phone and address, `DomainOwner` in ManagedClub.jsx, as in Add-Ons), each saved at once.
- **Cart** (parents, `Cart.jsx`, `cart.js`): fees of submitted registrations
  and store items, paid at once (`api.startCart`). Each person's cart is on
  the server; the browser keeps a copy per club and person (`cartSync.js`
  sends changes and fetches it when the portal opens), checked against the club on load (`refreshCart`), emptied
  when its own checkout is paid (`finishCart`). An older backend (no `cart`
  in its answers) keeps the pay window and the store's own order.
- **Store** (parents, `StoreSection`; the public page `Give.jsx` too): both use
  `StoreOrder.jsx` (pick a size and color, one line each). On a parent's Home
  only while something is for sale.
- **My Clubs** (`club-manager/frontend/MyClubs.jsx`, `#/manager`, since 2027-01-01;
  the originals in `src/components/` stay, in step, until club-manager/architecture.md's
  step 6; `EntityManagers.jsx`, `entities.js`, `UsagePanels.jsx` and `DomainOwner`
  are in `common/frontend`): Club Managers buy clubs and pay
  for another year; **Organizations** (the entities they're Club Manager
  of) opens `EntityManagers` (`EntityManagers.jsx`, shared with Platform ›
  Entities) to add and remove its Club Managers (moving a club to another
  organization is Platform › Management only). Every Club Manager of a club sees
  its bundles and payments (Paid by names another's); each of a bundle's
  clubs says "Renew bundle"; a club never bought says "No plan yet" and
  "Choose a plan" (one given a plan by hand with no paid year, `no_year`:
  "Not paid yet" and "Pay for a year"); only who started a checkout sees Pay now.
  A row opens the club's own page (`ManagedClub.jsx`, `#/manager/club/<id>`;
  words in `manager.js`): plan and usage bars, renewal and why, buying for it
  (add-ons: `BuyAddon`), purchases, web address with the redirect or
  maintenance page (`Offline`), and its Admins history. The Address column
  links to the live site. Buy a club and Register a
  new club pick one of theirs or name a new one (`EntityPicker`); off while no plan is on sale (`clubPriceCents`/
  `plansOnSale` in `buying.js`, from `GET /plans` before the app draws). A stopped
  club (the club list's `stopped`) shows only a notice on Home (`StoppedClub`).
- **Club Manager** workspace: Edit Access with `managerOnly` (the Admin role
  only) and My Staff Profile; Club Manager is never offered in Edit Access.
- **Platform** (`platform-admin/frontend/Platform.jsx`, `#/platform`, since
  2027-01-01; a file per tab beside it, shared words in its `platform.js`;
  pieces other components use in `common/frontend`; the old
  `src/components/platform/` stays, in step, until platform-admin/architecture.md's step 6): **Management** (a third of the
  width is **Pending tasks** and a **Summary**, `platform/Tasks.jsx`:
  purchases and clubs to approve, approved purchases not paid, domains not
  registered, organizations with no Club Manager, renewals due, take-downs;
  the Summary also counts active discount codes and codes used, `codeState`
  in platform.js; RecordSection's `aside`; the rest is organizations with their clubs under
  them, and each new club bought and not yet paid as a **Pending** row under
  its organization, or under a Pending one the buyer named; a club opens to
  Overview, Purchases, Settings and History; what takes something away is
  folded in there, never on the list). **No Purchases tab** (since
  2026-12-31): a purchase opens from Tasks, a Pending row, an organization's
  purchases or a club's (`PurchaseReview` in `platform/Purchases.jsx`:
  what's asked in a sentence and what happens next, then Organization,
  Buyer and Club tabs, then an itemized Bill of sale (its date at the right;
  what it covers, approved/paid/declined/refunded; the bundle, a line for
  each thing it includes, add-ons, subtotal and discount, the total last; a
  pick-and-choose bundle's lines priced from today's default prices only
  while they add up to what was charged, else Included), from Management's
  data;
  no status or purchase id; approve, paid by check or cash, decline, refund
  with the club's name typed out). **Bundles**
  (plans: price against default prices, how many to sell, Disable;
  `planSummary`, `baseline` in buying.js; a range of clubs is priced per
  club: `perClub`, `clubsRange`, `planTotal`, `planPrice`), **Default prices**
  (which also price the extra items clubs add: addons.py), **Discount codes**,
  **Log** (`platform/Log.jsx`, `GET /platform/log`: Platform Admins' actions
  with reasons and every platform email, newest first, a row opens it;
  labels in `LOG_ACTIONS`, platform.js, shared with a club's History).
  `ClubSettings.jsx` changes a club by hand: edit, review with a reason and
  the name typed out, save.
- **Buying in My Clubs** (`BuyPage`, `#/manager/buy`, or `/buy/<site_id>`
  to add to that club; pieces in `BuyParts.jsx`): a preset bundle
  (`BundleCards`), pick and choose (`OptionPicker`), or add to a club.
  Renew offers the first two. All take a code (`CodeInput`). `ClubCount`
  picks how many clubs, `AddClubs` adds some during the year, `ChangePlan`
  moves to a pricier bundle. `waiting` purchases show in a notice.
- **Tasks** (`Tasks.jsx`): one table, by kind in `KINDS` order; a row opens
  its screen, a family is approved right there.
- **My Sponsorship** (`MySponsorship.jsx`, `#/sites/<id>/sponsor/sponsorship`;
  the `sponsor` workspace, a family role with `sponsor: true`): a bought
  sponsorship's name, logo and link, message and events, each sent for
  approval (Tasks), and its payments.
- **Team Albums** (`TeamAlbums.jsx`; every team member and admins): one
  team at a time (band tabs), albums in a table, an album in a modal (grid
  of photos and videos; its Team Parent adds, captions, removes). Team-only:
  private files with hour-long links (architecture.md, "Team albums").
  A Team Parent's team photo is in My Team (`TeamPhoto`, FamilyPortal.jsx),
  approved in Tasks.
- **Volunteer Sign-up** (`Signups.jsx`, staff and parents): Upcoming / Past
  tables; a row opens `SheetModal` (slots, who's helping, take or drop a spot).
- **My Staff Profile** (`StaffProfile.jsx`): a draft, saved from the bar.
- **Activity** (admins, `Activity.jsx`): the audit log as a paged table.

**Family portal** (`FamilyPortal.jsx`): My Family uses the Players layout: people
and children in the directory, edits in modals (`EditDetails`,
`PlayerEditor`), each saved on its own. Registration (`Registration.jsx`, its
own GET): tables of Programs and My registrations (withdraw until accepted);
`RegisterModal` picks the child, then a division still open to them. A child added there calls `onFamilyChanged` so the portal reloads
the family (its `family_revision` changed).

`auth.js` is basketball-website's PKCE flow (`?code=` on the root URL).
`config.js` `signInProviders` (provider -> client ID): "Continue with"
buttons, straight with the provider, then `POST /signin` (docs/architecture.md,
"Signing in"). Signing out of one of those doesn't touch Cognito.

## Local dev

`npm run dev` (http://127.0.0.1:5173, `--strictPort`) uses the **real**
Cognito/API/DynamoDB. Needs `public/config.js` (gitignored): `curl
<app_url>/config.js`, set `redirectUri` and `logoutUri` to
`http://127.0.0.1:5173/`. That origin is allowed by Cognito, API and
upload CORS (`local.local_dev_origin`, `infra/main.tf`).

**Browser tests** (`npm run e2e`, Playwright in your Chrome, against
https://team-manager.us; `E2E_BASE_URL` for another): one spec per
role workflow, as `@example.com` people through impersonation, on a
throwaway club made and deleted per run: `e2e/README.md`.

**Impersonation** (dev only): `DEV_IMPERSONATORS=you@example.com` (and
optional `DEV_AWS_PROFILE`) in `.env.local` adds **Switch account** on
Home: any pool account or a new `@example.com` persona, under a "Viewing
as …" bar. The dev server (`dev/impersonation.js`, `apply: "serve"`) uses
your AWS login for Cognito's custom auth; the secret is in SSM
(`/site-builder/impersonation-secret`), checked by the `impersonate`
trigger, one try, only from the dev origin with a listed impersonator's
token. Actions are recorded as that person. Restart after editing
`.env.local`.

## Gotchas

- **`config.js` isn't bundled** (a plain `<script>` Terraform fills);
  Vite's warning is expected.
- **No `alert()`/`confirm()`/`prompt()`**: use `Modal`/`ConfirmModal`.
- **Limits match the Lambdas**: `UPLOAD_LIMITS` (constants.js) = uploads Lambda;
  `FILE_TYPES` = files Lambda's `TYPES`.
- **Use styles.css `:root` tokens**: colors (`--danger-soft`, `--ok-text`,
  ...), `--fs-*`, `--radius-*`; `npm run lint:css` rejects literal sizes
  and radii.
- **Keep the preview sandboxed**: `sandbox="allow-scripts"` only.
- **A `.jsx` file exports only components** (decided 2026-12-29), or Vite
  can't Fast Refresh it ("export is incompatible") and reloads every file
  that imports it. Constants, helpers and hooks go in a plain `.js` file
  beside it (`websiteStyle.js`, `useFit.js`, `entities.js`, ...); `ui.js`
  re-exports the shared ones (`some`, `rememberClub`, `parseColor`).
