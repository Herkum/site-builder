// COPY of frontend/src/blockTypes.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { teamLabel } from "../../../frontend/src/teams.js";
import { FEED_DEFAULT_TYPES } from "./render/render.js";

// Each block type's form fields and starting props. Looks live in the
// renderers; a new type also needs both renderers, a parity case and a kind
// in "Add a block" (builder/blockKinds.js).
// A field's `group` "button" or "banner" puts it under the settings' "more"
// (BlockSettings.jsx); `onOff: [on, off]` draws a two-way choice as a switch;
// `emptyIsAll`: a checklist with nothing picked means every choice.

// Sponsor levels for block fields, as the sponsors Lambda's default.
const sponsorLevels = (club) => (club.sponsor_tiers || ["Banner", "Court", "Friend of the Program"]).map((t) => [t, t]);

// Block text fields that take Markdown (renderers' markdown()).
const MARKDOWN_HINT = "Markdown: **bold**, *italic*, [link](https://…), - lists, 1. numbered, # headings, > quotes. Blank line = new paragraph.";

// An Images block with exactly one picture (drawn as a single picture
// when shown in full, as render.js singleUpload).
const singleImage = (p) => (Array.isArray(p.images) ? p.images.filter((i) => i?.src) : []).length === 1;

export const BLOCK_TYPES = {
  // Content: heading, text, button, all optional; alignment, spacing, and
  // tint in Layout. Replaces hero/text/cta (see becomes).
  content: {
    label: "Text",
    description: "A heading, text, and an optional button",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "text", label: "Text", type: "textarea", rows: 6, hint: MARKDOWN_HINT },
      {
        name: "show_button",
        label: "Show a button",
        type: "checkbox",
        onOff: [true, false],
        group: "button",
        // Blocks from before this toggle show a button when it has text.
        fallback: (p) => !!p.buttonText,
      },
      {
        name: "banner",
        onOff: ["on", "off"],
        label: "Club-color banner",
        type: "select",
        group: "banner",
        // Unset: on for the block that opens a page (render.js isBanner). The
        // switch shows which it is (BlockSettings).
        options: [
          ["on", "On"],
          ["off", "Off"],
        ],
        hint: "Fills this block with your primary color and your sport's field or court (Club Info › Sport).",
      },
      {
        name: "next_game",
        onOff: ["", "off"],
        label: "Next game",
        type: "select",
        group: "banner",
        options: [
          ["", "Show"],
          ["off", "Hide"],
        ],
        hint: "The club's next game, under the banner.",
        showIf: (p) => p.banner !== "off",
      },
      { name: "buttonText", label: "Button text", type: "text", half: true, group: "button", showIf: (p) => p.show_button === true },
      { name: "buttonUrl", label: "Button link", type: "url", half: true, group: "button", showIf: (p) => p.show_button === true },
    ],
    defaults: {
      heading: "About",
      heading_size: "",
      text: "Tell visitors who you are and what you offer.",
      show_button: false,
      buttonText: "",
      buttonUrl: "",
    },
  },
  hero: {
    label: "Text",
    hidden: true,
    // Banner -> large heading, text from the subheading, its alignment and
    // big padding as Layout, its photo as a photo Background.
    becomes: ({ image, ...p }) => ({
      type: "content",
      props: {
        ...p,
        ...(image ? { layout_bg_on: true, layout_bg_kind: "photo", layout_bg_photo: image } : {}),
        heading_size: "large",
        text: p.subheading || "",
        layout_align: p.layout_align || (p.align === "left" ? "left" : "center"),
        layout_spacing: p.layout_spacing || "roomy",
      },
    }),
    description: "Big headline with an optional button and background photo",
  },
  text: {
    label: "Text",
    hidden: true,
    becomes: (p) => ({ type: "content", props: { ...p, text: p.body || "" } }),
    description: "A heading and paragraphs",
  },
  // Images uploaded here (one shown in full is drawn as a single picture),
  // one photo album, or every album (`source`), shown all at once, as a
  // square grid that fits, or in a carousel (`display`). Blocks from before
  // with one image and no source still draw it
  // (backend/scripts/convert_old_settings.py switched saved ones).
  image: {
    label: "Photos",
    description: "Images, a photo album, or all albums, in a grid or a carousel",
    fields: [
      {
        name: "source",
        label: "Show",
        type: "select",
        options: [
          ["upload", "Images"],
          ["album", "Photo album"],
          ["albums", "Photo albums"],
        ],
      },
      {
        name: "display",
        label: "Display",
        type: "select",
        options: [
          ["", "Show all images"],
          ["fit", "Fit all the images in the block (a square grid)"],
          ["carousel", "Carousel (moves when visitors use its controls)"],
          ["auto", "Auto-scrolling carousel (moves on by itself)"],
        ],
        icons: { "": "display-all", fit: "display-fit", carousel: "display-carousel", auto: "display-auto" },
        showIf: (p) => !!p.source,
      },
      {
        name: "arrows",
        label: "Scrolling",
        type: "select",
        options: [
          ["off", "None (visitors swipe or scroll it)"],
          ["", "Arrows (‹ › at the sides)"],
          ["dots", "Indicators (a dot for each stop, under it)"],
          ["both", "Arrows and indicators"],
        ],
        icons: { off: "scroll-off", "": "scroll-arrows", dots: "scroll-dots", both: "scroll-both" },
        hint: "How visitors move the carousel. Indicators show where it is and jump to a spot; they hide when every picture fits.",
        showIf: (p) => p.display === "carousel" || p.display === "auto",
      },
      {
        name: "seconds",
        label: "Seconds per move",
        type: "number",
        min: 2,
        max: 60,
        placeholder: "5",
        hint: "How long each stop shows before it moves on one picture (2 to 60; blank = 5). It waits while a visitor points at or uses it, and only moves when there are more pictures than fit.",
        showIf: (p) => p.display === "auto",
      },
      {
        name: "tile_size",
        label: "Image size",
        type: "select",
        options: [
          ["s", "Small (140px and up)"],
          ["", "Medium (220px and up)"],
          ["l", "Large (340px and up)"],
        ],
        icons: { s: "img-small", "": "img-medium", l: "img-large" },
        hint: "Each picture is at least this wide, and grows to fill the row.",
        showIf: (p) => !!p.source && !p.display && !(p.source === "upload" && singleImage(p)),
      },
      { name: "heading", label: "Heading", type: "text", showIf: (p) => p.source === "upload" || p.source === "albums" },
      {
        name: "image_align",
        label: "Image alignment",
        type: "select",
        options: [
          ["", "Default"],
          ["left", "Left"],
          ["center", "Centered"],
          ["right", "Right"],
        ],
        icons: { "": "default", left: "align-left", center: "align-center", right: "align-right" },
        hint: "Where the picture, or each row of photos, sits. Default: one picture centered, photos filling the width.",
      },
      {
        name: "images",
        label: "Photos",
        type: "images",
        showIf: (p) => p.source === "upload",
      },
      {
        name: "album",
        label: "Album",
        type: "select",
        options: (club) => [["", "Choose an album…"], ...(club.albums || []).map((a) => [a.album_id, a.title])],
        hint: "Albums are made in Content > Photos. It shows the album's title and updates when the album is saved.",
        showIf: (p) => p.source === "album",
      },
      {
        name: "limit",
        label: "How many",
        type: "select",
        options: [["", "All"], ...["1", "2", "3", "4", "6", "8", "12"].map((n) => [n, n])],
        showIf: (p) => p.source === "albums",
      },
      // A picked photo opens the crop tool, where its shape is chosen too.
      { name: "src", label: "Image", type: "image", crop: "any", showIf: (p) => !p.source },
      // One image shown in full (or an older one-image block): its size.
      {
        name: "image_size",
        label: "Image size",
        type: "select",
        options: [
          ["small", "Small"],
          ["medium", "Medium"],
          ["", "Large"],
        ],
        icons: { small: "img-small", medium: "img-medium", "": "img-large" },
        showIf: (p) => !p.source || (p.source === "upload" && !p.display && singleImage(p)),
        hint: "Small and Medium suit headshots and logos; Large fills the block. Image alignment places a smaller picture.",
      },
      { name: "alt", label: "Description", type: "text", hint: "Read aloud by screen readers", showIf: (p) => !p.source },
      { name: "caption", label: "Caption", type: "text", showIf: (p) => !p.source || (p.source === "upload" && !p.display && singleImage(p)) },
      // Its size is the standard Width in Layout. Blocks from before keep
      // their own `width` until a Layout width replaces it (BlockSettings).
    ],
    defaults: { source: "upload", images: [] },
  },
  features: {
    label: "Highlights",
    description: "Reasons, services or highlights, side by side",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "fold",
        group: "cards",
        label: "Fold up to their titles",
        type: "checkbox",
        onOff: [true, false],
        hint: "Visitors open a card to read its text. Cards without both a title and text always show in full.",
      },
      {
        name: "items",
        group: "cards",
        label: "Cards",
        type: "list",
        itemLabel: "Card",
        // Each card folds to its title in the editor.
        collapsible: true,
        fields: [
          { name: "title", label: "Title", type: "text" },
          { name: "text", label: "Text", type: "textarea", hint: MARKDOWN_HINT },
        ],
        newItem: { title: "New card", text: "" },
      },
    ],
    defaults: {
      heading: "What we offer",
      items: [
        { title: "First thing", text: "A short description." },
        { title: "Second thing", text: "A short description." },
        { title: "Third thing", text: "A short description." },
      ],
    },
  },
  // Photos, gallery, album, and albums are retired into Image: they still
  // render and become an Image with that source on first edit.
  photos: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: p.source || "upload" } }),
    description: "Photos uploaded here, one album's photos, or all your albums",
  },
  gallery: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: "upload" } }),
    description: "A grid of photos uploaded to this block",
  },
  cta: {
    label: "Text",
    hidden: true,
    // Centered, on a light Background panel, as the Call to action was.
    becomes: (p) => ({
      type: "content",
      props: { ...p, layout_align: p.layout_align || "center", layout_bg_on: true },
    }),
    description: "A highlighted band with a button",
  },
  contact: {
    label: "Contact",
    description: "Email, phone, addresses, and social links, all from Club Info",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      // Display and what to show are in Content, as on the other blocks.
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["list", "List"],
          ["cards", "Cards, side by side"],
          ["inline", "One line"],
        ],
      },
      {
        name: "show",
        label: "Show",
        type: "checklist",
        options: [
          ["email", "Email"],
          ["phone", "Phone"],
          ["street", "Street address (links to Google Maps)"],
          ["address", "Mailing address"],
          ["socials", "Social links (from Club Info)"],
        ],
        // Blocks from before this setting show these.
        fallback: ["email", "phone", "address"],
      },
    ],
    defaults: { heading: "Contact", show: ["email", "phone", "street", "socials"], layout: "list" },
  },
  payments: {
    label: "Ways to pay",
    description: "Ways to pay or donate (from Club Info's payment methods)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      // Display as picture cards, as the other blocks show it.
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards"],
          ["list", "List"],
        ],
      },
      {
        name: "purpose",
        label: "Show",
        type: "select",
        dropdown: true,
        options: [
          ["", "Every payment method"],
          ["donation", "Ways to donate"],
          ["support", "Ways to make support payments"],
        ],
        hint: "Add payment methods, and what each is for, in Club Info.",
      },
      {
        name: "online",
        onOff: ["on", ""],
        label: "Give online button",
        type: "select",
        options: [
          ["", "No"],
          ["on", "Yes"],
        ],
        hint: "Visitors sign in, then give by card (donations for non-profit clubs, else support payments). Test mode until Stripe.",
      },
      { name: "buttonText", label: "Button text", type: "text", showIf: (v) => v.online === "on", hint: "Blank = Give online." },
    ],
    defaults: { heading: "Ways to give", purpose: "donation", layout: "cards" },
  },
  registration: {
    label: "Registration",
    description: "Your programs open for registration, with dates, prices and divisions, and a Register button (from the Registration action)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards"],
          ["list", "List"],
        ],
      },
      {
        name: "include",
        label: "Also show closed programs",
        type: "select",
        onOff: ["all", ""],
        options: [
          ["", "Open and opening soon"],
          ["all", "Also closed ones"],
        ],
        hint: "Draft programs never show.",
      },
      {
        name: "show",
        label: "Show on each program",
        type: "checklist",
        options: [
          ["season", "Season"],
          ["dates", "Registration dates"],
          ["price", "Price"],
          ["divisions", "Divisions and schedule"],
          ["summary", "Description"],
          ["location", "Location"],
        ],
        fallback: () => ["season", "dates", "price", "divisions", "summary", "location"],
      },
      { name: "buttonText", label: "Button text", type: "text", hint: "On open programs; it opens your club's sign-in, then Registration. Blank = Register." },
      { name: "note", label: "Text under the programs", type: "textarea", rows: 3, hint: `Optional. {{club.email}} becomes your club's email. ${MARKDOWN_HINT}` },
    ],
    defaults: {
      heading: "Register",
      layout: "cards",
      buttonText: "Register",
      note: "Sign in with the email the club has for your family. New to the club? Email us at {{club.email}}.",
    },
  },
  store: {
    label: "Store",
    description: "Things your club sells (from Transactions › Store), each with a Buy button: buyers sign in and pay online",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards"],
          ["list", "List"],
        ],
      },
      { name: "buttonText", label: "Button text", type: "text", hint: "Blank = Buy." },
      { name: "note", label: "Text under the items", type: "textarea", rows: 3, hint: `Optional, e.g. when orders are handed out. ${MARKDOWN_HINT}` },
    ],
    defaults: { heading: "Club store", layout: "cards", buttonText: "Buy", note: "Orders are handed out at practice." },
  },
  packages: {
    label: "Sponsor packages",
    description: "Your sponsor levels with price, what's offered, and benefits, to invite new sponsors (from the Sponsors action)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards"],
          ["list", "List"],
        ],
      },
      {
        name: "levels",
        label: "Levels",
        type: "checklist",
        options: sponsorLevels,
        emptyIsAll: true,
        hint: "Which levels to show. With all of them on, new levels show too. A level shows until its end date, so next season's can be bought ahead.",
      },
      {
        name: "show",
        label: "Show on each package",
        type: "checklist",
        options: [
          ["dates", "Timeframe"],
          ["price", "Price"],
          ["description", "What's offered"],
          ["benefits", "Benefits"],
        ],
        fallback: () => ["dates", "price", "description", "benefits"],
      },
      {
        name: "online",
        onOff: ["on", ""],
        label: "Buy online buttons",
        type: "select",
        options: [
          ["", "No"],
          ["on", "Yes"],
        ],
        hint: "A Buy button on each level with a price. Buyers sign in, pay by card and become your Sponsor; their logo, link and message show once an Admin approves them (Tasks). Test mode until Stripe.",
      },
      { name: "buyText", label: "Buy button text", type: "text", showIf: (v) => v.online === "on", hint: "Blank = Buy." },
      { name: "buttonText", label: "Button text", type: "text", hint: "One button under the packages, e.g. Become a sponsor. Leave empty for none.", half: true },
      { name: "buttonUrl", label: "Button link", type: "url", hint: "e.g. mailto:{{club.email}} or a sign-up form.", half: true },
      { name: "note", label: "Text under the packages", type: "textarea", rows: 3, hint: `Optional. {{club.email}} becomes your club's email. ${MARKDOWN_HINT}` },
    ],
    defaults: {
      heading: "Become a sponsor",
      layout: "cards",
      buttonText: "Become a sponsor",
      buttonUrl: "mailto:{{club.email}}",
      note: "Questions? Email us at {{club.email}}.",
    },
  },
  sponsors: {
    label: "Sponsors",
    // Display and levels are in Content; then Layout, then the Button.
    description: "Your sponsors as cards, by level, or one at a time as a Spotlight (from the Sponsors action)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "thanks",
        label: "Text",
        type: "textarea",
        rows: 3,
        // Blocks from before this setting thank supporters under a Spotlight only.
        fallback: (p) => (p.layout === "spotlight" ? "Thank you for supporting {{club.name}}." : ""),
        hint: `Shown under the sponsors. {{club.name}} becomes your club's name. ${MARKDOWN_HINT}`,
      },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards: one grid of sponsor cards"],
          ["tiers", "By level: cards under each level's heading"],
          ["spotlight", "Spotlight: one sponsor at random on each visit"],
          ["carousel", "Carousel: a row of sponsors that moves on by itself"],
        ],
      },
      {
        name: "arrows",
        label: "Scrolling",
        type: "select",
        // The Image block's choices; here unset is None (blocks from before).
        options: [
          ["", "None (visitors swipe or scroll it)"],
          ["on", "Arrows (‹ › at the sides)"],
          ["dots", "Indicators (a dot for each stop, under it)"],
          ["both", "Arrows and indicators"],
        ],
        icons: { "": "scroll-off", on: "scroll-arrows", dots: "scroll-dots", both: "scroll-both" },
        hint: "How visitors move the carousel besides waiting for it. Indicators show where it is and jump to a spot; they hide when every sponsor fits.",
        showIf: (p) => p.layout === "carousel",
      },
      {
        name: "seconds",
        label: "Seconds per move",
        type: "number",
        min: 2,
        max: 60,
        placeholder: "15",
        hint: "How long each stop shows before it moves on one sponsor (2 to 60; blank = 15). It waits while a visitor points at or uses it, and only moves when there are more sponsors than fit.",
        showIf: (p) => p.layout === "carousel",
      },
      {
        name: "levels",
        label: "Levels",
        type: "checklist",
        options: sponsorLevels,
        emptyIsAll: true,
        hint: "Which levels' sponsors to show. With all of them on, new levels show too.",
      },
      {
        name: "show",
        label: "Show on each card",
        type: "checklist",
        options: [
          ["tier", "Level"],
          ["name", "Name"],
          ["kind", "Description"],
          ["message", "Message"],
        ],
        // Blocks from before this setting show everything.
        fallback: () => ["tier", "name", "kind", "message"],
        hint: "Untick what's already in the logo. The logo opens the sponsor's website when it has one. By level shows the level as headings instead. Message is the sponsor's own message, from the Sponsors action.",
      },
      {
        name: "logo_size",
        label: "Logo size",
        type: "select",
        options: [
          ["", "Small: up to 96px tall"],
          ["m", "Medium: up to 160px tall, wider cards"],
          ["l", "Large: up to 240px tall, widest cards"],
        ],
        icons: { "": "img-small", m: "img-medium", l: "img-large" },
      },
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. All sponsors. Leave empty for no button.", group: "button", showIf: (p) => p.layout === "spotlight" },
      { name: "moreUrl", label: "Button link", type: "url", group: "button", showIf: (p) => p.layout === "spotlight" },
    ],
    defaults: {
      heading: "Our sponsors",
      layout: "cards",
      levels: [],
      show: ["tier", "name", "kind"],
      logo_size: "m",
      thanks: "Thank you for supporting {{club.name}}.",
      moreText: "",
      moreUrl: "",
    },
  },
  staff: {
    label: "Coaches and staff",
    description: "Coaches and staff (from Edit Access)",
    // Everything (who, display, and what to show) is in Content; then Layout.
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "which",
        label: "Who",
        type: "select",
        options: [
          ["all", "Everyone"],
          ["coaches", "Coaches"],
          ["admins", "Admins"],
        ],
        half: true,
      },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Photo cards"],
          ["list", "Compact list"],
          ["list2", "Two columns: a compact list"],
          ["table", "Table"],
        ],
        half: true,
      },
      {
        name: "fields",
        label: "Show",
        type: "checklist",
        options: [
          ["photo", "Photo"],
          ["title", "Title"],
          ["bio", "Bio"],
          ["phone", "Phone"],
          ["email", "Email (only for people who allow it)"],
        ],
        hint: "Only people marked “Show on the website” in Edit Access appear. A table shows name, title, phone, and email.",
      },
    ],
    defaults: { heading: "Our staff", which: "all", layout: "cards", fields: ["photo", "title", "bio", "phone", "email"] },
  },
  roster: {
    label: "Roster",
    // Teams, Display, and Height and weight are all in Content; then Layout.
    description: "One or more teams' players, in the order you pick (from Teams and Players)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "teams",
        label: "Teams",
        type: "ordered",
        // The club's teams, in their Teams order (resolved by the Editor).
        options: (club) =>
          [...club.teams].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)).map((t) => [t.team_id, teamLabel(t)]),
        addLabel: "Add a team…",
        emptyText: "No teams yet: add the ones to show.",
        missingLabel: "A deleted team",
        hint: "Each team's roster shows under its name, in this order.",
        // Blocks from before this setting show their one team.
        fallback: (p) => (p.team ? [p.team] : []),
      },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["table", "Table: number, name, position, grade"],
          ["cards", "Cards: photos and bios"],
        ],
      },
      {
        name: "size",
        onOff: ["show", ""],
        label: "Height and weight",
        type: "select",
        options: [
          ["", "Don't show"],
          ["show", "Show"],
        ],
        hint: "Players are often minors; only show these if families are comfortable with it.",
      },
    ],
    defaults: { heading: "Roster", teams: [], layout: "table", size: "" },
  },
  schedule: {
    label: "Schedule",
    hidden: true,
    becomes: (p) => ({ type: "feed", props: feedFromOld("schedule", p) }),
    description: "Games, practices, and events (from Schedule & News)",
  },
  news: {
    label: "News & Events",
    hidden: true,
    becomes: (p) => ({ type: "feed", props: feedFromOld("news", p) }),
    description: "News stories and upcoming events (from Schedule & News)",
  },
  // Schedule & News (`feed`): replaced the Schedule and News & Events blocks,
  // which convert on first edit (feedFromOld).
  feed: {
    label: "Schedule & News",
    description: "Games, results, practices, events, and news stories (from Content)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "types",
        label: "Show",
        type: "checklist",
        options: [
          ["games", "Upcoming games"],
          ["results", "Results"],
          ["practices", "Practices"],
          ["events", "Events"],
          ["news", "News"],
        ],
        fallback: () => [...FEED_DEFAULT_TYPES],
        hint: "Mixed items show closest to today first (Table and Calendar go by date).",
      },
      {
        name: "team",
        label: "Team",
        type: "select",
        dropdown: true,
        // Resolved against the club's teams by the Editor.
        options: (club) => [["", "All teams"], ...club.teams.map((t) => [t.team_id, teamLabel(t)])],
        hint: "Club-wide events and news stories always show.",
      },
      {
        name: "team_filter",
        onOff: ["", "off"],
        label: "Team filter",
        type: "select",
        segmented: true,
        options: [
          ["", "On"],
          ["off", "Off"],
        ],
        hint: "Buttons on the page so visitors can show one team (when more than one team has items).",
        showIf: (p) => !p.team,
      },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards: photo grid with short previews"],
          ["featured", "Featured: one large item, the rest listed beside it"],
          ["calendar", "Calendar: a month at a time"],
          ["table", "Table: grouped by month"],
          ["list", "Fixtures: a row each, with big dates"],
          ["compact", "Compact: dates and headlines only"],
        ],
        fallback: "cards",
      },
      {
        name: "calendar",
        label: "Calendar switch",
        type: "select",
        dropdown: true,
        options: [
          ["", "Off"],
          ["list", "On: List / Calendar, list first"],
          ["calendar", "On: List / Calendar, calendar first"],
        ],
        hint: "Visitors switch between the layout above and a month calendar of the same items.",
        showIf: (p) => p.layout !== "calendar",
      },
      {
        name: "show_button",
        label: "Show a button",
        type: "checkbox",
        onOff: [true, false],
        group: "button",
        // Blocks from before this toggle show a button when it has text.
        fallback: (p) => !!p.moreText,
      },
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. Full schedule", group: "button", showIf: (p) => p.show_button === true },
      // The link stays when the button is off: cards and headlines open
      // their full story there.
      {
        name: "moreUrl",
        label: "Button link",
        type: "url",
        group: "button",
        hint: "Usually your Schedule or News page. Cards and headlines then link to their full story there.",
      },
    ],
    defaults: { heading: "Schedule & news", types: [...FEED_DEFAULT_TYPES], team: "", layout: "cards", show_button: false, moreText: "", moreUrl: "" },
  },
  albums: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: "albums" } }),
    description: "Your photo albums, newest first (from Content > Photos)",
  },
  video: {
    label: "Video",
    description: "A YouTube video",
    fields: [
      { name: "heading", label: "Title", type: "text", hint: "Shown above the video, and read out by screen readers" },
      {
        name: "url",
        label: "YouTube link",
        type: "url",
        placeholder: "https://www.youtube.com/watch?v=…",
        hint: "Paste the video's link (or a youtu.be / Shorts link). A start time like ?t=42 is kept. Other sites aren't supported.",
      },
      { name: "caption", label: "Caption", type: "text" },
    ],
    defaults: { heading: "", url: "", caption: "" },
  },
  html: {
    label: "Custom HTML",
    description: "Your own HTML: text, lists, tables, links, images (scripts and styles are removed)",
    fields: [
      {
        name: "html",
        label: "HTML",
        type: "textarea",
        rows: 14,
        hint: "Kept: headings (h2-h4), p, br, hr, b/strong, i/em, u, s, small, sub, sup, blockquote, ul/ol/li, table, a (href), img (src, alt, width, height), code, pre, div, span. Removed: scripts, styles, iframes, forms, and every class, style, id, and on… attribute. Club info tags like {{club.email}} work here.",
      },
    ],
    defaults: {
      html: "<h2>A heading</h2>\n<p>Some text with a <a href=\"https://example.com\">link</a>.</p>\n<ul>\n  <li>A list item</li>\n</ul>",
    },
  },
  album: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: "album" } }),
    description: "One album's photos (from Content > Photos)",
  },
};

