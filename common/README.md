# Common: code shared by the components

The refactor (TODO.md) splits Team Manager into five components, each in
its own folder. Code that more than one of them uses lives here, once, so
no component keeps its own version of a shared rule. Whole screens stay in
their component; only pieces are shared.

## Rules

- **Copy first.** Each piece is a copy of existing code. Its first lines
  say where the original is. Until the original is deleted (a component's
  last step), change both; the drift tests fail when they differ.
- **Who runs what** (2027-01-01): the app uses the frontend pieces (the
  originals in `components/platform/` are no longer bundled) and the
  `platform` Lambda packs `backend/`; the sites Lambda still runs its own
  originals (`backend/functions/sites/`) for the rest: the `platform` and
  `club_manager` Lambdas pack `backend/`; the sites Lambda (the webhook, the
  daily jobs, Club Info) switches with Payment Processing.
- **Components import from here**, never from each other.
- **Pieces here may import the editor's base** (`frontend/src/common.js`,
  `frontend/src/components/ui.js`) until that moves too.
- Every piece has a test: rules in `frontend/tests/pieces.test.js`, React
  pieces through the drift check and the build.

## Frontend (`frontend/`)

| File | What | Original (kept until Platform Admin's step 6) | Used by |
| --- | --- | --- | --- |
| `dates.js` | `day`, `moment` | `components/platform/platform.js` | Platform Admin; My Clubs has the same as `when` (ManagedClub.jsx) |
| `names.js` | `sameName` (the backend's `common.same_name`) | `components/platform/platform.js` | Platform Admin |
| `purchases.js` | `purchaseWhat` | `components/platform/platform.js` | Platform Admin; My Clubs words it its own way (`boughtText`) |
| `confirm.jsx` | `ReasonModal`, `TypeName` | `components/platform/Shared.jsx` | Platform Admin |
| `plans.jsx` | `PlanTags` | `components/platform/Shared.jsx` | Platform Admin, My Clubs |

From Club Manager (2027-01-01; originals kept until its step 6), whole files
but `domain.jsx`:

| File | What | Original | Used by |
| --- | --- | --- | --- |
| `EntityManagers.jsx` | `EntityManagers`, `EntityPicker` | `components/EntityManagers.jsx` | My Clubs, Home (register a club), Platform |
| `entities.js` | `entityReady`, `entityBody`, `firstEntity` | `components/entities.js` | My Clubs, Home |
| `UsagePanels.jsx` | `WebsiteVisits`, `AlbumSpace` | `components/UsagePanels.jsx` | My Clubs, Club Info, Platform |
| `domain.jsx` | `DomainOwner` | `components/ManagedClub.jsx` | My Clubs, Club Info |

My Clubs keeps its own `when` and `boughtText` (not `moment`, `purchaseWhat`):
the switch-over changed no behavior; merging them is a later cleanup.

## Backend (`backend/`)

The purchase engine (decided 2027-01-01: module by module): what Platform
Admin and buying both run. Approving, marking paid and refunding finish a
purchase as a card payment does: make the club, extend its year, apply
add-ons, register a bought domain, place it in its organization.

| File | Copy of `backend/functions/sites/` | Left out (Platform Admin only) |
| --- | --- | --- |
| `plans.py` | `plans.py` | create, update, delete, reorder, overview, ids, `_clean`, `_sales` (and `import uuid`) |
| `codes.py` | `codes.py` | create, update, overview, state, `_clean`, `_rows`, `_view`, `_whole` |
| `prices.py` | `prices.py` | save, `_cents`, `_part` |
| `entities.py` | `entities.py` | update, delete, ensure_all |
| `purchases.py` | `purchases.py` | approve, decline, paid_offline, grant, platform_overview, club_history, `_reason`, `_scan_purchases`, `_waiting`, `_year_still_payable` |
| `addons.py` | `addons.py` | ids, overview |
| `domains.py`, `domain_buy.py`, `visits.py` | the same | nothing |
| `clubs.py` | an extract of `handler.py`: `_new_club`, `_club_template`, `_block`, `_clean_theme`, `THEME_KEYS`, `THEME_TEXT_LIMITS` | (only these definitions) |

- Imports stay bare (`import plans`, `import common`): a Lambda's zip is
  flat, and these go in beside `backend/common/*.py` (common.py,
  payments.py). The `platform` Lambda packs them (`infra/lambda.tf`
  `function_sources`); the sites Lambda doesn't yet.
- Club creation is `clubs.py` (decided 2027-01-01), shared by the sites
  handler (Register a new club, buying) and Platform Admin (approve, paid by
  check or cash). `purchases` still takes it as the `new_club` parameter, as
  the original does; at the switch-over the handlers pass `clubs._new_club`.
  The handler's `_club_changes` (Website Style saves) also uses
  `_clean_theme`: it imports it from here then.
- `tests/test_drift.py` checks each copy against its original, less what's
  left out, and each of `clubs.py`'s definitions against the handler's.

## Tools

`tools/callgraph.py`: which functions of a Lambda a component's routes and
jobs reach (a regular expression over "GET /plans" or "job <name>"), the
others reach, or both; `--ignore` leaves out routes another Lambda serves.
Both = shared, a candidate for `backend/`. Each component's inventory starts
from it (the commands are in its architecture.md).

`tools/copy_component.py MANIFEST PART copy|switch`: for a component whose
Lambdas and screens move whole (Team Manager, `team-manager/copies.json`).
`copy` writes each listed frontend file and Lambda folder into the part's
folder under a two-line COPY header, word for word but for relative import
paths; `switch` points every other frontend file's imports at the copies
(originals untouched). Both fail on an import that doesn't resolve.

## Checks (from the repo root)

```sh
node --test */frontend/tests/*.test.js                  # in team-checks' frontend unit tests
.venv/bin/python -m unittest discover -s common/backend/tests  # in team-checks' backend tests
(cd common && ../frontend/node_modules/.bin/eslint .)
(cd common && ../frontend/node_modules/.bin/biome lint .)   # Biome (biome.json extends the editor's)
.venv/bin/ruff check backend common platform-admin club-manager team-manager  # Ruff (ruff.toml at the root)
```

React comes from `frontend/node_modules` (`resolve.dedupe` in
`frontend/vite.config.js`).
