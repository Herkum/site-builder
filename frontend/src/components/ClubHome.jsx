import { useCallback, useEffect, useState } from "react";
import { api, publishedUrl } from "../api.js";
import { MY_CLUBS } from "../buying.js";
import { clubTimeZone } from "../clubTimeZones.js";
import { addDays, bandColors, eventDetail, eventTitle, homeTools, mySchedule, scheduleSources, taskRows, todayIn, toolGroups, upcoming, weekDays } from "../home.js";
import { clubRoles, workspaceHref } from "../workspaces.js";
import { timeRange } from "./ClubSections.jsx";
import { Icon } from "./Icons.jsx";

// Home for one club: the person's week in the club's color, what needs them,
// and their tools from every role, grouped (home.js decides all three).

const TOOL_ICONS = {
  pages: "layout", schedule: "calendar", sponsors: "star", players: "shirt", parents: "users", family: "users", team: "users",
  teams: "shield", registration: "clipboard", billing: "card", messages: "message", store: "tag", cart: "cart", signups: "hand", info: "info",
  staff: "lock", activity: "clock", me: "shirt",
};

const day = (iso, options) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", ...options });
const longDay = (iso) => day(iso, { weekday: "short", month: "short", day: "numeric" });

// "Today, 5:30 PM"; "Sat, Mar 13, 9:00 AM".
function eventWhen(e, today) {
  const started = e.date < today;
  const date = started || e.date === today ? "Today" : e.date === addDays(today, 1) ? "Tomorrow" : longDay(e.date);
  return [date, !started && timeRange(e)].filter(Boolean).join(", ");
}

// The club's or the person's schedule: null while loading.
function useSchedule(site, email) {
  const [state, setState] = useState({ schedule: null, error: "" });
  useEffect(() => {
    let current = true;
    const { staff, family, clubWide } = scheduleSources(site);
    if (!staff && !family) return;
    Promise.all([staff ? api.getSite(site.site_id) : null, family ? api.getFamily(site.site_id) : null]).then(
      ([club, portal]) => current && setState({ schedule: mySchedule({ club, family: portal, email, clubWide }), error: "" }),
      () => current && setState({ schedule: null, error: "Couldn't load the schedule. Reload the page to try again." })
    );
    return () => {
      current = false;
    };
  }, [site, email]);
  return state;
}

// Monday to Sunday, for roles that run every team's schedule.
function WeekStrip({ events, today }) {
  return (
    <ol className="home-week">
      {weekDays(events, today).map((d) => (
        <li key={d.date} className={d.today ? "today" : ""}>
          <div className="home-day">
            <strong>{day(d.date, { day: "numeric" })}</strong>
            <span>{d.today ? "Today" : day(d.date, { weekday: "short" })}</span>
          </div>
          {d.events.slice(0, 3).map((e) => (
            <div key={e.game_id} className="home-day-event">
              <strong>{eventTitle(e)}</strong>
              <span>{[timeRange(e), e.kids.join(", ")].filter(Boolean).join(", ")}</span>
            </div>
          ))}
          {d.events.length > 3 && <div className="home-day-event">{d.events.length - 3} more</div>}
        </li>
      ))}
    </ol>
  );
}

function EventCards({ events, today, limit, className = "" }) {
  const { soon, next } = upcoming(events, today);
  if (!soon.length) {
    return (
      <p className={`home-quiet ${className}`}>
        Nothing in the next 7 days.{next && ` Next: ${eventTitle(next, true)}, ${eventWhen(next, today)}.`}
      </p>
    );
  }
  return (
    <ul className={`home-events ${className}`}>
      {soon.slice(0, limit).map((e) => (
        <li key={e.game_id} className={e.date <= today ? "today" : ""}>
          <span className="home-event-when">{eventWhen(e, today)}</span>
          <strong>{eventTitle(e, true)}</strong>
          <span>{eventDetail(e)}</span>
        </li>
      ))}
      {soon.length > limit && <li className="home-events-more">{soon.length - limit} more in the next 7 days</li>}
    </ul>
  );
}

