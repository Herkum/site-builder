# AWS, deploying, and tests

## AWS access

- `infra/variables.tf` defaults to the `basketball-website` SSO profile and
  `us-west-2`; every resource is prefixed `site-builder-`. Override
  `aws_profile` for another account.
- `aws sso login --profile basketball-website` when the session expires.
- Optional `infra/terraform.tfvars` (gitignored): `google_client_id` /
  `google_client_secret` add "Sign in with Google"; then register the
  `google_idp_redirect_uri_to_register_in_google_console` output on the
  Google OAuth client. `email_test_to` sends every email to that one
  address (test mode, `infra/email.tf`); AWS emails it a confirmation link
  on the first apply, and nothing arrives until it's clicked.

- `platform_admins` (terraform.tfvars, list of emails): who approves new
  clubs and takes sites down at `#/platform`. Unset = new clubs publish
  without approval. `max_clubs_per_account` (default 3).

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
cd frontend && npm run lint:css       # stylelint.config.mjs (both CSS files)
```

Handler tests use in-memory fakes (no boto3 or AWS); the parity test needs
`node`. To test a deployed function: `aws lambda invoke --profile
basketball-website --function-name site-builder-<name> ...`.
