// Home: a club's actions from each of the person's roles. These decide what
// each role sees; the Lambdas enforce what it may do. URLs:
// #/sites/<site_id>/<role slug>/<action>.
//
// Flags for the club sections:
// - scheduleAll: every team's schedule, club-wide events, News
// - teamsAll: add, rename, assign coaches
// - pages: page editor and design
// - publish: the Publish button

// What each action is called and does. A role can describe an action
// differently (a coach's Content is just their teams' schedule).
export const ACTIONS = {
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
  store: { label: "Store", description: "Buy the club's uniforms and gear." },
  cart: { label: "Cart", description: "Registrations and store items to pay for, together." },
  signups: {
    label: "Volunteer Sign-up",
    description: "Snack duty, scorekeeping, and other volunteer slots.",
  },
};

export const WORKSPACES = {
  admin: {
    slug: "admin",
    label: "Admin",
    description: "Everything in the club.",
    actions: ["tasks", "info", "pages", "schedule", "sponsors", "teams", "players", "parents", "registration", "messages", "staff", "signups", "billing", "activity", "profile"],
    describe: {
      messages: "Announce to the club, a team or a group, now or later. Read every team's messages, and remove them.",
      signups: "Post sign-ups for any team: date, time, place, and how many volunteers for what; see who's signed up.",
    },
    scheduleAll: true,
    teamsAll: true,
    pages: true,
    publish: true,
  },
  // Runs the club like an admin; deleting it, the Admin and Accounting roles,
  // payment methods and money (Billing, fees) stay with admins.
  club_manager: {
    slug: "manager",
    label: "Club Manager",
    description: "Runs the club. Deleting it, admins, and money stay with admins.",
    actions: ["tasks", "info", "pages", "schedule", "sponsors", "teams", "players", "parents", "registration", "messages", "staff", "signups", "profile"],
    describe: {
      info: "Contact details and social links. Payment methods stay with admins.",
      registration: "Programs and registrations, including Accept. Fees are set by admins and Accounting.",
      staff: "Who can sign in and their roles. Admins and Accounting are managed by admins.",
      messages: "Announce to the club, a team or a group, now or later. Read every team's messages, and remove them.",
    },
    scheduleAll: true,
    teamsAll: true,
    pages: true,
    publish: true,
  },
  site_builder: {
    slug: "site-builder",
    // Named for the screen it opens (Web Builder), so the screen and role
    // share one name; the app itself is "Site Builder".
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
    actions: ["schedule", "sponsors", "messages", "profile"],
    scheduleAll: true,
  },
  // Registration and (when it ships) Billing; accepting a registration
  // stays with admins (it puts the child on a roster).
  accounting: {
    slug: "accounting",
    label: "Accounting",
    description: "Registration fees and payments, and Billing.",
    actions: ["tasks", "registration", "billing", "messages", "profile"],
    describe: {
      tasks: "Overdue balances and refunds to decide.",
      registration: "Program, division and registration fees. Programs, seasons and statuses are run by Club Managers.",
      billing: "Bill families, record payments and credits, void mistakes, and export to CSV.",
    },
  },
  // Games and scores for every team; no practices, events or news.
  scorekeeper: {
    slug: "scorekeeper",
    label: "Scorekeeper",
    description: "Games and scores for every team.",
    actions: ["schedule", "messages", "profile"],
    describe: { schedule: "Add and update every team's games and scores." },
  },
  coach: {
    slug: "coach",
    label: "Coach",
    description: "Your teams.",
    actions: ["schedule", "teams", "players", "messages", "signups", "profile"],
    describe: {
      signups: "See your teams' volunteer sign-ups and who's helping.",
      messages: "Announce to your teams, now or later, and talk with their parents.",
      schedule: "Your teams' games, practices, events, and scores.",
      players: "View your teams’ rosters, family contacts and files.",
      teams: "Your teams' descriptions and photos.",
    },
  },

  // Team event management is optional within the Parent workspace.
  parent: {
    slug: "parent",
    label: "Parent",
    description: "Your family.",
    actions: ["family", "players", "team", "messages", "registration", "signups", "billing", "store", "cart"],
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
    actions: ["me", "messages"],
    describe: { messages: "Your team's announcements." },
    family: true,
  },
};

// Staff roles, as stored in the Staff table.
// Scorekeeper after Coach: a coach who keeps score opens Content as a
// coach (the grid adds every team's games for them, Editor's gamesAll).
export const ROLE_ORDER = ["admin", "club_manager", "site_builder", "content_editor", "coach", "scorekeeper", "accounting"];
// Family roles, as the sites and family Lambdas return them.
export const FAMILY_ROLES = ["parent", "player"];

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
const PENDING_ACTIONS = ["registration", "billing", "cart"];

export function actionsFor(role, teamParent = false, pending = false) {
  const ws = WORKSPACES[role];
  return ws.actions
    .filter((key) => key !== "team" || teamParent) // My Team: Team Parents only
    .filter((key) => !(pending && role === "parent") || PENDING_ACTIONS.includes(key))
    .map((key) => [key, ACTIONS[key].label, ws.describe?.[key] || ACTIONS[key].description, !!ACTIONS[key].soon]);
}

// The actions a role can open now (not the "coming soon" ones).
export function openActions(role, teamParent = false, pending = false) {
  return WORKSPACES[role] ? actionsFor(role, teamParent, pending).filter(([, , , soon]) => !soon).map(([key]) => key) : [];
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
