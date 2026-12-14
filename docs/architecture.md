# Architecture

```
Editor (React SPA)  --> CloudFront "app"   --> S3 app bucket
Editor              --> Cognito Hosted UI (email/password, optional Google) --> id_token
Editor              --> API Gateway (JWT on every route) --> Lambda (Python) --> DynamoDB
Editor              --> uploads Lambda (presigned POST) --> browser uploads image to S3 sites bucket
Publish Lambda      --> renders pages to HTML --> S3 sites bucket
Visitors            --> CloudFront "sites" --> S3 sites bucket (/<slug>/...)
```

## Two origins

The editor and published sites are on **separate CloudFront
distributions and buckets**. Published pages are user-authored, and the
editor keeps its Cognito token in `sessionStorage`; on a shared origin any
published page opened in the same tab could read it. For the same reason
the editor's preview iframe is `sandbox="allow-scripts"` without
`allow-same-origin`. Don't merge the distributions or loosen the sandbox.

## Clubs, staff, and roles

Each site is one club. Who can manage a club lives in the **Staff** table,
keyed by club and **verified email**, with a list of `roles`. Every
Lambda checks the caller's Staff row (`_caller_email()` reads the JWT's
`email` + `email_verified` claims) before touching a club. Not being on
the staff returns 404, as if the club didn't exist.

A person can hold several roles in one club (`ROLES` / `_roles()` in each
Lambda; rows written before roles lists have a single `role`, and every
reader, including both renderers, accepts either):

- **Admin** (`admin`): everything. The staff Lambda refuses to remove the
  Admin role from, or delete, a club's last admin.
- **Web Builder** (`site_builder`; shown as "Web Builder", the screen it
  opens, while the app itself is "Site Builder"): pages, the Website Style (theme),
  and publishing. Nothing else (the club's name, description, and icon
  are Club Info, admins only).
- **Content Editor** (`content_editor`): news, and the schedule (games,
  practices, events, scores) for every team including club-wide events.
  Not pages or publishing: the content reaches the site through
  automatic updates.
- **Coach** (`coach`): sees the club (one `GET /sites/{id}`), edits the
  `description` and `photo` of teams whose `coach_emails` include them,
  and manages those teams' schedule and roster (including private player
  details for those teams only). Only Coach-role staff can be in
  `coach_emails`; losing the role unassigns them.

Adding staff is just writing their row. There's no invite to accept, and
no email is sent yet: they see the club the next time they sign in with
that address. Keying by email rather than Cognito `sub` is what makes
adding someone before they have an account work.

### Workspaces and actions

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
(`WebsiteStyle` in Editor.jsx: the same preview with the Website Style in
the side panel, in four tabs: Colors - ready-made looks
(`COLOR_SCHEMES`), colors, fonts, and a contrast warning; Header - header
style, tagline, logo size, footer extras; Blocks - layout defaults; Text -
text styles; `WebsiteStyleSections.jsx`). Both are drafts until Publish.
The club's name, description, and icon are in Club Info, not here; the
site address and Unpublish are in the menu beside Publish.
Switching task goes through Home. Workspaces are presentation (a Coach's
Edit Players shows only their teams); the Lambdas decide what each role
may actually do.

### Families: Parent, Player, Team Parent

Families use the same Cognito accounts and the same home screen, but no
Staff row: their roles come from **verified email on club data**, and
the **family** Lambda serves their screens (`FamilyPortal.jsx`, opened
for workspaces marked `family: true`):

- **Parent**: an email in a player's `guardians`. Sees each child's
  profile, team schedule, and files; edits phones and the player's own
  email, and approves an under-13's sign-in. Guardian emails stay with
  admins, since they decide who can see a child's details and files.
- **Player**: the player's own `email`, if they're 13 or older by
  `birth_date`, or a parent set `sign_in_allowed` (COPPA; no birth date
  counts as under 13). Changing the email clears the approval. Sees their
  profile (no guardians) and team schedule.
- **Team Parent**: an email in a team's `team_parent_emails` (admins pick
  them from the team's parents; not staff). Sees the team's contact list (guardian
  names, phones, emails) and adds, edits, and deletes the team's events
  through the schedule Lambda, which lets them touch only `event` rows of
  their teams.

