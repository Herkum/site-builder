import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import boto3

from common import (audited, club_for_role, club_lock, club_timezone, ClubBusy, DecimalEncoder, json_response, public_programs, publish_blocked, query_all, with_level_dates)
import renderer

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
pages_table = dynamodb.Table(os.environ["PAGES_TABLE_NAME"])
news_table = dynamodb.Table(os.environ["NEWS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
published_table = dynamodb.Table(os.environ["PUBLISHED_PAGES_TABLE_NAME"])
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]
# The editor, where the published header's "Sign in" link goes.
APP_ORIGIN = os.environ.get("APP_ORIGIN", "")
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# What Publish freezes: the Website Style. Club Info is live; refreshes render
# the current one.
SITE_SNAPSHOT_FIELDS = ("theme",)
IDENTITY_FIELDS = ("name", "description", "logo")
# A staff member's fields that a Contact block can show (email only with
# show_email); see _staff_cards in renderer.py.
STAFF_PUBLIC_FIELDS = ("name", "title", "role", "roles", "photo", "photo_preview", "bio", "phone")
# The player fields a Roster block can show. Contact details, birth dates,
# and guardians are dropped before rendering, so no block can leak them.
PLAYER_PUBLIC_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "position", "grade", "height", "weight", "photo", "photo_preview", "bio")


def _public_player(p):
    """A player as pages may see them: public fields, plus the birth date
    only when it's marked public."""
    player = {f: p.get(f, "") for f in PLAYER_PUBLIC_FIELDS}
    if p.get("birth_date_public") is True:
        player.update(birth_date=p.get("birth_date", ""), birth_date_public=True)
    return player


def _existing_keys(prefix):
    keys = set()
    for result in s3.get_paginator("list_objects_v2").paginate(Bucket=SITES_BUCKET, Prefix=prefix):
        keys.update(o["Key"] for o in result.get("Contents", []))
    return keys


def _delete_keys(keys):
    keys = sorted(keys)
    for i in range(0, len(keys), 1000):
        result = s3.delete_objects(
            Bucket=SITES_BUCKET,
            Delete={"Objects": [{"Key": k} for k in keys[i : i + 1000]], "Quiet": True},
        )
        if result and result.get("Errors"):
            raise RuntimeError("Some published pages could not be removed")


def _club_data(site):
    """The club data that blocks render, read live at every publish. Club
    Info is live too (not a draft setting): blocks reach it through tags."""
    site_id = site["site_id"]
    return {
        "identity": {f: site.get(f, "") for f in IDENTITY_FIELDS},
        "info": site.get("info") or {},
        "news": query_all(news_table, site_id),
        # Staff whose access is disabled don't appear on the site either.
        "staff": [m for m in query_all(staff_table, site_id) if m.get("disabled") is not True],
        "schedule": query_all(schedule_table, site_id),
        "teams": query_all(teams_table, site_id),
        "players": [_public_player(p) for p in query_all(players_table, site_id)],
        "locations": query_all(locations_table, site_id),
        "albums": query_all(albums_table, site_id),
        # Sponsors and the club's tier names (live, like the rest).
        "sponsors": with_level_dates(site, query_all(sponsors_table, site_id)),
        "sponsor_tiers": site.get("sponsor_tiers"),
        # Levels with details, for Sponsor packages blocks.
        "sponsor_levels": site.get("sponsor_levels"),
        # Registration blocks: open and closed programs, public fields only.
        "programs": public_programs(query_all(programs_table, site_id), query_all(seasons_table, site_id)),
    }


def _feed_order(schedule, news, today):
    """The order Schedule & News blocks show every item in on `today`
    (renderer.upcoming_first over what a block can show), as [kind, id]."""
    rows = sorted(
        (g for g in schedule if renderer._parse_date(g.get("date"))),
        key=lambda g: g["date"],
    )
    items = []
    for g in rows:
        past = renderer.schedule_past(g, today)
        if g.get("kind") in ("practice", "event") and past:
            continue
        items.append({"id": ["row", str(g.get("game_id"))], "date": g["date"], "upcoming": not past})
    items += [{"id": ["news", str(p.get("post_id"))], "date": str(p.get("date") or ""), "upcoming": False} for p in news]
    return [it["id"] for it in renderer.upcoming_first(items)]


