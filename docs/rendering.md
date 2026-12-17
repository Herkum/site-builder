# Rendering

One block model, two ports: `frontend/src/render/render.js` (editor preview)
and `backend/functions/publish/renderer.py` (publishing).
`backend/tests/test_renderer_parity.py` runs both on the same fixtures and
requires **byte-identical** output. Both escape every user string, allow
only `http(s)`/`mailto`/`tel`/relative URLs, and treat unexpected prop types
as empty. Every theme or prop value is from a fixed list or a hex color,
never typed CSS.

`site.css` sizes and corners come from its `:root` scale (`--sb-fs-*`,
`--sb-radius-*`; `npm run lint:css` enforces it, whole pixels only).

A block that renders new club data must also be added to the publish
Lambda's `_club_data` and `_fingerprint`, or saves won't refresh live sites.

**Adding a block type**: fields/defaults in `frontend/src/blockTypes.js`, a
renderer in **both** ports, CSS in `shared/site.css`, a parity fixture.

**Retired blocks** still render byte for byte and become their replacement
on first edit (`hidden` + `becomes(props)` in blockTypes.js): `hero`,
`text`, `cta` -> Content (a Hero becomes large, centered, roomy; a Call to
action centered on a light panel); `schedule`, `news` -> Schedule & News
(`feedFromOld`; saved pages were converted by
`backend/scripts/convert_feed_blocks.py`); `photos`, `gallery`, `album`,
`albums` -> Image with a `source`. Old props keep working where noted below.

## Theme

`theme` settings are drafts until Publish. The renderers write only
*changed* values as `--sb-*` variables (`STYLE_VARS`,
`style_vars`/`styleVars`); `site.css` falls back to the original look, so
unset sites render as before.

- **Header & footer**: `header_style` `bar` or `banner` (accent behind a
  large logo, name, `header_tagline`, `header_logo_size`; not with the side
  menu). Once edited, `header_custom: "on"` switches to **Header settings**
  (`HEADER_SETTINGS`, `sb-hdr-*`; seeded from bar/banner by `headerSeed`):
  `header_bg` (page/light/accent/secondary/hex) and `header_text` (auto =
  text color on page/light, else white; text/white/accent/secondary/hex) as
  `--sb-hdr-bg`/`--sb-hdr-text`; `header_title_size` s/m/l;
  `header_title_align` left/center; `header_icon` with `header_icon_size`
  and `header_icon_place` (title, or `corner` with a centered title; not
  in the side menu or on phones); `header_links` beside/below (top header
  only). With or without it: `header_signin` ("" in the page links,
  `header`/`both` in Header + side menu's top band, `hidden`) and
  `header_signin_label` (Sign in / Sign up / Sign in / Sign up).
  `footer_contact` / `footer_socials` (`"on"`) add Club Info's contacts and
  social links; Privacy and Terms links show whenever Club Info has them.
- **Header kept in place** (`header_fixed`: "" = on for Header + side menu,
  off for the top header; `sb-header-fixed` on `<body>`): the top header is
  sticky; Header + side menu wraps `<main>` and the footer in
  `<div class="sb-page">`, so only it and a long sidebar scroll. Phones
  scroll normally.
- **Text styles**: one size scale (`HEADING_SCALE`, `h1_scale`/`h2_scale`/
  `h3_scale`, defaults xl/l/m; older `h*_size` applies until set); the site
  title's `title_weight`/`title_font`/`title_case`/`title_color` ("auto" =
  header text color; size is `header_title_size`); per-heading size,
  weight, font (`heading`, `body`, or a `FONTS` key: `FONT_CHOICES`; the
  page loads them, `pageFamilies`/`page_families`), case, color, letter
  spacing; body size; link color/underline; button color/text color/shape/
  case.
- **Tags**: each kind's pill has `sb-tag-game/result/practice/event/news`
  and Website Style's `tag_*_color` ("auto" = site.css default) and
  `tag_text_color`. Result and Practice are soft by default; given a color,
  `--sb-tag-result-text`/`--sb-tag-practice-text` are written too. The team
  filter's selected button uses `filter_color`/`filter_text_color`.

## Block layout

Site defaults in `theme`, per-block overrides as `layout_*` props (empty =
site default); classes appear only for non-default choices.

