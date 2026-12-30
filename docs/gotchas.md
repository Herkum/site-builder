# Gotchas

These rules apply across the editor, backend and infrastructure. See the
[frontend](../frontend/CLAUDE.md) and [backend](../backend/CLAUDE.md)
guides for implementation details.

- **Change both renderers together** and keep parity fixtures current. Pass only
  strings in props: `String(true)` and `str(True)` differ, so both treat
  non-strings as empty.
- **Restrict embedded video to YouTube.** The Video block builds its
  iframe URL from the extracted video ID. Never put a user-supplied URL
  directly in `src` or allow `iframe` in Custom HTML.
- **The Markdown parser and the HTML sanitizer are hand-written twice.**
  Keep them identical: ASCII-explicit classes (`[ \t\n\r\f]`, not `\s`; no
  Unicode case-folding), same index rules, no raw HTML through Markdown.
  The sanitizer must reject `on*`, `style`, `class`, `iframe`, `svg`,
  `script`. Add a parity sample for any change.
- **Never serve user content from the editor's origin** or add
  `allow-same-origin` to the preview iframe.
- **CSS `url()` needs its own encoding**: the HTML parser decodes `&#39;`
  before CSS runs, so `cssUrl()`/`_css_url()` percent-encode quotes, parentheses,
  backslashes, and whitespace.
- **API routes per real method, never `ANY`**, so HTTP API answers CORS
  preflight.
- **`Cache-Control: no-cache` on anything overwritten in place** (editor
  `index.html`/`config.js`, published pages, `_assets/*`); the sites
  distribution's `min_ttl = 0` lets CloudFront honor it.
- **Set all three CloudFront TTLs together**, or a legacy
  `forwarded_values` behavior fails with `InvalidTTLOrder`.
- **Work or school Microsoft accounts need the `xms_edov` claim** (Azure,
  Token configuration), or every one is told their email isn't verified.
- **The `authorizer` Lambda is its own resource** (`infra/signin.tf`), not one
  of `local.functions`: it needs the Cognito client, whose pool needs one of
  those (a cycle).
- **The publish Lambda's name is built, not referenced**
  (`local.publish_function_name`): referencing
  `aws_lambda_function.function["publish"]` from the same `for_each` is a
  cycle.
- **One phone breakpoint in `site.css`**: `max-width: 719px` for phones,
  `min-width: 720px` for wider. Whole pixels only (no `719.98px`), and no
  range syntax (`width < 720px`): iOS before 16.4 ignores it. One
  exception: the Roster player popup stacks its photo at `max-width: 560px`.
- **Staff emails in URLs are encoded**: `encodeURIComponent` in `api.js`,
  `unquote` in the staff Lambda.
