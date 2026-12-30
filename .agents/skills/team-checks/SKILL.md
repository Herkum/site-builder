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
- Ruff — `.venv/bin/ruff check backend`
- Biome — `(cd frontend && npm run lint:biome)`

For general test requests, use relevant local suites. Browser tests use
the deployed API and change data. Run them only when specifically requested,
following `frontend/e2e/README.md`. Inspect wrappers for unrequested checks.
Report what ran and any failures. Do not apply automatic fixes unless requested.
