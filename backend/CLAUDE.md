# Backend (Lambdas)

Loaded for work under `backend/`. Shared notes (data, API, roles,
rendering, deploy) are in the root CLAUDE.md and `docs/`. The publishing
renderer `functions/publish/renderer.py` must match `render.js` byte for
byte: see docs/rendering.md.

## Functions

Adding a function: a directory under `backend/functions/`, an entry in
`local.functions` (`infra/lambda.tf`: env vars + IAM statements; every
function also gets read access to Staff), and its routes in
`local.routes`. As in basketball-website, each function is packaged on its
own and duplicates small helpers (`_response`, `DecimalEncoder`,
`_caller_email`, `_club_for_admin`) rather than sharing a layer.

Handler tests (`tests/test_handlers.py`) use in-memory fakes for DynamoDB
and S3, so no boto3 or AWS is needed; `tests/test_renderer_parity.py`
needs `node`. Run `python3 -m unittest discover backend/tests` from the
repo root.

One-off data scripts live in `scripts/` (dry run by default, `--apply`
to write): `convert_feed_blocks.py` turned Schedule and News & Events
blocks into Schedule & News blocks.

## Player files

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

## Publishing and automatic updates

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
- Schedule & News blocks show upcoming items first, then past ones, so the
  fingerprint includes that order (`_feed_order`).
- Direct invokes have no `requestContext`, which is how the handler tells
  them from API calls; only IAM principals can send them. Clubs published
  before automatic updates existed have no snapshot and need one manual
  Publish to opt in.

## Gotchas

- **Slug prefixes.** Always list/delete S3 keys with the trailing slash
  (`f"{slug}/"`), or publishing `shop` would delete `shop-two`'s pages.
- **S3 presigning needs an explicit region and SigV4** (`uploads`
  Lambda), or the browser hits a redirect it can't follow on a signed
  request. Uploads are presigned POSTs so S3 enforces the size caps
  (images 10 MB, videos 30 MB; `UPLOAD_LIMITS` in api.js must match);
  SVG is refused because it can carry script.
- **Album and legal pages aren't in Pages.** (Legal pages: `legal_pages()`, the same way.) The publish Lambda adds them on every
  publish and refresh (`album_pages()`), so `_write_site`'s cleanup keeps
  them; anything that renders the site must add them the same way.
- **Videos show only after conversion.** Album items with a `status`
  (MediaConvert still working, or failed) are skipped by both renderers;
  the media Lambda clears it. MediaConvert bills per minute of output
  (about $0.0075-0.015/min), and a job for an input with no audio track
  may fail (shows "Couldn't convert").
- **Automatic updates render from PublishedPages, never Pages.** Anything
  that adds a draft-able setting must add it to `SITE_SNAPSHOT_FIELDS`;
  anything that adds rendered club data must add it to `_club_data` *and*
  `_fingerprint`, or saves to it won't trigger a refresh.
- **Disabled access must be checked everywhere access is granted.** A new
  Lambda's staff check must treat `member.get("disabled") is True` as no
  member, and anything that grants a family role must check AccessBlocks
  (see "Edit Access and disabling access").
- **The Family table grants nothing by itself.** It's an index from email
  to club; anything that gives a family member access must re-check the
  player or team row (as `_access` in the family Lambda and
  `_family_roles` in the sites Lambda do). Anything new that writes
  guardian, player, or team-parent emails must keep it in step
  (`_sync_family`), or those people won't see the club.
- **Player files never touch the sites bucket or CloudFront.** Only the
  files Lambda reads the player-files bucket, and only through presigned
  URLs it issues after checking access. Keep its log append-only (no
  `UpdateItem`/`DeleteItem` in its IAM), and keep `FILE_TYPES` in api.js
  matching the Lambda's `TYPES`.
- **A custom auth challenge needs parameters.** Cognito fails the sign-in
  ("Incorrect username or password") if CreateAuthChallenge returns empty
  `publicChallengeParameters`/`privateChallengeParameters`.
- **Cognito usernames aren't emails.** The pool matches emails
  case-sensitively (an account may be `Name@Yahoo.com`), so admin calls
  (`admin-initiate-auth`) use the account's `Username` (a UUID), as the
  impersonation helper does. The Lambdas lowercase the JWT's email.
