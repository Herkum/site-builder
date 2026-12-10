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
keyed by club and **verified email**, with role `admin` or `coach`. Every
Lambda checks the caller's Staff row (`_caller_email()` reads the JWT's
`email` + `email_verified` claims) before touching a club. Not being on
the staff returns 404, as if the club didn't exist.

- **Admin**: everything. Pages, publishing, club settings, seasons, teams,
  and staff. The staff Lambda refuses to remove or demote a club's last
  admin.
- **Coach**: sees the club (one `GET /sites/{id}`) but may only edit the
  `description` and `photo` of teams whose `coach_emails` include them.
  The editor shows coaches only the Teams section, but that's
  convenience; the Lambdas enforce it.

Adding staff is just writing their row. There's no invite to accept, and
no email is sent yet: they see the club the next time they sign in with
that address. Keying by email rather than Cognito `sub` is what makes
adding someone before they have an account work.

## Data (DynamoDB, `infra/dynamodb.tf`)

- **Sites** - `site_id`. `name`, `slug`, `description`, `theme`
  (`primary`/`background`/`text` hex colors, `fonts` key from
  `FONT_PAIRS`), `created_by`, `created_at`/`updated_at`/`published_at`
  (epoch ms).
- **Staff** - `site_id` + `email`. `role`, `name`, `added_at`, `added_by`.
  GSI `by_email` (email -> site_id) lists a person's clubs.
- **Seasons** - `site_id` + `season_id`. `name`, `start_date`,
  `end_date`, `registration_opens`, `registration_closes` (ISO
  `YYYY-MM-DD` strings, which compare correctly as strings). A season
  that still has teams can't be deleted.
- **Teams** - `site_id` + `team_id`. `name`, `season_id`, `division`,
  `coach_emails` (must be staff; removing someone from staff unassigns
  them), `photo`, `description`, `order` (set only on create, like
  basketball-website's lists).
- **Pages** - `site_id` + `page_id`. `title`, `path` (`""` for the home
  page - exactly one per club, not deletable or renamable), `order`,
  `showInNav`, `description`, and `blocks`: `[{id, type, props}]`. A whole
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
| `GET/POST /sites` | `sites` | any signed-in user (lists/creates their clubs) |
| `GET /sites/{site_id}` | `sites` | staff - returns `{site, role, pages, seasons, teams, staff}` |
| `PUT/DELETE /sites/{site_id}` | `sites` | admin |
| `POST /sites/{site_id}/pages`, `PUT/DELETE .../pages/{page_id}` | `pages` | admin |
| `POST/DELETE /sites/{site_id}/publish` | `publish` | admin |
| `POST /sites/{site_id}/staff`, `PUT/DELETE .../staff/{email}` | `staff` | admin |
| `POST /sites/{site_id}/seasons`, `PUT/DELETE .../seasons/{season_id}` | `seasons` | admin |
| `POST /sites/{site_id}/teams`, `PUT/DELETE .../teams/{team_id}` | `teams` | admin; coaches `PUT` their own teams |
| `POST /uploads` | `uploads` | any signed-in user |

There are no separate GET routes for staff/seasons/teams; the club GET
returns everything the editor needs in one call.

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

Published layout on the sites bucket: `<slug>/index.html`,
`<slug>/<path>/index.html`, shared `_assets/site.css` (from
`shared/site.css`, also inlined into the preview) and `_assets/404.html`,
and `uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing rewrites every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
just write (deleted or renamed pages). Edits only go live on publish.

Adding a block type: fields/defaults in `frontend/src/blockTypes.js`, a
renderer in **both** `render.js` and `renderer.py`, CSS in
`shared/site.css`, and a fixture in `test_renderer_parity.py`.

## Editor (`frontend/src`)

React 19 + Vite, plain JS. Hash routes: `#/` (Dashboard, the user's
clubs) and `#/sites/<id>` (Editor). The Editor's top bar switches between
sections: Pages (the page editor), Teams, Seasons, and Staff (admins), or
just Teams (coaches). The club data screens are `ClubSections.jsx`, built
on the generic list + form `RecordSection.jsx`. `auth.js` is basketball-website's PKCE flow, with
the `?code=` callback handled on the root URL. The Editor keeps the whole
site in state; edits update the preview immediately and `useAutosave`
writes dirty pages/site back 800ms after the last change, one save at a
time. Publish flushes first and refuses to publish if a save failed.
Clicking a block or nav link in the preview selects it in the editor via
`postMessage` (the preview-only script in `Preview.jsx`).
