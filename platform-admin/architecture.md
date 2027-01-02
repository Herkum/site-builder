# Platform Admin

**Status: active**, steps 1-5 done (live 2027-01-01); step 6 waits until it has run a while (the first component of the refactor; TODO.md).

Platform Admins run Team Manager itself, not a club: they approve clubs and
purchases, take websites down, manage organizations and their Club
Managers, set bundles, default prices and discount codes, give free
set-ups, change a club by hand and read the platform log. Who they are:
Terraform `platform_admins` (env `PLATFORM_ADMINS`). They sign in at `/admin`
and work at `#/platform`. The rules themselves are in
[docs/architecture.md](../docs/architecture.md) ("Abuse protection" and
"Buying a club") and [docs/workflows/platform-admin.md](../docs/workflows/platform-admin.md).

## In and out of scope

- **In**: every `/platform/*` route and the screens behind `#/platform`;
  the platform log; free set-ups; approving, declining, marking paid and
  refunding purchases (the decision, not the money movement).
- **Out**: buying and paying (Club Manager, Payment Processing): a refund's
  Stripe call stays in Payment Processing and is called from here; the
  public `GET /plans` and `POST /purchases` stay with Club Manager.

## Where the code is today

### Backend (all in the sites Lambda, `backend/functions/sites/`)

| File | Platform Admin part | Shared with |
| --- | --- | --- |
| `handler.py` | the 22 `/platform/*` routes (lines ~878-1125): clubs list and one club, `PUT /platform/clubs/{id}` (approve, take down, restore, cancel/resume, entity, settings), entities and their managers, codes, log, purchases, plans, plan order, prices, add-ons, grants; `_platform_admin` | Club Manager and the club app (the other 24 routes) |
| `settings.py` (190 lines) | all of it: a club's settings by hand | none |
| `plans.py` (338) | plan create/update/delete, order, `overview` | `on_sale`, `price_for`, `custom_plan`, `snapshot`: buying (Club Manager) |
| `codes.py` (196) | code create/update, `state` | `discount`, `used`: buying |
| `prices.py` (144) | `PUT /platform/prices` | `parts`: buying |
| `entities.py` (299) | platform create/update/delete, add/remove managers | `resolve`, `sync_club`, `clean_named`, own Club Managers: Club Manager |
| `purchases.py` (1,745) | `platform_overview`, `_scan_purchases`, `approve`, `decline`, `paid_offline`, `refund`, `grant`, `club_history`, `_log`, `_reason`, `_waiting` | everything else: buying, Stripe, the daily subscription job |
| `visits.py` (158) | shown in Management | Club Manager, club Admins |
| `backend/common/common.py` | `platform_admins`, `log_platform`, `log_platform_wide`, `Api(platform_emails=True)` | every Lambda |

### Frontend (`frontend/src/`)

| File | Lines | Notes |
| --- | --- | --- |
| `components/Platform.jsx` | 113 | the tabs |
| `components/platform/Management.jsx` | 459 | organizations, clubs, a club's detail |
| `components/platform/Purchases.jsx` | 326 | `PurchaseReview`, `PurchaseTable` |
| `components/platform/Bundles.jsx` | 185 | |
| `components/platform/Prices.jsx` | 135 | |
| `components/platform/ClubSettings.jsx` | 135 | |
| `components/platform/Log.jsx` | 137 | |
| `components/platform/Codes.jsx` | 100 | |
| `components/platform/Shared.jsx` | 99 | |
| `components/platform/Tasks.jsx` | 85 | Pending tasks and Summary |
| `components/platform/platform.js` | 69 | words and helpers |
| `components/EntityManagers.jsx` | 124 | **shared** with My Clubs (Club Manager) |
| `components/UsagePanels.jsx` | 79 | **shared** with My Clubs and Club Info |
| `buying.js` | 196 | **shared**: `baseline`, `planSummary`, `priceParts`, `perClub` |
| `App.jsx` | | the `#/platform` and `/admin` routes (stay) |

