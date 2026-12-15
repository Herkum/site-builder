# Rendering

Both renderers (`frontend/src/render/render.js` and
`backend/functions/publish/renderer.py`) must stay identical, so these
notes load for every edit.

A block that renders new club data must also add it to the publish
Lambda's `_club_data` and `_fingerprint`, or saves won't refresh live
sites ("Publishing and automatic updates" in backend/CLAUDE.md).

One block model, rendered by two ports of the same code:
`frontend/src/render/render.js` (editor preview) and
`backend/functions/publish/renderer.py` (publishing).
`backend/tests/test_renderer_parity.py` runs both on the same fixtures
and requires byte-identical output, so the preview is exactly what goes
live. Both escape every user string, allow only `http(s)`/`mailto`/`tel`/
relative URLs, and treat unexpected prop types as empty.

The **Custom HTML** block (`html`) takes the club's own HTML and keeps
only safe markup (`sanitize_html` / `sanitizeHtml`, the same tokenizer in
both renderers): an allowlist of tags (headings, text, lists, tables,
links, images), a few attributes per tag (URLs through the usual safe-URL
check, numbers as digits), no class/style/id/on* attributes, and
script/style/iframe/svg/form and the like dropped with their contents.
Unknown tags keep their text; unclosed tags are closed. The parity test
runs a pile of hostile samples through both.

**Schedule calendar view** shows one month at a time (every month from
the first item's to the last's; it opens on today's month or the nearest
end), changed with ‹ › or the arrow keys (SITE_SCRIPT, `data-cal-hidden`);
without JavaScript every month shows. Schedule and News blocks no longer
offer "How many" or "Days ahead" in the editor (those move to the club's
admin settings); blocks that already have `limit`/`days` still use them.
News & Events blocks always page their stories (6 a page, or a block's
old `limit`) and show only current ones: a story shows from its "Goes
up" `date` to its "Comes down" `end_date`; there's no "Older news" view
any more. Events drop off once their last day has passed.

