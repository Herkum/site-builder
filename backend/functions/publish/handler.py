import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Attr, Key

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
published_table = dynamodb.Table(os.environ["PUBLISHED_PAGES_TABLE_NAME"])
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
SITES_BUCKET = os.environ["SITES_BUCKET"]
SITES_ORIGIN = os.environ["SITES_ORIGIN"]
# The editor, where the published header's "Sign in" link goes.
APP_ORIGIN = os.environ.get("APP_ORIGIN", "")
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# What Publish freezes from the club settings: the Website Style. Like
# pages, edits to it stay drafts until the next manual Publish; automatic
# updates reuse the frozen copy. The club's identity (name, description,
# icon) is Club Info, which is live: refreshes render the current one.
SITE_SNAPSHOT_FIELDS = ("theme",)
IDENTITY_FIELDS = ("name", "description", "logo")
# A staff member's fields that a Contact block can show (email only with
# show_email); see _staff_cards in renderer.py.
STAFF_PUBLIC_FIELDS = ("name", "title", "role", "roles", "photo", "bio", "phone")
# The player fields a Roster block can show. Contact details, birth dates,
# and guardians are dropped before rendering, so no block can leak them.
PLAYER_PUBLIC_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "position", "grade", "height", "weight", "photo", "bio")


def _public_player(p):
    """A player as pages may see them: public fields, plus the birth date
    only when it's marked public."""
    player = {f: p.get(f, "") for f in PLAYER_PUBLIC_FIELDS}
    if p.get("birth_date_public") is True:
        player.update(birth_date=p.get("birth_date", ""), birth_date_public=True)
    return player


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def _caller_email(event):
    # Club access is granted by email (see the Staff table), so only a
    # verified email counts. HTTP API passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email

# Staff roles. A person can hold several in one club:
#   admin          - everything
#   site_builder   - pages, design (club settings), and publishing
#   content_editor - schedule, events, and news for every team
#   coach          - their own teams (coach_emails): roster, schedule, details
ROLES = ("admin", "site_builder", "content_editor", "coach")


def _roles(member):
    """A staff row's roles. Rows written before people could hold several
    roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)



def _club_for_admin(event, site_id, allowed=()):
    """(site, error_response): the club, if the caller holds one of the
    `allowed` roles there (admins always do)."""
    email = _caller_email(event)
    if not email:
        return None, _response(401, {"error": "unauthorized"})
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, _response(404, {"error": "not found"})
    if not _roles(member) & ({"admin"} | set(allowed)):
        return None, _response(403, {"error": "Your role in this club can't do that."})
    return site, None


def _query_all(table, site_id):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _existing_keys(prefix):
    keys = set()
    for result in s3.get_paginator("list_objects_v2").paginate(Bucket=SITES_BUCKET, Prefix=prefix):
        keys.update(o["Key"] for o in result.get("Contents", []))
    return keys


def _delete_keys(keys):
    keys = sorted(keys)
    for i in range(0, len(keys), 1000):
        s3.delete_objects(
            Bucket=SITES_BUCKET,
            Delete={"Objects": [{"Key": k} for k in keys[i : i + 1000]], "Quiet": True},
        )


def _club_data(site):
    """The club data that blocks render, read live at every publish. Club
    Info is live too (not a draft setting): blocks reach it through tags."""
    site_id = site["site_id"]
    return {
        "identity": {f: site.get(f, "") for f in IDENTITY_FIELDS},
        "info": site.get("info") or {},
        "news": _query_all(news_table, site_id),
        # Staff whose access is disabled don't appear on the site either.
        "staff": [m for m in _query_all(staff_table, site_id) if m.get("disabled") is not True],
        "schedule": _query_all(schedule_table, site_id),
        "teams": _query_all(teams_table, site_id),
        "players": [_public_player(p) for p in _query_all(players_table, site_id)],
        "locations": _query_all(locations_table, site_id),
        "albums": _query_all(albums_table, site_id),
        # Sponsors and the club's tier names (live, like the rest).
        "sponsors": _query_all(sponsors_table, site_id),
        "sponsor_tiers": site.get("sponsor_tiers"),
    }


def _feed_order(schedule, news, today):
    """The order Schedule & News blocks show every item in on `today`
    (renderer.closest_first over what a block can show), as [kind, id]."""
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
    return [it["id"] for it in renderer.closest_first(items, today)]


def _fingerprint(data, today):
    """A hash of the club data as the site shows it on `today`: which news
    posts and events are current, each game and whether it's upcoming or a
    result yet, public staff profiles, and the names and order of teams
    with games or players (where team names show), public player fields, and photo
    albums (each has a page). If this
    matches the
    last publish, republishing would produce the same pages, so automatic
    updates skip it. Dates matter only through those windows, so a story
    scheduled for next month doesn't count until its day comes."""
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
            if m.get("show_on_site") is True and m.get("name")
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
        [album_id, a.get("title"), a.get("date"), a.get("description"), renderer._album_photos(a)]
        for album_id, a in renderer._albums_by_id(data["albums"]).items()
    )
    shown = {
        # Club Info: the identity in every page's header, and what tags show.
        "identity": data["identity"],
        "info": {k: str(data["info"].get(k) or "") for k in renderer.CLUB_INFO_KEYS} if isinstance(data["info"], dict) else {},
        # Payment methods (Payments blocks).
        "payments": data["info"].get("payments") if isinstance(data["info"], dict) else None,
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
        # republishes on the nightly check.
        "sponsors": sorted(
            (
                [s.get(f) for f in ("sponsor_id", "name", "kind", "website", "tier", "logo", "order")]
                for s in data["sponsors"]
                if renderer.sponsor_active(s, today)
            ),
            key=lambda row: str(row[0]),
        ),
        "sponsor_tiers": data["sponsor_tiers"] if isinstance(data["sponsor_tiers"], list) else None,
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
        # Which news/events are current and which games are upcoming. UTC,
        # so late-evening US publishes count as the next day; a club time
        # zone setting would fix that.
        today=now.date().isoformat(),
        sign_in_url=f"{APP_ORIGIN}/#/club/{site['site_id']}" if APP_ORIGIN else "",
    )
    written = set()
    # Club pages, a page per photo album (photos/<album_id>/), and the
    # privacy policy and terms (legal/<key>/) when Club Info has them.
    # A page that links to another website, or a divider, is only a menu
    # item: nothing to write.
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


