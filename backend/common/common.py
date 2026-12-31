"""Helpers every Lambda shares. infra/lambda.tf packs this file into each
function's zip beside handler.py (the tests put backend/common on the path
the same way). Tables and clients are made on first use, since not every
function has every table."""

import base64
import functools
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import boto3

from constants import *  # noqa: F403 (re-exported: common.<NAME>)
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError


def club_timezone(site):
    zone = (site.get("info") or {}).get("timezone")
    return zone if zone in CLUB_TIME_ZONES else PACIFIC


def _emails_of(team, field):
    return {str(e).strip().lower() for e in team.get(field) or []}


def manages_team(team, email, roles):
    """A Team Manager assigned to this team (manager_emails)."""
    return "team_manager" in roles and lower(email) in _emails_of(team, "manager_emails")


def coaches_team(team, email, roles):
    """A Coach assigned to this team (coach_emails)."""
    return "coach" in roles and lower(email) in _emails_of(team, "coach_emails")


def keeps_score_for(team, email):
    """Someone this team tags as its Scorekeeper (scorekeeper_emails)."""
    return bool(team) and lower(email) in _emails_of(team, "scorekeeper_emails")


def scorekeeper_team_ids(site_id, email):
    """The club's teams that tag this email as Scorekeeper, unless the club
    disabled their access or is stopped."""
    teams = {t["team_id"] for t in query_all(db.teams, site_id) if keeps_score_for(t, email)}
    return teams if teams and not access_blocked(site_id, email) else set()


def runs_club(member):
    """An Admin (the Club Manager no longer runs the club)."""
    return bool(staff_roles(member) & RUNS_CLUB)


@functools.cache
def _dynamodb():
    return boto3.resource("dynamodb")


@functools.cache
def _table(env_name):
    return _dynamodb().Table(os.environ[env_name])


class _Tables:
    """The DynamoDB tables by name: `db.sites`, `db.file_log`, ... for the
    env var `<NAME>_TABLE_NAME` (infra/lambda.tf gives each Lambda only its
    own), made on first use and kept. Handlers `from common import db`
    instead of declaring each table."""

    @property
    def resource(self):
        """The DynamoDB resource (save_player, save_family, sync_person)."""
        return _dynamodb()

    @property
    def client(self):
        """Its low-level client (transact_write_items)."""
        return _dynamodb().meta.client

    def __getattr__(self, name):
        env = f"{name.upper()}_TABLE_NAME"
        if name.startswith("_") or env not in os.environ:
            raise AttributeError(f"no table {name!r} ({env} isn't set for this Lambda)")
        return _table(env)


db = _Tables()


# ---- Small helpers the Lambdas share ----

# Where things are (only the Lambdas that use one have it set).
SITES_BUCKET = os.environ.get("SITES_BUCKET", "")
SITES_ORIGIN = os.environ.get("SITES_ORIGIN", "")
# Club websites' own domain (Terraform `sites_domain`): each club at
# https://<slug>.<SITES_DOMAIN>/. Empty: at SITES_ORIGIN/<slug>/, as before.
SITES_DOMAIN = os.environ.get("SITES_DOMAIN", "")


def live_domain(site):
    """The club's own domain once its website is live there (sites
    domains.py), else ""."""
    domain = (site or {}).get("domain")
    return domain.get("name", "") if isinstance(domain, dict) and domain.get("status") == "live" else ""


def site_url(slug, domain=""):
    """A club website's address: its own domain (live_domain), its subdomain,
    or its folder on the shared address."""
    if domain:
        return f"https://{domain}/"
    return f"https://{slug}.{SITES_DOMAIN}/" if SITES_DOMAIN else f"{SITES_ORIGIN}/{slug}/"


def site_base_path(slug):
    """What a published page's links start with: "/" on the club's own
    subdomain, else its folder on the shared address."""
    return "/" if SITES_DOMAIN else f"/{slug}/"
FILES_BUCKET = os.environ.get("FILES_BUCKET", "")


def now_ms():
    """Now, epoch milliseconds (how rows store times)."""
    return int(time.time() * 1000)


def person_id(site_id, email):
    """An opaque id for a person in a club: sign-in emails stay private."""
    return hashlib.sha256(f"{site_id}|{email}".encode()).hexdigest()[:16]


def signs_in(person):
    """A family contact who signs in: `can_sign_in` and an email."""
    return person.get("can_sign_in") is True and bool(person.get("email"))


def full_name(player):
    """First and last name ("" when neither is set)."""
    return " ".join(filter(None, (str(player.get("first_name") or "").strip(),
                                  str(player.get("last_name") or "").strip())))


def player_name(player, fallback="Player"):
    """First and last name, or the fallback."""
    return full_name(player) or fallback


def person_name(person, fallback):
    """A contact's name, else their email, else the fallback."""
    return str(person.get("name") or "").strip() or str(person.get("email") or "").strip() or fallback


def family_name(family):
    """A family by its parent's name (else email)."""
    return person_name(family.get("parent") or {}, "Family")


def cents(value, most=MAX_CENTS):  # noqa: F405
    """Whole cents from a number or string of cents, 1 up to `most`; None if
    invalid."""
    try:
        amount = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return amount if 0 < amount <= most else None


def upload_key(url):
    """The S3 key of one of our uploads, or None for any other URL."""
    prefix = f"{SITES_ORIGIN}/"
    key = url[len(prefix):] if url.startswith(prefix) else ""
    return key if key.startswith("uploads/") and "/" in key[len("uploads/"):] else None


@functools.cache
def _lambda_client():
    return boto3.client("lambda", region_name=os.environ["AWS_REGION"])


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def json_response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def json_body(event):
    # parse_float=Decimal: DynamoDB rejects Python floats.
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def caller_claims(event):
    """The signed-in person's sub, email and email_verified: from our own
    authorizer (functions/authorizer) or API Gateway's Cognito one (api.tf)."""
    authorizer = (event.get("requestContext") or {}).get("authorizer") or {}
    return (authorizer.get("jwt") or {}).get("claims") or authorizer.get("lambda") or {}


def caller_email(event):
    # Access is granted by email, so only a verified one counts (claims arrive
    # as strings).
    claims = caller_claims(event)
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email


