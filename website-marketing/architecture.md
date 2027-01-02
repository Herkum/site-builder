# Website Marketing and Online documentation

**Status: waiting** (after Platform Admin; TODO.md). Inventory only: the
checklist is filled in when this component becomes active.

Team Manager's own public face and its documentation: the marketing
homepage, the sign-in pages' words, the legal pages every club site
carries, the in-app help, and the docs for people building and running the
platform. Not the clubs' own websites (the club app's Web Builder).

## Where the code is today

| Where | What |
| --- | --- |
| `frontend/src/components/Marketing.jsx` (90) | the homepage at `/` |
| `frontend/src/main.jsx` | serves Marketing at `/`, the editor elsewhere |
| `frontend/src/App.jsx` | sign-in page words (`/login`, `/admin`) |
| `infra/s3_app.tf` | `app_paths` CloudFront function: `/`, `/login`, `/admin`, redirects from `www.` and the old CloudFront address |
| `frontend/src/components/builder/HelpModal.jsx` (96) | Web Builder's Help (tags, policies) |
| `PRIVACY_POLICY`, `COOKIE_POLICY`, `legal_pages` / `privacyPolicy`, `cookiePolicy` | the legal pages, in both renderers (`publish/renderer.py`, `render/render.js`) and the sites Lambda |
| `docs/` | architecture, rendering, AWS and deploy, gotchas, access, messaging, legal, future modules, the role workflows (`docs/workflows/*.md` and their diagrams, `make_diagrams.py`) |
| `CLAUDE.md`, `frontend/CLAUDE.md`, `backend/CLAUDE.md` | instructions for agents |

### Tests

- Browser: `platform-admin.spec.js` "The public homepage links to a single
  club sign-in", the `/admin` and redirect tests.
- Backend: `test_renderer_parity.py` (the legal pages, byte for byte).

## Checklist (when active)

- [ ] Decide what "online documentation" covers: user-facing help pages
      (none today besides Web Builder's Help), the `docs/` folder, or both.
- [ ] The legal pages live in both renderers and must stay byte for byte:
      they stay with the renderers, referenced from here.
- [ ] Then the copy / test / switch / remove steps as in
      [Platform Admin](../platform-admin/architecture.md#checklist).