// Every block's Heading gets the same size icons (blockHeading /
// _block_heading), shown with the heading.
const HEADING_SIZE = {
  name: "heading_size",
  label: "Heading size",
  type: "select",
  inline: true,
  options: [
    ["small", "Small"],
    ["", "Medium"],
    ["large", "Large"],
  ],
  // Blocks set to the older "xlarge" (Content only) still render it.
  icons: { small: "h-small", "": "h-medium", large: "h-large" },
};
// Retired blocks (hidden, each with `becomes`) have no fields: the editor
// always edits them as the block they become.
for (const def of Object.values(BLOCK_TYPES)) {
  if (def.hidden) continue;
  const at = def.fields.findIndex((f) => f.name === "heading");
  if (at < 0) continue;
  def.fields.splice(at + 1, 0, { ...HEADING_SIZE, group: def.fields[at].group, showIf: def.fields[at].showIf });
}

// An old Schedule or News & Events block's props as a Schedule & News block's
// (same as convert_feed_blocks.py's feed_props).
export function feedFromOld(type, p) {
  const { show, paging, ...rest } = p; // eslint-disable-line no-unused-vars
  if (type === "news") {
    const types = show === "news" ? ["news"] : show === "events" ? ["events"] : ["events", "news"];
    return { ...rest, types, layout: rest.layout || "cards", team: "", team_filter: "off" };
  }
  const types = show === "results" ? ["results"] : show === "all" ? ["games", "results", "practices", "events"] : ["games", "practices", "events"];
  return { ...rest, types, layout: rest.layout || "table" };
}

export function newBlock(type) {
  return { id: crypto.randomUUID(), type, props: structuredClone(BLOCK_TYPES[type].defaults) };
}

export function blockSummary(block) {
  const p = block.props || {};
  if (block.type === "html") return String(p.html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return p.heading || p.caption || p.alt || p.email || "";
}
