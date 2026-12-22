# Architecture

Shared by frontend and backend (`frontend/CLAUDE.md` and `backend/CLAUDE.md`
load in their folders).

```
Editor (React SPA)  --> CloudFront "app"   --> S3 app bucket
Editor              --> Cognito Hosted UI (email/password, optional Google) --> id_token
Editor              --> API Gateway (JWT on every route) --> Lambda (Python) --> DynamoDB
Editor              --> uploads Lambda (presigned POST) --> browser uploads image to S3 sites bucket
Publish Lambda      --> renders pages to HTML --> S3 sites bucket
Visitors            --> CloudFront "sites" --> S3 sites bucket (/<slug>/...)
```

## Two origins

Editor and published sites use **separate CloudFront distributions and
buckets**: published pages are user-authored, and the editor keeps its
Cognito token in `localStorage` (shared by its tabs; `auth.js`), which a same-origin page could read. For
the same reason the preview iframe is `sandbox="allow-scripts"` without
`allow-same-origin`. Don't merge them or loosen the sandbox.

## Clubs, staff, and roles

One site = one club. The **Staff** table (club + **verified email**,
`roles` list) says who manages it. Every Lambda checks the caller's Staff
row (`caller_email()` reads the JWT's `email` + `email_verified`) first;
not on the staff = 404. Roles (`ROLES` / `staff_roles()` in
`backend/common/common.py`; old rows have one `role`, and every reader,
renderers included, accepts both):

- **Admin** (`admin`): manages the club. Only a linked parent can approve a
  child's sign-in. See [Player and family permissions](#player-and-family-permissions).
  The last admin can't lose the role or be deleted.
- **Web Builder** (`site_builder`): pages, Website Style (theme),
  publishing. Club name/description/icon are Club Info (admins).
- **Content Editor** (`content_editor`): news and the schedule for every
  team, club-wide events included. Reaches the site through automatic
  updates, not Publish.
- **Coach** (`coach`): reads the club, edits `description`/`photo` of teams
  whose `coach_emails` list them, and those teams' schedules. Coaches have
  read-only access to assigned rosters, private player profiles, guardian
  contacts (including those hidden from other parents) and player files.
  Coaches have no access to private family documents through this role.
  Only Coach-role staff can be in
  `coach_emails`; losing the role unassigns them.

Adding staff just writes their row (no invite, no email yet); keying by
email lets you add someone before they have an account.

**Workspaces**: Home lists the person's clubs with action tiles from all
their roles (`frontend/src/workspaces.js`). Presentation only: **the
Lambdas decide what each role may do**.

### Family roles and the team parent flag

Same accounts and home screen, no Staff row: roles come from **verified
email on club data**, served by the **family** Lambda (`FamilyPortal.jsx`,
workspaces with `family: true`).

- **Parent**: the parent or a `can_sign_in` contact of a **Family** (Admins'
  **Parents** section, `ParentsSection`; families Lambda), while its
  `sign_in` isn't `"off"` and `access_until` hasn't passed in the club's
  time zone (`family_open`, `caller_families` in common.py). Sees the family
  record and files, and each linked child's profile, team schedule, and
  files. Parents can edit their child's number, position, grade, height,
  weight, photo, email and phone, and approve an under-13's sign-in. In **My
  Family** they edit each person's name, relationship, phone, a separate
  `contact_email` and visibility, add contacts (one with an email can sign
  in; parents can't restrict that), remove contacts (ending only that
  person's access to this family; a stale Team Parent flag grants nothing),
  and add children (on no team, birth date required), all in one save
  (`_update_family`). Sign-in emails already on file stay admin-only. Players also shows
  a read-only roster of teammates and their shared guardians. Hidden contacts,
  teammates' birth dates, player contact details and files are excluded.
- **Player**: the player's `email`, if 13+ by `birth_date` or a parent set
  `sign_in_allowed` (COPPA; no birth date = under 13). Changing the email
  clears the approval. Players can view their schedule and edit their own
  number, position, grade, height, weight, phone, contact email and photo.
  The separate contact email leaves sign-in and approval unchanged. The
  family API accepts photo uploads from the caller's own uploads folder.
  The sites distribution serves photos publicly.
- **Team parent flag**. In **Parents**, select **Edit** on a family row and open
  **Access/Logs**. Use the **Team Parent** dropdown to select one or more
  teams for the primary parent. Each team appears once with the names of
  the children who play on it. Select **×** beside a team to
  remove it, then **Save**. Use **Edit Teams** for other sign-in contacts.
  The table shows a **Team Parent**
  label with team and child names. Family edits, player rows, team changes, email
  links and activity entries save together. **Edit Teams** also manages
  the same flags. Each team can have up to six team parents.
  The parent keeps **My Family** and **Players**. **My Team** appears in the
  Parent workspace for teams where the email is flagged and the parent has
  a linked child. It shows shared parent and notification contacts and lets
  the parent manage team events. Games, practices and club-wide events stay
  outside that permission. The flag grants no additional player or file access.

The club list returns `parent` in `family_roles` and a separate `team_parent`
boolean for navigation. The family portal checks each team individually.
A saved flag by itself grants no access, including when family sign-in expires
or the last linked child leaves the team. If eligibility returns, a retained
flag can become active again. Admins can remove stale flags in **Edit Teams**.
Old `team-parent/team` bookmarks resolve to `parent/team` when eligible and
otherwise fall back to an available family screen.

The **Family** table (`email` + `link`) is only an email -> club index,
re-put on every players/teams save (so it self-repairs). Readers re-check
the current family, player and team records before granting access. Published sites' "Sign
in" link (`sign_in_url`/`signInUrl`, from the publish Lambda's
`APP_ORIGIN`) opens `#/club/<site_id>`; the hash survives the Cognito
redirect (`return_hash` in `auth.js`).

### Player and family permissions

Each column shows what one role grants within a club. **All** means the
entire club. **Linked children** are players attached to a family the
parent can currently access. A coach who is also a parent can edit their
linked children through the parent workspace. Their coach workspace stays
read-only for player and family records.

| Action | Parent | Player | Coach | Admin |
| --- | --- | --- | --- | --- |
| Manage team events | Only teams with an active team parent flag | No | Assigned teams | All |
| View roster details | Linked children and their teammates | Self | Assigned teams | All |
| View private player details | Linked children | Self | Assigned teams | All |
| View guardian contacts | Own family and shared teammate contacts | No | Assigned teams, including hidden contacts | All |
| Edit roster details, phone and contact email | Linked children | Self | No | All |
| Upload, change or remove a player photo | Linked children | Self | No | All |
| Edit player name, birth date, team or bio | No | No | No | All |
| Change player sign-in email | Linked children | No | No | All |
| Approve or revoke a child's sign-in | Linked children | No | No | No |
| Edit family contacts and visibility | Own family | No | No | All |
| Add or remove family contacts, add children (no team) | Own family | No | No | All |
| Change existing sign-in emails, family sign-in settings, teams | No | No | No | All |
| Download current player documents | Linked children | No | Assigned teams | All |
| Download current family documents | Own family | No | No | All |
| Upload new documents | Linked children and own family | No | No | All |
| Replace, rename or delete documents | No | No | No | All |
| View activity logs, previous versions and deleted files | No | No | No | All |

- **Players** lets parents edit jersey number, position, grade, height,
  weight, phone, contact email and photo. Players edit the same fields in
  **My Profile**. Photos are public uploads. [Player and family files](#player-and-family-files)
  are private documents.
- **My Family** lets parents manage sign-in approval for children under 13
  or missing a birth date. Changing the player's sign-in email clears the
  previous approval. Changing the contact email preserves it.
- **Contact visibility** applies to other parents, including Team Parents.
  A teammate's private phone, email, birth date and documents are excluded
  from the parent directory. Coaches can read assigned players' private
  details and guardian contacts without access to family documents.
- **Activity logs** record the actor, time and action. Profile edits include
  changed field names without their values. Document changes and download
  requests are also recorded.

### Club Info and {{club.*}} tags

**Club Info** (Admin): `name`, `description`, `logo` (header and favicon),
and `info`: `email`, `phone`, `street_address`, `mailing_address`,
`website`, social links (`instagram`, `x`, `facebook`, `tiktok`, `youtube`,
`threads`; each checked against its network's domain), `privacy` and
`terms` (Markdown, 30,000 chars; published at `legal/privacy/` /
`legal/terms/` by `legal_pages()` as `legal` blocks, linked from every
footer). Every site also gets Site Builder's own Cookie policy
(`COOKIE_POLICY` in both renderers, `legal/cookies/`, always in the footer,
not editable). The club list returns it to everyone with access.

Block text and links take tags: `{{club.email}}`, ..., `{{club.name}}`.
Both renderers fill them in every string prop before rendering
(`club_tags`/`clubTags`, `_fill_tags`/`fillTags`), so tags get the normal
escaping and URL checks; unknown tags stay as typed. Club Info is **live
data**, not a draft: it's in `_club_data` and `_fingerprint`, and saving it
(`PUT /sites/{id}` with `info`) refreshes the site.

### Payment methods and the Payments block

`info.payments`: up to 10 `{kind, account, purposes, note}` (+ `label`,
`url` for a link). `kind`: venmo, paypal, zelle, cashapp, check, link;
`purposes`: `support` and/or `donation`.

- Venmo, Cash App, PayPal: `account` is **just the name** (`_clean_payment`
  strips `@`, `$`, `paypal.me/`); the renderers build the link
  (`PAYMENT_NAMES`), so it can't point elsewhere.
- Zelle: email or phone, optional `url` (https on zellepay.com only).
- Venmo, PayPal, Zelle, Cash App may have `qr` (uploaded image, https).
- Check: payee, shown with `mailing_address`. Link: name + https `url`.

**No money goes through the platform.** The **Payments** block (`purpose`
all/donation/support, `layout` cards/list) shows them as plain links. Live
like Club Info. Stripe Connect is next (TODO.md).

### Registration prototype

Parents open **Registration** from Home or the parent navigation
(`#/sites/<site_id>/parent/registration`). `Registration.jsx` uses a fixed
sample catalog. Status, schedules, fees and availability are illustrative.
The player picker uses only the signed-in parent's linked children and a
sample player. Completing the preview discards the selection on close.
There are no reservations, enrollment records, charges or emails.

### Disabling access

Edit Access has no Delete. **Disable access** turns off everything an email
can do in **that club only**, keeping roles, profile, teams, and family
links for **Enable access**. `PUT .../access/{email}` sets:

- the Staff row's `disabled`: `staff_member()` treats it as not on the
  staff, the club list skips it, the website leaves it off Contact blocks;
- an **AccessBlocks** row: `access_blocked()`, checked by the family, files,
  schedule (Team Parent events), and sites (club list) Lambdas before any
  family role.

You can't disable yourself or the last enabled admin. Re-adding a disabled
person as staff keeps them disabled. The club GET returns `blocks` to
admins.

### Player and family files

Contracts, forms, and release forms in a private, versioned bucket only the
files Lambda reads (`backend/CLAUDE.md`), owned by a player or a family.
Parents may add new files for their family and linked players. They can
confirm only their own pending uploads. Only admins can replace, rename or
delete files. Assigned coaches and linked families can download player
files. Family documents are available to that family and admins. Every
change and download goes to FileLog.

## Data (DynamoDB, `infra/dynamodb.tf`)

Dates are ISO `YYYY-MM-DD` strings (compare as strings); timestamps epoch ms.

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo`, `info`,
  `created_by`, `created_at`/`updated_at`/`published_at`, `theme`:
  `primary`/`background`/`text`; optional `secondary`, `surface`,
  `on_primary` (text on primary-colored things, white when unset), written
  as `--sb-*` only when set; `heading_font`/`body_font` (`FONTS` keys;
  unset = the `fonts` pair from `FONT_PAIRS`); `nav` (`NAV_LAYOUTS`: `top`,
  `side`, `split`; a `sb-nav-<key>` class on `<body>`). More theme keys in
  rendering.md.
- **Staff** - `site_id` + `email`. `roles`, `name`, `added_at`/`added_by`,
  `disabled`, public profile `show_on_site`, `title` (falls back to the
  role), `photo`, `bio`, `phone`, `show_email`. GSI `by_email`. The
  renderers show only `show_on_site` people, email only with `show_email`
  (`staffCards`/`_staff_cards`).
- **Seasons** - `site_id` + `season_id`. `name`, `start_date`, `end_date`,
  `registration_opens`/`_closes`. Can't delete one with teams. New seasons
  can't start, end, or open/close registration in the past (edits are
  exempt); "today" is UTC-12 (`_earliest_today`).
- **Teams** - `site_id` + `team_id`. `name`, `season_id`, `division`,
  `coach_emails` (staff only), `team_parent_emails` (up to 6, must be a
  parent with active sign-in and a child on this team when assigned), `photo`, `description`,
  `order` (set on create).
- **News** - `site_id` + `post_id`. Stories: `title`, `date`, `end_date`,
  `image`, `body` (plain text), `album_id`. Shows from `date` to `end_date`
  by `ctx.today` (on published pages, the last publish day). Events are
  Schedule rows.
- **Locations** - `site_id` + `location_id`. `name`, `address` (map link).
  Schedule rows reference one by `location_id`, resolved at render time
  (`place()`/`_place()`). In-use ones can't be deleted.
- **Albums** - `site_id` + `album_id`. `title`, `date`, `description`,
  `photos` (up to 200 `{src, caption, type, preview}`, `type` image/video).
  - `preview`: an 800px JPEG the editor makes before upload
    (`frontend/src/media.js`), stored as `<uuid>.preview.jpg`. Grids show
    it; without one, the original (or a plain tile for video).
  - **Videos are converted** to H.264 MP4 (MediaConvert): saving starts a
    job per new video (`_convert_videos`) and sets `status: "processing"`
    (renderers skip items with a status). EventBridge (`media_converted`)
    runs the **media** Lambda, which swaps in `<uuid>-web.mp4` (and
    `<uuid>-still.<n>.jpg` if there was no preview) or sets `"failed"`,
    then refreshes the site and deletes the original unless another album
    uses it. The album's `conversions` map is re-applied on every save, so
    a stale editor can't undo it.
  - Each album with photos is published at `<slug>/photos/<album_id>/`
    (`album_pages()`; page paths are one segment, so no collision).
    Stories, games, and events link one by `album_id` ("Photos (n)"); a
    linked album can't be deleted.
- **Sponsors** - `site_id` + `sponsor_id`. `name`, `kind`, `website`,
  `tier`, `logo`, `order`, `start_date`/`end_date` (shown only between;
  `sponsor_active`; the fingerprint counts only active ones). Tiers are the
  site's `sponsor_tiers` (default Banner / Court / Friend of the Program).
  Edited in `SponsorsSection` (drag ☰ to reorder within a tier, saving
  `order`); the sponsors Lambda also sets tiers.
- **Schedule** - `site_id` + `game_id`. `kind` (`game`/`practice`/`event`),
  `team_id`, `date`, `time` (`HH:MM`, shown by `clock()`/`_clock()`; old
  free text passes through), `location_id` (old free-text `location`/
  `address` render only without it). Per kind (`KIND_FIELDS`; others
  blanked on save):
  - game: `opponent`, `home_away` (home/away/neutral: vs/at/vs), `tags` (up
    to 6 pills; old single `title` shows when none), `our_score`/
    `opponent_score` (digits), `notes`, `album_id`.
  - practice: `end_time`, `notes`.
  - event: `title`, `end_time`, `end_date`, `details`, `link`, `album_id`.
    `team_id` `""` = club-wide (admins only; shows under every team). Past
    after its last day.

  Games and practices need a team; a team with rows can't be deleted.
- **Players** - `site_id` + `player_id`, one row per player per team
  (`team_id`; `""` = no team: a child added in Parents, on no roster,
  admins only). Public: `first_name`, `last_name`, `number` (≤3 digits),
  `position`, `grade` (≤2), `height`, `weight` (≤3; old free text shown
  as is), `photo`, `bio`. Private: `birth_date`, `email`, `phone`,
  `sign_in_allowed` (set by a parent only). Parents are in Families (old
  rows' `guardians` were moved by
  `backend/scripts/migrate_guardians_to_families.py`).
- **Families** - `site_id` + `family_id`. `parent` `{name, relationship,
  email, phone}` (the email signs in), `contacts` (up to 6, each also
  `notify`, `can_sign_in` (needs an email)); the parent, contacts, and
  children each have `hide_contact` (stored for later, nothing reads it), `player_ids` (up to
  20: the children, as their player rows, one per team; older rows'
  `children` `[{player_ids}]` are read by `family_players` and converted
  on the next save). The Parents form sends `children` (`{player_id?,
  first_name, last_name, team_id, birth_date, birth_date_public, email,
  phone, hide_contact}`; the form shows "Hide birth date on the website";
  `hide_contact` is only stored, for later) and the
  families Lambda writes those player rows (`_apply_children`: a new child
  reuses the team's player of the same name, else is added to the roster;
  one taken out stays on the roster; the site refreshes), `sign_in`
  `on`/`off`, `access_until` (date; empty = no end), created/updated at
  and by. A parent's email heads one family per club
  (`_email_taken`); contacts (a grandparent) may be in several. A family with files can't be deleted. Billing will attach to
  `family_id`. `birth_date_public: true` shows
  the birth date in Roster blocks. Private fields never reach a page: the
  publish Lambda drops them (`_public_player`), the renderers read only
  public ones (and check `birth_date_public` themselves, since the preview
  has everything). The sites Lambda limits coach rosters to assigned teams.
  Staff with a separate site builder role can also preview public roster fields. A team with players can't be deleted.
- **Programs** - `site_id` + `program_id`. What families register for
  (registrations Lambda; admins): `name`, `season_id`, `location`,
  `summary`, `status` (`draft` hidden / `open` / `closed`),
  `registration_opens`/`_closes` (unset = the season's), fees: `fee_cents`
  (registration, once) and `monthly_cents` for `months` (0 = until they
  withdraw), `divisions` (up to 20 `{division_id, name, team_id ("" = a camp
  or clinic), capacity (0 = no limit), schedule}`, plus `fee_cents` /
  `monthly_cents` only when the division has its own; `_fees`). A division or program with
  registrations can't be removed.
- **Registrations** - `site_id` + `registration_id`. One child in one
  division: `program_id`, `division_id`, `family_id`, `player_id`, the
  child's name and birth date, `status` (pending / accepted / waitlisted /
  declined / withdrawn), `fee_cents`, `monthly_cents`, `months` (copied at
  submit and on a division change), `paid` (the registration fee;
  `paid_at`/`paid_by`, set by admins; **no payments yet**; monthly payments
  are for Billing), `note`
  (family's), `admin_note`, `roster_player_id`, `revision`. Parents submit
  from the portal (an existing child, or a new one added to the family on
  no team) while the program is open; one active registration per child
  per division (several divisions of a program are fine); a full division waitlists. Parents may withdraw until
  accepted. **Accepting** (`_place`) puts the child on the division's team:
  their row on it, else their no-team row moved onto it, else a new row
  with their details that the family links (one transaction with the
  family). Declining later leaves the roster alone.
- **AccessBlocks** - `site_id` + `email`, `disabled_at`, `disabled_by`.
- **Family** - `email` + `link` (`<site_id>#player#<player_id>`,
  `<site_id>#family#<family_id>`, or `<site_id>#team_parent#<team_id>`),
  `site_id`, `kind`, `ref_id`. GSI `by_site`. Index only; rows of the old
  `parent` kind grant nothing. Player and family changes write the row and
  its Family links in one transaction (`save_player`, `save_family`). A
  conditional `family_revision` rejects overlapping writes to the same row.
- **PlayerFiles** - `site_id` + `file_id`. `player_id` or `family_id`, `name`,
  `filename`, `content_type`, `size`, `status` (uploading/ready/deleted),
  `version_id`, `versions` (`[{version_id, filename, content_type, size,
  at, by}]`), `pending`, created/updated/deleted at and by. GSIs
  `by_player`, `by_family`.
- **FileLog** - `site_id` + `log_id` (`<ISO time>#<uuid>`). `player_id` or
  `family_id`, `action`, `email` and `at`. File events include file ID,
  name, filename and version for uploads, replacements, renames, deletions
  and downloads. Player and family events record changed field names without
  values. Changes and log entries commit together. GSIs `by_player` and
  `by_family`.
- **PublishedPages** - Two slots per club, keyed by `site_id` and
  `site_id#alternate`. Publish stages pages in the inactive slot, writes
  S3, then switches `Sites.snapshot_key` with the frozen style and fingerprint.
  Without a pointer, the site ID is the active key. A 90-second lease
  serializes publish, refresh, unpublish and club deletion. S3 changes
  remain visible page by page. On interruption, `publish_recovery` tells
  the next refresh to restore the committed snapshot, remove partial
  first publications, finish unpublishing, or complete a staged legacy
  migration for clubs without an earlier snapshot.
  Club Info stores a U.S. IANA time zone in `info.timezone`. New clubs and
  legacy records without a supported setting default to Pacific time
  (`America/Los_Angeles`, including daylight saving).
  The editor and publisher use that zone. An hourly check at minute 10 UTC
  handles local date windows, year rollover and recovery. The existing
  EventBridge input key remains `nightly` for compatibility.
- **Pages** - `site_id` + `page_id`. `title`, `path` (`""` = home: one per
  club, not deletable or renamable), `order`, `showInNav`, `description`,
  `blocks` (`[{id, type, props}]`), and (not on home):
  - A per-club page lease serializes address checks and page writes.
    DELETE requires `base_updated_at` (null for unversioned pages).
    Both deletion and renaming reject incoming links from other pages.
  - `link`: an https URL that makes the page only a menu item opening
    another site in a new tab (`external_link`/`externalLink`). No blocks
    (the pages Lambda refuses both), nothing published.
  - `child`: a sub-menu page under the page before it.
  - `divider` (create only): a menu line or label; automatic `divider-…`
    address, no blocks, nothing published.

  A page is one item, so 400KB is the page size limit (413).
- **Slugs** - `slug` -> `site_id`, claimed with a conditional put. Fixed
  after creation.

New clubs start from `_club_template()` (sites Lambda): Home, About Us,
Schedule, News & Events, Sponsors, Team Store, Donate, Register.

## API (`infra/api.tf`)

Every route is JWT-protected; visitors read static files, not the API.

| Route | Lambda | Who |
| --- | --- | --- |
| `GET/POST /sites` | `sites` | any signed-in user (their clubs with `roles`/`family_roles`; create) |
| `GET /sites/{site_id}` | `sites` | staff: `{site, roles, pages, seasons, teams, news, schedule, players, locations, albums, staff}` |
| `PUT /sites/{site_id}` | `sites` | admin, site builder |
| `DELETE /sites/{site_id}` | `sites` | admin |
| `POST .../pages`, `PUT/DELETE .../pages/{page_id}` | `pages` | admin, site builder |
| `GET/POST/DELETE .../publish` | `publish` | admin, site builder (GET: changes since last Publish) |
| `POST .../staff`, `PUT/DELETE .../staff/{email}` | `staff` | admin |
| `PUT .../access/{email}` | `staff` | admin (`{"disabled": true\|false}`) |
| `POST .../seasons`, `PUT/DELETE .../seasons/{season_id}` | `seasons` | admin |
| `POST .../teams`, `PUT/DELETE .../teams/{team_id}` | `teams` | admin; coaches `PUT` their teams |
| `POST .../news`, `PUT/DELETE .../news/{post_id}` | `news` | admin, content editor |
| `POST .../schedule`, `PUT/DELETE .../schedule/{game_id}` | `schedule` | admin, content editor, assigned coaches, flagged parents for team events |
| `POST .../players`, `PUT/DELETE .../players/{player_id}` | `players` | admin |
| `POST .../locations`, `PUT/DELETE .../locations/{location_id}` | `locations` | admin, content editor |
| `POST .../albums`, `PUT/DELETE .../albums/{album_id}` | `albums` | admin, content editor |
| `GET .../family`, `PUT .../family/players/{player_id}`, `PUT .../family/families/{family_id}` | `family` | parents and players |
| `POST .../families`, `PUT/DELETE .../families/{family_id}` | `families` | admin |
| `POST .../programs`, `PUT/DELETE .../programs/{program_id}`, `POST .../registrations`, `PUT/DELETE .../registrations/{registration_id}` | `registrations` | admin |
| `GET/POST .../family/registrations`, `PUT .../family/registrations/{registration_id}` | `registrations` | parents (withdraw only) |
| `GET/POST .../players/{player_id}/files` or `.../families/{family_id}/files`, `PUT/DELETE .../files/{file_id}`, `POST .../files/{file_id}/download` | `files` | admins manage files, linked families add and download, assigned coaches download player files |
| `POST .../sponsors`, `PUT/DELETE .../sponsors/{sponsor_id}`, `PUT .../sponsor-tiers` | `sponsors` | admin, content editor |
| `POST /uploads` | `uploads` | any signed-in user (images 10 MB; videos 30 MB with `video: true`; `preview: true` adds a JPEG preview) |

(`...` = `/sites/{site_id}`.) No per-resource GETs: the club GET returns
everything. The **media** function has no routes (EventBridge only).
