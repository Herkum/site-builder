# Site Builder

A platform for youth sports clubs. Each club builds its public site out of
blocks in a live-preview editor and publishes it as static pages hosted by
the platform. Next up: club data (teams, schedule, news, sponsors), member
logins, registration, billing, and messaging. See `TODO.md`.

Same physical architecture as `~/PycharmProjects/basketball-website`
(CloudFront + S3, API Gateway HTTP API + Cognito JWT, one Python Lambda per
resource, DynamoDB, Terraform), with two deliberate differences: the editor
is a React app with a Vite build step, and published sites are served from
their own CloudFront distribution - see "Two origins" in architecture.md.

This file is split into topic files under `docs/` (imported below) - treat
them as part of these instructions.

@docs/architecture.md
@docs/aws-and-deploy.md
@docs/gotchas.md

Live (first deployed 2026-12-10): editor https://d3p9xzwzg80ozy.cloudfront.net,
published sites https://d32521faw7s6yt.cloudfront.net/<slug>/.

## Quick start

```
python3 -m unittest discover backend/tests   # backend + renderer parity
cd frontend && npm install && npm run dev    # editor at http://127.0.0.1:5173
```

The dev server runs against the real deployed API/Cognito (no local
backend), and needs `frontend/public/config.js` - see "Local frontend dev"
in aws-and-deploy.md.

## Not yet done

The feature roadmap lives in `TODO.md`. Below is platform cleanup.


- Terraform state is local only.
- No custom domains: the editor and published sites use their
  `*.cloudfront.net` URLs. Adding them means ACM certs in us-east-1 +
  Route 53, as basketball-website's `infra/dns.tf` does - and the sites
  domain must stay a different origin from the editor's.
- Open sign-up plus free hosting is an abuse magnet (phishing pages on our
  domain). Before inviting the public: an allowlist or approval step (the
  basketball-website `post_auth_allowlist` trigger pattern), per-user site
  limits, and a way to take a site down.
- Cognito sends verification emails through its built-in sender (about 50
  a day). Move to SES before real traffic.
- No undo/version history; last write wins if a site is open in two tabs.
