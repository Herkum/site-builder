# Architecture

This guide covers the editor, the backend and the published sites. See also
[frontend conventions](../frontend/CLAUDE.md) and [backend conventions](../backend/CLAUDE.md).

```
Editor (React SPA) --> CloudFront "app" --> S3 app bucket
Editor --> Cognito Hosted UI (email/password) --> id_token
Editor --> Google, Microsoft or Amazon (optional) --> signin Lambda --> our own id_token
Editor --> API Gateway --> Lambda (Python) --> DynamoDB
Editor --> uploads Lambda (presigned POST) --> browser uploads to S3 sites bucket
Publish Lambda --> renders HTML --> S3 sites bucket
Visitors --> CloudFront (club subdomain or custom domain) --> S3 sites bucket
```

Terraform provisions the shared distributions. The sites Lambda manages
customer domains at runtime. See [Custom domains](aws-and-deploy.md#custom-domains).

## Two origins

Editor and published sites have **separate CloudFront distributions and
buckets**: pages are user-authored, and the editor keeps its sign-in token
in `localStorage` (`auth.js`), readable by any same-origin page. For the
same reason the preview iframe is `sandbox="allow-scripts"` only. Don't
merge them or loosen the sandbox.

## Signing in

The public homepage at `/` links to `/login` for Club Managers, staff and
families. Platform Admins use `/admin`. Sign-in preserves club, registration
and purchase links. Without a specific destination, club users open Home
at `/#/` and Platform Admins signing in at `/admin` open Platform.

Cognito handles email and password sign-in. Google, Microsoft and Amazon
are optional. See the [provider setup guide](aws-and-deploy.md#sign-in-with-google-microsoft-or-amazon).

1. For social sign-in, `auth.js` redirects the user to the provider and
   submits the returned code to `POST /signin`. The sign-in Lambda exchanges
   the code and issues an eight-hour JWT using `backend/common/session.py`.
2. When all social providers are disabled, API Gateway validates Cognito
   tokens. When any provider is enabled, the `authorizer` Lambda accepts
   either Cognito tokens or tokens issued by the sign-in Lambda.
3. Handlers use `common.caller_claims` and `common.caller_email` to read the
   authenticated identity. Three routes are public in `infra/api.tf`:
   `POST /signin`, `POST /unsubscribe`, `GET /plans` and `POST /stripe/webhook`.

Club access follows the verified email address across sign-in methods.
The app does not link provider accounts. It checks Google's `email_verified`
claim and requires `xms_edov` for Microsoft work or school accounts. For
personal Microsoft accounts and Amazon, the app relies on the provider
to verify the address.

## Clubs, staff, and roles

Each site represents one club. [Access and permissions](access.md) explains
who can grant each role. Staff records use the club ID and verified email.
`staff_roles()` accepts both the current `roles` list and the legacy `role`
field. See `backend/common/constants.py` for the list of staff roles.

- **Admin** (`admin`) manages the club, staff, programs and fees. Admins
  do everything, Billing included. The last Admin must retain the role.
- **Club Manager** (`club_manager`) manages subscriptions, the organization's
  Club Managers and each club's Admins. Each Club Manager also holds the
  Admin role in every current and future club in the organization.
  Edit Access preserves both roles. Manage the Club Manager role through
  My Clubs › Organizations or Platform › Management.
  For a record with only `club_manager`, `_manager_change` restricts staff
  changes to adding or removing Admin access or deleting an Admin-only
  record. Only `admin` belongs to `RUNS_CLUB`.
- **Web Builder** (`site_builder`): pages, Website Style, publishing. Club
  name/description/icon are Club Info (admins).
- **Content Editor** (`content_editor`): news and every team's schedule,
  club-wide events included (and linking one to a sponsor); live through
  automatic updates, not Publish. Sponsors and levels are the Admin's
  (since 2026-12-27).
- **Coach** (`coach`): reads the club; edits `description`/`photo` and
  schedules of teams whose `coach_emails` list them; read-only rosters,
  private profiles and all guardian contacts (hidden ones too) of those
  teams; **no player or family files** (decided 2026-12-26; their Team
  Manager gets their teams'). Only Coach-role staff can be
  in `coach_emails`; losing the role unassigns them.
- **Team Manager** (`team_manager`; built 2026-12-27; only Admins grant
  it): the teams whose `manager_emails` list them (Admins assign; only
  Team Manager-role staff). On those teams they set the **coaches, Team
  Parents and Scorekeepers** (`MANAGER_FIELDS` in the teams Lambda),
  **place children whose registration was accepted** onto them and **move
  a child between them** (players Lambda `_place`: only `team_id`
  changes; the club GET's `to_place` lists accepted children on no team),
  read their rosters, private details and guardian contacts like a coach,
  **read and download their teams' player files** ("viewer" in the files
  Lambda), and take part in team messages with a coach's channels (the
  messages Lambda adds them as `coach` + `team_manager`). Never creates
  teams, sets a team's name, season or division, or accepts, waitlists or
  declines registrations. `manages_team` in common.py.
- **Accounting** (`accounting`): **money only**, for someone who handles
  the club's money without running the club. **Billing**: read and change
  all of it, as Admins do (decided 2027-01-01; before, Admins only read
  it). In Registration it
  **accepts, waitlists and declines** registrations and keeps notes
  (`_fees_only` in the registrations Lambda, `ACCOUNTING_FIELDS`;
  `canDecide` in RegistrationAdmin), and discount codes; it reads
  programs, seasons and families and changes no program. **Only Admins
  set fees** (program, division, monthly and registration fees;
  `_may_set_fees`, `canSetFees`; decided 2026-12-26). Admins write
  everything else in Registration (programs, seasons, moves;
  `canManage`).
- **Scorekeeper** isn't a staff role (since 2026-12-27): a tag on a team,
  under Family roles below. The staff Lambda refuses the role; an older
  Scorekeeper-only Staff row is never on the Staff block.

Adding staff writes the row and emails an invite (Email, below), so
someone can be added before they have an account. Every staff member edits
their own website profile (**My Staff Profile**, `StaffProfile.jsx`: name,
title, photo, bio, phone, show on site / show email; an older
Scorekeeper-only row just a name), never their roles (staff Lambda, PUT on their own email).

**Workspaces** (`frontend/src/workspaces.js`): Home shows one club at a
time: its tools from all the person's roles, grouped. Presentation only: **the Lambdas
decide what each role may do**.

### Family roles

No Staff row: roles come from **verified email on club data**, served by
the **family** Lambda (`FamilyPortal.jsx`, workspaces with `family: true`).

- **Parent**: the parent or a `can_sign_in` contact of a **Family**
  (admins' **Parents**, families Lambda) while its `sign_in` isn't `"off"`
  and `access_until` hasn't passed in the club's time zone, and it isn't
  waiting for approval (`family_open`, `caller_families`; a family that
  joined online can use Registration, Billing and Cart while awaiting approval). Sees the family record and each linked
  child's profile and schedule; **files and the statement** go by who
  they are (`sees_files`, `sees_statement` in common.py; decided
  2026-12-26): the **original parent** gets the family's and children's
  files and the statement; another sign-in contact (an **alternate
  contact**) gets **no files**, and the statement (Billing, paying, Cart)
  only as a **Spouse, Mother or Father**. **Relationship** is a pick list
  (`RELATIONSHIPS`: Spouse, Mother, Father, Grandparent, Guardian, Other;
  an older free-text value stays until changed) that **only the original
  parent sets**, for every contact; up to 3 contacts, at most one Spouse
  (`MAX_SPOUSES`). The club list's `statement` says whether Home shows
  Billing and Cart. **My Family** (Players layout, each
  edit saved on its own; `_update_family` takes only the changes sent):
  **each person edits their own** name, phone,
  `contact_email`, visibility and email/text choices. The family's
  **original parent** (`parent.email`, `is_head`) also edits contacts who
  don't sign in, **manages the children** (their details, sign-in
  approval, email/text choices), adds contacts (one with an email can sign
  in) and children (no team, birth date required), and removes contacts;
  any contact can remove themselves (ends only their access to this
  family). Other sign-in contacts see the children read-only. Sign-in
  emails on file stay admin-only.
- **Player**: the player's `email`, if 13+ by `birth_date` or a parent set
  `sign_in_allowed` (COPPA; no birth date = under 13). Changing the
  sign-in email clears the approval; `contact_email` doesn't. Edits their
  own roster fields, phone, contact email and photo (uploads from their own
  folder; the sites distribution serves photos publicly).
- **Sponsor** (built 2026-12-27; docs/workflows/sponsor.md): bought a
  sponsorship (Give.jsx `#/club/<id>/sponsor[/<level_id>]`, a Sponsor
  packages block's Buy; billing `gift` "sponsor", priced from a level with
  a price that hasn't ended, `buyable_levels`). Paying writes, in the
  payment's transaction, a **Sponsors row** they own (`owner_email`,
  `approval` "pending", `listing_pending`, `paid`) and a **Family index
  row** (`kind` "sponsor"), so Home shows **My Sponsorship**
  (`MySponsorship.jsx`; the sponsors Lambda's `sponsorship.py`, `GET
  .../sponsorship`, `PUT .../sponsorship/{id}`, `POST .../{id}/events`):
  only their own sponsorships, what they sent, what they paid. Their
  name, logo (their own upload; the uploads Lambda lets Sponsors in) and
  link wait in `listing_pending`; a message in `message_pending` (level
  `message_limit`) and events in `events` (`status` pending, level
  `event_limit`, within its dates) are **final once sent**. Admins
  approve or reject each in **Tasks** (`review` on `PUT
  .../sponsors/{id}`): an approved listing replaces the shown one (the
  first clears `approval`), an approved message becomes `message`, an
  approved event becomes a club-wide Schedule event with `sponsor_id`.
  Websites skip a row while `approval` is "pending" (`shown_sponsors`;
  Preview.jsx).
- **Scorekeeper** (decided 2026-12-26, built 2026-12-27; **not staff**):
  any email a team tags in `scorekeeper_emails` (up to 6,
  `MAX_SCOREKEEPERS`; set by Admins or the team's Team Managers in Teams;
  each one newly tagged is emailed "Keep score for <team>"; not someone
  whose access is disabled). **Enters and corrects the scores** of that
  team's scheduled games and nothing else (`scorekeeper_team_ids` /
  `keeps_score_for` in common.py; `scores_only` in the schedule Lambda):
  never adds, moves, edits or deletes a game, no practices or events, no
  club data (the club GET is 404). Their screen is **Scores**
  (`Scores.jsx`, `GET .../scores`: the tagged teams and their games'
  date, time, opponent, place and scores). The Family index row
  `<site>#scorekeeper#<team>` lists the club for them (`family_roles`
  "scorekeeper"; the team re-checked). Untagging ends it. A coach tagged
  on a team they don't coach scores it from Content.
- **Team parent flag** (`team_parent_emails`, up to 6 per team): set in
  Parents (family modal, Access/Logs) or Teams. Active only while the
  email is an active parent with a child on that team; then **My Team**
  shows the team's shared contacts and lets them manage team events (not
  games, practices or club-wide events). Grants no other access. A stale
  flag stays (admins remove it in Teams) and works again if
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
| Edit roster details, phone, contact email, photo | Linked children (original parent only) | Self | No | All |
| Edit name, birth date, team, bio | No | No | No | All |
| Change player sign-in email | Linked children | No | No | All |
| Approve/revoke a child's sign-in | Linked children (original parent only) | No | No | No |
| Edit own contact details and email/text choices | Self | Self | Self | All |
| Edit contacts who don't sign in; add, remove contacts; add children (no team) | Original parent | No | No | All |
| Change existing sign-in emails, sign-in settings, teams | No | No | No | All |
| Download player documents | Linked children (original parent only) | No | No | All |
| Download family documents | Own family (original parent only) | No | No | All |
| Upload new documents | Linked children, own family (original parent only) | No | No | All |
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
`timezone` (U.S. IANA; unset/unsupported = `America/Los_Angeles`), `sport`
(`CLUB_SPORTS` in constants.py = the one in `frontend/src/constants.js`: high-school sports, `multi`,
`other`; "" = not set; stored only for now), social
links (`instagram`, `x`, `facebook`, `tiktok`, `youtube`, `threads`; each
checked against its domain), `terms` (Markdown, 30,000 chars; published
at `legal/terms/` by `legal_pages()`, linked from every footer),
`analytics_ga` (`G-…`)/`analytics_pixel` (digits: published pages only,
listed in the cookie policy), `store` (up to 30 `{item_id, name,
price_cents, description, image, sizes, colors, start_date, end_date, on}`; an
order's line needs a `size`/`color` from those lists; sold and shown only while
`on` and between its dates, both included, in the club's time zone
(`store_for_sale`; the hourly check republishes when one starts or ends); admin-only like payment methods).
Every site gets Team Manager's **Privacy policy** (`PRIVACY_POLICY` +
`privacy_policy`/`privacyPolicy`: the club's email and mailing, else
street, address appended; `legal/privacy/`) and **Cookie policy**
(`COOKIE_POLICY`, `legal/cookies/`), both always in the footer. Clubs have
no privacy text (an old `info.privacy` is ignored and dropped on the next
Club Info save).