def _fingerprint(data, today):
    """A hash of the club data as the site shows it on `today`: current news
    and events, games and whether each is a result, public staff, teams
    with games or players, public player fields, and albums. Unchanged
    since the last publish = same pages, so refreshes skip. Dates count
    only through those windows."""
    events, news = renderer._current_posts(data["news"], data["schedule"], today, data["locations"])
    # News blocks paging "Older news" show every past story.
    older = sorted(renderer.older_news(data["news"], today), key=lambda post: str(post.get("post_id")))
    # Each game: whether it's a result yet, and which "Days ahead" window
    # it's in, so a Schedule block with one updates as games enter it.
    games = sorted(
        (
            [g, renderer.schedule_past(g, today), renderer.days_window(g.get("date"), today)]
            for g in data["schedule"]
            if renderer._parse_date(g.get("date"))
        ),
        key=lambda row: str(row[0].get("game_id")),
    )
    staff = sorted(
        (
            dict({f: m.get(f) for f in STAFF_PUBLIC_FIELDS}, email=m.get("email") if m.get("show_email") is True else "")
            for m in data["staff"]
            if m.get("show_on_site") is True and m.get("name") and not renderer.scorekeeper_only(m)
        ),
        key=lambda m: (str(m["email"]), str(m["name"])),
    )
    # Team names show with their games, and above each team's roster.
    shown_teams = {str(g.get("team_id")) for g, *_ in games} | {str(p.get("team_id")) for p in data["players"]}
    teams = sorted(
        [str(t.get("team_id")), t.get("name"), t.get("order")] for t in data["teams"] if str(t.get("team_id")) in shown_teams
    )
    players = sorted(data["players"], key=lambda p: str(p.get("player_id")))
    # Venues show only through the schedule rows that use them.
    used = {str(g.get("location_id")) for g, *_ in games}
    locations = sorted(
        [str(v.get("location_id")), v.get("name"), v.get("address")] for v in data["locations"] if str(v.get("location_id")) in used
    )
    # Every album with photos has its own page, linked or not.
    albums = sorted(
        [album_id, a.get("title"), a.get("date"), a.get("description"), renderer._album_photos(a)] + ([a["tags"]] if a.get("tags") else [])
        for album_id, a in renderer._albums_by_id(data["albums"]).items()
    )
    shown = {
        "year": today[:4],
        "timezone": club_timezone(data),
        # Club Info: the identity in every page's header, and what tags show.
        "identity": data["identity"],
        "info": {k: str(data["info"].get(k) or "") for k in renderer.CLUB_INFO_KEYS} if isinstance(data["info"], dict) else {},
        # The artwork behind banners. Adding this key (2026-12) also changed
        # every fingerprint once, which moved live sites to the new look.
        "sport": str(data["info"].get("sport") or "") if isinstance(data["info"], dict) else "",
        # Payment methods (Payments blocks).
        "payments": data["info"].get("payments") if isinstance(data["info"], dict) else None,
        # Store items on sale today (Store blocks), so one starting or ending
        # republishes on the scheduled check, and visitor analytics (every page).
        "store": [i for i in data["info"].get("store") or [] if renderer.sponsor_active(i, today)] if isinstance(data["info"], dict) else None,
        "analytics": [str(data["info"].get(k) or "") for k in ("analytics_ga", "analytics_pixel")] if isinstance(data["info"], dict) else None,
        "events": events,
        "news": news,
        # "Events & news" blocks order them by closeness to today, which
        # changes day by day.
        "by_today": [[p.get("kind"), str(p.get("post_id"))] for p in renderer.by_today(events, news, today)],
        # Schedule & News blocks order games, results, practices, events, and
        # stories by closeness to today too.
        "feed_order": _feed_order(data["schedule"], news, today),
        "older_news": older,
        # Sponsors showing today (their dates), so one starting or ending
        # republishes on the scheduled check.
        "sponsors": sorted(
            (
                [s.get(f) for f in ("sponsor_id", "name", "kind", "website", "tier", "logo", "order", "message")]
                for s in data["sponsors"]
                if renderer.sponsor_active(s, today)
            ),
            key=lambda row: str(row[0]),
        ),
        "sponsor_tiers": data["sponsor_tiers"] if isinstance(data["sponsor_tiers"], list) else None,
        # Levels that haven't ended, and which are still to start, so one
        # starting or ending republishes on the scheduled check.
        "sponsor_levels": renderer.offered_levels(data["sponsor_levels"], today)
        + [["upcoming", lv.get("start_date")] for lv in renderer.offered_levels(data["sponsor_levels"], today) if renderer.level_upcoming(lv, today)],
        # Programs and each one's state today (open / upcoming / closed), so
        # registration opening or closing republishes on the scheduled check.
        "programs": [[p, renderer.program_state(p, today)] for p in data.get("programs") or []],
        "games": games,
        "staff": staff,
        "teams": teams,
        "players": players,
        "locations": locations,
        "albums": albums,
    }
    return hashlib.sha256(json.dumps(shown, sort_keys=True, cls=DecimalEncoder).encode()).hexdigest()


