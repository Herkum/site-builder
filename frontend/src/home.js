import { planAllows } from "./buying.js";
import { cartCount, readCart } from "./cart.js";
import { localRow } from "./format.js";
import { money } from "./registration.js";
import { teamLabel } from "./teams.js";
import { actionsFor, clubRoles } from "./workspaces.js";

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

// A store item on sale: switched on, from its start date through its end date.
export const forSale = (item, today = new Date().toLocaleDateString("en-CA")) =>
  item.on === "on" && (item.start_date || "") <= today && today <= (item.end_date || "9999");

// Home's rules (ClubHome.jsx draws them): which tools a person gets and how
// they're grouped, their week, and what needs them. Presentation only; the
// Lambdas enforce access. Tests: scripts/home.test.js.

// Actions a staff role shares with the parent role but that open different
// screens (a coach's team directory vs. the household editor; an admin's
// programs vs. registering their own children; the club's ledger vs. the
// family's statement): such a person gets both.
const PARENT_COPIES = { players: "My players", registration: "My registrations", billing: "My billing" };

// Home's short lines. Roles not listed here, and actions without one, keep
// workspaces.js's description.
const CLUB_HINTS = {
  pages: "Pages, look, publishing", schedule: "Games, events, news", sponsors: "Sponsors and levels", players: "Rosters and files",
  parents: "Contacts and sign-in", teams: "Divisions and coaches", registration: "Programs and sign-ups", billing: "Charges and payments",
  messages: "Inbox and announcements", signups: "Snacks, scorekeeping", team_albums: "Team photos, team only", info: "Contact details, payments",
  manage_store: "Items, prices and sale dates", staff: "Staff and roles", activity: "Who changed what",
};
const HINTS = {
  admin: CLUB_HINTS,
  club_manager: { staff: "Add or remove the club's Admins" },
  coach: {
    schedule: "Games, practices and scores", players: "Rosters and family contacts", teams: "Team descriptions and photos",
    messages: "Inbox and announcements", signups: "Who's helping your teams",
  },
  parent: {
    family: "Contacts, schedules and files", players: "Your children and their teammates", team: "Contact list and team events",
    messages: "Inbox and announcements", registration: "Programs for your children",
    signups: "Snacks, scorekeeping and more", billing: "What you owe and have paid", store: "Uniforms and gear", cart: "Ready to pay",
  },
};

// Every action from the person's roles in the club, once, through the first
// role in clubRoles order (staff first, Admin first).
// Tools a club's plan may leave out.
const PLAN_TOOLS = { pages: "site_builder", team_albums: "albums", store: "store" };

export function homeTools(site) {
  const seen = new Set();
  const tools = [];
  for (const role of clubRoles(site)) {
    for (const [action, label, description, soon] of actionsFor(role, site.team_parent === true, site.family_pending === true, site.statement !== false)) {
      if (PLAN_TOOLS[action] && !planAllows(site, PLAN_TOOLS[action])) continue; // not on the club's plan
      if (action === "manage_store" && !planAllows(site, "store") && !site.info?.store?.length) continue;
      if (action === "store" && !site.info?.store?.some((item) => forSale(item))) continue; // nothing for sale
      if (action === "cart" && !cartCount(readCart(site.site_id))) continue;
      const copy = role === "parent" && seen.has(action) && PARENT_COPIES[action];
      if (seen.has(action) && !copy) continue;
      seen.add(action);
      tools.push({ role, action, label: copy || label, description: HINTS[role]?.[action] || description, soon });
    }
  }
  return tools;
}

const GROUPS = [
  ["family", "Your family"],
  ["player", "Player"],
  ["coaching", "Coaching"],
  ["shared", "Family and team"],
  ["settings", "Club Management"],
  ["website", "Website Admin"],
  ["money", "Transactions"],
  ["teams", "Players and Teams"],
  ["communication", "Communications"],
];
const ACTION_GROUPS = {
  pages: "website", schedule: "website", sponsors: "website",
  teams: "teams", players: "teams", parents: "teams", seasons: "teams", scores: "teams",
  registration: "money", billing: "money", manage_store: "money",
  messages: "communication", signups: "communication", team_albums: "communication",
  info: "settings", staff: "settings", activity: "settings",
};

// The tools under headings, as [{ key, name, tools }]. Tasks has its own
// panel and My Staff Profile is in the account menu.
export function toolGroups(tools, coaching = "") {
  const parent = tools.some((t) => t.role === "parent");
  const groupOf = ({ role, action }) => {
    if (role === "parent") return "family";
    if (role === "player") return "player";
    if (role !== "coach") return ACTION_GROUPS[action] || "settings";
    return parent && (action === "messages" || action === "signups" || action === "team_albums") ? "shared" : "coaching";
  };
  return GROUPS.map(([key, name]) => ({
    key,
    name: key === "coaching" && coaching ? `Coaching ${coaching}` : name,
    tools: tools.filter((t) => t.action !== "tasks" && t.action !== "profile" && groupOf(t) === key),
  })).filter((g) => g.tools.length);
}