def staff_roles(member):
    """A staff row's roles, as a set. Rows written before people could hold
    several roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)


def subscription_state(site, today=None):
    """None (no subscription), "paid", "grace", "stopped" or "delete", with
    the days since the paid year ended (negative while paid)."""
    through = str(site.get("paid_through") or "")
    if not valid_date(through):
        return None, None
    days = (date.fromisoformat(today or club_today(site)) - date.fromisoformat(through)).days
    if days <= 0:
        return "paid", days
    return ("grace" if days <= GRACE_DAYS else "stopped" if days < DELETE_DAYS else "delete"), days


def live_addons(site):
    """The club's add-ons (Sites `addons`, keyed by the purchase that bought
    each; sites/addons.py) that cover its paid year: each ends with the year
    it was bought for, unless the renewal took it along."""
    found, through = (site or {}).get("addons"), str((site or {}).get("paid_through") or "")
    if not isinstance(found, dict) or not through:
        return []
    return [a for a in found.values() if isinstance(a, dict) and str(a.get("through") or "") >= through]


def current_limits(limits):
    """Keep only supported fields from older plan snapshots."""
    return {k: v for k, v in limits.items() if k in PLAN_LIMITS}


def domain_with(current, adds):
    """A plan's own_domain with an add-on's: Migrate domain name (own_domain)
    lets it connect one, Purchase domain name (register_domain) register one;
    both make "either"."""
    current = current or ""
    connect = current in ("connect", "either") or bool(adds.get("own_domain"))
    register = current in ("register", "either") or bool(adds.get("register_domain"))
    return "either" if connect and register else "connect" if connect else "register" if register else ""


def with_addons(limits, site):
    """`limits` (a plan's) plus what the club's live add-ons add: features the
    plan leaves out (ADDON_FEATURES), then counts. A count of 0 is already no
    limit, so nothing is added to it, except album space that starts from
    none because an add-on brought the albums."""
    out, live = current_limits(limits), live_addons(site)
    from_none = set()
    for addon in live:
        adds = addon.get("adds") or {}
        for what in ("site_builder", "store", "albums"):
            if adds.get(what) and not out.get(what, True):
                out[what] = True
                if what == "albums":
                    out["storage_gb"] = 0
                    from_none.add("storage_gb")
        out["own_domain"] = domain_with(out.get("own_domain"), adds)
    for addon in live:
        for what, n in (addon.get("adds") or {}).items():
            if what in ADDON_ADDS and (int(out.get(what) or 0) or what in from_none):
                out[what] = int(out.get(what) or 0) + int(n) * int(addon.get("quantity") or 1)
    return out


def plan_limits(site):
    """What the club's plan lets it have (PLAN_LIMITS keys), with its
    add-ons. No plan: no limits (clubs from before plans, free set-ups)."""
    stored = (site or {}).get("plan") or {}
    limits = stored.get("limits") if isinstance(stored, dict) else None
    return with_addons({**PLAN_LIMITS, **(limits or {})}, site)


def shown_plan(site):
    """The club's plan as its screens read it: the limits with its add-ons
    (planAllows in buying.js). None: no plan."""
    plan = (site or {}).get("plan")
    return {**plan, "limits": plan_limits(site)} if isinstance(plan, dict) else plan


PLAN_FEATURES = {"site_builder": "a website (Web Builder)", "store": "the Store", "albums": "Photo Albums"}
CHANGE_PLAN = "Its Club Manager can move it to another plan in My Clubs."


def plan_has(site, feature):
    """Raises Forbidden when the club's plan doesn't include `feature`
    (PLAN_FEATURES)."""
    if not plan_limits(site)[feature]:
        raise Forbidden(f"{site.get('name') or 'This club'}'s plan doesn't include {PLAN_FEATURES[feature]}. {CHANGE_PLAN}")


def _club_player_ids(sid):
    # Deleting a player can leave a stale link on the family.
    return {p["player_id"] for p in query_all(db.players, sid, ProjectionExpression="player_id", ConsistentRead=True)}


def _counts_for_plan(family, today, players):
    return family_open(family, today) and not players.isdisjoint(family_players(family))


def _family_count(sid, today, players):
    if not players:
        return 0
    families = query_all(db.families, sid, ConsistentRead=True,
                         ProjectionExpression="approval, sign_in, access_until, player_ids, #kids",
                         ExpressionAttributeNames={"#kids": "children"})
    return sum(_counts_for_plan(f, today, players) for f in families)


GB = 1024 ** 3


def album_bytes(site_id, s3):
    """How much the club's photo albums take: website albums (sites bucket,
    uploads/<site>/albums/: originals, previews, converted videos) and team
    albums (files bucket, files/<site>/teams/<team>/albums/). Listed, not
    counted as uploads happen, so it can't drift."""
    pages = s3.get_paginator("list_objects_v2")
    total = sum(o.get("Size", 0) for page in pages.paginate(Bucket=SITES_BUCKET, Prefix=f"uploads/{site_id}/albums/")
                for o in page.get("Contents", []))
    return total + sum(o.get("Size", 0) for page in pages.paginate(Bucket=FILES_BUCKET, Prefix=f"files/{site_id}/teams/")
                       for o in page.get("Contents", []) if "/albums/" in o["Key"])


def space_text(size):
    """Bytes as people read them: MB under 1 GB, else GB ("7.3 MB", "1.2 GB")."""
    return f"{size / GB:,.1f} GB" if size >= GB else f"{size / 1024 ** 2:,.1f} MB"


UUID_LEN = 36  # an upload's name starts with its uuid: <uuid>.<ext>, .preview.jpg, -web.mp4, -still.<n>.jpg


def _listed(s3, bucket, prefix):
    pages = s3.get_paginator("list_objects_v2")
    return [o for page in pages.paginate(Bucket=bucket, Prefix=prefix) for o in page.get("Contents", [])]


def album_catalog(site_id, s3):
    """The club's album space, album by album: [{kind website|team,
    album_id, title, team, files, bytes}] (biggest first), plus `loose`
    (files under albums/ no album names: removed photos, uploads never
    saved) and `total`. A website album's files are its photos' originals,
    previews, converted videos and stills, matched by the upload's uuid; a
    file in two albums counts in the first. Team albums' are in their own
    folder."""
    albums, owner = {}, {}
    for album in query_all(db.albums, site_id):
        row = albums[("website", album["album_id"])] = {"kind": "website", "album_id": album["album_id"], "title": album.get("title", ""),
                                                        "team": "", "files": 0, "bytes": 0}
        for photo in album.get("photos") or []:
            for url in (photo.get("src"), photo.get("preview")) if isinstance(photo, dict) else ():
                if isinstance(url, str) and f"/uploads/{site_id}/albums/" in url:
                    owner.setdefault(url.rsplit("/", 1)[-1][:UUID_LEN], row)
    loose = {"files": 0, "bytes": 0}
    for o in _listed(s3, SITES_BUCKET, f"uploads/{site_id}/albums/"):
        row = owner.get(o["Key"].rsplit("/", 1)[-1][:UUID_LEN], loose)
        row["files"] += 1
        row["bytes"] += o.get("Size", 0)
    teams = {t["team_id"]: t.get("name", "") for t in query_all(db.teams, site_id)}
    titles = {r["msg_key"]: r.get("title", "") for r in db.messages.query(
        KeyConditionExpression=Key("site_id").eq(site_id) & Key("msg_key").begins_with("g#")).get("Items", [])}
    for o in _listed(s3, FILES_BUCKET, f"files/{site_id}/teams/"):
        parts = o["Key"].split("/")  # files/<site>/teams/<team>/albums/<album>/<item>
        if len(parts) < 7 or parts[4] != "albums":
            continue
        team_id, album_id = parts[3], parts[5]
        row = albums.setdefault(("team", album_id), {"kind": "team", "album_id": album_id, "team": teams.get(team_id, "A removed team"),
                                                     "title": titles.get(f"g#{team_id}#{album_id}", "A removed album"), "files": 0, "bytes": 0})
        row["files"] += 1
        row["bytes"] += o.get("Size", 0)
    rows = sorted(albums.values(), key=lambda r: (-r["bytes"], r["title"].lower()))
    return {"albums": rows, "loose": loose, "total": sum(r["bytes"] for r in rows) + loose["bytes"]}


def album_space(site, s3):
    """{used_bytes, limit_bytes (0 = no limit)} for the club's albums."""
    limit = int(plan_limits(site)["storage_gb"] or 0) * GB
    return {"used_bytes": album_bytes(site["site_id"], s3), "limit_bytes": limit}


def album_space_full(site, s3):
    """Why an album upload is refused (the plan's album space is used up),
    or "". Checked when an upload starts; one file may go a little over."""
    if not int(plan_limits(site)["storage_gb"] or 0):
        return ""
    space = album_space(site, s3)
    if space["used_bytes"] < space["limit_bytes"]:
        return ""
    return (f"{site.get('name') or 'This club'}'s plan has {space['limit_bytes'] // GB:,} GB for photo albums (website and team albums), "
            f"and {space['used_bytes'] / GB:,.1f} GB is used. Delete photos or videos you don't need, or ask its Club Manager "
            "to move it to a bigger plan in My Clubs.")


OVER_LABELS = {"families": "families", "storage_gb": "GB of album photos and videos"}


def needs_storage(*limits):
    """Whether any of these plans' limits caps album space (worth listing S3)."""
    return any(lim.get("albums", True) and int(lim.get("storage_gb") or 0) for lim in limits)


def plan_usage(site, s3=None):
    """Family count and, when requested, album storage usage."""
    sid = site["site_id"]
    usage = {"families": _family_count(sid, club_today(site), _club_player_ids(sid))}
    if s3 is not None:
        usage["storage_bytes"] = album_bytes(sid, s3)
        usage["storage_gb"] = round(usage["storage_bytes"] / GB, 2)
    return usage


def over_plan(limits, usage):
    """Where the club is over `limits` (a plan's): [{what, label, used,
    limit}]. Only counts block a smaller plan; a feature it leaves out just
    stops (deleting still works)."""
    out = []
    for what in OVER_LABELS:
        limit = int(limits.get(what) or 0)
        if what == "storage_gb" and not limits.get("albums", True):
            continue  # no albums at all: nothing to fit
        if limit and what in usage and usage[what] > limit:
            out.append({"what": what, "label": OVER_LABELS[what], "used": usage[what], "limit": limit})
    return out


