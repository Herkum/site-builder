# Gotchas

Carried over from basketball-website, plus this project's own.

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
- **S3 presigning needs an explicit region and SigV4** (`uploads`
  Lambda), or the browser hits a redirect it can't follow on a signed
  request. Uploads are presigned POSTs so S3 enforces the size caps
  (images 10 MB, videos 30 MB; `UPLOAD_LIMITS` in api.js must match);
  SVG is refused because it can carry script.
- **Keep `Cache-Control: no-cache` on anything that's overwritten in
  place** (editor `index.html`/`config.js`, published pages,
  `_assets/*`). The sites distribution's `min_ttl = 0` is what lets
  CloudFront honor it without invalidations.
- **`config.js` is never built into the bundle.** It's loaded by a plain
  `<script>` so Terraform can inject deployed values without a rebuild;
  Vite's "can't be bundled" warning about it is expected.
- **No `alert()`/`confirm()`/`prompt()`.** They block the tab, including
  for browser automation; use `Modal`/`ConfirmModal`.
- **Slug prefixes.** Always list/delete S3 keys with the trailing slash
  (`f"{slug}/"`), or publishing `shop` would delete `shop-two`'s pages.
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
- **Album and legal pages aren't in Pages.** (Legal pages: `legal_pages()`, the same way.) The publish Lambda adds them on every
  publish and refresh (`album_pages()`), so `_write_site`'s cleanup keeps
  them; anything that renders the site must add them the same way.
- **Videos show only after conversion.** Album items with a `status`
  (MediaConvert still working, or failed) are skipped by both renderers;
  the media Lambda clears it. MediaConvert bills per minute of output
  (about $0.0075-0.015/min), and a job for an input with no audio track
  may fail (shows "Couldn't convert").
- **Automatic updates render from PublishedPages, never Pages.** Anything
  that adds a draft-able setting must add it to `SITE_SNAPSHOT_FIELDS`;
  anything that adds rendered club data must add it to `_club_data` *and*
  `_fingerprint`, or saves to it won't trigger a refresh.
- **Disabled access must be checked everywhere access is granted.** A new
  Lambda's staff check must treat `member.get("disabled") is True` as no
  member, and anything that grants a family role must check AccessBlocks
  (see "Edit Access and disabling access").
- **The Family table grants nothing by itself.** It's an index from email
  to club; anything that gives a family member access must re-check the
  player or team row (as `_access` in the family Lambda and
  `_family_roles` in the sites Lambda do). Anything new that writes
  guardian, player, or team-parent emails must keep it in step
  (`_sync_family`), or those people won't see the club.
- **Player files never touch the sites bucket or CloudFront.** Only the
  files Lambda reads the player-files bucket, and only through presigned
  URLs it issues after checking access. Keep its log append-only (no
  `UpdateItem`/`DeleteItem` in its IAM), and keep `FILE_TYPES` in api.js
  matching the Lambda's `TYPES`.
- **Cognito usernames aren't emails.** The pool matches emails
  case-sensitively (an account may be `Name@Yahoo.com`), so admin calls
  (`admin-initiate-auth`) use the account's `Username` (a UUID), as the
  impersonation helper does. The Lambdas lowercase the JWT's email.
- **A custom auth challenge needs parameters.** Cognito fails the sign-in
  ("Incorrect username or password") if CreateAuthChallenge returns empty
  `publicChallengeParameters`/`privateChallengeParameters`.
- **Staff emails in URLs are encoded** (`encodeURIComponent` in `api.js`,
  `unquote` in the staff Lambda). Keep both sides if either changes.
