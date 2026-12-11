// What the editor offers for each block type: its form fields and the props
// a freshly added block starts with. How a block *looks* lives in
// render/render.js (and its Python port); a new type needs an entry here,
// a renderer in both, and a case in backend/tests/test_renderer_parity.py.

export const BLOCK_TYPES = {
  hero: {
    label: "Hero",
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
    label: "Text",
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
  gallery: {
    label: "Gallery",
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
    label: "Call to action",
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
    description: "Email, phone, and address",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "email", label: "Email", type: "text" },
      { name: "phone", label: "Phone", type: "text" },
      { name: "address", label: "Address", type: "textarea" },
      {
        name: "staff",
        label: "Staff",
        type: "select",
        options: [
          ["", "Don't list staff"],
          ["all", "List staff"],
          ["coaches", "List coaches only"],
          ["admins", "List admins only"],
        ],
        hint: "Shows people marked “Show on the website” in the Staff tab, with their photo and profile.",
      },
    ],
    defaults: { heading: "Contact", email: "", phone: "", address: "", staff: "all" },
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
    label: "Photo albums",
    description: "Your photo albums, newest first (from Edit Content > Photos)",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "limit", label: "How many", type: "select", options: [["", "All"], ...["1", "2", "3", "4", "6", "8", "12"].map((n) => [n, n])] },
    ],
    defaults: { heading: "Photos", limit: "" },
  },
  album: {
    label: "Photo album",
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
  return p.heading || p.caption || p.alt || p.email || "";
}
