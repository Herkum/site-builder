// COPY of frontend/src/components/builder/blockKinds.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { isBanner } from "../render/render.js";
import { BLOCK_TYPES, blockSummary, newBlock } from "../blockTypes.js";

// "Add a block"'s choices. Most are a block type; some are a type already set
// up for a job (Hero, Schedule). `make(link)`: the props it starts with over
// the type's own; link("register") is that page's address, if there is one.
// `picture`: its drawing, [x, y, width, height, color, radius] on 160 x 90;
// c the club color, a the highlight color, g grey, l light grey.
const three = (y, w, h, color) => [14, 61, 108].map((x) => [x, y, w, h, color]);

export const BLOCK_KINDS = {
  hero: {
    type: "content",
    label: "Hero",
    description: "A big first impression in your club color",
    words: "banner headline welcome",
    make: (link) => ({ heading: "Welcome", heading_size: "large", banner: "on", text: "Say what your club is about in a sentence.", ...button(link, "register", "Register now") }),
    picture: [[0, 0, 160, 90, "c"], [12, 24, 62, 14, "l"], [12, 46, 30, 9, "a"], [0, 76, 160, 14, "a"]],
  },
  text: {
    type: "content",
    label: "Text",
    description: "A heading, paragraphs and a button",
    words: "content about paragraph",
    picture: [[14, 16, 70, 11, "c"], [14, 36, 132, 5, "g"], [14, 46, 120, 5, "g"], [14, 56, 126, 5, "g"], [14, 70, 34, 10, "c"]],
  },
  features: {
    type: "features",
    label: "Highlights",
    description: "Reasons to join, side by side",
    words: "features services cards columns",
    picture: [...three(20, 38, 4, "c"), ...three(32, 32, 5, "g"), ...three(44, 38, 5, "g"), ...three(54, 28, 5, "g")],
  },
  image: {
    type: "image",
    label: "Photos",
    description: "A few photos, one album, or every album",
    words: "image picture gallery carousel",
    picture: [[14, 12, 62, 66, "c"], [80, 12, 31, 31, "g"], [115, 12, 31, 31, "a"], [80, 47, 66, 31, "g"]],
  },
  video: {
    type: "video",
    label: "Video",
    description: "A YouTube video",
    words: "youtube",
    picture: [[14, 12, 132, 66, "c"], [68, 33, 24, 24, "a", 12]],
  },
  cta: {
    type: "content",
    label: "Call to action",
    description: "One message, one button",
    words: "register join button",
    make: (link) => ({ heading: "Join us this season", text: "Registration is open for players of all levels.", layout_bg_on: true, layout_bg_color: "accent", ...button(link, "register", "Register") }),
    picture: [[0, 24, 160, 42, "c"], [14, 38, 64, 13, "l"], [112, 37, 34, 15, "a"]],
  },
  schedule: {
    type: "feed",
    label: "Schedule",
    description: "Games, practices and events",
    words: "fixtures calendar results",
    make: () => ({ heading: "Upcoming games", types: ["games", "practices", "events"], layout: "list" }),
    picture: [12, 36, 60].flatMap((y) => [[14, y, 16, 15, "c"], [38, y + 4, 70, 7, "g"], [124, y + 3, 22, 9, "a"]]),
  },
  news: {
    type: "feed",
    label: "News",
    description: "Your latest stories",
    words: "stories posts events",
    make: () => ({ heading: "Latest news", types: ["news"], layout: "featured", team_filter: "off" }),
    picture: [[14, 12, 70, 46, "c"], [14, 64, 56, 7, "g"], ...[14, 38, 62].flatMap((y) => [[94, y, 52, 6, "g"], [94, y + 10, 36, 4, "l"]])],
  },
  staff: {
    type: "staff",
    label: "Coaches and staff",
    description: "Photos, titles and contact details",
    words: "people board",
    picture: [...three(14, 38, 40, "c"), ...three(62, 30, 6, "g")],
  },
  roster: {
    type: "roster",
    label: "Roster",
    description: "A team's players and numbers",
    words: "team",
    picture: [14, 33, 52, 71].flatMap((y) => [[14, y, 12, 9, "c"], [34, y + 1, 58, 6, "g"], [112, y + 1, 34, 6, "l"]]),
  },
  sponsors: {
    type: "sponsors",
    label: "Sponsors",
    description: "Logos by level, or one at a time",
    words: "logos partners",
    picture: [[14, 14, 63, 30, "g"], [83, 14, 63, 30, "g"], [14, 54, 40, 20, "l"], [60, 54, 40, 20, "l"], [106, 54, 40, 20, "l"]],
  },
  registration: {
    type: "registration",
    label: "Registration",
    description: "Open programs with a Register button",
    words: "sign up programs",
    picture: [16, 41, 66].flatMap((y) => [[14, y, 64, 8, "g"], [112, y - 3, 34, 14, "c"]]),
  },
  store: {
    type: "store",
    label: "Store",
    description: "Things your club sells",
    words: "shop buy gear",
    picture: [...three(12, 38, 42, "l"), [23, 20, 20, 26, "c"], [70, 20, 20, 26, "a"], [117, 20, 20, 26, "c"], ...three(62, 26, 6, "g")],
  },
  packages: {
    type: "packages",
    label: "Sponsor packages",
    description: "Levels and prices for new sponsors",
    words: "sponsorship",
    picture: [[14, 12, 40, 66, "c"], [60, 12, 40, 66, "l"], [106, 12, 40, 66, "l"], [20, 22, 24, 9, "a"], [66, 22, 24, 9, "g"], [112, 22, 24, 9, "g"]],
  },
  payments: {
    type: "payments",
    label: "Ways to pay",
    description: "Card, Zelle, check and more",
    words: "payments donate give",
    picture: [[14, 18, 40, 54, "c"], [60, 18, 40, 54, "l"], [106, 18, 40, 54, "l"], [20, 54, 28, 10, "a"]],
  },
  contact: {
    type: "contact",
    label: "Contact",
    description: "Email, phone, address and social links",
    words: "map",
    picture: [[14, 14, 56, 11, "c"], ...three(40, 30, 6, "g"), ...three(52, 38, 5, "l")],
  },
  html: {
    type: "html",
    label: "Custom HTML",
    description: "Your own code: lists, tables, links",
    words: "embed code",
    picture: [[14, 14, 132, 62, "l"], [26, 28, 40, 6, "c"], [36, 42, 64, 6, "g"], [26, 56, 30, 6, "c"]],
  },
};

