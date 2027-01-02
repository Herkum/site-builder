# Browser tests of the role workflows

The [Playwright configuration](../playwright.config.js) runs the
[role workflows](../../docs/workflows/README.md) in Chrome. By default,
tests use the [live editor](https://team-manager.us) and its deployed API.
**Using the local editor still changes data in the deployed environment.**

## Running the tests

Follow [Local dev](../CLAUDE.md#local-dev) to set up `public/config.js` and
add your email to `DEV_IMPERSONATORS` in `frontend/.env.local`. Sign in
to AWS with `aws sso login --profile basketball-website`.

Start the development server in one terminal. The login helper needs it
running before it opens Chrome.

```sh
cd frontend
npm run dev
```

In another terminal, sign in with your own account. Repeat the login
when the test session expires.

```sh
cd frontend
npm run e2e:login
npm run e2e
npx playwright show-report
```

To test the local editor, use `E2E_BASE_URL=http://127.0.0.1:5173 npm run e2e`
in place of `npm run e2e`. The Platform Admin tests also check sign-in
at `/admin` and redirects from the previous editor addresses.

## How it signs in

`e2e:login` saves your own sign-in to `e2e/.auth/` (gitignored). The tests
then switch to fixed `@example.com` people, one per role (`PEOPLE` in
`support.js`), through the dev server's impersonation endpoint
(`dev/impersonation.js`), which makes their accounts on first use.

## What it changes in the deployed app

- **A free set-up per run** for `e2e-admin@example.com`, given with your own
  sign-in (`POST /platform/grants`; you must be a Platform Admin), since only
  Platform Admins and people given one make clubs while bundles are on sale.
  An unused one from a crashed run is reused. The club goes in the
  organization "E2E Hoops LLC", kept between runs.
- **A throwaway club per run** (`e2e-<time>`), built through the API by
  `global-setup.js` (staff, teams, players, families, a program, a store
  item, a bill) and **deleted** by `global-teardown.js`. A crashed run's club
  is removed at the start of the next. `E2E_KEEP=1` keeps it.
- **About a dozen invite emails a run** (and the free set-up's) go to the test inbox
  (`email_test_to`).
- The Supporter spec pays a **test donation** with the mock provider (no
  money moves); it goes with the club.
- **Buying through Stripe** (`stripe.spec.js`, only while club buying is on
  Stripe **test mode**; otherwise skipped): `e2e-buyer@example.com` buys a
  club (`e2e-buy-<time>`, organization "E2E Buyer LLC", kept), which you
  approve with your sign-in, and pays on Stripe's page with the 4242 test
  card; you then refund it through Stripe and the club is deleted. One
  payment a run: Stripe shows automated browsers a CAPTCHA when they pay
  again soon after (a rerun minutes later can hit it too). The purchase and
  refund stay, in ClubPurchases and the Stripe sandbox; the buyer's emails
  (approved, receipt, refund) go to the test inbox.
- Up to 16 test accounts in the Cognito pool, made once and reused.
