// COPY of frontend/src/pageTemplates.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { newBlock } from "./blockTypes.js";

// New page templates: title, address, and ordinary blocks (data blocks fill
// from club data). Like the sites Lambda's club template.

function block(type, props = {}) {
  const created = newBlock(type);
  return { ...created, props: { ...created.props, ...props } };
}

// slug: the club's address, for links between its pages.
export const PAGE_TEMPLATES = [
  {
    key: "blank",
    label: "Blank",
    detail: "No blocks yet",
    title: "",
    path: "",
    blocks: () => [],
  },
  {
    key: "about",
    label: "About Us",
    detail: "Story · what you offer · coaches",
    title: "About Us",
    path: "about",
    blocks: () => [
      block("content", {
        heading: "About us",
        heading_size: "large",
        text: "Tell visitors who you are: when the club started, who it's for, and what makes it special.",
      }),
      block("features", { heading: "What we offer" }),
      block("staff", { heading: "Our coaches", which: "coaches" }),
    ],
  },
  {
    key: "schedule",
    label: "Schedule",
    detail: "Every team's games, with a calendar",
    title: "Schedule",
    path: "schedule",
    blocks: () => [
      block("feed", { heading: "Schedule", types: ["games", "practices", "events"], layout: "table", calendar: "list" }),
      block("feed", { heading: "Results", types: ["results"], layout: "compact" }),
    ],
  },
  {
    key: "news",
    label: "News & Events",
    detail: "Stories, events, and photo albums",
    title: "News & Events",
    path: "news",
    blocks: () => [
      block("feed", { heading: "News & events", types: ["events", "news"], team_filter: "off", layout: "list" }),
      block("image", { heading: "Photo albums", source: "albums" }),
    ],
  },
  {
    key: "contact",
    label: "Contact",
    detail: "Email, phone, map, and who to ask",
    title: "Contact",
    path: "contact",
    blocks: () => [
      block("contact", { heading: "Contact us", show: ["email", "phone", "street", "address", "socials"], layout: "cards" }),
      block("staff", { heading: "Who to contact", which: "admins", layout: "list" }),
    ],
  },
  {
    key: "register",
    label: "Register",
    detail: "Sign-up info with a button",
    title: "Register",
    path: "register",
    blocks: () => [
      block("content", {
        heading: "Register for the season",
        heading_size: "large",
        text: "Registration is open for players of all levels. Add the dates, ages, and fees here.",
        show_button: true,
        buttonText: "Register now",
        buttonUrl: "",
      }),
      block("content", { heading: "Questions?", text: "Email us at {{club.email}} and we'll get back to you." }),
    ],
  },
];
