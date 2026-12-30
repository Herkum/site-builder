// Home: a club's actions from each of the person's roles. These decide what
// each role sees; the Lambdas enforce what it may do. URLs:
// #/sites/<site_id>/<role slug>/<action>.
//
// Flags for the club sections:
// - scheduleAll: every team's schedule, club-wide events, News
// - teamsAll: add, rename, assign coaches
// - pages: page editor and design
// - publish: the Publish button
import { FAMILY_ROLES, ROLE_ORDER } from "./constants.js";

// What each action is called and does. A role can describe an action
// differently (a coach's Content is just their teams' schedule).
export const ACTIONS = {
  clubs: { label: "Clubs", description: "Every club: approve new ones, take a site down or restore it (Platform Admins)." },
  entities: { label: "Entities", description: "Who owns clubs: businesses, schools and non-profits, each with its clubs and their Club Managers (Platform Admins)." },
  plans: { label: "Plans", description: "What clubs can buy: each plan's price and what it includes (Platform Admins)." },
  addons: { label: "Add-ons", description: "Extras a club buys on top of its plan, such as more album space (Platform Admins)." },
  codes: { label: "Codes", description: "Discount codes for buying or renewing a club: one email each, between two dates (Platform Admins)." },
  purchases: { label: "Purchases", description: "Every club bought or renewed, refunds, and letting someone set up a club free (Platform Admins)." },
  activity: { label: "Activity", description: "Who changed what and when, across the club (the audit log)." },
  tasks: { label: "Tasks", description: "What needs action: families to approve, registrations to review, payments." },
  pages: { label: "Web Builder", description: "Pages, blocks, the club's look, and publishing." },
  info: { label: "Club Info", description: "Contact details and social links, usable on the website through tags." },
  schedule: { label: "Content", description: "Games, practices, events, and news for every team." },
  players: { label: "Players", description: "Rosters and family contacts for every team." },
  parents: { label: "Parents", description: "Families: parents, other contacts, children, files, and sign-in." },
  teams: { label: "Teams", description: "Teams, divisions, and their coaches." },
  seasons: { label: "Edit Seasons", description: "Season dates and registration windows." },
  sponsors: { label: "Sponsors", description: "The club's sponsors and their levels, shown on the website by Sponsors blocks." },
  scores: { label: "Scores", description: "Enter and correct the scores of the games of the teams you keep score for." },
  sponsorship: { label: "My Sponsorship", description: "Your logo, link, message and events, and what you've paid." },
  staff: { label: "Edit Access", description: "Who can sign in to manage the club, and their roles." },
  messages: { label: "Messages", description: "Your inbox, announcements, and how you hear about them." },
  profile: { label: "My Staff Profile", description: "Your name, photo and bio as they show on the club's website." },
  // Family portal actions (FamilyPortal.jsx).
  family: { label: "My Family", description: "Your children's teams, schedules, contacts, and files." },
  team: { label: "My Team", description: "Your team's contact list, schedule, and events." },
  me: { label: "My Profile", description: "Edit your player profile and view your team’s schedule." },
  registration: {
    label: "Registration",
    description: "Programs, divisions, and fees; registering children and reviewing registrations.",
  },
  // Records only for now (Billing.jsx); `soon: true` marks an action that
  // doesn't open yet.
  billing: {
    label: "Billing",
    description: "Bill families, record payments and credits, and see who owes.",
  },
  manage_store: { label: "Store", description: "Manage products, prices and sale dates." },
  store: { label: "Store", description: "Buy the club's uniforms and gear." },
  cart: { label: "Cart", description: "Registrations and store items to pay for, together." },
  signups: {
    label: "Volunteer Sign-up",
    description: "Snack duty, scorekeeping, and other volunteer slots.",
  },
  team_albums: {
    label: "Team Albums",
    description: "Photos and videos the team's Team Parents share with the team; never on the website.",
  },
};

