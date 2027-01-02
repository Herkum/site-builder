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

- Club prices are **plans** in Platform › Bundles (the ClubPlans table), not
  Terraform (`club_yearly_price` was removed 2026-12-28; delete it from
  terraform.tfvars if it's there). With a plan on sale, new clubs are
  bought and Club Managers pay each year; none = free to create. While
  `payment_provider` is `mock`, a test card "buys" a club and no money moves.
- **Stripe for buying clubs** (`club_payment_provider = "stripe"`):
  apply once to make the `stripe-keys` parameter and the webhook route; in
  the Stripe Dashboard add a webhook endpoint at the `stripe_webhook_url`
  output with `checkout.session.completed`, `.async_payment_succeeded`,
  `.async_payment_failed`, `.expired` and `charge.refund.updated`; run
  `backend/scripts/set_stripe_keys.py --apply` (secret key and the endpoint's
  signing secret, typed at prompts); then set the variable and apply. With
  no keys stored, club buying is off (the provider isn't ready).
- `platform_admins` (terraform.tfvars, list of emails): who approves new
  clubs and takes sites down at `#/platform`. Unset = new clubs publish
  without approval. `max_clubs_per_account` (default 3).

## Sign in with Google, Microsoft or Amazon

Cognito handles email and password sign-in. The editor connects directly
to each enabled social provider. See [Signing in](architecture.md#signing-in)
for the authentication flow.

1. Store provider credentials in the encrypted Parameter Store parameter
   `/site-builder/signin-providers`. Terraform creates the parameter and
   ignores subsequent value changes. Use `backend/scripts/set_signin_keys.py`
   with the arguments below. It previews changes unless you add `--apply`.
2. Set the corresponding client ID in `infra/terraform.tfvars`. Keep client
   secrets out of Terraform and Git.
3. Apply the Terraform changes. Enabling a provider switches protected
   routes to the `authorizer` Lambda. Running Lambda instances cache
   credentials until they restart.

All three need the same redirect address: the `signin_redirect_uri` output
(the app's own address, with the `/` at the end).

| | Where to register | Settings | tfvars |
| --- | --- | --- | --- |
| Google | Google Cloud Console: OAuth client, Web application | Authorized redirect URI. Publish the consent screen, or only its test users get in | `google_client_id` (secret: `set_signin_keys.py google --file …`) |
| Microsoft | Azure, Entra ID, App registrations | Accounts: "any organizational directory and personal Microsoft accounts". Redirect URI as **Web**. A client secret: it expires, note the date. Token configuration, optional claims on the **ID** token: `email` and `xms_edov` (if it isn't in the list, add it to `optionalClaims.idToken` in the Manifest) | `microsoft_client_id` (secret: `set_signin_keys.py microsoft --client-id …`) |
| Amazon | developer.amazon.com, Login with Amazon: security profile | Allowed Return URLs, under Web Settings | `amazon_client_id` (secret: `set_signin_keys.py amazon --client-id …`) |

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
the marketing homepage at `/`, the shared login at `/login` and Platform
Admin sign-in at `/admin` (output `platform_admin_login_url`). The previous
`/admin/login` path still opens the Platform Admin screen. Everything that used the app's address
follows `local.app_origin`: Cognito callbacks, API and upload CORS,
`APP_ORIGIN` in emails and site "Sign in" links, `config.js`.

Published pages keep links to the old address until they're republished or
refreshed; the redirect covers them. Sign-in providers (none set yet) need
`signin_redirect_uri`'s new value.

## Club website addresses (sites_domain)

Terraform provisions shared infrastructure. **Adding a customer domain
does not require a Terraform change or apply.** The sites Lambda manages
each domain through AWS APIs. Admins start in **Club Info › Web address**.

### Default club addresses

With `sites_domain = "team-manager.us"`, clubs use
`https://<slug>.team-manager.us/`. Explicit DNS records for the editor
and `www` take precedence over the wildcard. If `sites_domain` is empty,
clubs use the sites distribution's CloudFront address with a `/<slug>/` path.

`infra/sites_dns.tf` configures the wildcard certificate, DNS record and
distribution alias. Set `sites_zone` if the domain is a subdomain of an
existing Route 53 zone. The CloudFront function maps each subdomain to
its S3 folder and redirects old CloudFront links. Existing `/<slug>/` links
still work. The hourly refresh detects address changes and updates published
pages. `RESERVED_SLUGS` protects names such as `www`, `mail` and `app`.

### Custom domains

`infra/club_domains.tf` provisions a shared multi-tenant CloudFront
distribution through CloudFormation. The sites Lambda enforces the plan's
`own_domain` setting. A club without a plan can connect an existing domain
but cannot register a new one.

| Plan setting | Connect an existing domain | Register a new domain |
| --- | --- | --- |
| Empty | No | No |
| `connect` | Yes | No |
| `register` | No | Yes |
| `either` | Yes | Yes |

**Connecting an existing domain**

1. The Admin enters a hostname such as `www.yourclub.org`.
2. [domains.py](../backend/functions/sites/domains.py) reserves the name
   in Slugs, creates a tenant for the club's S3 folder and requests a
   managed certificate. The cache key includes `x-club-host`.
3. The customer adds the displayed CNAME at their DNS provider. For an
   apex domain, use a provider that supports an appropriate alias record.

**Registering a new domain**

1. The Admin selects **Get a new domain** and chooses an available name. The
   club's organization owns it, with Club Info's email (the registrar's
   confirmation goes there), phone and address, and the Admin as contact person. [domain_buy.py](../backend/functions/sites/domain_buy.py)
   supports `.com`, `.org` and `.net`. At purchase, both registration and
   renewal prices must be at most $30 per year.
2. Route 53 Domains registers the name for one year with automatic renewal.
   The platform's AWS account pays the fee. The club is the registrant.
   The editor instructs the owner to confirm the registrar's email within
   15 days.
3. The status remains `registering` until Route 53 reports success. The
   Lambda then creates a tenant for the apex and `www`, saves `pending`,
   and writes A and AAAA aliases for the apex and a CNAME for `www`.

**Activation and removal**

**Check now** and the daily `subscriptions_daily` job advance registration
and check pending domains. The app marks the domain `live` when CloudFront
has issued the certificate, activated all names and deployed the tenant.
It emails the Admins and uses the custom address for site links. The
default address continues to work.

If a newly registered domain stays pending, inspect the hosted zone and
the sites Lambda logs. `advance` saves `pending` before writing DNS records.
If that write fails, subsequent checks inspect CloudFront without retrying
the DNS update. Missing records require manual recovery.

Removing a domain disables its tenant. The daily job deletes the tenant
after CloudFront finishes disabling it. Removing a registered domain from
a site preserves its registration in `registered_domains`. A transfer
requires a Route 53 authorization code. When deleting a club, the app
attempts to disable auto-renewal for its attached registered domain.

The proposed [shared addresses for schools and organizations](future-modules.md#shared-addresses-for-schools-and-organizations)
would group several clubs under one subdomain.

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

Agents must follow the [verification policy](../CLAUDE.md#verification).
Run tests, Ruff and Biome only through `$team-checks` on explicit request.
Each command below is independent and starts at the repository root.

```sh
(cd frontend && npm run lint)       # ESLint
(cd frontend && npm run lint:css)   # Stylelint
```

The following commands are available on explicit request.

```sh
.venv/bin/python -m unittest discover backend/tests
.venv/bin/ruff check backend common platform-admin club-manager team-manager
(cd frontend && npm run lint:biome)
for d in common platform-admin club-manager team-manager; do (cd $d && ../frontend/node_modules/.bin/biome lint .); done
```

Ruff checks E, F, W, B (bugbear), UP, C4, SIM, PERF, RET and S (security);
no rule that needs Python 3.10+ (`UP017`, `B905`), since the tests also run
on the local 3.9. Size limits: `C901` complexity 15 and `PLR0915` 50
statements per function (not in tests, scripts or `renderer.py`); Ruff has no
warning level, so a function over them fails the check. Ruff and Biome also cover the refactor's component folders (`common/`,
`platform-admin/`, `club-manager/`, `team-manager/`): Ruff from `ruff.toml`, Biome from each folder's
`biome.json`, which extends `frontend/biome.json` (its `src/` rules apply to the
folder's `frontend/`; `noUnresolvedImports` is off there, since React comes from
`frontend/node_modules` through Vite's `resolve.dedupe`). Biome's match:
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