// Open tasks (admins, Club Managers, Accounting) and unread messages.
function NeedsYou({ site, tools }) {
  const siteId = site.site_id;
  const linkTo = (action) => {
    const tool = tools.find((t) => t.action === action);
    return tool ? workspaceHref(siteId, tool.role, action) : null;
  };
  const tasksHref = linkTo("tasks");
  const messagesHref = linkTo("messages");
  const [tasks, setTasks] = useState(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(
    () => api.getTasks(siteId).then((r) => setTasks(r.tasks), () => setError("Couldn't load your tasks. Reload the page to try again.")),
    [siteId]
  );
  const hasTasks = !!tasksHref;
  const hasMessages = !!messagesHref;
  useEffect(() => {
    if (hasTasks) load();
    if (hasMessages) api.unreadMessages(siteId).then((r) => setUnread(r.unread || 0), () => {});
  }, [siteId, hasTasks, hasMessages, load]);

  async function approve(task) {
    setBusy(task.id);
    setError("");
    try {
      await api.updateFamily(siteId, task.family_id, { approval: "approved", family_revision: task.family_revision });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  const rows = taskRows(tasks || []);
  if (unread > 0) {
    rows.push({ key: "unread", title: `${unread} unread ${unread === 1 ? "message" : "messages"}`, detail: "From your club and teams", action: "messages", button: "Open" });
  }
  if (!hasTasks && !rows.length) return null;
  const loading = hasTasks && !tasks && !error;
  return (
    <section className="home-needs">
      <header>
        <h2>{rows.length ? `${rows.length} ${rows.length === 1 ? "thing needs" : "things need"} you` : "Needs you"}</h2>
        {tasksHref && <a href={tasksHref}>All tasks</a>}
      </header>
      {error && <p className="error-text" role="alert">{error}</p>}
      {loading && <p className="muted">Loading…</p>}
      {!loading && !error && !rows.length && <p className="muted">Nothing needs you right now.</p>}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <li key={row.key}>
              <div>
                <strong>{row.title}</strong>
                {row.detail && <span>{row.detail}</span>}
              </div>
              {row.approve ? (
                <button className="btn btn-primary" disabled={!!busy} aria-label={row.title} onClick={() => approve(row.approve)}>
                  {busy === row.approve.id ? "Approving…" : "Approve"}
                </button>
              ) : (
                <a className="btn" href={linkTo(row.action)} aria-label={`${row.button}: ${row.title}`}>{row.button}</a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tools({ site, tools, coached }) {
  const groups = toolGroups(tools, coached.length === 1 ? coached[0] : "");
  if (!groups.length) return null;
  const single = groups.length === 1;
  const manages = clubRoles(site).includes("admin");
  return (
    <section className={`home-tools ${single ? "single" : groups.length > 5 ? "many" : ""}`}>
      <h2>{manages ? "Manage the club" : "Your club"}</h2>
      <div className="home-groups">
        {groups.map((group) => (
          <div key={group.key}>
            {!single && <h3>{group.name}</h3>}
            <ul className={group.tools.length % 3 ? "" : "thirds"}>
              {group.tools.map(({ role, action, label, description, soon }) => {
                const body = (
                  <>
                    <Icon name={TOOL_ICONS[action] || "file"} size={20} />
                    <span>
                      <strong>
                        {label.replace("-", "\u2011")} {soon && <span className="pill">Coming soon</span>}
                      </strong>
                      <span className="home-tool-hint">{description}</span>
                    </span>
                  </>
                );
                return (
                  <li key={role + action}>
                    {soon ? (
                      <div className="home-tool soon">{body}</div>
                    ) : (
                      <a className="home-tool" href={workspaceHref(site.site_id, role, action)}>{body}</a>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function PublishStatus({ site }) {
  if (site.takedown) return <>Website taken down{site.takedown.reason ? `: ${site.takedown.reason}` : ""}</>;
  if (site.approval === "pending") return <>Waiting for approval. You can build the website now and publish it once Site Builder approves the club.</>;
  if (!site.published_at) return <>Website not published yet</>;
  return <>Website live, last published {new Date(Number(site.published_at)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</>;
}

// Stopped for not renewing (the club list's `stopped`): its website is
// offline and nobody gets in until a Club Manager renews it in My Clubs.
function StoppedClub({ site }) {
  const manager = clubRoles(site).includes("club_manager");
  return (
    <section className="home-band" style={bandColors(site.theme?.primary)}>
      <div className="home-inner">
        <div className="home-band-head">
          {site.logo && <img className="home-logo" src={site.logo} alt="" />}
          <div className="home-title">
            <h1>{site.name}</h1>
            <p>
              {site.name} is stopped: its yearly subscription wasn't renewed, so its website is offline and its tools are off.
              {manager ? " Renew it to turn everything back on; nothing was lost." : " Its Club Manager can renew it; nothing was lost."}
              {" "}A club not renewed for a year is deleted.
            </p>
          </div>
          {manager && (
            <div className="home-band-actions">
              <a className="home-band-button solid" href={MY_CLUBS}>Renew in My Clubs</a>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default function ClubHome({ site, email }) {
  return site.stopped ? <StoppedClub site={site} /> : <ClubHomeLive site={site} email={email} />;
}

function ClubHomeLive({ site, email }) {
  const { schedule, error } = useSchedule(site, email);
  const tools = homeTools(site);
  const roles = clubRoles(site);
  const { clubWide, staff, family } = scheduleSources(site);
  const today = todayIn(clubTimeZone(site.info?.timezone));
  const pages = tools.find((t) => t.action === "pages");
  const fullSchedule = tools.find((t) => t.action === "schedule");
  const personal = !clubWide && (staff || family);
  const heading = !personal ? site.name : roles.length === 1 && roles[0] === "parent" ? "Your family's week" : "Your week";
  const live = site.published_at && !site.takedown;

  return (
    <>
      <section className="home-band" style={bandColors(site.theme?.primary)}>
        <div className="home-inner">
          <div className="home-band-head">
            {site.logo && <img className="home-logo" src={site.logo} alt="" />}
            <div className="home-title">
              <h1>{heading}</h1>
              {site.family_pending && <p>The club hasn't approved your family yet. You can register your children and pay until then.</p>}
              {roles.some((r) => r !== "parent" && r !== "player" && r !== "coach") && <p><PublishStatus site={site} /></p>}
            </div>
            <div className="home-band-actions">
              {live && <a className="home-band-button" href={publishedUrl(site)} target="_blank" rel="noreferrer">View website</a>}
              {pages && <a className="home-band-button solid" href={workspaceHref(site.site_id, pages.role, "pages")}>Open Web Builder</a>}
            </div>
          </div>
          {(staff || family) && (
            <div className="home-schedule">
              {clubWide && (
                <div className="home-schedule-head">
                  <h2>This week</h2>
                  <a href={workspaceHref(site.site_id, fullSchedule.role, "schedule")}>Full schedule</a>
                </div>
              )}
              {error && <p role="alert">{error}</p>}
              {!schedule && !error && <p>Loading the schedule…</p>}
              {schedule && clubWide && (
                <>
                  <WeekStrip events={schedule.events} today={today} />
                  <EventCards className="phone-only" events={schedule.events} today={today} limit={4} />
                </>
              )}
              {schedule && !clubWide && <EventCards events={schedule.events} today={today} limit={6} />}
            </div>
          )}
        </div>
      </section>
      <div className="home-inner home-body">
        <NeedsYou site={site} tools={tools} />
        <Tools site={site} tools={tools} coached={schedule?.coached || []} />
      </div>
    </>
  );
}
