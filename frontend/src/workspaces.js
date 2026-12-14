// After sign-in: pick a club, then one of your roles there, then one of the
// actions that role allows. Each action is an editor section; the Lambdas
// enforce what each role may really do, these decide what each role sees.
// URLs are #/sites/<site_id>/<role slug>/<action>.
//
// Flags passed to the club sections:
//   scheduleAll - every team's schedule, club-wide events, and News
//   playersAll  - every team's roster (coaches edit their own)
//   teamsAll    - add, rename, and assign coaches to teams
//   pages       - the page editor and club settings (design)
//   publish     - the Publish button

// What each action is called and does. A role can describe an action
// differently (a coach's Edit Content is just their teams' schedule).
export const ACTIONS = {
  pages: { label: "Web Builder", description: "Pages, blocks, the club's look, and publishing." },
  info: { label: "Club Info", description: "Contact details and social links, usable on the website through tags." },
  schedule: { label: "Edit Content", description: "Games, practices, events, and news for every team." },
  players: { label: "Edit Players", description: "Rosters and family contacts for every team." },
  teams: { label: "Edit Teams", description: "Teams, divisions, and their coaches." },
  seasons: { label: "Edit Seasons", description: "Season dates and registration windows." },
  sponsors: { label: "Sponsors", description: "The club's sponsors and their levels, shown on the website by Sponsors blocks." },
  staff: { label: "Edit Access", description: "Who can sign in to manage the club, and their roles." },
  // Family portal actions (FamilyPortal.jsx).
  family: { label: "My Family", description: "Your children's teams, schedules, contacts, and files." },
  team: { label: "My Team", description: "Your team's contact list, schedule, and events." },
  me: { label: "My Profile", description: "Your profile and your team's schedule." },
  // Planned (TODO.md §1 Player Registration, §3/§4, and §2b): listed so
  // each role shows its full set of actions, but they don't open anything
  // yet.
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
    actions: ["info", "pages", "schedule", "sponsors", "players", "teams", "seasons", "staff", "signups", "billing"],
    describe: { signups: "Create sign-up sheets and the tasks people sign up for, and see who's signed up." },
    scheduleAll: true,
    playersAll: true,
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
      players: "Your teams' rosters and family contacts.",
      teams: "Your teams' descriptions and photos.",
    },
  },

  // Family roles (TODO.md §0), granted by verified email on club data
  // rather than a Staff row: Parent from a player's guardian email, Player
  // from the player's own email (13+ or approved by a parent), Team Parent
  // from a team's team_parent_emails. Served by the family Lambda.
  parent: {
    slug: "parent",
    label: "Parent",
    description: "Your family.",
    actions: ["family", "registration", "signups"],
    describe: { signups: "Sign up for snack duty, scorekeeping, and other volunteer slots." },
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
