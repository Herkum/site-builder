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
  // Family portal actions (FamilyPortal.jsx).
  family: { label: "My Family", description: "Your children's teams, schedules, contacts, and files." },
  team: { label: "My Team", description: "Your team's contact list, schedule, and events." },
  me: { label: "My Profile", description: "Edit your player profile and view your team’s schedule." },
  // Planned (TODO.md): listed so each role shows its full set, but they don't
  // open yet.
  registration: {
    label: "Registration",
    description: "Register your children for the club's programs and seasons, and pay.",
    soon: true,
  },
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
    actions: ["info", "pages", "schedule", "sponsors", "players", "parents", "teams", "seasons", "staff", "signups", "billing"],
    describe: { signups: "Create sign-up sheets and the tasks people sign up for, and see who's signed up." },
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
    actions: ["schedule", "players", "teams"],
    describe: {
      schedule: "Your teams' games, practices, events, and scores.",
      players: "View your teams’ rosters, family contacts and files.",
      teams: "Your teams' descriptions and photos.",
    },
  },

  // Family roles, from verified email on club data (family Lambda): Parent
  // (guardian email), Player (own email, 13+ or approved), Team Parent
  // (team_parent_emails).
  parent: {
    slug: "parent",
    label: "Parent",
    description: "Your family.",
    actions: ["family", "players", "registration", "signups"],
    describe: { players: "Edit your children’s profiles, add files and find teammates.", signups: "Sign up for snack duty, scorekeeping, and other volunteer slots." },
    family: true,
  },
  team_parent: {
    slug: "team-parent",
    label: "Team Parent",
    description: "Helping run your team.",
    actions: ["team", "signups"],
    describe: { signups: "Run your team's sign-up sheets, see who's signed up, and sign up yourself." },
    family: true,
  },
  player: {
    slug: "player",
    label: "Player",
    description: "You.",
    actions: ["me"],
    family: true,
  },
};

// Staff roles, as stored in the Staff table.
export const ROLE_ORDER = ["admin", "site_builder", "content_editor", "coach"];
// Family roles, as the sites and family Lambdas return them.
export const FAMILY_ROLES = ["parent", "team_parent", "player"];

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
export function actionsFor(role) {
  const ws = WORKSPACES[role];
  return ws.actions.map((key) => [key, ACTIONS[key].label, ws.describe?.[key] || ACTIONS[key].description, !!ACTIONS[key].soon]);
}

// The actions a role can open now (not the "coming soon" ones).
export function openActions(role) {
  return (WORKSPACES[role]?.actions || []).filter((key) => !ACTIONS[key].soon);
}

export function workspaceBySlug(slug) {
  return [...ROLE_ORDER, ...FAMILY_ROLES].find((role) => WORKSPACES[role].slug === slug) || null;
}

export function workspaceHref(siteId, role, action) {
  return `#/sites/${siteId}/${WORKSPACES[role].slug}${action ? `/${action}` : ""}`;
}
