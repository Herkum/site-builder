# COPY of backend/functions/messages/reminders.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
"""Reminders of upcoming games, practices and events (docs/architecture.md, Reminders).
In the messages Lambda to share its club data and audiences (outbox.py).

- Each person picks when for themselves, for each kind (ContactPrefs
  `remind_game`, `remind_practice`, `remind_event`): not at all (""), the
  day before (5pm club time, `day`), 2 hours before (`hours`), or `both`;
  sent by `email_remind` and/or `sms_remind`.
  Without a start time there's no "2 hours before": those get the day before.
- A team's go to its parents, coaches and players (signing in or not: a
  parent turns on their child's); a club-wide event's to
  every family, player and staff member. An event of several days gets
  one, for its first day.
- A run every 15 minutes (`{"event_reminders": true}`) claims each game's
  reminder before sending (Messages rows e#<game>#<which>#<date and time>,
  deleted with old club messages), so it goes once; a game moved to another
  time gets a new one. One email or text per person lists all that are due.
"""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import outbox
import common

DAY_HOURS = (17, 21)  # the evening before; later additions still go until 9pm
BEFORE = timedelta(hours=2)


def _start(game, zone):
    """When it starts, or None without a (24-hour) time."""
    try:
        return datetime.strptime(f"{game['date']} {game.get('time')}", "%Y-%m-%d %H:%M").replace(tzinfo=zone)
    except (KeyError, ValueError):
        return None


def due(games, now):
    """[(which, game)] whose reminder goes at `now` (club time)."""
    tomorrow = (now.date() + timedelta(days=1)).isoformat()
    evening = DAY_HOURS[0] <= now.hour < DAY_HOURS[1]
    out = []
    for game in games:
        if game.get("kind") not in ("game", "practice", "event"):
            continue
        start = _start(game, now.tzinfo)
        if evening and game.get("date") == tomorrow:
            out.append(("day", game))
        if start and start - BEFORE <= now < start:
            out.append(("hours", game))
    return out


def _wants(pref, which, game, zone):
    when = pref.get(f"remind_{game['kind']}")
    if not when:
        return False
    if which == "hours":
        return when in ("hours", "both")
    return when in ("day", "both") or not _start(game, zone)


def _claim(table, site_id, which, game, now_ms):
    try:
        table.put_item(Item={"site_id": site_id, "team_id": "club", "at": now_ms,
                             "msg_key": f"e#{game['game_id']}#{which}#{game['date']} {game.get('time') or ''}"},
                       ConditionExpression="attribute_not_exists(msg_key)")
        return True
    except Exception as error:  # noqa: BLE001
        if "ConditionalCheckFailed" not in str(error) and "ConditionalCheckFailed" not in type(error).__name__:
            raise
        return False


def _title(club, game):
    team = (club["teams"].get(game.get("team_id")) or {}).get("name") or ""
    if game["kind"] == "event":
        return (f"{team}: " if team else "") + (game.get("title") or "Event")
    if game["kind"] == "practice":
        return f"{team} practice" if team else "Practice"
    return f"{team or 'Game'} {'at' if game.get('home_away') == 'away' else 'vs'} {game.get('opponent') or 'TBD'}"


def _time(game, zone):
    start = _start(game, zone)
    return start.strftime("%-I:%M %p") if start else str(game.get("time") or "")


def _place(game, places):
    saved = places.get(game.get("location_id")) or {}
    return saved.get("name") or game.get("location") or "", saved.get("address") or game.get("address") or ""


def _lines(club, game, places, zone):
    day = datetime.strptime(game["date"], "%Y-%m-%d")
    name, address = _place(game, places)
    out = [_title(club, game), ", ".join(filter(None, (day.strftime("%A, %B %-d"), _time(game, zone)))),
           ", ".join(filter(None, (name, address))), game.get("notes") or ""]
    return "\n".join(filter(None, out))


