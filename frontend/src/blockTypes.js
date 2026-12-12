// What the editor offers for each block type: its form fields and the props
// a freshly added block starts with. How a block *looks* lives in
// render/render.js (and its Python port); a new type needs an entry here,
// a renderer in both, and a case in backend/tests/test_renderer_parity.py.

export const BLOCK_TYPES = {
  // One Content block: heading, text, button, and background photo, all
  // optional; alignment, spacing, and tint are in its Layout. The older
  // hero, text, and cta blocks still render; they aren't offered for new
  // blocks, and editing one turns it into a Content block (see becomes).
  content: {
    label: "Content",
    description: "A heading, text, an optional button, and an optional background photo",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "heading_size",
        label: "Heading size",
        type: "select",
        options: [
          ["", "Normal (a section heading)"],
          ["large", "Large (the page's main title; use once per page)"],
        ],
      },
      { name: "text", label: "Text", type: "textarea", rows: 6, hint: "Leave a blank line between paragraphs" },
      {
        name: "show_button",
        label: "Button",
        type: "checkbox",
        text: "Show a button",
        // Blocks from before this toggle show a button when it has text.
        fallback: (p) => !!p.buttonText,
      },
      { name: "buttonText", label: "Button text", type: "text", half: true, showIf: (p) => p.show_button === true },
      { name: "buttonUrl", label: "Button link", type: "url", half: true, showIf: (p) => p.show_button === true },
      { name: "image", label: "Background photo", type: "image", hint: "Optional. Text shows in white over it." },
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
      { name: "heading", label: "Heading", type: "text" },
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
      { name: "heading", label: "Heading", type: "text" },
      { name: "body", label: "Text", type: "textarea", rows: 8, hint: "Leave a blank line between paragraphs" },
    ],
    defaults: { heading: "About", body: "Tell visitors who you are and what you offer." },
  },
  image: {
    label: "Image",
    description: "A single photo with an optional caption",
    fields: [
      { name: "src", label: "Image", type: "image" },
      { name: "alt", label: "Description", type: "text", hint: "Read aloud by screen readers" },
      { name: "caption", label: "Caption", type: "text" },
      { name: "width", label: "Width", type: "select", options: [["narrow", "Narrow"], ["wide", "Wide"], ["full", "Full width"]] },
    ],
    defaults: { src: "", alt: "", caption: "", width: "wide" },
  },
  features: {
    label: "Features",
    description: "A grid of cards: services, highlights, reasons",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "items",
        label: "Cards",
        type: "list",
        itemLabel: "Card",
        fields: [
          { name: "title", label: "Title", type: "text" },
          { name: "text", label: "Text", type: "textarea" },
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
  // One Photos block for all three kinds of photo grid. The older gallery,
  // album, and albums blocks still render (the Photos block draws exactly
  // the same HTML); they aren't offered for new blocks, and editing one
  // turns it into a Photos block (see becomes and the Editor).
  photos: {
    label: "Photos",
    description: "Photos uploaded here, one album's photos, or all your albums",
    fields: [
      {
        name: "source",
        label: "Photos from",
        type: "select",
        options: [
          ["upload", "Uploaded here (a fixed grid, e.g. the gym)"],
          ["album", "One album (from Edit Content > Photos)"],
          ["albums", "All albums, as cards linking to each"],
        ],
        fallback: "upload",
      },
      { name: "heading", label: "Heading", type: "text", showIf: (p) => p.source !== "album" },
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
        showIf: (p) => (p.source || "upload") === "upload",
      },
      {
        name: "album",
        label: "Album",
        type: "select",
        options: (club) => [["", "Choose an album…"], ...(club.albums || []).map((a) => [a.album_id, a.title])],
        hint: "It shows the album's title and updates when the album is saved.",
        showIf: (p) => p.source === "album",
      },
      {
        name: "limit",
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
    becomes: (p) => ({ type: "photos", props: { ...p, source: "upload" } }),
    description: "A grid of photos uploaded to this block",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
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
      { name: "heading", label: "Heading", type: "text" },
      { name: "text", label: "Text", type: "textarea" },
      { name: "buttonText", label: "Button text", type: "text" },
      { name: "buttonUrl", label: "Button link", type: "url" },
    ],
    defaults: { heading: "Ready to get started?", text: "", buttonText: "Contact us", buttonUrl: "#" },
  },
  contact: {
    label: "Contact",
    description: "Email, phone, address, and social links (from Club Info)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "show",
        label: "Show",
        type: "checklist",
        options: [
          ["email", "Email"],
          ["phone", "Phone"],
          ["address", "Address"],
          ["map", "“Get directions” map link (with the address)"],
          ["socials", "Social links (from Club Info)"],
        ],
        // Blocks from before this setting show these.
        fallback: ["email", "phone", "address"],
      },
      {
        name: "layout",
        label: "Layout",
        type: "select",
        options: [
          ["list", "List"],
          ["cards", "Cards, side by side"],
          ["inline", "One line"],
        ],
      },
      { name: "email", label: "Email", type: "text", placeholder: "From Club Info", hint: "Leave empty to use Club Info", half: true },
      { name: "phone", label: "Phone", type: "text", placeholder: "From Club Info", hint: "Leave empty to use Club Info", half: true },
      { name: "address", label: "Address", type: "textarea", placeholder: "From Club Info", hint: "Leave empty to use Club Info" },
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
    defaults: { heading: "Contact", show: ["email", "phone", "address", "socials"], layout: "list", email: "", phone: "", address: "" },
  },
  sponsors: {
    label: "Sponsors",
    description: "Your sponsors by tier, or one at a time as a Spotlight (from Edit Content > Sponsors)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "layout",
        label: "Show",
        type: "select",
        options: [
          ["tiers", "All sponsors, by tier"],
          ["spotlight", "Spotlight: one sponsor at random on each visit"],
        ],
      },
      { name: "moreText", label: "Link text", type: "text", hint: "e.g. All sponsors. Leave empty for no link.", showIf: (p) => p.layout === "spotlight" },
      { name: "moreUrl", label: "Link to", type: "url", showIf: (p) => p.layout === "spotlight" },
    ],
    defaults: { heading: "Our sponsors", layout: "tiers", moreText: "", moreUrl: "" },
  },
  staff: {
    label: "Staff",
    description: "Coaches and staff (from Edit Access)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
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
        label: "Layout",
        type: "select",
        options: [
          ["cards", "Photo cards"],
          ["list", "Compact list"],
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
    description: "A team's players (from Players)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "team",
        label: "Team",
        type: "select",
        // Resolved against the club's teams by the Editor.
        options: (club) => [["", "Choose a team"], ...club.teams.map((t) => [t.team_id, t.name])],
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
    defaults: { heading: "Roster", team: "", layout: "table", size: "" },
  },
  schedule: {
    label: "Schedule",
    description: "Games, practices, and events (from Schedule & News)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "team",
        label: "Team",
        type: "select",
        // Resolved against the club's teams by the Editor.
        options: (club) => [["", "All teams (visitors can filter)"], ...club.teams.map((t) => [t.team_id, t.name])],
      },
      {
        name: "show",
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
        label: "Display",
        type: "select",
        options: [
          ["table", "Table: grouped by month"],
          ["cards", "Cards: date tiles"],
          ["compact", "Compact: one line each"],
        ],
      },
      { name: "limit", label: "How many", type: "select", options: [["", "All"], ...["1", "2", "3", "4", "5", "6", "8", "10"].map((n) => [n, n])] },
      {
        name: "paging",
        label: "Pages",
        type: "select",
        options: [
          ["", "Off: show up to “How many”"],
          ["on", "On: “How many” per page, with Earlier / Later buttons"],
        ],
        hint: "Shows everything, one page at a time (10 per page if How many is All). The calendar view isn't paged.",
      },
      {
        name: "calendar",
        label: "Calendar view",
        type: "select",
        options: [
          ["", "Off: just the list"],
          ["list", "On: List / Calendar switch, list first"],
          ["calendar", "On: List / Calendar switch, calendar first"],
        ],
        hint: "Visitors switch between the list above and a month calendar of the same items.",
      },
      {
        name: "days",
        label: "Days ahead",
        type: "select",
        options: [
          ["", "No limit"],
          ["7", "Next 7 days"],
          ["14", "Next 14 days"],
          ["30", "Next 30 days"],
          ["60", "Next 60 days"],
          ["90", "Next 90 days"],
        ],
        hint: "Only shows games, practices, and events up to this many days from today. The live site updates as days pass.",
        showIf: (p) => p.show !== "results",
      },
      { name: "moreText", label: "Link text", type: "text", hint: "e.g. Full schedule. Leave empty for no link." },
      { name: "moreUrl", label: "Link to", type: "url" },
    ],
    defaults: { heading: "Upcoming games", team: "", show: "upcoming", layout: "cards", limit: "3", moreText: "", moreUrl: "" },
  },
  news: {
    label: "News & Events",
    description: "News stories and upcoming events (from Schedule & News)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "show",
        label: "Show",
        type: "select",
        options: [
          ["both", "Upcoming events, then news"],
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
      },
      { name: "limit", label: "How many", type: "select", options: [["", "All"], ...["1", "2", "3", "4", "6", "8", "10"].map((n) => [n, n])] },
      {
        name: "paging",
        label: "Older news",
        type: "select",
        options: [
          ["", "Off: only current stories"],
          ["on", "Page through all past stories"],
        ],
        hint: "Shows every past story, newest first, with Newer / Older buttons. “How many” is the page size (6 if All).",
        showIf: (p) => p.show !== "events",
      },
      { name: "moreText", label: "Link text", type: "text", hint: "e.g. All news & events. Leave empty for no link." },
      {
        name: "moreUrl",
        label: "Link to",
        type: "url",
        hint: "Usually your News & Events page. Cards and headlines then link to their full story there.",
      },
    ],
    defaults: { heading: "Latest news", show: "both", layout: "cards", limit: "3", moreText: "", moreUrl: "" },
  },
  albums: {
    label: "Photos",
    hidden: true,
    becomes: (p) => ({ type: "photos", props: { ...p, source: "albums" } }),
    description: "Your photo albums, newest first (from Edit Content > Photos)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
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
    becomes: (p) => ({ type: "photos", props: { ...p, source: "album" } }),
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

export function newBlock(type) {
  return { id: crypto.randomUUID(), type, props: structuredClone(BLOCK_TYPES[type].defaults) };
}

export function blockSummary(block) {
  const p = block.props || {};
  if (block.type === "html") return String(p.html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return p.heading || p.caption || p.alt || p.email || "";
}
