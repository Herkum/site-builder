# Architecture

Shared by frontend and backend (their own CLAUDE.md load in their folders).

```
Editor (React SPA) --> CloudFront "app" --> S3 app bucket
Editor --> Cognito Hosted UI (email/password, optional Google) --> id_token
Editor --> API Gateway (JWT on every route) --> Lambda (Python) --> DynamoDB
Editor --> uploads Lambda (presigned POST) --> browser uploads to S3 sites bucket
Publish Lambda --> renders HTML --> S3 sites bucket
Visitors --> CloudFront "sites" --> S3 sites bucket (/<slug>/...)
```

## Two origins

Editor and published sites have **separate CloudFront distributions and
buckets**: pages are user-authored, and the editor keeps its Cognito token
in `localStorage` (`auth.js`), readable by any same-origin page. For the
same reason the preview iframe is `sandbox="allow-scripts"` only. Don't
merge them or loosen the sandbox.

## Clubs, staff, and roles

One site = one club. **Staff** rows (club + **verified email**, `roles`)
say who manages it. Every Lambda checks the caller's Staff row first
(`caller_email()`: JWT `email` + `email_verified`); not staff = 404. Roles
(`ROLES`/`staff_roles()` in common.py; old rows have one `role`, every
reader accepts both):

- **Admin** (`admin`): everything (see the permission table). The last
  admin can't lose the role or be deleted.
- **Web Builder** (`site_builder`): pages, Website Style, publishing. Club
  name/description/icon are Club Info (admins).
- **Content Editor** (`content_editor`): news and every team's schedule,
  club-wide events included; live through automatic updates, not Publish.
- **Coach** (`coach`): reads the club; edits `description`/`photo` and
  schedules of teams whose `coach_emails` list them; read-only rosters,
  private profiles, all guardian contacts (hidden ones too) and player
  files of those teams; no family documents. Only Coach-role staff can be
  in `coach_emails`; losing the role unassigns them.

Adding staff only writes the row (no invite yet), so someone can be added
before they have an account.

**Workspaces** (`frontend/src/workspaces.js`): Home shows each club's
action tiles from all the person's roles. Presentation only: **the Lambdas
decide what each role may do**.

### Family roles

No Staff row: roles come from **verified email on club data**, served by
the **family** Lambda (`FamilyPortal.jsx`, workspaces with `family: true`).

- **Parent**: the parent or a `can_sign_in` contact of a **Family**
  (admins' **Parents**, families Lambda) while its `sign_in` isn't `"off"`
  and `access_until` hasn't passed in the club's time zone (`family_open`,
  `caller_families`). Sees the family record and files, and each linked
  child's profile, schedule and files. **My Family** (Players layout, each
  edit saved on its own; `_update_family` takes only the changes sent):
  edit people's name, relationship, phone, `contact_email`, visibility;
  add contacts (one with an email can sign in), remove contacts (ends only
  their access to this family), add children (no team, birth date
  required). Sign-in emails on file stay admin-only.
- **Player**: the player's `email`, if 13+ by `birth_date` or a parent set
  `sign_in_allowed` (COPPA; no birth date = under 13). Changing the
  sign-in email clears the approval; `contact_email` doesn't. Edits their
  own roster fields, phone, contact email and photo (uploads from their own
  folder; the sites distribution serves photos publicly).
- **Team parent flag** (`team_parent_emails`, up to 6 per team): set in
  Parents (family modal, Access/Logs) or Edit Teams. Active only while the
  email is an active parent with a child on that team; then **My Team**
  shows the team's shared contacts and lets them manage team events (not
  games, practices or club-wide events). Grants no other access. A stale
  flag stays (admins remove it in Edit Teams) and works again if
  eligibility returns. The club list returns `family_roles` and a
  `team_parent` boolean; the portal checks each team. Old
  `team-parent/team` bookmarks resolve to `parent/team` or another family
  screen.

