# Rendering

The [JavaScript renderer](../frontend/src/render/render.js) generates the
preview. The [Python renderer](../backend/functions/publish/renderer.py)
generates published pages. The [parity tests](../backend/tests/test_renderer_parity.py)
require byte-identical HTML for shared fixtures.

Both renderers escape user text, restrict URL schemes and validate property
types. Use predefined style choices or hex colors for theme settings.
In `shared/site.css`, use the `:root` scales for font sizes (`--sb-fs-*`)
and corner radii (`--sb-radius-*`). Use whole pixels for breakpoints.

## Adding a block

1. Define fields and defaults in [blockTypes.js](../frontend/src/blockTypes.js).
2. Implement the block in both renderers and add styles to `shared/site.css`.
3. If the block uses new club data, update `_club_data` and `_fingerprint`
   in the [publish Lambda](../backend/functions/publish/handler.py) so that
   saving that data refreshes published pages.
4. Add a shared fixture. Follow the [verification policy](../CLAUDE.md#verification)
   for parity tests.

**Retired blocks** still render byte for byte and become their replacement
on first edit (`hidden` + `becomes(props)` in blockTypes.js): `hero`,
`text`, `cta` -> Content (a Hero: large, centered, roomy, photo
Background; a Call to action: centered on a light Background); `schedule`,
`news` -> Schedule & News (`feedFromOld`; saved pages converted by
`backend/scripts/convert_feed_blocks.py`); `photos`, `gallery`, `album`,
`albums` -> Image with a `source`.

## Theme

`theme` settings are drafts until Publish. Renderers write only *changed*
values as `--sb-*` variables (`STYLE_VARS`, `style_vars`/`styleVars`);
`site.css` falls back to the original look.

- **Header & footer**: `header_style` `bar` or `banner` (accent behind a
  large logo, name, `header_tagline`, `header_logo_size`; not with the side
  menu). Once edited, `header_custom: "on"` switches to **Header settings**
  (`HEADER_SETTINGS`, `sb-hdr-*`, seeded by `headerSeed`): `header_bg`
  (page/light/accent/secondary/hex) and `header_text` (auto = text color on
  page/light, else white; text/white/accent/secondary/hex) as
  `--sb-hdr-bg`/`--sb-hdr-text`; `header_title_size` s/m/l;
  `header_title_align` left/center; `header_icon` + `header_icon_size` +
  `header_icon_place` (title, or `corner` with a centered title; not in the
  side menu or on phones); `header_links` beside/below (top header only).
  Always: `header_signin` ("" in the page links, `header`/`both` in Header
  + side menu's top band, `hidden`) and `header_signin_label`;
  `header_signin_icon` (`on`: a person icon before the label, `only`: the
  icon alone with an aria-label; `sb-signin-icon`, `sb-account`).
  `footer_bg`/`footer_text` (same choices; `sb-ftr`, `sb-ftr-filled`,
  `--sb-ftr-*`; unset = near-black tinted with the primary). Drop-downs use the Card
  color. `footer_contact`/`footer_socials` (`"on"`) add Club Info contacts
  and socials; Privacy policy and Cookie policy links always show, Terms
  when Club Info has them.
- **Header kept in place** (`header_fixed`: "" = on for Header + side menu
  (`split`), off for the top header; never with `side`; `sb-header-fixed`
  on `<body>`): the top header is sticky; `split` wraps `<main>` and footer in `<div class="sb-page">` so only
  it and a long sidebar scroll. Phones scroll normally.
- **Page title band** (`page_title`, in `HEADER_SETTINGS`: accent, page,
  text, secondary, light, on_primary): `<div class="sb-page-title">` under
  the header on every page but Home and paths with a `/` (legal, albums).
- **Page background** (`PAGE_BG_SETTINGS` + `bg_image`): `bg_gradient:
  "on"` darkens toward the bottom; `bg_image` (`cssUrl`-checked) behind
  everything, `bg_image_place` cover/left (hidden on phones),
  `bg_image_fade` soft. On `<body>` (`bodyAttrs`/`_body_attrs`: classes +
  `style="--sb-bg-image:url(...)"`, an attribute so `esc` is decoded first).
- **Text styles**: `HEADING_SCALE` with `h1_scale`/`h2_scale`/`h3_scale`
  (default xl/l/m; old `h*_size` applies until set); site title
  `title_weight`/`_font`/`_case`/`_color` ("auto" = header text; size is
  `header_title_size`); per heading size, weight, font (`heading`, `body`,
  or a `FONTS` key: `FONT_CHOICES`, loaded by `pageFamilies`/
  `page_families`), case, color, letter spacing; body size; link
  color/underline; button color/text/shape/case/effect (`button_effect`
  groove/outset/shadow).
- **Defaults retired 2026-12**: saved themes hold every default, so the old
  ones draw as the new: `fonts: "modern"` as `athletic` (Barlow Condensed /
  Barlow; Inter is now `clean`), `button_shape: "pill"` as `soft` (`round`
  is the pill). Heading sizes are cut for the narrow font; others scale by
  `--sb-fit`.
- **Words on colors** (`lookVars`/`_look_vars`, `wordsOn`/`_words_on`: white
  or near-black, whichever reads): `--sb-band-text` on the primary (or
  `on_primary`), `--sb-on-secondary`, `--sb-accent(-text)` for the banner's
  button and next game, and `--sb-ink` for links when the primary is too
  close to the page color. Colors picked for tags, buttons and the filter
  get theirs from `PICKED_COLORS`/`WORDS_FOR`. Never draw words in the
  secondary color.
- **Words on a panel**: outside a card they take the panel's color, not the
  club's (end of site.css). A custom panel color the page's text wouldn't
  read on adds `sb-lay-panel-words` + `--sb-panel-text` (`panel`/`_panel`).
- **Carousels**: SITE_SCRIPT marks one with nothing to scroll `data-still`
  (no arrows).
- **Card color**: the site's (`surface`), or one block's own (`card_color`:
  page, accent, secondary, custom + `card_color_hex`; `cardColor`/
  `_card_color` write `--sb-card`, `--sb-card-text`; `sb-cards-own`). A
  card's words always go by the card, never by the panel behind it (site.css
  "Words on cards"): add any new kind of card to its lists there, and to
  `HAS_CARDS` in WebsiteStyleSections.jsx.
- **Tags**: `sb-tag-game/result/practice/event/news` with
  `tag_*_color` ("auto" = site.css) and `tag_text_color`. The team
  filter's selected button: `filter_color`/`filter_text_color`.

## Block layout

Site defaults in `theme`, per-block `layout_*` props (empty = site
default); classes only for non-default choices.

- **Block width** (`layout_span` `2-3`/`1-2`/`1-3`, `sb-span-*`; unset =
  full): each run of such blocks is a 1128px `<div class="sb-row">` of
  `<div class="sb-col sb-span-*">` (`rows`/`_rows`). The first blocks that
  fit start the columns; each later one stacks under the column of its
  width with the fewest blocks (leftmost on a tie), so 2/3 + 1/3 becomes a
  main column and sidebar; no matching column starts a new row. Phones
  stack column by column. The preview gets block order from the editor
  (`previewScript`) and puts one "+" after a row. Gap: site `block_gap`
  (none / s 16 / m 24 / l 32px, `sb-gap-*` on `<body>`).
- **Spacing** (`layout_spacing`, `sb-lay-sp-*`).
- Gone (ignored if left): full-width `layout_background`, Content's
  full-width `image`, Contact's `staff` (`convert_old_settings.py` made a
  Background panel and a Staff block), `layout_width`/`block_width`,
  `layout_position`/`block_position`.