export const WORKSPACES = {
  // Not a club role (so not in ROLE_ORDER): runs Team Manager itself, with a
  // sign-in and screen of its own, #/platform (Platform.jsx).
  platform_admin: {
    slug: "platform",
    label: "Platform Admin",
    description: "Every club, its Club Managers, the plans clubs buy, and their purchases.",
    actions: ["clubs", "entities", "plans", "addons", "codes", "purchases"],
  },
  admin: {
    slug: "admin",
    label: "Admin",
    description: "Everything in the club.",
    actions: ["tasks", "info", "pages", "schedule", "sponsors", "teams", "players", "parents", "registration", "messages", "staff", "signups", "team_albums", "billing", "manage_store", "activity", "profile"],
    describe: {
      messages: "Announce to the club, a team or a group, now or later. Read every team's messages, and remove them.",
      signups: "Post sign-ups for any team: date, time, place, and how many volunteers for what; see who's signed up.",
      billing: "Read every family's bills and payments. Recording and changing them is Accounting's: add that role to make changes.",
    },
    scheduleAll: true,
    teamsAll: true,
    pages: true,
    publish: true,
  },
  // Pays for the club (My Clubs) and adds and removes its Admins, nothing
  // else (decided 2026-12-26): running the club is its Admin's.
  club_manager: {
    slug: "manager",
    label: "Club Manager",
    description: "Pays for the club each year and manages its Admins.",
    actions: ["staff", "profile"],
    describe: { staff: "The club's Admins: add or remove one. Pay for the club in My Clubs (account menu)." },
  },
  site_builder: {
    slug: "site-builder",
    // Named for the screen it opens (Web Builder), so the screen and role
    // share one name; the app itself is "Team Manager".
    label: "Web Builder",
    description: "The website's pages and look.",
    actions: ["pages", "messages", "profile"],
    pages: true,
    publish: true,
  },
  content_editor: {
    slug: "content",
    label: "Content Editor",
    description: "Schedule, events, and news.",
    // Sponsors moved to the Admin (decided 2026-12-26): Content Editors only
    // link events to them, in the schedule.
    actions: ["schedule", "messages", "profile"],
    scheduleAll: true,
  },
  // Registration and (when it ships) Billing; accepting a registration
  // stays with admins (it puts the child on a roster).
  accounting: {
    slug: "accounting",
    label: "Accounting",
    description: "Registrations, payments and Billing.",
    actions: ["tasks", "registration", "billing", "messages", "profile"],
    describe: {
      tasks: "Registrations to review, overdue balances and refunds to decide.",
      registration: "Accept, waitlist and decline registrations; discount codes. Programs and their prices are set by Club Managers and Admins.",
      billing: "Bill families, record payments and credits, void mistakes, and export to CSV.",
    },
  },
  // The scores of the games of the teams that tag them; nothing else.
  // Not staff (decided 2026-12-26): tagged on a team (scorekeeper_emails),
  // a family role in the club list; only their teams' games (Scores.jsx).
  scorekeeper: {
    slug: "scorekeeper",
    label: "Scorekeeper",
    description: "Scores for your teams' games.",
    actions: ["scores"],
    scores: true,
  },
  // The teams an Admin assigns them (manager_emails): their staff, Team
  // Parents and placing accepted children; never creates teams.
  team_manager: {
    slug: "team-manager",
    label: "Team Manager",
    description: "The teams you manage.",
    actions: ["teams", "players", "messages", "team_albums", "profile"],
    describe: {
      teams: "Assign your teams' coaches, Team Parents and Scorekeepers.",
      players: "Your teams' rosters, family contacts and player files; place accepted children on your teams.",
      messages: "Announce to your teams, now or later, and talk with their parents and coaches.",
    },
  },
  coach: {
    slug: "coach",
    label: "Coach",
    description: "Your teams.",
    actions: ["schedule", "teams", "players", "messages", "signups", "team_albums", "profile"],
    describe: {
      signups: "See your teams' volunteer sign-ups and who's helping.",
      messages: "Announce to your teams, now or later, and talk with their parents.",
      schedule: "Your teams' games, practices, events, and scores.",
      players: "View your teams’ rosters and family contacts.",
      teams: "Your teams' descriptions and photos.",
    },
  },

  // Team event management is optional within the Parent workspace.
  parent: {
    slug: "parent",
    label: "Parent",
    description: "Your family.",
    actions: ["family", "players", "team", "messages", "registration", "signups", "team_albums", "billing", "store", "cart"],
    describe: {
      billing: "Your family's statement: what you owe the club and what you've paid.",
      messages: "Club and team announcements, and messages with coaches and other parents.",
      players: "Edit your children’s profiles, add files and find teammates.",
      registration: "Register your children for the club's programs and follow their registrations.",
      signups: "Sign up for snack duty, scorekeeping, and other volunteer slots. Team Parents post them for their teams.",
    },
    family: true,
  },
  player: {
    slug: "player",
    label: "Player",
    description: "You.",
    actions: ["me", "messages", "team_albums"],
    describe: { messages: "Your team's announcements." },
    family: true,
  },
  // Bought a sponsorship (Give.jsx, a Sponsor packages block's Buy): only
  // their own sponsorship, posts and receipts (MySponsorship.jsx).
  sponsor: {
    slug: "sponsor",
    label: "Sponsor",
    description: "Your sponsorship.",
    actions: ["sponsorship"],
    sponsor: true,
  },
};

