# Site Builder

A platform for youth sports clubs: each club builds its public site from
blocks in a live-preview editor, publishes it as static pages we host, and
manages club data (teams, seasons, schedule, news, players, sponsors, staff)
and family sign-in. Roadmap: `TODO.md`.

Same architecture as `~/PycharmProjects/basketball-website` (CloudFront +
S3, API Gateway HTTP API + Cognito JWT (or our own, architecture.md "Signing in"), one Python Lambda per resource,
DynamoDB, Terraform), except the editor is React + Vite and published sites
have their own CloudFront distribution ("Two origins" in architecture.md).

Notes (all part of these instructions): the shared ones below,
`frontend/CLAUDE.md` (loads under `frontend/`), `backend/CLAUDE.md` (loads
under `backend/`).

@docs/architecture.md
@docs/rendering.md
@docs/aws-and-deploy.md
@docs/gotchas.md

Live since 2026-12-10: editor https://d3p9xzwzg80ozy.cloudfront.net,
sites https://d32521faw7s6yt.cloudfront.net/<slug>/.

## Quick start

```
python3 -m unittest discover backend/tests   # backend + renderer parity
.venv/bin/ruff check backend                 # Python lint
cd frontend && npm install && npm run dev    # editor at http://127.0.0.1:5173
cd frontend && npm run lint                  # editor lint
cd frontend && npm run lint:css              # CSS lint
```

The dev server uses the real deployed API/Cognito and needs
`frontend/public/config.js` ("Local dev" in frontend/CLAUDE.md).

## Platform cleanup still open

- Terraform state is local only. S3 + lock table are ready to apply
  (`infra/state-bootstrap`, then `backend.tf.example`; aws-and-deploy.md).
- No custom domains (needs ACM in us-east-1 + Route 53, as
  basketball-website's `infra/dns.tf`; the sites domain must stay a
  different origin from the editor's).
- Sign-up abuse: built (club approval by `platform_admins`, 3 clubs per
  account, takedown at `#/platform`); approval is **off until
  `platform_admins` is set** in terraform.tfvars.
- Cognito's built-in email sender (~50/day): move to SES before real
  traffic.
- No version history beyond the session's undo/redo.