- **Text alignment** (`content_align`; default site `block_align`
  left/center/right;
  `sb-lay-<align>` on heading, text, buttons). Older blocks keep
  `layout_align`; the Hero keeps its own.
- **Background panel** (`layout_bg_on`, `_panel`/`panel()`): color
  (`layout_bg_color` light/accent/secondary/custom + `layout_bg_hex`) or
  darkened photo (`layout_bg_kind` photo, `layout_bg_photo`); `layout_border`;
  `layout_rounded` + `layout_radius` small 8 / unset 16 / large 28px.
  `layout_bar` black/accent/secondary/custom (+ `layout_bar_hex`; words
  near-black or white by brightness, `barStyle`/`_bar_style`;
  `barOn`/`_bar_on`) moves the heading into a strip
  (`<div class="sb-bar">` first in `.sb-inner`, by `renderBlock`/
  `render_block`; `blockHeading` then returns ""). Not the Hero.
- **Boxed blocks** (site `block_box: "on"`, `block_box_bar`
  black/accent/secondary): every block without its own `layout_bg_on`
  key gets a light panel, border, rounded corners and a title bar
  (`boxed`/`_boxed`, before `panel()`). Not the Hero.
- A section's class is `sb-<type>`, so a same-named inner element needs a
  qualified selector (`div.sb-video`).

## Blocks