The **Family** table (`email` + `link`) is only an email -> club index,
re-put on every players/teams save (self-repairing); readers re-check the
family, player and team rows. Published sites' "Sign in" link
(`sign_in_url`/`signInUrl`, the publish Lambda's `APP_ORIGIN`) opens
`#/club/<site_id>`; the hash survives the Cognito redirect (`return_hash`).

### Player and family permissions

**Linked children**: players on a family the parent can currently access.
A coach who is also a parent edits their children through the parent
workspace; the coach workspace stays read-only.

| Action | Parent | Player | Coach | Admin |
| --- | --- | --- | --- | --- |
| Manage team events | Teams with an active flag | No | Assigned teams | All |
| View roster details | Linked children + teammates | Self | Assigned teams | All |
| View private player details | Linked children | Self | Assigned teams | All |
| View guardian contacts | Own family + shared teammate contacts | No | Assigned teams, hidden too | All |
| Edit roster details, phone, contact email, photo | Linked children | Self | No | All |
| Edit name, birth date, team, bio | No | No | No | All |
| Change player sign-in email | Linked children | No | No | All |
| Approve/revoke a child's sign-in | Linked children | No | No | No |
| Edit, add, remove family contacts; add children (no team) | Own family | No | No | All |
| Change existing sign-in emails, sign-in settings, teams | No | No | No | All |
| Download player documents | Linked children | No | Assigned teams | All |
| Download family documents | Own family | No | No | All |
| Upload new documents | Linked children, own family | No | No | All |
| Replace, rename, delete documents | No | No | No | All |
| Activity logs, old versions, deleted files | No | No | No | All |

- **Visibility**: `hide_contact` hides a person from other parents (Team
  Parents too). Teammates' private phone, email, birth date and documents
  never reach parents. Photos are public; files are private.
- **Activity logs** (FileLog): actor, time, action; profile edits list
  changed field names without values; file changes and downloads too.

### Club Info and {{club.*}} tags

**Club Info** (admins): `name`, `description`, `logo` (header, favicon),
`info`: `email`, `phone`, `street_address`, `mailing_address`, `website`,
`timezone` (U.S. IANA; unset/unsupported = `America/Los_Angeles`), social
links (`instagram`, `x`, `facebook`, `tiktok`, `youtube`, `threads`; each
checked against its domain), `privacy`/`terms` (Markdown, 30,000 chars;
published at `legal/privacy/`, `legal/terms/` by `legal_pages()`, linked
from every footer). Every site also gets Site Builder's Cookie policy
(`COOKIE_POLICY`, `legal/cookies/`, always in the footer).

Block text and links take `{{club.email}}` ... `{{club.name}}`: both
renderers fill every string prop first (`club_tags`/`clubTags`,
`_fill_tags`/`fillTags`), so tags get normal escaping and URL checks;
unknown tags stay as typed. Club Info is **live data** (in `_club_data` and
`_fingerprint`); saving it refreshes the site.

### Payment methods and the Payments block

`info.payments`: up to 10 `{kind, account, purposes, note}` (+ `label`,
`url` for a link). `kind`: venmo, paypal, zelle, cashapp, check, link;
`purposes`: `support`/`donation`.

- Venmo, Cash App, PayPal: `account` is **just the name**
  (`_clean_payment` strips `@`, `$`, `paypal.me/`); renderers build the
  link (`PAYMENT_NAMES`).
- Zelle: email or phone, optional `url` (https zellepay.com only).
- Venmo, PayPal, Zelle, Cash App may have `qr` (uploaded image).
- Check: payee, shown with `mailing_address`. Link: name + https `url`.

**No money goes through the platform.** The **Payments** block (`purpose`
all/donation/support, `layout` cards/list) shows plain links; live like
Club Info. Stripe Connect is next (TODO.md).

### Registration

Parents: **Registration** (`#/sites/<id>/parent/registration`): open
programs and, per child, their active registrations (withdraw until
accepted) and the divisions still open to them. A child may take several
divisions of a program, each once, from any family. "Add a child" with a
name the family has registers that child; a new child reloads the
portal's family data. Admins: **Registration** (programs, accept /
waitlist / decline, paid). An admin who is also a parent gets both tiles.
No payments or emails yet.