Imports from outside the component: `common.js` (`api`, `formatDate`,
`dollars`, constants) and `ui.js` (`RecordSection`, `Modal`, `SectionBand`,
...). Those stay shared; the copy imports them, it doesn't copy them.

### Tests

- Backend: `test_workflows.py` `PlatformAdminWorkflow` (14 tests; `test_13`,
  Platform › Log, added 2027-01-01);
  `test_purchases.py` `PlansTest`, `ApprovalTest`, `CodesTest`,
  `OptionsTest` (platform side mixed with buying); `test_handlers.py`
  `test_platform_approval_limit_and_takedown`; `test_routes.py` (every
  route).
- Frontend unit: `scripts/workflows.test.js` "Platform Admin".
- Browser: `e2e/roles/platform-admin.spec.js` (5 tests: sign-in pages,
  redirects, someone not listed turned away); `e2e/roles/stripe.spec.js`
  (approve and refund go through the platform Lambda).
- The copy's own (since steps 1-4): `platform-admin/frontend/tests/`
  (helpers, drift) and `platform-admin/backend/tests/` (`test_platform.py`
  runs the backend tests above against the copy; `test_drift.py`).

### Infra and docs

- Before step 5: `infra/api.tf` routed the 22 routes to the sites Lambda.
  Since 2027-01-01: to the `platform` Lambda, which `infra/lambda.tf` packs
  from `platform-admin/backend/`, `common/backend/` and `backend/common/`
  (`local.function_sources`), with the sites Lambda's env and IAM
  (`local.sites_function`).
- docs/architecture.md (Abuse protection, Buying a club),
  docs/workflows/platform-admin.md, frontend/CLAUDE.md (Platform).

## Layout (as built)

```
platform-admin/
  architecture.md       this file
  eslint.config.js      the editor's ESLint rules (common/eslint.config.js)
  biome.json            the editor's Biome rules (extends frontend/biome.json)
  backend/              the platform Lambda
    handler.py          the 22 /platform routes and their helpers
    settings.py         a club's settings by hand (whole)
    admin_plans.py ...  the 34 Platform Admin only functions, by module
                        (plans, codes, prices, entities, purchases, addons);
                        the rest of each module is in common/backend
    tests/              test_platform.py (the backend tests, on the copy),
                        test_drift.py
  frontend/             Platform.jsx and its tabs, flat; App.jsx imports it
    tests/              platform.test.js (helpers), drift.test.js
```

Shared with other components: [`common/`](../common/README.md) (frontend
pieces, the purchase engine, club creation).

## Decisions before copying

- [x] **Shared code lives in [`common/`](../common/README.md)** (decided
      2027-01-01), frontend and backend; components import from there,
      never from each other.
- [x] **Shared modules are split, never copied twice**: module by module
      (decided 2027-01-01). The purchase engine goes whole to
      `common/backend/`; only `settings.py` and the 34 Platform Admin only
      functions come here.
- [x] **A new `platform` Lambda** (built in step 5, live 2027-01-01): its
      own function and role, deployed on its own. It has the sites Lambda's
      IAM for now; narrowing it is in step 6.
- [x] **Bare imports from outside `frontend/`** (step 2):
      `resolve.dedupe: ["react", "react-dom"]` in `frontend/vite.config.js`;
      ESLint reads React's version from `frontend/node_modules`; Biome's
      `noUnresolvedImports` is off in the component folders.

## Checklist

Nothing below moves or deletes existing code until step 6. After each
step, when asked (team-checks): backend and component tests, frontend unit
and component tests, Ruff and Biome; ESLint any time; browser tests after a
deploy.

