# Backend (Lambdas)

The published HTML from `functions/publish/renderer.py` must match the
editor preview byte for byte. See [Rendering](../docs/rendering.md).

## Functions

To add an API Lambda, create a folder in `backend/functions/`, configure
its environment and IAM permissions in `local.functions` in `infra/lambda.tf`,
and register its routes in `infra/api.tf`. Use `local.routes` for protected
routes and `local.public_routes` for public endpoints.

**Team Manager's Lambdas are packed from copies** (since 2027-01-02):
`team-manager/<part>/backend/<name>/` (`team-manager/copies.json`). Until
step 6 deletes `backend/functions/<name>`, change both; `team-manager/tests`
fails otherwise (team-manager/architecture.md).

Each zip holds the function's `.py` files plus `backend/common/common.py`:
`json_response`/`json_body`, `caller_email`, `ROLES`/`staff_roles`,
`staff_member`, `club_for_role`, `access_blocked`, `club_stopped`/`subscription_state` (a bought club not renewed: both refuse everyone while stopped), `query_all`,
`valid_date`, `club_today`/`club_timezone`, `refresh_site`, `club_lock`,
`player_may_sign_in`,
`activity`, `player_files`/`owner_files`, `apply_roster`, and for parents
`caller_families`, `family_open` (false while `family_pending`: joined online, not approved), `family_players`/`family_player_ids`,
`team_parent_ids`, `family_sign_in_emails`, `family_guardians`,
`save_player`, `save_family`; `send_email`/`send_sms`/`send_sms_bulk`/`sms_quiet_warning`/`app_link`/`club_staff_emails` (test-mode email and texts, with the rules), `Api` (routes, below; it writes the audit log); `statement` (ledger balance, overdue; billing and tasks). `PERSON_FIELDS`/`person_of`/`person_rows`/`sync_person` (one player across teams: call `sync_person` after saving a player row).

Every API Lambda is a `common.Api`: one function per `routeKey`, with
`@api.route("PUT /sites/{site_id}/news/{post_id}", who=...)` and
`handler = api` at the end; don't branch on the method or path. `who` (roles,
`common.staff(...)`, `common.club_exists`, `SIGNED_IN`, `PUBLIC`, or the
handler's own function) decides who gets in; routes return `(status, body)`
or raise `common.Bad`/`Forbidden`/`NotFound`/`Conflict`. Direct invokes are
`@api.job("name")`. Rules in common.py, "Routes". `tests/test_routes.py`
fails when a Lambda's routes and `infra/api.tf` differ. (`authorizer`,
`impersonate` and `media` aren't API Lambdas, so stay plain functions.)

Fixed values (roles, limits, shared regexes such as `EMAIL_RE`,
`LINK_RE`, `TIME_RE`) live in **`backend/common/constants.py`**; settings from
the environment (`SITES_BUCKET`, `SITES_ORIGIN`, `FILES_BUCKET`) and small
shared helpers (`now_ms`, `lower`, `person_id`, `signs_in`, `full_name`/
`player_name`, `person_name`/`family_name`, `cents`, `upload_key`,
`player_links`, `age`) in `common.py`, which re-exports the constants. Before
adding a constant or a small helper to a handler, look there; a value two
Lambdas use goes in constants.py. (The renderer keeps its own copies: it
mirrors render.js.)
Handlers `import common` and call `common.<name>(...)`; tables come from
**`db`** (`from common import db`: `db.sites`, `db.file_log`, ... for
`<NAME>_TABLE_NAME`, made on first use; `db.client` for transactions,
`db.resource` for `save_player`/`save_family`/`sync_person`), never
`dynamodb.Table(...)` in a handler. Don't copy them into a handler, don't
name a local `common` or `db`, and don't name a function's file like one in
`backend/common`. Tests patch `<handler>.common.<name>` and `<handler>.db.<table>`.

