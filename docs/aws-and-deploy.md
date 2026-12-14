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

## Tests

```
python3 -m unittest discover backend/tests
```

Handler tests use in-memory fakes for DynamoDB/S3 (no boto3 or AWS
needed); the renderer parity test needs `node`. There's no local Lambda
runtime: `aws lambda invoke --profile basketball-website --function-name
site-builder-<name> ...` tests a deployed function directly.
