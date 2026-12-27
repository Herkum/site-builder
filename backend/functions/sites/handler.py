import gzip
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from common import (valid_date, platform_admins, send_email, club_staff_emails, app_link, FILE_RETENTION_DAYS, CLUB_SPORTS, CLUB_TIME_ZONES, PACIFIC, ROLES, RUNS_CLUB, access_blocked, audited, caller_email, club_lock, club_timezone, club_today, ClubBusy, family_guardians, family_open, family_pending, family_players, family_sign_in_emails, family_signs_in, json_body, json_response, player_may_sign_in, public_programs, query_all, refresh_site, staff_member, staff_roles, team_parent_ids)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
pages_table = dynamodb.Table(os.environ["PAGES_TABLE_NAME"])
slugs_table = dynamodb.Table(os.environ["SLUGS_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
seasons_table = dynamodb.Table(os.environ["SEASONS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
news_table = dynamodb.Table(os.environ["NEWS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
published_table = dynamodb.Table(os.environ["PUBLISHED_PAGES_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
albums_table = dynamodb.Table(os.environ["ALBUMS_TABLE_NAME"])
sponsors_table = dynamodb.Table(os.environ["SPONSORS_TABLE_NAME"])
family_table = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])
file_log_table = dynamodb.Table(os.environ["FILE_LOG_TABLE_NAME"])
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
registrations_table = dynamodb.Table(os.environ["REGISTRATIONS_TABLE_NAME"])
messages_table = dynamodb.Table(os.environ["MESSAGES_TABLE_NAME"])
signups_table = dynamodb.Table(os.environ["SIGNUPS_TABLE_NAME"])
outbox_table = dynamodb.Table(os.environ["OUTBOX_TABLE_NAME"])
people_table = dynamodb.Table(os.environ["PEOPLE_TABLE_NAME"])
carts_table = dynamodb.Table(os.environ["CARTS_TABLE_NAME"])
bill_schedules_table = dynamodb.Table(os.environ["BILL_SCHEDULES_TABLE_NAME"])
ledger_table = dynamodb.Table(os.environ["LEDGER_TABLE_NAME"])
payments_table = dynamodb.Table(os.environ["PAYMENTS_TABLE_NAME"])
discounts_table = dynamodb.Table(os.environ["DISCOUNTS_TABLE_NAME"])
audit_table = dynamodb.Table(os.environ["AUDIT_TABLE_NAME"])
prefs_table = dynamodb.Table(os.environ["CONTACT_PREFS_TABLE_NAME"])
uploads_table = dynamodb.Table(os.environ["UPLOADS_TABLE_NAME"])
FILES_BUCKET = os.environ["FILES_BUCKET"]

# Players' contact details and birth dates (see the players Lambda), and
# `guardians`, their families' people (made from Families on every GET).
# Coaches only get them for the teams they coach.
# Who reads families, programs and registrations (Parents, Registration).
REGISTRATION_ROLES = frozenset({"admin", "club_manager", "accounting"})
PLAYER_PRIVATE_FIELDS = ("birth_date", "email", "contact_email", "phone", "guardians")
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
SITES_BUCKET = os.environ["SITES_BUCKET"]

# A slug is the club's top-level folder on the sites distribution, so it
# can't collide with the folders the platform itself serves from.
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")
RESERVED_SLUGS = {"_assets", "uploads", "assets", "api", "admin", "www", "static"}
# Website Style, stored as short strings; the renderers accept only listed
# values or hex, so nothing here reaches a page as raw CSS.
THEME_KEYS = (
    "primary", "background", "text", "secondary", "surface", "on_primary", "fonts", "nav", "heading_font", "body_font",
    "body_size", "h1_size", "h2_size", "h3_size", "h1_weight", "h2_weight", "h3_weight", "h1_font", "h2_font", "h3_font",
    "h1_case", "h2_case", "h3_case", "heading_spacing", "h1_color", "h2_color", "h3_color", "link_color", "link_underline",
    "button_color", "button_text_color", "button_shape", "button_case", "button_effect",
    "tag_game_color", "tag_result_color", "tag_practice_color", "tag_event_color", "tag_news_color", "tag_text_color",
    "filter_color", "filter_text_color", "title_weight", "title_font", "title_case", "title_color",
    "h1_spacing", "h2_spacing", "h3_spacing", "title_spacing", "h1_scale", "h2_scale", "h3_scale",
    "block_align", "block_spacing", "block_box", "block_box_bar",
    "header_style", "header_logo_size", "header_tagline", "footer_contact", "footer_socials", "footer_bg", "footer_text",
    "header_custom", "header_bg", "header_text", "header_title_size", "header_title_align", "header_icon", "header_icon_size", "header_icon_place",
    "header_links", "header_signin", "header_signin_label", "header_signin_icon", "header_fixed", "toc",
    "block_gap", "page_title", "bg_gradient", "bg_image", "bg_image_place", "bg_image_fade",
)
# Theme values are short choices (32 characters is plenty), except these
# texts and the background picture's URL, which the renderers check and escape.
THEME_TEXT_LIMITS = {"header_tagline": 120, "bg_image": 1000}

# Club Info (admins): contacts for members and {{club.*}} tags. Live: saving
# refreshes the site. Socials must be on the network's own domain. terms is
# Markdown, published as a page. No privacy text: every site gets Site
# Builder's privacy policy (the renderers' PRIVACY_POLICY), and an old
# club's text is dropped on its next save.
INFO_TEXT = {"phone": 40, "street_address": 300, "mailing_address": 300, "terms": 30000}
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
INFO_LINKS = {
    "website": None,
    "instagram": ("instagram.com",),
    "x": ("x.com", "twitter.com"),
    "facebook": ("facebook.com", "fb.com"),
    "tiktok": ("tiktok.com",),
    "youtube": ("youtube.com", "youtu.be"),
    "threads": ("threads.net", "threads.com"),
}
INFO_LABELS = {"website": "website", "instagram": "Instagram", "x": "X", "facebook": "Facebook", "tiktok": "TikTok",
               "youtube": "YouTube", "threads": "Threads"}
LINK_RE = re.compile(r"https?://([^/\s?#:]+)(:\d+)?([/?#]\S*)?", re.IGNORECASE)

# Payment methods (no money goes through us). Venmo, Cash App, PayPal store
# only the name (no @, $, paypal.me/) and the renderers build the link; Zelle
# the email or phone; a check the payee (mailed to the mailing address); a
# link a name and https URL.
PAYMENT_KINDS = ("venmo", "paypal", "zelle", "cashapp", "check", "link")
# The apps' own QR codes, uploaded as images; Zelle's link is the one its
# QR code opens (enroll.zellepay.com/qr-codes?data=...).
PAYMENT_QR_KINDS = ("venmo", "paypal", "zelle", "cashapp")
ZELLE_HOSTS = ("zellepay.com",)
PAYMENT_PURPOSES = ("support", "donation")
MAX_PAYMENTS = 10
MAX_STORE_ITEMS = 30
MAX_STORE_CHOICES = 24  # sizes, or colors, of one item
MAX_STORE_CENTS = 1_000_000  # $10,000 an item
PAYMENT_NAMES = {
    "venmo": (re.compile(r"@?([A-Za-z0-9_-]{5,30})"), "The Venmo username should look like @YourClub (5 to 30 letters, numbers, - or _)."),
    "cashapp": (re.compile(r"\$?([A-Za-z][A-Za-z0-9_]{0,19})"), "The Cash App $Cashtag should look like $YourClub."),
    "paypal": (
        re.compile(r"(?:(?:https?://)?(?:www\.)?paypal\.me/)?@?([A-Za-z0-9]{1,20})/?", re.IGNORECASE),
        "For PayPal, enter the club's PayPal.Me name (paypal.me/YourClub). For another PayPal page, use a Payment link.",
    ),
}


def _clean_payment(item, n):
    """One payment method: (method, error)."""
    if not isinstance(item, dict):
        return None, f"Payment method {n} is invalid."
    kind = item.get("kind")
    if kind not in PAYMENT_KINDS:
        return None, f"Pick a type for payment method {n}."
    account = str(item.get("account") or "").strip()[:254]
    method = {
        "kind": kind,
        "account": "",
        "purposes": [p for p in PAYMENT_PURPOSES if isinstance(item.get("purposes"), list) and p in item["purposes"]],
        "note": str(item.get("note") or "").strip()[:200],
    }
    if not method["purposes"]:
        return None, f"Pick what payment method {n} is for: support payments, donations, or both."
    if kind in PAYMENT_NAMES:
        pattern, error = PAYMENT_NAMES[kind]
        m = pattern.fullmatch(account)
        if not m:
            return None, error
        method["account"] = m.group(1)
    elif kind == "zelle":
        digits = re.sub(r"[^0-9]", "", account)
        if not (EMAIL_RE.fullmatch(account) or (len(digits) in (10, 11) and re.fullmatch(r"[0-9 ()+.-]+", account))):
            return None, "Zelle needs the email or US phone number the club registered with Zelle."
        method["account"] = account
        url = str(item.get("url") or "").strip()[:1000]
        if url:
            link = LINK_RE.fullmatch(url)
            host = link.group(1).lower() if link else ""
            if not (link and url.lower().startswith("https://") and any(host == h or host.endswith("." + h) for h in ZELLE_HOSTS)):
                return None, "The Zelle link should be the https://enroll.zellepay.com/… link from the club's Zelle QR code."
            method["url"] = url
    elif kind == "check":
        method["account"] = account[:120]
        if not method["account"]:
            return None, "For checks, say who they're payable to."
    else:
        url = str(item.get("url") or "").strip()[:500]
        if not (LINK_RE.fullmatch(url) and url.lower().startswith("https://")):
            return None, "A payment link should start with https://."
        method["label"] = str(item.get("label") or "").strip()[:60]
        if not method["label"]:
            return None, "Give the payment link a name, e.g. Donate by card."
        method["url"] = url
    if kind in PAYMENT_QR_KINDS:
        qr = str(item.get("qr") or "").strip()[:1000]
        if qr and not (LINK_RE.fullmatch(qr) and qr.lower().startswith("https://")):
            return None, f"Upload the QR code for payment method {n} as an image."
        if qr:
            method["qr"] = qr
    return method, None


def _clean_payments(value):
    """Club Info's payment methods: (methods, error)."""
    if value in (None, ""):
        return [], None
    if not isinstance(value, list) or len(value) > MAX_PAYMENTS:
        return None, f"Up to {MAX_PAYMENTS} payment methods."
    methods = []
    for n, item in enumerate(value, 1):
        method, error = _clean_payment(item, n)
        if error:
            return None, error
        methods.append(method)
    return methods, None


def _seen(site_id):
    seen = {}
    for link in query_all(family_table, site_id, IndexName="by_site"):
        day = link.get("last_seen")
        if day and day > seen.get(link["email"], ""):
            seen[link["email"]] = day
    return seen


def _store_choices(value, limit):
    """An item's sizes or colors: short names, each once, in order."""
    out = {}
    for choice in value if isinstance(value, list) else []:
        name = " ".join(str(choice).split())[:limit] if isinstance(choice, str) else ""
        if name:
            out.setdefault(name.lower(), name)
    return list(out.values())


def _clean_store(value):
    """Club Info's store items (sold on the public site; buyers sign in and
    pay online): (items, error)."""
    if value in (None, ""):
        return [], None
    if not isinstance(value, list) or len(value) > MAX_STORE_ITEMS or not all(isinstance(i, dict) for i in value):
        return None, f"Up to {MAX_STORE_ITEMS} store items."
    items, seen = [], set()
    for n, item in enumerate(value, 1):
        name = str(item.get("name") or "").strip()[:80]
        if not name:
            return None, f"Give store item {n} a name."
        try:
            price = int(str(item.get("price_cents")).strip())
        except (TypeError, ValueError):
            price = 0
        if not 100 <= price <= MAX_STORE_CENTS:
            return None, f"{name}: the price is $1 to $10,000."
        image = str(item.get("image") or "").strip()[:1000]
        if image and not (LINK_RE.fullmatch(image) and image.lower().startswith("https://")):
            return None, f"{name}: upload the picture again."
        item_id = str(item.get("item_id") or "")
        if not re.fullmatch(r"[a-f0-9]{12}", item_id) or item_id in seen:
            item_id = uuid.uuid4().hex[:12]
        seen.add(item_id)
        sizes, colors = _store_choices(item.get("sizes"), 20), _store_choices(item.get("colors"), 30)
        if len(sizes) > MAX_STORE_CHOICES or len(colors) > MAX_STORE_CHOICES:
            return None, f"{name}: up to {MAX_STORE_CHOICES} sizes and {MAX_STORE_CHOICES} colors."
        start, end = (str(item.get(k) or "") for k in ("start_date", "end_date"))
        if any(d and not (len(d) == 10 and valid_date(d)) for d in (start, end)):
            return None, f"{name}: check its dates."
        if start and end and end < start:
            return None, f"{name}: the end date can't be before the start date."
        items.append({"item_id": item_id, "start_date": start, "end_date": end, "name": name, "price_cents": price, "sizes": sizes, "colors": colors,
                      "description": str(item.get("description") or "").strip()[:500], "image": image,
                      "on": "on" if item.get("on") == "on" else ""})
    return items, None


def _clean_info(body):
    """Club Info from a request: (info, error)."""
    if not isinstance(body, dict):
        return None, "Invalid club info."
    info = {}
    if "timezone" in body:
        if body["timezone"] not in CLUB_TIME_ZONES:
            return None, "Choose a U.S. club time zone."
        info["timezone"] = body["timezone"]
    email = str(body.get("email") or "").strip()[:254]
    if email and not EMAIL_RE.fullmatch(email):
        return None, "Check the contact email."
    info["email"] = email
    for field, limit in INFO_TEXT.items():
        info[field] = str(body.get(field) or "").strip()[:limit]
    for field, hosts in INFO_LINKS.items():
        url = str(body.get(field) or "").strip()[:500]
        if url:
            m = LINK_RE.fullmatch(url)
            host = m.group(1).lower() if m else ""
            if not m or (hosts and not any(host == h or host.endswith("." + h) for h in hosts)):
                example = f"https://{hosts[0]}/yourclub" if hosts else "https://…"
                return None, f"The {INFO_LABELS[field]} link should look like {example}."
        info[field] = url
    payments, error = _clean_payments(body.get("payments"))
    if error:
        return None, error
    info["payments"] = payments
    store, error = _clean_store(body.get("store"))
    if error:
        return None, error
    info["store"] = store
    # Non-profit status: Registration can then ask for donations; the EIN
    # (tax ID) shows with donation receipts.
    info["nonprofit"] = "on" if body.get("nonprofit") == "on" else ""
    ein = str(body.get("ein") or "").strip()
    if ein and not re.fullmatch(r"\d{2}-?\d{7}", ein):
        return None, "The EIN looks like 12-3456789."
    info["ein"] = ein
    # Visitor analytics on published pages (renderers re-check both).
    ga = str(body.get("analytics_ga") or "").strip().upper()
    if ga and not re.fullmatch(r"G-[A-Z0-9]{4,12}", ga):
        return None, "The Google Analytics ID looks like G-XXXXXXXXXX."
    pixel = str(body.get("analytics_pixel") or "").strip()
    if pixel and not re.fullmatch(r"[0-9]{6,20}", pixel):
        return None, "The Meta Pixel ID is a number, like 123456789012345."
    info["analytics_ga"], info["analytics_pixel"] = ga, pixel
    # What the club plays (one of CLUB_SPORTS; "" = not set).
    sport = str(body.get("sport") or "")
    if sport not in CLUB_SPORTS:
        return None, "Pick the club's sport from the list."
    info["sport"] = sport
    retention = str(body.get("file_retention_days") or "")
    if retention and retention not in FILE_RETENTION_DAYS:
        return None, "Pick how long deleted files are kept."
    info["file_retention_days"] = retention
    return info, None


def _roles(member):
    """A staff row's roles, in ROLES order (as the club list returns them)."""
    roles = staff_roles(member)
    return [r for r in ROLES if r in roles]


def _now():
    return int(time.time() * 1000)


def _clean_theme(theme):
    if not isinstance(theme, dict):
        return {}
    return {
        k: theme[k].strip()[: THEME_TEXT_LIMITS[k]] if k in THEME_TEXT_LIMITS else theme[k][:32]
        for k in THEME_KEYS
        if isinstance(theme.get(k), str)
    }


def _block(block_type, **props):
    return {"id": str(uuid.uuid4()), "type": block_type, "props": props}


def _club_template(site_id, name, slug):
    """The pages every new club starts with. Sponsors holds placeholder
    text until its data block exists (TODO.md step 2)."""
    link = lambda path: f"/{slug}/{path}/"  # noqa: E731
    pages = [
        ("Home", "", [
            _block("content", heading=name, heading_size="large", text="Building players, teams, and community.",
                   buttonText="Register now", buttonUrl=link("register"), image="", layout_align="center", layout_spacing="roomy"),
            _block("features", heading="Why play with us", items=[
                {"title": "Player development", "text": "Coaching focused on skills, confidence, and love of the game."},
                {"title": "Teamwork", "text": "Every player learns to compete, support teammates, and win together."},
                {"title": "Community", "text": "Families, volunteers, and sponsors who make the season possible."},
            ]),
            _block("feed", heading="Upcoming games", team="", types=["games", "practices", "events"], layout="list", limit="4",
                   moreText="Full schedule", moreUrl=link("schedule")),
            _block("feed", heading="Latest news", team="", team_filter="off", types=["events", "news"], layout="featured", limit="4",
                   moreText="All news & events", moreUrl=link("news")),
            _block("content", layout_align="center", layout_bg_on=True, heading="Join us this season", text="Registration is open for players of all levels.",
                   buttonText="Register", buttonUrl=link("register")),
        ]),
        ("About Us", "about", [
            _block("content", heading="About us",
                   text="Tell families who you are: when the club started, who it serves, and what makes it special."
                        "\n\nAdd your coaching philosophy and the age groups you offer."),
            # Email, phone, address, and socials come from Club Info.
            _block("contact", heading="Contact", show=["email", "phone", "street", "socials"], layout="list"),
            _block("staff", heading="Our coaches and staff", which="all", layout="cards",
                   fields=["photo", "title", "bio", "phone", "email"]),
        ]),
        ("Schedule", "schedule", [
            _block("feed", heading="Schedule", team="", types=["games", "results", "practices", "events"], layout="table", limit="",
                   moreText="", moreUrl=""),
        ]),
        ("News & Events", "news", [
            _block("feed", heading="News & events", team="", team_filter="off", types=["events", "news"], layout="list", limit="",
                   moreText="", moreUrl=""),
        ]),
        ("Sponsors", "sponsors", [
            _block("content", heading="Our sponsors", text="Thank you to the businesses and families who support our players."),
            # From Edit Content > Sponsors, by the club's tiers.
            _block("sponsors", heading="", layout="tiers"),
            _block("content", layout_align="center", layout_bg_on=True, heading="Become a sponsor", text="Sponsorships help cover uniforms, gym time, and tournament fees.",
                   buttonText="Get in touch", buttonUrl=link("about")),
        ]),
        ("Team Store", "store", [
            _block("content", layout_align="center", layout_bg_on=True, heading="Team store", text="Uniforms, warm-ups, and fan gear.",
                   buttonText="Visit the store", buttonUrl="#"),
        ]),
        ("Donate", "donate", [
            _block("content", layout_align="center", layout_bg_on=True, heading="Support the club", text="Donations keep fees low and help every player take part.",
                   show_button=False),
            # Shows the payment methods marked for donations in Club Info.
            _block("payments", heading="Ways to give", purpose="donation", layout="cards"),
        ]),
        ("Register", "register", [
            _block("content", heading="Player registration",
                   text="Online registration is coming soon. In the meantime, contact us to sign up for the season."),
        ]),
    ]
    return [
        {"site_id": site_id, "page_id": str(uuid.uuid4()), "title": title, "path": path,
         "order": i, "showInNav": True, "blocks": blocks}
        for i, (title, path, blocks) in enumerate(pages)
    ]


# Family roles (TODO.md §0), from the Family index. Kept in step with the
# family Lambda's own checks.
FAMILY_ROLES = ("parent", "player")

def _family_roles(email):
    """Find active family roles and the optional parent flag for each club."""
    children = {}
    today = datetime.now(timezone.utc).date()
    found = {}
    waiting = set()
    for link in family_table.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        site_id, kind, ref_id = link.get("site_id"), link.get("kind"), link.get("ref_id")
        if kind == "family":
            # A parent or sign-in contact, while the family may sign in.
            site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
            family = families_table.get_item(Key={"site_id": site_id, "family_id": ref_id}).get("Item") or {}
            signs_in = bool(site and family) and email in family_sign_in_emails(family)
            holds = signs_in and family_open(family, club_today(site))
            if holds:
                children.setdefault(site_id, set()).update(family_players(family))
            elif signs_in and family_pending(family) and family_signs_in(family, club_today(site)):
                # Joined online, not approved yet: Registration only.
                waiting.add(site_id)
            kind = "parent"
        elif kind == "player":
            player = players_table.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item") or {}
            holds = str(player.get("email") or "").strip().lower() == email and player_may_sign_in(player, today)
        else:
            holds = False  # an index row from before Families
        if holds:
            found.setdefault(site_id, set()).add(kind)
    # Clubs where an admin disabled this person's access (Edit Access).
    for sid in waiting - set(found):
        found[sid] = {"parent"}
    blocked = {s for s in found if access_blocked(s, email)}
    return {
        sid: {"family_roles": [r for r in FAMILY_ROLES if r in kinds],
              "team_parent": bool(team_parent_ids(sid, email, children.get(sid))),
              # Only a family waiting for approval: Registration (and Billing) only.
              "family_pending": sid in waiting and sid not in children}
        for sid, kinds in found.items() if sid not in blocked
    }


def _list_clubs(email):
    memberships = staff_table.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    family = _family_roles(email)
    clubs = []
    for member in memberships:
        if member.get("disabled") is True:
            continue  # access disabled (Edit Access)
        site = sites_table.get_item(Key={"site_id": member["site_id"]}).get("Item")
        if site:
            clubs.append({**site, "roles": _roles(member), **family.pop(member["site_id"], {"family_roles": []})})
    # Clubs where this person is only family: just what the portal shows.
    for site_id, access in family.items():
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
        if site:
            public = {k: site.get(k) for k in ("site_id", "name", "slug", "logo", "theme", "info", "published_at", "updated_at")}
            clubs.append({**public, "roles": [], **access})
    clubs.sort(key=lambda s: s.get("updated_at") or 0, reverse=True)
    return json_response(200, clubs)


MAX_CLUBS_PER_ACCOUNT = int(os.environ.get("MAX_CLUBS_PER_ACCOUNT") or 3)


def _clubs_created_by(email):
    memberships = staff_table.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    count = 0
    for member in memberships:
        site = sites_table.get_item(Key={"site_id": member["site_id"]}).get("Item")
        count += bool(site and site.get("created_by") == email)
    return count


def _create_club(email, body):
    admins = platform_admins()
    if email not in admins and _clubs_created_by(email) >= MAX_CLUBS_PER_ACCOUNT:
        return json_response(429, {"error": f"One account can create up to {MAX_CLUBS_PER_ACCOUNT} clubs. Contact support for more."})
    zone = body.get("timezone", PACIFIC)
    if zone not in CLUB_TIME_ZONES:
        return json_response(400, {"error": "Choose a U.S. club time zone."})
    name = str(body.get("name") or "").strip()[:100]
    slug = str(body.get("slug") or "").strip().lower()
    if not name:
        return json_response(400, {"error": "Give your club a name."})
    if not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        return json_response(400, {"error": "Addresses use 1-40 lowercase letters, numbers, and dashes."})

    site_id = str(uuid.uuid4())
    try:
        slugs_table.put_item(Item={"slug": slug, "site_id": site_id}, ConditionExpression="attribute_not_exists(slug)")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return json_response(409, {"error": f"The address '{slug}' is already taken."})
        raise

    now = _now()
    site = {
        "site_id": site_id,
        "name": name,
        "slug": slug,
        "description": "",
        "logo": "",
        "theme": _clean_theme(body.get("theme")),
        "info": {"timezone": zone},
        "created_by": email,
        "created_at": now,
        "updated_at": now,
    }
    # With platform admins set, a new club builds freely but publishes only
    # once one approves it (publish_blocked).
    if admins and email not in admins:
        site["approval"] = "pending"
    member = {"site_id": site_id, "email": email, "roles": ["admin"], "name": "", "added_at": now, "added_by": email}
    pages = _club_template(site_id, name, slug)
    sites_table.put_item(Item=site)
    staff_table.put_item(Item=member)
    with pages_table.batch_writer() as batch:
        for page in pages:
            batch.put_item(Item=page)
    if site.get("approval") == "pending":
        send_email(sorted(admins), f"New club to approve: {name}",
                   f"{email} created {name} (address /{slug}/). Review it and approve or take it down:\n{app_link('#/platform')}")
    return json_response(201, {"site": site, "roles": ["admin"], "pages": pages, "seasons": [], "teams": [], "news": [], "schedule": [], "players": [], "locations": [], "albums": [], "sponsors": [], "staff": [member], "blocks": []})


# Concurrent saves: Website Style and Club Info each carry a version, as pages
# do. A save based on an older one (base_theme_updated_at /
# base_info_updated_at) is a conflict; the write re-checks the version, and
# only changed fields are written, so one save can't undo another.
CLUB_INFO_FIELDS = ("name", "description", "logo", "info")
VERSIONS = {
    "theme": ("theme_updated_at", "theme_updated_by", "base_theme_updated_at", "The Website Style"),
    "info": ("info_updated_at", "info_updated_by", "base_info_updated_at", "Club Info"),
}


def _version_conflict(site, group):
    at, by_field, _base, what = VERSIONS[group]
    by = str(site.get(by_field) or "")
    return json_response(409, {
        "error": f"{what} was changed {'by ' + by if by else 'somewhere else'} since you opened it.",
        "conflict": True,
        "updated_by": by,
        "updated_at": site.get(at),
    })


def _update_club(site, body, email=""):
    groups = [g for g, fields in (("theme", ("theme",)), ("info", CLUB_INFO_FIELDS)) if set(fields) & set(body)]
    for group in groups:
        at, _by, base, _what = VERSIONS[group]
        if base in body and body.get(base) != site.get(at):
            return _version_conflict(site, group)
    changes = {}
    # slug is fixed at creation: changing it would move every published URL.
    if "name" in body:
        name = str(body.get("name") or "").strip()[:100]
        if not name:
            return json_response(400, {"error": "Give your club a name."})
        changes["name"] = name
    if "description" in body:
        changes["description"] = str(body.get("description") or "")[:300]
    if "logo" in body:
        changes["logo"] = str(body.get("logo") or "").strip()[:1000]
    if "theme" in body:
        changes["theme"] = _clean_theme(body.get("theme"))
    if "info" in body:
        info, error = _clean_info(body.get("info"))
        if error:
            return json_response(400, {"error": error})
        info.setdefault("timezone", club_timezone(site))
        changes["info"] = info
    now = _now()
    conditions, values = [], {}
    for i, group in enumerate(groups):
        at, by_field, _base, _what = VERSIONS[group]
        if site.get(at) is None:
            conditions.append(f"attribute_not_exists({at})")
        else:
            conditions.append(f"{at} = :read{i}")
            values[f":read{i}"] = site[at]
        changes[at] = now
        changes[by_field] = email
    changes["updated_at"] = now
    names = {f"#f{i}": field for i, field in enumerate(changes)}
    values.update({f":v{i}": value for i, value in enumerate(changes.values())})
    update = {
        "Key": {"site_id": site["site_id"]},
        "UpdateExpression": "SET " + ", ".join(f"#f{i} = :v{i}" for i in range(len(changes))),
        "ExpressionAttributeNames": names,
        "ExpressionAttributeValues": values,
    }
    if conditions:
        update["ConditionExpression"] = " AND ".join(conditions)
    try:
        sites_table.update_item(**update)
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        stored = sites_table.get_item(Key={"site_id": site["site_id"]}).get("Item") or site
        clashed = next((g for g in groups if stored.get(VERSIONS[g][0]) != site.get(VERSIONS[g][0])), groups[0])
        return _version_conflict(stored, clashed)
    site.update(changes)
    # Club Info is live: the published site follows it (the look waits for Publish).
    if set(CLUB_INFO_FIELDS) & set(body):
        refresh_site(site["site_id"])
    return json_response(200, site)


def _delete_prefix(prefix):
    paginator = s3.get_paginator("list_objects_v2")
    for result in paginator.paginate(Bucket=SITES_BUCKET, Prefix=prefix):
        objects = [{"Key": o["Key"]} for o in result.get("Contents", [])]
        if objects:
            s3.delete_objects(Bucket=SITES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _delete_versions(prefix):
    """Every version (and delete marker) of the club's player files."""
    paginator = s3.get_paginator("list_object_versions")
    for result in paginator.paginate(Bucket=FILES_BUCKET, Prefix=prefix):
        objects = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in result.get("Versions", []) + result.get("DeleteMarkers", [])]
        if objects:
            s3.delete_objects(Bucket=FILES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _archive_audit(site, actor):
    """Before a club is deleted: its whole audit log, plus who deleted it,
    as gzipped JSON Lines in the private files bucket at
    archives/<site_id>/audit-<time>.jsonl.gz (outside files/<site_id>/, so
    the deletion doesn't remove it; kept until someone deletes it by hand)."""
    site_id = site["site_id"]
    now = datetime.now(timezone.utc)
    rows = query_all(audit_table, site_id)
    rows.append({"site_id": site_id, "log_id": f"{now.isoformat(timespec='milliseconds')}#deleted", "at": int(now.timestamp() * 1000),
                 "actor": actor, "function": "sites", "route": "DELETE /sites/{site_id}", "method": "DELETE",
                 "targets": {}, "fields": [], "status": 204,
                 "club": {"name": site.get("name", ""), "slug": site.get("slug", ""), "created_by": site.get("created_by", ""),
                          "created_at": site.get("created_at", 0)}})
    body = gzip.compress("".join(json.dumps(r, default=str, sort_keys=True) + "\n" for r in rows).encode())
    key = f"archives/{site_id}/audit-{now.strftime('%Y%m%dT%H%M%SZ')}.jsonl.gz"
    s3.put_object(Bucket=os.environ["FILES_BUCKET"], Key=key, Body=body, ContentType="application/x-ndjson",
                  ContentEncoding="gzip", ServerSideEncryption="AES256")
    return key


def _delete_club(site, actor=""):
    site_id = site["site_id"]
    # The audit log is kept (S3) before anything is deleted; if that fails,
    # nothing is.
    try:
        _archive_audit(site, actor)
    except Exception as e:  # noqa: BLE001 - any failure stops the deletion
        print(json.dumps({"audit_archive_failed": repr(e)}))
        return json_response(500, {"error": "Couldn't archive the club's activity log, so nothing was deleted. Try again."})
    _delete_prefix(f"{site['slug']}/")
    _delete_prefix(f"uploads/{site_id}/")  # its public uploads (older ones under a person's folder stay)
    tables = (
        (pages_table, "page_id"),
        (seasons_table, "season_id"),
        (teams_table, "team_id"),
        (news_table, "post_id"),
        (schedule_table, "game_id"),
        (published_table, "page_id"),
        (players_table, "player_id"),
        (families_table, "family_id"),
        (locations_table, "location_id"),
        (albums_table, "album_id"),
        (sponsors_table, "sponsor_id"),
        (files_table, "file_id"),
        (file_log_table, "log_id"),
        (blocks_table, "email"),
        (programs_table, "program_id"),
        (registrations_table, "registration_id"),
        (messages_table, "msg_key"),
        (signups_table, "sheet_id"),
        (outbox_table, "outbox_id"),
        (people_table, "person_id"),
        (bill_schedules_table, "schedule_id"),
        (carts_table, "email"),
        (ledger_table, "entry_id"),
        (payments_table, "payment_id"),
        (discounts_table, "code"),
        (audit_table, "log_id"),
        (prefs_table, "address"),
        (uploads_table, "upload_key"),
        (staff_table, "email"),
    )
    for table, sort_key in tables:
        with table.batch_writer() as batch:
            for item in query_all(table, site_id):
                batch.delete_item(Key={"site_id": site_id, sort_key: item[sort_key]})
    alternate = site_id + "#alternate"
    with published_table.batch_writer() as batch:
        for page in query_all(published_table, alternate, ConsistentRead=True):
            batch.delete_item(Key={"site_id": alternate, "page_id": page["page_id"]})
    with family_table.batch_writer() as batch:
        for link in query_all(family_table, site_id, IndexName="by_site"):
            batch.delete_item(Key={"email": link["email"], "link": link["link"]})
    _delete_versions(f"files/{site_id}/")
    slugs_table.delete_item(Key={"slug": site["slug"]})
    sites_table.delete_item(Key={"site_id": site_id})
    return json_response(204, {})


PLATFORM_FIELDS = ("site_id", "name", "slug", "created_by", "created_at", "updated_at", "published_at", "approval", "approved_at",
                   "approved_by", "takedown")


def _platform(email, method, site_id, body):
    """Platform admins: every club, approve new ones, take sites down and
    restore them. Anyone else: 404."""
    if email not in platform_admins():
        return json_response(404, {"error": "not found"})
    if method == "GET" and not site_id:
        clubs, kwargs = [], {}
        while True:
            page = sites_table.scan(**kwargs)
            clubs += [{k: s.get(k) for k in PLATFORM_FIELDS if k in s} for s in page.get("Items", [])]
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        clubs.sort(key=lambda s: (s.get("approval") != "pending", -(s.get("created_at") or 0)))
        return json_response(200, {"clubs": clubs})
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id and method == "PUT" else None
    if not site:
        return json_response(404, {"error": "not found"})
    action, now = body.get("action"), _now()
    name = site.get("name") or "Your club"
    admins = club_staff_emails(site_id, {"admin"})
    if action == "approve":
        sites_table.update_item(Key={"site_id": site_id}, UpdateExpression="SET approved_at = :t, approved_by = :e REMOVE approval",
                                ExpressionAttributeValues={":t": now, ":e": email})
        send_email(admins, f"{name} is approved", f"Your club can now publish its website:\n{app_link('#/')}", site=site)
    elif action == "takedown":
        reason = " ".join(str(body.get("reason") or "").split())[:500]
        if not reason:
            return json_response(400, {"error": "Say why it's taken down (the club's admins are told)."})
        sites_table.update_item(Key={"site_id": site_id}, UpdateExpression="SET takedown = :d",
                                ExpressionAttributeValues={":d": {"at": now, "by": email, "reason": reason}})
        boto3.client("lambda").invoke(FunctionName=os.environ["PUBLISH_FUNCTION_NAME"], InvocationType="Event",
                                      Payload=json.dumps({"unpublish": site_id}))
        send_email(admins, f"{name}'s website was taken down", f"Site Builder took down your club's website.\n\nReason: {reason}\n\n"
                   "Reply to this email to ask about it.", site=site)
    elif action == "restore":
        sites_table.update_item(Key={"site_id": site_id}, UpdateExpression="REMOVE takedown")
        send_email(admins, f"{name}'s website can be published again", "Publish it from the Web Builder when ready.", site=site)
    else:
        return json_response(400, {"error": "Pick approve, takedown or restore."})
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
    return json_response(200, {k: site.get(k) for k in PLATFORM_FIELDS if k in site})


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    site_id = (event.get("pathParameters") or {}).get("site_id")
    if str(event.get("routeKey", "")).split(" ")[-1].startswith("/platform"):
        return _platform(email, method, site_id, json_body(event) if method == "PUT" else {})

    if not site_id:
        if method == "GET":
            return _list_clubs(email)
        if method == "POST":
            return _create_club(email, json_body(event))
        return json_response(400, {"error": "unsupported request"})

    # Not on the club's staff looks the same as no such club.
    member = staff_member(site_id, email)
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return json_response(404, {"error": "not found"})

    site["info"] = {**(site.get("info") or {}), "timezone": club_timezone(site)}
    if method == "GET":
        teams = query_all(teams_table, site_id)
        families = query_all(families_table, site_id)
        players = [{**p, "guardians": family_guardians(families, p["player_id"])} for p in query_all(players_table, site_id)]
        roles = _roles(member)
        seasons = query_all(seasons_table, site_id)
        if not RUNS_CLUB & set(roles):
            mine = {t["team_id"] for t in teams if "coach" in roles and member["email"] in (t.get("coach_emails") or [])}
            players = [
                p if p.get("team_id") in mine else {k: v for k, v in p.items() if k not in PLAYER_PRIVATE_FIELDS}
                for p in players if "coach" not in roles or "site_builder" in roles or p.get("team_id") in mine
            ]
        return json_response(200, {
            "site": site,
            "roles": _roles(member),
            "pages": query_all(pages_table, site_id),
            "seasons": seasons,
            "teams": teams,
            "news": query_all(news_table, site_id),
            "schedule": query_all(schedule_table, site_id),
            "players": players,
            "locations": query_all(locations_table, site_id),
            "albums": query_all(albums_table, site_id),
            "sponsors": query_all(sponsors_table, site_id),
            "staff": query_all(staff_table, site_id),
            # Emails whose access an admin disabled (Edit Access).
            "blocks": query_all(blocks_table, site_id) if RUNS_CLUB & set(roles) else [],
            # The day each family sign-in email last opened the portal
            # (family Lambda): admins spot emails nobody uses (typos).
            "seen": _seen(site_id) if RUNS_CLUB & set(roles) else {},
            # Parents' records (the Parents section): admins and Club
            # Managers; Accounting reads them for Registration.
            "families": families if REGISTRATION_ROLES & set(roles) else [],
            # Registration (the registrations Lambda): the same.
            "programs": query_all(programs_table, site_id) if REGISTRATION_ROLES & set(roles) else [],
            "registrations": query_all(registrations_table, site_id) if REGISTRATION_ROLES & set(roles) else [],
            "discounts": query_all(discounts_table, site_id) if REGISTRATION_ROLES & set(roles) else [],
            # Registration blocks: open programs as the public site shows them.
            "public_programs": public_programs(query_all(programs_table, site_id), seasons),
        })

    # Club settings (name, description, icon, theme) are design: admins and
    # site builders. Deleting the club is admins only.
    roles = _roles(member)
    if method == "PUT" and not {"admin", "club_manager", "site_builder"} & set(roles):
        return json_response(403, {"error": "Only Club Managers and Web Builders can change club settings."})
    body = json_body(event) if method == "PUT" else {}
    # Club Info (identity and contacts) is admins' and Club Managers'; the
    # look is Site Builders' too. Payment methods (where families send
    # money) stay admin-only.
    if method == "PUT" and {"info", "name", "description", "logo"} & set(body) and not RUNS_CLUB & set(roles):
        return json_response(403, {"error": "Only Club Managers can change the club's info."})
    if method == "PUT" and isinstance(body.get("info"), dict) and "admin" not in roles:
        wanted, _error = _clean_payments(body["info"].get("payments"))
        if wanted != ((site.get("info") or {}).get("payments") or []):
            return json_response(403, {"error": "Only Admins change payment methods."})
        store, _error = _clean_store(body["info"].get("store"))
        if store != ((site.get("info") or {}).get("store") or []):
            return json_response(403, {"error": "Only Admins change the store."})
    if method == "DELETE" and "admin" not in roles:
        return json_response(403, {"error": "Only Admins can delete the club."})
    if method == "PUT":
        return _update_club(site, body, email)
    if method == "DELETE":
        try:
            with club_lock(sites_table, site_id, "publish_lease"), club_lock(sites_table, site_id, "page_lease"):
                return _delete_club(site, email)
        except ClubBusy:
            return json_response(409, {"error": "The site is being updated. Try again in a moment."})
    return json_response(400, {"error": "unsupported request"})