- **Content** (`content`; all parts optional): heading (`heading_size`
  small h3 / unset h2 / large h1; old `xlarge` bigger; every block heading
  uses these via `blockHeading`/`_block_heading`), `text` (Markdown), a
  button (`show_button`; older blocks show it when it has text). Old
  `sponsor_*` props are ignored.
  - **Banner** (`isBanner`/`_is_banner`, `sb-banner`): the primary color in
    the same box as a Background panel with the club's sport drawn on it (`SPORT_ART`, one per
    `CLUB_SPORTS` key; Club Info `sport`, in the fingerprint). `banner`
    `on`/`off`; unset = on for a block with a heading that opens a page
    (`ctx.opens`): `home` large, with the next game under it (unless
    `next_game: "off"`); `page` small (`sb-banner-page`). The plain
    Background panel gives way to it; another panel color, a photo, a title
    bar or a Small heading keeps the block as it is. In a column, the whole
    row is the banner (`openingRow`), if `rowCanOpen`: one line of short
    blocks. Not on pages with a `page_title` band, or legal/album pages.
  - Any other block that opens an inner page has its heading in the small
    banner (`isHeaded`/`headed`, `sb-headed`; its `banner: "off"` stops it).
- **Sponsors** (`sponsors`; `levels` limits tiers): `cards`, `tiers`
  ("Other sponsors" for unknown tiers), `spotlight` (random per visit via
  SITE_SCRIPT; the first without it), `carousel` (SITE_SCRIPT moves one
  card every `seconds` 2-60, else 15; `arrows` as `SPONSOR_CONTROLS`,
  unset = none, `on` = ‹ ›; `data-carousel`, paused on hover/focus; hand
  scroll without JS; 1-4 cards by block width, a container query on
  `.sb-carousel`). `show` (tier, name, kind, message; unset = all) picks
  card text (the message as `_paragraphs` in `.sb-sponsor-message`);
  the logo (or name) links to the website. `logo_size` `m`/`l`
  (`sb-logo-*`: 160/240px; unset 96px). `thanks`: Markdown under the
  sponsors (tags filled; blank = none; unset = the old Spotlight-only
  "Thank you for supporting <club>.").
- **Sponsor packages** (`packages`): the club's levels in tier order
  (`sponsor_tiers` with `sponsor_levels` details, `clubLevels`/
  `club_levels`; a level with only a name shows just its name; one name
  can be several levels, for different dates) that haven't ended on
  `today` (`offeredLevels`/`offered_levels`; in the fingerprint): ones
  still to start are there to buy ahead. `cards`/`list`; `levels` limits
  which, by name; `show` dates/price/description/benefits (unset = all).
  Dates (`period` and start/end, `sb-package-when`) show anyway on a level
  still to start or a name that's there twice. Price
  from whole cents (`packagePrice`/`package_price`: "$1,500",
  "$750.50"); one button under the packages (`buttonText`/`buttonUrl`,
  `sb-packages-cta`, default
  `mailto:{{club.email}}`); `note` Markdown under. `online: "on"` adds a
  **Buy** button (`buyText`) on each level with a price and an id
  (`LEVEL_ID`) to the sign-in link + `/sponsor/<level_id>`
  (`sb-package-buy`). None: preview placeholder, published pages skip it.
- **Payments** (`payments`): Club Info's payment methods (`purpose`,
  `layout`); `online: "on"` adds a **Give online** button (`buttonText`)
  to the sign-in link + `/give[/<purpose>]` (`sb-pay-online`); with it
  and no methods, only the button shows. No methods and no button:
  preview examples, published pages skip it.
- **Store** (`store`): items from Transactions › Store (`site.info.store`) with `on` and a valid
  12-hex `item_id`, as `cards`/`list` (`sb-store-items`, `sb-store-item`:
  https picture, name, price via `packagePrice`, description) with a
  **Buy** button (`buttonText`) to the sign-in link + `/store/<item_id>`;
  `note` Markdown under. None: preview placeholder, published pages skip
  it. In the fingerprint (`store`), as are the analytics IDs.
- **Registration** (`registration`): the club's programs (`ctx.programs`
  = `common.public_programs`: open or closed, never draft; dates from the
  season; no capacity, waivers, questions or donations; the sites GET's
  `public_programs` in the preview, as of loading the club) as
  `cards`/`list`. Each shows its state on `today` (`programState`/
  `program_state`: "Registration open until …", "Registration opens …",
  "Registration closed"; in the fingerprint), season · location · schedule (with `show` divisions), price
  ("$150 registration + $90/month for 4 months", `programPrice`/
  `_program_price`), summary, divisions (an older one's own schedule and price
  when it differs), and a Register button (`buttonText`, default
  Register) to the club's sign-in link + `/register` while open (the
  editor opens Registration, or the Join form for a new family). `include` "all" adds
  closed ones (unset: open and upcoming); `show` season/dates/price/
  divisions/summary/location (unset = all); `note` Markdown under. None:
  preview placeholder, published pages skip it.