- **Width** (`layout_width`: narrow/normal/wide, `sb-lay-w-*`; old `full`
  falls back to the default) and **spacing** (`layout_spacing`,
  `sb-lay-sp-*`). Old full-width `layout_background` still renders.
- **Text alignment** (`content_align`, in the block's Content section;
  default the site's `block_align`): `sb-lay-<align>` on the heading, text,
  and buttons. Older blocks keep `layout_align`. The Hero keeps its own.
- **Block alignment** (`layout_position`, default the site's
  `block_position`, center): moves the block's column, background included,
  against the standard 1080px column (`sb-pos-*`), visible when narrower
  than the page. Left/Right also move the text column (`.sb-narrow`,
  `.sb-content-body`, `.sb-rich`, `div.sb-video`, `.sb-figure`) at any
  width; Contact details shrink to fit so they can move. Full-width
  content (cards, tables) can't move at Normal or Wide.
- **Background panel** (`layout_bg_on`, `_panel`/`panel()`): a color
  (`layout_bg_color` light/accent/secondary/custom + `layout_bg_hex`) or a
  darkened photo (`layout_bg_kind` photo, `layout_bg_photo`), optional
  `layout_border`, `layout_rounded` with `layout_radius` small 8px / unset
  16px / large 28px.
- A section's class is `sb-<type>`, so a block's inner element with the
  same name needs a qualified selector (the player is `div.sb-video`).

## Blocks

- **Content** (`content`; every part optional): heading (`heading_size`
  small h3 / unset h2 / large h1; old `xlarge` renders bigger; every
  block's heading takes the same sizes via `blockHeading`/`_block_heading`),
  `text` (Markdown), a button (`show_button`; older blocks show it when it
  has text), old `image` background (shown in the editor only where set).
  With a sponsor (`sponsor_on`): a random current sponsor from
  `sponsor_level`, `sponsor_side` left/right, `sponsor_width` 1/4, 1/3,
  2/5, 1/2; the heading spans the block (`sb-content-head`), the card is
  marked "Sponsored" (`sb-sponsored-label`), and phones stack it.
- **Sponsors** (`sponsors`; `levels` limits tiers): `cards` (one grid),
  `tiers` (by tier; "Other sponsors" for unknown tiers), or `spotlight`
  (one at random per visit via SITE_SCRIPT; the first without it).
- **Contact**: Club Info's email, phone, street address (Maps link),
  mailing address, and social icons (a block's own old email/phone/address
  are ignored); `show` picks which (blocks from before it render as they
  did); `layout` list/cards/one line. A Contact block's old `staff` setting
  still renders.
- **Staff** (`staff`: who, layout cards/list/list2/table, fields). Either
  way only `show_on_site` people, email only with `show_email`.
- **Roster** (`ctx.players`, `ctx.teams`; public fields only): `teams` in
  order, each under its name when 2+ (old single `team` works); table or
  cards (square photos); height/weight only with `size: show`; in the table
  each name opens a popup.
- **Schedule & News** (`feed`): `types` any of `games`, `results`,
  `practices`, `events`, `news` (current stories); `team` one or all
  (club-wide events and stories always show) with the team filter unless
  `team_filter: "off"`.
  - Layouts: `list`, `cards`, `featured`, `compact`, `table` (by month),
    `calendar`; `calendar: "list"|"calendar"` adds a List/Calendar switch.
  - Order: upcoming first, soonest first, then results and stories, newest
    first (`upcomingFirst`/`upcoming_first`, the table too); same day by
    start time (`byDateTime`/`_by_date_time`). The fingerprint records the
    order (`feed_order`).
  - Games become posts with a Game/Result/Practice tag and their tags and
    score as `extra`. Every item reads title, tag, date (MM/DD/YYYY,
    `numericDate`), time (`postWhen`), place (`postWhere`).
  - Every item opens a popup (`postDialog`: tags, score, team on a one-team
    block, date, place with map link (`place_html`, renderer-built; stories
    never carry it), text, More info, album). List shows the first
    paragraph (`sb-post-brief`); Compact one line with a text snippet
    (`sb-post-snippet`); the Table keeps Date/Time/Team/Location on one
    line (`sb-col-*`); the Calendar shows start time, team, and tag
    (`sb-cal-link`, popups `sb-dlg-<block>-cal-<id>`).
  - All but the calendar page (6, the table 10; an old `limit` sets it).
  - Teams show with their division, "Black (14U)" (`teamName`/
    `_team_name`). The filter is buttons, or a "Team" drop-down past 3
    (`TEAM_BUTTONS_MAX`; SITE_SCRIPT's `showTeam`).
- **News & Events** and **Schedule** (retired, still rendered):
  - News & Events pages stories (6, or old `limit`) and shows only current
    ones; events drop off after their last day. "Events & news" is one list
    by closeness to today, events first on a tie (`byToday`/`by_today`, in
    the fingerprint). Cards/featured/compact open `<dialog>` popups (title
    links to the "Link to" page without JS; CSS stretches the title link so
    a Photos link can sit inside); List shows items in full.
  - Schedule: `calendar` adds month grids (`_calendar`/`calendar()`,
    `.sb-month-group`; phones list busy days), one month at a time with
    ‹ › or arrow keys (`data-cal-hidden`); `paging: on` pages the list
    (Earlier/Later, Newer/Older for results), counting only rows the team
    filter left. Old `days` (7-90) hides rows past today + N (fingerprint
    `days_window`). Without JS everything shows.
- **Image** (`image`): one picture, or with `source` upload/album/albums
  exactly what the old photo blocks drew (`drawnAs`/`_drawn_as`).
  "Several photos" is `images` `{src, alt}` (`ImagesField`). `image_size`
  small 320px / medium 480px / unset fills (`sb-img-*`). `image_align`
  left/center/right (`sb-imgal-*`; photo grids become fixed-size tiles);
  unset = original look. Older blocks keep their own `width` (narrow/wide/
  full, `imageOwnWidth`/`_image_own_width`) until a Layout width is set;
  the editor shows the nearest standard width. Picking a photo opens the
  crop tool with a Shape choice (`crop: "any"`).
- **Video** (`video`): the only `<iframe>`. Takes just the 11-character ID
  and start time (`youtube_video`/`youtubeVideo`) and builds the
  `youtube-nocookie.com/embed/...` URL. YouTube won't play in the
  origin-less preview, so with `preview` both draw the thumbnail
  (`i.ytimg.com/vi/<id>/hqdefault.jpg`) and "Plays on the published site".
- **Custom HTML** (`html`): `sanitize_html`/`sanitizeHtml` (one tokenizer
  in both) keeps an allowlist of tags (headings, text, lists, tables,
  links, images) and a few attributes (URLs safe-checked, numbers as
  digits); no class/style/id/on*; script/style/iframe/svg/form dropped with
  contents; unknown tags keep their text; unclosed tags closed.
- **Markdown** (`markdown`/`_markdown`: Content text, Features cards, old
  Text/CTA): paragraphs (single newlines as `<br>`), `#`-`###` as h2-h4,
  `-`/`1.` lists, `>`, fenced code, `---`, bold/italic/strike/code,
  `[text](url)` (URL-checked), backslash escapes. `<` is always escaped.
  Not used for club data (news, bios, details).
- **Features**: cards with a title and text are `<details>` unless
  `collapse: false`.

Data blocks read `ctx` (`news`, `schedule`, `teams`, `players`, `staff`,
`albums`, `today`), not props: the editor passes its club state, the
publish Lambda queries the tables.

## Page

- **Menu** (`navItems`/`nav_items`): pages in order; dividers are lines or
  labels; a child page goes in a sub-menu under the page before it
  (`sb-nav-group`/`sb-nav-sub`: CSS drop-down in the top header, open and
  indented in sidebars and the phone menu).
- **Table of contents** (`toc`, on unless "off"): with 3+ headed blocks
  (`TOC_MIN`), "On this page" (`tocNav`/`_toc_nav`; sections get
  `id="sb-<block id>"`, `<main>` is wrapped in `sb-toc-wrap`). A sticky left
  column at 1200px+ with the top header, else a bar above the content.
- **One script**: published pages carry only `SITE_SCRIPT` (both ports): the
  phone Menu button below 720px, team filters, calendars, paging, popups,
  Spotlight. Things hide only once it ran (`html.sb-js`). User content
  never adds script; safety tests count `<script`.

## Published layout

Sites bucket: `<slug>/index.html`, `<slug>/<path>/index.html`,
`<slug>/photos/<album_id>/index.html`, shared `_assets/site.css` (from
`shared/site.css`, inlined in the preview) and `_assets/404.html`, and
`uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing writes every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
write.