Block text and links take `{{club.email}}` ... `{{club.name}}`: both
renderers fill every string prop first (`club_tags`/`clubTags`,
`_fill_tags`/`fillTags`), so tags get normal escaping and URL checks;
unknown tags stay as typed. The tag list (with each one's current value,
click to copy) is in Web Builder's **Help** (`builder/HelpModal.jsx`), not
Club Info. Club Info is **live data** (in `_club_data` and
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
waitlist / decline; fees go to Billing when accepted); Accounting
accepts, waitlists and declines. An admin who is also a parent gets both tiles.
Emails: Email, below.

- **New families join online** (always on): someone signed in with a
  verified email the club doesn't have gets a **Join** form
  (`JoinClub.jsx`; `GET/POST .../family/join`, family Lambda) from the
  site's Sign-in link or a Registration block's Register button
  (`#/club/<site_id>/register`, which takes existing parents straight to
  Registration). It creates a family they head (`source` "online",
  sign-in on) with up to 6 children on no team, **waiting for approval**
  (`approval` "pending", `family_pending`): until an admin
  clicks **Approve** in Parents it can only register and pay
  (`caller_families(..., pending=True)` in the registrations and billing
  Lambdas; `family_open` is false everywhere else), so no messages,
  chats, sign-ups, schedules, files, My Family or Team Parent. Approving
  removes `approval` and sets `approved_at`/`_by`. Accepting a pending
  family's registration still puts the child on the team but grants no
  team access. Refused for disabled emails and anyone already on one of
  the club's families (a family with sign-in off says to ask the club).
- **Waivers and questions** (program settings; admins and Club
  Managers): up to 5 waivers parents must sign (tick "I agree" + typed
  name; the registration keeps `waivers` `{waiver_id, title, signed_name,
  signed_by, signed_at, text_sha256}`, so a later edit to the text is
  detectable) and up to 10 questions (text, pick one, yes/no; required or
  not; `answers` `{question_id, label, value}`). Staff-entered
  registrations skip waivers (shown as "None: ask the family to sign").
- **Discount codes** (Discounts table; **admins and Accounting**, Club
  Managers read them): percent or amount off the **registration fee**,
  of one program (and/or family bills), any family or one, last day (club
  time zone), total uses, uses per family, on/off. Checked before submitting (`POST
  .../family/registrations/code`); submitting counts a use in the same
  transaction (conditional on the count read). The registration keeps
  `list_fee_cents`, `discount_code`, `discount_cents` (and the discount's
  terms, re-applied when the child moves division). A used code can't be
  deleted, only turned off; withdrawn or declined registrations don't
  give the use back.
- **Cart** (`POST .../family/billing/checkout` with `cart`:
  `{registrations: [{registration_id, donation_cents}], items, note}`,
  `_cart_checkout`): one checkout for several registrations and a store
  order. The payment row holds `parts` and `items`; paying writes them all in
  one transaction or none: each registration's own `payment`/`donation`, and
  one `sale` outside every balance. One receipt. An accepted registration
  whose fee other payments have gone toward isn't taken
  (`billed_and_paid_into`): the rest is paid from Billing.
  The cart itself is kept per person (**Carts**; `GET/PUT
  .../family/billing/cart`), the same on all their devices; a family's
  parents each have their own. A save names
  the `version` it changes; an older one gets a 409 with the newer cart, and
  the app puts the two together. Paying takes out what was paid. Saves aren't
  in the activity log. Staff see everyone's cart in Billing › Carts
  (`carts` in `GET .../billing`): what could be paid for now, at today's prices.
- **Pay at registration** (when online payments are on): after
  submitting, parents can pay the fee right away (`PayModal` ->
  billing checkout with `registration_id`; once per registration). It
  records a **payment** with `registration_id` (entry id
  `regpay-<registration>`, donation `regdon-…`: a second checkout for the
  same registration can't record, and is canceled); accepting later posts the
  fee charge, which it covers. Declined or withdrawn: the family keeps the
  credit (Registration shows "Paid ahead · refund?").
- **Donations** (non-profit clubs only: Club Info `nonprofit` "on", +
  optional `ein`): a program's `donation` `{on, amounts (suggested
  cents), message}` adds "Add a donation?" to that checkout. **Pay-now
  only**: recorded as a ledger **donation** entry only if paid, never
  billed, outside the balance.
- **Invite-only programs** (`invite_only`, `invited_families`,
  `invited_teams`; admins): only invited families (by
  name, or with a child on an invited team; `invited()`) see the program
  in Registration and may submit (staff may still enter anyone). Never on
  the website (`public_programs` skips them). While it's open, families
  newly invited get an email (`_invite_emails`, after each save).

### Messages (team messaging, in-app)

**Messages** tile for admins, coaches, parents and players (`Messages.jsx`,
its own GET; the **messages** Lambda; full role matrix in
`docs/messaging.md`). Everything shows in the app; each person picks
what they also get by email or text (Announcements, below). Team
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
| Coaches (`coaches_only`) | coaches and Team Managers only | same |
| Players + Coaches (`players`) | the team's players and coaches (no parents) | same; only coaches attach files |
| Chosen people (`dm-<id>`) | the two or more adults picked (coach or parent) | same, while at least two are still on the team |

- **An inbox of mail threads**, not a running chat (`mail.js`): every new
  message has a subject and starts a thread; replies (`thread` on the POST,
  `thread_id` on the row = the first message's id) stay under it. Each
  Announcement is a thread by itself that nobody answers, and so is each of
  a person's own club announcements. Messages from before subjects are one
  thread a channel, "Earlier messages" (`earlier`).
  `GET .../messages` returns the `threads` from a summary row each
  (`h#<team>#<channel>#<thread>`: subject, last message, authors, count;
  made from the team's messages the first time, `h#<team>#` marks that);
  `GET .../messages/{team}/{channel}?thread=` returns one whole and reads
  it. Without `thread` it pages the channel, as before threads.
- **Never a message to a single player**: players read Announcements and
  talk only in Players + Coaches.
- **Players + Coaches** is off until an admin turns it on for the team
  (`players_group`, Teams; for 14U and older). **Never for
  13U and younger**: a division naming such an age (`13U`, `U12`, `Under 13`;
  `players_group_allowed`) can't have it, and an old flag counts as off. Switched off,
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
- Unread counts are threads, from read markers (the last message id seen,
  per thread or for the whole channel; your own posts count as read);
  Home's "Needs you" shows the club total
  (`?summary=1`). The screen refreshes every 30-60s while visible.

### Team albums (team-only)

Team Parents share photos and videos with their team (built 2026-12-27;
`TeamAlbums.jsx`, the **Team Albums** tool for every team member and
admins; the messages Lambda's `team_albums.py`, `.../team-albums/{team_id}`
routes). **Never on the public website**: rows are Messages rows
`g#<team_id>#<album_id>` (`title`, `season_id`, `items` `{item_id, type
image/video, content_type, s3_key, version_id, caption, by, at}`,
`created_by`/`_name`), files are in the **private** files bucket at
`files/<site>/teams/<team>/albums/<album>/<item>`, shown through links that
last an hour; nothing reaches the Albums table, the sites bucket, the club
GET or the publish Lambda.

- **Create**: an active Team Parent of the team (`team_parent` member).
  **Manage** (title, captions, order, remove items, delete): the Team
  Parent who made it while still flagged; admins remove anything.
  **Read**: the team's members (as Messages works them out) and admins.
- **Limits**: 10 albums a team a season, 100 items an album, JPEG/PNG/WebP
  up to 10 MB, MP4/MOV up to 30 MB, played as uploaded (no conversion).
- Uploads: presigned POST (an `a#` upload row, like message files), then
  `POST .../items/{item_id}` checks it (`head_object`) and adds it.
- **Kept until the club deletes them** (decided 2026-12-30): a team's
  albums outlive its season (its messages don't); the daily cleanup deletes
  them only when the team is gone, and uploads never added after a day.

**Team photo**: a Team Parent uploads one in My Team (their own upload,
`own_upload` in common.py); it waits in the team's `photo_pending` and goes
public only when an Admin **approves** it (Tasks "Team
photos to approve", `PUT .../teams/{id}` `{photo_review: approve|reject}`).
Coaches and admins still set the photo directly.

### Announcements (now or scheduled)

Part of **Messages** (`SendMessage.jsx`: + New announcement, the
Announcements tab, Lists; the messages Lambda's `outbox.py`, `GET/POST .../outbox`,
`PUT/DELETE .../outbox/{id}`; it was its own Send email/text screen, whose
old links open Messages): admins to the **whole club** or
**any team**; a team's coaches and Team Parent to **that team**.

- **The sender picks who and when; each person picks how** (ContactPrefs,
  Email and texts). No sender can force an email or a text. `channels` on a
  row is only from an editor or a schedule from before that, and limits it.
- **In the app** (`_in_app`), whatever they picked: to a whole team (its
  parents, coaches and players), in that team's Announcements; to anyone
  else, in each signed-in person's own **club** channel (rows
  `m#club#in-<person id>#<message_id>`, read at `.../messages/club/inbox`,
  deleted after `RETENTION_DAYS`). All staff have Messages for this.
- A post in a team's Announcements goes out the same way (`notify`;
  `source` "announcement").
- **Conversations** (every other channel) email or text only the people who
  turned that on (`_notify_chat`): who wrote and where, never the text; not
  the writer; one a thread until they open it (`notified` on the read
  marker).
- Groups: `parents` (each open family's parent and contacts who sign in or
  get club updates, `notify`), `coaches`, `players` (signing in: 13+ or
  approved), and club-wide `staff`; whole club only (admins, Club
  Managers): `unpaid` (balance > 0), `overdue` (from the ledger then) and
  saved lists `list:<id>` (Sites `send_lists`: up to 30 of chosen
  families and staff, `PUT .../outbox-lists`, Messages › Lists).
  **Worked out when it goes out**; each address once.
- **Now** sends in the request; **Schedule** (up to 90 days) queues it
  (`queue` "due", the sparse `due` index); a **one-minute EventBridge
  sweep** (`{"send_due": true}`) claims each due row conditionally
  (`scheduled` -> `sending`, so never twice; re-read first, since the
  index can lag, so the latest edit goes) and sends. "Send now" on a
  scheduled row claims it the same way before sending. A row left
  `sending` over 15 minutes (`claimed_at`; a crash) becomes `failed`,
  never re-sent. Edit or cancel until then; sent and canceled rows stay
  listed with counts.
- Emails are **optional** (opt-outs skipped, unsubscribe link); texts only
  with consent, never after STOP (`send_sms_bulk`), up to 480 characters:
  an optional short version, else the message, else its start
  (`short_text`). Late or early texts warn
  (`sms_quiet_warning`; the screen warns as the time is picked).

### Reminders (upcoming games, practices and events)

The messages Lambda's `reminders.py`, every 15 minutes (EventBridge
`{"event_reminders": true}`). **Each person picks for themselves** (the
Reminders box in Messages › Notifications and My Family), for games,
practices and events each: off (to start), the **day before** (from 5pm
club time), **2 hours before**, or both times; and to send them by email,
text or both. Without a start time, the day before.

- A team's go to its parents, coaches and players (a child who doesn't
  sign in too, when a parent turned theirs on); the club's events to every
  family, player and staff member who asked. An event of several days: before its first.
- Each game's reminder is claimed first (Messages rows
  `e#<game>#<day or hours>#<date and time>`, deleted after
  `RETENTION_DAYS`), so it goes once; one moved to another time gets a new
  one. One email or text per person lists all that are due.
- Optional email (unsubscribe link, which turns reminders off too); texts
  need consent, never after STOP. People whose access is off get none.

### Billing

**Billing** tile for admins, Accounting and parents (`Billing.jsx`, its
own GET; the **billing** Lambda). Families pay the club (Club Info's
payment methods, shown on their statement) and staff record it, or pay
online (below; a **mock provider in test mode** until Stripe: no money
moves).

- A **ledger** per family: `charge` (description, amount, date, optional
  due date and child), `payment` (method, reference), `credit` (discount,
  scholarship, adjustment). Balance = charges - payments - credits; a
  negative balance is credit on account.
