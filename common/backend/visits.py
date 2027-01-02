"""Club website visits (decided 2026-12-29): the sites distribution's access
logs (CloudFront standard logging to LOGS_BUCKET, kept 30 days), counted once
a day into SiteVisits, one row a club a UTC day: `views` (pages served),
`visitors` (different devices: IP address and browser, never stored) and the
most viewed `pages`. Each club's Sites row keeps its last 30 days (`visits`),
for Platform › Management. Shown to Platform Admins, the club's Club Managers and
its Admins. Clubs' own domains are on another distribution and not counted."""
# COPY of backend/functions/sites/visits.py, which the app still uses: change
# both until the switch-over (common/README.md); tests/test_drift.py compares them.

import gzip
import hashlib
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

import boto3
from boto3.dynamodb.conditions import Key

import common
from common import db

LOGS_PREFIX = "sites/"
REPORT_DAYS = 30
KEEP_DAYS = 400  # SiteVisits rows expire after about 13 months
TOP_PAGES = 10
# Not people: crawlers, link previews, uptime checks, scripts.
BOT_RE = re.compile(r"bot|crawl|spider|slurp|preview|monitor|curl|wget|python|headless|facebookexternalhit|lighthouse", re.I)
# Standard log fields (tab-separated): 0 date, 4 c-ip, 5 method, 7 uri,
# 8 status, 10 user agent, 15 x-host-header (the address the visitor used).
DATE, IP, METHOD, URI, STATUS, AGENT, HOST = 0, 4, 5, 7, 8, 10, 15


def _s3():
    return boto3.client("s3", region_name=os.environ["AWS_REGION"])


def _page(uri):
    """A page's path, or None for anything else (CSS, photos, the 404)."""
    path = unquote(uri)
    if path.startswith(("/_assets/", "/uploads/")):
        return None
    if path.endswith("/index.html"):
        path = path[: -len("index.html")]
    if not path.endswith("/") and "." in path.rsplit("/", 1)[-1]:
        return None
    return path if path.endswith("/") else f"{path}/"


def _club_of(host, path):
    """(slug, the page's path within the club) from the address used:
    <slug>.<sites_domain>/<path> or <distribution>/<slug>/<path>."""
    host = host.lower()
    domain = common.SITES_DOMAIN.lower()
    if domain and host.endswith(f".{domain}"):
        slug = host[: -len(domain) - 1]
        if path.startswith(f"/{slug}/"):  # the viewer function's folder, if logged after it
            path = path[len(slug) + 1:]
        return slug, path
    parts = path.split("/", 2)
    if len(parts) < 3 or not parts[1]:
        return None, None
    return parts[1], f"/{parts[2]}"


def count_lines(lines):
    """{slug: {views, devices (a set of hashes), pages {path: views}}} from
    log lines. Only GETs answered 200 or 304, pages only, no bots."""
    clubs = {}
    for line in lines:
        if not line or line.startswith("#"):
            continue
        f = line.rstrip("\n").split("\t")
        if len(f) <= HOST or f[METHOD] != "GET" or f[STATUS] not in ("200", "304"):
            continue
        agent = unquote(unquote(f[AGENT]))
        if BOT_RE.search(agent):
            continue
        path = _page(f[URI])
        if path is None:
            continue
        slug, page = _club_of(f[HOST], path)
        if not slug:
            continue
        club = clubs.setdefault(slug, {"views": 0, "devices": set(), "pages": {}})
        club["views"] += 1
        club["devices"].add(hashlib.sha256(f"{f[IP]}|{agent}".encode()).hexdigest()[:16])
        club["pages"][page] = club["pages"].get(page, 0) + 1
    return clubs


def _log_lines(s3, day):
    """Every line of one UTC day's log files (named <distribution>.<YYYY-MM-DD-HH>.<id>.gz)."""
    bucket, dist = os.environ.get("LOGS_BUCKET", ""), os.environ.get("SITES_DISTRIBUTION_ID", "")
    if not bucket or not dist:
        return
    pages = s3.get_paginator("list_objects_v2")
    for page in pages.paginate(Bucket=bucket, Prefix=f"{LOGS_PREFIX}{dist}.{day}-"):
        for o in page.get("Contents", []):
            body = s3.get_object(Bucket=bucket, Key=o["Key"])["Body"].read()
            yield from gzip.decompress(body).decode("utf-8", "replace").splitlines()


def count_day(day, s3=None):
    """Counts one UTC day into SiteVisits (overwriting, so counting it again
    catches logs that came late). Returns the clubs counted."""
    clubs = count_lines(_log_lines(s3 or _s3(), day))
    ids = {}
    expires = int((datetime.fromisoformat(day) + timedelta(days=KEEP_DAYS)).replace(tzinfo=timezone.utc).timestamp())
    for slug, club in clubs.items():
        row = db.slugs.get_item(Key={"slug": slug}).get("Item")
        if not row or row.get("kind") == "domain" or not row.get("site_id"):
            continue
        top = sorted(club["pages"].items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_PAGES]
        db.site_visits.put_item(Item={"site_id": row["site_id"], "day": day, "views": club["views"],
                                      "visitors": len(club["devices"]), "pages": dict(top), "expires": expires})
        ids[row["site_id"]] = True
    return list(ids)


def report(site_id, days=REPORT_DAYS, today=None):
    """The club's last `days` full UTC days, up to yesterday: {days: [{day,
    views, visitors}] (every day, zeros included), views, visitors, pages:
    [{path, views}], counted (any day counted yet: a club with no visits has
    no rows, and before logs were on there were none)}."""
    today = today or datetime.now(timezone.utc).date()
    start = (today - timedelta(days=days)).isoformat()
    rows = {r["day"]: r for r in db.site_visits.query(
        KeyConditionExpression=Key("site_id").eq(site_id) & Key("day").gte(start)).get("Items", [])}
    out, pages = [], {}
    for n in range(days, 0, -1):
        day = (today - timedelta(days=n)).isoformat()
        r = rows.get(day, {})
        out.append({"day": day, "views": int(r.get("views", 0)), "visitors": int(r.get("visitors", 0))})
        for path, views in (r.get("pages") or {}).items():
            pages[path] = pages.get(path, 0) + int(views)
    top = sorted(pages.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_PAGES]
    return {"days": out, "views": sum(d["views"] for d in out), "visitors": sum(d["visitors"] for d in out),
            "pages": [{"path": p, "views": v} for p, v in top], "counted": bool(rows)}


def daily(scan, today=None):
    """Counts yesterday and the day before, then refreshes each club's
    30-day totals on its Sites row (`visits` {views, visitors, through})."""
    today = today or datetime.now(timezone.utc).date()
    s3 = _s3()
    counted = set()
    for back in (2, 1):
        counted.update(count_day((today - timedelta(days=back)).isoformat(), s3))
    through = (today - timedelta(days=1)).isoformat()
    updated = 0
    for site in scan(db.sites):
        if site["site_id"] not in counted and not site.get("visits"):
            continue
        r = report(site["site_id"], today=today)
        db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET #v = :v", ExpressionAttributeNames={"#v": "visits"},
                             ExpressionAttributeValues={":v": {"views": r["views"], "visitors": r["visitors"], "through": through}})
        updated += 1
    return {"clubs": len(counted), "updated": updated}