export const KIND_GROUPS = [
  ["Introduce the club", ["hero", "text", "features", "image", "video", "cta"]],
  ["Filled from your club data", ["schedule", "news", "staff", "roster", "sponsors"]],
  ["Sign up and pay", ["registration", "store", "packages", "payments"]],
  ["Other", ["contact", "html"]],
];

function button(link, page, words) {
  const url = link(page) || link("contact");
  return { show_button: true, buttonText: words, buttonUrl: url };
}

// A new block of one of the kinds, on a site with these pages.
export function newBlockOf(kind, site, pages) {
  const { type, make } = BLOCK_KINDS[kind];
  const link = (path) => (pages.some((p) => p.path === path && !p.link && !p.divider) ? `/${site.slug}/${path}/` : "");
  const block = newBlock(type);
  return make ? { ...block, props: { ...block.props, ...make(link) } } : block;
}

// What a block is called in the panel and the preview: the kind it's set up
// as now, so changing a Schedule to show news renames it. `opens`: "home" or
// "page" for a page's first block.
export function blockKind(block, opens = "") {
  const def = BLOCK_TYPES[block.type];
  if (!def) return block.type;
  const was = block.props || {};
  const { type, props: p } = def.becomes ? def.becomes(was) : { type: block.type, props: was };
  if (type === "content") {
    if (p.heading_size === "large" || p.heading_size === "xlarge" || isBanner(p, { opens })) return BLOCK_KINDS.hero.label;
    const hasButton = p.show_button === undefined ? !!p.buttonText : p.show_button === true;
    return p.layout_bg_on === true && hasButton ? BLOCK_KINDS.cta.label : BLOCK_KINDS.text.label;
  }
  if (type === "feed" && Array.isArray(p.types)) {
    if (!p.types.includes("news")) return BLOCK_KINDS.schedule.label;
    if (p.types.every((t) => t === "news" || t === "events")) return BLOCK_KINDS.news.label;
  }
  return BLOCK_KINDS[type]?.label || BLOCK_TYPES[type]?.label || def.label;
}

// A block's name in a message: its heading, or what kind it is.
export const blockName = (block) => blockSummary(block) || blockKind(block);