// Roles whose work covers every team's schedule; they see the club's whole
// week. (Web Builder and Accounting don't use the schedule; Coaches, Team
// Managers and Scorekeepers see their own teams'.)
const CLUB_WIDE = new Set(["admin", "content_editor"]);
// A staff role and the team list that names its teams.
const TEAM_LISTS = { coach: "coach_emails", team_manager: "manager_emails" };

// What to load for the week: `staff` (the club) and/or `family` (the portal).
export function scheduleSources(site) {
  const roles = clubRoles(site);
  const clubWide = roles.some((r) => CLUB_WIDE.has(r));
  return {
    clubWide,
    staff: clubWide || roles.some((r) => r in TEAM_LISTS),
    family: !site.family_pending && roles.some((r) => r === "parent" || r === "player"),
  };
}

const listNames = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const lower = (value) => String(value || "").trim().toLowerCase();

// The person's schedule from what was loaded: every event for club-wide
// roles, else their coached and family teams' plus club-wide events. Each
// says who it's for (`kids`: first names, `coaching`).
export function mySchedule({ club, family, email, clubWide }) {
  const teams = new Map([...(family?.teams || []), ...(club?.teams || [])].map((t) => [t.team_id, t]));
  const places = new Map([...(family?.locations || []), ...(club?.locations || [])].map((l) => [l.location_id, l.name]));
  const me = lower(email);
  // By the role, not the list alone: a list can outlive the role.
  const listed = (role) =>
    new Set(
      (club?.roles || []).includes(role)
        ? (club.teams || []).filter((t) => (t[TEAM_LISTS[role]] || []).some((e) => lower(e) === me)).map((t) => t.team_id)
        : []
    );
  const coached = listed("coach");
  const staffed = new Set([...coached, ...listed("team_manager")]);
  const games = new Map((family?.schedule || []).map((g) => [g.game_id, g]));
  for (const g of club?.schedule || []) {
    if (clubWide || !g.team_id || staffed.has(g.team_id)) games.set(g.game_id, g);
  }
  const events = [...games.values()]
    .filter((g) => g.date)
    .map((g) => {
      const team = g.team_id ? teamLabel(teams.get(g.team_id)) : "";
      const kids = g.team_id
        ? [...new Set((family?.children || []).filter((c) => c.team_id === g.team_id).map((c) => c.first_name).filter(Boolean))]
        : [];
      // By the browser's clock, so a late game can land on the next day.
      return { ...localRow(g), team, kids, coaching: coached.has(g.team_id), place: places.get(g.location_id) || g.location || "" };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || ""));
  return { events, coached: [...coached].map((id) => teamLabel(teams.get(id))).filter(Boolean) };
}

// "U10 Red vs Lakeside", "U10 Red practice", or the event's own title. With
// `personal`, a parent's own children stand in for the team: "Mateo vs
// Lakeside", "Mateo has practice".
export function eventTitle(e, personal = false) {
  const kids = personal && !e.coaching ? listNames(e.kids) : "";
  if (e.kind === "practice") {
    if (kids) return `${kids} ${e.kids.length > 1 ? "have" : "has"} practice`;
    return e.team ? `${e.team} practice` : "Practice";
  }
  if (e.kind === "event") return e.title || "Event";
  const who = kids || e.team;
  if (!e.opponent) return who ? `${who} game` : "Game";
  return `${who} ${e.home_away === "away" ? "at" : "vs"} ${e.opponent}`.trim();
}

// The line under it: who it's for (when the title doesn't say), then where.
export function eventDetail(e) {
  const kids = listNames(e.kids);
  const inTitle = kids && !e.coaching && e.kind !== "event";
  return [e.coaching && "You're coaching", kids && !inTitle && kids, e.team && (inTitle || e.kind === "event") && e.team, e.place]
    .filter(Boolean)
    .join(", ");
}