- **Contact**: Club Info's email, phone, street address (Maps link),
  mailing address, socials (a block's own old values ignored); `show`
  picks which; `layout` list/cards/one line.
- **Staff** (`staff`: who, layout cards/list/list2/table, fields): only
  `show_on_site`, email only with `show_email`; never Scorekeeper-only
  staff (`scorekeeperOnly`/`scorekeeper_only`; Edit Access hides their
  website fields).
- **Photo previews**: Staff, Roster and Schedule & News cards draw a
  row's `photo_preview`/`image_preview` when set (`smallPhoto`/
  `_small_photo`), else the photo; post popups draw the photo itself.
- **Roster** (`ctx.players`, `ctx.teams`; public fields): `teams` in order,
  headed when 2+ (old `team` works); table or cards (square photos);
  height/weight only with `size: show`; table names open a popup.
- **Schedule & News** (`feed`): `types` of `games`, `results`,
  `practices`, `events`, `news`; `team` one or all (club-wide events and
  stories always show) with a team filter unless `team_filter: "off"`.
  - Layouts `list`, `cards`, `featured`, `compact`, `table` (by month),
    `calendar`; `calendar: "list"|"calendar"` adds a switch.
  - Order: upcoming soonest first, then results and stories newest first
    (`upcomingFirst`/`upcoming_first`); same day by start time
    (`byDateTime`/`_by_date_time`). The fingerprint records it
    (`feed_order`).
  - Games become posts tagged Home/Away (else Game)/Result/Practice with
    tags and score as `extra`. Items read title, tag, date, time
    (`postWhen`: "Sat, Mar 13" ahead, "Mar 13, 2027" for stories and
    results), place (`postWhere`: a Google Maps link when the Location has
    an address, in every layout). Cards and List show a game's or event's
    day as a date block (`postDate`, `sb-date`). Featured draws the sport
    on a leading story without a photo.
  - Every item opens a popup (`postDialog`, Card color, `sb-post-dialog`:
    tags, score, team on a one-team block, date, place with map link
    (`place_html`; never stories), text, "Sponsored by" for an event of a
    sponsor showing today (`sponsor_html`, `sponsoredBy`/`_sponsored_by`),
    More info, album). List shows the
    first paragraph (`sb-post-brief`); Compact one line with a snippet
    (`sb-post-snippet`); Table keeps Date/Time/Team/Location on one line
    (`sb-col-*`); Calendar shows start time, team, tag (`sb-cal-link`,
    popups `sb-dlg-<block>-cal-<id>`).
  - Paged (6; table 10; old `limit` sets it) except the calendar.
  - Button (`moreText`/`moreUrl`) unless `show_button` is false (older
    blocks: when it has text); `moreUrl` still links cards and headlines.
  - Teams show with division, "Black (14U)" (`teamName`/`_team_name`).
    Filter buttons, or a "Team" drop-down past 3 (`TEAM_BUTTONS_MAX`,
    SITE_SCRIPT `showTeam`).
- **News & Events**, **Schedule** (retired, still rendered): News & Events
  pages current stories (6 or `limit`); "Events & news" is one list by
  closeness to today, events first on a tie (`byToday`/`by_today`, in the
  fingerprint); cards/featured/compact open `<dialog>` popups (title links
  to the "Link to" page without JS). Schedule: `calendar` adds month grids
  (`_calendar`/`calendar()`, `.sb-month-group`, one month at a time with
  ‹ › or arrows, `data-cal-hidden`); `paging: on` pages the list counting
  only rows the filter left; old `days` (7-90) hides rows past today + N
  (`days_window`). Without JS everything shows.
