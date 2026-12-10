// Turns a site's pages into static HTML.
//
// This file and backend/functions/publish/renderer.py are ports of each
// other: the editor preview renders with this one, publishing renders with
// the Python one, and backend/tests/test_renderer_parity.py fails if their
// output for the same input ever differs. Change both together.

export const FONT_PAIRS = {
  modern: {
    label: "Modern",
    families: ["Inter"],
    heading: "'Inter', system-ui, sans-serif",
    body: "'Inter', system-ui, sans-serif",
  },
  classic: {
    label: "Classic",
    families: ["Playfair Display", "Source Serif 4"],
    heading: "'Playfair Display', Georgia, serif",
    body: "'Source Serif 4', Georgia, serif",
  },
  friendly: {
    label: "Friendly",
    families: ["Poppins", "Nunito"],
    heading: "'Poppins', system-ui, sans-serif",
    body: "'Nunito', system-ui, sans-serif",
  },
  technical: {
    label: "Technical",
    families: ["Space Grotesk", "IBM Plex Sans"],
    heading: "'Space Grotesk', system-ui, sans-serif",
    body: "'IBM Plex Sans', system-ui, sans-serif",
  },
};

export const DEFAULT_THEME = {
  primary: "#2f5bea",
  background: "#ffffff",
  text: "#1d2330",
  fonts: "modern",
  nav: "top",
};

// Where the site's page links go: a header bar across the top, or a
// sidebar down the left (which falls back to the top bar on phones).
export const NAV_LAYOUTS = { top: "Top header", side: "Left sidebar" };

// The one script on every published page. It runs in <head> and listens on
// document, so it needs no DOM yet, and it tags <html> with sb-js so things
// only hide when the script can bring them back.
// - Phone-width menu (below 720px): the page links hide behind a Menu
//   button, as basketball-website's initNavToggle does.
// - Schedule team filter: shows one team's rows (data-team) and hides
//   months left empty.
const SITE_SCRIPT = `(function () {
  var root = document.documentElement;
  root.classList.add("sb-js");
  function setOpen(open) {
    root.classList.toggle("sb-menu-open", open);
    var button = document.querySelector(".sb-menu-button");
    if (button) {
      button.setAttribute("aria-expanded", String(open));
      button.textContent = open ? "Close" : "Menu";
    }
    return button;
  }
  document.addEventListener("click", function (e) {
    if (e.target.closest(".sb-menu-button")) setOpen(!root.classList.contains("sb-menu-open"));
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && root.classList.contains("sb-menu-open")) {
      var button = setOpen(false);
      if (button) button.focus();
    }
  });
  document.addEventListener("click", function (e) {
    var picked = e.target.closest(".sb-team-filter button");
    if (!picked) return;
    var block = picked.closest(".sb-block");
    var team = picked.getAttribute("data-filter");
    block.querySelectorAll(".sb-team-filter button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === picked));
    });
    block.querySelectorAll("[data-team]").forEach(function (row) {
      row.hidden = team !== "" && row.getAttribute("data-team") !== team;
    });
    block.querySelectorAll(".sb-month-group").forEach(function (group) {
      group.hidden = !group.querySelector("[data-team]:not([hidden])");
    });
  });
})();`;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const IMAGE_WIDTHS = ["full", "wide", "narrow"];

// Block props come from user-edited JSON, so anything that isn't the
// expected type is treated as empty rather than stringified.
function str(value) {
  return typeof value === "string" ? value : "";
}

function num(value) {
  return typeof value === "number" ? value : 0;
}