1. **Trial copy: one frontend file** (done 2027-01-01)
   - [x] `platform-admin/frontend/platform.js`: a copy of
         `frontend/src/components/platform/platform.js`, only its import
         path changed (`../../frontend/src/common.js`). Nothing imports it.
   - [x] `platform-admin/frontend/tests/platform.test.js`: 7 tests of its
         helpers (its drift check moved to `drift.test.js` in step 2).
         Run: `node --test platform-admin/frontend/tests/*.test.js`.
   - [x] ESLint: `platform-admin/eslint.config.js` reuses the editor's rules
         (ESLint ignores files outside `frontend/` otherwise). Run:
         `(cd platform-admin && ../frontend/node_modules/.bin/eslint .)`.
   - [x] Vite: a throwaway build whose only entry imported the copy
         compiled it, followed its import into `frontend/src/common.js`, and
         ran. The real `npm run build` doesn't see it (nothing imports it).
   - Found: `react` couldn't be found from `platform-admin/`; fixed in step 2.
2. **Copy the frontend** (done 2027-01-01)
   - [x] `Platform.jsx` and `platform/*` copied flat into
         `platform-admin/frontend/` (11 files with `platform.js`). Each has
         a `// COPY of ...` line; only import paths changed: `common.js`,
         `ui.js`, `EntityManagers.jsx`, `UsagePanels.jsx` point back into
         `frontend/src/`; `./platform/X.jsx` became `./X.jsx`.
   - [x] `frontend/vite.config.js`: `resolve.dedupe: ["react", "react-dom"]`,
         so files outside `frontend/` get frontend's React (without it the
         build failed: "failed to resolve import react").
   - [x] A throwaway build of the real config with the copied
         `Platform.jsx` as its entry: all 11 files bundled, one React.
   - [x] `tests/drift.test.js`: every original has a copy, and each copy
         matches its original but for the COPY line and import paths
         (12 tests). With `platform.test.js`: 19 tests.
   - [x] ESLint on `platform-admin/` clean (React's version read from
         `frontend/node_modules`); `npm run lint` no errors (3 older
         warnings in Editor.jsx and Preview.jsx); `npm run build` passes and
         the app bundle holds no copy.
   - [x] The `team-checks` skill runs `node --test */frontend/tests/*.test.js`
         with the frontend unit tests.
2b. **Shared frontend pieces to `common/`** (done 2027-01-01)
   - [x] `common/frontend/`: `dates.js`, `names.js`, `purchases.js` (from
         `platform.js`), `confirm.jsx`, `plans.jsx` (from `Shared.jsx`).
   - [x] The copies `platform.js` and `Shared.jsx` here re-export them
         instead of keeping their own; `Log.jsx`, `Codes.jsx`, `Bundles.jsx`
         stay in Platform Admin (nothing else uses them).
   - [x] Drift checks: `common/frontend/tests/drift.test.js` (each piece
         against its original) and this folder's (less what moved); both
         shown to fail on a one-word change. 31 component tests pass.
   - [x] ESLint clean in `common/` and `platform-admin/` (one shared config,
         `common/eslint.config.js`); the throwaway build bundles both, one React.