def _write_site(site, pages, data, now):
    """Renders every page to S3 and removes pages that no longer exist."""
    slug = site["slug"]
    ctx = dict(
        data,
        base_path=f"/{slug}/",
        css_href="/_assets/site.css",
        preview=False,
        year=now.year,
        today=now.date().isoformat(),
        sign_in_url=f"{APP_ORIGIN}/#/club/{site['site_id']}" if APP_ORIGIN else "",
    )
    written = set()
    # Club pages, album pages (photos/<album_id>/), and legal pages
    # (legal/<key>/). Link and divider pages write nothing.
    own = [p for p in pages if not renderer.external_link(p) and p.get("divider") is not True]
    for page in own + renderer.album_pages(data.get("albums")) + renderer.legal_pages(data.get("info")):
        path = page.get("path") or ""
        key = f"{slug}/{path}/index.html" if path else f"{slug}/index.html"
        s3.put_object(
            Bucket=SITES_BUCKET,
            Key=key,
            Body=renderer.render_page(site, pages, page, ctx).encode("utf-8"),
            ContentType="text/html; charset=utf-8",
            # Republishing overwrites the same keys, so viewers must
            # revalidate rather than keep a stale copy (cheap 304 via ETag).
            CacheControl="no-cache",
        )
        written.add(key)
    # Pages that were deleted or moved to a new path since the last publish.
    _delete_keys(_existing_keys(f"{slug}/") - written)


def _now(site):
    return datetime.now(timezone.utc).astimezone(ZoneInfo(club_timezone(site)))


def _snapshot(site):
    return site.get("snapshot_key", site["site_id"])


def _replace_snapshot(key, pages):
    # Two partitions per club. Never mutate the current snapshot while
    # staging a publish. Older sites use the site ID as their first slot.
    ids = {page["page_id"] for page in pages}
    existing = query_all(published_table, key, ConsistentRead=True)
    with published_table.batch_writer() as batch:
        for page in pages:
            batch.put_item(Item={**page, "site_id": key})
        for page in existing:
            if page["page_id"] not in ids:
                batch.delete_item(Key={"site_id": key, "page_id": page["page_id"]})


def _mark(site_id, action):
    sites_table.update_item(Key={"site_id": site_id}, UpdateExpression="SET publish_recovery = :action",
                            ExpressionAttributeValues={":action": action})


def _publish(site):
    site_id = site["site_id"]
    pages = query_all(pages_table, site_id, ConsistentRead=True)
    data = _club_data(site)
    now = _now(site)
    slot = site_id + "#alternate" if _snapshot(site) == site_id else site_id
    _replace_snapshot(slot, pages)
    # The marker survives a timeout. The pointer flips only after every
    # upload and deletion succeeds. On failure restore the previous published
    # snapshot with current live data, or remove a failed first publication.
    if "published_at" not in site:
        _mark(site_id, "remove")
    elif "published_site" in site:
        _mark(site_id, "restore")
    else:
        # Legacy sites have no snapshot to restore. Finish exactly the
        # staged publish, never drafts edited after the interrupted write.
        _mark(site_id, {"slot": slot, "settings": {f: site[f] for f in SITE_SNAPSHOT_FIELDS if f in site}})
    return _commit(site, pages, slot, data, now)


def _commit(site, pages, slot, data, now):
    site_id = site["site_id"]
    _write_site(site, pages, data, now)
    published_at = int(time.time() * 1000)
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="SET published_at = :now, published_site = :site, published_fingerprint = :fp, snapshot_key = :slot, publish_recovery = :done",
        ExpressionAttributeValues={
            ":now": published_at, ":slot": slot, ":done": "",
            ":site": {f: site[f] for f in SITE_SNAPSHOT_FIELDS if f in site},
            ":fp": _fingerprint(data, now.date().isoformat()),
        },
    )
    return json_response(200, {"url": f"{SITES_ORIGIN}/{site['slug']}/", "published_at": published_at})


