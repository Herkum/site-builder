# Gotchas

Shared by the frontend and the backend (renderers, infrastructure,
security). Frontend-only and backend-only gotchas are in
`frontend/CLAUDE.md` and `backend/CLAUDE.md`.

- **Change both renderers together.** `render.js` and `renderer.py` must
  match byte for byte; run the parity test after touching either. Pass
  only strings in block props - `String(true)` and `str(True)` differ,
  which is why both treat non-string props as empty.
- **Only the Video block makes iframes, and only YouTube's.** Keep it
  building the URL from the extracted ID; never pass a user's URL into
  `src`, and never allow `iframe` in the Custom HTML block.
- **The Markdown parser is hand-written twice.** Keep `markdown()` and
  `_markdown()` identical (same ASCII-only regexes, same index rules), and
  never let it pass raw HTML through. Add a parity sample for any change.
- **The Custom HTML sanitizer must stay identical in both renderers**, and
  only ever loosen with care: no attribute that can run code or load
  styles (`on*`, `style`, `class`), no `iframe`/`svg`/`script`. Use only
  ASCII-explicit character classes there (`[ \t\n\r\f]`, not `\s`;
  no Unicode case-folding): Python and JS differ on both.
- **Never serve user content from the editor's origin** or add
  `allow-same-origin` to the preview iframe (see "Two origins").
- **CSS `url()` needs its own encoding.** In a `style` attribute, HTML-
  escaping isn't enough: the parser decodes `&#39;` before CSS runs.
  `cssUrl()`/`_css_url()` percent-encode quotes, parens, backslashes, and
  whitespace instead.
- **API routes per real method, never `ANY`.** HTTP API handles CORS
  preflight only when no route swallows `OPTIONS`.
- **Keep `Cache-Control: no-cache` on anything that's overwritten in
  place** (editor `index.html`/`config.js`, published pages,
  `_assets/*`). The sites distribution's `min_ttl = 0` is what lets
  CloudFront honor it without invalidations.
- **Set all three CloudFront TTLs together.** Setting `default_ttl` without
  `max_ttl` in a legacy `forwarded_values` cache behavior sends max 0 and
  fails with `InvalidTTLOrder` (this broke the first apply).
- **Google sign-in must map `email_verified`.** Club access is granted by
  verified email; without `email_verified` in the Google IdP's
  `attribute_mapping` (`infra/cognito.tf`), Google users arrive unverified
  and every club returns 404 for them.
- **The publish Lambda's name is built, not referenced**
  (`local.publish_function_name` in `lambda.tf`). The functions that
  invoke it live in the same `for_each`, so referencing
  `aws_lambda_function.function["publish"]` from their env or IAM would be
  a dependency cycle. Renaming the function means changing the local.
- **Staff emails in URLs are encoded** (`encodeURIComponent` in `api.js`,
  `unquote` in the staff Lambda). Keep both sides if either changes.