- Payments and credits pay charges **oldest due date first** (`statement`),
  giving each charge paid / partly paid / due / overdue (due date before
  today in the club's time zone) and the family's overdue amount.
- **Billing a team** writes one charge per player on it to that player's
  family (`batch_id`); players in no family are skipped and named.
  **Every family** = one charge per family with children.
- **Never deleted, never re-priced**: fix words (description, note, due
  date, reference) or void with a reason; voided entries stay listed and
  don't count. IAM has no DeleteItem except club deletion.
- Admins and Accounting see every family, totals (outstanding, overdue,
  received this month, credit), the activity list and a CSV export;
  both record and change entries (decided 2027-01-01).
  Parents (the original parent, and contacts who are its Spouse, Mother or
  Father, of open families; `sees_statement`) see their own families'
  live entries without internal notes or who entered them.
- **Never money given away** (decided 2026-12-30): a credit (staff, or a
  code on bills) is at most what the family owes, so credits never make a
  negative balance; a refund is at most the family's credit **and** what it
  paid in (payments less refunds), so a credit is never paid out. Each
  credit and refund takes the family's next `adj-<family>-<n>` entry id,
  written only if new: two at once can't both use the same balance (409).
- **Refunds** (`refund`: method, optional `registration_id`): money paid
  back, up to the family's credit; it reduces what was paid, so the
  balance goes back toward zero. Every entry has a printable **receipt**
  (Billing › Receipt, `window.print`).
- **Recurring bills** (Billing › Recurring & terms; BillSchedules):
  a description and amount to one family, a team's families (one per
  player) or every family, on day 1-28 of each month from `start_month`
  to `end_month`, due `due_days` later. The daily run (`{"billing_daily":
  true}`, 14:30 UTC, `_post_schedules`) posts each due month once (id
  `sched-<schedule>-<YYYY-MM>-<family>[-<player>]`, conditional put).
- **Overdue reminders** (Sites `billing_settings` `{reminders, every_days
  7/14/30}`, `PUT .../billing/settings`): the same daily run emails each
  family with an overdue amount, at most every N days
  (`billing_settings.reminded`). Account emails (test mode).
- **Codes on bills**: a discount code whose `applies` includes `bills`
  (Registration › Discount codes "Works on") is entered on a parent's
  statement (`POST .../family/billing/code`): a **credit** of the percent
  of the balance or the amount, capped at the balance, counted against
  `max_uses`/`per_family` in the same transaction.
- **Registration fees post here**: accepting a registration with a
  registration fee adds a charge to the family (`registration_id`, the
  child, "<Program> · <Division> registration") in the same transaction
  (`_fee_actions`); moving an accepted child voids it and bills the new
  division's fee; declining leaves it (void it in Billing). A billed fee
  can't change in Registration. **Monthly fees** bill themselves: a daily
  run (`{"monthly_fees": true}`, registrations Lambda `_bill_monthly`)
  posts one charge per month due for each accepted registration with
  `monthly_cents` (from the month of `accepted_at`, never before 2027-01,
  up to `months`, within the season), id `monthly-<registration>-<YYYY-MM>`
  so never twice; withdrawn or declined stops it. **Payment terms**
  (`payment_terms`, `billing_settings` `due_day`, `received_day`,
  `fee_days`; Billing › Recurring & terms) are the whole club's: the day
  monthly fees bill, the day they must be received by, and the days a
  registration fee has from acceptance. They set the charges' `due_date`
  (overdue after it; 0 = none), and families see them when they register
  and in registration emails. Program charges carry `program_id`.
  Registration's Billing column shows each fee's status from the ledger;
  its old `paid` flag is no longer set (`post_registration_fees.py` moved
  older accepted fees, and their Paid marks, into the ledger).

### Online payments (mock provider until Stripe)

Parents **Pay online** from their statement (all or part of a family's
balance, $1 up). The billing Lambda talks to a provider through
`backend/common/payments.py` (`PAYMENT_PROVIDER`, Terraform `payment_provider`:
`mock` now, `""` = off); Stripe will be another provider there, not a new
flow:

1. `POST .../family/billing/checkout` opens a **Payments** row (`open`,
   an hour) and returns the provider's `checkout_url`. Mock: the editor's
   test checkout (`#/sites/<id>/parent/billing/pay/<payment_id>`,
   `MockCheckout` in Billing.jsx). Stripe: a Checkout Session URL.
2. The provider reports the result. Mock: `POST .../{payment_id}/pay` with
   a **test card number** (Stripe's: 4242... succeeds, 4000...0002 declines,
   ...9995 insufficient funds, ...0069 expired); **any other number is
   refused and never stored** (only `last4` is kept). Stripe: a signed
   webhook.
