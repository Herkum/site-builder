# AWS, deploying, and local dev

## AWS access

- `infra/variables.tf` defaults to the `basketball-website` SSO profile
  and `us-west-2`. Every resource is prefixed `site-builder-`, so it sits
  beside basketball-website in the same account without collisions.
  Override `aws_profile` for a different account.
- `aws sso login --profile basketball-website` when the session expires.
- Optional `infra/terraform.tfvars` (gitignored): `google_client_id` /
  `google_client_secret` to add "Sign in with Google". Without them the
  Hosted UI offers email + password sign-up. After setting them, register
  the `google_idp_redirect_uri_to_register_in_google_console` output on
  the Google OAuth client.

## Deploying

The editor has a build step, so build before planning:

```
cd frontend && npm install && npm run build
cd ../infra
terraform init        # first time only
terraform plan -out=tfplan
terraform apply tfplan
```

A precondition fails the plan if `frontend/dist` is missing. Applying
uploads the build, renders `config.js` from `frontend/config.js.tpl` with
the real Cognito/API values, and invalidates the editor's `index.html` and
`config.js` (assets under `assets/` are fingerprinted and cached forever).
Outputs: `app_url` (the editor), `sites_url` (published sites), and
`api_base_url`.

Published sites need no deploy: the publish Lambda writes them. Changes to
`shared/site.css` go out on the next apply and affect every live site.

## Local frontend dev

```
cd frontend && npm run dev     # http://127.0.0.1:5173
```

Runs against the **real deployed** Cognito/API/DynamoDB. Needs
`frontend/public/config.js` (gitignored, and excluded from the S3 upload
so it can never overwrite the deployed one). Create it from the deployed
copy (`curl <app_url>/config.js`) with `redirectUri` and `logoutUri` both
set to `http://127.0.0.1:5173/`.

`http://127.0.0.1:5173` is allowed in the Cognito callback/logout URLs,
the API CORS config, and the sites bucket's upload CORS (all from
`local.local_dev_origin` in `infra/main.tf`). The port is pinned with
`--strictPort` so it can't silently drift.

### Impersonation (local dev only)

Signed in as a developer listed in `frontend/.env.local` (gitignored):

```
DEV_IMPERSONATORS=you@example.com      # comma-separated; unset = off
DEV_AWS_PROFILE=basketball-website     # optional
```

the Home page shows **Switch account**: a drop-down of the accounts in
the user pool, each with its roles per club (from Staff and the Family
index; a Player listed there may still need a parent's approval) (its
last option, "New @example.com test account…",
creates a test persona, with no email sent), and the app reloads as that person, with a "Viewing as …
Switch back" bar on every screen. The API sees genuine Cognito tokens for
that account, so what you see is exactly what they see.

It's the Vite dev server (`frontend/dev/impersonation.js`, `apply:
"serve"`, so never in the build) calling Cognito's custom auth flow with
your **local AWS login**: the flow's one challenge is a secret in SSM
(`/site-builder/impersonation-secret`, `infra/cognito.tf`), checked by
the `impersonate` trigger Lambda, one try only. Nobody's password
changes. The dev endpoints accept only requests from the dev origin,
carrying a verified id token of a listed impersonator. Restart `npm run
dev` after changing `.env.local`.

Actions taken while impersonating are recorded as that person, including
player file downloads in FileLog; the dev server's console logs each
switch.

## Tests

```
python3 -m unittest discover backend/tests
```

Handler tests use in-memory fakes for DynamoDB/S3 (no boto3 or AWS
needed); the renderer parity test needs `node`. There's no local Lambda
runtime: `aws lambda invoke --profile basketball-website --function-name
site-builder-<name> ...` tests a deployed function directly.