### Messages (team messaging, in-app)

**Messages** tile for admins, coaches, parents and players (`Messages.jsx`,
its own GET; the **messages** Lambda). No email or SMS yet (TODO.md). Team
membership is worked out from club data on every request (`_club`), never
stored: coaches (Coach-role staff in `coach_emails`), parents (sign-in
emails of open families with a child on the team), the Team Parent (a
parent of the team in `team_parent_emails`), players (own email, 13+ or
approved). Disabled people (Edit Access) are in no team.

| Channel | Reads | Posts |
| --- | --- | --- |
| Announcements | everyone on the team, players too | coaches, Team Parent |
| Parents & Coaches (`team`) | coaches, parents | same |
| Parents | parents | same |
| Coaches & Team Parents | coaches, Team Parent | same |
| Players + Coaches (`players`) | the team's players and coaches (no parents) | same; only coaches attach files |
| One-to-one (`dm-<id>`) | the two adults (coach or parent) | same, while both are still on the team |

- **Never a message to a single player**: players read Announcements and
  talk only in Players + Coaches.
- **Players + Coaches** is off until an admin turns it on for the team
  (`players_group`, Edit Teams; meant for high-school teams). Switched off,
  members lose it; admins still read what's there.
- **Files** (coaches, Players + Coaches): PDF, JPEG, PNG up to 10 MB, 5 per
  message. `POST .../attachments` gives a presigned POST (row
  `a#<team>#<id>`, `uploading`); the message naming it checks the upload
  (`head_object`) and attaches it (once). Downloads: a 5-minute link for
  anyone who reads the channel, logged in FileLog (`team_id`,
  `message_file_downloaded`). Removing the message deletes its files
  (every version); uploads never attached are deleted after a day.
- **Admins** read every team (`joined: false`) and remove any message;
  writers remove their own. Removing blanks the text and keeps the row
  (`removed_by` writer/admin).
- Members are shown by name and role only; responses carry opaque person
  ids (`_person_id`), never sign-in emails.
