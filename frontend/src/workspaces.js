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
// differently (a coach's Edit Content is just their teams' schedule).
export const ACTIONS = {
  pages: { label: "Web Builder", description: "Pages, blocks, the club's look, and publishing." },
  info: { label: "Club Info", description: "Contact details and social links, usable on the website through tags." },
  schedule: { label: "Edit Content", description: "Games, practices, events, and news for every team." },
  players: { label: "Players", description: "Rosters and family contacts for every team." },
  parents: { label: "Parents", description: "Families: parents, other contacts, children, files, and sign-in." },
  teams: { label: "Edit Teams", description: "Teams, divisions, and their coaches." },
  seasons: { label: "Edit Seasons", description: "Season dates and registration windows." },
  sponsors: { label: "Sponsors", description: "The club's sponsors and their levels, shown on the website by Sponsors blocks." },
  staff: { label: "Edit Access", description: "Who can sign in to manage the club, and their roles." },
  messages: { label: "Messages", description: "Team announcements and conversations with coaches and parents." },
  // Family portal actions (FamilyPortal.jsx).
  family: { label: "My Family", description: "Your children's teams, schedules, contacts, and files." },
  team: { label: "My Team", description: "Your team's contact list, schedule, and events." },
  me: { label: "My Profile", description: "Edit your player profile and view your team’s schedule." },
  registration: {
    label: "Registration",
    description: "Programs, divisions, and fees; registering children and reviewing registrations.",
  },
  // Planned (TODO.md): listed so each role shows its full set, but they don't
  // open yet.
  billing: {
    label: "Billing",
    description: "Bills, recurring schedules, discount codes, payments, and balances.",
    soon: true,
  },
  signups: {
    label: "Volunteer Sign-up",
    description: "Snack duty, scorekeeping, and other volunteer slots.",
    soon: true,
  },
};

export const WORKSPACES = {
  admin: {
    slug: "admin",
    label: "Admin",
    description: "Everything in the club.",
    actions: ["info", "pages", "schedule", "sponsors", "players", "parents", "teams", "registration", "messages", "staff", "signups", "billing"],
    describe: {
      messages: "Read every team's announcements and conversations, and remove messages.",
      signups: "Create sign-up sheets and the tasks people sign up for, and see who's signed up.",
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
    actions: ["pages"],
    pages: true,
    publish: true,
  },
  content_editor: {
    slug: "content",
    label: "Content Editor",
    description: "Schedule, events, and news.",
    actions: ["schedule", "sponsors"],
    scheduleAll: true,
  },
  coach: {
    slug: "coach",
    label: "Coach",
    description: "Your teams.",
    actions: ["schedule", "players", "teams", "messages"],
    describe: {
      messages: "Announcements and conversations with your teams' parents.",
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
    actions: ["family", "players", "team", "messages", "registration", "signups"],
    describe: {
      messages: "Team announcements, and messages with coaches and other parents.",
      players: "Edit your children’s profiles, add files and find teammates.",
      registration: "Register your children for the club's programs and follow their registrations.",
      signups: "Sign up for snack duty, scorekeeping, and other volunteer slots.",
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
export const ROLE_ORDER = ["admin", "site_builder", "content_editor", "coach"];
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
export function actionsFor(role, teamParent = false) {
  const ws = WORKSPACES[role];
  return ws.actions.filter((key) => key !== "team" || teamParent).map((key) => [key, ACTIONS[key].label, ws.describe?.[key] || ACTIONS[key].description, !!ACTIONS[key].soon]);
}

// The actions a role can open now (not the "coming soon" ones).
export function openActions(role, teamParent = false) {
  return WORKSPACES[role] ? actionsFor(role, teamParent).filter(([, , , soon]) => !soon).map(([key]) => key) : [];
}

export function workspaceBySlug(slug) {
  if (slug === "team-parent") return "parent"; // Old bookmarks resolve within the parent workspace.
  return [...ROLE_ORDER, ...FAMILY_ROLES].find((role) => WORKSPACES[role].slug === slug) || null;
}

export function workspaceHref(siteId, role, action) {
  return `#/sites/${siteId}/${WORKSPACES[role].slug}${action ? `/${action}` : ""}`;
}
