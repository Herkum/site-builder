# Club Manager

**Status: active**, steps 1-5 done (live 2027-01-01); step 6 waits until it
has run a while (the second component of the refactor; TODO.md). Built the
same way as [Platform Admin](../platform-admin/architecture.md#checklist).

Club Managers own clubs for an organization: they buy clubs and bundles,
pay for another year, add clubs, change plan, buy extra items, manage their
organization's Club Managers and each club's Admins, and see usage, renewal
and purchases. Rules: [docs/architecture.md](../docs/architecture.md)
("Buying a club", "Clubs, staff, and roles") and
[docs/workflows/club-manager.md](../docs/workflows/club-manager.md).

## Where the code is today

### Backend (the sites Lambda, `backend/functions/sites/`)

| Where | What |
| --- | --- |
| `handler.py` | `GET /plans`, `GET/POST /purchases`, `GET /purchases/{id}`, `POST .../clubs`, `.../code`, `.../pay`; `GET /manager/clubs/{id}`, `.../domain/search`, `PUT .../website`; `POST/DELETE /entities/{id}/managers`; `POST /sites` (creating a club) |
| `purchases.py` | buying, renewing, bundles, add clubs, change plan, add-ons, approval requests, the daily subscription job (`daily`: grace, stopped, deletion) |
| `manager.py` (258) | one club in My Clubs, `limits_daily` |
| `addons.py` (194) | extra items |
| `domain_buy.py` (307) | a domain bought as an extra item (**shared** with Club Info › Web address) |
| `plans.py`, `codes.py`, `prices.py`, `entities.py` | the buying side (**shared** with Platform Admin) |
| `backend/common/common.py` | `plan_limits`, `plan_has`, `subscription_state`, `club_stopped`, `log_roles` (**shared** with every Lambda) |

### Frontend

`components/MyClubs.jsx` (774), `ManagedClub.jsx` (451), `BuyParts.jsx`
(136), `EntityManagers.jsx` (**shared** with Platform), `entities.js`,
`buying.js` (**shared** with Platform), `manager.js`, `UsagePanels.jsx`
(**shared**).

### Tests

- Backend: `test_workflows.py` `ClubManagerWorkflow`; `test_manager.py`;
  `test_purchases.py` `PurchasesTest` and the buying side of the others;
  `test_plan_limits.py`; `test_registrations.py`
  `test_club_managers_pay_for_clubs_and_manage_admins_only`.
- Browser: `e2e/roles/club-manager.spec.js`; `stripe.spec.js` (buying).

## Layout (as built)

```
club-manager/
  architecture.md       this file
  eslint.config.js      the editor's ESLint rules (common/eslint.config.js)
  biome.json            the editor's Biome rules (extends frontend/biome.json)
  backend/              the club_manager Lambda
    handler.py          the 13 routes and their helpers, word for word
    manager.py          sites/manager.py without the daily job's
                        limits_daily and _amount (the sites Lambda keeps them)
    tests/              test_club_manager.py (the backend tests, on the copy),
                        test_drift.py
  frontend/             MyClubs.jsx, ManagedClub.jsx, BuyParts.jsx;
                        App.jsx imports MyClubs
    tests/              drift.test.js
```

Its engine (plans, codes, prices, entities, purchases, addons, domains,
domain_buy, visits) and club creation (`clubs.py`) are in
[`common/backend`](../common/README.md), made in Platform Admin's step 3.
Shared frontend pieces it added to `common/frontend`: `EntityManagers.jsx`,
`entities.js`, `UsagePanels.jsx` (whole) and `domain.jsx` (`DomainOwner`,
from ManagedClub.jsx; Club Info uses it too).

## Checklist

Nothing below moves or deletes existing code until step 6.

1. **Inventory** (done 2027-01-01)
   - [x] Its routes: `GET /plans`, `GET/POST /purchases`, `GET
         /purchases/{id}`, `POST .../clubs`, `.../code`, `.../pay`, `GET
         /manager/clubs/{id}`, `POST .../domain/search`, `PUT .../website`,
         `POST/DELETE /entities/{id}/managers`, `POST /sites`: 13.
         Not moved: `POST /stripe/webhook` (Payment Processing), the daily
         `subscriptions_daily` job (it runs renewals, stops and deletions for
         every club), `GET /sites` (Home) and the Club Info routes.
   - [x] `common/tools/callgraph.py` takes a pattern now, and `--ignore`
         for routes another Lambda serves: `python3 common/tools/callgraph.py
         backend/functions/sites '^GET /plans$|^[A-Z]+ /purchases|^[A-Z]+
         /manager/|^[A-Z]+ /entities/|^POST /sites$' --ignore ' /platform'
         handler manager`. Club Manager's own: 18 handler functions (the 13
         routes, `_club_manager`, `_entity_manager`, `_check_new_club`,
         `_clubs_created_by`, `_create_club`) and 14 of manager.py's 16;
         shared: `_new_club` and the engine, already in `common/backend`.