The **Family** table (`email` + `link`) is only an index from email to
club, written by the players and teams Lambdas on every save (each save
re-puts every current email, so a failed write repairs itself). Every
reader (the sites Lambda's club list, the family Lambda) re-checks the
player or team row before granting anything, so a stale row grants
nothing. Published sites have a "Sign in" link (`sign_in_url` /
`signInUrl` in the renderers, from the publish Lambda's `APP_ORIGIN`)
to `#/club/<site_id>`, which opens the person's role there or says the
club doesn't have their email; the hash survives the Cognito redirect
(`return_hash` in `auth.js`).

### Club Info and {{club.*}} tags

**Club Info** (an Admin action) is the club's identity (`name`,
`description`, `logo`: every page's header and browser-tab icon) and how
to reach it: `info.email`,
`phone`, `street_address` (where the club is), `mailing_address`
(renamed from `address`), `website`, and social links (`instagram`, `x`,
`facebook`, `tiktok`, `youtube`, `threads`; the sites Lambda checks each
is on that network's own site), plus its own **Privacy policy** and
**Terms** (`privacy`, `terms`: Markdown text up to 30,000 characters).
Each that's set is published as a page at `legal/privacy/` /
`legal/terms/` (`legal_pages()`, added like album pages, a `legal` block
the editor doesn't offer) and linked from every page's footer; they
aren't tags. It's for more than the website:
integrations (TODO §6) can read it, and the club list returns it to
everyone with access (family included), though Home doesn't show it.

Pages use it through **tags** in any block text or link:
`{{club.email}}`, `{{club.instagram}}`, ..., and `{{club.name}}`. Both
renderers fill them (`club_tags`/`clubTags`, `_fill_tags`/`fillTags`)
in every string prop before a block renders, so tags go through the same
escaping and URL checks as typed text; unknown tags stay as typed. Club
Info is **live club data**, not a draft setting: it's in `_club_data` and
`_fingerprint`, and saving it (admins only, `PUT /sites/{id}` with
`info`) refreshes the published site. The block editor lists the tags
and their current values.

### Payment methods and the Payments block

Club Info also holds `info.payments`: up to 10 ways to pay the club, each
`{kind, account, purposes, note}` (plus `label` and `url` for a payment
link). `kind` is venmo, paypal, zelle, cashapp, check, or link; `purposes`
is `support` and/or `donation`. Venmo, Cash App, and PayPal have standard
payment links, so `account` is **just the name** (no `@`, `$`, or
`paypal.me/`; the sites Lambda's `_clean_payment` strips and checks it) and
both renderers build the link from it (`PAYMENT_NAMES`:
`account.venmo.com/pay?recipients=`, `cash.app/$`, `paypal.me/`), so a
name can't point anywhere else. Zelle's `account` is the email or phone
to send to, with an optional `url`: the `enroll.zellepay.com` link its QR
code opens (the Lambda accepts only https on zellepay.com), shown as
"Open Zelle". Venmo, PayPal, Zelle, and Cash App can also have `qr`, the
app's own QR code uploaded as an image (https only), shown on the card; a check is
who it's payable to, shown with Club Info's `mailing_address`; a `link`
(Stripe, Square, a donation site) is a name and its own https `url`.
**No money goes through the platform.** The **Payments** block
(`payments`: `purpose` all / donation / support, `layout` cards / list)
shows each as a card whose name or address is a plain link (no buttons).
They're live like the rest of Club Info (in the fingerprint). New clubs'
Donate page has one. Taking payments on the site (Stripe Connect) is the
planned next step; see TODO.md.

### Edit Access and disabling access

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

There's no Delete: **Disable access** turns off everything an email can
do in **that club only** (their account and other clubs are untouched) and keeps their roles, profile, team assignments, and
guardian links, so **Enable access** restores it. The staff Lambda's
`PUT .../access/{email}` sets two things:

- the Staff row's `disabled` (if they're staff), which **every Lambda's
  staff check** treats as "not on the staff" (a disabled member is
  `None`), the club list skips, and the publish Lambda leaves off the
  website (Contact blocks);
- an **AccessBlocks** row, which the family, files, schedule (Team
  Parent events), and sites (club list) Lambdas check before granting any
  family role.

You can't disable yourself, or the last admin with access. Adding a
disabled person as staff keeps them disabled. The club GET returns
`blocks` to admins.

### Player files

Contracts, medical forms, and the like, attached to a player by admins
(the file icon on the Players grid). They live in their **own private
bucket** (`infra/s3_files.tf`: no CloudFront, public access blocked,
SSE, TLS-only, **versioned**) at `files/<site_id>/<player_id>/<file_id>`,
and only the **files** Lambda can read it. PDF, JPEG, or PNG up to 10 MB.

- Admins add, replace, rename, and delete. Upload is a presigned POST,
  then `PUT ... {"confirm": true}`, which reads the version S3 stored
  (`head_object`) and records it. Replacing writes a new version of the
  same key; deleting adds a delete marker. Every version stays, and only
  admins can download old versions or deleted files.
- Admins, the coaches of the player's team, and the player's guardians
  download the current version through a presigned GET that expires in 5
  minutes (`Content-Disposition: attachment`). Players and Team Parents
  can't.
- **FileLog** records every add, replace, delete, and download (who, when,
  which version). The files Lambda may only `PutItem` it; admins see it
  in the Files dialog. Only deleting the club removes it.
- A player with files can't be deleted.

## Data (DynamoDB, `infra/dynamodb.tf`)

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo` (club
  icon URL: header and favicon), `theme`
  (`primary`/`background`/`text` hex colors; optional `secondary` (card
  details and social icons) and `surface` (card color) hex colors, written
  as `--sb-secondary`/`--sb-surface` only when set, with site.css falling
  back to the accent and a light tint; `heading_font` and
  `body_font` (keys of `FONTS`, Google Fonts picked one by one; unset, the
  `fonts` pair from `FONT_PAIRS` applies, as before), `nav` key from `NAV_LAYOUTS`: `top` header, `side`
  bar, or `split` (the header across the top, bar or banner, and the page
  links down a left sidebar under it), rendered as a `sb-nav-<key>` class on `<body>`), `info` (Club Info,
  below), `created_by`, `created_at`/`updated_at`/`published_at`
  (epoch ms).
- **Staff** - `site_id` + `email`. `role`, `name`, `added_at`, `added_by`,
  plus a public profile: `show_on_site`, `title` (falls back to the
  role), `photo`, `bio`, `phone`, `show_email`. GSI `by_email`
  (email -> site_id) lists a person's clubs. Contact blocks set to list
  staff show only `show_on_site` people, and their sign-in email only with
  `show_email`; the renderers enforce both (`staffCards`/`_staff_cards`).
- **Seasons** - `site_id` + `season_id`. `name`, `start_date`,
  `end_date`, `registration_opens`, `registration_closes` (ISO
  `YYYY-MM-DD` strings, which compare correctly as strings). A season
  that still has teams can't be deleted. New seasons must start and end
  after today, and registration can't open or close in the past; edits
  to existing seasons aren't held to that. "Today" is the date in UTC-12
  (`_earliest_today`) so a club's local "tomorrow" is never refused.
- **Teams** - `site_id` + `team_id`. `name`, `season_id`, `division`,
  `coach_emails` (must be staff; removing someone from staff unassigns
  them), `team_parent_emails` (up to 6; admins pick them from a drop-down of the
  team's players' parents and guardians, and the teams Lambda refuses a
  new one who isn't, keeping ones already set), `photo`,
  `description`, `order` (set only on create, like basketball-website's
  lists).
- **News** - `site_id` + `post_id`. Stories only: `title`, `date`,
  `end_date` (optional), `image`, `body` (plain text), `album_id`
  (optional photo album). A story shows from
  `date` until `end_date`. Events are Schedule rows, not News; the News &
  Events block reads both. The renderers decide what's current from
  `ctx.today`, so on published pages that's the day of the last publish.
- **Locations** - `site_id` + `location_id`. Saved venues: `name`,
  `address` (map link). Schedule rows point at one by `location_id` and
  the renderers resolve it at render time (`place()` / `_place()`), so a
  rename updates every row; one in use can't be deleted. Managed by admins
  and content editors (Edit Content > Locations).
- **Albums** - `site_id` + `album_id`. Photo albums: `title`, `date`,
  `description`, `photos` (up to 200 `{src, caption, type, preview}`,
  uploaded through the uploads Lambda; `type` is `image` or `video`).
  `preview` is a scaled-down JPEG (800px longest side) the editor makes
  in the browser before upload (`frontend/src/media.js`: a thumbnail of
  an image, a still frame of a video) and stores beside the original as
  `<uuid>.preview.jpg`. Grids and covers show the preview; a photo opens
  the original, a video plays in place with the preview as its poster.
  Items without one fall back to the original image (or a plain tile for
  a video); small images get none, since they're already small.
  **Videos are converted** to H.264 MP4 by AWS MediaConvert (phones record
  HEVC that most browsers can't play): saving an album starts a job per new
  uploaded video (`_convert_videos` in the albums Lambda) and marks the item
  `status: "processing"`, which both renderers skip. The job writes
  `<uuid>-web.mp4` and a still frame `<uuid>-still.<n>.jpg` beside the
  original; EventBridge (`media_converted` rule) invokes the **media**
  Lambda, which swaps the MP4 in (and the still, if the browser couldn't
  make a preview), or sets `status: "failed"`, then refreshes the site.
  The album's `conversions` map (original -> `{src, still}` /
  `"processing"` / `"failed"`) is re-applied on every save, so a stale
  editor can't restart a job or bring back the original. Once converted,
  the media Lambda deletes the original from S3 (unless another of the
  club's albums still shows it); failed ones are kept. Every album with photos
  gets its own published page at `<slug>/photos/<album_id>/`
  (`album_pages()` in renderer.py; page paths are one segment, so no
  club page can collide), whether or not anything links to it. News
  stories, games, and events link to one by `album_id`, and the renderers
  add a "Photos (n)" link to them. One that's linked can't be deleted.
  Managed by admins and content editors (Edit Content > Photos).
- **Sponsors** - `site_id` + `sponsor_id`. As basketball-website's:
  `name`, `kind` (a category line), `website`, `tier`, plus `logo`,
  `order`, and `start_date` / `end_date` (optional ISO dates: it shows on
  the website only from the one through the other, `sponsor_active` in
  the renderers; the fingerprint counts only sponsors showing that day, so
  the nightly check adds and removes them). Each club names and orders its own tiers (the site's
  `sponsor_tiers`; unset, Banner / Court / Friend of the Program).
  Managed by admins and content editors through the **Sponsors** action
  (`SponsorsSection`, as basketball-website's Sponsors admin: the levels
  (tiers) editor, then a searchable table of Sponsor / Level / Business /
  Website; click a row to edit, drag ☰ to reorder within a level, which
  saves the moved sponsor's `order`) and the sponsors Lambda, which also
  sets the tiers; saves refresh the live site. The **Content** block can
  show one too (`sponsor_on`): a random current sponsor from one level
  (`sponsor_level`), left or right of the content (`sponsor_side`), taking
  1/4, 1/3, 2/5, or 1/2 of the width (`sponsor_width`), through the same
  Spotlight script; phones stack it under the content. The **Sponsors** block (`levels`: only those levels) shows them as
  cards in one grid (`cards`), by tier (`tiers`; "Other sponsors" for a
  tier that no longer exists) or as a Spotlight: one sponsor at random on
  each visit (SITE_SCRIPT; without it, the first).
- **Schedule** - `site_id` + `game_id`. `kind` (`game`/`practice`/
  `event`), `team_id`, `date`, `time` (24-hour `HH:MM` from a time picker,
  shown "6:00 PM" by `clock()`/`_clock()`; empty = not set; older rows'
  free text passes through unchanged),
  `location_id` (a saved venue; `location`/`address` are free text from
  before Locations, rendered only when there's no `location_id`), plus per
  kind (`KIND_FIELDS` in the
  schedule Lambda; other fields are blanked on save):
  - game: `album_id`, `opponent`, `home_away` (`home`/`away`/`neutral`: "vs"/"at"/
    "vs"), `tags` (up to 6, e.g. League, Playoffs; shown as pills; the
    older single `title` label still shows when there are none),
    `our_score`/`opponent_score` (digit strings), `notes`.
  - practice: `end_time` (with `time` as the start; shown "start – end"),
    `notes`.
  - event: `title` (its name), `album_id`, `end_time`, `end_date` (multi-day),
    `details`, `link`.
    `team_id` may be `""` for every team (admins only); club-wide events
    show under every team's filter. An event is past after its last day.
  Games and practices need a team, and a team with schedule rows can't be
  deleted. Modelled on basketball-website's Schedule, minus its Locations
  table.
- **Players** - `site_id` + `player_id`. `team_id` (one row per player
  per team, like basketball-website), public `first_name`, `last_name`,
  `number` (up to 3 digits), `position`, `grade` (up to 2 digits),
  `height`, `weight` (pounds, up to 3 digits; older rows may hold free
  text, shown as is), `photo`, `bio`, and private `birth_date`, `email`,
  `phone`, `guardians` (up to 4 `{name, relationship, phone, email}`).
  `sign_in_allowed` is set only by a parent in the family portal (see
  "Families").
  `birth_date` becomes public when `birth_date_public` is `true` (a
  per-player switch, off by default): Roster blocks then show it ("Born
  Mar 4, 2012", and a Born column in tables). Private fields never
  reach a page: the publish Lambda drops them before rendering
  (`_public_player`), and the renderers only read public ones (and check
  `birth_date_public` themselves, since the editor preview has them all). The
  sites Lambda strips them from a coach's GET for teams they don't coach.
  A team with players can't be deleted.
- **AccessBlocks** - `site_id` + `email`, `disabled_at`, `disabled_by`.
  Emails whose access an admin disabled (see "Disabling access").
- **Family** - `email` + `link` (`<site_id>#parent|player#<player_id>` or
  `<site_id>#team_parent#<team_id>`), with `site_id`, `kind`, `ref_id`.
  GSI `by_site`. An index only; see "Families" above.
- **PlayerFiles** - `site_id` + `file_id`. `player_id`, `name`, `filename`,
  `content_type`, `size`, `status` (`uploading`/`ready`/`deleted`),
  `version_id`, `versions` (`[{version_id, filename, content_type, size,
  at, by}]`), `pending` (an upload not yet confirmed), created/updated/
  deleted at and by. GSI `by_player`.
- **FileLog** - `site_id` + `log_id` (`<ISO time>#<uuid>`). `player_id`,
  `file_id`, `action` (`created`/`replaced`/`deleted`/`downloaded`),
  `email`, `at`, `name`, `filename`, `version_id`. GSI `by_player`.
- **PublishedPages** - same shape as Pages: the pages as of the last
  manual Publish (see "Publishing and automatic updates").
- **Pages** - `site_id` + `page_id`. `title`, `path` (`""` for the home
  page - exactly one per club, not deletable or renamable), `order`,
  `showInNav`, `description`, `link` (optional: an https address that makes
  the page a link to another website, like an outside store: only a menu
  item, which opens it in a new tab (`external_link`/`externalLink` in the
  renderers); publishing writes nothing for it, the editor shows no
  address, search summary, or preview for it; it can't have
  blocks: the pages Lambda refuses either while the other is set, and the
  editor hides them; not the home page), and `blocks`: `[{id, type, props}]`. A whole
  page is one item, so DynamoDB's 400KB item limit is the page size limit
  (the pages Lambda returns 413).
- **Slugs** - `slug` -> `site_id`. Claims a club's globally unique
  address with a conditional put. Slugs are fixed after creation.

New clubs start from `_club_template()` in the sites Lambda: Home, About
Us, Schedule, News & Events, Sponsors, Team Store, Donate, and Register.

## API (`infra/api.tf`)

Every route is JWT-protected; nothing is public, since visitors read
static files, not the API.

| Route | Lambda | Who |
| --- | --- | --- |
| `GET/POST /sites` | `sites` | any signed-in user (lists their clubs with staff `roles` and `family_roles`; creates clubs) |
| `GET /sites/{site_id}` | `sites` | staff - returns `{site, roles, pages, seasons, teams, news, schedule, players, locations, albums, staff}` |
| `PUT /sites/{site_id}` | `sites` | admin, site builder |
| `DELETE /sites/{site_id}` | `sites` | admin |
| `POST /sites/{site_id}/pages`, `PUT/DELETE .../pages/{page_id}` | `pages` | admin, site builder |
| `GET/POST/DELETE /sites/{site_id}/publish` | `publish` | admin, site builder (GET: what's changed since the last Publish) |
| `POST /sites/{site_id}/staff`, `PUT/DELETE .../staff/{email}` | `staff` | admin |
| `PUT /sites/{site_id}/access/{email}` | `staff` | admin (`{"disabled": true|false}`; see "Disabling access") |
| `POST /sites/{site_id}/seasons`, `PUT/DELETE .../seasons/{season_id}` | `seasons` | admin |
| `POST /sites/{site_id}/teams`, `PUT/DELETE .../teams/{team_id}` | `teams` | admin; coaches `PUT` their own teams |
| `POST /sites/{site_id}/news`, `PUT/DELETE .../news/{post_id}` | `news` | admin, content editor |
| `POST /sites/{site_id}/schedule`, `PUT/DELETE .../schedule/{game_id}` | `schedule` | admin, content editor; coaches for the teams they coach (not club-wide events) |
| `POST /sites/{site_id}/players`, `PUT/DELETE .../players/{player_id}` | `players` | admin; coaches for the teams they coach |
| `POST /sites/{site_id}/locations`, `PUT/DELETE .../locations/{location_id}` | `locations` | admin, content editor |
| `POST /sites/{site_id}/albums`, `PUT/DELETE .../albums/{album_id}` | `albums` | admin, content editor |
| `GET /sites/{site_id}/family`, `PUT .../family/players/{player_id}` | `family` | parents (their children), players, team parents |
| `GET/POST /sites/{site_id}/players/{player_id}/files`, `PUT/DELETE .../files/{file_id}`, `POST .../files/{file_id}/download` | `files` | admins; download also the team's coaches and the player's guardians |
| `POST /sites/{site_id}/sponsors`, `PUT/DELETE .../sponsors/{sponsor_id}`, `PUT .../sponsor-tiers` | `sponsors` | admin, content editor |
| `POST /uploads` | `uploads` | any signed-in user (images 10 MB; videos 30 MB only with `video: true`; `preview: true` adds a presigned JPEG preview beside it) |

There are no separate GET routes for staff/seasons/teams/news/schedule/players; the club GET
returns everything the editor needs in one call.

The **media** function has no routes: the `media_converted` EventBridge
rule invokes it when a MediaConvert job ends.

Adding a function: a directory under `backend/functions/`, an entry in
`local.functions` (`infra/lambda.tf`: env vars + IAM statements; every
function also gets read access to Staff), and its routes in
`local.routes`. As in basketball-website, each function is packaged on its
own and duplicates small helpers (`_response`, `DecimalEncoder`,
`_caller_email`, `_club_for_admin`) rather than sharing a layer.

## Rendering

One block model, rendered by two ports of the same code:
`frontend/src/render/render.js` (editor preview) and
`backend/functions/publish/renderer.py` (publishing).
`backend/tests/test_renderer_parity.py` runs both on the same fixtures
and requires byte-identical output, so the preview is exactly what goes
live. Both escape every user string, allow only `http(s)`/`mailto`/`tel`/
relative URLs, and treat unexpected prop types as empty.

The **Custom HTML** block (`html`) takes the club's own HTML and keeps
only safe markup (`sanitize_html` / `sanitizeHtml`, the same tokenizer in
both renderers): an allowlist of tags (headings, text, lists, tables,
links, images), a few attributes per tag (URLs through the usual safe-URL
check, numbers as digits), no class/style/id/on* attributes, and
script/style/iframe/svg/form and the like dropped with their contents.
Unknown tags keep their text; unclosed tags are closed. The parity test
runs a pile of hostile samples through both.

**Schedule calendar view** shows one month at a time (every month from
the first item's to the last's; it opens on today's month or the nearest
end), changed with ‹ › or the arrow keys (SITE_SCRIPT, `data-cal-hidden`);
without JavaScript every month shows. Schedule and News blocks no longer
offer "How many" or "Days ahead" in the editor (those move to the club's
admin settings); blocks that already have `limit`/`days` still use them.
News & Events blocks always page their stories (6 a page, or a block's
old `limit`) and show only current ones: a story shows from its "Goes
up" `date` to its "Comes down" `end_date`; there's no "Older news" view
any more. Events drop off once their last day has passed.

**Header & footer** live in `theme` too: `header_style` (`bar`, the
original header, or `banner`: the accent color behind a large logo, the
name, and `header_tagline`, with `header_logo_size`; top header only),
and `footer_contact` / `footer_socials` (`"on"`: the club's email and
phone, and social links, from Club Info). The Privacy policy and Terms
links (to the pages made from Club Info's `privacy`/`terms` text) show
in every footer when set. The defaults render the
original header and footer byte for byte. **Header settings** (Website Style > Header) split the header into
its own choices once a club edits it (`header_custom: "on"`; until then
`header_style`'s bar or banner renders byte for byte): `header_bg` (page = no fill,
light, accent, secondary, or a hex color) and `header_text` (auto = the
text color on page/light and white on others, text, white, accent,
secondary, or hex), written as `--sb-hdr-bg`/`--sb-hdr-text` on the header, `header_title_size` s/m/l, `header_title_align` left/center,
`header_icon` on/off with `header_icon_size` s/m/l and `header_icon_place`
(title, or `corner`: with a centered title, the icon at the left edge;
not in the side menu or on phones), `header_links` beside /
below the title (top header only), and the tagline (`HEADER_SETTINGS` in
both renderers, `sb-hdr-*` classes). The editor seeds them from the old
bar or banner on the first change (`headerSeed`). The Sign-in link's place
(`header_signin`: "" in the page links, `header`/`both` also in the top
band of Header + side menu, `hidden`) and words (`header_signin_label`:
Sign in / Sign up / Sign in / Sign up; all open the same sign-in page)
apply with or without `header_custom`.

**Text styles and block layout** live in `theme` (drafts until Publish):
per-element size, weight, font, case, and color for H1-H3, body size,
link color/underline, button color/text color/shape/case, heading letter spacing,
and the default block alignment, width, and spacing. The renderers
(`STYLE_VARS`, `style_vars`/`styleVars`) write only *changed* values as
`--sb-*` variables, which `shared/site.css` reads with the original look
as each fallback, so a site that never sets them renders exactly as
before. Each block can override the layout with `layout_align`,
`layout_width`, `layout_spacing`, and `layout_background` props (empty =
site default); sections get `sb-lay-*` classes only for non-default
choices. Content width is narrow, normal, or wide (a block's old
`full` falls back to the site default). The Hero keeps its own alignment
and the Image its own width.
Every value is from a fixed list or a hex color, never typed CSS. A
Columns block (blocks side by side, stacking on phones) is planned next.

The **Contact** block shows the club's email, phone, street address (a
Google Maps link), mailing address, and social links (as icons), always
from Club Info (an older block's own email, phone, and address are
ignored); `show` (a list) picks which, and `layout` is
list, cards, or one line (blocks from before `show` render as they did).
Staff have their own **Staff** block (`staff`: who, layout cards / list /
table, and which fields); a Contact block's old `staff` setting still
renders and stays editable where it's set. Staff privacy holds either
way: only `show_on_site` people, and email only with `show_email`.

The **Content** block (`content`) is one block, every part optional: a
heading (`heading_size`: `small` h3, unset h2, `large` the page's
h1; the older `xlarge`, no longer offered, still renders bigger; every
other block's heading takes the same three sizes, `blockHeading`/
`_block_heading`, added to each block's Heading field in blockTypes.js; icons beside the heading, `inline: true` in
blockTypes.js), `text` (Markdown), a button (`show_button` toggle; blocks from before it show
one when it has text), and a full-width background photo (`image`, no longer
offered: the editor shows it only where it's set; new blocks use the
standard Background). Alignment, spacing, and
background come from its Layout. It replaces the older `hero`, `text`, and
`cta` blocks, which still render for pages that have them and convert on
first edit (`becomes(props)` in blockTypes.js maps their fields: a Hero
becomes a large, centered, roomy Content block; a Call to action a
centered one on a light panel).

**Block backgrounds** (Layout): `layout_bg_on` turns on a panel around
the block's content (`_panel`/`panel()`): a color (`layout_bg_color`
light / accent / secondary / custom with `layout_bg_hex`) or a darkened photo
(`layout_bg_kind` photo, `layout_bg_photo`), with an optional border
(`layout_border`) and rounded corners (`layout_rounded`; `layout_radius`
`small` 8px / unset 16px / `large` 28px). The older
full-width `layout_background` still renders where it's set.

**News & Events order**: with Show "Events & news" the block is one
list (no "Upcoming events" / "News" headings), closest to `ctx.today`
first on either side, an event under way counting as today, and the
event first on a tie (`byToday`/`by_today`); it pages like news. The
fingerprint records that order (`by_today`), since it shifts day by day.

**News & Events popups**: in the cards, featured, and compact layouts a
story or event opens a `<dialog>` (rendered into the page, opened by
`SITE_SCRIPT` from `data-dialog`) with the whole item (photo, date and
place, full text, an event's "More info" link) and its album (up to 12
thumbnails and a link to the album page). Without JavaScript the title
still links to the "Link to" page. The List layout shows items in full.

**Schedule Calendar view** (`calendar`: `list` or `calendar` first) adds a
List / Calendar switch (SITE_SCRIPT) and month grids of the same rows
(`_calendar`/`calendar()`), each a `.sb-month-group` so the team filter
applies; phones get a list of the busy days. **News "Older news"**
(`paging: on`) pages through every past story (`older_news`), "How many"
per page, with Newer / Older buttons (SITE_SCRIPT); the fingerprint
includes those stories. **Schedule paging** (`paging: on`) does the same
for the Schedule list (all rows, "How many" per page, 10 if All; Earlier /
Later, or Newer / Older for results); the calendar isn't paged. The
script counts only rows the team filter left and starts again at page 1
when it changes. Without JavaScript all of these just show everything.

**Schedule "Days ahead"** (`days`: 7/14/30/60/90) hides rows later than
today + N days. The publish fingerprint records which of those windows
each upcoming game is in (`days_window`), so the nightly refresh
republishes when a game enters one.

**Markdown** in block text (`markdown`/`_markdown`): the Content block's
text, Features cards, and the older Text and Call to action blocks take
a small, safe subset (paragraphs with single line breaks kept as `<br>`,
`#`-`###` headings as h2-h4, `-`/`1.` lists, `>` quotes, fenced code,
`---` rules; bold, italic, strike, code, `[text](url)` links through the
usual URL check, backslash escapes). No raw HTML: `<` is always escaped.
The Custom HTML block and club data (news, bios, event details) don't
use it. The parity test runs a pile of edge cases through both ports.

The **Features** block's cards are collapsible unless `collapse` is
`false` (unset counts as on): a card with both a title and text renders
as `<details>`, title in the `<summary>`, so it opens without any script.

The **Photos** block (`photos`) covers every photo grid: `source` is
`upload` (photos uploaded into the block), `album` (one album), or
`albums` (all albums as cards). It renders through the older `gallery`,
`album`, and `albums` renderers, byte for byte, so blocks of those types
already on pages keep working; the editor no longer offers them, shows
them as Photos (`hidden`, `becomes` in blockTypes.js), and turns one
into a Photos block on its first edit.

The **Video** block (`video`) is the only thing that puts an `<iframe>`
on a page: it takes just the 11-character video ID (and a start time)
from a YouTube link (`youtube_embed` / `youtubeEmbed`) and builds the
`youtube-nocookie.com/embed/...` URL itself, so a link can't embed any
other site. In the editor preview (a sandboxed iframe) the player may
not play; published pages are unaffected.

Published pages carry exactly one script, the platform's own
`SITE_SCRIPT` (in both renderers): below 720px it hides the page links
behind a Menu button, like basketball-website's `initNavToggle`, and it
runs the Schedule block's team filter. Things only hide once it has run
(`html.sb-js`), so nothing breaks without JavaScript. User content never adds script; the safety tests count
`<script` tags.

Published layout on the sites bucket: `<slug>/index.html`,
`<slug>/<path>/index.html`, `<slug>/photos/<album_id>/index.html` (one
per photo album), shared `_assets/site.css` (from
`shared/site.css`, also inlined into the preview) and `_assets/404.html`,
and `uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing rewrites every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
just write (deleted or renamed pages).

### Publishing and automatic updates

Page edits and the Website Style (`theme`, the only field in
`SITE_SNAPSHOT_FIELDS`) are drafts until an admin clicks Publish. Club
data (schedule, news, staff profiles, team names) and Club Info (name,
description, icon, contacts) go live on their own: refreshes render the
live identity over the frozen theme (`IDENTITY_FIELDS`), and it's in the
fingerprint.

- **Publish** renders the current pages and settings, then saves a copy:
  pages to **PublishedPages** (`site_id` + `page_id`), settings to the
  site's `published_site`, plus `published_fingerprint`.
- **The fingerprint** (`_fingerprint` in the publish Lambda) hashes the
  club data *as the site shows it on a given day*: current news and
  events, each game and whether it's a result yet, public staff
  profiles, and teams that have games. It reuses the renderer's own
  date rules, so it changes exactly when the rendered pages would.
- **Saves** to news, schedule, staff, and teams call `_refresh_site()`,
  an async invoke of the publish Lambda with `{"site_id"}`. It
  recomputes the fingerprint and re-renders from PublishedPages +
  `published_site` + live club data only if it changed (otherwise
  `"unchanged"`, no S3 writes). A failed invoke doesn't fail the save.
- **Nightly** (EventBridge rule, 00:10 UTC) invokes it with
  `{"nightly": true}`; it scans for published clubs and fans out one
  async refresh per club, so date windows roll over with no save.
- Direct invokes have no `requestContext`, which is how the handler tells
  them from API calls; only IAM principals can send them. Clubs published
  before automatic updates existed have no snapshot and need one manual
  Publish to opt in.

Data blocks read club data from `ctx` rather than block props: the
News & Events block (`ctx.news` stories plus `ctx.schedule` events,
`ctx.today`; layouts list/cards/featured/compact) and the Contact block's staff list (`ctx.staff`). The
editor passes its club state to the preview; the publish Lambda queries
the tables. The Schedule block (`ctx.schedule`, `ctx.teams`, `ctx.today`;
layouts table/cards/compact, one team or all with a team filter) works the
same way, as does the Roster block (`ctx.players` and `ctx.teams`, public
fields only; `teams` is the list of teams to show, in order, each under its
name when there are two or more; older blocks' single `team` still works;
table or cards (square photos), height/weight only when the block's `size`
is `show`; in the table each name opens a popup with the player's photo,
details, and bio, as News & Events popups do),
and the Photo albums / Photo album blocks (`ctx.albums`). Cards and
compact rows in News & Events link through a title link that CSS
stretches over the card, so the Photos link can sit inside (links can't
nest).

Block form fields may give `options` as a function of the club data
(the Schedule block's team picker); the Editor resolves it.

Adding a block type: fields/defaults in `frontend/src/blockTypes.js`, a
renderer in **both** `render.js` and `renderer.py`, CSS in
`shared/site.css`, and a fixture in `test_renderer_parity.py`.

## Editor (`frontend/src`)

React 19 + Vite, plain JS. Hash routes: `#/` (Dashboard, the user's
clubs) and `#/sites/<id>` (Editor). The Editor's top bar switches between
sections: Pages (the page editor), Schedule & News (one section with
Schedule / Events / News buttons), Players, Teams, Seasons, and Staff
(admins).
Schedule (games and practices) is an inline-editable grid (`GamesGrid` in `ClubSections.jsx`:
per-row drafts, Save / Enter / Save all, address-label-notes behind
"More"); the other lists use `RecordSection`'s table + modal form.
`FieldList` lays fields out two columns wide; `half: true` pairs short
fields (date | time). Players is the same kind of grid, one team at a
time, with photo/bio/private contacts behind "More". Coaches get Schedule
& News (Schedule and Events for their teams), Players (every roster
visible, theirs editable), and Teams. The club data screens are `ClubSections.jsx`, built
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
  and Publish opens `PublishReview.jsx`. Without that route (not yet
  deployed) the status falls back to comparing `updated_at` with
  `published_at`.
- **Block settings** use `FieldList` with `visual`: picture cards for
  layouts, a stepper for how many, buttons/option cards for short choices,
  chips for checklists (`visualKind` in Fields.jsx), and icon buttons with
  tooltips for Layout's alignment, width, and spacing (a field's `icons`).
  A block's background and border (Layout's `background` fields) are set in
  its Content section, each a box with a switch in its title (`ToggleBox`),
  after a box of the block's own fields; the background's color is a drop-down with a swatch of each site color
  (`colorselect`, Custom adds a picker beside it). List fields with `collapsible` (Features cards) fold each item
  to its title. Same saved values.
- **Add a block** (`BlockMenu.jsx`) groups the types with icons and a
  search; **New page** offers templates (`pageTemplates.js`), whose blocks
  go in the create request.