def _refresh(site):
    if not site or "published_at" not in site:
        return "not published"
    pending = site.get("publish_recovery")
    if isinstance(pending, dict):
        pages = query_all(published_table, pending["slot"], ConsistentRead=True)
        frozen = {k: v for k, v in site.items() if k not in SITE_SNAPSHOT_FIELDS}
        frozen.update(pending["settings"])
        _commit(frozen, pages, pending["slot"], _club_data(site), _now(site))
        return "republished"
    if "published_site" not in site:
        return "published before automatic updates; publish once to enable them"
    site_id = site["site_id"]
    data = _club_data(site)
    now = _now(site)
    fingerprint = _fingerprint(data, now.date().isoformat())
    if not site.get("publish_recovery") and fingerprint == site.get("published_fingerprint"):
        return "unchanged"
    frozen = dict(site["published_site"], site_id=site_id, slug=site["slug"], **{f: site.get(f, "") for f in IDENTITY_FIELDS})
    pages = query_all(published_table, _snapshot(site), ConsistentRead=True)
    _mark(site_id, "restore")
    _write_site(frozen, pages, data, now)
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="SET published_fingerprint = :fp, refreshed_at = :now, publish_recovery = :done",
        ExpressionAttributeValues={":fp": fingerprint, ":now": int(time.time() * 1000), ":done": ""},
    )
    return "republished"


def _read(site_id):
    return sites_table.get_item(Key={"site_id": site_id}, ConsistentRead=True).get("Item")


def _run(site_id, method):
    with club_lock(sites_table, site_id, "publish_lease"):
        site = _read(site_id)
        if method == "DELETE":
            return _unpublish(site)
        if site.get("publish_recovery") == "remove":
            _unpublish(site)
            site = _read(site_id)
        if method == "refresh":
            return _refresh(site)
        if isinstance(site.get("publish_recovery"), dict):
            _refresh(site)
            site = _read(site_id)
        try:
            return _publish(site)
        except Exception:
            # Re-read in case the final pointer update actually committed.
            current = _read(site_id)
            if current.get("publish_recovery") == "remove":
                _unpublish(current)
            elif current.get("publish_recovery") == "restore":
                _refresh(current)
            raise


def _refresh_all():
    """Hourly: date windows roll over with no save, so check every published
    site, each as its own async invoke."""
    count, kwargs = 0, {"ProjectionExpression": "site_id, published_at, publish_recovery"}
    while True:
        result = sites_table.scan(**kwargs)
        for site in result.get("Items", []):
            if "published_at" in site or site.get("publish_recovery"):
                lambda_client.invoke(
                    FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site["site_id"]})
                )
                count += 1
        if "LastEvaluatedKey" not in result:
            return count
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _unpublish(site):
    site_id = site["site_id"]
    _mark(site_id, "remove")
    _delete_keys(_existing_keys(f"{site['slug']}/"))
    _replace_snapshot(site_id, [])
    _replace_snapshot(site_id + "#alternate", [])
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="REMOVE published_at, published_site, published_fingerprint, snapshot_key, publish_recovery",
    )
    return json_response(204, {})


# What's changed since the last Publish (GET .../publish): draft pages and
# Website Style against published_table and published_site. Live data never
# counts.
PAGE_CHANGE_FIELDS = ("title", "path", "description", "showInNav", "order", "link", "child")


def _same(a, b):
    return json.dumps(a, cls=DecimalEncoder, sort_keys=True) == json.dumps(b, cls=DecimalEncoder, sort_keys=True)


def _page_field(page, field):
    # Missing and empty mean the same thing to the renderers.
    if field == "showInNav":
        return page.get("showInNav") is not False
    if field == "child":
        return page.get("child") is True
    if field == "order":
        return renderer._num(page.get("order"))
    return str(page.get(field) or "")


def _block_name(block):
    """A block's own title, as the editor's outline shows it (blockSummary
    in blockTypes.js): its heading, caption, ...; "" when it has none."""
    props = block.get("props") if isinstance(block.get("props"), dict) else {}
    if block.get("type") == "html":
        return " ".join(re.sub(r"<[^>]*>", " ", str(props.get("html") or "")).split())[:60]
    for key in ("heading", "caption", "alt", "email"):
        if props.get(key):
            return str(props[key])[:60]
    return ""


def _blocks_by_id(page):
    blocks = page.get("blocks") if isinstance(page.get("blocks"), list) else []
    return [b for b in blocks if isinstance(b, dict) and b.get("id")]