- **Season end** (the team's season `end_date`, club time zone): read-only;
  hidden and deleted `RETENTION_DAYS` (90) later by a daily cleanup
  (EventBridge, `{"cleanup": true}`), with teams that no longer exist,
  their files included.
- Unread counts come from read markers (the last message id seen; your own
  posts count as read); Home's tile shows the club total
  (`?summary=1`). The screen refreshes every 30-60s while visible.

### Disabling access

Edit Access has no Delete. **Disable access** turns off everything an email
can do in **that club**, keeping roles, profile, teams and family links for
**Enable access**. `PUT .../access/{email}` sets the Staff row's `disabled`
(`staff_member()` treats it as not staff; the club list and Contact blocks
skip it) and an **AccessBlocks** row (`access_blocked()`, checked by the
family, files, schedule and sites Lambdas before any family role). You
can't disable yourself or the last enabled admin; re-adding a disabled
person keeps them disabled. The club GET returns `blocks` to admins.

### Player and family files

Private versioned bucket, read only by the files Lambda (backend/CLAUDE.md).
Parents add files for their family and linked players and confirm only
their own pending uploads; only admins replace, rename, delete. Every
change and download goes to FileLog.

## File storage (S3)

Three buckets (`infra/s3_*.tf`, `site-builder-<name>-<account>`). S3 has
no folders: the key's path is the only grouping.

| Bucket | Key | What | Written by |
| --- | --- | --- | --- |
| `app` | `index.html`, `config.js`, `assets/*` | The editor | Terraform apply |
| `sites` (public via CloudFront) | `<slug>/…/index.html`, `<slug>/photos/<album_id>/`, `<slug>/legal/…` | Published pages | publish Lambda |
| `sites` | `_assets/site.css`, `_assets/404.html` | Shared by every site | Terraform apply |
| `sites` | `uploads/<uploader's Cognito sub>/<uuid>.<ext>` | Every public image and video | uploads Lambda (presigned POST) |
| `sites` | `uploads/<sub>/<uuid>.preview.jpg` | 800px album preview (`media.js`) | uploads Lambda |
| `sites` | `uploads/<sub>/<uuid>-web.mp4`, `<uuid>-still.<n>.jpg` | Converted album videos | MediaConvert (albums, media Lambdas) |
| `player-files` (private, versioned) | `files/<site_id>/<player_id>/<file_id>` | Player documents | files Lambda |
| `player-files` | `files/<site_id>/families/<family_id>/<file_id>` | Family documents | files Lambda |
| `player-files` | `files/<site_id>/teams/<team_id>/messages/<attachment_id>` | Players + Coaches message files | messages Lambda |

Public uploads, by section (all `uploads/<sub>/…`; the record stores only
the URL): Club Info logo and payment QR codes; Website Style background
picture and block background photos; Image blocks (`src`, `images`);
Teams photo; staff photo (Edit Access); News photo; player photo
(Players; players and parents upload their own); Sponsors logo; Albums
photos and videos (+ preview, converted MP4 and still).

- **Public uploads aren't catalogued**: grouped by uploader, not club; no
  table lists them. Replacing a photo or deleting an album, sponsor or
  club leaves the file (only a converted video's original is deleted, by
  the media Lambda, when no other album uses it).
- **Private files are catalogued** (PlayerFiles row + FileLog per change
  and download). Old versions and delete markers are kept (only
  incomplete multipart uploads expire); deleting a club removes every
  version under `files/<site_id>/` and its `<slug>/` pages.

## Data (DynamoDB, `infra/dynamodb.tf`)

Dates are `YYYY-MM-DD` strings (compare as strings); timestamps epoch ms.

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo`, `info`,
  `created_*`/`updated_at`/`published_at`, `theme`: `primary`/
  `background`/`text`; optional `secondary`, `surface`, `on_primary`
  (white when unset), written as `--sb-*` only when set;
  `heading_font`/`body_font` (`FONTS`; unset = `FONT_PAIRS` `fonts`);
  `nav` (`NAV_LAYOUTS` top/side/split, `sb-nav-<key>` on `<body>`). More
  theme keys in rendering.md.
- **Staff** - `site_id` + `email`. `roles`, `name`, `added_at`/`_by`,
  `disabled`, public profile `show_on_site`, `title` (default the role),
  `photo`, `bio`, `phone`, `show_email`. GSI `by_email`. Renderers show
  only `show_on_site`, email only with `show_email`.
- **Seasons** - `site_id` + `season_id`. `name`, `start_date`, `end_date`,
  `registration_opens`/`_closes`. Not deletable with teams. New seasons
  can't have past dates ("today" is UTC-12, `_earliest_today`).
- **Teams** - `site_id` + `team_id`. `name`, `season_id`, `division`,
  `players_group` (Players + Coaches messaging; admins), `coach_emails` (staff), `team_parent_emails` (up to 6; an active parent
  with a child on the team when assigned), `photo`, `description`, `order`.
- **News** - `site_id` + `post_id`. `title`, `date`, `end_date`, `image`,
  `body` (plain text), `album_id`. Shown `date`..`end_date` by `ctx.today`
  (published pages: the last publish day). Events are Schedule rows.
- **Locations** - `site_id` + `location_id`. `name`, `address` (map link).
  Schedule rows reference one (`place()`/`_place()`); in-use ones stay.
- **Albums** - `site_id` + `album_id`. `title`, `date`, `description`,
  `photos` (up to 200 `{src, caption, type image/video, preview}`).
  - `preview`: an 800px JPEG made by the editor (`media.js`),
    `<uuid>.preview.jpg`; grids show it, else the original.
  - **Videos are converted** to H.264 MP4 (MediaConvert): saving starts a
    job per new video (`_convert_videos`, `status: "processing"`; renderers
    skip items with a status). EventBridge (`media_converted`) runs the
    **media** Lambda: swaps in `<uuid>-web.mp4` (+ `<uuid>-still.<n>.jpg`
    without a preview) or sets `"failed"`, refreshes the site, deletes the
    original unless another album uses it. `conversions` is re-applied on
    every save so a stale editor can't undo it.
  - Each album with photos publishes at `<slug>/photos/<album_id>/`
    (`album_pages()`). Stories, games, events link one by `album_id`; a
    linked album can't be deleted.
- **Sponsors** - `site_id` + `sponsor_id`. `name`, `kind`, `website`,
  `tier`, `logo`, `message` (plain text, up to the level's
  `message_limit`), `order`, `start_date`/`end_date` (shown only between,
  `sponsor_active`; the fingerprint counts active ones). Tiers: the site's
  `sponsor_tiers` (names, what renderers read; default Banner / Court /
  Friend of the Program) and `sponsor_levels` (`{name, price_cents,
  description, benefits, event_limit, message_limit, start_date,
  end_date}`, written together by
  `PUT .../sponsor-tiers`; names-only saves keep kept levels' details).
  Unset limits = none. Price and benefits are a record only.
  New clubs start with the default names only;
  `backend/scripts/sample_sponsor_levels.py` gives clubs without details
  sample ones. `Sponsors.jsx` edits levels. A
  level's dates (when it's offered) are copied onto a sponsor when it's
  put at that level unless its dates were set by hand (`adjustValues`);
  only the sponsor's own dates decide what shows. Drag
  ☰ to reorder within a tier.
- **Schedule** - `site_id` + `game_id`. `kind` game/practice/event,
  `team_id`, `date`, `time` (`HH:MM`, `clock()`/`_clock()`; old text
  passes through), `location_id` (old `location`/`address` only without
  it). Per kind (`KIND_FIELDS`; others blanked on save):
  - game: `opponent`, `home_away` (vs/at/vs), `tags` (up to 6; old `title`
    when none), `our_score`/`opponent_score` (digits), `notes`, `album_id`.
  - practice: `end_time`, `notes`.
  - event: `title`, `end_time`, `end_date`, `details`, `link`, `album_id`,
    `sponsor_id` (admins and content editors; others' saves ignore it);
    `team_id` `""` = club-wide (admins only). Past after its last day.
    A sponsor's events dated within its sponsorship count against its
    level's `event_limit` (`_sponsor_limit_error`, checked when an event
    is linked or moves).

  Games and practices need a team; a team with rows can't be deleted.
- **Players** - `site_id` + `player_id`, one row per player per team
  (`team_id` `""` = no team: admins only). Public: `first_name`,
  `last_name`, `number` (≤3 digits), `position`, `grade` (≤2), `height`,
  `weight` (≤3), `photo`, `bio`. Private: `birth_date`, `email`, `phone`,
  `contact_email`, `sign_in_allowed` (parents only), `hide_contact`.
  Private fields never reach a page: the publish Lambda drops them
  (`_public_player`) and renderers read only public ones (checking
  `birth_date_public` themselves). The sites Lambda limits coach rosters
  to their teams. A team with players can't be deleted.
- **Families** - `site_id` + `family_id`. `parent` `{name, relationship,
  email (signs in), phone, contact_email, hide_contact}`, `contacts` (up
  to 6, also `notify`, `can_sign_in` (needs an email)), `player_ids` (up
  to 20 player rows; older `children` `[{player_ids}]` read by
  `family_players`, converted on save), `sign_in` on/off, `access_until`
  (empty = no end), `family_revision`, created/updated at/by. The Parents
  form sends `children` and the families Lambda writes those rows
  (`_apply_children`: a new child reuses the team's same-name player; one
  taken out stays on the roster). A parent's email heads one family per
  club (`_email_taken`); contacts may be in several. A family with files
  can't be deleted. Billing will attach to `family_id`.
- **Programs** - `site_id` + `program_id` (registrations Lambda, admins).
  `name`, `season_id`, `location`, `summary`, `status` draft (hidden) /
  open / closed, `registration_opens`/`_closes` (unset = the season's),
  `fee_cents` (once), `monthly_cents` for `months` (0 = until withdrawn),
  `divisions` (up to 20 `{division_id, name, team_id ("" = camp or
  clinic), capacity (0 = none), schedule}`, own `fee_cents`/
  `monthly_cents` only when set; `_fees`). `accept_rev` changes with every
  accept, in the same transaction, so concurrent accepts can't overfill a
  division; program saves check it. Divisions or programs with
  registrations can't be removed.
- **Registrations** - `site_id` + `registration_id`: one child in one
  division. `program_id`, `division_id`, `family_id`, `player_id`, name,
  birth date, `status` pending/accepted/waitlisted/declined/withdrawn,
  `fee_cents`/`monthly_cents`/`months` (copied at submit and on a division
  change), `paid` (+ `paid_at`/`_by`, admins; no payments yet), `note`,
  `admin_note`, `roster_player_id`, `revision`. Parents submit while the
  program is open (existing child, or a new one added on no team); one
  active registration per child per division (`_duplicate`, across
  families); a full division waitlists; withdraw until accepted.
  **Accepting** (`_place`) puts the child on the division's team: their
  row on it, else their no-team row moved, else a new linked row (one
  transaction with the family). Declining leaves the roster alone.
- **AccessBlocks** - `site_id` + `email`, `disabled_at`, `disabled_by`.
- **Messages** - `site_id` + `msg_key`: messages
  `m#<team_id>#<channel>#<message_id>` (`message_id` = 13-digit ms + `-` +
  8 hex, so keys sort by time; `body` up to 2,000 chars, `author` email,
  `author_name`/`author_role` as written, `removed_*`), conversations
  `t#<team_id>#<dm-id>` (`members`, `names`, `last_at`), read markers
  `r#<email>#<team_id>#<channel>` (`last`), files `a#<team_id>#<id>`
  (`status` uploading/attached, `uploader`, `name`, `content_type`,
  `s3_key`, `message_id`; the message lists `attachments` with
  `version_id`). Every row has `team_id`.