Backend tests use in-memory fakes and require `boto3`. Renderer parity also
requires Node.js. Follow the [verification policy](../CLAUDE.md#verification)
for tests and Ruff.
One-off data scripts in `scripts/` are dry runs unless `--apply`.

## Player and family files

Private, **versioned** bucket (`infra/s3_files.tf`: no CloudFront, public
access blocked, SSE, TLS-only) at `files/<site_id>/<player_id>/<file_id>`
or `files/<site_id>/families/<family_id>/<file_id>`, read only by the
**files** Lambda. PDF, JPEG, PNG up to 10 MB. Routes under
`.../players/{player_id}/files` or `.../families/{family_id}/files`; rows
carry `player_id` or `family_id` (indexes `by_player`, `by_family`).

- Admins add, replace, rename, delete: presigned POST, then
  `PUT ... {"confirm": true}` records the S3 version (`head_object`).
  Replace = new version; delete = delete marker. Only admins get old
  versions or deleted files, for a month (`FILE_KEEP_DAYS`; the daily
  `purge_files` erases them, and a lifecycle rule backs it up).
- Admins and families linking the player (a family's
  own files: that family) download the current version via a 5-minute
  presigned GET (`Content-Disposition: attachment`). Families count only
  while they may sign in. Coaches don't get player files; a Team Manager
  lists and downloads their teams' players' ("viewer": no adding).
- **FileLog** records every change and download; the Lambda may only
  `PutItem` it. Only deleting the club removes it.
- A player or family with files can't be deleted.

## Publishing and automatic updates

Pages and the Website Style (`theme`, the only `SITE_SNAPSHOT_FIELDS`
entry) are drafts until Publish. Club data and Club Info go live on their
own (refreshes draw the live identity, `IDENTITY_FIELDS`, over the frozen
theme).

- **Publish** renders, then snapshots pages to **PublishedPages**, settings
  to the site's `published_site`, plus `published_fingerprint`.
- **Fingerprint** (`_fingerprint`): hash of the club data *as the site shows
  it that day* (current news and events, games and whether each is a
  result, public staff, teams with games, feed order `_feed_order`), using
  the renderer's date rules.
- **Saves** to club data call `refresh_site()` (async invoke with
  `{"site_id"}`): re-render from the snapshot + live data only if the
  fingerprint changed (else `"unchanged"`). A failed invoke doesn't fail the
  save.
- **Hourly** (EventBridge, minute 10 UTC; the input key is still
  `{"nightly": true}`) fans out one refresh per published club, so date
  windows roll over in each club's time zone.
- Direct invokes have no `requestContext` (only IAM principals can send
  them). Clubs published before automatic updates need one manual Publish.

## Gotchas

- **Slug prefixes**: list/delete S3 keys with the trailing slash
  (`f"{slug}/"`), or publishing `shop` deletes `shop-two`.
- **S3 presigning needs an explicit region and SigV4** (uploads Lambda), or
  the browser hits a redirect it can't follow. Uploads are presigned POSTs
  so S3 enforces size caps (images 10 MB, videos 30 MB; match
  `UPLOAD_LIMITS` in the editor's constants.js). SVG is refused (it can carry script).
- **Album and legal pages aren't in Pages**: `album_pages()` and
  `legal_pages()` add them on every publish and refresh (so `_write_site`'s
  cleanup keeps them); anything that renders the site must too.
- **Videos show only after conversion**: renderers skip items with a
  `status`; the media Lambda clears it. MediaConvert bills per output
  minute (~$0.0075-0.015); inputs without audio may fail.
- **Refreshes render from PublishedPages, never Pages.** A new draft-able
  setting goes in `SITE_SNAPSHOT_FIELDS`; new rendered club data in
  `_club_data` *and* `_fingerprint`.
- **Check disabled access wherever access is granted**: use `staff_member()`
  / `club_for_role()` for staff, `access_blocked()` before any family role.
- **The Family table grants nothing**: re-check the player, family, or
  team row (as `caller_families`, the family Lambda's `_access`, and sites'
  `_family_roles` do). Anything writing player, family, or team-parent
  emails must update the index (`save_player`, `save_family`,
  `_sync_family`).
- **Player files never touch the sites bucket or CloudFront**; keep FileLog
  append-only (no `UpdateItem`/`DeleteItem` in IAM) and `FILE_TYPES` in
  constants.js matching the Lambda's `TYPES`.
- **A custom auth challenge needs parameters**: empty
  `publicChallengeParameters`/`privateChallengeParameters` fail the sign-in.
- **Cognito usernames aren't emails**: emails match case-sensitively, so
  admin calls (`admin-initiate-auth`) use the `Username` (a UUID). The
  Lambdas lowercase the JWT's email.