def usage_levels(limits, usage):
    """Each counted limit and how much of it the club uses: [{what, label,
    used, limit, level}], level "" (fine or no limit), "near" (USAGE_NEAR of
    it or more) or "full" (all of it). My Clubs and Home's Needs you."""
    out = []
    for what in OVER_LABELS:
        if what not in usage or (what == "storage_gb" and not limits.get("albums", True)):
            continue
        limit, used = int(limits.get(what) or 0), usage[what]
        level = "" if not limit else "full" if used >= limit else "near" if used >= limit * USAGE_NEAR else ""
        row = {"what": what, "label": OVER_LABELS[what], "used": used, "limit": limit, "level": level}
        if what == "storage_gb" and "storage_bytes" in usage:
            row["bytes"] = usage["storage_bytes"]  # under 1 GB the page says MB
        out.append(row)
    return out


def over_text(name, over):
    """"Too big for Basic: 40 families (it allows 25), …"."""
    parts = [f"{o['used']:,} {o['label']} (it allows {o['limit']:,})" for o in over]
    return f"The club has more than the {name} plan allows: {'; '.join(parts)}."


def club_stopped(site):
    """Stopped for not renewing: past the grace period."""
    return bool(site) and subscription_state(site)[0] in ("stopped", "delete")


def _stopped(site_id):
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    return club_stopped(site)


def staff_member(site_id, email):
    """The caller's Staff row in the club, or None: not on the staff, or
    their access is disabled (Edit Access), which counts as not on it, or
    the club is stopped for not renewing (its Club Managers renew from My
    Clubs, which doesn't go through here)."""
    member = db.staff.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    # A row with no role we know (an old Scorekeeper-only one: not staff
    # since 2026-12-27) isn't staff either.
    if member and (member.get("disabled") is True or not staff_roles(member) or _stopped(site_id)):
        return None
    return member


def access_blocked(site_id, email):
    """Whether an admin disabled this email's access to the club (Edit
    Access), or the club is stopped for not renewing. Checked before
    granting any family role."""
    return bool(db.access_blocks.get_item(Key={"site_id": site_id, "email": email}).get("Item")) \
        or _stopped(site_id)


# Families: the parent and `can_sign_in` contacts sign in as Parents of the
# children (`player_ids`, one row per team) while `sign_in` isn't "off" and
# `access_until` hasn't passed in the club's time zone. The Family index
# finds them by email; the Families row is always re-checked.
def lower(value):
    """Trimmed, lowercase text (emails)."""
    return str(value or "").strip().lower()


def club_today(site):
    """Today's date (ISO) in the club's time zone."""
    return datetime.now(timezone.utc).astimezone(ZoneInfo(club_timezone(site))).date().isoformat()


def store_for_sale(site, today):
    """The store's items on sale: switched on, and between their start and
    end dates (both days included; either may be empty). Mirrors `_store` in
    renderer.py and `forSale` in home.js. None when the club's plan has no
    Store."""
    if not plan_limits(site)["store"]:
        return []
    return [i for i in (site.get("info") or {}).get("store") or []
            if i.get("on") == "on" and (i.get("start_date") or "") <= today <= (i.get("end_date") or "9999")]


def family_sign_in_emails(family):
    emails = {lower((family.get("parent") or {}).get("email"))}
    emails |= {lower(c.get("email")) for c in family.get("contacts") or [] if c.get("can_sign_in") is True}
    return emails - {""}


def clean_relationship(value, before=""):
    """The pick-list value for `value` (any case), "" for none, or the old
    free text unchanged when it isn't being changed. ValueError otherwise."""
    text = str(value or "").strip()
    if not text:
        return ""
    for choice in RELATIONSHIPS:
        if text.lower() == choice.lower():
            return choice
    if text == str(before or "").strip():
        return text  # free text from before the pick list, kept until changed
    raise ValueError("Pick the relationship from the list.")


def spouse_count(contacts):
    return sum(1 for c in contacts or [] if lower(c.get("relationship")) == "spouse")


def family_head(family, email):
    """The family's original parent (the one it was made for)."""
    return lower((family.get("parent") or {}).get("email")) == lower(email)


def sees_statement(family, email):
    """The original parent, or a sign-in contact who is a Spouse, Mother or
    Father: the family's statement, paying online, bill codes."""
    if family_head(family, email):
        return True
    return any(lower(c.get("email")) == lower(email) and c.get("can_sign_in") is True
               and str(c.get("relationship") or "").strip().title() in STATEMENT_RELATIONSHIPS
               for c in family.get("contacts") or [])


def sees_files(family, email):
    """Family and player files: the original parent only (alternate contacts
    don't see, download or add them)."""
    return family_head(family, email)


def family_signs_in(family, today):
    """Sign-in on and not past its end date (ISO `today`), approved or not."""
    until = family.get("access_until") or ""
    return family.get("sign_in") != "off" and (not until or until >= today)


def family_pending(family):
    """A family that joined online and the club hasn't approved yet: it may
    only register (and pay for it), nothing else (no messages, sign-ups,
    schedules, files, My Family, Team Parent)."""
    return family.get("approval") == "pending"


def family_open(family, today):
    """Whether the family has its parent roles today: signing in and
    approved. Every family-role check goes through this (or
    caller_families), so a pending family is shut out everywhere but
    Registration."""
    return family_signs_in(family, today) and not family_pending(family)


def family_players(family):
    """The player rows a family's children are. Families saved before
    children became player links have `children` [{player_ids}] instead
    (the next save converts them)."""
    if "player_ids" in family:
        return list(family.get("player_ids") or [])
    return [pid for c in family.get("children") or [] for pid in c.get("player_ids") or []]


def family_player_ids(families):
    return {pid for f in families for pid in family_players(f)}


def caller_families(site, email, pending=False):
    """The club's families this email may sign in for right now; none if an
    admin disabled their access (Edit Access). `pending`: also families
    waiting for approval (Registration and its checkout only)."""
    site_id = site["site_id"]
    if access_blocked(site_id, email):
        return []
    today = club_today(site)
    found = []
    for link in db.family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") != site_id or link.get("kind") != "family":
            continue
        family = db.families.get_item(Key={"site_id": site_id, "family_id": link.get("ref_id")}).get("Item")
        if family and email in family_sign_in_emails(family) and (
                family_open(family, today) or (pending and family_pending(family) and family_signs_in(family, today))):
            found.append(family)
    return found


def age(birth_date, today):
    try:
        born = datetime.strptime(str(birth_date), "%Y-%m-%d").date()
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def player_may_sign_in(player, today):
    """A player signs in with their own email at 13 or older, or younger once
    a parent approves (`sign_in_allowed`). No birth date counts as younger.
    `today` is a date."""
    years = age(player.get("birth_date") or "", today)
    return (years is not None and years >= SIGN_IN_AGE) or player.get("sign_in_allowed") is True


def sponsor_levels(site):
    """The club's levels with details, each with its `level_id` (levels
    saved before ids go by their name). Two may share a name: the same level
    for different dates."""
    levels = site.get("sponsor_levels")
    rows = [lv for lv in levels if isinstance(lv, dict) and lv.get("name")] if isinstance(levels, list) else []
    return [dict(lv, level_id=lv.get("level_id") or lv["name"]) for lv in rows]


def sponsor_level(levels, sponsor):
    """A sponsor's level among sponsor_levels(), or None: by its `level_id`,
    or by name for sponsors saved before ids."""
    wanted = sponsor.get("level_id")
    if wanted:
        return next((lv for lv in levels if lv["level_id"] == wanted), None)
    tier = sponsor.get("tier")
    return next((lv for lv in levels if lv["level_id"] == tier), None) or next((lv for lv in levels if lv["name"] == tier), None)


def buyable_levels(site, today):
    """Levels someone can buy online (a Sponsor, decided 2026-12-26): with a
    price, and not ended on `today` (ones still to start are bought ahead),
    as the Sponsor packages block offers them."""
    return [lv for lv in sponsor_levels(site)
            if isinstance(lv.get("price_cents"), (int, Decimal)) and int(lv["price_cents"]) > 0
            and not (valid_date(str(lv.get("end_date") or "")) and str(lv["end_date"]) < today)]


def shown_sponsors(sponsors):
    """Sponsors the website may show: not one bought online still waiting
    for an admin to approve it (`approval` "pending")."""
    return [s for s in sponsors if s.get("approval") != "pending"]