function obj(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function list(value) {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function esc(value) {
  return str(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(value) {
  const url = str(value).trim();
  if (!url) return "";
  if (/^(https?:|mailto:|tel:)/i.test(url) || url.startsWith("/") || url.startsWith("#")) return url;
  return "#";
}

// For url('...') inside a style attribute. HTML-escaping alone isn't enough
// there: the parser decodes &#39; back to ' before CSS sees it, so the
// characters that could end the url() are percent-encoded instead.
function cssUrl(value) {
  return safeUrl(value).replace(
    /[\s'"()\\]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")
  );
}

function paragraphs(value) {
  return str(value)
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function heading(tag, value) {
  return str(value) ? `<${tag}>${esc(value)}</${tag}>` : "";
}

function button(text, url) {
  if (!str(text)) return "";
  return `<a class="sb-button" href="${esc(safeUrl(url) || "#")}">${esc(text)}</a>`;
}

function placeholder(ctx, label) {
  return ctx.preview ? `<div class="sb-placeholder">${esc(label)}</div>` : "";
}

function section(block, classes, inner, extra = "") {
  const cls = ["sb-block", `sb-${block.type}`, ...classes].join(" ");
  return `<section class="${cls}" data-block-id="${esc(block.id)}"${extra}><div class="sb-inner">${inner}</div></section>`;
}

// Staff on the Contact block. ctx.staff is the club's Staff rows; only
// people marked show_on_site (with a name) appear, and their sign-in email
// only with show_email.

const STAFF_FILTERS = ["all", "coaches", "admins"];
const ROLE_TITLES = { admin: "Club admin", coach: "Coach" };

function staffCards(staff, which) {
  const people = list(staff)
    .filter(
      (m) =>
        m.show_on_site === true &&
        str(m.name) &&
        (which === "all" || m.role === (which === "coaches" ? "coach" : "admin"))
    )
    // Admins first, then by name (stable, like Python's sort).
    .sort((a, b) => {
      const rank = (m) => (m.role === "admin" ? 0 : 1);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return str(a.name) < str(b.name) ? -1 : str(a.name) > str(b.name) ? 1 : 0;
    });
  const cards = people.map((m) => {
    const photo = safeUrl(m.photo);
    const image = photo && photo !== "#" ? `<img class="sb-person-photo" src="${esc(photo)}" alt="" loading="lazy">` : "";
    const title = str(m.title) || (Object.prototype.hasOwnProperty.call(ROLE_TITLES, str(m.role)) ? ROLE_TITLES[m.role] : "");
    const links = [];
    if (m.show_email === true && str(m.email)) links.push(`<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>`);
    if (str(m.phone)) links.push(`<a href="tel:${esc(m.phone.replace(/[^0-9+]/g, ""))}">${esc(m.phone)}</a>`);
    const contact = links.length ? `<p class="sb-person-contact">${links.join("")}</p>` : "";
    return (
      `<div class="sb-person">${image}<div class="sb-person-text">${heading("h3", m.name)}` +
      (title ? `<p class="sb-person-title">${esc(title)}</p>` : "") +
      `${paragraphs(m.bio)}${contact}</div></div>`
    );
  });
  return cards.length ? `<div class="sb-people">${cards.join("")}</div>` : "";
}

// Schedule. Games, practices, and events are club data (the Schedule
// table), passed in as ctx.schedule, with ctx.teams for team names. Like
// News, what's "upcoming" is decided by ctx.today. Modelled on
// basketball-website's schedule page: a month-grouped table with a team
// filter (wired up by SITE_SCRIPT), vs/at matchups, and W/L results.

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SCHEDULE_LAYOUTS = ["table", "cards", "compact"];
const SCHEDULE_SHOW = ["upcoming", "results", "all"];

// A real calendar date, or null. Years below 1000 are refused because
// Date.UTC maps 0-99 to 1900-1999.
function parseDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000) return null;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, mo, d, weekday: t.getUTCDay() };
}

function mapsUrl(address) {
  try {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address);
  } catch {
    return ""; // a lone surrogate can't be encoded
  }
}

function matchup(g) {
  if (g.kind === "practice") return str(g.title) || "Practice";
  if (g.kind === "event") return str(g.title) || "Event";
  return (g.home_away === "away" ? "at " : "vs ") + str(g.opponent);
}

function gameResult(g) {
  const score = /^[0-9]{1,3}$/;
  if (g.kind === "practice" || g.kind === "event") return "";
  if (!score.test(str(g.our_score)) || !score.test(str(g.opponent_score))) return "";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  const [cls, label] = us > them ? ["win", "W"] : us < them ? ["loss", "L"] : ["tie", "T"];
  return `<span class="sb-result sb-result-${cls}">${label} ${us}–${them}</span>`;
}

function gameLocation(g) {
  const name = str(g.location) || (g.kind !== "practice" && g.kind !== "event" && g.home_away !== "away" && g.home_away !== "neutral" ? "Home" : "");
  const url = str(g.address) ? mapsUrl(g.address) : "";
  if (url) return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name || g.address)}</a>`;
  return esc(name);
}

function gameLabel(g) {
  return g.kind !== "practice" && g.kind !== "event" && str(g.title) ? ` <span class="sb-game-label">${esc(g.title)}</span>` : "";
}

function gameNotes(g) {
  return str(g.notes) ? `<div class="sb-game-notes">${esc(g.notes)}</div>` : "";
}

function renderSchedule(rows, layout, teamName, showTeam) {
  const teamAttr = (g) => (showTeam ? ` data-team="${esc(g.team_id)}"` : "");
  if (layout === "cards") {
    const cards = rows.map(({ g, date }) => {
      const meta = [esc(str(g.time)), gameLocation(g)].filter((part) => part).join(" · ");
      return (
        `<div class="sb-game-card"${teamAttr(g)}>` +
        `<div class="sb-game-date"><span>${WEEKDAYS[date.weekday]}</span><strong>${date.d}</strong><span>${MONTHS[date.mo - 1]}</span></div>` +
        `<div class="sb-game-text">` +
        (showTeam && teamName(g) ? `<p class="sb-game-team">${esc(teamName(g))}</p>` : "") +
        `<p class="sb-game-matchup">${esc(matchup(g))}${gameLabel(g)}</p>` +
        (meta ? `<p class="sb-game-meta">${meta}</p>` : "") +
        gameResult(g) +
        `</div></div>`
      );
    });
    return `<div class="sb-game-grid">${cards.join("")}</div>`;
  }
  if (layout === "compact") {
    const items = rows.map(({ g, date }) => {
      const when = [`${WEEKDAYS[date.weekday]}, ${MONTHS[date.mo - 1]} ${date.d}`, str(g.time)].filter((part) => part).join(" · ");
      const who = (showTeam && teamName(g) ? `${teamName(g)}: ` : "") + matchup(g);
      return `<li${teamAttr(g)}><span class="sb-game-when">${esc(when)}</span><span class="sb-game-matchup">${esc(who)}${gameLabel(g)}</span>${gameResult(g)}</li>`;
    });
    return `<ul class="sb-game-list">${items.join("")}</ul>`;
  }
  // Table: one per month, like basketball-website's schedule list.
  const hasResults = rows.some(({ g }) => gameResult(g));
  const head =
    "<thead><tr><th>Date</th><th>Time</th>" +
    (showTeam ? "<th>Team</th>" : "") +
    "<th>Event</th><th>Location</th>" +
    (hasResults ? "<th>Result</th>" : "") +
    "</tr></thead>";
  const months = [];
  for (const row of rows) {
    const key = `${row.date.y}-${row.date.mo}`;
    if (!months.length || months[months.length - 1].key !== key) months.push({ key, date: row.date, rows: [] });
    months[months.length - 1].rows.push(row);
  }
  return months
    .map((month) => {
      const body = month.rows
        .map(
          ({ g, date }) =>
            `<tr${teamAttr(g)}><td>${WEEKDAYS[date.weekday]}, ${MONTHS[date.mo - 1]} ${date.d}</td><td>${esc(g.time)}</td>` +
            (showTeam ? `<td>${esc(teamName(g))}</td>` : "") +
            `<td>${esc(matchup(g))}${gameLabel(g)}${gameNotes(g)}</td><td>${gameLocation(g)}</td>` +
            (hasResults ? `<td>${gameResult(g)}</td>` : "") +
            "</tr>"
        )
        .join("");
      return (
        `<div class="sb-month-group"><h3 class="sb-month">${LONG_MONTHS[month.date.mo - 1]} ${month.date.y}</h3>` +
        `<div class="sb-table-wrap"><table class="sb-schedule">${head}<tbody>${body}</tbody></table></div></div>`
      );
    })
    .join("");
}

// News & Events. Posts are club data (the News table), passed in as
// ctx.news; ctx.today (YYYY-MM-DD) decides what's current, the same way
// basketball-website's isNewsActive does: news shows from its date until
// its optional end date, events until their last day. Because published
// pages are static, "today" is the day of the last publish.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NEWS_LAYOUTS = ["list", "cards", "featured", "compact"];

function formatDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : "";
}

// Events soonest first, news newest first (sorts are stable in both
// languages, so ties keep their input order).
function currentPosts(posts, today) {
  const events = list(posts)
    .filter((p) => p.kind === "event" && (str(p.end_date) || str(p.date)) >= today)
    .sort((a, b) => (str(a.date) < str(b.date) ? -1 : str(a.date) > str(b.date) ? 1 : 0));
  const news = list(posts)
    .filter((p) => p.kind !== "event" && str(p.date) && str(p.date) <= today && (!str(p.end_date) || str(p.end_date) >= today))
    .sort((a, b) => (str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0));
  return { events, news };
}

function postMeta(post) {
  let when = formatDate(post.date);
  if (post.kind === "event" && str(post.end_date) && post.end_date !== post.date) when += ` – ${formatDate(post.end_date)}`;
  const parts = [when, str(post.time), str(post.location)].filter((part) => part);
  const tag = post.kind === "event" ? '<span class="sb-post-tag">Event</span>' : "";
  return `<p class="sb-post-meta">${tag}${esc(parts.join(" · "))}</p>`;
}

function postImage(post) {
  const src = safeUrl(post.image);
  return src && src !== "#" ? `<img class="sb-post-photo" src="${esc(src)}" alt="" loading="lazy">` : "";
}

function postId(post) {
  return `news-${esc(post.post_id)}`;
}

// The first paragraph; CSS clamps it to a few lines (rather than cutting
// characters here, where JS and Python count emoji differently).
function excerpt(post) {
  const first = str(post.body).replace(/\r\n/g, "\n").split(/\n\s*\n/)[0].trim();
  return first ? `<p class="sb-post-excerpt">${esc(first)}</p>` : "";
}

// Cards and headlines link to the story's full version on the "Link to"
// page (a List block there gives each story an id).
function postLink(post, moreUrl, inner, cls) {
  const base = safeUrl(moreUrl);
  return base && base !== "#"
    ? `<a class="${cls}" href="${esc(base)}#${postId(post)}">${inner}</a>`
    : `<div class="${cls}">${inner}</div>`;
}

function postCard(post, moreUrl, cls) {
  return postLink(post, moreUrl, `${postImage(post)}<div class="sb-post-text">${postMeta(post)}${heading("h3", post.title)}${excerpt(post)}</div>`, cls);
}

function renderPosts(posts, layout, moreUrl) {
  if (layout === "list") {
    return posts
      .map((p) => `<article class="sb-post" id="${postId(p)}">${postImage(p)}<div class="sb-post-text">${postMeta(p)}${heading("h3", p.title)}${paragraphs(p.body)}</div></article>`)
      .join("");
  }
  if (layout === "compact") {
    const rows = posts.map((p) => `<li>${postLink(p, moreUrl, `${postMeta(p)}<span class="sb-post-title">${esc(p.title)}</span>`, "sb-post-row")}</li>`);
    return `<ul class="sb-post-compact">${rows.join("")}</ul>`;
  }
  let rest = posts;
  let lead = "";
  if (layout === "featured") {
    lead = postCard(posts[0], moreUrl, "sb-post-card sb-post-lead");
    rest = posts.slice(1);
  }
  const grid = rest.length ? `<div class="sb-post-grid">${rest.map((p) => postCard(p, moreUrl, "sb-post-card")).join("")}</div>` : "";
  return lead + grid;
}

const RENDERERS = {
  hero(block, p) {
    const image = cssUrl(p.image);
    const classes = [`sb-align-${p.align === "left" ? "left" : "center"}`];
    if (image) classes.push("sb-has-image");
    let inner = `<h1>${esc(p.heading)}</h1>`;
    if (str(p.subheading)) inner += `<p class="sb-lead">${esc(p.subheading)}</p>`;
    inner += button(p.buttonText, p.buttonUrl);
    const style = image ? ` style="background-image:url('${esc(image)}')"` : "";
    return section(block, classes, inner, style);
  },

  text(block, p) {
    return section(block, [], `<div class="sb-narrow">${heading("h2", p.heading)}${paragraphs(p.body)}</div>`);
  },

  image(block, p, ctx) {
    const src = safeUrl(p.src);
    const width = IMAGE_WIDTHS.includes(p.width) ? p.width : "wide";
    if (!src) {
      const empty = placeholder(ctx, "Add an image");
      return empty ? section(block, [`sb-width-${width}`], empty) : "";
    }
    const caption = str(p.caption) ? `<figcaption>${esc(p.caption)}</figcaption>` : "";
    const figure = `<figure class="sb-figure"><img src="${esc(src)}" alt="${esc(p.alt)}" loading="lazy">${caption}</figure>`;
    return section(block, [`sb-width-${width}`], figure);
  },

  features(block, p) {
    const cards = list(p.items)
      .map((item) => `<div class="sb-card">${heading("h3", item.title)}${paragraphs(item.text)}</div>`)
      .join("");
    return section(block, [], `${heading("h2", p.heading)}<div class="sb-grid">${cards}</div>`);
  },

  gallery(block, p, ctx) {
    const images = list(p.images)
      .filter((item) => safeUrl(item.src))
      .map((item) => `<img src="${esc(safeUrl(item.src))}" alt="${esc(item.alt)}" loading="lazy">`)
      .join("");
    const body = images ? `<div class="sb-gallery">${images}</div>` : placeholder(ctx, "Add some photos");
    return section(block, [], heading("h2", p.heading) + body);
  },

  cta(block, p) {
    return section(block, [], heading("h2", p.heading) + paragraphs(p.text) + button(p.buttonText, p.buttonUrl));
  },

  contact(block, p, ctx) {
    const rows = [];
    if (str(p.email)) {
      rows.push(`<li><span>Email</span><a href="mailto:${esc(p.email.trim())}">${esc(p.email)}</a></li>`);
    }
    if (str(p.phone)) {
      rows.push(`<li><span>Phone</span><a href="tel:${esc(p.phone.replace(/[^0-9+]/g, ""))}">${esc(p.phone)}</a></li>`);
    }
    if (str(p.address)) {
      rows.push(`<li><span>Address</span><div>${esc(p.address.replace(/\r\n/g, "\n")).replace(/\n/g, "<br>")}</div></li>`);
    }
    const details = rows.length ? `<ul class="sb-contact">${rows.join("")}</ul>` : "";
    const which = STAFF_FILTERS.includes(p.staff) ? p.staff : "";
    let people = which ? staffCards(ctx.staff, which) : "";
    if (which && !people) people = placeholder(ctx, "No staff to show yet: turn on “Show on the website” in the Staff tab.");
    return section(block, [], `<div class="sb-narrow">${heading("h2", p.heading)}${details}</div>${people}`);
  },
  news(block, p, ctx) {
    const layout = NEWS_LAYOUTS.includes(p.layout) ? p.layout : "cards";
    const show = ["news", "events"].includes(p.show) ? p.show : "both";
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    const { events, news } = currentPosts(ctx.news, str(ctx.today));
    const groups = [];
    if (show !== "news") groups.push(["Upcoming events", events]);
    if (show !== "events") groups.push(["News", news]);
    const filled = groups
      .map(([label, posts]) => [label, limit ? posts.slice(0, limit) : posts])
      .filter(([, posts]) => posts.length);
    let body = filled
      .map(([label, posts]) =>
        (filled.length > 1 ? `<h3 class="sb-post-group">${label}</h3>` : "") +
        `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl)}</div>`
      )
      .join("");
    if (!body) body = `<p class="sb-post-empty">${show === "events" ? "No upcoming events." : "No news right now."}</p>`;
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], heading("h2", p.heading) + body + more);
  },
  schedule(block, p, ctx) {
    const layout = SCHEDULE_LAYOUTS.includes(p.layout) ? p.layout : "table";
    const show = SCHEDULE_SHOW.includes(p.show) ? p.show : "upcoming";
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    const today = str(ctx.today);
    const team = str(p.team);
    const teams = new Map(list(ctx.teams).map((t) => [str(t.team_id), t]));
    const teamName = (g) => str(teams.get(str(g.team_id))?.name);

    let rows = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team));
    if (show === "upcoming") rows = rows.filter(({ g }) => g.date >= today);
    if (show === "results") rows = rows.filter(({ g }) => g.date < today);
    rows.sort((a, b) => (a.g.date < b.g.date ? -1 : a.g.date > b.g.date ? 1 : 0));
    if (show === "results") rows.reverse();
    if (limit) rows = rows.slice(0, limit);

    // The team filter appears when the block shows every team and more
    // than one is on it; without JavaScript every row just stays visible.
    const showTeam = !team;
    const present = new Set(rows.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter =
      showTeam && filterTeams.length > 1
        ? '<div class="sb-team-filter" role="group" aria-label="Show one team">' +
          '<button type="button" data-filter="" aria-pressed="true">All teams</button>' +
          filterTeams.map((t) => `<button type="button" data-filter="${esc(t.team_id)}" aria-pressed="false">${esc(str(t.name) || "Team")}</button>`).join("") +
          "</div>"
        : "";

    const empty = { upcoming: "Nothing scheduled right now.", results: "No results yet.", all: "Nothing on the schedule yet." }[show];
    const body = rows.length ? renderSchedule(rows, layout, teamName, showTeam) : `<p class="sb-post-empty">${empty}</p>`;
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], heading("h2", p.heading) + filter + body + more);
  },
};

export function renderBlock(block, ctx) {
  block = obj(block);
  const type = str(block.type);
  if (!Object.prototype.hasOwnProperty.call(RENDERERS, type)) return "";
  return RENDERERS[type]({ id: str(block.id), type }, obj(block.props), ctx);
}

export function sortPages(pages) {
  return [...list(pages)].sort((a, b) => {
    const byOrder = num(a.order) - num(b.order);
    if (byOrder) return byOrder;
    const pa = str(a.path);
    const pb = str(b.path);
    return pa < pb ? -1 : pa > pb ? 1 : 0;
  });
}

export function pageHref(basePath, page) {
  const path = str(page.path);
  return basePath + (path ? `${path}/` : "");
}

export function resolveTheme(theme) {
  theme = obj(theme);
  const color = (key) => (HEX_COLOR.test(str(theme[key])) ? theme[key] : DEFAULT_THEME[key]);
  const fonts = Object.prototype.hasOwnProperty.call(FONT_PAIRS, str(theme.fonts)) ? theme.fonts : DEFAULT_THEME.fonts;
  const nav = Object.prototype.hasOwnProperty.call(NAV_LAYOUTS, str(theme.nav)) ? theme.nav : DEFAULT_THEME.nav;
  return { primary: color("primary"), background: color("background"), text: color("text"), fonts, nav };
}

// ctx: { basePath, cssHref | inlineCss, preview, year, today, news, staff, schedule, teams }
export function renderPage(site, pages, page, ctx) {
  site = obj(site);
  page = obj(page);
  const theme = resolveTheme(site.theme);
  const pair = FONT_PAIRS[theme.fonts];
  const siteName = str(site.name) || "Untitled site";
  const pageTitle = str(page.title) || "Untitled";
  const title = str(page.path) ? `${pageTitle} | ${siteName}` : siteName;
  const description = str(page.description) || str(site.description);
  // The club icon: beside the name in the header, and the browser-tab icon.
  const logo = safeUrl(site.logo) === "#" ? "" : safeUrl(site.logo);
  const fontsUrl =
    "https://fonts.googleapis.com/css2?" +
    pair.families.map((f) => `family=${f.replace(/ /g, "+")}:wght@400;600;700`).join("&") +
    "&display=swap";

  const nav = sortPages(pages)
    .filter((p) => p.showInNav !== false)
    .map((p) => {
      const active = str(p.page_id) === str(page.page_id) ? ' class="sb-active"' : "";
      return `<a href="${esc(pageHref(ctx.basePath, p))}" data-page-id="${esc(p.page_id)}"${active}>${esc(str(p.title) || "Untitled")}</a>`;
    })
    .join("");

  let main = list(page.blocks)
    .map((block) => renderBlock(block, ctx))
    .filter((html) => html)
    .join("\n");
  if (!main && ctx.preview) main = '<div class="sb-inner"><div class="sb-empty">This page has no blocks yet.</div></div>';

  const lines = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    description ? `<meta name="description" content="${esc(description)}">` : null,
    logo ? `<link rel="icon" href="${esc(logo)}">` : null,
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    `<link rel="stylesheet" href="${esc(fontsUrl)}">`,
    typeof ctx.inlineCss === "string"
      ? `<style>${ctx.inlineCss}</style>`
      : `<link rel="stylesheet" href="${esc(ctx.cssHref)}">`,
    `<style>:root{--sb-primary:${theme.primary};--sb-bg:${theme.background};--sb-text:${theme.text};` +
      `--sb-heading-font:${pair.heading};--sb-body-font:${pair.body}}</style>`,
    `<script>${SITE_SCRIPT}</script>`,
    "</head>",
    `<body class="sb-nav-${theme.nav}">`,
    `<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="${esc(ctx.basePath)}">` +
      (logo ? `<img class="sb-logo" src="${esc(logo)}" alt="">` : "") +
      `${esc(siteName)}</a>` +
      `<button type="button" class="sb-menu-button" aria-controls="sb-nav" aria-expanded="false">Menu</button>` +
      `<nav class="sb-nav" id="sb-nav">${nav}</nav></div></header>`,
    "<main>",
    main,
    "</main>",
    `<footer class="sb-footer"><div class="sb-inner">&copy; ${ctx.year} ${esc(siteName)}</div></footer>`,
    "</body>",
    "</html>",
  ];
  return lines.filter((line) => line !== null).join("\n") + "\n";
}