- **Family** - `email` + `link` (`<site_id>#player#<id>`,
  `#family#<id>`, `#team_parent#<team_id>`), `site_id`, `kind`, `ref_id`.
  GSI `by_site`. Index only (old `parent` rows grant nothing). Player and
  family writes commit with their links (`save_player`, `save_family`);
  `family_revision` rejects overlapping writes.
- **PlayerFiles** - `site_id` + `file_id`. `player_id` or `family_id`,
  `name`, `filename`, `content_type`, `size`, `status`
  uploading/ready/deleted, `version_id`, `versions`, `pending`, created/
  updated/deleted at/by. GSIs `by_player`, `by_family`.
- **FileLog** - `site_id` + `log_id` (`<ISO time>#<uuid>`). `player_id` or
  `family_id`, `action`, `email`, `at`, file details or changed field
  names; commits with the change. GSIs `by_player`, `by_family`.
- **PublishedPages** - two slots per club (`site_id`,
  `site_id#alternate`). Publish stages the inactive slot, writes S3, then
  switches `Sites.snapshot_key` (no pointer = `site_id`). A 90-second lease
  serializes publish, refresh, unpublish, club deletion. After an
  interruption `publish_recovery` makes the next refresh restore, clean
  up, finish unpublishing, or finish a legacy migration. An hourly run
  (minute 10 UTC; input key still `nightly`) rolls date windows per club
  time zone and recovers.