def with_level_dates(site, sponsors):
    """Sponsors with the dates they show on the website: their level's.
    Dates of a sponsor's own, from before levels had them all, can only
    shorten that (the later start, the earlier end), so one that had ended
    stays ended."""
    levels = sponsor_levels(site)
    rows = []
    for s in sponsors:
        level = sponsor_level(levels, s) or {}
        starts = [d for d in (level.get("start_date"), s.get("start_date")) if d]
        ends = [d for d in (level.get("end_date"), s.get("end_date")) if d]
        rows.append(dict(s, start_date=max(starts, default=""), end_date=min(ends, default="")))
    return rows


_DIVISION_AGE_RES = [re.compile(p, re.IGNORECASE | re.ASCII) for p in (
    r"\b(\d{1,2})[ -]?u\b",
    r"\bu[ -]?(\d{1,2})\b",
    r"\bunder[ -]?(\d{1,2})\b",
    r"\b(\d{1,2}) ?(?:&|and) ?under\b",
)]


def division_age(division):
    """The age a division names ("14U" -> 14), or None."""
    text = str(division or "")
    for pattern in _DIVISION_AGE_RES:
        match = pattern.search(text)
        if match:
            return int(match.group(1))
    return None


def players_group_allowed(team):
    """Whether a team may have the Players + Coaches group at all."""
    age = division_age((team or {}).get("division"))
    return age is None or age >= PLAYERS_GROUP_MIN_AGE


def own_upload(site_id, url, email, sub=""):
    """A photo this person uploaded: one of this club's uploads they made
    (the Uploads catalog), or, from before per-club uploads, their own
    folder."""
    origin = os.environ["SITES_ORIGIN"]
    name = r"[0-9a-f-]{36}\.(jpg|png|webp|gif)"
    club = f"{origin}/uploads/{site_id}/"
    if url.startswith(club) and re.fullmatch(r"([a-z]+/)?" + name, url[len(club):]):
        row = db.uploads.get_item(Key={"site_id": site_id, "upload_key": url[len(origin) + 1:]}).get("Item")
        return bool(row) and row.get("uploader") == email
    legacy = f"{origin}/uploads/{sub}/"
    return bool(sub) and url.startswith(legacy) and bool(re.fullmatch(name, url[len(legacy):]))