- **Image & photos** (`image`): `source` `upload` (`images` `{src, alt}`,
  `ImagesField`), `album`, or `albums`; no `source` draws the old `src`.
  `display`:
  - unset (Show all): what the old photo blocks drew
    (`drawnAs`/`_drawn_as`); `tile_size` s/l (`sb-tiles-*`, 140px/340px+
    vs 220px). One uploaded image draws as a single picture
    (`singleUpload`/`_single_upload`) with `image_size` small 320 / medium
    480 / unset fill (`sb-img-*`) and `caption`.
  - `fit`: equal squares, `sb-fit-<n>` columns, `sb-fit-p<n>` on phones
    (`fitColumns`/`_fit_columns`: ≤6 / ≤3, about the square root, fewest
    gaps in the last row).
  - `carousel`/`auto` (`data-carousel`, every `seconds` 2-60, else 5;
    `carouselMs`/`_carousel_ms`): one row of 4:3 tiles, 1-4 by width
    (`sb-carousel`, container query). `arrows` (`CAROUSEL_CONTROLS`):
    unset ‹ › (`data-carousel-go`), `off`, `dots` (empty
    `sb-carousel-dots` + `sb-carousel-dotted` that SITE_SCRIPT fills),
    `both`. One timer finds carousels each tick, so preview swaps work.
  - Album photos open in a **lightbox** (`data-lightbox` links; SITE_SCRIPT
    builds one `<dialog class="sb-lightbox">` with ‹ › and arrow keys,
    scoped to the block; plain links without JS); videos play in place;
    album cards link to album pages (`albumItem`, `albumCards`). The
    preview opens album pages in place (`albumPages`, Preview.jsx's
    album bar).

  `image_align` left/center/right (`sb-imgal-*`; grids become fixed tiles).
  Older blocks keep `width` narrow/wide/full (`imageOwnWidth`/
  `_image_own_width`) unless they had a Content width. Picking a photo
  opens the crop tool (`crop: "any"`).
- **Video** (`video`): the only `<iframe>`, built from the 11-character ID
  and start (`youtube_video`/`youtubeVideo`) as
  `youtube-nocookie.com/embed/...`. In the preview (no origin) both draw
  the thumbnail (`i.ytimg.com/vi/<id>/hqdefault.jpg`) and "Plays on the
  published site".
- **Custom HTML** (`html`): `sanitize_html`/`sanitizeHtml` (same tokenizer)
  keeps allowlisted tags (headings, text, lists, tables, links, images)
  and a few attributes (URLs checked, numbers digits only); no
  class/style/id/on*; script/style/iframe/svg/form dropped with contents;
  unknown tags keep their text; unclosed tags closed.
- **Markdown** (`markdown`/`_markdown`: Content text, Features, old
  Text/CTA): paragraphs (newline = `<br>`), `#`-`###` as h2-h4, `-`/`1.`
  lists, `>`, fenced code, `---`, bold/italic/strike/code, `[text](url)`
  (checked), backslash escapes; `<` always escaped. Not for club data.
- **Features**: columns under a rule, or cards when the club has a Card color
  (`--sb-card-pad`; staff and the lead story too); `fold: true` makes cards with title
  and text `<details>` (the old `collapse`, on by default, is ignored).
- **Staff** without a photo show initials (`initials`/`_initials`).

Data blocks read `ctx` (`news`, `schedule`, `teams`, `players`, `staff`,
`albums`, `today`), not props: the editor passes club state, the publish
Lambda queries the tables.

## Page

- **Menu** (`navItems`/`nav_items`): pages in order; dividers are lines or
  labels; a child page sits in a sub-menu under the page before
  (`sb-nav-group`/`sb-nav-sub`: drop-down in the top header, open and
  indented in sidebars and the phone menu).
- **Table of contents** (`toc`, on unless "off"): 3+ headed blocks
  (`TOC_MIN`) add "On this page" (`tocNav`/`_toc_nav`; sections get
  `id="sb-<block id>"`, `<main>` in `sb-toc-wrap`): a sticky left column at
  1200px+ with the top header, else a bar. With the top header,
  `sb-has-toc` shifts header, title band and footer to line up.
- **One script**: pages carry only `SITE_SCRIPT` (both ports): phone menu
  below 720px, team filters, calendars, paging, popups, Spotlight,
  carousels, the lightbox. Things hide only once it ran (`html.sb-js`).
  User content never adds script; safety tests count `<script`.
- **Analytics** (Club Info `analytics_ga` `G-…`, `analytics_pixel`
  digits; `analyticsIds`/`analytics_ids` re-check them): published pages
  only (never the preview) add the GA gtag and/or Meta Pixel snippets
  after SITE_SCRIPT (`analyticsTags`/`_analytics_tags`), and the cookie
  policy (`cookiePolicy`/`cookie_policy`) names them.

## Published layout

Sites bucket: `<slug>/index.html`, `<slug>/<path>/index.html`,
`<slug>/photos/<album_id>/index.html`, shared `_assets/site.css` (`shared/site.css`
minified by `npm run build`; inlined as is in the preview) and `_assets/404.html`,
`uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing writes every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
write.