def _page_changes(live, draft):
    """How a page differs from its live copy, or None if it doesn't."""
    ref = lambda b: {"id": b["id"], "type": b.get("type", ""), "name": _block_name(b)}
    content = lambda b: {"type": b.get("type"), "props": b.get("props")}
    old, new = _blocks_by_id(live), _blocks_by_id(draft)
    old_by_id, new_by_id = {b["id"]: b for b in old}, {b["id"]: b for b in new}
    change = {
        "fields": [f for f in PAGE_CHANGE_FIELDS if _page_field(live, f) != _page_field(draft, f)],
        "blocks_added": [ref(b) for b in new if b["id"] not in old_by_id],
        "blocks_removed": [ref(b) for b in old if b["id"] not in new_by_id],
        "blocks_edited": [ref(b) for b in new if b["id"] in old_by_id and not _same(content(b), content(old_by_id[b["id"]]))],
        # The blocks on both, in a different order.
        "blocks_moved": [b["id"] for b in old if b["id"] in new_by_id] != [b["id"] for b in new if b["id"] in old_by_id],
    }
    return change if any(change.values()) else None


def _style_group(key):
    """Website Style settings as the editor groups them (h1_size and
    h1_color are both "h1", the Page title style)."""
    for prefix in ("h1_", "h2_", "h3_", "link_", "button_", "block_", "header_", "footer_"):
        if key.startswith(prefix):
            return prefix[:-1]
    return "fonts" if key in ("fonts", "heading_font", "body_font") else key


def _changes(site):
    site_id = site["site_id"]
    drafts = renderer.sort_pages(query_all(pages_table, site_id, ConsistentRead=True))
    if "published_at" not in site:
        return {"published": False, "page_count": len(drafts), "pages": [], "style": [], "count": 0}
    live = {p["page_id"]: p for p in query_all(published_table, _snapshot(site), ConsistentRead=True)}
    pages, count = [], 0
    for draft in drafts:
        entry = {"page_id": draft["page_id"], "title": draft.get("title", ""), "path": draft.get("path", "")}
        if draft["page_id"] not in live:
            pages.append(dict(entry, status="added"))
            count += 1
            continue
        change = _page_changes(live[draft["page_id"]], draft)
        if change:
            pages.append(dict(entry, status="edited", **change))
            count += len(change["fields"]) + len(change["blocks_added"]) + len(change["blocks_removed"])
            count += len(change["blocks_edited"]) + (1 if change["blocks_moved"] else 0)
    draft_ids = {p["page_id"] for p in drafts}
    for page in renderer.sort_pages(list(live.values())):
        if page["page_id"] not in draft_ids:
            pages.append({"page_id": page["page_id"], "title": page.get("title", ""), "path": page.get("path", ""), "status": "removed"})
            count += 1
    # A site last published before Publish kept a copy of its style can't
    # tell; its next Publish starts keeping one.
    style = []
    if "published_site" in site:
        was = renderer.resolve_theme((site["published_site"] or {}).get("theme"))
        now = renderer.resolve_theme(site.get("theme"))
        style = sorted({_style_group(k) for k in set(was) | set(now) if was.get(k) != now.get(k)})
    count += len(style)
    return {"published": True, "published_at": site["published_at"], "pages": pages, "style": style, "count": count}


@audited
def handler(event, context):
    # Direct invokes (no requestContext): {"site_id"} after a club data save,
    # {"nightly": true} from EventBridge. Only IAM principals can send them.
    if "requestContext" not in event:
        if event.get("unpublish"):  # a platform takedown (sites Lambda)
            return {"unpublish": _run(event["unpublish"], "DELETE")["statusCode"]} if _read(event["unpublish"]) else {}
        if event.get("nightly"):
            return {"checked": _refresh_all()}
        if event.get("site_id"):
            # A busy async invocation must fail so Lambda retries it.
            result = _run(event["site_id"], "refresh") if _read(event["site_id"]) else "not published"
            print(json.dumps({"site_id": event["site_id"], "refresh": result}))
            return {"refresh": result}
        return {"error": "unsupported event"}

    method = event["requestContext"]["http"]["method"]
    site_id = (event.get("pathParameters") or {}).get("site_id")
    site, error = club_for_role(event, site_id, allowed=("site_builder",))
    if error:
        return error

    if method == "GET":
        return json_response(200, _changes(site))
    if method == "POST" and publish_blocked(site):
        return json_response(403, {"error": publish_blocked(site)})
    if method in ("POST", "DELETE"):
        try:
            return _run(site_id, method)
        except ClubBusy:
            return json_response(409, {"error": "The site is being updated. Try again in a moment."})
    return json_response(400, {"error": "unsupported request"})
