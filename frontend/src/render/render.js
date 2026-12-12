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
      var rowTeam = row.getAttribute("data-team");
      row.hidden = team !== "" && rowTeam !== team && rowTeam !== "*";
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

// A staff member's roles: `roles`, or the single `role` older rows have.
function staffRoles(m) {
  return Array.isArray(m.roles) ? m.roles.filter((r) => typeof r === "string") : [str(m.role)];
}

// Shown when a staff member has no title: Coach over Club admin; other
// roles (site builder, content editor) aren't public titles.
function roleTitle(m) {
  const roles = staffRoles(m);
  return roles.includes("coach") ? "Coach" : roles.includes("admin") ? "Club admin" : "";
}

function staffCards(staff, which) {
  const people = list(staff)
    .filter(
      (m) =>
        m.show_on_site === true &&
        str(m.name) &&
        (which === "all" || staffRoles(m).includes(which === "coaches" ? "coach" : "admin"))
    )
    // Admins first, then by name (stable, like Python's sort).
    .sort((a, b) => {
      const rank = (m) => (staffRoles(m).includes("admin") ? 0 : 1);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return str(a.name) < str(b.name) ? -1 : str(a.name) > str(b.name) ? 1 : 0;
    });
  const cards = people.map((m) => {
    const photo = safeUrl(m.photo);
    const image = photo && photo !== "#" ? `<img class="sb-person-photo" src="${esc(photo)}" alt="" loading="lazy">` : "";
    const title = str(m.title) || roleTitle(m);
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
//
// The kinds render differently: games are matchups with scores; events
// are informational (a name, optional end date for multi-day events,
// details, a "More info" link) and may be for every team (no team_id);
// practices are just a time and place.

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

function isGame(g) {
  return g.kind !== "practice" && g.kind !== "event";
}

// A multi-day event's last day, if it has a real one after its first.
function eventEnd(g) {
  if (g.kind !== "event" || !(str(g.end_date) > str(g.date))) return null;
  return parseDate(g.end_date);
}

// Past once its last day is before today (an event runs to its end date).
function schedulePast(g, today) {
  const end = eventEnd(g);
  return (end ? g.end_date : str(g.date)) < today;
}

// "18:00" -> "6:00 PM". Times from before time pickers were free text and
// pass through unchanged.
function clock(value) {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(str(value));
  if (!m) return str(value);
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? "AM" : "PM"}`;
}

// "5:30 PM – 7:00 PM" for a practice or event with an end time; otherwise
// just the start.
function timeLabel(g) {
  const start = clock(g.time);
  const end = g.kind === "practice" || g.kind === "event" ? clock(g.end_time) : "";
  return start && end ? `${start} – ${end}` : start;
}

function dayLabel(date) {
  return `${WEEKDAYS[date.weekday]}, ${MONTHS[date.mo - 1]} ${date.d}`;
}

function whenLabel(g, date) {
  const end = eventEnd(g);
  return end ? `${dayLabel(date)} – ${dayLabel(end)}` : dayLabel(date);
}

function mapsUrl(address) {
  try {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address);
  } catch {
    return ""; // a lone surrogate can't be encoded
  }
}

function matchup(g) {
  if (g.kind === "practice") return "Practice";
  if (g.kind === "event") return str(g.title) || "Event";
  return (g.home_away === "away" ? "at " : "vs ") + str(g.opponent);
}

function gameResult(g) {
  const score = /^[0-9]{1,3}$/;
  if (!isGame(g)) return "";
  if (!score.test(str(g.our_score)) || !score.test(str(g.opponent_score))) return "";
  const [us, them] = [Number(g.our_score), Number(g.opponent_score)];
  const [cls, label] = us > them ? ["win", "W"] : us < them ? ["loss", "L"] : ["tie", "T"];
  return `<span class="sb-result sb-result-${cls}">${label} ${us}–${them}</span>`;
}

// Saved venues (ctx.locations) by id.
function placesById(locations) {
  return new Map(list(locations).map((v) => [str(v.location_id), v]));
}

// A row's venue: its saved location if it has one, else the free text
// rows had before saved locations.
function place(g, places) {
  const saved = str(g.location_id) ? places.get(str(g.location_id)) : undefined;
  return saved ? { name: str(saved.name), address: str(saved.address) } : { name: str(g.location), address: str(g.address) };
}

// Photo albums (ctx.albums). Each album with photos gets its own published
// page at <basePath>photos/<album_id>/ (written by the publish Lambda), and
// news stories, games, and events link to one by album_id.
const ALBUM_ID = /^[A-Za-z0-9-]{1,64}$/;

// An album's items that can show: a usable src, and not a video that's
// still being converted (or failed to; `status`, set by the albums Lambda).
function albumPhotos(album) {
  return list(album.photos).filter((photo) => !str(photo.status) && safeUrl(photo.src) && safeUrl(photo.src) !== "#");
}

// What a grid shows for an album item: its preview (the scaled-down copy
// the editor made: a thumbnail, or a video's still frame), else the image
// itself. A video without a still frame has nothing to show.
function mediaThumb(photo) {
  const preview = safeUrl(photo.preview);
  if (preview && preview !== "#") return preview;
  return photo.type === "video" ? "" : safeUrl(photo.src);
}

// "5 photos · 1 video"
function mediaCount(photos) {
  const videos = photos.filter((photo) => photo.type === "video").length;
  const images = photos.length - videos;
  return [
    images ? `${images} photo${images === 1 ? "" : "s"}` : "",
    videos ? `${videos} video${videos === 1 ? "" : "s"}` : "",
  ].filter((part) => part).join(" · ");
}

// Albums that have a page: a usable id and at least one photo.
function albumsById(albums) {
  return new Map(
    list(albums)
      .filter((a) => ALBUM_ID.test(str(a.album_id)) && albumPhotos(a).length)
      .map((a) => [a.album_id, a])
  );
}

function albumHref(basePath, albumId) {
  return `${str(basePath)}photos/${albumId}/`;
}

// "Photos (12)" for a row (story, game, or event) linked to an album.
function photosLink(row, albums, basePath, cls) {
  const album = str(row.album_id) ? albums.get(str(row.album_id)) : undefined;
  if (!album) return "";
  return `<a class="${cls}" href="${esc(albumHref(basePath, album.album_id))}">Photos (${albumPhotos(album).length})</a>`;
}

function gameLocation(g, places) {
  const home = isGame(g) && g.home_away !== "away" && g.home_away !== "neutral";
  const venue = place(g, places);
  const name = venue.name || (home ? "Home" : "");
  const url = venue.address ? mapsUrl(venue.address) : "";
  if (url) return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name || venue.address)}</a>`;
  return esc(name);
}

// A game's tags as pills (or the single `title` label games had before
// tags). Practices and events have none.
function gameLabel(g) {
  if (!isGame(g)) return "";
  const tags = Array.isArray(g.tags) ? g.tags.filter((t) => typeof t === "string" && t) : [];
  const labels = tags.length ? tags : str(g.title) ? [g.title] : [];
  return labels.map((t) => ` <span class="sb-game-label">${esc(t)}</span>`).join("");
}

function gameNotes(g) {
  return g.kind !== "event" && str(g.notes) ? `<div class="sb-game-notes">${esc(g.notes)}</div>` : "";
}

function eventLink(g) {
  const url = g.kind === "event" ? safeUrl(g.link) : "";
  return url && url !== "#" ? `<a class="sb-game-link" href="${esc(url)}" target="_blank" rel="noopener">More info</a>` : "";
}

// Events' details: in full in the table, the first paragraph on cards
// (clamped by CSS).
function eventDetails(g, full) {
  if (g.kind !== "event" || !str(g.details)) return "";
  if (full) return `<div class="sb-game-details">${paragraphs(g.details)}</div>`;
  const first = str(g.details).replace(/\r\n/g, "\n").split(/\n\s*\n/)[0].trim();
  return first ? `<p class="sb-game-details">${esc(first)}</p>` : "";
}

function renderSchedule(rows, layout, teamLabel, showTeam, places, photos) {
  // Club-wide events (no team) match every team in the filter.
  const teamAttr = (g) => (showTeam ? ` data-team="${esc(str(g.team_id) || "*")}"` : "");
  const kindClass = (g) => (g.kind === "event" ? " sb-kind-event" : g.kind === "practice" ? " sb-kind-practice" : "");
  if (layout === "cards") {
    const cards = rows.map(({ g, date }) => {
      const end = eventEnd(g);
      const meta = [end ? `Through ${dayLabel(end)}` : "", esc(timeLabel(g)), gameLocation(g, places)].filter((part) => part).join(" · ");
      return (
        `<div class="sb-game-card${kindClass(g)}"${teamAttr(g)}>` +
        `<div class="sb-game-date"><span>${WEEKDAYS[date.weekday]}</span><strong>${date.d}</strong><span>${MONTHS[date.mo - 1]}</span></div>` +
        `<div class="sb-game-text">` +
        (showTeam && teamLabel(g) ? `<p class="sb-game-team">${esc(teamLabel(g))}</p>` : "") +
        `<p class="sb-game-matchup">${esc(matchup(g))}${gameLabel(g)}</p>` +
        (meta ? `<p class="sb-game-meta">${meta}</p>` : "") +
        eventDetails(g, false) +
        gameResult(g) +
        eventLink(g) +
        photos(g) +
        `</div></div>`
      );
    });
    return `<div class="sb-game-grid">${cards.join("")}</div>`;
  }
  if (layout === "compact") {
    const items = rows.map(({ g, date }) => {
      const when = [whenLabel(g, date), timeLabel(g)].filter((part) => part).join(" · ");
      const who = (showTeam && teamLabel(g) ? `${teamLabel(g)}: ` : "") + matchup(g);
      return (
        `<li class="${kindClass(g).trim()}"${teamAttr(g)}><span class="sb-game-when">${esc(when)}</span>` +
        `<span class="sb-game-matchup">${esc(who)}${gameLabel(g)}</span>${gameResult(g)}${eventLink(g)}${photos(g)}</li>`
      );
    });
    return `<ul class="sb-game-list">${items.join("")}</ul>`;
  }
  // Table: one per month (by first day), like basketball-website's list.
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
            `<tr class="${kindClass(g).trim()}"${teamAttr(g)}><td>${esc(whenLabel(g, date))}</td><td>${esc(timeLabel(g))}</td>` +
            (showTeam ? `<td>${esc(teamLabel(g))}</td>` : "") +
            `<td><span class="sb-game-matchup">${esc(matchup(g))}</span>${gameLabel(g)}${gameNotes(g)}${eventDetails(g, true)}${eventLink(g)}${photos(g)}</td>` +
            `<td>${gameLocation(g, places)}</td>` +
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

// Roster. Players are club data (ctx.players). Only the public fields
// below are ever read, so contact details can't reach a page, and a birth
// date only when marked public; height and weight show only when the
// block opts in.

const ROSTER_LAYOUTS = ["table", "cards"];

function playerName(p) {
  return [str(p.first_name), str(p.last_name)].filter((part) => part).join(" ");
}

function hasNumber(p) {
  return /^[0-9]{1,3}$/.test(str(p.number));
}

// A player's birth date, only if marked public (the publish Lambda also
// drops it otherwise; the editor preview has every field).
function birthDate(p) {
  return p.birth_date_public === true ? formatDate(p.birth_date) : "";
}

// Grade and weight are whole numbers now; older free text shows as is.
function withUnit(value, [before, after]) {
  value = str(value);
  return /^[0-9]{1,3}$/.test(value) ? `${before}${value}${after}` : value;
}

// Numbered players first, by number, then by last and first name.
function sortRoster(players) {
  return players.sort((a, b) => {
    if (hasNumber(a) !== hasNumber(b)) return hasNumber(a) ? -1 : 1;
    if (hasNumber(a) && Number(a.number) !== Number(b.number)) return Number(a.number) - Number(b.number);
    for (const field of ["last_name", "first_name"]) {
      if (str(a[field]) < str(b[field])) return -1;
      if (str(a[field]) > str(b[field])) return 1;
    }
    return 0;
  });
}

// News & Events. Stories are club data (the News table, ctx.news);
// events come from the schedule (ctx.schedule entries of kind "event"),
// so an event is entered once and shows on both blocks. ctx.today
// (YYYY-MM-DD) decides what's current, the same way basketball-website's
// isNewsActive does: a story shows from its date until its optional end
// date, an event until its last day. Because published pages are static,
// "today" is the day of the last publish.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NEWS_LAYOUTS = ["list", "cards", "featured", "compact"];

function formatDate(iso) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(str(iso));
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : "";
}

// Events soonest first, news newest first (sorts are stable in both
// languages, so ties keep their input order).
function currentPosts(posts, schedule, today, locations) {
  const places = placesById(locations);
  const events = list(schedule)
    .filter((g) => g.kind === "event" && parseDate(g.date) && !schedulePast(g, today))
    .map((g) => ({
      post_id: g.game_id,
      kind: "event",
      title: g.title,
      date: g.date,
      end_date: eventEnd(g) ? g.end_date : "",
      time: timeLabel(g),
      location: place(g, places).name,
      body: g.details,
      image: "",
      album_id: g.album_id,
    }))
    .sort((a, b) => (str(a.date) < str(b.date) ? -1 : str(a.date) > str(b.date) ? 1 : 0));
  // Stories are never tagged as events, whatever an old row says.
  const news = list(posts)
    .filter((p) => str(p.date) && str(p.date) <= today && (!str(p.end_date) || str(p.end_date) >= today))
    .map((p) => ({ ...p, kind: "news" }))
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
// page (a List block there gives each story an id). The link is on the
// title and CSS stretches it over the whole card, so a Photos link can sit
// in the card too (links can't nest).
function postTitle(post, moreUrl) {
  const base = safeUrl(moreUrl);
  return base && base !== "#"
    ? `<a class="sb-post-link" href="${esc(base)}#${postId(post)}">${esc(post.title)}</a>`
    : esc(post.title);
}

function postCard(post, moreUrl, photos, cls) {
  const title = str(post.title) ? `<h3>${postTitle(post, moreUrl)}</h3>` : "";
  return `<div class="${cls}">${postImage(post)}<div class="sb-post-text">${postMeta(post)}${title}${excerpt(post)}${photos(post)}</div></div>`;
}

function renderPosts(posts, layout, moreUrl, photos) {
  if (layout === "list") {
    return posts
      .map(
        (p) =>
          `<article class="sb-post" id="${postId(p)}">${postImage(p)}<div class="sb-post-text">` +
          `${postMeta(p)}${heading("h3", p.title)}${paragraphs(p.body)}${photos(p)}</div></article>`
      )
      .join("");
  }
  if (layout === "compact") {
    const rows = posts.map(
      (p) => `<li><div class="sb-post-row">${postMeta(p)}<span class="sb-post-title">${postTitle(p, moreUrl)}${photos(p)}</span></div></li>`
    );
    return `<ul class="sb-post-compact">${rows.join("")}</ul>`;
  }
  let rest = posts;
  let lead = "";
  if (layout === "featured") {
    lead = postCard(posts[0], moreUrl, photos, "sb-post-card sb-post-lead");
    rest = posts.slice(1);
  }
  const grid = rest.length ? `<div class="sb-post-grid">${rest.map((p) => postCard(p, moreUrl, photos, "sb-post-card")).join("")}</div>` : "";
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
    const { events, news } = currentPosts(ctx.news, ctx.schedule, str(ctx.today), ctx.locations);
    const albums = albumsById(ctx.albums);
    const photos = (post) => photosLink(post, albums, ctx.basePath, "sb-post-photos");
    const groups = [];
    if (show !== "news") groups.push(["Upcoming events", events]);
    if (show !== "events") groups.push(["News", news]);
    const filled = groups
      .map(([label, posts]) => [label, limit ? posts.slice(0, limit) : posts])
      .filter(([, posts]) => posts.length);
    let body = filled
      .map(([label, posts]) =>
        (filled.length > 1 ? `<h3 class="sb-post-group">${label}</h3>` : "") +
        `<div class="sb-posts sb-posts-${layout}">${renderPosts(posts, layout, p.moreUrl, photos)}</div>`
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
    const teamLabel = (g) => (str(g.team_id) ? str(teams.get(str(g.team_id))?.name) : g.kind === "event" ? "All teams" : "");

    // A one-team block also shows the club-wide events.
    let rows = list(ctx.schedule)
      .map((g) => ({ g, date: parseDate(g.date) }))
      .filter(({ g, date }) => date && (!team || str(g.team_id) === team || (g.kind === "event" && !str(g.team_id))));
    if (show === "upcoming") rows = rows.filter(({ g }) => !schedulePast(g, today));
    if (show === "results") rows = rows.filter(({ g }) => schedulePast(g, today));
    rows.sort((a, b) => (a.g.date < b.g.date ? -1 : a.g.date > b.g.date ? 1 : 0));
    if (show === "results") rows.reverse();
    if (limit) rows = rows.slice(0, limit);

    // The team filter appears when the block shows every team and more
    // than one is on it; without JavaScript every row just stays visible.
    const showTeam = !team;
    const present = new Set(rows.map(({ g }) => str(g.team_id)));
    const filterTeams = [...teams.values()]
      .filter((t) => str(t.team_id) && present.has(str(t.team_id)))
      .sort((a, b) => num(a.order) - num(b.order));
    const filter =
      showTeam && filterTeams.length > 1
        ? '<div class="sb-team-filter" role="group" aria-label="Show one team">' +
          '<button type="button" data-filter="" aria-pressed="true">All teams</button>' +
          filterTeams.map((t) => `<button type="button" data-filter="${esc(t.team_id)}" aria-pressed="false">${esc(str(t.name) || "Team")}</button>`).join("") +
          "</div>"
        : "";

    const empty = { upcoming: "Nothing scheduled right now.", results: "No results yet.", all: "Nothing on the schedule yet." }[show];
    const body = rows.length
      ? renderSchedule(rows, layout, teamLabel, showTeam, placesById(ctx.locations), (g) =>
          photosLink(g, albumsById(ctx.albums), ctx.basePath, "sb-game-link")
        )
      : `<p class="sb-post-empty">${empty}</p>`;
    const more = str(p.moreText) ? `<p class="sb-post-more">${button(p.moreText, p.moreUrl)}</p>` : "";
    return section(block, [], heading("h2", p.heading) + filter + body + more);
  },
  // Every album with photos, newest first, each linking to its own page.
  albums(block, p, ctx) {
    const limit = /^[1-9][0-9]?$/.test(str(p.limit)) ? Number(p.limit) : 0;
    let albums = [...albumsById(ctx.albums).values()].sort((a, b) =>
      str(b.date) < str(a.date) ? -1 : str(b.date) > str(a.date) ? 1 : 0
    );
    if (limit) albums = albums.slice(0, limit);
    const cards = albums.map((a) => {
      const photos = albumPhotos(a);
      const meta = [formatDate(a.date), mediaCount(photos)].filter((part) => part).join(" · ");
      const cover = photos.map(mediaThumb).find((src) => src);
      return (
        `<a class="sb-album-card" href="${esc(albumHref(ctx.basePath, a.album_id))}">` +
        (cover
          ? `<img class="sb-album-cover" src="${esc(cover)}" alt="" loading="lazy">`
          : '<div class="sb-album-cover sb-album-nocover"></div>') +
        `<div class="sb-album-text"><h3>${esc(str(a.title) || "Photos")}</h3><p class="sb-post-meta">${esc(meta)}</p></div></a>`
      );
    });
    const body = cards.length ? `<div class="sb-album-grid">${cards.join("")}</div>` : '<p class="sb-post-empty">No photo albums yet.</p>';
    return section(block, [], heading("h2", p.heading) + body);
  },
  // One album's photos: the page each album gets, or a block on any page.
  album(block, p, ctx) {
    const album = albumsById(ctx.albums).get(str(p.album));
    if (!album) {
      const empty = placeholder(ctx, "Choose a photo album that has photos.");
      return empty ? section(block, [], empty) : "";
    }
    const date = formatDate(album.date);
    // Grids load the previews; a photo opens in full, a video plays in place
    // (with its still frame as the poster until then).
    const photos = albumPhotos(album)
      .map((photo) => {
        const src = esc(safeUrl(photo.src));
        const thumb = esc(mediaThumb(photo));
        const caption = str(photo.caption) ? `<figcaption>${esc(photo.caption)}</figcaption>` : "";
        if (photo.type === "video") {
          const poster = thumb ? ` poster="${thumb}"` : "";
          return (
            `<figure class="sb-album-photo sb-album-video"><video src="${src}"${poster} controls playsinline preload="${thumb ? "none" : "metadata"}"></video>` +
            `${caption}</figure>`
          );
        }
        return `<figure class="sb-album-photo"><a href="${src}" target="_blank" rel="noopener"><img src="${thumb}" alt="${esc(photo.caption)}" loading="lazy"></a>${caption}</figure>`;
      })
      .join("");
    return section(
      block,
      [],
      `<h2>${esc(str(album.title) || "Photos")}</h2>` +
        (date ? `<p class="sb-post-meta">${esc(date)}</p>` : "") +
        paragraphs(album.description) +
        `<div class="sb-album-photos">${photos}</div>`
    );
  },
  roster(block, p, ctx) {
    const layout = ROSTER_LAYOUTS.includes(p.layout) ? p.layout : "table";
    const showSize = p.size === "show";
    const team = str(p.team);
    if (!team) {
      const empty = placeholder(ctx, "Choose a team for this roster.");
      return empty ? section(block, [], heading("h2", p.heading) + empty) : "";
    }
    const players = sortRoster(list(ctx.players).filter((x) => str(x.team_id) === team && playerName(x)));
    let body;
    if (!players.length) {
      body = '<p class="sb-post-empty">Roster coming soon.</p>';
    } else if (layout === "cards") {
      const cards = players.map((x) => {
        const photo = safeUrl(x.photo);
        const image =
          photo && photo !== "#"
            ? `<img class="sb-player-photo" src="${esc(photo)}" alt="" loading="lazy">`
            : `<div class="sb-player-photo sb-player-nophoto">${hasNumber(x) ? esc(x.number) : ""}</div>`;
        const sizes = showSize ? [str(x.height), withUnit(x.weight, ["", " lb"])] : [];
        const born = birthDate(x) ? `Born ${birthDate(x)}` : "";
        const meta = [str(x.position), withUnit(x.grade, ["Grade ", ""]), born, ...sizes].filter((part) => part);
        return (
          `<div class="sb-player">${image}<div class="sb-player-text">` +
          (hasNumber(x) ? `<p class="sb-player-number">#${esc(x.number)}</p>` : "") +
          `<h3>${esc(playerName(x))}</h3>` +
          (meta.length ? `<p class="sb-player-meta">${esc(meta.join(" · "))}</p>` : "") +
          paragraphs(x.bio) +
          "</div></div>"
        );
      });
      body = `<div class="sb-roster-grid">${cards.join("")}</div>`;
    } else {
      // The Born column shows only when someone on the team has a public birth date.
      const showBorn = players.some((x) => birthDate(x));
      const head =
        "<thead><tr><th>#</th><th>Name</th><th>Position</th><th>Grade</th>" +
        (showBorn ? "<th>Born</th>" : "") +
        (showSize ? "<th>Height</th><th>Weight (lb)</th>" : "") +
        "</tr></thead>";
      const rows = players.map(
        (x) =>
          `<tr><td class="sb-roster-number">${hasNumber(x) ? esc(x.number) : ""}</td><td>${esc(playerName(x))}</td>` +
          `<td>${esc(x.position)}</td><td>${esc(x.grade)}</td>` +
          (showBorn ? `<td>${esc(birthDate(x))}</td>` : "") +
          (showSize ? `<td>${esc(x.height)}</td><td>${esc(x.weight)}</td>` : "") +
          "</tr>"
      );
      body = `<div class="sb-table-wrap"><table class="sb-roster">${head}<tbody>${rows.join("")}</tbody></table></div>`;
    }
    return section(block, [], heading("h2", p.heading) + body);
  },
};

// Club info tags: {{club.email}}, {{club.instagram}}, ... in any block text
// or link, filled from the club's Club Info (ctx.info, live club data) and
// its name. Filled before escaping and URL checks, so a tag can't get round
// either. Unknown tags stay as typed, so a typo shows on the page.
const CLUB_TAG = /\{\{\s*club\.([a-z_]+)\s*\}\}/g;
export const CLUB_INFO_KEYS = ["email", "phone", "address", "website", "instagram", "x", "facebook", "tiktok", "youtube", "threads"];

export function clubTags(site, info) {
  info = obj(info);
  return { name: str(obj(site).name), ...Object.fromEntries(CLUB_INFO_KEYS.map((k) => [k, str(info[k])])) };
}

function fillTags(value, tags) {
  if (typeof value === "string") {
    return value.replace(CLUB_TAG, (match, key) => (Object.prototype.hasOwnProperty.call(tags, key) ? tags[key] : match));
  }
  if (Array.isArray(value)) return value.map((v) => fillTags(v, tags));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillTags(v, tags)]));
  return value;
}

export function renderBlock(block, ctx) {
  block = obj(block);
  const type = str(block.type);
  if (!Object.prototype.hasOwnProperty.call(RENDERERS, type)) return "";
  const props = ctx.tags ? fillTags(obj(block.props), ctx.tags) : obj(block.props);
  return RENDERERS[type]({ id: str(block.id), type }, props, ctx);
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

// ctx: { basePath, cssHref | inlineCss, preview, year, today, news, staff, schedule, teams, players, locations, albums }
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

  const navLinks = sortPages(pages)
    .filter((p) => p.showInNav !== false)
    .map((p) => {
      const active = str(p.page_id) === str(page.page_id) ? ' class="sb-active"' : "";
      return `<a href="${esc(pageHref(ctx.basePath, p))}" data-page-id="${esc(p.page_id)}"${active}>${esc(str(p.title) || "Untitled")}</a>`;
    });
  // Families and staff sign in on the editor's origin (see "Two origins").
  const signIn = safeUrl(ctx.signInUrl);
  if (signIn && signIn !== "#") navLinks.push(`<a class="sb-signin" href="${esc(signIn)}">Sign in</a>`);
  const nav = navLinks.join("");

  ctx = { ...ctx, tags: clubTags(site, ctx.info) };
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
