# Club Manager

**Status: waiting** (after Platform Admin; TODO.md). Inventory only: the
checklist is filled in when this component becomes active.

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

## Checklist (when active)

- [ ] Decide the shared-module split with Platform Admin (plans, codes,
      prices, entities, purchases) and Payment Processing (Stripe).
- [ ] Then the copy / test / switch / remove steps as in
      [Platform Admin](../platform-admin/architecture.md#checklist).
