import { STATES } from "../constants.js";
// Club Info: identity (name, description, icon) and contacts, used on the
// site via {{club.*}} tags (listed in Web Builder's Help, Help.jsx). Live data: saving refreshes the site. The sites
// Lambda checks social links.
export const CONTACT_FIELDS = [
  { name: "email", label: "Contact email", type: "text", placeholder: "e.g. info@yourclub.org", half: true },
  { name: "phone", label: "Contact phone", type: "text", half: true },
  {
    name: "street_address",
    label: "Street address",
    hint: "Where the club is: its gym, field, or office. On the website it links to Google Maps.",
  },
  {
    name: "mailing_address",
    label: "Mailing address",
    hint: "Where post goes: a PO box is fine. Checks are mailed here.",
  },
];

export const WEBSITE_FIELDS = [
  { name: "website", label: "Main website", type: "url", half: true, placeholder: "https://… (if the club has its own)" },
];

export const SOCIAL_FIELDS = [
  { name: "instagram", label: "Instagram", domain: "instagram.com" },
  { name: "x", label: "X (Twitter)", domain: "x.com", alias: "twitter.com" },
  { name: "facebook", label: "Facebook", domain: "facebook.com", alias: "fb.com" },
  { name: "tiktok", label: "TikTok", domain: "tiktok.com", handle: true },
  { name: "youtube", label: "YouTube", domain: "youtube.com", alias: "youtu.be", handle: true },
  { name: "threads", label: "Threads", domain: "threads.net", alias: "threads.com", handle: true },
];

export const INFO_FIELDS = [...CONTACT_FIELDS, ...WEBSITE_FIELDS, ...SOCIAL_FIELDS];

// The club's own terms, published as a page of the website (legal/terms/)
// linked from every page's footer. The privacy and cookie policies are Site
// Builder's, the same on every site (the renderers' PRIVACY_POLICY,
// COOKIE_POLICY).
const LEGAL_HINT =
  "Published as its own page, linked from the footer of every page. Leave empty for none. Markdown: # headings, **bold**, - lists, [link](https://…).";

export const LEGAL_FIELDS = [{ name: "terms", label: "Terms", type: "textarea", rows: 15, hint: LEGAL_HINT }];

// Each Club Info setting's label, by key (also Help's Website tags).
export const CLUB_INFO_LABELS = Object.fromEntries([["name", "Club name"], ...[...INFO_FIELDS, ...LEGAL_FIELDS].map((f) => [f.name, f.label])]);

// A domain we register (Club Info › Web address; My Clubs' Add-Ons): the
// address, when Club Info's can't be split into parts (domain_buy.owner).
// The owner itself is the club's organization, with Club Info's email and phone.
export const OWNER_FIELDS = [
  { name: "address", label: "Street address", type: "text" },
  { name: "city", label: "City", type: "text", half: true },
  { name: "state", label: "State", type: "select", half: true, options: [["", "Choose"], ...STATES] },
  { name: "zip", label: "ZIP code", type: "text", half: true },
];