3. `record_payment` moves the row `open` -> `paid` and adds a ledger
   payment (`method` card, `payment_id`, reference "Online (Test mode)
   ···· 4242") in **one transaction**, so a retried webhook can't pay twice.
   A decline keeps the checkout open (`error`, `attempts`); a balance that
   drops below the amount cancels it; an hour expires it. The return lands
   on `.../billing/paid/<id>` (a banner).

Staff see online payments as Card payments (void a test one like any
other); the Billing screen says when payments are in test mode. Not yet:
refunds through the provider, autopay.

**Buying clubs through Stripe Checkout** (built 2027-01-01; Terraform
`club_payment_provider` "stripe", env `CLUB_PAYMENT_PROVIDER`,
`payments.club_provider`; Billing keeps `payment_provider`). The checkout page
(`#/manager/pay/<id>`: summary, code) shows **Continue to payment**: `POST
/purchases/{id}/pay` runs the same checks as a test card, holds a new club's
address, and opens a hosted **Checkout Session** (`_stripe_checkout`: the
request saved first, an idempotency key `club-<purchase>-<attempt>`, so a
retry gets the same session; paying again while it's open reuses it). Stripe
sends the buyer back to the same page. The purchase is paid when Stripe says
so, whichever comes first: the signed webhook (`POST /stripe/webhook`, public,
`StripeProvider.verify` on the raw body, then the session re-read from
Stripe) or the page reading the session on return (`read`). `_record_stripe`
checks the purchase id and total, then moves it `open` -> `paid` (conditional,
with `stripe_payment` {session, payment_intent} and `last4`) and `_finish`es
it, only once (`_claim_finish`: the webhook and the buyer's return land together). The checks made before the card page opened run again first (`_why_not`: it can be open for hours). Money Stripe took that the purchase can't accept (a wrong total, a check that fails, a purchase declined or already paid) is **refunded automatically**, once per session (`_refuse_stripe`, `stripe_refused`), and the buyer told why; Platform Admins are emailed only if that refund fails.
An expired session gives the address back. Changing the code, or marking it
paid by check or cash, closes an open session first. **Refunds** go through
Stripe before they're recorded (`club-refund-<purchase>-<try>`), and only one Stripe accepted (succeeded or pending) is recorded; one that fails later (`charge.refund.updated`) emails Platform Admins. Keys:
`/site-builder/stripe-keys` (`{"secret_key", "webhook_secret"}`, infra/stripe.tf,
written only by `backend/scripts/set_stripe_keys.py`). No SDK: payments.py
calls the REST API with urllib.

### Giving and the store (public site)

The Payments block's **Give online** button and the **Store** block's
**Buy** buttons open `#/club/<site_id>/give[/donation|support]` and
`#/club/<site_id>/store/<item_id>` (`Give.jsx`). **Visitors must sign in**
(any verified email; never anonymous); disabled emails can't. The billing
Lambda's `.../give` routes (`GET` choices, `POST .../give/checkout`, then
the same mock checkout at `#/club/<id>/give/pay/<payment_id>`) price the
order from Club Info (never the request) and record, with `family_id` ""
and the giver's `donor_email`/`donor_name`: a **donation** (`purpose`
donation, non-profit clubs only, or support) or a **sale** (`items`,
`note`), both outside every balance. The giver gets the receipt (a
non-profit's says no goods or services were given, with its EIN). Staff
see them in Billing (Activity: "<name> (online)"; Store sales totals).

### Email and texts

No SES yet. `common.send_email(to, subject, body, site=, optional=)` publishes every email to
one SNS topic (`infra/email.tf`) whose only subscriber is Terraform's
`email_test_to` (in the gitignored `terraform.tfvars`), **whoever it was
meant for**; the body starts "[Test mode] Meant for: …". Unset = logged
only. Sending never fails the save; links use `app_link` (`APP_ORIGIN`).
Moving to SES changes only `send_email` and `email.tf`.

| Email | To | Sent by |
| --- | --- | --- |
| You've been added (staff invite) | the new staff member | staff Lambda (POST) |
| Keep score for <team> | someone newly tagged as a team's Scorekeeper | teams Lambda |
| You've been added (family invite) | sign-in emails new on a family (not while sign-in is off or pending) | families Lambda |
| Thanks for joining | the person who joined | family Lambda (join) |
| New family to approve | the club's admins | family Lambda (join) |
| Your family is approved | the family's sign-in emails | families Lambda (Approve) |
| Registration received / waitlisted | the family | registrations Lambda (submit) |
| Registration accepted / waitlisted / declined | the family | registrations Lambda (status change) |
| Payment received (receipt) | the family | billing Lambda (`record_payment`) |
| Thank you (gift or store receipt) | the giver | billing Lambda (`_gift_receipt`) |
| You're signed up / Reminder: … tomorrow | the volunteer (the reminder is optional) | signups Lambda (take a spot; daily `{"reminders": true}`) |
| Message to a sign-up's volunteers | its volunteers (optional) | signups Lambda (`POST .../signups/{id}/message`) |

| Club or team announcement | the chosen groups (optional: opt-outs skipped) | messages Lambda (`outbox.py`, now or the sweep) |
| Reminder of a game, practice or event | people who turned reminders on (optional) | messages Lambda (`reminders.py`, every 15 minutes) |
| New message in a conversation | its other members who turned that on (optional) | messages Lambda (`_notify_chat`) |
| You're invited to register | families newly invited to an open invite-only program | registrations Lambda (program save) |
| Overdue balance reminder | families with an overdue amount (when the club turns it on) | billing Lambda (daily `billing_daily`) |
| New club to approve | platform admins | sites Lambda (club created) |
| Club approved / website taken down / can publish again | the club's admins | sites Lambda (`/platform`) |
| Renew / is stopped / will be deleted in 30 (7) days / was deleted | the club's Club Managers | sites Lambda (daily `subscriptions_daily`) |
| Is back on | the club's admins | sites Lambda (a stopped club renewed) |
| Subscription canceled | the club's Club Managers | sites Lambda (`/platform`) |
| Refund / Set up your club (free) | the buyer / the person given a free set-up | sites Lambda (`/platform/purchases`, `/platform/grants`) |

**Rules** (CAN-SPAM, US carrier texting rules; choices in **ContactPrefs**,
the **contacts** Lambda; legal follow-ups in docs/legal.md):

- **Account emails** (all of the above) always send, except to an address
  that bounced or complained (`email_suppressed` on a platform row,
  `site_id` "*"; SES will feed it). Every email ends with the club's
  mailing address (else street address).
- **Optional emails** (`optional=True`; none yet, for club updates and
  reminders) skip addresses that opted out and carry an **unsubscribe
  link** (`#/unsubscribe/<token>`, HMAC-signed with the
  `email-token-secret` SSM parameter, no expiry; `Unsubscribe.jsx`, `POST
  /unsubscribe`, the only route without sign-in, throttled). The page's
  button unsubscribes, not the link, so mail scanners can't.
- **Texts** (`send_sms`; no provider yet, so test mode sends them to the
  test inbox): only to a phone with recorded consent (`sms_opt_in` +
  `sms_consent` {at, by, source, text: `SMS_CONSENT_TEXT`}), never to a
  phone that replied STOP (platform row `sms_stopped`: one shared number,
  so every club; **only START from that phone undoes it**, never a
  portal choice, and the first word counts with punctuation stripped), always "<Club>: …
  Reply STOP to opt out, HELP for help." Phones are US E.164
  (`normalize_phone`). STOP/STOPALL/UNSUBSCRIBE/CANCEL/END/QUIT, START/
  UNSTOP/YES and HELP/INFO are handled by the contacts Lambda
  (`{"inbound_sms": {from, text}}`, for the provider's webhook), returning
  the reply. Before 8am or from 9pm club time texts still go, but the
  sender gets a warning (`sms_quiet_warning`, `SMS_HOURS`).
- **Choices per contact** (Messages › Notifications and My Family:
  `ContactPreferences.jsx`: announcements, conversations and reminders, each by email
  and/or text; staff their own too; `GET/PUT
  .../family/preferences`, by `key`): **each adult manages their own**;
  the original parent also the children's (agreeing to texts for a
  child's phone: source "parent for child") and those of contacts who
  don't sign in (texts for those only through the club's written
  consent). Texts on need the consent wording ticked. Admins read every
  choice (`GET .../preferences`) and may record written consent the club
  collected (`POST`, source "club", with a note).

### Audit log

Every successful change through the API (POST/PUT/DELETE with a club in
the path) is logged by `common.Api`, which every API handler is:
**AuditLog** row with who, when, the Lambda and route, the ids in the
path, and the **names** of the fields sent (never values). Best effort
after the change. A payment that didn't happen is logged too (billing's
`_not_paid`, the response's `audit`): `outcome` `declined` (the card) or
`stopped` (already paid, so not charged again), with the reason, amount,
what for and the card's last 4 (also on the checkout's `tries`, which
Billing lists for staff as `failed`, outside every total). Admins read it in **Activity** (`Activity.jsx`, the
read-only **audit** Lambda, `GET .../audit`, 100 a page, newest first).
**Deleting a club archives its log first**: gzipped JSON Lines with a final
row naming who deleted it, at `archives/<site_id>/audit-<time>.jsonl.gz`
in the private files bucket (outside `files/`, so the deletion keeps it);
if the archive fails, nothing is deleted.

### Abuse protection

API throttling (stage default 50/s, burst 100; tighter on `POST
/unsubscribe`, `.../family/join`, `/uploads`), online joins capped at 50
families per club and 3 clubs per account per 24 hours (429), uploads
only for a club's staff and families.

**Platform admins** (Terraform `platform_admins`, env `PLATFORM_ADMINS`;
none = off) sign in at **Platform** (`#/platform`, linked from the sign-in
page; `Platform.jsx`; `GET
/platform/clubs`, `PUT /platform/clubs/{site_id}` in the sites Lambda,
404 for anyone else):

- New clubs start `approval` "pending": they build freely, but Publish
  answers 403 (`publish_blocked`) until a platform admin **Approves**
  (`approved_at`/`_by`). Clubs from before have no `approval` (approved).
  A **bought club whose purchase a Platform Admin approved** (its plan's
  approval, or marked paid by check or cash) is approved with it (decided
  2026-12-29; `_approved` in purchases.py, `paid` in `_new_club`,
  `approved_by` "purchase <id>"), so it never waits twice. A card payment
  no one approved still waits (a test card costs nothing).
- **Take down** (a reason, emailed to the club's admins): sets `takedown`
  `{at, by, reason}`, unpublishes (async `{"unpublish": site_id}` to the
  publish Lambda) and refuses Publish until **Restore**. Data stays.
- **Club Managers** are an entity's `managers` (`entities.py`): `POST
  /platform/entities/{entity_id}/managers` (email, name) and `DELETE
  .../managers/{email}`, and the same without `/platform` for the entity's
  own Club Managers (My Clubs › Organizations). Adding writes `club_manager`
  and `admin` on the person's Staff row in every club of the entity, keeping
  the rest of it (409 if a club disabled their access), and emails them and
  each club's Admins. Removing takes `club_manager` and `admin` off every
  club, always (other roles stay; the row goes with no role left); the
  last one can't be removed, so its clubs always have an Admin.
  `sync_club` makes a club's Club Managers exactly its entity's: when a club
  is made in it (buying, a bundle's club, `POST /sites`) or moved to it.
  Entities from before (no `managers`) take their clubs' Club Managers the
  first time they're read (`ensure`; Platform › Management runs it for all). `GET
  /platform/clubs` still lists each club's `managers` from Staff.
- **A club's settings by hand** (decided and built 2026-12-30; Platform ›
  Management › a club › Settings; `sites/settings.py`, `PUT
  /platform/clubs/{site_id}` `{action: "settings", changes, seen, reason,
  confirm}`): its name, plan and limits, and `paid_through` (today to five
  years on; never a past day, which would stop the club). Needs a reason and
  the club's name typed out, and is refused (409) if the club changed since
  it was opened (`seen`). Nothing is charged. A bundle's clubs share plan
  and year, so those change on all of them, in one transaction (all or none). A later paid-through on a stopped club puts it back on as a renewal does (domains renew again, Admins emailed). Its Club Managers are emailed.
  Lasts until the club renews.
- **What Platform Admins did to a club** (`common.log_platform`; a club ›
  History): every `PUT /platform/clubs/{site_id}`, with reason and old and
  new values, in AuditLog partition `<site_id>#platform`. Printed to
  CloudWatch first and not best effort. The club's Admins don't see it;
  archived and deleted with the club.
- **Platform › Log** (built 2026-12-31; `common.log_platform_wide`, `GET
  /platform/log`, `platform/Log.jsx`): one AuditLog partition,
  `PLATFORM_ALL` ("*#platform"), kept when a club is deleted. Every
  `log_platform` line goes there too (with the club's name), and so do
  decisions on purchases (`purchase_approve`, `_decline`, `_paid`,
  `_refund`, with buyer, amount, bundle and reason; `_log` in purchases.py,
  also in the club's History), organizations, their Club Managers,
  bundles, default prices and discount codes. **Every email the sites
  Lambda sends** is a line too (`common.Api(..., platform_emails=True)`:
  `send_email` records subject, recipients (up to 50 and a count), the
  club or purchase it's about, and who sent it: the caller, or the daily
  job). Best effort for emails (sending never fails); not for actions.
- **Refunds need the club's name typed out** as well as a reason
  (`confirm`, checked by the Lambda; since 2026-12-30), and are in the
  purchase's own window, not on its row.
- **Entities** (built 2026-12-28; `sites/entities.py`, the ClubEntities
  table, Platform › Management): who owns clubs, a **business, school or
  non-profit** by name (`ENTITY_KINDS`). Platform › Management is grouped by
  entity ("No entity" last); `PUT /platform/clubs/{site_id}` `{action:
  "entity", entity_id}` moves a club (**every club belongs to one**: "" is
  refused, and the entity needs a Club Manager), **its bundle's clubs with
  it**, and its Club Managers become the new entity's. **Its buyer names it
  when buying** (Organization, `entity` on `POST /purchases` and `POST
  /sites`, required for a new club: `{entity_id}` of one they're Club
  Manager of, or `{name, kind}`; paying puts the club in it, or in the
  buyer's own entity of that name and type, else a new one,
  `entities.resolve`: never another buyer's by name; the buyer becomes its
  Club Manager), and a bundle's new club takes its entity. An entity with
  clubs can't be deleted. Clicking a club (`GET /platform/clubs/{site_id}`,
  `purchases.club_history`) shows its entity, plan or bundle, paid year,
  Club Managers, **every purchase** that paid for it (a bundle's
  included), its free set-up, and the **codes used** with whether each is
  still usable (`codes.state`).
- **Subscriptions** (Clubs' Paid through column): `cancel_subscription`
  (a reason, emailed to its Club Managers) sets `subscription_canceled`,
  so the club can't be renewed and runs out (grace, stopped, deleted);
  `resume_subscription` allows renewing again.
- **Purchases** (`GET /platform/purchases`): every club bought or renewed
  (open checkouts left out) and the free set-ups. Platform › Management
  shows them (no Purchases tab since 2026-12-31): Pending tasks, a new
  club's unpaid purchase as a Pending row under its organization, and each
  organization's and club's purchases. **Refund** (`PUT
  /platform/purchases/{purchase_id}` `{action: "refund", email, reason}`):
  recorded on the purchase (`refund`; with the mock provider no money
  moves), the buyer emailed, and the year it bought taken back when it's
  the club's latest (`paid_through` back to the day before its `starts`).
- **Free set-up** (`POST /platform/grants` `{email}`): a ClubPurchases row
  (`purchase_id` "grant-…", `kind` "grant", `status` "granted"): that
  person may create one club without paying, as its Club Manager and
  Admin (`use_grant` marks it used, `used_site_id`).
- One account creates up to `MAX_CLUBS_PER_ACCOUNT` (3) clubs (429);
  platform admins have no limit. Home shows "Waiting for approval" /
  "Taken down".

### Buying a club

Clubs paying Team Manager (`sites/purchases.py`, `MyClubs.jsx`,
`buying.js`), not the clubs' own money. **On while a plan is on sale**
(Platform › Bundles, below; prices live in the ClubPlans table, not
Terraform, since 2026-12-28) and there's a payment provider. The editor
reads what's for sale before it draws from **`GET /plans`** (sites Lambda,
no sign-in, throttled: names, prices, limits; `loadOffer` in buying.js,
main.jsx). With one on sale:

- The shared sign-in page offers **Buy a club** when plans are on sale.
  Club Managers access **My Clubs** (`#/manager`) from the account menu.
  `POST /sites` answers 403,
  except to platform admins and anyone given a free set-up. With none on sale,
  someone already on a club's staff creates one only if they're a Club
  Manager somewhere (only Club Managers create clubs).
- **My Clubs** (`#/manager`): the clubs you're Club Manager of, paid through
  when, and your payments with receipts. Anyone signed in can buy; only a
  club's Club Managers pay for another year, up to 60 days early, added to
  the end of the paid one.
- **Plans** (Platform › Bundles; `sites/plans.py`, the ClubPlans table;
  built 2026-12-28): a name, yearly price, on sale or hidden, and what's
  included (`PLAN_LIMITS` in constants.py: `site_builder`, `families`,
  `teams`, `store`, `albums`, `storage_gb`, `integrations`, none built yet; counts 0 = no limit; `clubs`,
  the bundle size, 1-50; `clubs_min`, its fewest when a range, 0 = fixed). Buyers see them in the order Platform Admins
  drag them into (`PUT /platform/plan-order`; new ones last). With plans
  on sale the buyer picks one (`plan_id`); renewing keeps the club's plan,
  or another, **at today's price**. The purchase keeps a copy of the plan
  (`plan` `{plan_id, name, limits}`) and paying puts it on the club (Sites
  `plan`), so a changed plan reaches a club when it renews.
  `common.plan_limits(site)`: no plan = no limits (clubs from before, free
  set-ups). A plan is **on sale while Enabled and between its dates**
  (`starts`/`ends`, optional, Pacific, both included; `on_sale` in
  plans.py), for buying and renewing alike: after its end its clubs renew
  on another plan. **A plan never bought can be deleted** (`DELETE
  /platform/plans/{plan_id}`); one bought (paid, or waiting for approval
  or payment: `sold` in the list) can only be **Disabled**.
- **Bundles** (a plan's `clubs` over 1; built 2026-12-28): one purchase
  a year covers that many clubs. Paying makes the first; that purchase
  (the bundle row) keeps `bundle_sites`, `bundle_clubs`, `bundle_rev`, and
  each club has `bundle` `{email, purchase_id}`. The buyer **or any of its
  Club Managers** (since 2026-12-29: the entity's) sets up the rest in My
  Clubs (`POST /purchases/{purchase_id}/clubs`, `add_club`,
  `_bundle_for`: own address, the bundle's plan and paid year, the
  entity's Club Managers as its Club Managers and Admins; not the free
  clubs' per-account limit). My Clubs' Renew on each of its clubs says
  "Renew bundle". Renewing any of them
  (its Club Managers) renews all, at the plan's price
  (`bundle_site_ids` on the purchase), only on a plan covering as many
  clubs as are set up; each must fit the plan. A refund takes the year
  back from all. A deleted club frees its place.
- **A range of clubs, priced per club** (a plan's `clubs_min` from 1 to
  under `clubs`; decided and built 2026-12-28; `plans.per_club`,
  `clubs_range`, `price_for`): the price is **per club a year**. The buyer
  picks how many at checkout (`clubs` on `POST /purchases`, kept on the
  purchase; the bundle's `bundle_clubs`), and **again at each renewal**,
  within the range and never fewer than are set up; a code's amount comes
  off the whole. Such a club is always a bundle, even of 1. **Adding clubs
  during the year** (My Clubs › Add clubs; `POST /purchases` `{site_id,
  add_clubs}`, kind `more`, `_start_more`): any of its Club Managers, while it's paid and its plan is on sale, up to the plan's
  most, at today's price per club × the days left in the paid year / 365
  (`add_each_cents`, at least $1); no codes. Paying adds the places
  (`more_paid` on the bundle row, so once); the year doesn't move. Approval
  works as for any purchase; a refund takes the places back (never below
  the clubs set up). `GET /plans`' `from_cents` is a range's fewest clubs.
- **Changing plan during the year** (decided and built 2026-12-29; My
  Clubs › Change plan; `POST /purchases` `{site_id, change_plan}`, kind
  `change`, `_start_change`): a paid club's Club Managers move it (a
  bundle: all its clubs) to a plan on sale that **costs more**, paying the
  difference between the two plans at today's prices × the days left in
  the paid year / 365 (`_change_quote`, at least $1; no codes). The
  paid-through date stays; it renews on the new plan. A range plan keeps
  the bundle's number of clubs within its range; never fewer than are set
  up. A plan that costs the same or less waits for the renewal. The
  too-big check applies as for renewals. The club GET of My Clubs lists
  each club's `changes` (`{plan_id, cents, clubs}`). Paying sets every
  club's `plan` (only while still on `from_plan`); approval works as for
  any purchase; a refund puts them back on `from_plan`, the year staying.
- **Approval** (a plan's `approval`; decided and built 2026-12-28): its
  purchases start `pending` (`needs_approval`; a new club's address held)
  and nothing is charged. Platform Admins are emailed; in Platform ›
  Purchases they **Approve** (`open`, `approved_at`: the buyer pays by card
  within 14 days, `APPROVED_MS`; a declined card keeps the address),
  **Decline** (a reason, emailed; address let go), or mark it **paid by
  check or cash** (`paid_offline`: `method`, `reference`, `paid_by`; not
  while a card payment is under way). **The club is made only once it's
  paid**, never at approval. `PUT /platform/purchases/{id}` `action`
  approve / decline / paid / refund. My Clubs lists `waiting` purchases.
- **On screen, plans are "bundles"** (since 2026-12-30): a plan is a
  **preset bundle** (Platform › Bundles); the code, tables, routes and
  emails still say plan.
- **Default prices** (decided and built 2026-12-30; Platform › Default
  prices, `sites/prices.py`, `PUT /platform/prices`; read with `GET
  /platform/plans`): what each option costs one club for a year on its own:
  club communications (the base every club pays), website, store, albums,
  families and photo albums space (one price per fixed block, rounded up:
  `COUNTS`, 25 families, 100 GB; never unlimited) and the club's own domain,
  two yearly prices (`DOMAINS`, decided 2026-12-30): **Migrate domain name**
  (`own_domain`: connect one the club owns; our Route 53 zone and CloudFront
  tenant) and **Purchase domain name** (`register_domain`: one we register
  through Route 53 Domains, its fee up to $30 included). A plan's
  `own_domain` connect / register / either is priced from them. One
  row in ClubPlans, `plan_id` `_prices`, never listed as a plan. Empty = no
  price; 0 = free. **Baseline**: Bundles shows each bundle's price against
  the sum (`baseline` in buying.js; × its clubs unless it's priced per
  club; options with no price are named, not counted).
- **Pick and choose** is always offered when clubs are sold. A Platform
  Admin must approve each custom purchase or renewal before card payment
  or recording a check or cash payment. Saved switches are ignored.
  The buyer picks options with a default price for one
  club (`POST /purchases` `{plan_id: "custom", custom: {options}}`). The
  Lambda adds it up (`plans.custom_plan`, `prices.parts`; `priceParts` in
  buying.js shows the same sum). The club's `plan` is `{plan_id: "custom",
  name: "Custom", limits}`; renewing keeps its options at the prices then.
  Album storage starts at 0 GB. Selecting storage enables albums and
  charges for each 100 GB block. Unpriced families have no limit. Paid options allow sales
  even with no preset bundle on sale.
- **Limited bundles** (`max_sold`, 0 = no limit): each club, or group of
  clubs bought together, takes one, once (`plans._taken`); renewing takes
  none, a refund or an approval that ran out gives it back, and one
  waiting for approval holds its place. Sold out: still shown to buyers,
  and clubs on it still renew on it. Checked again before the card is
  charged; two paying in the same second can still both get the last one.
- **Disable / Enable** (Bundles, Discount codes): the same `PUT`
  with only `{active}`.
- **Discount codes** (Platform › Discount codes; `sites/codes.py`, the ClubCodes
  table; built 2026-12-28): each is **for one email, or anyone** (no
  `email`, since 2026-12-30: then `max_uses` can't be 0), usable only
  **between its first and last day** (both included, Pacific), typed **once, on
  the checkout page**, off the final bill (decided 2026-12-30; `POST
  /purchases/{purchase_id}/code`, `apply_code`: swapped or taken off while
  the checkout is open, off its `code_on` part, never add-ons taken along or
  a domain name's fee; `code` on `POST /purchases` still works). It
  works on new clubs, renewals, add-ons or all of them (`applies`
  all/both/club/year/addon) and on any plan or add-on or only some
  (`plan_ids`, with `custom` for pick and choose; `addon_ids`). Percent (1-100) or amount off the
  price, never below $1 except 100% off (since 2026-12-30: no card is asked
  for, its use is taken before it goes through, and the club gets a normal
  plan and year, unlike a Free set-up); `max_uses`
  (default 1, 0 = no limit). The purchase keeps `discount` `{code, cents,
  list_cents}`; a use counts when it's paid (`codes.used`, in `_finish`),
  and a card isn't charged if another purchase used it up meanwhile.
  Someone else's code reads as unknown. A refund doesn't give the use back.
- **Limits are enforced** (built 2026-12-28; `plan_has`, `_family_capacity` in common.py; `test_plan_limits.py`). Each refusal is a
  403 naming the plan and "its Club Manager can move it to another plan in
  My Clubs":
  - `site_builder` off: no page creates or edits (pages Lambda), no
    Publish, no Website Style save (sites PUT `theme`). Club Info still
    saves.
  - All plans allow unlimited teams. Older team limits are ignored.
  - `families` counts each approved family with current sign-in access and
    at least one existing child once, across all teams. Pending online joins
    are allowed at capacity. Approval, restoring access and adding a first
    child use the same per-club lock and limit check as creating an active
    family. Disabling access or removing the last child frees a place.
  - `store` off: `store_for_sale` is empty (nothing to buy in checkout, the
    cart or Give), published pages get no items (`_club_data`), and Club
    Info's store can't change.
  - `albums` off: no album creates or edits (albums Lambda) and no team
    albums or uploads to them; deleting still works, to clean up.
  - Retention isn't a plan setting (taken off 2026-12-30): messages are
    kept `RETENTION_DAYS` (90) after a season for every club, team albums
    until the club deletes them; an older plan's `retention_days` is ignored.
  - `storage_gb`: album space, **website and team albums together**
    (decided 2026-12-28; `album_bytes` in common.py lists the club's files
    in both buckets: `uploads/<site>/albums/` and
    `files/<site>/teams/*/albums/`; message files don't count). Once used
    up, new album uploads are refused (uploads Lambda, category `albums`;
    team albums' `start_upload`); one file may go a little over; deleting
    makes room. `GET .../storage` (uploads Lambda, admins and Content
    Editors) gives `{used_bytes, limit_bytes}`, shown in Content › Photos.
  - `own_domain` (`OWN_DOMAIN`): `connect` or `either` lets Admins put
    the website on a domain the club owns (Club Info › Web address;
    aws-and-deploy.md); `register` or `either` lets them have us register
    one (Get a new domain; never without a plan).
  - `integrations`: stored, not enforced yet.
  Home groups Registration, Billing and the Admin Store editor under
  **Transactions**. If the plan excludes Store, existing products remain
  visible to Admins in read-only mode. The Parent Store requires an
  enabled plan feature and at least one item on sale. Plan settings also
  control Web Builder, Team Albums and the Photos tab in Content.
- **Moving to a smaller plan waits for a clean-up** (decided and built
  2026-12-28; `_too_big` in purchases.py, `plan_usage`/`over_plan` in
  common.py): renewing on another plan is refused (409 with `over`) while
  the club has more **families or album space**
  than it allows; a feature the plan leaves out (website, store, albums)
  just stops, since deleting still works. Re-checked before the card is
  charged (not charged), at approval and when marked paid. The refusal
  records the plan on the club (`plan_cleanup`) and emails its Admins
  once; their Home's **Needs you** lists what's over, each with Clean up
  (Parents, Teams, Content › Photos; the club GET's `plan_check`,
  `planRows` in home.js), then "fits now". Paying for any plan the club
  fits drops it. **Staying on the same plan is never refused**, even when
  its limits shrank: Needs you shows what's over, and nothing new is
  added past them.
- `POST /purchases` opens a checkout (an hour) at today's price; `POST
  .../pay` pays through `common/payments.py`, the same mock as Billing until
  Stripe. A new club's address is held before the card is charged and let go
  if it's declined; the club is made only once it's paid. One that stops
  after the charge is finished on the next read (`done`).
- The buyer is Club Manager and Admin. The site gets `paid_through`; the
  `ClubPurchases` table keeps every purchase, also after the club is deleted
  (`email` + `purchase_id`; index `by_site`, so **every Club Manager of a
  club sees its purchases, waiting ones and bundles** in My Clubs, with who
  paid: `_for_club`, decided 2026-12-29).
- **One club in My Clubs** (decided and built 2026-12-29; `#/manager/club/<site_id>`,
  `ManagedClub.jsx`; `GET /manager/clubs/{site_id}`, `sites/manager.py`, its
  Club Managers from the Staff row and Platform Admins): the plan with what
  it includes (its add-ons added), **how much of each limit it uses** (a bar;
  "near" from `USAGE_NEAR`, 80%, and "full"; space in MB under 1 GB,
  `space_text`/`spaceText`), **album space album by album**
  (`common.album_catalog`: website albums by their photos' upload uuids,
  team albums by folder, plus files no album names), **every purchase for it** (a
  bundle's clubs' too), **when it renews and why** (`renewalLines` in
  manager.js words the `renewal` fields: renewing opens, grace, stopped,
  deletion, canceled, plan off sale, bundle, clean-up, the price with
  add-ons), what can be bought for it now (Change plan, Add clubs, add-ons),
  its **web address** (the link, subdomain, own domain and its DNS record,
  what the plan allows) and its **Admins and Club Managers with every change
  to anyone's roles** (`common.log_roles`: AuditLog rows in the club's own
  `<site_id>#roles` partition, written by Edit Access, entities' Club
  Managers and buying; access turned off or on too; archived and deleted
  with the club). My Clubs' Address column links to the live site.
- **The website sent elsewhere, or a maintenance page** (decided and built
  2026-12-29; `PUT /manager/clubs/{site_id}/website` `{offline: {mode
  redirect + url | maintenance + message}}` or `{offline: null}`; Sites
  `offline` `{mode, url, message, at, by}`): its Club Managers, for when the
  built site has a problem or the club's site lives elsewhere. The publish
  Lambda writes **one page at every address it would write** (`offline_page`:
  a `<meta http-equiv="refresh">` to an https address that isn't the club's
  own, or "This website is currently unavailable" with the message; no
  script, noindex), on publish and refresh alike (`_club_data`'s `offline`,
  in the fingerprint only when set). Publishing still works; turning it off
  re-renders the club's pages. A club never published gets just its home
  page (`offline_written`). Not while taken down or stopped. Admins and Web
  Builders are emailed. Addresses S3 doesn't have still 404.
- **Extra items** (decided and built 2026-12-30; they replace Platform ›
  Add-ons; `sites/addons.py`): a paid club's Club Managers add single items
  on top of their plan, **priced from Default prices** (nothing to set up by
  hand): Website, Store, 25 more families, 100 GB more photo album space
  (brings the albums too), Migrate domain name and Purchase domain name
  (each turns on its way; both = `own_domain` "either", `domain_with`).
  **Purchase domain name is always listed** (decided 2026-12-30): the buyer
  searches a name (`POST /manager/clubs/{site_id}/domain/search`,
  `domain_buy.quote`: the name at .com, .org and .net, then up to 10 similar
  free names from Route 53's suggestions, `_suggestions`), picks a free one, owned by the club's organization (its name and type;
  Club Info's email, where the registrar's confirmation goes, and phone;
  Club Info's address; the buyer, from their staff profile, as the contact
  person Route 53 requires; `_domain_for`); it costs Route 53's yearly fee for that name
  (`for_sale`) plus the item's default price, if any, for the rest of the year
  (a code works only on that part). Paying registers it (`_register_bought`);
  if that fails, the purchase keeps `domain_error` and Platform Admins are
  emailed to refund it. Renewing takes the name's fee along (`domain_cents`).
  **A registered domain renews only while its club does** (decided
  2026-12-30; `domain_buy.set_renewing`): stopping the club turns Route 53's
  auto-renew off (the stopped email says so), renewing it turns it back on,
  and deleting the club leaves it off.
  Each is `addon_id` `item-<option>`; an option with no default price, or a
  free one, isn't sold; never waits for approval. Bought with `POST
  /purchases` `{site_id, addon_id, quantity}` (kind `addon`, 1-20; features
  once) for the rest of the year (price × quantity × days left / 365, at
  least $1; less a code that works on extra items; re-checked that the year
  hasn't moved when paid). The club keeps it in Sites `addons` (keyed by the
  purchase: `{addon_id, name, adds, quantity, through}`); `common.plan_limits`
  adds the live ones (`through` covering `paid_through`) to the plan's
  limits, never to one with no limit (`with_addons`; the too-big check too).
  **Renewing takes them along** at the default price then, except those the
  plan renewed on already covers (`addons.helps`); one no longer priced ends
  with its year, as do add-ons bought before (ClubAddons rows; their
  benefits stay until then, retired team ones excepted). A refund takes it
  off. `GET /platform/addons` lists the items, for discount codes.
- **Website visits** (decided and built 2026-12-29; `sites/visits.py`): the
  sites distribution's access logs (CloudFront standard logging to the private
  logs bucket, `infra/s3_logs.tf`, deleted after 30 days: they hold visitors'
  IP addresses) are counted each morning (`{"visits_daily": true}`, 02:30
  UTC; yesterday and the day before, overwriting) into **SiteVisits**, a row
  a club a UTC day: `views` (pages served 200/304, GET, no crawlers, no
  CSS or photos), `visitors` (devices: IP and browser hashed in memory, never
  stored) and the top 10 `pages`. The club's Sites row keeps its 30-day
  totals (`visits` {views, visitors, through}). Shown to **Platform Admins**
  (Platform › Management' Visits column and a club's detail), the club's **Club
  Managers** (its page in My Clubs) and its **Admins** (Club Info › Usage,
  `GET .../usage`, with the album space: totals and album by album). Clubs'
  own domains (the club-domains distribution) aren't counted yet. The privacy
  policy says so (December 29, 2026).
- **Near the plan's limits** (decided and built 2026-12-29): Home's Needs
  you lists each limit at 80% or full (`plan_check.current.near`), and the
  daily run (`manager.limits_daily`, in `subscriptions_daily`) emails the
  Club Managers once at "near" and once at "full" (`limit_notices`
  {what: level} on the site; dropping back lets it warn again). It lists
  album space in S3 for each club with a storage limit, so it gets slower
  with many clubs (a stored count would fix that).
- **Only Platform Admins move a club to another organization** (Platform ›
  Management, `action` "entity"; decided 2026-12-29): never its Club Managers.
- **When a year ends** (`subscription_state` in common.py; decided
  2026-12-26): for `GRACE_DAYS` (30) everything keeps working ("grace";
  Renew email once). Then the club is **stopped** (`club_stopped`):
  unpublished, `stopped_at` set, and **everything stops**: `staff_member`
  is None and `access_blocked` true for everyone, so no Lambda lets anyone
  in, and the scheduled jobs (billing, monthly fees, reminders, sign-up
  reminders, scheduled announcements, which are marked failed) skip it.
  Home shows "stopped" and its Club Managers **renew** in My Clubs (renewal
  reads the Staff row itself, so it works while stopped), which turns it
  back on (`stopped_at`, `notices` removed; Admins emailed; Publish again).
  The Club Managers are emailed **30 and 7 days before deletion**, and
  `DELETE_DAYS` (365) after the year ended the club is **deleted** like
  Delete club (audit archived first). A daily run (`{"subscriptions_daily":
  true}`, sites Lambda, 15:00 UTC, `purchases.daily`) does all of it; each
  email once (`notices` on the site). Only clubs with `paid_through`.

### Tasks

**Tasks** (summed up in Home's "Needs you"; `Tasks.jsx`, the
read-only **tasks** Lambda, `GET .../tasks`, `?summary=1` = count) for
admins and Accounting. Worked out from club data on every
read, never stored: a task goes away when the thing is done, nothing to
dismiss. Each kind only for roles that can act on it:

| Task | Shown when | Who |
| --- | --- | --- |
| Families to approve | `approval` "pending" (joined online); Approve right there | admin |
| Team photos to approve | a team's `photo_pending` (a Team Parent's photo); Approve or Reject right there | admin |
| Sponsor posts to approve | a Sponsors row's `listing_pending`, `message_pending`, or an event `pending` (a Sponsor's); Approve or Reject right there | admin |
| Registrations to review | `status` pending (flags a family not approved yet) | admin, accounting |
| Waitlisted with room | waitlisted while the program (and division) is under capacity (or has none) | admin, accounting |
| Refunds to decide | a payment made at registration, then declined/withdrawn, while the family has credit | admin, accounting |
| Overdue balances | `statement` overdue > 0 (common.py) | admin, accounting |

A new kind: add it to `_tasks` (role-gated) and `GROUPS` in Tasks.jsx.

### Volunteer Sign-up

**Volunteer Sign-up** tile for admins, coaches and parents (`Signups.jsx`, its own
GET; the **signups** Lambda). A sign-up is one team's, or **club-wide**
(`team_id` "": admins manage, every parent of an open family volunteers,
every coach reads): title, date, start/end time, place (a club Location
or typed), notes, up to 20 slots (what it's for, how many: 1-50), and
optionally the **game or event** it's for (`game_id`: the team's, or a
club-wide event; picking one fills date, time, place and a title). Who's who comes from club data on
every request, as in Messages:

- **Manage** (create, edit, delete, remove a volunteer): admins (every
  team) and the team's Team Parents (active flag).
- **Read** (sign-ups and who's volunteering): the team's coaches
  (Coach-role staff in `coach_emails`); they can't volunteer unless
  they're also a parent of the team.
- **Volunteer** (take a spot, drop out): parents of the team (sign-in
  emails of open families with a child on it), Team Parents included;
  not players. One spot per person per slot; full slots close; nothing
  changes once the date has passed (club time zone), except managers
  removing someone.
- Volunteers show **by name** (the family record's name, else "Parent")
  with opaque ids, never emails. Slots with volunteers can't be removed
  or lowered below their count.
- **Emails**: a confirmation on taking a spot; a reminder the day before
  (daily EventBridge `{"reminders": true}`, `reminded_on` so once;
  optional emails; also a **text** to the volunteer's phone on their
  family record when it agreed to texts, `send_sms_bulk`); managers **Message volunteers** (optional emails).
  **CSV** of who's helping (names only), in the editor. **Internal only**:
  never on the public site, no anonymous volunteers (a product decision).

### Disabling access

Edit Access has no Delete. **Disable access** turns off everything an email
can do in **that club**, keeping roles, profile, teams and family links for
**Enable access**. `PUT .../access/{email}` sets the Staff row's `disabled`
(`staff_member()` treats it as not staff; the club list and Contact blocks
skip it) and an **AccessBlocks** row (`access_blocked()`, checked by the
family, files, schedule and sites Lambdas before any family role). You
can't disable yourself or the last enabled admin; re-adding a disabled
person keeps them disabled. The club GET returns `blocks` to admins.

**Who has signed in**: the family Lambda's GET stamps `last_seen` (club
day) on the caller's Family index rows; the club GET returns `seen`
(email -> last day) to admins, and Parents shows "Last
signed in …" or "Never signed in: check the email" (a filter too).

### Player and family files

Private versioned bucket, read only by the files Lambda (backend/CLAUDE.md).
Parents add files for their family and linked players and confirm only
their own pending uploads; only admins replace, rename, delete. Every
change and download goes to FileLog. **Kept one month** (`FILE_KEEP_DAYS`,
30, every club; decided 2026-12-29, replacing Club Info's
`file_retention_days`, which a save now drops): a daily run (`{"purge_files":
true}`, files Lambda `purge`) erases every version of files deleted longer
ago (row kept with `purged_at`, FileLog "purged") and old versions replaced
longer ago (taken off the row, FileLog "old version purged"). The bucket's
lifecycle rule expires any old version left after 31 days (team album and
message files too) and empty delete markers. A player or family whose files
are all deleted can be deleted.

## File storage (S3)

Four buckets for the whole platform, shared by every club (`infra/s3_*.tf`,
`site-builder-<name>-<account>`); a club gets folders in them, never its own
bucket. S3 has no folders: the key's path is the only grouping.

| Bucket | Key | What | Written by |
| --- | --- | --- | --- |
| `app` | `index.html`, `config.js`, `assets/*` | The editor | Terraform apply |
| `sites` (public via CloudFront) | `<slug>/…/index.html`, `<slug>/photos/<album_id>/`, `<slug>/legal/…` | Published pages | publish Lambda |
| `sites` | `_assets/site.css`, `_assets/404.html` | Shared by every site | Terraform apply |
| `sites` | `uploads/<site_id>/<category>/<uuid>.<ext>` (older: `uploads/<Cognito sub>/…`) | Every public image and video | uploads Lambda (presigned POST) |
| `sites` | `uploads/<site_id>/albums/<uuid>.preview.jpg` | 800px album preview (`media.js`) | uploads Lambda |
| `sites` | `uploads/<site_id>/albums/<uuid>-web.mp4`, `<uuid>-still.<n>.jpg` | Converted album videos | MediaConvert (albums, media Lambdas) |
| `player-files` | `archives/<site_id>/audit-<time>.jsonl.gz` | A deleted club's audit log | sites Lambda |
| `player-files` (private, versioned) | `files/<site_id>/<player_id>/<file_id>` | Player documents | files Lambda |
| `player-files` | `files/<site_id>/families/<family_id>/<file_id>` | Family documents | files Lambda |
| `player-files` | `files/<site_id>/teams/<team_id>/messages/<attachment_id>` | Players + Coaches message files | messages Lambda |
| `player-files` | `files/<site_id>/teams/<team_id>/albums/<album_id>/<item_id>` | Team album photos and videos (team-only) | messages Lambda (`team_albums.py`) |
| `logs` (private) | the sites distribution's access logs (deleted after 30 days) | Website visits, counted daily (`visits.py`) | CloudFront standard logging |

Public uploads, by section (all `uploads/<site_id>/<category>/…`; the record stores only
the URL): Club Info logo and payment QR codes; Website Style background
picture and block background photos; Image blocks (`src`, `images`);
Teams photo; staff photo (Edit Access); News photo; player photo
(Players; players and parents upload their own); Sponsors logo; Albums
photos and videos (+ preview, converted MP4 and still).

- **Photo previews**: news, staff and player photo fields (`preview: true`
  in Fields.jsx, `api.uploadPhoto`) upload an 800px JPEG beside a large
  photo and save `<field>_preview`; the Lambdas keep it only while it
  matches the photo (`keep_preview`). Cards and avatars draw it
  (`smallPhoto`/`_small_photo`); a news popup draws the photo.
- **Unused uploads**: `backend/scripts/cleanup_uploads.py` (dry run unless
  `--apply`, files older than 7 days whose uuid no club row names).
- **Public uploads are per club and catalogued**: the uploads Lambda
  takes `site_id` (the editor reads it from the URL) and lets in only the
  club's staff and families; an **Uploads** row records who uploaded each
  file and what it's for (parents' and players' photos must be their own:
  the family Lambda checks it). **Categories** (`CATEGORIES`, the folder
  after the club): `info` (logo, QR codes), `pages` (blocks, Website
  Style), `teams`, `staff`, `news`, `albums`, `players`, `sponsors`,
  `other`; the editor sends the screen it uploaded from (`uploadPlace`,
  api.js). `cleanup_uploads.py` deletes unused ones (below). Deleting a
  club deletes its prefix. Older
  files under `uploads/<sub>/` stay until
  `backend/scripts/move_uploads_to_clubs.py` (dry run unless `--apply`)
  copies them to their clubs' category folders (by where each is used)
  and rewrites the URLs.
- **Private files are catalogued** (PlayerFiles row + FileLog per change
  and download). Old versions and deleted files are kept a month
  (`FILE_KEEP_DAYS`; the lifecycle rule a day later); deleting a club removes every
  version under `files/<site_id>/` and its `<slug>/` pages.

## Data (DynamoDB, `infra/dynamodb.tf`)

Dates are `YYYY-MM-DD` strings (compare as strings); timestamps epoch ms.

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo`, `info`
  (Club Info, also `nonprofit`, `ein`),
  `send_lists`, `billing_settings`, `approval`/`approved_*`, `takedown`, `entity_id` (ClubEntities), `bundle` (its bundle purchase), `plan_cleanup`,
  `paid_through` (a bought club's paid year), `addons` (add-ons bought,
  by purchase), `offline` (redirect or maintenance page; `offline_written`),
  `limit_notices`, `visits` (30-day website visits), `subscription_canceled`
  `{at, by, reason}`, `stopped_at`, `notices` (subscription emails sent),
  `created_*`/`updated_at`/`published_at`, `theme`: `primary`/
  `background`/`text`; optional `secondary`, `surface`, `on_primary`
  (white when unset), written as `--sb-*` only when set;
  `heading_font`/`body_font` (`FONTS`; unset = `FONT_PAIRS` `fonts`);
  `nav` (`NAV_LAYOUTS` top/side/split, `sb-nav-<key>` on `<body>`). More
  theme keys in rendering.md.
- **Staff** - `site_id` + `email`. `roles`, `name`, `added_at`/`_by`,
  `disabled`, public profile `show_on_site`, `title` (default the role),
  `photo` (+ `photo_preview`), `bio`, `phone`, `show_email`. GSI `by_email`. Renderers show
  only `show_on_site`, email only with `show_email`.
- **Seasons** - `site_id` + `season_id`. `name`, `start_date`, `end_date`,
  `registration_opens`/`_closes`. Not deletable with teams. New seasons
  can't have past dates ("today" is UTC-12, `_earliest_today`).
- **Teams** - `site_id` + `team_id`. `name`, `season_id`, `division`,
  `players_group` (Players + Coaches messaging; admins; not 13U and younger), `coach_emails` (staff), `team_parent_emails` (up to 6; an active parent
  with a child on the team when assigned), `manager_emails` (Team
  Managers; admins), `scorekeeper_emails` (Scorekeepers, any email, up
  to 6, not staff; admins and its Team Managers), `photo`, `photo_pending` `{src, preview, by, at}` (a
  Team Parent's, until an admin approves: then `photo_approved_*`),
  `description`, `order`. A staff list keeps only
  holders of its role (`STAFF_LISTS`); losing the role removes them.
- **News** - `site_id` + `post_id`. `title`, `date`, `end_date`, `image` (+ `image_preview`),
  `body` (plain text), `album_id`, `tags` (labels, up to 6, `clean_tags`). Shown `date`..`end_date` by `ctx.today`
  (published pages: the last publish day). Events are Schedule rows.
- **Locations** - `site_id` + `location_id`. `name`, `address` (one line, map link)
  and its parts `street`, `city`, `state`, `zip`, which make it (rows from
  before them are split on screen, `src/address.js`).
  Schedule rows reference one (`place()`/`_place()`); in-use ones stay.
- **Albums** - `site_id` + `album_id`. `title`, `date`, `description`,
  `tags` (labels), `photos` (up to 200 `{src, caption, type image/video, preview}`).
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
- **Sponsors** - `site_id` + `sponsor_id`. Bought online also: `owner_email`/`_name`,
  `approval` "pending" until first approved (`approved_at`/`_by`),
  `listing_pending`/`_rejected`, `message_pending`/`_rejected`, `events`
  (`{event_id, title, date, time, end_time, details, link, status, game_id}`),
  `paid` (`{payment_id, amount_cents, paid_at, last4}`). `name`, `kind`, `website`,
  `tier`, `logo`, `message` (plain text, up to the level's
  `message_limit`), `order`, `start_date`/`end_date` (shown only between,
  `sponsor_active`; the fingerprint counts active ones). Tiers: the site's
  `sponsor_tiers` (names once each, what renderers group by; default
  Banner / Court / Friend of the Program) and `sponsor_levels`
  (`{level_id, name, period, price_cents, description, benefits,
  event_limit, message_limit, start_date, end_date}`, written together by
  `PUT .../sponsor-tiers`; names-only saves keep kept levels' details).
  A name can be there more than once for different dates (`period` names
  the timeframe), so a sponsor has its level's `level_id` beside `tier`;
  rows from before ids go by name (common.py `sponsor_level`). Renaming a
  level moves its sponsors. Unset limits = none. Price and benefits are a
  record only. New clubs start with the default names only;
  `backend/scripts/sample_sponsor_levels.py` gives clubs without details
  sample ones. `Sponsors.jsx`: a tab each for sponsors and levels. A
  sponsor shows for its level's dates (`with_level_dates`); it has none of
  its own. Ones stored from before can only shorten that, until cleared in
  the form or by another level; removing a level leaves its dates on its
  sponsors the same way, so none that ended comes back. Drag
  ☰ to reorder within a tier.
- **Schedule** - `site_id` + `game_id`. `kind` game/practice/event,
  `team_id`, `date`, `time` (`HH:MM`, `clock()`/`_clock()`; old text
  passes through), `location_id` (old `location`/`address` only without
  it). Per kind (`KIND_FIELDS`; others blanked on save):
  - game: `opponent`, `home_away` (vs/at/vs), `tags` (up to 6; old `title`
    when none), `our_score`/`opponent_score` (digits), `notes`, `album_id`.
  - practice: `end_time`, `notes`.
  - event: `title`, `tags`, `end_time`, `end_date`, `details`, `link`, `album_id`,
    `sponsor_id` (admins and content editors; others' saves ignore it);
    `team_id` `""` = club-wide (admins and content editors). Past after its last day.
    A sponsor's events dated within its sponsorship count against its
    level's `event_limit` (`_sponsor_limit_error`, checked when an event
    is linked or moves).

  Games and practices need a team; a team with rows can't be deleted.
- **Players** - `site_id` + `player_id`, one row per player per team
  (`team_id` `""` = no team: admins only); `person_id` (People; unset =
  its own person, `person_of`). Public: `first_name`,
  `last_name`, `number` (≤3 digits), `position`, `grade` (≤2), `height`,
  `weight` (≤3), `photo` (+ `photo_preview`), `bio`. Private: `birth_date`, `email`, `phone`,
  `contact_email`, `sign_in_allowed` (parents only), `hide_contact`.
  Private fields never reach a page: the publish Lambda drops them
  (`_public_player`) and renderers read only public ones (checking
  `birth_date_public` themselves). The sites Lambda limits coach rosters
  to their teams. A team with players can't be deleted.
- **Families** - `site_id` + `family_id`. `parent` `{name, relationship,
  email (signs in), phone, contact_email, hide_contact, prefers
  (email/call/text), emergency (bool)}`, `contacts` (same extras; up
  to 3; older families with more keep them but can't add, also `notify`, `can_sign_in` (needs an email)), `player_ids` (up
  to 20 player rows; older `children` `[{player_ids}]` read by
  `family_players`, converted on save), `sign_in` on/off, `access_until`
  (empty = no end), `family_revision`, `source` ("online": joined
  through the Join form), `approval` ("pending" until approved; then
  `approved_at`/`_by`), created/updated at/by. The Parents
  form sends `children` and the families Lambda writes those rows
  (`_apply_children`: a new child reuses the team's same-name player; one
  taken out stays on the roster). A parent's email heads one family per
  club (`_email_taken`); contacts may be in several. A family with files
  can't be deleted. Billing will attach to `family_id`.
- **Programs** - `site_id` + `program_id` (registrations Lambda, admins).
  `name`, `season_id`, `location`, `summary`, `invite_only` (+
  `invited_families`, `invited_teams`), `status` draft (hidden) /
  open / closed, `registration_opens`/`_closes` (unset = the season's),
  `fee_cents` (once), `monthly_cents` for `months` (0 = until withdrawn),
  `capacity` (accepted, over all divisions; 0 = none), `schedule`,
  `divisions` (`{division_id, name}`, picked from 7U-17U; older programs'
  may hold a `team_id` and their own `capacity`, `schedule`, `fee_cents`,
  `monthly_cents`, honored until the program is next saved in the form:
  `_full`, `_fees`).
  `accept_rev` changes with every
  accept, in the same transaction, so concurrent accepts can't overfill a
  program; program saves check it. Divisions or programs with
  registrations can't be removed. Also `waivers` (up to 5 `{waiver_id,
  title, text}`), `questions` (up to 10 `{question_id, label, kind
  text/choice/yes_no, options, required}`), `donation` `{on, amounts,
  message}` (non-profit clubs). Public fields reach pages through
  `common.public_programs` (open/closed only; dates from the season).
- **Discounts** - `site_id` + `code` (uppercase). `kind` percent/amount,
  `percent` or `amount_cents`, `program_ids` (one; older codes: several, or
  [] = all), `family_id` ("" = any), `expires`,
  `max_uses`/`per_family` (0 = no limit), `uses`, `active`, `note`,
  `applies` (`registration`, `bills`; unset = registration),
  created/updated at/by. Deleted with the club.
- **Carts** - `site_id` + `email`: what a parent picked and hasn't paid
  for. `registrations` (ids), `items` (store lines), `version`,
  `updated_at`. Emptied when paid; deleted with the club.
- **BillSchedules** - `site_id` + `schedule_id`: recurring bills.
  `description`, `amount_cents`, `family_id`/`team_id`/`all`, `day`,
  `due_days`, `start_month`/`end_month`, `active`, `last_month`,
  created/updated at/by. Deleted with the club.
- **Registrations** - `site_id` + `registration_id`: one child in one
  division. `program_id`, `division_id`, `family_id`, `player_id`, name,
  birth date, `status` pending/accepted/waitlisted/declined/withdrawn,
  `fee_cents`/`monthly_cents`/`months` (copied at submit and on a division
  change), `paid` (+ `paid_at`/`_by`; old, no longer set: Billing says
  what's paid), `note`,
  `admin_note`, `roster_player_id`, `revision`, `answers`, `waivers`,
  `accepted_at` (club day; monthly billing starts that month),
  `list_fee_cents`/`discount_code`/`discount_cents` (a code). Parents submit while the
  program is open (existing child, or a new one added on no team); one
  active registration per child per division (`_duplicate`, across
  families); a full program (or division) waitlists; withdraw until accepted.
  **Accepting** (`_team_for`, `_place`) puts the child on the team
  staff pick (`team_id`, "" = none; unset = an older division's own): their
  row on it, else their no-team row moved, else a new linked row (one
  transaction with the family) and bills the registration fee (a Ledger
  charge in the same transaction). Declining leaves the roster and the
  charge alone.
- **AccessBlocks** - `site_id` + `email`, `disabled_at`, `disabled_by`.
- **Ledger** - `site_id` + `entry_id`. `family_id`, `kind`
  charge/payment/credit/refund/donation (a gift: listed and totalled,
  outside the balance; `sched-…` ids from recurring bills; a bill code's
  credit has `discount_code`), `amount_cents` (positive, up to $100,000),
  `date`, `description`, `note` (staff only), charges `due_date`,
  `player_id`/`player_name`, `batch_id`, `registration_id` (a billed
  registration fee, or a payment or donation made at registration),
  `payment_id` (online); payments and donations `method` (check, cash,
  venmo, zelle, paypal, cashapp, card, bank, other) and `reference`;
  monthly fee charges `monthly_registration_id` + `month` (not
  `registration_id`); public-site gifts and orders (`family_id` "")
  `donor_email`/`donor_name`, donations `purpose`, `sale` (outside the
  balance) `items`/`note`;
  `created_*`, `updated_*`, `voided_at`/`_by`, `void_reason`.
- **Payments** - `site_id` + `payment_id`: an online checkout.
  `family_id`, `amount_cents`, `status` open/paid/expired/canceled,
  `provider` (mock), `created_by`, `created_at`/`updated_at`,
  `expires_at`, `attempts`, `error` (last decline), `tries` (payments that
  didn't happen: `outcome`, `reason`, `last4`, `at`), `last4`, `paid_at`,
  `entry_id` (its Ledger payment); public-site ones `gift`
  (donation/support/store), `donor_email`/`donor_name`, `items`, `note`.
  Deleted with the club.
- **Signups** - `site_id` + `sheet_id`. `team_id`, `title`, `date`,
  `start_time`/`end_time`, `location_id` or `location`, `notes`, `slots`
  (`{slot_id, task, needed, volunteers: [{email, name, at}]}`),
  `revision` (every write is conditional on it, so two parents can't take
  the last spot), `game_id`, `reminded_on`, created/updated at/by.
  Deleted with the club.
- **People** - `site_id` + `person_id` (= the person's first row's
  `player_id`): one child across teams and seasons. `player_ids` and the
  shared profile (`PERSON_FIELDS` in constants.py: name, birth date, emails,
  phone, photo, bio, grade, height, weight, sign-in approval,
  `hide_contact`); `number`/`position` stay per row. **Every write to a
  row copies these to the person's other rows** (with their sign-in
  links) and rewrites People (`sync_person`: players, family and families
  Lambdas). Files are the person's: listed and downloadable through any
  of their rows. Admins add a player to
  another team (`POST .../players` with `same_as`); accepting a
  registration onto a new team links the new row. Existing rows:
  `backend/scripts/link_people.py` (dry run unless `--apply`). Deleted
  with the club.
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
  `#family#<id>`, `#team_parent#<team_id>`, `#scorekeeper#<team_id>`, `#sponsor#<id>`), `site_id`, `kind`, `ref_id`,
  `last_seen` (family portal opened; Parents' "signed in").
  GSI `by_site`. Index only (old `parent` rows grant nothing). Player and
  family writes commit with their links (`save_player`, `save_family`);
  `family_revision` rejects overlapping writes.
- **PlayerFiles** - `site_id` + `file_id`. `player_id` or `family_id`,
  `name`, `filename`, `content_type`, `size`, `status`
  uploading/ready/deleted, `version_id`, `versions`, `pending`, created/
  updated/deleted at/by. GSIs `by_player`, `by_family`.
- **AuditLog** - `site_id` + `log_id` (`<ISO time>#<8 hex>`). `at`,
  `actor`, `function`, `route`, `method`, `targets` (path ids), `fields`
  (names only), `status`; a failed payment also `outcome`, `reason`,
  `amount_cents`, `about`, `last4`. Append-only (every function PutItem); archived
  to S3 and deleted with the club.
- **ContactPrefs** - `site_id` + `address` (email, or E.164 phone).
  Announcements: `email_opt_out` (on unless set), `sms_updates` (on once
  `sms_opt_in`, unless false). Conversations: `email_chat`, `sms_chat`
  (off unless true). Reminders: `remind_game`, `remind_practice`,
  `remind_event` ""/day/hours/both (on both addresses), sent by
  `email_remind`, `sms_remind`.
  `email_opt_out` (+ `_at`, `_source`), `sms_opt_in`, `sms_consent` {at,
  by, source, text, note}, `sms_opt_out_at`/`_by`; platform rows
  (`site_id` "*"): `email_suppressed`, `sms_stopped`. Deleted with the
  club (platform rows stay).
- **Outbox** - `site_id` + `outbox_id` (13-digit ms + `-` + 8 hex).
  `channels` email/sms (older rows; none = each person's choice), `team_id` (`""` = whole club), `groups`,
  `subject`, `body`, `text`, `send_at`, `status`
  scheduled/sending/sent/canceled/failed, `queue` "due" while scheduled
  (GSI `due`: `queue` + `send_at`), `results` {people (in Messages), emails, texts, skipped},
  `source` compose/announcement (+ `message_id`), created/updated/
  canceled at/by, `sent_at`. Deleted with the club.
- **Uploads** - `site_id` + `upload_key` (`uploads/<site_id>/<file>`).
  `uploader`, `uploader_sub`, `content_type`, `category`, `screen`, `created_at`, `preview_key`,
  `moved_from` (the migration). Deleted with the club.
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
  Also a club's own domain (`kind` "domain"; slugs never have a dot), then
  `released` + `tenant_id` until its tenant is deleted. Sites `domain`:
  `{name, status pending/live/failed, tenant_id, target, added_*,
  checked_at, error, extra (www.), registered {operation_id, at, by,
  price_cents, owner, owner_email}}`, status also `registering` (the club
  GET drops `tenant_id`; `domain_options` {connect, register} says what
  the plan offers). `registered_domains`: ones we registered that left the
  website, still the club's.
- **ClubPlans** - `plan_id` (12 hex). `name`, `description`, `starts`/`ends`, `price_cents`
  (yearly), `active`, `approval` (purchases wait for a Platform Admin), `order`, `limits`
  (`PLAN_LIMITS` keys), `max_sold`, created/updated at/by. Platform-wide, no club. The row
  `_prices` is the default prices (prices.py), not a plan.
- **ClubEntities** - `entity_id` (12 hex). `name`, `kind`
  business/school/nonprofit, `note`, `managers` (its Club Managers, up to
  20: `{email, name, added_at, added_by}`; unset = from before, filled from
  its clubs on first read), created/updated at/by. Platform-wide; clubs name
  theirs (Sites `entity_id`). Losing Club Manager takes Admin with it.
- **SiteVisits** - `site_id` + `day` (UTC `YYYY-MM-DD`). `views`, `visitors`,
  `pages` {path: views} (top 10), `expires` (TTL, about 13 months). Written
  by the daily `visits_daily`.
- **ClubAddons** - `addon_id` (12 hex): add-ons from before extra items
  (2026-12-30), no longer read or sold; clubs keep their copies (Sites
  `addons`) until their year ends.
- **ClubCodes** - `code` (uppercase). `email` ("" = anyone), `kind` percent/amount,
  `percent` or `amount_cents`, `starts`/`ends`, `applies`, `plan_ids` and `addon_ids` ([] =
  any), `max_uses`, `uses`, `active`, `note`, created/updated at/by.
  Platform-wide; turned off, never deleted.

New clubs start from `_club_template()`: Home, About Us, Schedule, News &
Events, Sponsors, Team Store, Donate, Register.

## API (`infra/api.tf`)

Protected routes require a JWT. The public routes are listed under
[Signing in](#signing-in). Visitors read static files. In this table,
`...` generally means `/sites/{site_id}`. The club endpoint returns shared
data, and individual endpoints provide additional records based on access.
The `platform` Lambda (Platform Admin, packed from `platform-admin/backend`
and `common/backend`; platform-admin/architecture.md) serves every `/platform`
route.
The `club_manager` Lambda (packed from `club-manager/backend` and
`common/backend`; club-manager/architecture.md) serves buying, My Clubs,
an organization's own Club Managers and `POST /sites`.
Team Manager's Lambdas keep their names and routes, but each is packed
whole from its sub-part's folder, `team-manager/<part>/backend/<name>/`
(`team-manager/copies.json`; team-manager/architecture.md).
EventBridge invokes the media Lambda directly.

| Route | Lambda | Who |
| --- | --- | --- |
| `GET /sites` | sites | signed-in users can list their clubs with `roles` and `family_roles` |
| `POST /sites` | club_manager | creating a club: depends on eligibility, plans and account limits |
| `GET /purchases`, `POST /purchases`, `GET /purchases/{purchase_id}`, `POST .../code`, `POST .../pay`, `POST .../clubs` | club_manager | anyone signed in, their own purchases; another year, more clubs, a plan change and add-ons: the club's Club Managers; `clubs`: another club of a bundle they bought or manage |
| `GET /platform/log` | platform | platform admins (Platform › Log) |
| `GET /platform/clubs`, `GET/PUT /platform/clubs/{site_id}` | platform | platform admins (approve, take down, restore, cancel or resume a subscription, entity; GET one: its purchases and codes) |
| `POST /platform/entities`, `PUT/DELETE /platform/entities/{entity_id}` | platform | platform admins (who owns clubs) |
| `POST /platform/entities/{entity_id}/managers`, `DELETE .../managers/{email}` | platform | platform admins (an entity's Club Managers: Club Manager and Admin of all its clubs) |
| `POST /entities/{entity_id}/managers`, `DELETE .../managers/{email}` | club_manager | the entity's own Club Managers (My Clubs › Organizations) |
| `GET /platform/purchases`, `PUT /platform/purchases/{purchase_id}`, `POST /platform/grants` | platform | platform admins (every purchase, refunds, free set-ups) |
| `GET/POST /platform/plans`, `PUT/DELETE /platform/plans/{plan_id}`, `PUT /platform/plan-order` | platform | platform admins (the plans clubs buy, and their order) |
| `GET /plans` | club_manager | anyone, no sign-in (the plans on sale) |
| `POST /stripe/webhook` | sites | Stripe, no sign-in (its signature is checked): club purchases paid or expired |
| `PUT /platform/prices` | platform | platform admins (default prices) |
| `GET/POST /platform/codes`, `PUT /platform/codes/{code}` | platform | platform admins (discount codes for buying a club) |
| `GET/POST /platform/addons`, `PUT /platform/addons/{addon_id}` | platform | platform admins (add-ons clubs buy on top of their plan) |
| `GET .../usage` | sites | admin (Club Info › Usage: the website's visits, the album space by album) |
| `GET /manager/clubs/{site_id}`, `PUT /manager/clubs/{site_id}/website`, `POST /manager/clubs/{site_id}/domain/search` | club_manager | the club's Club Managers and platform admins (one club in My Clubs; the website sent elsewhere or on a maintenance page) |
| `GET/PUT/DELETE /sites/{site_id}` | sites | GET staff; PUT admin, Team Manager (look only); DELETE admin |
| `PUT/DELETE .../domain`, `POST .../domain/check` | sites | admin (the website on a domain the club owns; domains.py) |
| `POST .../domain/search`, `POST .../domain/register` | sites | admin (a domain we register for the club; domain_buy.py) |
| `POST .../pages`, `PUT/DELETE .../pages/{id}` | pages | admin, Team Manager |
| `GET/POST/DELETE .../publish` | publish | admin, Team Manager (GET: changes since Publish) |
| `POST .../staff`, `PUT/DELETE .../staff/{email}`, `PUT .../access/{email}` | staff | admin; club manager (Admins only: add, give or take the role, delete an Admin); any staff PUT their own profile (not roles: My Staff Profile) |
| `POST .../seasons`, `PUT/DELETE .../seasons/{id}` | seasons | admin |
| `POST .../teams`, `PUT/DELETE .../teams/{id}` | teams | admin (also `photo_review`); coaches PUT theirs (description, photo); Team Managers PUT theirs (coaches, Team Parents, Scorekeepers); Team Parents PUT `photo` (held for approval) |
| `POST .../news`, `PUT/DELETE .../news/{id}` | news | admin, content editor |
| `POST .../schedule`, `PUT/DELETE .../schedule/{id}` | schedule | admin, content editor, assigned coaches, scorekeepers (scores only), flagged parents (team events) |
| `GET .../scores` | schedule | Scorekeepers (the teams that tag them: their games) |
| `POST .../players`, `PUT/DELETE .../players/{id}` | players | admin (POST `same_as`: the same person on another team); Team Managers PUT `team_id` only (place an accepted child, move between their teams) |
| `POST .../locations`, `PUT/DELETE .../locations/{id}` | locations | admin, content editor |
| `POST .../albums`, `PUT/DELETE .../albums/{id}` | albums | admin, content editor |
| `GET .../family`, `PUT .../family/players/{id}`, `PUT .../family/families/{id}` | family | parents, players |
| `GET/POST .../family/join` | family | anyone signed in with a verified email the club doesn't have (POST: create their family, waiting for approval) |
| `POST .../families`, `PUT/DELETE .../families/{id}` | families | admin |
| `POST .../programs`, `PUT/DELETE .../programs/{id}`, `POST .../registrations`, `PUT/DELETE .../registrations/{id}` | registrations | admin (all; fees only admins); accounting (decide, notes, codes) |
| `GET/POST .../family/registrations`, `PUT .../family/registrations/{id}`, `POST .../family/registrations/code` | registrations | parents (PUT: withdraw; `code`: check a discount code) |
| `POST .../discounts`, `PUT/DELETE .../discounts/{code}` | registrations | admin, accounting |
| `GET/POST .../players/{id}/files`, `.../families/{id}/files`, `PUT/DELETE .../files/{id}`, `POST .../files/{id}/download` | files | admins manage; linked families add, download; Team Managers list and download their teams' player files |
| `POST .../sponsors`, `PUT/DELETE .../sponsors/{id}`, `PUT .../sponsor-tiers` | sponsors | admin (PUT `review`: approve a Sponsor's post) |
| `GET .../sponsorship`, `PUT .../sponsorship/{sponsor_id}`, `POST .../sponsorship/{sponsor_id}/events` | sponsors | Sponsors: their own sponsorships |
| `GET .../messages`, `GET/POST .../messages/{team_id}/{channel}`, `DELETE .../messages/{team_id}/{channel}/{message_id}`, `POST .../{channel}/attachments`, `POST .../{channel}/{message_id}/attachments/{attachment_id}` | messages | team members by channel; coaches attach; admins read all and remove |
| `GET/POST .../billing`, `PUT .../billing/{entry_id}` | billing | admin, accounting (PUT: words or void) |
| `PUT .../billing/settings`, `POST .../billing/schedules`, `PUT/DELETE .../billing/schedules/{schedule_id}` | billing | admin, accounting (overdue reminders, recurring bills) |
| `POST .../family/billing/code` | billing | parents (a discount code on their bill) |
| `GET .../tasks` | tasks | admin, accounting (each sees the kinds they can act on) |
| `GET .../family/billing/cart`, `PUT .../family/billing/cart` | billing | parents (their own cart) |
| `GET .../family/billing` | billing | parents (their families' statements) |
| `POST .../family/billing/checkout`, `GET .../checkout/{payment_id}`, `POST .../checkout/{payment_id}/pay` | billing | parents (their families; `pay` only with the mock provider) |
| `GET .../give`, `POST .../give/checkout`, `GET .../give/checkout/{payment_id}`, `POST .../{payment_id}/pay` | billing | anyone signed in (not disabled): gifts and store orders; a checkout only by its giver |
| `GET/POST .../team-albums/{team_id}`, `PUT/DELETE .../team-albums/{team_id}/{album_id}`, `POST .../{album_id}/uploads`, `POST .../{album_id}/items/{item_id}` | messages | the team's members read; its Team Parents create; the album's Team Parent and admins change |
| `GET/POST .../outbox`, `PUT/DELETE .../outbox/{outbox_id}` | messages | admin (club or any team); a team's coaches and Team Parent (that team) |
| `PUT .../outbox-lists` | messages | admin (saved send lists) |
| `GET/POST .../signups`, `PUT/DELETE .../signups/{sheet_id}`, `POST/DELETE .../signups/{sheet_id}/slots/{slot_id}` | signups | admins and Team Parents manage; the team's parents take or give up a spot (managers remove one with `?person=`); its coaches read; `POST .../signups/{sheet_id}/message`: managers email its volunteers |
| `GET .../storage` | uploads | admin, content editor (album space used, the plan's limit, each album's) |
| `POST /uploads` | uploads | the club's staff and families (`site_id`; images 10 MB; `video: true` 30 MB; `preview: true` adds a JPEG) |
| `GET .../audit` | audit | admin |
| `GET/PUT .../family/preferences` | contacts | parents (their families' people), staff (their own) |
| `GET/POST .../preferences` | contacts | admin (POST: record written text consent) |
| `POST /unsubscribe` | contacts | anyone with a signed unsubscribe link (no sign-in) |