def _publish(site):
    """Manual Publish: puts the current pages and club settings live, and
    keeps a copy of both for automatic updates to render from."""
    site_id = site["site_id"]
    pages = _query_all(pages_table, site_id)
    data = _club_data(site)
    now = datetime.now(timezone.utc)
    _write_site(site, pages, data, now)

    live_ids = {p["page_id"] for p in pages}
    with published_table.batch_writer() as batch:
        for page in pages:
            batch.put_item(Item=page)
        for old in _query_all(published_table, site_id):
            if old["page_id"] not in live_ids:
                batch.delete_item(Key={"site_id": site_id, "page_id": old["page_id"]})

    published_at = int(time.time() * 1000)
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="SET published_at = :now, published_site = :site, published_fingerprint = :fp",
        ExpressionAttributeValues={
            ":now": published_at,
            ":site": {f: site[f] for f in SITE_SNAPSHOT_FIELDS if f in site},
            ":fp": _fingerprint(data, now.date().isoformat()),
        },
    )
    return _response(200, {"url": f"{SITES_ORIGIN}/{site['slug']}/", "published_at": published_at})


def _refresh(site_id):
    """Automatic update: re-renders a published site from its last-published
    pages and settings with today's club data, but only if what the site
    shows has changed (see _fingerprint). Returns what it did."""
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
    if not site or "published_at" not in site:
        return "not published"
    if "published_site" not in site:
        return "published before automatic updates; publish once to enable them"
    data = _club_data(site)
    now = datetime.now(timezone.utc)
    fingerprint = _fingerprint(data, now.date().isoformat())
    if fingerprint == site.get("published_fingerprint"):
        return "unchanged"
    frozen = dict(site["published_site"], site_id=site_id, slug=site["slug"], **{f: site.get(f, "") for f in IDENTITY_FIELDS})
    _write_site(frozen, _query_all(published_table, site_id), data, now)
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="SET published_fingerprint = :fp, refreshed_at = :now",
        ExpressionAttributeValues={":fp": fingerprint, ":now": int(time.time() * 1000)},
    )
    return "republished"


def _refresh_all():
    """Nightly: date windows roll over at midnight (UTC) without anyone
    saving anything, so check every published site. Each check runs as its
    own async invocation so one slow club can't time out the rest."""
    count, kwargs = 0, {"FilterExpression": Attr("published_at").exists(), "ProjectionExpression": "site_id, published_at"}
    while True:
        result = sites_table.scan(**kwargs)
        for site in result.get("Items", []):
            if "published_at" in site:
                lambda_client.invoke(
                    FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site["site_id"]})
                )
                count += 1
        if "LastEvaluatedKey" not in result:
            return count
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _unpublish(site):
    site_id = site["site_id"]
    _delete_keys(_existing_keys(f"{site['slug']}/"))
    with published_table.batch_writer() as batch:
        for old in _query_all(published_table, site_id):
            batch.delete_item(Key={"site_id": site_id, "page_id": old["page_id"]})
    sites_table.update_item(
        Key={"site_id": site_id},
        UpdateExpression="REMOVE published_at, published_site, published_fingerprint",
    )
    return _response(204, {})


# What's changed since the last Publish (GET /sites/{site_id}/publish), for
# the editor's status and its review before publishing: the draft pages and
# Website Style against the copies Publish keeps (published_table and
# published_site). Only what Publish puts live: club data, Club Info, and
# date roll-overs go live by themselves, so they never count.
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
    drafts = renderer.sort_pages(_query_all(pages_table, site_id))
    if "published_at" not in site:
        return {"published": False, "page_count": len(drafts), "pages": [], "style": [], "count": 0}
    live = {p["page_id"]: p for p in _query_all(published_table, site_id)}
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


def handler(event, context):
    # Direct invocations (no API Gateway requestContext) come from our own
    # Lambdas after a club data save ({"site_id"}) and from the nightly
    # EventBridge rule ({"nightly": true}). Only IAM principals with
    # lambda:InvokeFunction can send these; API requests can't.
    if "requestContext" not in event:
        if event.get("nightly"):
            return {"checked": _refresh_all()}
        if event.get("site_id"):
            result = _refresh(event["site_id"])
            print(json.dumps({"site_id": event["site_id"], "refresh": result}))
            return {"refresh": result}
        return {"error": "unsupported event"}

    method = event["requestContext"]["http"]["method"]
    site_id = (event.get("pathParameters") or {}).get("site_id")
    site, error = _club_for_admin(event, site_id, allowed=("site_builder",))
    if error:
        return error

    if method == "GET":
        return _response(200, _changes(site))
    if method == "POST":
        return _publish(site)
    if method == "DELETE":
        return _unpublish(site)
    return _response(400, {"error": "unsupported request"})
