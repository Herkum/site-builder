# Browser tests of the role workflows

One spec per role page in `docs/workflows/` (`e2e/roles/<role>.spec.js`),
in your installed Chrome against the **live editor at
https://team-manager.us** (and its API). The local dev server (`npm run
dev`, started for you) only signs the test people in.
`E2E_BASE_URL=http://127.0.0.1:5173 npm run e2e` tests the local editor
instead (same API). The Platform Admin spec checks the sign-in at
`/admin/login` and that `www.` and the old CloudFront address redirect. Test names start with the step they cover;
planned steps are listed as skipped (`fixme`, "planned: …").

## Running

```
cd frontend
npm run e2e:login     # once an hour: sign in as yourself (DEV_IMPERSONATORS)
npm run e2e           # starts npm run dev if it isn't running
npx playwright show-report
```

Needs Local dev set up (frontend/CLAUDE.md): `public/config.js`, and
`.env.local` with your email in `DEV_IMPERSONATORS` plus an AWS login
(`aws sso login --profile basketball-website`).

## How it signs in

`e2e:login` saves your own sign-in to `e2e/.auth/` (gitignored). The tests
then switch to fixed `@example.com` people, one per role (`PEOPLE` in
`support.js`), through the dev server's impersonation endpoint
(`dev/impersonation.js`), which makes their accounts on first use.

## What it changes in the deployed app

- **A throwaway club per run** (`e2e-<time>`), built through the API by
  `global-setup.js` (staff, teams, players, families, a program, a store
  item, a bill) and **deleted** by `global-teardown.js`. A crashed run's club
  is removed at the start of the next. `E2E_KEEP=1` keeps it.
- **About a dozen invite emails a run** go to the test inbox
  (`email_test_to`).
- The Supporter spec pays a **test donation** with the mock provider (no
  money moves); it goes with the club.
- Up to 15 test accounts in the Cognito pool, made once and reused.
