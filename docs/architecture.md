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
  `description` and `photo` of teams whose `coach_emails` include them,
  and add, edit, score, and delete those teams' Schedule entries. The
  editor shows coaches only the Schedule and Teams sections, but that's
  convenience; the Lambdas enforce it.

Adding staff is just writing their row. There's no invite to accept, and
no email is sent yet: they see the club the next time they sign in with
that address. Keying by email rather than Cognito `sub` is what makes
adding someone before they have an account work.

## Data (DynamoDB, `infra/dynamodb.tf`)

- **Sites** - `site_id`. `name`, `slug`, `description`, `logo` (club
  icon URL: header and favicon), `theme`
  (`primary`/`background`/`text` hex colors, `fonts` key from
  `FONT_PAIRS`, `nav` key from `NAV_LAYOUTS`: `top` header or `side`
  bar, rendered as a `sb-nav-<key>` class on `<body>`), `created_by`, `created_at`/`updated_at`/`published_at`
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
  them), `photo`, `description`, `order` (set only on create, like
  basketball-website's lists).
- **News** - `site_id` + `post_id`. `kind` (`news`/`event`), `title`,
  `date`, `end_date` (optional), `time`, `location`, `image`, `body`
  (plain text). News shows from `date` until `end_date`; events until
  their last day. The renderers decide what's current from `ctx.today`,
  so on published pages that's the day of the last publish.
- **Schedule** - `site_id` + `game_id`. `team_id` (required; a team with
  games can't be deleted), `kind` (`game`/`practice`/`event`), `date`,
  `time` (free text, "TBA" is fine), `opponent`, `home_away`
  (`home`/`away`/`neutral`: "vs"/"at"/"vs"), `title` (an event's name or
  a game's label), `location`, `address` (map link), `our_score`/
  `opponent_score` (digit strings), `notes`. Modelled on
  basketball-website's Schedule, minus its Locations table.
- **PublishedPages** - same shape as Pages: the pages as of the last
  manual Publish (see "Publishing and automatic updates").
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
| `POST /sites/{site_id}/news`, `PUT/DELETE .../news/{post_id}` | `news` | admin |
| `POST /sites/{site_id}/schedule`, `PUT/DELETE .../schedule/{game_id}` | `schedule` | admin; coaches for the teams they coach |
| `POST /uploads` | `uploads` | any signed-in user |

There are no separate GET routes for staff/seasons/teams/news/schedule; the club GET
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

Published pages carry exactly one script, the platform's own
`SITE_SCRIPT` (in both renderers): below 720px it hides the page links
behind a Menu button, like basketball-website's `initNavToggle`, and it
runs the Schedule block's team filter. Things only hide once it has run
(`html.sb-js`), so nothing breaks without JavaScript. User content never adds script; the safety tests count
`<script` tags.

Published layout on the sites bucket: `<slug>/index.html`,
`<slug>/<path>/index.html`, shared `_assets/site.css` (from
`shared/site.css`, also inlined into the preview) and `_assets/404.html`,
and `uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing rewrites every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
just write (deleted or renamed pages).

### Publishing and automatic updates

Page edits and club settings (name, description, icon, theme) are drafts
until an admin clicks Publish. Club data (schedule, news, staff profiles,
team names) goes live on its own:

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
News & Events block (`ctx.news`, `ctx.today`; layouts list/cards/
featured/compact) and the Contact block's staff list (`ctx.staff`). The
editor passes its club state to the preview; the publish Lambda queries
the tables. The Schedule block (`ctx.schedule`, `ctx.teams`, `ctx.today`;
layouts table/cards/compact, one team or all with a team filter) works the
same way.

Block form fields may give `options` as a function of the club data
(the Schedule block's team picker); the Editor resolves it.

Adding a block type: fields/defaults in `frontend/src/blockTypes.js`, a
renderer in **both** `render.js` and `renderer.py`, CSS in
`shared/site.css`, and a fixture in `test_renderer_parity.py`.

## Editor (`frontend/src`)

React 19 + Vite, plain JS. Hash routes: `#/` (Dashboard, the user's
clubs) and `#/sites/<id>` (Editor). The Editor's top bar switches between
sections: Pages (the page editor), Schedule, News, Teams, Seasons, and
Staff (admins), or just Schedule and Teams (coaches). The club data screens are `ClubSections.jsx`, built
on the generic list + form `RecordSection.jsx`. `auth.js` is basketball-website's PKCE flow, with
the `?code=` callback handled on the root URL. The Editor keeps the whole
site in state; edits update the preview immediately and `useAutosave`
writes dirty pages/site back 800ms after the last change, one save at a
time. Publish flushes first and refuses to publish if a save failed.
Clicking a block or nav link in the preview selects it in the editor via
`postMessage` (the preview-only script in `Preview.jsx`).