3. **Split the shared backend modules** (into `common/backend/`)
   - [x] Inventory (2027-01-01), made by `common/tools/callgraph.py`
         (re-run it before copying: `python3 common/tools/callgraph.py
         backend/functions/sites " /platform"`). From the 22 `/platform`
         routes and every other route and job, each function of the sites
         Lambda is reached by platform routes only, other routes only, or
         both:

         | Module | Platform only | Both (shared) | Others only |
         | --- | --- | --- | --- |
         | `handler.py` | 25 (the routes, `_platform_admin`, `_platform_club`, `_set_entity`) | 5 (`_new_club`, `_club_template`, `_block`, `_clean_theme`, `_scan`) | 55 |
         | `settings.py` | 10 (all) | 0 | 0 |
         | `plans.py` | 8 (create, update, delete, reorder, overview, ids) | 17 | 5 |
         | `codes.py` | 8 (create, update, overview, state) | 1 (`used`) | 2 |
         | `prices.py` | 3 (save) | 4 | 3 |
         | `entities.py` | 3 (update, delete, ensure_all) | 19 | 3 |
         | `purchases.py` | 10 (approve, decline, paid_offline, grant, platform_overview, club_history) | 43 | 53 |
         | `addons.py` | 2 (ids, overview) | 10 | 7 |
         | `domains.py` | 0 | 5 | 11 |
         | `domain_buy.py` | 0 | 6 | 11 |
         | `visits.py` | 0 | 1 (`report`) | 7 |
         | `manager.py` | 0 | 0 | 16 |
         | **Total** | **69** | **111** | **173** |

   - Found: **the shared part is the purchase engine, not a few helpers.**
     Approving, marking paid by check or cash and refunding run
     `purchases._finish`, which makes the club (`handler._new_club`),
     extends the year, applies add-ons (`addons`), registers a bought
     domain (`domain_buy`, `domains`) and places the club in its
     organization (`entities`). So `addons.py`, `domains.py`,
     `domain_buy.py` and part of `handler.py` are shared too, not only the
     five modules first listed.
   - Found: module-level constants go with the functions that use them;
     `plans.APPROVED_MS` is read by `purchases.py`.
   - [x] Split module by module (decided 2027-01-01): `plans`, `codes`,
         `prices`, `entities`, `purchases`, `addons`, `domains`,
         `domain_buy`, `visits` copied whole to `common/backend/`, less the
         34 Platform Admin only functions (listed in common/README.md), which
         step 4 copies here. Checked: every copy compiles, nothing in them
         names a function left out, no import or constant left unused (but
         `uuid` in plans, removed).
   - [x] `common/backend/tests/test_drift.py`: each copy equals its
         original less what's left out; in team-checks' backend tests. Ran
         2027-01-01: OK, and fails on a one-character change. Backend tests
         500/500.
   - [x] Club creation to `common/backend/clubs.py` (2027-01-01): the
         Platform Admin handler needs `_new_club` too (approve, paid by check
         or cash), which the sites handler passes into `purchases`. An exact
         extract of `handler.py`'s `_new_club`, `_club_template`, `_block`,
         `_clean_theme`, `THEME_KEYS`, `THEME_TEXT_LIMITS`; the drift test
         compares each definition (3 tests, OK; a one-character change fails).
   - Found: `ruff check backend` didn't cover `common/` or
     `platform-admin/`. Done 2027-01-01: Ruff and Biome cover both.
4. **Copy the backend** (done 2027-01-01)
   - [x] `platform-admin/backend/handler.py`: the 22 `/platform` routes,
         `_platform_admin`, `_platform_club`, `_set_entity`, `_scan`,
         `PLATFORM_FIELDS` and `api`, word for word; `_new_club` from
         `common/backend/clubs.py`. `settings.py` copied whole.
   - [x] The 34 Platform Admin only functions in `admin_plans.py`,
         `admin_codes.py`, `admin_prices.py`, `admin_entities.py`,
         `admin_purchases.py`, `admin_addons.py`, word for word: each imports
         what it uses from its `common/backend` module by name (no module
         has `global` state). The one rewrite: a call to another module's
         Platform Admin only function goes to its `admin_` module
         (`plans.create` -> `admin_plans.create`; 21 in the handler,
         `codes.state` in admin_purchases). Checked: all compile, no
         undefined name, no unused import.
   - [x] `load_handler(name, folder=None, shared=())` in
         `backend/tests/test_handlers.py` loads a handler from any folder with
         shared folders beside it, as its zip would hold them.
   - [x] `tests/test_platform.py`: **no tests copied.** The existing classes
         (PlatformAdminWorkflow, Plans, Approval, Codes, Options whole; from
         HandlerTest, PurchasesTest, ManagerTest, ClubManagerWorkflow the
         tests that call a `/platform` route, directly or through a helper)
         run with `self.sites` swapped for a router: `/platform` routes go to
         the copy, the rest to the sites handler, as API Gateway will route
         them. 53 tests, 22 of 22 routes, every class reaches the copy (it
         fails otherwise).
   - [x] `GET /platform/log` had no test anywhere: added
         `test_13_the_log_shows_what_platform_admins_did_and_emailed` to
         PlatformAdminWorkflow (so it runs on both).
   - [x] `tests/test_drift.py`: each copied definition against its original
         (less the `admin_` prefix), settings.py whole, the same 22 routes;
         fails on a one-character change in the handler or an admin_ module.
   - [x] Ran 2027-01-01: backend 501 OK, common 3 OK, platform-admin 56 OK.
   - Not yet: no Lambda packs `platform-admin/backend` (step 5, with
     `infra/lambda.tf` and `infra/api.tf`; done); Ruff and Biome on the
     copies (done 2027-01-01, before step 5's tests: the 6 Ruff errors fixed
     in the originals and `common/backend` together).
