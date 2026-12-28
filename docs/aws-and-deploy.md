# AWS, deploying, and tests

## AWS access

- `infra/variables.tf` defaults to the `basketball-website` SSO profile and
  `us-west-2`; every resource is prefixed `site-builder-`. Override
  `aws_profile` for another account.
- `aws sso login --profile basketball-website` when the session expires.
- Optional `infra/terraform.tfvars` (gitignored): sign-in providers (below).
  `email_test_to` sends every email to that one
  address (test mode, `infra/email.tf`); AWS emails it a confirmation link
  on the first apply, and nothing arrives until it's clicked.

- `club_yearly_price` (terraform.tfvars, dollars, e.g. `500`): new clubs are
  bought, and Club Managers pay each year. Unset = free to create. While
  `payment_provider` is `mock`, a test card "buys" a club and no money moves.
- `platform_admins` (terraform.tfvars, list of emails): who approves new
  clubs and takes sites down at `#/platform`. Unset = new clubs publish
  without approval. `max_clubs_per_account` (default 3).

## Sign in with Google, Microsoft or Amazon

Straight with each, not through Cognito, which keeps email + password
(docs/architecture.md, "Signing in"). Each is off until both of its values
are in `infra/terraform.tfvars`. Deploy this code once with none set, then
add them and `terraform apply` again: that switches every API route from API
Gateway's Cognito check to our `authorizer` Lambda.

All three need the same redirect address: the `signin_redirect_uri` output
(the app's own address, with the `/` at the end).

| | Where to register | Settings | tfvars |
| --- | --- | --- | --- |
| Google | Google Cloud Console: OAuth client, Web application | Authorized redirect URI. Publish the consent screen, or only its test users get in | `google_client_id`, `google_client_secret` |
| Microsoft | Azure, Entra ID, App registrations | Accounts: "any organizational directory and personal Microsoft accounts". Redirect URI as **Web**. A client secret: it expires, note the date. Token configuration, optional claims on the **ID** token: `email` and `xms_edov` (if it isn't in the list, add it to `optionalClaims.idToken` in the Manifest) | `microsoft_client_id`, `microsoft_client_secret` |
| Amazon | developer.amazon.com, Login with Amazon: security profile | Allowed Return URLs, under Web Settings | `amazon_client_id`, `amazon_client_secret` |

When one fails, the `signin` Lambda's log has the provider's own reason.

Local dev has no such buttons: sign in with email (switching accounts needs
that anyway).

## Terraform state in S3 (prepared, not migrated)

State is still the local `infra/terraform.tfstate`. To move it (once,
when nobody else is applying):

```
cd infra/state-bootstrap && terraform init && terraform apply   # bucket + lock table
cd .. && cp backend.tf.example backend.tf                       # fill in the bucket name
terraform init -migrate-state                                   # copies local state to S3
```

Keep the local file until a `terraform plan` on the new backend shows no
changes.

## The editor's domain (team-manager.us)

`app_domain` (variables.tf, default `team-manager.us`; "" = the CloudFront
address) is a Route 53 zone in this account, made when the domain was
registered. `infra/dns.tf` reads it, makes a us-east-1 certificate for it
and `www.` (validated by DNS records there), and points both at the app
distribution. Its viewer-request function (`app_paths`, s3_app.tf) answers
301 from `www.` and the old `*.cloudfront.net` address to the domain (the
browser keeps `#/...`, so old bookmarks and emailed links work) and serves
the app at **`/admin/login`**, the Platform Admin sign-in (output
`platform_admin_login_url`). Everything that used the app's address
follows `local.app_origin`: Cognito callbacks, API and upload CORS,
`APP_ORIGIN` in emails and site "Sign in" links, `config.js`.

Published pages keep links to the old address until they're republished or
refreshed; the redirect covers them. Sign-in providers (none set yet) need
`signin_redirect_uri`'s new value.

## Deploying

Build first: `npm run build` makes `frontend/dist` and the minified
`infra/build/site.css` (preconditions fail the plan without them, or when
`shared/site.css` changed since):

```
cd frontend && npm install && npm run build
cd ../infra
terraform init        # first time only
terraform plan -out=tfplan
terraform apply tfplan
```

Apply uploads the build, renders `config.js` from `frontend/config.js.tpl`,
and invalidates `index.html` and `config.js` (`assets/` are fingerprinted).
Outputs: `app_url`, `sites_url`, `api_base_url`. Published sites need no
deploy, but `shared/site.css` changes reach every live site on apply.

## Tests and lint

```
python3 -m unittest discover backend/tests
.venv/bin/ruff check backend          # ruff.toml; pip install ruff
cd frontend && npm run lint           # eslint.config.js
cd frontend && npm run lint:biome     # biome.json (lint only; warnings are the existing backlog)
cd frontend && npm run lint:css       # stylelint.config.mjs (both CSS files)
```

Ruff checks E, F, W, B (bugbear), UP, C4, SIM, PERF, RET and S (security);
no rule that needs Python 3.10+ (`UP017`, `B905`), since the tests also run
on the local 3.9. Size limits: `C901` complexity 15 and `PLR0915` 50
statements per function (not in tests, scripts or `renderer.py`); Ruff has no
warning level, so a function over them fails the check. Biome's match:
cognitive complexity 25 and 100 lines per function in `src/` and `dev/`
(not `render.js`), as warnings. Biome turns on every rule in complexity, correctness,
performance, security, suspicious and style as warnings, minus (in
`overrides`) pure preferences and rules for other frameworks (Solid, Qwik,
React Native, Next.js). From the experimental `nursery` group only
`noFloatingPromises`, `noMixedReturns` and `useSetHas`; a promise left
running on purpose (it catches its own errors) is marked `void`, so
`noVoid` is off. `noFloatingPromises` makes Biome infer types across files,
which some other rules use too.

Handler tests use in-memory fakes (no boto3 or AWS); the parity test needs
`node`. To test a deployed function: `aws lambda invoke --profile
basketball-website --function-name site-builder-<name> ...`.