**Header & footer** live in `theme` too: `header_style` (`bar`, the
original header, or `banner`: the accent color behind a large logo, the
name, and `header_tagline`, with `header_logo_size`; not with the side
menu),
and `footer_contact` / `footer_socials` (`"on"`: the club's email and
phone, and social links, from Club Info). The Privacy policy and Terms
links (to the pages made from Club Info's `privacy`/`terms` text) show
in every footer when set. The defaults render the
original header and footer byte for byte. **Header settings** (Website Style > Header) split the header into
its own choices once a club edits it (`header_custom: "on"`; until then
`header_style`'s bar or banner renders byte for byte): `header_bg` (page = no fill,
light, accent, secondary, or a hex color) and `header_text` (auto = the
text color on page/light and white on others, text, white, accent,
secondary, or hex), written as `--sb-hdr-bg`/`--sb-hdr-text` on the header, `header_title_size` s/m/l, `header_title_align` left/center,
`header_icon` on/off with `header_icon_size` s/m/l and `header_icon_place`
(title, or `corner`: with a centered title, the icon at the left edge;
not in the side menu or on phones), `header_links` beside /
below the title (top header only), and the tagline (`HEADER_SETTINGS` in
both renderers, `sb-hdr-*` classes). The editor seeds them from the old
bar or banner on the first change (`headerSeed`). The Sign-in link's place
(`header_signin`: "" in the page links, `header`/`both` also in the top
band of Header + side menu, `hidden`) and words (`header_signin_label`:
Sign in / Sign up / Sign in / Sign up; all open the same sign-in page)
apply with or without `header_custom`.

**Text styles and block layout** live in `theme` (drafts until Publish):
one size scale for headings and the site title (`h1_scale`/`h2_scale`/
`h3_scale`, `HEADING_SCALE`; defaults H1 xl, H2 l, H3 m, their original
sizes, so the same choice is the same size on each; the older `h*_size`
applies until a scale is set), the site title (the club name in the header: `title_weight`, `title_font`,
`title_case`, `title_color` ("auto" = the header's text color), with its
size the header's `header_title_size`), per-element size, weight, font,
case, and color for H1-H3 (a font is `heading`, the default, `body`, or any
key of `FONTS`: `FONT_CHOICES`; the page loads those fonts too,
`pageFamilies`/`page_families`), body size,
link color/underline, button color/text color/shape/case, heading letter spacing,
and the default block alignment, width, and spacing. The renderers
(`STYLE_VARS`, `style_vars`/`styleVars`) write only *changed* values as
`--sb-*` variables, which `shared/site.css` reads with the original look
as each fallback, so a site that never sets them renders exactly as
before. Each block can override the layout with `layout_width`,
`layout_spacing`, and `layout_background` props (empty = site default);
sections get `sb-lay-*` classes only for non-default choices. **Text
alignment** (`content_align`, set in the block's Content section; empty =
the site's `block_align`) lines up the heading, text, and buttons as
`sb-lay-<align>`; a block from before it keeps its older `layout_align`.
**Block alignment** (the site's `block_position` center / left / right,
centered by default; a block's `layout_position` left / center / right, empty
= the site's) moves the block's column, background box included, against the
page's standard 1080px column (`sb-pos-*`); it shows when the block is
narrower than the page. Left and Right also move the block's text column
(`.sb-narrow`, `.sb-content-body`, `.sb-rich`, `div.sb-video`, the Image's
`.sb-figure`) at any width, and a Contact block's details shrink to their
own width so they can move. Blocks that fill the column (cards, tables)
can't move at Normal or Wide. The Video block's section and its player
share the class `sb-video`, so the player's rules are `div.sb-video`. Content width is narrow, normal, or wide (a block's old
`full` falls back to the site default). The Hero keeps its own alignment.
The Image takes the standard Layout width too; an Image block from before
keeps its own `width` (narrow / wide / full, `imageOwnWidth`/
`_image_own_width`) until a Layout width is set, and the editor shows it as
the nearest one (narrow, normal, wide). Picking a photo for it opens the
crop tool with a Shape choice (Original, Landscape, Wide, Square, Portrait:
`crop: "any"` on the image field, `shapes` in CropDialog). Its `image_size`
(`small` 320px / `medium` 480px; unset = Large, filling the width) caps the
picture for headshots and logos (`sb-img-*`); Block alignment places it.
Every value is from a fixed list or a hex color, never typed CSS. A
Columns block (blocks side by side, stacking on phones) is planned next.

The **Contact** block shows the club's email, phone, street address (a
Google Maps link), mailing address, and social links (as icons), always
from Club Info (an older block's own email, phone, and address are
ignored); `show` (a list) picks which, and `layout` is
list, cards, or one line (blocks from before `show` render as they did).
Staff have their own **Staff** block (`staff`: who, layout cards / list /
table, and which fields); a Contact block's old `staff` setting still
renders and stays editable where it's set. Staff privacy holds either
way: only `show_on_site` people, and email only with `show_email`.

The **Content** block (`content`) is one block, every part optional: a
heading (`heading_size`: `small` h3, unset h2, `large` the page's
h1; the older `xlarge`, no longer offered, still renders bigger; every
other block's heading takes the same three sizes, `blockHeading`/
`_block_heading`, added to each block's Heading field in blockTypes.js; icons beside the heading, `inline: true` in
blockTypes.js), `text` (Markdown), a button (`show_button` toggle; blocks from before it show
one when it has text), and a full-width background photo (`image`, no longer
offered: the editor shows it only where it's set; new blocks use the
standard Background). With a sponsor (`sponsor_on`), the heading
spans the block (`sb-content-head`) and the text and button share the row
under it with the sponsor card, each card marked "Sponsored" at its
bottom (`sb-sponsored-label`; the Sponsors block's cards aren't). Alignment, spacing, and
background come from its Layout. It replaces the older `hero`, `text`, and
`cta` blocks, which still render for pages that have them and convert on
first edit (`becomes(props)` in blockTypes.js maps their fields: a Hero
becomes a large, centered, roomy Content block; a Call to action a
centered one on a light panel).

**Block backgrounds** (Layout): `layout_bg_on` turns on a panel around
the block's content (`_panel`/`panel()`): a color (`layout_bg_color`
light / accent / secondary / custom with `layout_bg_hex`) or a darkened photo
(`layout_bg_kind` photo, `layout_bg_photo`), with an optional border
(`layout_border`) and rounded corners (`layout_rounded`; `layout_radius`
`small` 8px / unset 16px / `large` 28px). The older
full-width `layout_background` still renders where it's set.

**Schedule & News** (`feed`) is the one block for club dates and stories;
it replaced the Schedule and News & Events blocks (hidden in the editor,
still rendered, converted on first edit by `feedFromOld` in blockTypes.js;
saved pages were converted by `backend/scripts/convert_feed_blocks.py`).
`types` picks any of `games` (upcoming), `results` (past games),
`practices` and `events` (upcoming), and `news` (current stories); `team`
one team or all (club-wide events and stories always show), with the team
filter unless `team_filter` is "off". Layouts: `list`, `cards`, `featured`,
`compact` (upcoming items first, soonest first, then past results and
stories, newest first: `upcomingFirst`/`upcoming_first`, which the table
uses too; games
become posts with a Game / Result / Practice tag and their tags and score
as `extra`), `table` (by month), and `calendar` (stories as rows of kind
`news`, which isn't a game); `calendar` "list"/"calendar" adds a List /
Calendar switch. Every item reads title first, then its tag, date (MM/DD/YYYY,
`numericDate`/`_numeric_date`) and time (`postWhen`), then its location
(`postWhere`, `sb-post-where`); the table's columns are Event, Date, Time,
Team, Location. Items on the same day go by start time (`byDateTime`/
`_by_date_time`). Every item opens a popup with all its details
(`postDialog`: title, tags and score, the team on a one-team block, date
and time, the place with its map link (`place_html`, from `gameLocation`),
the full text, More info, and the album): the **List** shows the title with its tag, the date and
time, the place, and the first paragraph (`sb-post-brief`); **Compact** is
one line per item: the title cut short to fit, its tags, the date and
time, and a snippet of its text (`sb-post-snippet`) in the room left (no
place: it's in the popup); the **Table** keeps Date, Time, Team, and Location
on one line (`sb-col-*` classes) so Event wraps;
the **Calendar** shows each item as its start time, team, and tag
(`calendar(..., popup)`, `sb-cal-link`, popups `sb-dlg-<block>-cal-<id>`). Every layout but the calendar pages (6, or 10 for the
table; an old block's `limit` sets the size). The fingerprint records the
order (`feed_order`).
Result and Practice pills are soft by default (a tint of the text color,
words in the text color); given a color, the renderers also write
`--sb-tag-result-text`/`--sb-tag-practice-text` so their words follow
the tags' text color. Each kind's pill has its own class (`sb-tag-game/result/practice/event/
news`) and color: Website Style's `tag_*_color` ("auto" = site.css's
default per kind) and `tag_text_color`; the team filter's selected button
uses `filter_color`/`filter_text_color` ("auto": the site's button
colors). Every team the website names (rows, cards, the team filter,
Roster headings, the older Schedule block) shows its division too, "Black
(14U)" (`teamName`/`_team_name`), as the editor's `teamLabel` does. The
team filter is a button per team, or a "Team" drop-down once there are
more than 3 (`teamFilter`/`_team_filter`, `TEAM_BUTTONS_MAX`; SITE_SCRIPT's
`showTeam` runs both).

**News & Events order** (the older block): with Show "Events & news" the block is one
list (no "Upcoming events" / "News" headings), closest to `ctx.today`
first on either side, an event under way counting as today, and the
event first on a tie (`byToday`/`by_today`); it pages like news. The
fingerprint records that order (`by_today`), since it shifts day by day.

**News & Events popups**: in the cards, featured, and compact layouts a
story or event opens a `<dialog>` (rendered into the page, opened by
`SITE_SCRIPT` from `data-dialog`) with the whole item (photo, date and
place, full text, an event's "More info" link) and its album (up to 12
thumbnails and a link to the album page). Without JavaScript the title
still links to the "Link to" page. The List layout shows items in full.

**Schedule Calendar view** (`calendar`: `list` or `calendar` first) adds a
List / Calendar switch (SITE_SCRIPT) and month grids of the same rows
(`_calendar`/`calendar()`), each a `.sb-month-group` so the team filter
applies; phones get a list of the busy days. **Schedule paging**
(`paging: on`) pages the Schedule list (all rows, "How many" per page, 10
if All; Earlier / Later, or Newer / Older for results), with buttons run
by SITE_SCRIPT; the calendar isn't paged. The
script counts only rows the team filter left and starts again at page 1
when it changes. Without JavaScript all of these just show everything.

**Schedule "Days ahead"** (`days`: 7/14/30/60/90) hides rows later than
today + N days. The publish fingerprint records which of those windows
each upcoming game is in (`days_window`), so the nightly refresh
republishes when a game enters one.

**Markdown** in block text (`markdown`/`_markdown`): the Content block's
text, Features cards, and the older Text and Call to action blocks take
a small, safe subset (paragraphs with single line breaks kept as `<br>`,
`#`-`###` headings as h2-h4, `-`/`1.` lists, `>` quotes, fenced code,
`---` rules; bold, italic, strike, code, `[text](url)` links through the
usual URL check, backslash escapes). No raw HTML: `<` is always escaped.
The Custom HTML block and club data (news, bios, event details) don't
use it. The parity test runs a pile of edge cases through both ports.

The **Features** block's cards are collapsible unless `collapse` is
`false` (unset counts as on): a card with both a title and text renders
as `<details>`, title in the `<summary>`, so it opens without any script.

The **Image & photos** block (`image`) is one picture, or with `source`
(`upload` / `album` / `albums`) exactly what the Photos block shows, drawn
by the same renderers (the parity test checks the two match). The Photos
block is retired into it: hidden in the editor, still rendered, and an
Image block with its source on first edit (as are gallery / album /
albums). "Several photos" uploads many images at once (`ImagesField`,
`type: "images"`, items `{src, alt}`). **Image alignment** (`image_align` left /
center / right; unset keeps the original look: one picture centered,
photo grids filling the width) puts the picture and its caption, or each
row of photos, to that side (`sb-imgal-*` on the section: photo grids
become fixed-size wrapping tiles so the last row aligns too).

The **Photos** block (`photos`, retired) covers every photo grid: `source` is
`upload` (photos uploaded into the block), `album` (one album), or
`albums` (all albums as cards). It renders through the older `gallery`,
`album`, and `albums` renderers, byte for byte, so blocks of those types
already on pages keep working; the editor no longer offers them, shows
them as Photos (`hidden`, `becomes` in blockTypes.js), and turns one
into a Photos block on its first edit.

The **Video** block (`video`) is the only thing that puts an `<iframe>`
on a page: it takes just the 11-character video ID (and a start time)
from a YouTube link (`youtube_embed` / `youtubeEmbed`) and builds the
`youtube-nocookie.com/embed/...` URL itself, so a link can't embed any
other site. The editor preview is a sandboxed iframe with no origin,
where YouTube's player won't load (it now refuses embeds that don't say
which site they're on), so with `preview` both renderers draw the video's
thumbnail (`i.ytimg.com/vi/<id>/hqdefault.jpg`), a play button, and
"Plays on the published site" instead; published pages get the player.

**Header kept in place** (`header_fixed`: "" = the layout's default, on
for Header + side menu and off for the top header; `headerFixed`/
`header_fixed` add `sb-header-fixed` to `<body>`): the top header is
sticky; Header + side menu pages wrap `<main>` and the footer in
`<div class="sb-page">`, and on wider screens the body fills the window
and only `.sb-page` and a long sidebar scroll. The side menu's sidebar
always stays put. Phones scroll normally.

**Table of contents** (`toc`: on unless "off", Website Style > Header >
Menu): on a page with three or more blocks that have a heading (`TOC_MIN`),
an "On this page" list links to each (`tocNav`/`_toc_nav`; those blocks'
`<section>`s get `id="sb-<block id>"`), and the page's `<main>` is wrapped
in `<div class="sb-toc-wrap">`. With the top header it's a sticky column
on the left at 1200px and wider; with a side menu, Header + side menu,
and on narrower screens, a bar along the top of the content (sticky
beside a sidebar).

**The menu** (`navItems`/`nav_items`): each shown page's link in order; a
divider page is a line or a label, and a child page goes in a sub-menu
under the page before it (`sb-nav-group` / `sb-nav-sub`: a CSS drop-down
on hover or focus in the top header, always open and indented in sidebars
and the phone menu). Without dividers or children it's the original list.

Published pages carry exactly one script, the platform's own
`SITE_SCRIPT` (in both renderers): below 720px it hides the page links
behind a Menu button, like basketball-website's `initNavToggle`, and it
runs the Schedule block's team filter. Things only hide once it has run
(`html.sb-js`), so nothing breaks without JavaScript. User content never adds script; the safety tests count
`<script` tags.

Published layout on the sites bucket: `<slug>/index.html`,
`<slug>/<path>/index.html`, `<slug>/photos/<album_id>/index.html` (one
per photo album), shared `_assets/site.css` (from
`shared/site.css`, also inlined into the preview) and `_assets/404.html`,
and `uploads/<sub>/<uuid>.<ext>`. A CloudFront Function maps `/x/` to
`/x/index.html` and redirects `/x` to `/x/`. Publishing rewrites every page
with `Cache-Control: no-cache` and deletes keys under `<slug>/` it didn't
just write (deleted or renamed pages).

Data blocks read club data from `ctx` rather than block props: the
News & Events block (`ctx.news` stories plus `ctx.schedule` events,
`ctx.today`; layouts list/cards/featured/compact) and the Contact block's staff list (`ctx.staff`). The
editor passes its club state to the preview; the publish Lambda queries
the tables. The Schedule block (`ctx.schedule`, `ctx.teams`, `ctx.today`;
layouts table/cards/compact, one team or all with a team filter) works the
same way, as does the Roster block (`ctx.players` and `ctx.teams`, public
fields only; `teams` is the list of teams to show, in order, each under its
name when there are two or more; older blocks' single `team` still works;
table or cards (square photos), height/weight only when the block's `size`
is `show`; in the table each name opens a popup with the player's photo,
details, and bio, as News & Events popups do),
and the Photo albums / Photo album blocks (`ctx.albums`). Cards and
compact rows in News & Events link through a title link that CSS
stretches over the card, so the Photos link can sit inside (links can't
nest).

Adding a block type: fields/defaults in `frontend/src/blockTypes.js`, a
renderer in **both** `render.js` and `renderer.py`, CSS in
`shared/site.css`, and a fixture in `test_renderer_parity.py`.