def _children(club, team_id):
    """[(email, phone, sign-in email)] of open families' children."""
    ids = {pid for f in club["families"] for pid in common.family_players(f)}
    out = []
    for player in (p for pid, p in club["players"].items() if pid in ids and (not team_id or p.get("team_id") == team_id)):
        me = common.lower(player.get("email"))
        out.append((str(player.get("contact_email") or me).strip().lower(), player.get("phone"), me))
    return out


def _send(club, items, places, now):
    """Emails and texts everyone who asked, one message each. (emails, texts)"""
    site, zone = club["site"], now.tzinfo
    wanted = {}  # (email or text, address) -> [(which, game)]
    for which, game in items:
        team_id = game.get("team_id") or ""
        if team_id and team_id not in club["teams"]:
            continue
        people = outbox.recipients(club, team_id, ["parents", "coaches", "players", "staff"]) + _children(club, team_id)
        for email, phone, me in people:
            if me and me in club["blocked"]:
                continue
            pref = common.contact_pref(site["site_id"], email) if email else {}
            if pref.get("email_remind") is True and _wants(pref, which, game, zone):
                wanted.setdefault(("email", email), []).append((which, game))
            phone = common.normalize_phone(phone)
            if phone and common.sms_wanted(site, phone, "remind") and _wants(common.contact_pref(site["site_id"], phone), which, game, zone):
                wanted.setdefault(("sms", phone), []).append((which, game))
    # People getting the same list get it together.
    batches = {}
    for (way, address), found in wanted.items():
        games = sorted({g["game_id"]: g for _w, g in found}.values(), key=lambda g: (g["date"], g.get("time") or ""))
        batches.setdefault((way, tuple(g["game_id"] for g in games)), (games, []))[1].append(address)
    link = common.app_link(f"#/club/{site['site_id']}")
    emails = texts = 0
    for (way, _ids), (games, addresses) in batches.items():
        days = {g["date"] for g in games}
        when = "Coming up" if len(days) > 1 else "Today" if days == {now.date().isoformat()} else "Tomorrow"
        if way == "email":
            subject = f"{when}: {_title(club, games[0])}" + (f" and {len(games) - 1} more" if len(games) > 1 else "")
            body = "\n\n".join(_lines(club, g, places, zone) for g in games)
            body += f"\n\nChange or stop reminders in Messages, under Notifications: {link}"
            emails += common.send_email(addresses, subject, body, site=site, optional=True, kind="remind")
        else:
            said = "; ".join(", ".join(filter(None, (_title(club, g), _time(g, zone), _place(g, places)[0]))) for g in games)
            texts += len(common.send_sms_bulk(site, addresses, outbox.short_text(f"{when}: {said}."), kind="remind")[0])
    return emails, texts


def run(sites_table, schedule_table, locations_table, messages_table, load_club, now=None):
    """Every club's reminders due now."""
    now = now or datetime.now(timezone.utc)
    sent = {"emails": 0, "texts": 0}
    kwargs = {}
    while True:
        page = sites_table.scan(ProjectionExpression="site_id, info, paid_through", **kwargs)
        for site in page.get("Items", []):
            site_id = site["site_id"]
            if common.club_stopped(site):
                continue  # stopped for not renewing: nothing is sent
            local = now.astimezone(ZoneInfo(common.club_timezone(site)))
            try:  # one club's bad row doesn't stop the others'
                items = [(which, game) for which, game in due(common.query_all(schedule_table, site_id), local)
                         if _claim(messages_table, site_id, which, game, int(now.timestamp() * 1000))]
                club = load_club(site_id) if items else None
                if club:
                    places = {p["location_id"]: p for p in common.query_all(locations_table, site_id)}
                    emails, texts = _send(club, items, places, local)
                    sent["emails"] += emails
                    sent["texts"] += texts
            except Exception as error:  # noqa: BLE001
                print(f"reminders failed for {site_id}: {error!r}")
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return sent
