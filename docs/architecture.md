# Architecture

Shared by the frontend and the backend. Frontend-only notes are in
`frontend/CLAUDE.md`, backend-only notes in `backend/CLAUDE.md`; each
loads when working in that folder.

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

### Workspaces (summary)

After sign-in, Home lists the person's clubs, each with one set of
action tiles from all their roles there (`frontend/src/workspaces.js`).
Workspaces are presentation; **the Lambdas decide what each role may
actually do**. The UI details are in `frontend/CLAUDE.md`.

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

### Disabling access

Edit Access has no Delete: **Disable access** turns off everything an email can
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

Contracts and forms attached to players, in their own private, versioned
bucket that only the files Lambda reads (see `backend/CLAUDE.md`). Admins,
the team's coaches, and the player's guardians download; every change and
download is logged in FileLog.

## Data (DynamoDB, `infra/dynamodb.tf`)

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo` (club
  icon URL: header and favicon), `theme`
  (`primary`/`background`/`text` hex colors; optional `secondary` (card
  details and social icons) and `surface` (card color) hex colors, written
  as `--sb-secondary`/`--sb-surface` only when set; optional `on_primary`
  (the words on primary/secondary-colored things: buttons, tags, date
  tiles, filled headers; `--sb-on-primary`, white when unset), with site.css falling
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
  manual Publish (see "Publishing and automatic updates" in
  backend/CLAUDE.md).
- **Pages** - `site_id` + `page_id`. `title`, `path` (`""` for the home
  page - exactly one per club, not deletable or renamable), `order`,
  `showInNav`, `description`, `link` (optional: an https address that makes
  the page a link to another website, like an outside store: only a menu
  item, which opens it in a new tab (`external_link`/`externalLink` in the
  renderers); publishing writes nothing for it, the editor shows no
  address, search summary, or preview for it; it can't have
  blocks: the pages Lambda refuses either while the other is set, and the
  editor hides them; not the home page), `child` (a sub-menu page under
  the page before it; not the home page), `divider` (set on create only: a
  line in the menu, or its `title` as a small label; it gets an automatic
  `divider-…` address but no blocks, and nothing is published for it), and
  `blocks`: `[{id, type, props}]`. A whole
  page is one item, so DynamoDB's 400KB item limit is the page size limit
  (the pages Lambda returns 413).
- **Slugs** - `slug` -> `site_id`. Claims a club's globally unique
  address with a conditional put. Slugs are fixed after creation.

New clubs start from `_club_template()` in the sites Lambda: Home, About
Us, Schedule, News & Events, Sponsors, Team Store, Donate, and Register
(their schedule and news blocks are Schedule & News blocks).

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
