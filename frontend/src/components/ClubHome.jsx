import { useCallback, useEffect, useState } from "react";
import {
  MY_CLUBS, addDays, api, bandColors, clubRoles, eventDetail, eventTitle, homeTools, mySchedule,
  planRows, scheduleSources, taskRows, timeRange, todayIso, toolGroups, upcoming, weekDays, workspaceHref,
} from "../common.js";
import { Icon } from "./ui.js";

// Home for one club: the person's week in the club's color, what needs them,
// and their tools from every role, grouped (home.js decides all three).

const TOOL_ICONS = {
  pages: "layout", schedule: "calendar", sponsors: "star", players: "shirt", parents: "users", family: "users", team: "users",
  teams: "shield", registration: "clipboard", billing: "card", manage_store: "shirt", messages: "message", store: "tag", cart: "cart", signups: "hand", info: "info",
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
  const [state, setState] = useState({ schedule: null, error: "", planCheck: null });
  useEffect(() => {
    let current = true;
    const { staff, family, clubWide } = scheduleSources(site);
    if (staff || family) {
      Promise.all([staff ? api.getSite(site.site_id) : null, family ? api.getFamily(site.site_id) : null]).then(
        ([club, portal]) =>
          current && setState({ schedule: mySchedule({ club, family: portal, email, clubWide }), error: "", planCheck: club?.plan_check || null }),
        () => current && setState({ schedule: null, error: "Couldn't load the schedule. Reload the page to try again." })
      );
    }
    return () => {
      current = false;
    };
  }, [site, email]);
  return state;
}

// Monday to Sunday, for roles that run every team's schedule.
function WeekStrip({ events, today, from }) {
  return (
    <ol className="home-week">
      {weekDays(events, today, from).map((d) => (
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

// The 7 days from `from` (today, or a week the arrows moved to).
function EventCards({ events, today, from = today, limit, className = "" }) {
  const { soon, next } = upcoming(events, from);
  const span = from === today ? "in the next 7 days" : "that week";
  if (!soon.length) {
    return (
      <p className={`home-quiet ${className}`}>
        Nothing {span}.{next ? ` Next: ${eventTitle(next, true)}, ${eventWhen(next, today)}.` : null}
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
      {soon.length > limit && <li className="home-events-more">{soon.length - limit} more {span}</li>}
    </ul>
  );
}

// Open tasks (admins, Club Managers, Accounting) and unread messages.
function NeedsYou({ site, tools, planCheck }) {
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

  const rows = [...planRows(planCheck), ...taskRows(tasks || [])];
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
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {loading ? <p className="muted">Loading…</p> : null}
      {!loading && !error && !rows.length && <p className="muted">Nothing needs you right now.</p>}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <li key={row.key}>
              <div>
                <strong>{row.title}</strong>
                {row.detail ? <span>{row.detail}</span> : null}
              </div>
              {row.approve ? (
                <button type="button" className="btn btn-primary" disabled={!!busy} aria-label={row.title} onClick={() => approve(row.approve)}>
                  {busy === row.approve.id ? "Approving…" : "Approve"}
                </button>
              ) : row.action && linkTo(row.action) ? (
                <a className="btn" href={linkTo(row.action)} aria-label={`${row.button}: ${row.title}`}>{row.button}</a>
              ) : null}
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
      <h2>{manages ? "Administration" : "Your club"}</h2>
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
                        {label.replace("-", "\u2011")} {soon ? <span className="pill">Coming soon</span> : null}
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

// Stopped for not renewing (the club list's `stopped`): its website is
// offline and nobody gets in until a Club Manager renews it in My Clubs.
function StoppedClub({ site }) {
  const manager = clubRoles(site).includes("club_manager");
  return (
    <section className="home-band" style={bandColors(site.theme?.primary)}>
      <div className="home-inner">
        <div className="home-band-head">
          {site.logo ? <img className="home-logo" src={site.logo} alt="" /> : null}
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

// The band's heading for the week the arrows are on.
function weekTitle(week, { clubWide, parentOnly, monday, from }) {
  if (week === 0) return clubWide ? "This week" : parentOnly ? "Your family's week" : "Your week";
  if (week === 1) return "Next week";
  if (week === -1) return "Last week";
  return `Week of ${longDay(clubWide ? monday : from)}`;
}

function WeekNav({ week, setWeek, clubWide, fullHref }) {
  return (
    <div className="home-week-nav">
      {fullHref ? <a href={fullHref}>Full schedule</a> : null}
      <button type="button" className="home-week-arrow" aria-label="Previous week" onClick={() => setWeek(week - 1)}>
        <span aria-hidden="true">‹</span>
      </button>
      {week !== 0 ? (
        <button type="button" className="home-week-today" onClick={() => setWeek(0)}>
          {clubWide ? "This week" : "Today"}
        </button>
      ) : null}
      <button type="button" className="home-week-arrow" aria-label="Next week" onClick={() => setWeek(week + 1)}>
        <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}

function WeekEvents({ schedule, clubWide, today, from, monday, week }) {
  if (!clubWide) return <EventCards events={schedule.events} today={today} from={from} limit={6} />;
  return (
    <>
      <WeekStrip events={schedule.events} today={today} from={from} />
      {/* Phones list the same week: from today, or from Monday of another week. */}
      <EventCards className="phone-only" events={schedule.events} today={today} from={week === 0 ? today : monday} limit={4} />
    </>
  );
}

// The club-color band: the week's schedule.
function ScheduleBand({ site, schedule, error, tools, clubWide }) {
  const roles = clubRoles(site);
  // The browser's day, as the schedule's times are (format.js localRow).
  const today = todayIso();
  // Weeks the arrows moved: 0 = this one, 1 = next, -1 = last.
  const [week, setWeek] = useState(0);
  const from = addDays(today, 7 * week);
  const fullSchedule = tools.find((t) => t.action === "schedule");
  const parentOnly = roles.length === 1 && roles[0] === "parent";
  // Club-wide roles see Monday to Sunday; everyone else their next 7 days.
  const monday = weekDays([], today, from)[0].date;
  const fullHref = clubWide && fullSchedule ? workspaceHref(site.site_id, fullSchedule.role, "schedule") : null;
  return (
    <section className="home-band" style={bandColors(site.theme?.primary)}>
      <div className="home-inner">
        <div className="home-schedule">
          <div className="home-schedule-head">
            <h2>{weekTitle(week, { clubWide, parentOnly, monday, from })}</h2>
            <WeekNav week={week} setWeek={setWeek} clubWide={clubWide} fullHref={fullHref} />
          </div>
          {site.family_pending ? <p>The club hasn't approved your family yet. You can register your children and pay until then.</p> : null}
          {error ? <p role="alert">{error}</p> : null}
          {!schedule && !error ? <p>Loading the schedule…</p> : null}
          {schedule ? <WeekEvents schedule={schedule} clubWide={clubWide} today={today} from={from} monday={monday} week={week} /> : null}
        </div>
      </div>
    </section>
  );
}

function ClubHomeLive({ site, email }) {
  const { schedule, error, planCheck } = useSchedule(site, email);
  const tools = homeTools(site);
  const { clubWide, staff, family } = scheduleSources(site);
  return (
    <>
      {staff || family ? <ScheduleBand site={site} schedule={schedule} error={error} tools={tools} clubWide={clubWide} /> : null}
      {/* Tasks on the left, the tools on the right (one column on phones, or without tasks). */}
      <div className="home-inner home-body">
        <NeedsYou site={site} tools={tools} planCheck={planCheck} />
        <Tools site={site} tools={tools} coached={schedule?.coached || []} />
      </div>
    </>
  );
}