5. **Switch over** (done and deployed 2027-01-01)
   - [x] Frontend: `App.jsx` imports `platform-admin/frontend/Platform.jsx`;
         `MyClubs.jsx` takes `PlanTags` from `common/frontend/plans.jsx`. The
         bundle (checked from its sourcemap) holds the 11 copies and the 5
         common pieces and **no** `src/components/platform/` file; nothing in
         `frontend/` imports them. Build and ESLint pass (3 older warnings).
   - [x] Backend: Terraform's `platform` function (`infra/lambda.tf`) with
         the sites Lambda's env and IAM (`local.sites_function`), packed from
         `platform-admin/backend` + `common/backend` + `backend/common`
         (`local.function_sources`; a file name in two folders fails the
         plan). `infra/api.tf` sends the 22 `/platform` routes to it.
   - [x] `load_handler("platform")` finds the copy (`COMPONENTS`);
         `test_routes.py` allows the sites code its 22 moved routes
         (`MOVED_FROM`, removed in step 6).
   - [x] `terraform plan`: 8 to add (the platform function, role, policy,
         API permission, integration; new app files), 26 to change (the 22
         routes; index.html; the known CloudFormation, bucket policy and
         sites "known after apply" diffs: the sites code doesn't change),
         3 to destroy (old app files, the cache invalidation). The zip holds
         22 files.
   - [x] Tests, 2027-01-01 (after the Ruff fixes, incl. `purchases.start`
         split into `_another_year` / `_new_club_what`): backend 501,
         common 3, platform-admin 56, frontend unit 102, component
         frontend 31: all pass. Ruff clean; Biome warnings only.
   - [x] Deployed 2027-01-01 (8 added, 50 changed, 3 destroyed): the
         `site-builder-platform` Lambda is active; API Gateway sends the 22
         `/platform` routes to it (the 2 `/entities` routes stay on sites);
         the live app serves the new build.
   - [x] Browser tests after the deploy: 84 passed, 1 skipped (Visitor 01,
         as always), none failed, including `platform-admin.spec.js` and
         `stripe.spec.js` (a Platform Admin's approve and Stripe refund, now
         through the platform Lambda).
   - Revert: `git revert` the switch-over, or in `api.tf` set the 22 routes
     back to `"sites"` and `App.jsx` back to `./components/Platform.jsx`.
   - Later: narrow the `platform` Lambda's IAM to what `/platform` needs.
6. **Remove the old code** (only after 5 has been live a while)
   - [ ] Frontend: delete `frontend/src/components/Platform.jsx` and
         `platform/`; then `platform-admin/frontend/tests/drift.test.js`,
         the COPY lines, and the platform originals in
         `common/frontend/tests/drift.test.js` (the pieces stay in common).
   - [ ] Backend: from the sites Lambda delete the 22 `/platform` routes,
         `_platform_admin`, `_platform_club`, `_set_entity`, `settings.py`,
         and the 34 Platform Admin only functions in its modules (the
         callgraph lists them); then `MOVED_FROM` in `test_routes.py`,
         `platform-admin/backend/tests/test_drift.py`, and the router in
         `test_platform.py` (the backend tests' /platform calls go to the
         platform handler directly).
   - [ ] Not this step: the sites Lambda keeps its own purchase engine
         (`plans.py` ... `visits.py`) until Club Manager and Payment
         Processing switch to `common/backend`; `common/backend`'s drift test
         keeps them the same until then.
   - [ ] Narrow the `platform` Lambda's IAM to what `/platform` needs.
   - [ ] Update docs/architecture.md, frontend/CLAUDE.md, backend/CLAUDE.md
         and this file's status.