// Dates are ISO days in the club's time zone; UTC here only steps them.
export function todayIn(timeZone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers
const lastDay = (e) => (e.end_date > e.date ? e.end_date : e.date);

// Monday to Sunday around `today`; an event of several days is on each.
// `from`: a day in the week to show (another week: Home's arrows).
export function weekDays(events, today, from = today) {
  const monday = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((date) => ({
    date,
    today: date === today,
    events: events.filter((e) => e.date <= date && lastDay(e) >= date),
  }));
}

// Today and the six days after it; `next` is the first event later than that.
export function upcoming(events, today) {
  const end = addDays(today, 6);
  const ahead = events.filter((e) => lastDay(e) >= today);
  return { soon: ahead.filter((e) => e.date <= end), next: ahead.find((e) => e.date > end) || null };
}

// Tasks as short rows: families to approve one by one (approved right on
// Home, first three), the rest one row per kind.
const APPROVALS_SHOWN = 3;
// Where the club is over a plan (the club GET's `plan_check`, admins): over
// the smaller plan its Club Manager picked (renewing on it waits for this
// clean-up), or over its own plan (its limits shrank). Rows for Needs you.
const CLEAN_UP = { families: "parents", teams: "teams", storage_gb: "schedule" };

export function planRows(check) {
  if (!check) return [];
  const rows = [];
  const over = (plan, detail) => {
    for (const o of plan.over) {
      const used = o.what === "storage_gb" ? Number(o.used).toLocaleString(undefined, { maximumFractionDigits: 1 }) : o.used;
      rows.push({ key: `plan-${plan.plan_id}-${o.what}`, title: `${used} ${o.label}: the ${plan.name} plan allows ${o.limit}`,
        detail, action: CLEAN_UP[o.what], button: "Clean up" });
    }
  };
  if (check.wanted) {
    if (check.wanted.over.length) over(check.wanted, `Clean up so the club can move to ${check.wanted.name}`);
    else rows.push({ key: "plan-ready", title: `The club fits the ${check.wanted.name} plan now`, detail: "Its Club Manager can renew on it in My Clubs" });
  }
  if (check.current) over(check.current, "No new ones until the club is under its plan");
  // Near or at a limit (not over): before it stops new ones.
  for (const n of check.current?.near || []) {
    const used = n.what === "storage_gb" ? Number(n.used).toLocaleString(undefined, { maximumFractionDigits: 1 }) : n.used;
    rows.push({ key: `plan-near-${n.what}`, title: `${used} of ${n.limit} ${n.label}${n.level === "full" ? ": full" : ""}`,
      detail: n.level === "full" ? `Nothing new until there's room; its Club Manager can buy more in My Clubs` : `Near the ${check.current.name} plan's limit; its Club Manager can buy more in My Clubs` });
  }
  return rows;
}

export function taskRows(tasks) {
  const of = (kind) => tasks.filter((t) => t.kind === kind);
  const rows = [];
  const families = of("family_approval");
  for (const t of families.slice(0, APPROVALS_SHOWN)) {
    rows.push({ key: t.id, title: `Approve ${t.title}`, detail: t.detail || "Joined online", approve: t });
  }
  const more = families.length - APPROVALS_SHOWN;
  if (more > 0) {
    rows.push({ key: "families", title: `Approve ${more} more ${more === 1 ? "family" : "families"}`, detail: "Joined online", action: "tasks", button: "Review" });
  }
  const group = (kind, action, button, title, detail) => {
    const found = of(kind);
    if (found.length) rows.push({ key: kind, title: title(found), detail: detail(found), action, button });
  };
  const total = (list) => money(list.reduce((sum, t) => sum + (Number(t.amount_cents) || 0), 0));
  const where = (list) => [...new Set(list.map((t) => t.detail).filter(Boolean))].slice(0, 2).join(", ");
  group("registration_review", "registration", "Review",
    (l) => (l.length === 1 ? `Review ${l[0].title}'s registration` : `Review ${l.length} registrations`), where);
  group("waitlist_spot", "registration", "Review",
    (l) => (l.length === 1 ? `Offer ${l[0].title} a spot` : `Offer spots to ${l.length} waitlisted players`),
    (l) => (l.length === 1 ? `${l[0].detail || "Waitlisted"}, room now` : "Their programs have room now"));
  group("refund", "billing", "Decide",
    (l) => (l.length === 1 ? `Decide a ${total(l)} refund` : `Decide ${l.length} refunds`),
    (l) => (l.length === 1 ? [l[0].title, l[0].detail].filter(Boolean).join(", ") : `${total(l)} in all`));
  group("overdue", "billing", "Review",
    (l) => (l.length === 1 ? `${l[0].title} is overdue` : `${l.length} families are overdue`), (l) => `${total(l)} past due`);
  return rows;
}

// WCAG contrast between two #rrggbb colors (1 to 21).
export function luminance(hex) {
  const n = Number.parseInt(String(hex).slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// The band in the club's own color: white or dark words, whichever reads
// better, on day cards shaded so the words never lose contrast.
const DARK = "#1d2330";
export function bandColors(primary) {
  const band = HEX_COLOR_RE.test(primary || "") ? primary : "#2f5bea";
  const white = contrastRatio("#ffffff", band) >= Math.min(4.5, contrastRatio(DARK, band));
  const cell = !white ? "rgba(255, 255, 255, 0.35)" : luminance(band) < 0.08 ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.2)";
  return { "--band": band, "--band-text": white ? "#ffffff" : DARK, "--band-cell": cell };
}
