# Team Manager

Team Manager lets youth sports clubs build and publish static websites,
manage teams and seasons, and give families access to their club portal.
See the [roadmap](TODO.md) for open work, open decisions and the
refactor into five components.

The React and Vite editor and published sites use separate CloudFront
distributions and S3 buckets. API Gateway routes requests to Python Lambda
functions backed by DynamoDB. Terraform manages the infrastructure.

The following documents are part of the project instructions. Also follow
[the frontend instructions](frontend/CLAUDE.md) when working in `frontend/`
and [the backend instructions](backend/CLAUDE.md) in `backend/`.

@docs/architecture.md
@docs/rendering.md
@docs/aws-and-deploy.md
@docs/gotchas.md

## Application URLs

- [Company homepage](https://team-manager.us), [club sign-in](https://team-manager.us/login)
  and [Platform Admin sign-in](https://team-manager.us/admin)
- Clubs use `https://<slug>.team-manager.us/` or a [custom domain](docs/aws-and-deploy.md#custom-domains).
  The original `https://d32521faw7s6yt.cloudfront.net/<slug>/` links redirect to the club subdomain.
- The former editor URL, `https://d3p9xzwzg80ozy.cloudfront.net`, redirects to the editor.

## Verification

Run tests, Ruff and Biome only through the
[$team-checks skill](.agents/skills/team-checks/SKILL.md) and only when
the user explicitly requests the specific check in the current task.
For a plain-language request, open the skill and follow it. A request for
tests authorizes tests alone. Ruff and Biome must each be named.
This includes indirect calls through scripts and all test types, including
renderer parity and browser tests. Routine edits, reviews, verification,
linting, builds and deployments do not authorize these checks.

## Quick start

Start the editor from the repository root. The development server uses
the deployed API and Cognito pool. Set up `frontend/public/config.js` first
as described in the [frontend instructions](frontend/CLAUDE.md).

```sh
(cd frontend && npm install && npm run dev)  # http://127.0.0.1:5173
```

See [Tests and lint](docs/aws-and-deploy.md#tests-and-lint) for individual checks.

## Open platform work

- Terraform state is local only. S3 + lock table are ready to apply
  (`infra/state-bootstrap`, then `backend.tf.example`; aws-and-deploy.md).
- Set `platform_admins` in `infra/terraform.tfvars` to require approval
  before new clubs can publish. Platform Admins can take sites down at
  `#/platform`. The default free club limit is three per account.
- Cognito's built-in email sender (~50/day): move to SES before real
  traffic.
- No version history beyond the session's undo/redo.