- **Pages** - `site_id` + `page_id`. `title`, `path` (`""` = home: one,
  not deletable or renamable), `order`, `showInNav`, `description`,
  `blocks` (`[{id, type, props}]`), and (not home) `link` (an https URL:
  menu item only, opens in a new tab, no blocks, not published), `child`
  (sub-menu under the page before), `divider` (create only: menu line or
  label, `divider-…` address). A per-club page lease serializes address
  checks and writes; DELETE needs `base_updated_at`; deleting or renaming
  a linked-to page is refused. One item: 400KB limit (413).
- **Slugs** - `slug` -> `site_id`, conditional put; fixed after creation.

New clubs start from `_club_template()`: Home, About Us, Schedule, News &
Events, Sponsors, Team Store, Donate, Register.

## API (`infra/api.tf`)

Every route is JWT-protected; visitors read static files. `...` =
`/sites/{site_id}`. No per-resource GETs: the club GET returns everything.
The **media** Lambda has no routes (EventBridge).

| Route | Lambda | Who |
| --- | --- | --- |
| `GET/POST /sites` | sites | any user (their clubs with `roles`/`family_roles`; create) |
| `GET/PUT/DELETE /sites/{site_id}` | sites | GET staff; PUT admin, site builder; DELETE admin |
| `POST .../pages`, `PUT/DELETE .../pages/{id}` | pages | admin, site builder |
| `GET/POST/DELETE .../publish` | publish | admin, site builder (GET: changes since Publish) |
| `POST .../staff`, `PUT/DELETE .../staff/{email}`, `PUT .../access/{email}` | staff | admin |
| `POST .../seasons`, `PUT/DELETE .../seasons/{id}` | seasons | admin |
| `POST .../teams`, `PUT/DELETE .../teams/{id}` | teams | admin; coaches PUT theirs |
| `POST .../news`, `PUT/DELETE .../news/{id}` | news | admin, content editor |
| `POST .../schedule`, `PUT/DELETE .../schedule/{id}` | schedule | admin, content editor, assigned coaches, flagged parents (team events) |
| `POST .../players`, `PUT/DELETE .../players/{id}` | players | admin |
| `POST .../locations`, `PUT/DELETE .../locations/{id}` | locations | admin, content editor |
| `POST .../albums`, `PUT/DELETE .../albums/{id}` | albums | admin, content editor |
| `GET .../family`, `PUT .../family/players/{id}`, `PUT .../family/families/{id}` | family | parents, players |
| `POST .../families`, `PUT/DELETE .../families/{id}` | families | admin |
| `POST .../programs`, `PUT/DELETE .../programs/{id}`, `POST .../registrations`, `PUT/DELETE .../registrations/{id}` | registrations | admin |
| `GET/POST .../family/registrations`, `PUT .../family/registrations/{id}` | registrations | parents (PUT: withdraw) |
| `GET/POST .../players/{id}/files`, `.../families/{id}/files`, `PUT/DELETE .../files/{id}`, `POST .../files/{id}/download` | files | admins manage; linked families add, download; coaches download player files |
| `POST .../sponsors`, `PUT/DELETE .../sponsors/{id}`, `PUT .../sponsor-tiers` | sponsors | admin, content editor |
| `GET .../messages`, `GET/POST .../messages/{team_id}/{channel}`, `DELETE .../messages/{team_id}/{channel}/{message_id}`, `POST .../{channel}/attachments`, `POST .../{channel}/{message_id}/attachments/{attachment_id}` | messages | team members by channel; coaches attach; admins read all and remove |
| `POST /uploads` | uploads | any user (images 10 MB; `video: true` 30 MB; `preview: true` adds a JPEG) |
