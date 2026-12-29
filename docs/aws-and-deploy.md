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

- Club prices are **plans** in Platform › Plans (the ClubPlans table), not
  Terraform (`club_yearly_price` was removed 2026-12-28; delete it from
  terraform.tfvars if it's there). With a plan on sale, new clubs are
  bought and Club Managers pay each year; none = free to create. While
  `payment_provider` is `mock`, a test card "buys" a club and no money moves.
- `platform_admins` (terraform.tfvars, list of emails): who approves new
  clubs and takes sites down at `#/platform`. Unset = new clubs publish
  without approval. `max_clubs_per_account` (default 3).

## Sign in with Google, Microsoft or Amazon

Straight with each, not through Cognito, which keeps email + password
(docs/architecture.md, "Signing in"). Each is off until its client ID is in
`infra/terraform.tfvars`. **Secrets never go in Terraform** (since
2026-12-28): they're in the encrypted Parameter Store parameter
`/site-builder/signin-providers`, which Terraform makes and never writes
(`ignore_changes`); `backend/scripts/set_signin_keys.py` puts them in (dry run
unless `--apply`; Google reads its downloaded `client_secret_*.json`, which
.gitignore keeps out of Git; never printed). Keys first, then the client ID
and `terraform apply`: that switches every API route from API Gateway's
Cognito check to our `authorizer` Lambda. Running Lambdas keep keys they've
read until they restart.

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
the app at **`/admin/login`**, the Platform Admin sign-in (output
`platform_admin_login_url`). Everything that used the app's address
follows `local.app_origin`: Cognito callbacks, API and upload CORS,
`APP_ORIGIN` in emails and site "Sign in" links, `config.js`.

Published pages keep links to the old address until they're republished or
refreshed; the redirect covers them. Sign-in providers (none set yet) need
`signin_redirect_uri`'s new value.

## Club website addresses (sites_domain)

Off until `sites_domain` is set in terraform.tfvars (a Route 53 zone in this
account; `sites_zone` when it's a subdomain of one). Then every club is at
`https://<slug>.<sites_domain>/` (`infra/sites_dns.tf`: a `*.` certificate
and DNS record, the sites distribution's alias): pages stay in the bucket's
`<slug>/` folder, the sites function maps the subdomain to it, and old
`<cloudfront>/<slug>/...` links redirect there (301). Published pages link
from `/` (`common.site_base_path`); the fingerprint includes the address,
so the hourly check re-renders every live site after the apply. Links typed
into blocks as `/<slug>/...` keep working. Slugs that name a subdomain a
domain needs (`www`, `mail`, `app`...) are reserved (`RESERVED_SLUGS`).

Set to `team-manager.us` (decided 2026-12-28): clubs are its subdomains;
the editor's own `team-manager.us` and `www.` records win over the
wildcard. Plans record **Own domain** (`own_domain` in `PLAN_LIMITS`,
`OWN_DOMAIN`: "" / `connect` / `register` / `either`; not enforced yet).

**A domain the club owns** (built 2026-12-28; plans' `own_domain`
`connect`/`either`, or no plan): Club Info › Web address (admins) takes
`www.yourclub.org`, the sites Lambda (`domains.py`) makes a **tenant** of
the club-domains distribution (`infra/club_domains.tf`, a CloudFormation
stack: the 5.x provider has no multi-tenant distribution; the sites
distribution is untouched) with `slug` = its folder (the origin path), and
shows the one CNAME to add: the domain -> the default connection group's
routing endpoint. CloudFront issues the certificate once that points
here; **Check now** (or the daily `subscriptions_daily` run) moves it
`pending` -> `live` and emails the Admins. Then links and Publish go
there (`live_domain`, `site_url`); the usual address keeps working.
Removing (or deleting the club) disables the tenant; the daily run deletes
it once CloudFront has. One club per domain (a Slugs row named after it).
The function puts the host in the cache key (`x-club-host`). Apex domains
need a DNS provider with ALIAS records; the screen says to use `www.`.

**A domain we register for the club** (built 2026-12-28; plans'
`own_domain` `register`/`either`, never without a plan, since we pay):
Web address › Get a new domain searches a name in `.com`, `.org`, `.net`
(`TLDS` in `domain_buy.py`; `.us` needs extra legal details) up to
`MAX_PRICE_USD` (30) a year to register or renew, and registers the one
picked through Route 53 Domains in our AWS account (charged to it; renews
itself). **The club is the registrant** (its contact details, privacy on;
the owner email must confirm the registrar's message within 15 days).
`registering` until Route 53 finishes (Check now or the daily run:
`advance`), then a tenant for the domain and `www.`, records in the zone
the registration made (an alias for the domain, a CNAME for `www.`), and
`pending` -> `live` as above. Removing it from the website keeps it the
club's (`registered_domains` on the site; hand it over with Route 53's
transfer code); deleting the club turns off auto-renew.

Planned next (decided 2026-12-28, not built):

- **An entity's subdomain** with its clubs as folders
  (`lincolnhoops.<domain>/basketball/`): a host -> entity lookup
  (CloudFront KeyValueStore) in the sites function; entity names and club
  addresses share one namespace.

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
