---
name: team-checks
description: Run only the Team Manager tests, Ruff checks or Biome checks explicitly requested by the user.
---

# Team Manager checks

Use the current request to select checks. If the user names no check,
ask which one to run. A request for tests never includes Ruff or Biome.
Each linter requires its own explicit request. A previous request grants
no permission for a later task.

Run from the repository root. Respect any narrower file or suite scope.

- Backend tests including renderer parity — `.venv/bin/python -m unittest discover backend/tests`
- Frontend unit tests — `(cd frontend && node --test scripts/*.test.js)`
- Component tests (the refactor's copies, e.g. `platform-admin/`) — `node --test */frontend/tests/*.test.js team-manager/tests/*.test.js`;
  part of "frontend unit tests" and of any general test request
- Component backend tests (the refactor's copies) — `for d in common/backend platform-admin/backend club-manager/backend team-manager; do .venv/bin/python -m unittest discover -s $d/tests || break; done`;
  part of "backend tests" and of any general test request
- Ruff — `.venv/bin/ruff check backend common platform-admin club-manager team-manager`
- Biome — `(cd frontend && npm run lint:biome)`, then the component folders:
  `for d in common platform-admin club-manager team-manager; do (cd $d && ../frontend/node_modules/.bin/biome lint .); done`

For general test requests, use relevant local suites. Browser tests use
the deployed API and change data. Run them only when specifically requested,
following `frontend/e2e/README.md`. Inspect wrappers for unrequested checks.
Report what ran and any failures. Do not apply automatic fixes unless requested.