def team_parent_ids(site_id, email, player_ids):
    """Resolve the optional team flag only for an active parent's linked children."""
    if not player_ids:
        return set()
    assigned = {t["team_id"] for t in query_all(db.teams, site_id)
                if email in (t.get("team_parent_emails") or [])}
    if not assigned:
        return set()
    players = db.players
    return assigned & {
        (players.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item") or {}).get("team_id")
        for pid in player_ids
    }


def guardian_extras(value, existing=None):
    """{prefers, emergency} from a body (keys it leaves out keep `existing`)."""
    out = {k: (existing or {}).get(k) for k in ("prefers", "emergency") if k in (existing or {})}
    if "prefers" in value:
        out["prefers"] = value["prefers"] if value["prefers"] in PREFERS else ""
    if "emergency" in value:
        out["emergency"] = value["emergency"] is True
    return out


def family_guardians(families, player_id, notify_only=False, visible_only=False):
    """A player's parents and contacts from the families linking them, in
    the shape players' `guardians` had: {name, relationship, phone, email}.
    `notify_only` leaves out contacts not marked to be notified."""
    out = []
    for f in families:
        if player_id not in family_players(f):
            continue
        people = [f.get("parent") or {}] + [c for c in f.get("contacts") or [] if not notify_only or c.get("notify") is True]
        for person in people:
            if visible_only and person.get("hide_contact"):
                continue
            entry = {k: str(person.get(k) or "") for k in ("name", "relationship", "phone", "email")}
            entry["email"] = person.get("contact_email") or entry["email"]
            if person.get("prefers") in PREFERS:
                entry["prefers"] = person["prefers"]
            if person.get("emergency") is True:
                entry["emergency"] = True
            if any(entry.values()):
                out.append(entry)
    return out


def club_for_role(event, site_id, allowed=()):
    """(site, error_response): the club if the caller holds one of `allowed`
    (admins and Club Managers always do). Not on the staff = 404."""
    email = caller_email(event)
    if not email:
        return None, json_response(401, {"error": "unauthorized"})
    member = staff_member(site_id, email)
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, json_response(404, {"error": "not found"})
    if not staff_roles(member) & (RUNS_CLUB | set(allowed)):
        return None, json_response(403, {"error": "Your role in this club can't do that."})
    return site, None


def keep_preview(row, field):
    """`<field>_preview` (the editor's 800px JPEG of an uploaded photo,
    `<name>.preview.jpg` beside `<name>.<ext>`) stays only while it belongs
    to the current photo: a new photo without one clears it."""
    photo, preview = str(row.get(field) or ""), str(row.get(f"{field}_preview") or "")
    stem = photo.rsplit(".", 1)[0] if "." in photo.rsplit("/", 1)[-1] else ""
    row[f"{field}_preview"] = preview if stem and preview == f"{stem}.preview.jpg" else ""


MAX_TAGS, TAG_LIMIT = 6, 30


def clean_tags(value):
    """The labels on a game, event, story or album, each once whatever its
    case: (tags, error)."""
    if not isinstance(value or [], list):
        return None, "Invalid labels."
    cleaned = []
    for tag in value or []:
        tag = str(tag).strip()[:TAG_LIMIT]
        if tag and tag.lower() not in {t.lower() for t in cleaned}:
            cleaned.append(tag)
    if len(cleaned) > MAX_TAGS:
        return None, f"Up to {MAX_TAGS} labels."
    return cleaned, None


def query_all(table, site_id, **extra):
    """Every row of one club in a table, through every page of results."""
    return _query_pages(table, KeyConditionExpression=Key("site_id").eq(site_id), **extra)


def player_files(table, player_id):
    return owner_files(table, "player_id", player_id)


def owner_files(table, field, owner_id):
    """A player's or family's files (or log rows): field is player_id or
    family_id, each with its own index (by_player, by_family)."""
    index = {"player_id": "by_player", "family_id": "by_family"}[field]
    return _query_pages(table, IndexName=index, KeyConditionExpression=Key(field).eq(owner_id))


def _query_pages(table, **kwargs):
    items = []
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def refresh_site(site_id):
    """Async invoke of the publish Lambda, which republishes only if the
    site's content changed. A failure doesn't fail the save (the hourly
    check catches up)."""
    try:
        _lambda_client().invoke(
            FunctionName=os.environ["PUBLISH_FUNCTION_NAME"], InvocationType="Event", Payload=json.dumps({"site_id": site_id})
        )
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


class ClubBusy(Exception):
    pass


@contextmanager
def club_lock(table, site_id, field):
    """Lease exceeds the longest writer's 60s Lambda timeout. A killed
    invocation can't block future edits forever or release a later lease."""
    key = {"site_id": site_id}
    owner = uuid.uuid4().hex
    token = field + "_owner"
    now = int(time.time())
    try:
        table.update_item(
            Key=key, UpdateExpression=f"SET {field} = :expiry, {token} = :owner",
            ConditionExpression=f"attribute_exists(site_id) AND (attribute_not_exists({field}) OR {field} < :now)",
            ExpressionAttributeValues={":expiry": now + 90, ":now": now, ":owner": owner},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise ClubBusy from exc
        raise
    try:
        yield
    finally:
        try:
            table.update_item(Key=key, UpdateExpression=f"REMOVE {field}, {token}",
                              ConditionExpression=f"{token} = :owner", ExpressionAttributeValues={":owner": owner})
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


def apply_roster(player, body):
    """Shared validation for admin and parent edits. Preserve jersey zeroes."""
    for field, size, message in (
        ("number", 3, "Jersey numbers are up to three digits."),
        ("grade", 2, "Grade is a number (e.g. 8)."),
        ("weight", 3, "Weight is a number of pounds (e.g. 150)."),
    ):
        if field in body:
            value = str(body[field] if body[field] is not None else "").strip()
            if value and not re.fullmatch(rf"[0-9]{{1,{size}}}", value):
                return message
            player[field] = value
    for field, limit in (("position", 30), ("height", 12)):
        if field in body:
            player[field] = str(body.get(field) or "").strip()[:limit]
    return None


def activity(site_id, field, owner, actor, action):
    now = datetime.now(timezone.utc)
    return {"site_id": site_id, field: owner, "log_id": f"{now.isoformat(timespec='microseconds')}#{uuid.uuid4()}",
            "at": int(now.timestamp() * 1000), "email": actor, "action": action}


def save_player(dynamodb, player, before, after, *, actor, original=None, delete=False):
    """Commit the player and all changed Family links in one transaction.
    The resource client serializes native DynamoDB values, including maps."""
    actions = _linked_actions("PLAYERS_TABLE_NAME", "player_id", player, before, after, delete, actor, original)
    return _commit_links(dynamodb, actions, "Could not save the player. Reload and try again.")


def person_of(player):
    return str(player.get("person_id") or player.get("player_id") or "")


def person_rows(players_table, site_id, person_id):
    """Every Players row of one person."""
    return [p for p in query_all(players_table, site_id) if person_of(p) == person_id]


def player_links(player):
    """The Family index links a player row holds: the player's own email."""
    own = lower(player.get("email"))
    return {"player": {own} if own else set()}


def sync_person(dynamodb, player, actor):
    """After `player` was saved: its person's other rows take its shared
    fields, and the People row is rewritten. Returns the rows changed."""
    site_id = player["site_id"]
    players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
    person_id = person_of(player)
    rows = person_rows(players_table, site_id, person_id)
    changed = []
    for row in rows:
        if row["player_id"] == player["player_id"]:
            continue
        patch = {k: player[k] for k in PERSON_FIELDS if k in player and row.get(k) != player[k]}
        if not patch:
            continue
        updated = {**row, **patch}
        if save_player(dynamodb, updated, player_links(row), player_links(updated), actor=actor, original=row) is None:
            changed.append(updated)
    if os.environ.get("PEOPLE_TABLE_NAME"):
        ids = sorted({r["player_id"] for r in rows} | {player["player_id"]})
        dynamodb.Table(os.environ["PEOPLE_TABLE_NAME"]).put_item(Item={
            "site_id": site_id, "person_id": person_id, "player_ids": ids,
            **{k: player[k] for k in PERSON_FIELDS if k in player},
            "updated_at": now_ms(), "updated_by": actor})
    return changed


@contextmanager
def _family_capacity(family, original, children):
    """Serialize additions to a capped club through the family transaction."""
    linked = set(family_players(family))
    if not linked or family_pending(family) or family.get("sign_in") == "off":
        yield
        return
    sid = family["site_id"]
    site = db.sites.get_item(Key={"site_id": sid}, ConsistentRead=True).get("Item") or {}
    today = club_today(site)
    limit = int(plan_limits(site)["families"] or 0)
    if not limit or not family_open(family, today):
        yield
        return
    if family_open(original, today) and linked.issubset(family_players(original)):
        yield
        return
    try:
        with club_lock(db.sites, sid, "family_limit_lock"):
            players = _club_player_ids(sid)
            # A newly created child won't be visible until this transaction commits.
            has_child = not players.isdisjoint(linked) or any(child["player_id"] in linked for child, *_ in children)
            if has_child and not _counts_for_plan(original, today, players):
                if _family_count(sid, today, players) >= limit:
                    unit = "family" if limit == 1 else "families"
                    raise Forbidden(f"This club has reached its plan limit of {limit:,} active {unit}. Contact the Club Manager.")
            yield
    except ClubBusy:
        raise Conflict("Another family is being saved. Please try again.") from None


def save_family(dynamodb, family, before, after, *, actor, original=None, delete=False, children=(), team_actions=()):
    """Save all edits from one family form, including links and activity, together."""
    actions = _linked_actions("FAMILIES_TABLE_NAME", "family_id", family, before, after, delete, actor, original)
    for player, old, new, prior in children:
        actions.extend(_linked_actions("PLAYERS_TABLE_NAME", "player_id", player, old, new, False, actor, prior))
    actions.extend(team_actions)
    conflict = "Family or team assignments changed. Reload and try again."
    if delete:
        return _commit_links(dynamodb, actions, conflict)
    with _family_capacity(family, original or {}, children):
        return _commit_links(dynamodb, actions, conflict)


def _linked_actions(table_env, id_field, row, before, after, delete, actor, original):
    """Writes `row` (conditional on the revision it was read at) with the
    Family index rows for {kind: emails}: removed emails deleted, current
    ones re-put (so a failed write repairs itself)."""
    site_id, ref_id = row["site_id"], row[id_field]
    key = {"site_id": site_id, id_field: ref_id}
    write = {"TableName": os.environ[table_env]}
    if "family_revision" in row:
        write.update(ConditionExpression="family_revision = :old", ExpressionAttributeValues={":old": row["family_revision"]})
    else:
        write["ConditionExpression"] = (f"attribute_exists({id_field}) AND attribute_not_exists(family_revision)"
                                        if before else f"attribute_not_exists({id_field})")
    if delete:
        write["Key"] = key
    else:
        write["Item"] = {**row, "family_revision": uuid.uuid4().hex}
    actions = [{"Delete" if delete else "Put": write}]
    # Store names of changed fields, never their private values. No data
    # change can commit without its audit entry.
    operation = "deleted" if delete else "updated" if before else "created"
    event = activity(site_id, id_field, ref_id, actor, id_field[:-3] + "_" + operation)
    ignored = {"family_revision", "site_id", id_field, "created_at", "created_by", "updated_at", "updated_by"}
    original = original or {}
    event["fields"] = sorted(k for k in (row.keys() | original.keys()) - ignored if row.get(k) != original.get(k)) if not delete else []
    actions.append({"Put": {"TableName": os.environ["FILE_LOG_TABLE_NAME"], "Item": event}})
    table = os.environ["FAMILY_TABLE_NAME"]
    for kind in before.keys() | after.keys():
        link = f"{site_id}#{kind}#{ref_id}"
        actions.extend({"Delete": {"TableName": table, "Key": {"email": email, "link": link}}}
                       for email in before.get(kind, set()) - after.get(kind, set()))
        for email in after.get(kind, set()):
            item = {"email": email, "link": link, "site_id": site_id, "kind": kind, "ref_id": ref_id}
            actions.append({"Put": {"TableName": table, "Item": item}})
    if not delete:
        row.update(write["Item"])
    return actions


def _commit_links(dynamodb, actions, conflict):
    if len(actions) > 100:
        return json_response(400, {"error": "Too many changes for one save. Save the family and team assignments separately."})
    try:
        dynamodb.meta.client.transact_write_items(TransactItems=actions)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            return json_response(409, {"error": conflict})
        raise


# Programs as the public site shows them (Registration blocks; the sites
# Lambda for the editor's preview, the publish Lambda for pages): open or
# closed (never draft), registration dates resolved from the season, fees
# per division, nothing private (capacity, waivers, questions, donations).
def public_programs(programs, seasons):
    seasons = {s.get("season_id"): s for s in seasons or []}
    out = []
    for p in programs or []:
        if p.get("status") not in ("open", "closed") or p.get("invite_only"):
            continue
        season = seasons.get(p.get("season_id")) or {}
        fees = {k: int(p.get(k) or 0) for k in ("fee_cents", "monthly_cents", "months")}
        out.append({
            "program_id": str(p.get("program_id") or ""),
            "name": str(p.get("name") or ""),
            "summary": str(p.get("summary") or ""),
            "location": str(p.get("location") or ""),
            "schedule": str(p.get("schedule") or ""),
            "season": str(season.get("name") or ""),
            "status": p["status"],
            "opens": str(p.get("registration_opens") or season.get("registration_opens") or ""),
            "closes": str(p.get("registration_closes") or season.get("registration_closes") or ""),
            **fees,
            "divisions": [{"name": str(d.get("name") or ""), "schedule": str(d.get("schedule") or ""),
                           "fee_cents": int(d["fee_cents"]) if "fee_cents" in d else fees["fee_cents"],
                           "monthly_cents": int(d["monthly_cents"]) if "monthly_cents" in d else fees["monthly_cents"]}
                          for d in p.get("divisions") or []],
        })
    return sorted(out, key=lambda p: (p["opens"], p["name"].lower(), p["program_id"]))


# Billing (billing and tasks Lambdas).
def payment_terms(site):
    """The club's payment terms (Billing; site.billing_settings): monthly
    fees are due on `due_day` and must be received by `received_day` (0 = no
    date set, so never overdue); a registration fee is due when the child is
    accepted and must be received within `fee_days` (0 = no date set)."""
    s = (site or {}).get("billing_settings") or {}
    return {"due_day": int(s.get("due_day") or 1), "received_day": int(s.get("received_day") or 0), "fee_days": int(s.get("fee_days") or 0)}


def statement(entries, today):
    """Per-family figures from its live entries: balance, overdue amount,
    and each charge's paid amount and status (paid, partial, due,
    overdue), paying oldest due date first."""
    live = [e for e in entries if not e.get("voided_at")]
    charges = sorted((e for e in live if e.get("kind") == "charge"),
                     key=lambda e: (e.get("due_date") or e.get("date") or "", e.get("created_at", 0)))
    # A refund gives money back: it undoes part of a payment or credit.
    paid_in = sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") in ("payment", "credit")) \
        - sum(int(e.get("amount_cents", 0)) for e in live if e.get("kind") == "refund")
    billed = sum(int(e.get("amount_cents", 0)) for e in charges)
    left, status, overdue = paid_in, {}, 0
    for charge in charges:
        amount = int(charge.get("amount_cents", 0))
        applied = min(amount, left)
        left -= applied
        late = bool(charge.get("due_date")) and charge["due_date"] < today
        state = "paid" if applied == amount else "overdue" if late else "partial" if applied else "due"
        if state == "overdue":
            overdue += amount - applied
        status[charge["entry_id"]] = {"paid_cents": applied, "status": state}
    return {"billed_cents": billed, "received_cents": paid_in, "balance_cents": billed - paid_in, "overdue_cents": overdue,
            "charges": status}


def billed_and_paid_into(entries, registration, today):
    """Whether an accepted registration's fee is on the family's statement
    and other payments have gone toward it (a check, say). The rest is paid
    from Billing: its whole fee again would be too much."""
    mine = [e for e in entries if e.get("family_id") == registration.get("family_id")]
    # Another registration paid ahead, not billed yet: that money is for it.
    billed = {e.get("registration_id") for e in mine if e.get("kind") == "charge" and not e.get("voided_at")}
    mine = [e for e in mine if e.get("kind") == "charge" or not e.get("registration_id") or e["registration_id"] in billed]
    charge = next((e for e in mine if e.get("kind") == "charge" and not e.get("voided_at")
                   and e.get("registration_id") == registration["registration_id"]), None)
    return bool(charge) and statement(mine, today)["charges"][charge["entry_id"]]["paid_cents"] > 0


# Email (test mode). No SES yet: every email goes to one SNS topic
# (EMAIL_TOPIC_ARN, Terraform `email_test_to`) whose only subscriber is the
# test inbox, whoever it was meant for; the body says who that was. Unset =
# logged only. Sending never fails the save that caused it. Moving to SES
# later changes only send_email.
def _sns_client():
    return boto3.client("sns", region_name=os.environ.get("AWS_REGION", "us-west-2"))


def app_link(hash_route=""):
    """A link into the editor, e.g. app_link(f"#/club/{site_id}")."""
    return os.environ.get("APP_ORIGIN", "").rstrip("/") + "/" + hash_route


# Email and text rules (docs/architecture.md, Email and texts):
# - ContactPrefs (`site_id` + address) holds each address's choices: email
#   `email_opt_out` (announcements and other optional emails: on unless
#   turned off) and `email_chat` (team conversations: off unless turned on);
#   text `sms_opt_in` with its `sms_consent` record, then `sms_updates`
#   (announcements: on once agreed, unless turned off) and `sms_chat`.
#   Reminders: `remind_game`, `remind_practice`, `remind_event` ("" off,
#   day, hours or both), sent by `email_remind` and/or `sms_remind`. Rows under site_id "*" are platform-wide: an
#   email address that bounced or complained (`email_suppressed`), a phone
#   that texted STOP (`sms_stopped`; one shared number, so every club).
# - Account emails (invites, registrations, receipts) always send, except
#   to suppressed addresses. Optional emails (`optional=True`) skip opted-out
#   addresses and carry an unsubscribe link that works without signing in.
# - Texts need recorded consent, never go to a STOP-ed phone, and always
#   name the club and say how to stop. Late or early (before 8am, from 9pm
#   club time) they still go, with a warning (sms_quiet_warning) for the
#   sender, who can schedule them instead.


def normalize_phone(value):
    """A US phone in E.164 (+15551234567), else ""."""
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 10:
        digits = "1" + digits
    return "+" + digits if len(digits) == 11 and digits.startswith("1") else ""


def contact_pref(site_id, address):
    table = os.environ.get("CONTACT_PREFS_TABLE_NAME")
    if not table or not address:
        return {}
    return db.contact_prefs.get_item(Key={"site_id": site_id, "address": address}).get("Item") or {}


@functools.cache
def _token_secret():
    name = os.environ.get("EMAIL_TOKEN_SECRET_PARAM")
    if not name:
        return b""
    ssm = boto3.client("ssm", region_name=os.environ.get("AWS_REGION", "us-west-2"))
    return ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"].encode()


def email_token(site_id, email):
    """An unsubscribe token for one address at one club (no expiry: CAN-SPAM
    links must keep working)."""
    payload = f"{site_id}|{email.lower()}"
    sig = hmac.new(_token_secret(), payload.encode(), hashlib.sha256).hexdigest()[:32]
    return base64.urlsafe_b64encode(f"{payload}|{sig}".encode()).decode().rstrip("=")


def read_email_token(token):
    """(site_id, email) from a valid token, else None."""
    try:
        raw = base64.urlsafe_b64decode(str(token) + "=" * (-len(str(token)) % 4)).decode()
        site_id, email, sig = raw.rsplit("|", 2)
    except (ValueError, UnicodeDecodeError):
        return None
    good = hmac.new(_token_secret(), f"{site_id}|{email}".encode(), hashlib.sha256).hexdigest()[:32]
    return (site_id, email) if _token_secret() and hmac.compare_digest(sig, good) else None


def _footer(site):
    if not site:
        return ""
    info = site.get("info") or {}
    address = str(info.get("mailing_address") or info.get("street_address") or "").strip()
    lines = [f"Sent by {site.get('name') or 'your club'} through Team Manager."]
    if address:
        lines.append(" ".join(address.split()))
    return "\n\n--\n" + "\n".join(lines)


def _publish(subject, message):
    topic = os.environ.get("EMAIL_TOPIC_ARN", "")
    if not topic:
        print(json.dumps({"email": subject}))
        return False
    try:
        _sns_client().publish(TopicArn=topic, Subject=subject, Message=message)
        return True
    except Exception as e:  # noqa: BLE001 - an email never fails the save
        print(json.dumps({"email_failed": subject, "error": repr(e)}))
        return False


def send_email(to, subject, body, *, site=None, optional=False, kind="updates", about=None):
    """Sends an email to the addresses in `to` (in test mode: the test
    inbox). `optional`: not about the person's own account, so opted-out
    addresses are skipped and each copy carries an unsubscribe link; `kind`
    "chat" (conversations) and "remind" (reminders) go only to
    addresses that asked for them.
    `about` {site_id, club, purchase_id}: what it's about, for Platform ›
    Log when `site` isn't given (a purchase's emails carry no club footer).
    Returns how many addresses it went to."""
    recipients = sorted({str(e).strip().lower() for e in (to or []) if str(e or "").strip()})
    site_id = (site or {}).get("site_id")
    recipients = [r for r in recipients if not contact_pref(PLATFORM, r).get("email_suppressed")]
    if optional:
        wants = (lambda p: not p.get("email_opt_out")) if kind == "updates" else (lambda p: p.get(f"email_{kind}") is True)
        recipients = [r for r in recipients if site_id and wants(contact_pref(site_id, r))]
    if not recipients:
        return 0
    # SNS subjects: printable ASCII, no newlines, up to 100 characters.
    clean = re.sub(r"[^\x20-\x7e]", "", " ".join(str(subject).split()))[:100] or "Team Manager"
    text = body.strip() + _footer(site)
    _log_email(clean, recipients, site or about, optional, (about or {}).get("purchase_id", ""))
    if not optional:
        _publish(clean, f"[Test mode] Meant for: {', '.join(recipients)}\n\n{text}\n")
        return len(recipients)
    # Each recipient's copy carries their own unsubscribe link. Test mode
    # sends one email listing them all (a club-wide send stays one email).
    links = "\n".join(f"  {r}: {app_link(f'#/unsubscribe/{email_token(site_id, r)}')}" for r in recipients[:50])
    more = f"\n  …and {len(recipients) - 50} more" if len(recipients) > 50 else ""
    _publish(clean, f"[Test mode] Meant for {len(recipients)}: {', '.join(recipients[:50])}{more.strip() and ' …'}\n\n{text}\n\n"
                    f"Don't want these emails? Unsubscribe (each recipient's copy has their own link):\n{links}{more}\n")
    return len(recipients)


def sms_allowed(site, phone, now=None):
    """Why a text to `phone` can't go now, or "" if it can."""
    phone = normalize_phone(phone)
    if not phone:
        return "no valid US mobile number"
    if contact_pref(PLATFORM, phone).get("sms_stopped"):
        return "replied STOP"
    if not contact_pref(site["site_id"], phone).get("sms_opt_in"):
        return "hasn't agreed to texts"
    return ""


def sms_quiet_warning(site, when=None):
    """A warning if a text sent at `when` (default now) lands before 8am or
    from 9pm in the club's time zone, else "". Never blocks sending."""
    local = (when or datetime.now(timezone.utc)).astimezone(ZoneInfo(club_timezone(site)))
    if SMS_HOURS[0] <= local.hour < SMS_HOURS[1]:
        return ""
    return (f"It's {local.strftime('%-I:%M %p')} in the club's time zone. Texts now may wake people up; "
            "consider scheduling it for the morning.")


def sms_wanted(site, phone, kind):
    """Whether a phone that agreed to texts wants this kind of them."""
    pref = contact_pref(site["site_id"], normalize_phone(phone))
    return pref.get("sms_updates") is not False if kind == "updates" else pref.get(f"sms_{kind}") is True


def send_sms_bulk(site, phones, body, kind="updates"):
    """Texts every allowed phone that wants this `kind` (test mode: one
    email to the test inbox listing them). Returns (sent phones,
    {reason: count} skipped)."""
    sent, skipped = [], {}
    for phone in sorted({normalize_phone(p) or str(p) for p in phones if p}):
        why = sms_allowed(site, phone) or ("" if sms_wanted(site, phone, kind) else "chose not to get these by text")
        if why:
            skipped[why] = skipped.get(why, 0) + 1
        else:
            sent.append(phone)
    if sent:
        club = site.get("name") or "Your club"
        text = f"{club}: {' '.join(str(body).split())} Reply STOP to opt out, HELP for help."
        _publish(f"[SMS test] {len(sent)} phone(s)", f"[Test mode text] Meant for {len(sent)}: {', '.join(sent)}\n\n{text}\n")
    return sent, skipped


def send_sms(site, phone, body, now=None):
    """Sends a text if the rules allow (no provider yet: test mode sends it
    to the test email inbox). Returns "" if sent, else why not."""
    why = sms_allowed(site, phone, now)
    if why:
        print(json.dumps({"sms_skipped": why}))
        return why
    club = site.get("name") or "Your club"
    text = f"{club}: {' '.join(str(body).split())} Reply STOP to opt out, HELP for help."
    _publish(f"[SMS test] {normalize_phone(phone)}", f"[Test mode text] Meant for: {normalize_phone(phone)}\n\n{text}\n")
    return ""


def platform_admins():
    """Platform operators (Terraform `platform_admins`, env
    PLATFORM_ADMINS): approve new clubs and take sites down. None = new
    clubs need no approval."""
    return {e.strip().lower() for e in os.environ.get("PLATFORM_ADMINS", "").split(",") if e.strip()}


def publish_blocked(site):
    """Why a club can't publish now, or "": waiting for platform approval
    or taken down."""
    if site.get("takedown"):
        return "This site was taken down by Team Manager. Contact support."
    if site.get("approval") == "pending":
        return "Your club is waiting for approval. You can build it now and publish once it's approved."
    return ""


def log_roles(site_id, email, before, after, actor, how="", access=""):
    """One change to someone's roles in a club (or their access turned off
    or on), for My Clubs' Admins history (sites/manager.py): an AuditLog row
    in the club's ROLE_LOG partition, apart from Activity's. Best effort,
    like the audit log; archived and deleted with the club."""
    before, after = sorted(set(before or ())), sorted(set(after or ()))
    if (before == after and not access) or not os.environ.get("AUDIT_TABLE_NAME"):
        return
    now = datetime.now(timezone.utc)
    try:
        db.audit.put_item(Item={
            "site_id": site_id + ROLE_LOG, "log_id": f"{now.isoformat(timespec='milliseconds')}#{uuid.uuid4().hex[:8]}",
            "at": int(now.timestamp() * 1000), "actor": actor or "", "email": email, "before": before, "after": after,
            "how": how, **({"access": access} if access else {})})
    except Exception as e:  # noqa: BLE001 - never fails the change itself
        print(f"role log failed for {site_id}: {e!r}")


def same_name(typed, name):
    """A name typed to confirm something: spaces and capitals don't matter."""
    said = " ".join(str(typed or "").split()).lower()
    return bool(said) and said == " ".join(str(name or "").split()).lower()


def log_platform(site_id, actor, action, reason="", changes=(), club="", **about):
    """What a Platform Admin did to a club: an AuditLog row in its
    PLATFORM_LOG partition, with `changes` [{what, before, after}], and the
    same line in Platform › Log (log_platform_wide; `club` its name there,
    `about` more for that line: purchase_id, buyer, kind). Unlike the other
    logs it isn't best effort: printed first, so CloudWatch has it even if
    the row can't be written, and a failed write is raised."""
    now = datetime.now(timezone.utc)
    row = {"site_id": site_id + PLATFORM_LOG, "log_id": f"{now.isoformat(timespec='milliseconds')}#{uuid.uuid4().hex[:8]}",
           "at": int(now.timestamp() * 1000), "actor": actor or "", "action": action, "reason": reason, "changes": list(changes)}
    print(json.dumps({"platform_log": row}, default=str))
    if os.environ.get("AUDIT_TABLE_NAME"):
        db.audit.put_item(Item=row)
    log_platform_wide(action, actor, reason, changes, site_id=site_id, club=club, **about)


def log_platform_wide(action, actor="", reason="", changes=(), *, site_id="", club="", **about):
    """A line in Platform › Log (PLATFORM_ALL): a Platform Admin's action, or
    "email" (send_email from the sites Lambda). Printed first, then written;
    a failed write is raised, like log_platform."""
    now = datetime.now(timezone.utc)
    row = {"site_id": PLATFORM_ALL, "log_id": f"{now.isoformat(timespec='milliseconds')}#{uuid.uuid4().hex[:8]}",
           "at": int(now.timestamp() * 1000), "actor": actor or "", "action": action, "reason": reason or "", "changes": list(changes),
           "club_site_id": site_id or "", "club": club or "", **{k: v for k, v in about.items() if v not in (None, "", [], {})}}
    print(json.dumps({"platform_log_wide": row}, default=str))
    if os.environ.get("AUDIT_TABLE_NAME"):
        db.audit.put_item(Item=row)
    return row


def platform_log(before="", limit=PLATFORM_LOG_PAGE):
    """Platform › Log, newest first, a page at a time (`before`: the last
    log_id of the page before). `next`: where the next page starts."""
    kwargs = {"KeyConditionExpression": Key("site_id").eq(PLATFORM_ALL), "ScanIndexForward": False, "Limit": int(limit)}
    if before:
        kwargs["ExclusiveStartKey"] = {"site_id": PLATFORM_ALL, "log_id": str(before)}
    page = db.audit.query(**kwargs)
    rows = [{k: v for k, v in r.items() if k != "site_id"} for r in page.get("Items", [])]
    return {"log": rows, "next": (page.get("LastEvaluatedKey") or {}).get("log_id", "")}


# Who the running Lambda acts for, so each email it sends can say (Api sets
# it each time it's called): the caller's email, or the scheduled job's name.
# Only an Api made with platform_emails=True (the sites Lambda) logs emails.
_EMAILS = {"on": False, "actor": "", "job": ""}


def _log_email(subject, recipients, site, optional, purchase_id=""):
    if not _EMAILS["on"]:
        return
    site = site or {}
    try:
        log_platform_wide("email", _EMAILS["actor"], site_id=site.get("site_id", ""), club=site.get("name") or site.get("club", ""),
                          subject=subject, to=recipients[:50], count=len(recipients), job=_EMAILS["job"], optional=bool(optional),
                          purchase_id=purchase_id)
    except Exception as e:  # sending never fails the save; the line is printed
        print(json.dumps({"platform_log_email_failed": str(e)}))


def club_staff_emails(site_id, roles):
    """Enabled staff of the club holding any of `roles`."""
    return [m["email"] for m in query_all(db.staff, site_id)
            if not m.get("disabled") and staff_roles(m) & set(roles)]


# Audit log (docs/architecture.md, Audit log): every successful change
# through the API (POST/PUT/DELETE with a club in the path) gets a row: who,
# when, which Lambda and route, the ids in the path, and the names of the
# fields sent, never their values. One decorator on each handler, so a new
# route is covered without remembering to log it. Written after the change
# (best effort: a failed log write is printed, not raised).
#
# Something that didn't go through but matters (a declined card, a second try
# at paying the same thing) is logged when the handler's response has `audit`:
# {outcome, reason, ...}, kept on the row. It never reaches the caller.

def _logged(event, response, module):
    """Writes the response's audit line (if any), then returns it."""
    note = response.pop("audit", None) if isinstance(response, dict) else None
    try:
        _audit(event, response, module, note)
    except Exception as e:  # noqa: BLE001 - logging never fails the request
        print(json.dumps({"audit_failed": repr(e)}))
    return response


# ---- Routes: each Lambda lists its routes instead of branching ----
#
#   api = common.Api(__name__)
#
#   @api.route("PUT /sites/{site_id}/news/{post_id}", who=("content_editor",))
#   def update(req):
#       post = req.get_or_404(db.news, post_id=req.params["post_id"])
#       ...
#       return 200, post
#
#   handler = api
#
# A route is API Gateway's own `routeKey` (infra/api.tf). `who` is required,
# so no route is open by accident: a tuple of staff roles (Admins always;
# not on the staff = 404, the wrong role = 403, `req.site` set), SIGNED_IN
# (any verified email), PUBLIC (no sign-in), or a function of the request
# that returns the site or raises: `staff(...)` (roles, with its own 403
# message; sets `req.member` and `req.roles`), `club_exists` (any signed-in
# person: the route decides), or the handler's own, which may keep what it
# looked up on the request. Every route but PUBLIC ones needs a
# verified email first (401). A route returns (status, body) or a
# json_response, or raises an HttpError (Bad, Forbidden, NotFound, ...),
# answered as {"error": message}. Jobs (`@api.job("monthly_fees")`) run only
# on a direct invoke ({"monthly_fees": true}, no requestContext); with
# `payload=True` the value is data, not just true ({"site_id": "..."}). The
# audit log is written for every answer (_logged).

SIGNED_IN = "signed in"
PUBLIC = "public"


class HttpError(Exception):
    """Raised in a route: answered as {"error": message, **extra}."""
    status, default = 400, "bad request"

    def __init__(self, message=None, **extra):
        super().__init__(message or self.default)
        self.message, self.extra = message or self.default, extra


class Bad(HttpError):
    status, default = 400, "bad request"


class Unauthorized(HttpError):
    status, default = 401, "unauthorized"


class Forbidden(HttpError):
    status, default = 403, "Your role in this club can't do that."


class NotFound(HttpError):
    status, default = 404, "not found"


class Conflict(HttpError):
    status, default = 409, "conflict"


class Request:
    """One API call: method, route, path ids, query, body, caller."""

    def __init__(self, event):
        self.event = event
        self.method = ((event.get("requestContext") or {}).get("http") or {}).get("method")
        self.route = event.get("routeKey") or ""
        self.params = event.get("pathParameters") or {}
        self.query = event.get("queryStringParameters") or {}
        self.site_id = self.params.get("site_id")
        self.site = None  # what `who` returned
        self.member, self.roles = None, frozenset()  # set by staff(...)

    @functools.cached_property
    def body(self):
        return json_body(self.event)

    @functools.cached_property
    def email(self):
        return caller_email(self.event)

    def get_or_404(self, table, **key):
        """The club's row with this key (site_id added), or NotFound."""
        item = table.get_item(Key={"site_id": self.site_id, **key}).get("Item") if all(key.values()) else None
        if item is None:
            raise NotFound()
        return item


def club_exists(req):
    """`who`: anyone signed in, if there is such a club."""
    site = db.sites.get_item(Key={"site_id": req.site_id}).get("Item") if req.site_id else None
    if not site:
        raise NotFound()
    return site


def staff(*roles, error=None):
    """`who`: staff with one of these roles (Admins always), as a tuple of
    roles does, but with `req.member` and `req.roles` set, and `error` as the
    403's message."""
    def who(req):
        member = staff_member(req.site_id, req.email) if req.site_id else None
        if member is None:
            raise NotFound()
        site = club_exists(req)
        req.member, req.roles = member, staff_roles(member)
        if not req.roles & (RUNS_CLUB | set(roles)):
            raise Forbidden(error)
        return site
    return who


class Api:
    def __init__(self, module, *, platform_emails=False):
        """`platform_emails`: every email this Lambda sends goes in
        Platform › Log (the sites Lambda)."""
        self.module, self.routes, self.jobs, self.platform_emails = module, {}, {}, platform_emails

    def route(self, key, *, who):
        def add(fn):
            if key in self.routes:
                raise ValueError(f"route listed twice: {key}")
            self.routes[key] = (fn, who)
            return fn
        return add

    def job(self, name, *, payload=False):
        def add(fn):
            self.jobs[name] = (fn, payload)
            return fn
        return add

    def __call__(self, event, context):
        _EMAILS.update(on=self.platform_emails, actor="", job="")
        if "requestContext" not in event:  # a direct invoke: only IAM principals
            for name, (fn, payload) in self.jobs.items():
                if event.get(name) is True or (payload and event.get(name) is not None):
                    _EMAILS["job"] = name
                    return fn(event)
            return json_response(400, {"error": "unsupported request"})
        _EMAILS["actor"] = caller_email(event) or ""
        return _logged(event, self._answer(Request(event)), self.module)

    def _answer(self, req):
        fn, who = self.routes.get(req.route, (None, None))
        try:
            if who != PUBLIC and not req.email:
                raise Unauthorized()
            if fn is None:
                raise Bad("unsupported request")
            if isinstance(who, tuple):
                req.site, error = club_for_role(req.event, req.site_id, allowed=who)
                if error:
                    return error
            elif callable(who):
                req.site = who(req)
            out = fn(req)
        except HttpError as e:
            return json_response(e.status, {"error": e.message, **e.extra})
        return json_response(*out) if isinstance(out, tuple) else out


def _audit(event, response, module, note=None):
    http = ((event or {}).get("requestContext") or {}).get("http") or {}
    params = dict((event or {}).get("pathParameters") or {})
    site_id = params.pop("site_id", None)
    status = (response or {}).get("statusCode", 0)
    if http.get("method") not in AUDIT_METHODS or not site_id or not (note or 200 <= status < 300) or not os.environ.get("AUDIT_TABLE_NAME"):
        return
    if str(event.get("routeKey") or "").endswith("/family/billing/cart"):
        return  # saved with every change to it: only paying is worth a line
    if http.get("method") == "DELETE" and not params and (event.get("routeKey") == "DELETE /sites/{site_id}"
                                                          or module.startswith("sites")):
        return  # club deletion: its log was archived to S3 and deleted with it
    try:
        body = json.loads(event.get("body") or "{}")
    except (TypeError, ValueError):
        body = {}
    now = datetime.now(timezone.utc)
    db.audit.put_item(Item={
        "site_id": site_id,
        "log_id": f"{now.isoformat(timespec='milliseconds')}#{uuid.uuid4().hex[:8]}",
        "at": int(now.timestamp() * 1000),
        "actor": caller_email(event) or "",
        # site-builder-<name> in Lambda; <name>_handler in the tests.
        "function": os.environ.get("AWS_LAMBDA_FUNCTION_NAME", "").rsplit("-", 1)[-1] or module.replace("_handler", ""),
        "route": str(event.get("routeKey") or f"{http.get('method')} {http.get('path', '')}"),
        "method": http.get("method"),
        "targets": {k: str(v) for k, v in params.items() if v},
        "fields": sorted(str(k) for k in body)[:50] if isinstance(body, dict) else [],
        "status": status,
        **(note or {}),
    })