// Every role someone holds in a club (from the club list): staff, then family.
export function clubRoles(site) {
  return [...rolesOf(site), ...FAMILY_ROLES.filter((r) => (site?.family_roles || []).includes(r))];
}

// A staff row's roles: `roles`, or the single `role` older rows have.
export function rolesOf(member) {
  const roles = Array.isArray(member?.roles) ? member.roles : [member?.role];
  return ROLE_ORDER.filter((r) => roles.includes(r));
}

// The actions a role offers, as [key, label, description, soon].
// A family that joined online and isn't approved yet: Registration and
// paying for it only (the Lambdas enforce it; common.family_pending).
const PENDING_ACTIONS = new Set(["registration", "billing", "cart"]);
// The statement (Billing, Cart): a family's original parent, or a contact
// who is its Spouse, Mother or Father (common.sees_statement).
const STATEMENT_ACTIONS = new Set(["billing", "cart"]);

export function actionsFor(role, teamParent = false, pending = false, statement = true) {
  const ws = WORKSPACES[role];
  return ws.actions
    .filter((key) => key !== "team" || teamParent) // My Team: Team Parents only
    .filter((key) => statement || role !== "parent" || !STATEMENT_ACTIONS.has(key))
    .filter((key) => !(pending && role === "parent") || PENDING_ACTIONS.has(key))
    .map((key) => [key, ACTIONS[key].label, ws.describe?.[key] || ACTIONS[key].description, !!ACTIONS[key].soon]);
}

// The actions a role can open now (not the "coming soon" ones).
export function openActions(role, teamParent = false, pending = false, statement = true) {
  return WORKSPACES[role] ? actionsFor(role, teamParent, pending, statement).filter(([, , , soon]) => !soon).map(([key]) => key) : [];
}

// Announcements used to have their own screen: its links open Messages.
export const currentAction = (action) => (action === "send" ? "messages" : action);

export function workspaceBySlug(slug) {
  if (slug === "team-parent") return "parent"; // Old bookmarks resolve within the parent workspace.
  return [...ROLE_ORDER, ...FAMILY_ROLES].find((role) => WORKSPACES[role].slug === slug) || null;
}

export function workspaceHref(siteId, role, action) {
  return `#/sites/${siteId}/${WORKSPACES[role].slug}${action ? `/${action}` : ""}`;
}
