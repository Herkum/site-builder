import { FEED_DEFAULT_TYPES } from "./render/render.js";
import { teamLabel } from "./teams.js";

// What the editor offers for each block type: its form fields and the props
// a freshly added block starts with. How a block *looks* lives in
// render/render.js (and its Python port); a new type needs an entry here,
// a renderer in both, and a case in backend/tests/test_renderer_parity.py.

// A field's `group` puts it in a section of the block's settings (see
// SETTINGS_GROUPS in components/builder/BlockSettings.jsx); without one it's
// in Content.
// The club's sponsor levels, for block fields (as the sponsors Lambda's
// default when the club hasn't named its own).
const sponsorLevels = (club) => (club.sponsor_tiers || ["Banner", "Court", "Friend of the Program"]).map((t) => [t, t]);

// Block text fields that take Markdown (renderers' markdown()).
const MARKDOWN_HINT = "Markdown: **bold**, *italic*, [link](https://…), - lists, 1. numbered, # headings, > quotes. Blank line = new paragraph.";

export const BLOCK_TYPES = {
  // One Content block: heading, text, button, and background photo, all
  // optional; alignment, spacing, and tint are in its Layout. The older
  // hero, text, and cta blocks still render; they aren't offered for new
  // blocks, and editing one turns it into a Content block (see becomes).
  content: {
    label: "Content",
    // Settings sections in this order (BlockSettings): Layout before the extras.
    sectionOrder: ["content", "layout", "sponsor", "button"],
    description: "A heading, text, and an optional button",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      { name: "text", label: "Text", type: "textarea", rows: 6, hint: MARKDOWN_HINT },
      {
        name: "show_button",
        label: "",
        type: "checkbox",
        text: "Show a button",
        group: "button",
        // Blocks from before this toggle show a button when it has text.
        fallback: (p) => !!p.buttonText,
      },
      { name: "buttonText", label: "Button text", type: "text", half: true, group: "button", showIf: (p) => p.show_button === true },
      { name: "buttonUrl", label: "Button link", type: "url", half: true, group: "button", showIf: (p) => p.show_button === true },
      // The older full-width photo, only on blocks that have one (new ones
      // use the standard Background).
      { name: "image", label: "Full-width photo (old)", type: "image", hint: "Text shows in white over it. Remove it to use Background instead.", onlyIfSet: true },
      // A random current sponsor beside the content (both renderers'
      // contentSponsor): from one level, on either side, at a set width.
      { group: "sponsor", name: "sponsor_on", label: "", type: "checkbox", text: "Show a sponsor beside the content" },
      {
        group: "sponsor",
        name: "sponsor_level",
        label: "From level",
        type: "select",
        dropdown: true,
        options: (club) => [["", "Any level"], ...sponsorLevels(club)],
        hint: "A different sponsor from this level, picked at random on each visit.",
        showIf: (p) => p.sponsor_on === true,
      },
      {
        group: "sponsor",
        name: "sponsor_side",
        label: "Side",
        type: "select",
        options: [
          ["left", "Left"],
          ["right", "Right"],
        ],
        half: true,
        showIf: (p) => p.sponsor_on === true,
      },
      {
        group: "sponsor",
        name: "sponsor_width",
        label: "Sponsor's share of the width",
        type: "select",
        dropdown: true,
        options: [
          ["25", "1/4"],
          ["33", "1/3"],
          ["40", "2/5"],
          ["50", "1/2"],
        ],
        half: true,
        showIf: (p) => p.sponsor_on === true,
      },
    ],
    defaults: {
      heading: "About",
      heading_size: "",
      text: "Tell visitors who you are and what you offer.",
      show_button: false,
      buttonText: "",
      buttonUrl: "",
      sponsor_on: false,
      sponsor_level: "",
      sponsor_side: "right",
      sponsor_width: "33",
    },
  },
  hero: {
    label: "Content",
    hidden: true,
    // Banner -> large heading, text from the subheading, its alignment and
    // big padding as Layout.
    becomes: (p) => ({
      type: "content",
      props: {
        ...p,
        heading_size: "large",
        text: p.subheading || "",
        layout_align: p.layout_align || (p.align === "left" ? "left" : "center"),
        layout_spacing: p.layout_spacing || "roomy",
      },
    }),
    description: "Big headline with an optional button and background photo",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      { name: "subheading", label: "Subheading", type: "textarea" },
      { name: "buttonText", label: "Button text", type: "text", hint: "Leave empty for no button" },
      { name: "buttonUrl", label: "Button link", type: "url" },
      { name: "image", label: "Background photo", type: "image" },
      { name: "align", label: "Alignment", type: "select", options: [["center", "Centered"], ["left", "Left"]] },
    ],
    defaults: {
      heading: "Welcome to my site",
      subheading: "Say what you do in a sentence or two.",
      buttonText: "Get in touch",
      buttonUrl: "#",
      image: "",
      align: "center",
    },
  },
  text: {
    label: "Content",
    hidden: true,
    becomes: (p) => ({ type: "content", props: { ...p, text: p.body || "" } }),
    description: "A heading and paragraphs",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      { name: "body", label: "Text", type: "textarea", rows: 8, hint: MARKDOWN_HINT },
    ],
    defaults: { heading: "About", body: "Tell visitors who you are and what you offer." },
  },
  // One image, or (`source`) a grid of photos uploaded here, one photo
  // album, or every album: the Photos block's choices, which it now covers.
  image: {
    label: "Image & photos",
    description: "One image, several photos in a grid, or a photo album",
    fields: [
      {
        name: "source",
        label: "Show",
        type: "select",
        options: [
          ["", "One image"],
          ["upload", "Several photos"],
          ["album", "A photo album"],
          ["albums", "All albums"],
        ],
      },
      { name: "heading", label: "Header", type: "text", showIf: (p) => p.source === "upload" || p.source === "albums" },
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
        hint: "Albums are made in Edit Content > Photos. It shows the album's title and updates when the album is saved.",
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
        showIf: (p) => !p.source,
        hint: "Small and Medium suit headshots and logos; Large fills the block's Width. Block alignment (Layout) places a smaller picture.",
      },
      { name: "alt", label: "Description", type: "text", hint: "Read aloud by screen readers", showIf: (p) => !p.source },
      { name: "caption", label: "Caption", type: "text", showIf: (p) => !p.source },
      // Its size is the standard Width in Layout. Blocks from before keep
      // their own `width` until a Layout width replaces it (BlockSettings).
    ],
    defaults: { source: "", src: "", alt: "", caption: "" },
  },
  features: {
    label: "Features",
    description: "A grid of cards: services, highlights, reasons",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      {
        name: "collapse",
        group: "cards",
        label: "",
        type: "checkbox",
        text: "Collapsible: show titles, open to read the text",
        hint: "Cards without both a title and text always show in full.",
        // Unset (blocks from before this setting) means collapsible.
        fallback: () => true,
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
      collapse: true,
      items: [
        { title: "First thing", text: "A short description." },
        { title: "Second thing", text: "A short description." },
        { title: "Third thing", text: "A short description." },
      ],
    },
  },
  // One Photos block for all three kinds of photo grid. The older gallery,
  // album, and albums blocks still render (the Photos block draws exactly
  // the same HTML); they aren't offered for new blocks, and editing one
  // turns it into an Image block with that source (see becomes and the Editor).
  // Retired into the Image block (same choices, same pages): it still
  // renders, and becomes an Image block on its first edit.
  photos: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: p.source || "upload" } }),
    description: "Photos uploaded here, one album's photos, or all your albums",
    fields: [
      {
        name: "source",
        group: "photos",
        label: "Photos from",
        type: "select",
        options: [
          ["upload", "Uploaded here (a fixed grid, e.g. the gym)"],
          ["album", "One album (from Edit Content > Photos)"],
          ["albums", "All albums, as cards linking to each"],
        ],
        fallback: "upload",
      },
      { name: "heading", label: "Header", type: "text", showIf: (p) => p.source !== "album" },
      {
        name: "images",
        group: "photos",
        label: "Photos",
        type: "list",
        itemLabel: "Photo",
        fields: [
          { name: "src", label: "Image", type: "image" },
          { name: "alt", label: "Description", type: "text" },
        ],
        newItem: { src: "", alt: "" },
        showIf: (p) => (p.source || "upload") === "upload",
      },
      {
        name: "album",
        group: "photos",
        label: "Album",
        type: "select",
        options: (club) => [["", "Choose an album…"], ...(club.albums || []).map((a) => [a.album_id, a.title])],
        hint: "It shows the album's title and updates when the album is saved.",
        showIf: (p) => p.source === "album",
      },
      {
        name: "limit",
        group: "photos",
        label: "How many",
        type: "select",
        options: [["", "All"], ...["1", "2", "3", "4", "6", "8", "12"].map((n) => [n, n])],
        showIf: (p) => p.source === "albums",
      },
    ],
    defaults: { source: "upload", heading: "Photos", images: [], album: "", limit: "" },
  },
  gallery: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: "upload" } }),
    description: "A grid of photos uploaded to this block",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      {
        name: "images",
        label: "Photos",
        type: "list",
        itemLabel: "Photo",
        fields: [
          { name: "src", label: "Image", type: "image" },
          { name: "alt", label: "Description", type: "text" },
        ],
        newItem: { src: "", alt: "" },
      },
    ],
    defaults: { heading: "Gallery", images: [] },
  },
  cta: {
    label: "Content",
    hidden: true,
    // A centered, lightly tinted band, as the Call to action was.
    becomes: (p) => ({
      type: "content",
      props: { ...p, layout_align: p.layout_align || "center", layout_background: p.layout_background || "light" },
    }),
    description: "A highlighted band with a button",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      { name: "text", label: "Text", type: "textarea", hint: MARKDOWN_HINT },
      { name: "buttonText", label: "Button text", type: "text" },
      { name: "buttonUrl", label: "Button link", type: "url" },
    ],
    defaults: { heading: "Ready to get started?", text: "", buttonText: "Contact us", buttonUrl: "#" },
  },
  contact: {
    label: "Contact",
    description: "Email, phone, addresses, and social links, all from Club Info",
    fields: [
      { name: "heading", label: "Header", type: "text" },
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
      {
        name: "staff",
        label: "Staff list (old: use a Staff block instead)",
        type: "select",
        options: [
          ["", "Don't list staff"],
          ["all", "List staff"],
          ["coaches", "List coaches only"],
          ["admins", "List admins only"],
        ],
        // Only on Contact blocks that already list staff.
        onlyIfSet: true,
      },
    ],
    defaults: { heading: "Contact", show: ["email", "phone", "street", "socials"], layout: "list" },
  },
  payments: {
    label: "Payments",
    description: "Ways to pay or donate (from Club Info's payment methods)",
    fields: [
      { name: "heading", label: "Header", type: "text" },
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
    ],
    defaults: { heading: "Ways to give", purpose: "donation", layout: "cards" },
  },
  sponsors: {
    label: "Sponsors",
    // Display and levels are in Content; then Layout, then the Button.
    sectionOrder: ["content", "layout", "button"],
    description: "Your sponsors as cards, by level, or one at a time as a Spotlight (from the Sponsors action)",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["cards", "Cards: one grid of sponsor cards"],
          ["tiers", "By level: cards under each level's heading"],
          ["spotlight", "Spotlight: one sponsor at random on each visit"],
        ],
      },
      {
        name: "levels",
        label: "Levels",
        type: "checklist",
        options: sponsorLevels,
        hint: "Show only sponsors at these levels. None ticked: every level.",
      },
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. All sponsors. Leave empty for no button.", group: "button", showIf: (p) => p.layout === "spotlight" },
      { name: "moreUrl", label: "Button link", type: "url", group: "button", showIf: (p) => p.layout === "spotlight" },
    ],
    defaults: { heading: "Our sponsors", layout: "cards", levels: [], moreText: "", moreUrl: "" },
  },
  staff: {
    label: "Staff",
    description: "Coaches and staff (from Edit Access)",
    // Everything (who, display, and what to show) is in Content; then Layout.
    fields: [
      { name: "heading", label: "Header", type: "text" },
      {
        name: "which",
        label: "Who",
        type: "select",
        options: [
          ["all", "Everyone on the website"],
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
          ["list2", "Compact list"],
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
      { name: "heading", label: "Header", type: "text" },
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
    fields: [
      { name: "heading", label: "Header", type: "text" },
      {
        name: "team",
        group: "show",
        label: "Team",
        type: "select",
        // Resolved against the club's teams by the Editor.
        options: (club) => [["", "All teams (visitors can filter)"], ...club.teams.map((t) => [t.team_id, teamLabel(t)])],
      },
      {
        name: "show",
        group: "show",
        label: "Show",
        type: "select",
        options: [
          ["upcoming", "Upcoming"],
          ["results", "Past results, newest first"],
          ["all", "The whole schedule"],
        ],
      },
      {
        name: "layout",
        group: "display",
        label: "Display",
        type: "select",
        options: [
          ["table", "Table: grouped by month"],
          ["cards", "Cards: date tiles"],
          ["compact", "Compact: one line each"],
        ],
      },
      // How many and how far ahead a schedule shows (limit, days) are set
      // in the club's admin settings, not here; blocks that have them
      // still use them (see the renderers).
      {
        name: "paging",
        group: "display",
        label: "Pages",
        type: "select",
        options: [
          ["", "Off: show them all"],
          ["on", "On: 10 at a time, with Earlier / Later buttons"],
        ],
        hint: "For long schedules. The calendar view isn't paged: it shows a month at a time.",
      },
      {
        name: "calendar",
        group: "display",
        label: "Calendar view",
        type: "select",
        options: [
          ["", "Off: just the list"],
          ["list", "On: List / Calendar switch, list first"],
          ["calendar", "On: List / Calendar switch, calendar first"],
        ],
        hint: "Visitors switch between the list above and a month calendar of the same items.",
      },
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. Full schedule. Leave empty for no button.", group: "button" },
      { name: "moreUrl", label: "Button link", type: "url", group: "button" },
    ],
    defaults: { heading: "Upcoming games", team: "", show: "upcoming", layout: "cards", moreText: "", moreUrl: "" },
  },
  news: {
    label: "News & Events",
    hidden: true,
    becomes: (p) => ({ type: "feed", props: feedFromOld("news", p) }),
    description: "News stories and upcoming events (from Schedule & News)",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      // Both in the Content section: what shows, as one bar of buttons, and
      // how it's laid out.
      {
        name: "show",
        label: "Show",
        type: "select",
        segmented: true,
        hint: "Events & news: one list, whatever is closest to today first (upcoming events and recent stories together).",
        options: [
          ["both", "Events & news"],
          ["news", "News only"],
          ["events", "Events only"],
        ],
      },
      {
        name: "layout",
        label: "Display",
        type: "select",
        options: [
          ["list", "List: full stories with photos"],
          ["cards", "Cards: photo grid with short previews"],
          ["featured", "Featured: one large story, the rest as cards"],
          ["compact", "Compact: dates and headlines only"],
        ],
        // As the renderers draw a block with no layout.
        fallback: "cards",
      },
      // How many stories show is set in the club's admin settings, not
      // here; blocks that have a limit still use it, as the page size (see
      // the renderers). Stories always page, 6 at a time, and only current
      // ones show (between their "Goes up" and "Comes down" dates).
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. All news & events. Leave empty for no button.", group: "button" },
      {
        name: "moreUrl",
        label: "Button link",
        type: "url",
        group: "button",
        hint: "Usually your News & Events page. Cards and headlines then link to their full story there.",
      },
    ],
    defaults: { heading: "Latest news", show: "both", layout: "cards", moreText: "", moreUrl: "" },
  },
  // Schedule & News: games, results, practices, events, and stories in
  // one block (the renderers' `feed`). It replaced the Schedule and News &
  // Events blocks; theirs convert on first edit (feedFromOld).
  feed: {
    label: "Schedule & News",
    sectionOrder: ["content", "layout", "button"],
    description: "Games, results, practices, events, and news stories (from Edit Content)",
    fields: [
      { name: "heading", label: "Header", type: "text" },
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
          ["featured", "Featured: one large item, the rest as cards"],
          ["calendar", "Calendar: a month at a time"],
          ["table", "Table: grouped by month"],
          ["list", "List: full items with photos"],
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
      { name: "moreText", label: "Button text", type: "text", hint: "e.g. Full schedule. Leave empty for no button.", group: "button" },
      {
        name: "moreUrl",
        label: "Button link",
        type: "url",
        group: "button",
        hint: "Usually your Schedule or News page. Cards and headlines then link to their full story there.",
      },
    ],
    defaults: { heading: "Schedule & news", types: [...FEED_DEFAULT_TYPES], team: "", layout: "cards", moreText: "", moreUrl: "" },
  },
  albums: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "image", props: { ...p, source: "albums" } }),
    description: "Your photo albums, newest first (from Edit Content > Photos)",
    fields: [
      { name: "heading", label: "Header", type: "text" },
      { name: "limit", label: "How many", type: "select", options: [["", "All"], ...["1", "2", "3", "4", "6", "8", "12"].map((n) => [n, n])] },
    ],
    defaults: { heading: "Photos", limit: "" },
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
    description: "One album's photos (from Edit Content > Photos)",
    fields: [
      {
        name: "album",
        label: "Album",
        type: "select",
        // Resolved against the club's albums by the Editor.
        options: (club) => [["", "Choose an album…"], ...(club.albums || []).map((a) => [a.album_id, a.title])],
      },
    ],
    defaults: { album: "" },
  },
};

// Every block's Header has the same size icons beside it (blockHeading /
// _block_heading in the renderers; the Content block's own, with the older
// xlarge). Shown whenever the heading is.
const HEADING_SIZE = {
  name: "heading_size",
  label: "Header size",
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
for (const def of Object.values(BLOCK_TYPES)) {
  const at = def.fields.findIndex((f) => f.name === "heading");
  if (def.hidden || at < 0) continue;
  def.fields.splice(at + 1, 0, { ...HEADING_SIZE, group: def.fields[at].group, showIf: def.fields[at].showIf });
}

// An older Schedule or News & Events block's props as a Schedule & News
// block's (the same as convert_feed_blocks.py's feed_props, which converted
// the saved pages): what it showed becomes `types`; News & Events had no
// team filter.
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