2. **Copy the frontend** (done 2027-01-01)
   - [x] `MyClubs.jsx`, `ManagedClub.jsx`, `BuyParts.jsx` copied into
         `club-manager/frontend/` (only import paths changed; ManagedClub
         without `DomainOwner`, which it imports from `common/frontend`).
   - [x] `common/frontend`: `EntityManagers.jsx`, `entities.js`,
         `UsagePanels.jsx`, `domain.jsx` (used by My Clubs, Home, Club Info
         and Platform).
   - [x] Drift tests: `club-manager/frontend/tests/drift.test.js` (4) and 4
         more in `common/frontend/tests/drift.test.js`; each shown to fail
         on a one-character change on either side. 39 component tests.
   - [x] ESLint clean; a throwaway build of the copies: all bundled, one
         React, no original.
3. **Shared backend** (nothing new)
   - [x] The engine and club creation were split into `common/backend` in
         Platform Admin's step 3, whole modules less the Platform Admin only
         functions; Club Manager's routes reach none of those.
4. **Copy the backend** (done 2027-01-01)
   - [x] `club-manager/backend/handler.py`: the 13 routes, 5 helpers and
         `SLUG_RE`, `RESERVED_SLUGS`, `MAX_CLUBS_PER_ACCOUNT`, word for
         word; `_new_club` from `common/backend/clubs.py`; `api` as the sites
         Lambda's (`platform_emails=True`).
   - [x] `manager.py`: all but `limits_daily` and `_amount`.
   - [x] `tests/test_club_manager.py`: the existing classes (HandlerTest,
         ClubManagerWorkflow, PlatformAdminWorkflow, PurchasesTest,
         PlansTest, ApprovalTest, CodesTest, OptionsTest, ManagerTest,
         PlanLimitsTest and the Club Manager registration test) with their
         13 routes sent to the copy (nearly every test makes its club with
         `POST /sites`); each class must reach the copy and every route must
         be called. The copy shares the sites handler's `common` in tests
         (`load_handler(..., reuse=...)`), so errors and patches are the same.
   - [x] `POST /manager/clubs/{site_id}/domain/search` had no test: added
         `test_domain_search_for_club_managers` to `test_manager.py`.
   - [x] `tests/test_drift.py`: each definition matches the sites Lambda's,
         manager.py lacks only the daily job's two, the same 13 routes.
         Shown to fail on a one-character change on either side.
5. **Switch over** (done and deployed 2027-01-01)
   - [x] Frontend: `App.jsx` imports `club-manager/frontend/MyClubs.jsx`;
         `ClubInfo.jsx`, `Dashboard.jsx` and Platform Admin's
         `Management.jsx` import the shared pieces from `common/frontend`.
         The bundle holds the copies and none of the originals.
   - [x] Backend: `infra/lambda.tf` `club_manager = local.sites_function`
         (the sites Lambda's env and IAM), packed from
         `club-manager/backend` and `common/backend`; `infra/api.tf` sends
         the 13 routes to it; `test_routes.py` `MOVED_FROM` lists it.
   - [x] Checks 2027-01-01: Ruff clean; Biome warnings only (the copies
         have the originals' 7); tests: backend 502, common 3,
         platform-admin 56, club-manager 231, frontend unit 102, component
         frontend 39, all pass.
   - [x] Deployed 2027-01-01 (8 added, 16 changed, 3 destroyed):
         `site-builder-club_manager` active with Stripe; API Gateway sends
         the 13 routes to it; `GET /plans` 200, the rest 401 signed out, the
         webhook still on sites (400 unsigned); the app serves the new build.
   - [x] Browser tests after the deploy: 84 passed, 1 skipped (Visitor 01,
         as always), none failed, including `club-manager.spec.js` and
         `stripe.spec.js` (buying a club on Stripe's page, through the
         club_manager Lambda; its refund and webhook through platform and
         sites).
   - Revert: `git revert` the switch-over, or in `api.tf` set the 13 routes
     back to `"sites"` and the four imports back to `frontend/src/components`.
6. **Remove the old code** (only after 5 has been live a while)
   - [ ] Frontend: delete `frontend/src/components/MyClubs.jsx`,
         `ManagedClub.jsx`, `BuyParts.jsx`, `EntityManagers.jsx`,
         `entities.js`, `UsagePanels.jsx`; then
         `club-manager/frontend/tests/drift.test.js`, the COPY lines, and
         those entries in `common/frontend/tests/drift.test.js`.
   - [ ] Backend: from the sites Lambda delete the 13 routes, their 5
         helpers, and manager.py but `limits_daily` and `_amount` (moved
         into the sites Lambda's own module); then `club_manager` in
         `MOVED_FROM`, `tests/test_drift.py`, and the router in
         `test_club_manager.py`.
   - [ ] Not this step: the sites Lambda keeps its own engine until Payment
         Processing (the webhook) and the daily job use `common/backend`.
   - [ ] Narrow the `club_manager` Lambda's IAM to what its routes need.
   - [ ] Update docs/architecture.md, frontend/CLAUDE.md and this status.
