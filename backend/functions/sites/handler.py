import gzip
import json
import os
import re
import uuid
from datetime import datetime, timezone
from urllib.parse import unquote

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import addons
import codes
import domain_buy
import domains
import entities
import manager
import plans
import prices
import purchases
import settings
import visits
import common
from common import db

api = common.Api(__name__, platform_emails=True)  # every email it sends is in Platform › Log

# Players' contact details and birth dates (see the players Lambda), and
# `guardians`, their families' people (made from Families on every GET).
# Coaches only get them for the teams they coach.
# Who reads families, programs and registrations (Parents, Registration).
REGISTRATION_ROLES = frozenset({"admin", "accounting"})
PLAYER_PRIVATE_FIELDS = ("birth_date", "email", "contact_email", "phone", "guardians")
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])

# A slug is the club's top-level folder on the sites distribution, so it
# can't collide with the folders the platform itself serves from.
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")
# Also each club's subdomain (common.site_url): names a site domain needs for itself.
RESERVED_SLUGS = {"_assets", "uploads", "assets", "api", "admin", "www", "static", "app", "auth", "mail", "email", "smtp", "ftp",
                  "help", "support", "status", "docs", "blog", "sites", "ns1", "ns2"}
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


def _zelle(method, account, item):
    """Zelle: the email or US phone registered with it, and optionally the
    link from its QR code. Returns an error or None."""
    digits = re.sub(r"[^0-9]", "", account)
    if not (common.EMAIL_RE.fullmatch(account) or (len(digits) in (10, 11) and re.fullmatch(r"[0-9 ()+.-]+", account))):
        return "Zelle needs the email or US phone number the club registered with Zelle."
    method["account"] = account
    url = str(item.get("url") or "").strip()[:1000]
    if url:
        link = LINK_RE.fullmatch(url)
        host = link.group(1).lower() if link else ""
        if not (link and url.lower().startswith("https://") and any(host == h or host.endswith("." + h) for h in ZELLE_HOSTS)):
            return "The Zelle link should be the https://enroll.zellepay.com/… link from the club's Zelle QR code."
        method["url"] = url
    return None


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
        error = _zelle(method, account, item)
        if error:
            return None, error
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
    for link in common.query_all(db.family, site_id, IndexName="by_site"):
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
        if any(d and not (len(d) == 10 and common.valid_date(d)) for d in (start, end)):
            return None, f"{name}: check its dates."
        if start and end and end < start:
            return None, f"{name}: the end date can't be before the start date."
        items.append({"item_id": item_id, "start_date": start, "end_date": end, "name": name, "price_cents": price, "sizes": sizes, "colors": colors,
                      "description": str(item.get("description") or "").strip()[:500], "image": image,
                      "on": "on" if item.get("on") == "on" else ""})
    return items, None


def _clean_settings(body, info):
    """Non-profit and EIN, analytics IDs, sport and file retention onto
    info. Returns an error or None."""
    # Non-profit status: Registration can then ask for donations; the EIN
    # (tax ID) shows with donation receipts.
    info["nonprofit"] = "on" if body.get("nonprofit") == "on" else ""
    ein = str(body.get("ein") or "").strip()
    if ein and not re.fullmatch(r"\d{2}-?\d{7}", ein):
        return "The EIN looks like 12-3456789."
    info["ein"] = ein
    # Visitor analytics on published pages (renderers re-check both).
    ga = str(body.get("analytics_ga") or "").strip().upper()
    if ga and not re.fullmatch(r"G-[A-Z0-9]{4,12}", ga):
        return "The Google Analytics ID looks like G-XXXXXXXXXX."
    pixel = str(body.get("analytics_pixel") or "").strip()
    if pixel and not re.fullmatch(r"[0-9]{6,20}", pixel):
        return "The Meta Pixel ID is a number, like 123456789012345."
    info["analytics_ga"], info["analytics_pixel"] = ga, pixel
    # What the club plays (one of CLUB_SPORTS; "" = not set).
    sport = str(body.get("sport") or "")
    if sport not in common.CLUB_SPORTS:
        return "Pick the club's sport from the list."
    info["sport"] = sport
    # Deleted files are kept FILE_KEEP_DAYS for every club now: the old
    # setting is dropped on the next save.
    info.pop("file_retention_days", None)
    return None


def _clean_info(body):
    """Club Info from a request: (info, error)."""
    if not isinstance(body, dict):
        return None, "Invalid club info."
    info = {}
    if "timezone" in body:
        if body["timezone"] not in common.CLUB_TIME_ZONES:
            return None, "Choose a U.S. club time zone."
        info["timezone"] = body["timezone"]
    email = str(body.get("email") or "").strip()[:254]
    if email and not common.EMAIL_RE.fullmatch(email):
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
    error = _clean_settings(body, info)
    if error:
        return None, error
    return info, None


def _roles(member):
    """A staff row's roles, in ROLES order (as the club list returns them)."""
    roles = common.staff_roles(member)
    return [r for r in common.ROLES if r in roles]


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
FAMILY_ROLES = ("parent", "player", "sponsor", "scorekeeper")

def _to_place(site_id, players, seasons):
    """Children whose registration was accepted but who are on no team yet
    (accepting with no team picked): what a Team Manager places (players
    Lambda). Names and what they registered for only."""
    programs = {p["program_id"]: p for p in common.query_all(db.programs, site_id)}
    unplaced = {p["player_id"]: p for p in players if not p.get("team_id")}
    found = []
    for r in common.query_all(db.registrations, site_id):
        player = unplaced.get(r.get("roster_player_id") or r.get("player_id") or "")
        if r.get("status") != "accepted" or not player:
            continue
        program = programs.get(r.get("program_id")) or {}
        division = next((d for d in program.get("divisions") or [] if d.get("division_id") == r.get("division_id")), {})
        found.append({"player_id": player["player_id"], "first_name": player.get("first_name", ""),
                      "last_name": player.get("last_name", ""), "registration_id": r["registration_id"],
                      "program": program.get("name", ""), "division": division.get("name", "")})
    return found


def _family_roles(email):
    """Find active family roles and the optional parent flag for each club."""
    children = {}
    today = datetime.now(timezone.utc).date()
    found = {}
    waiting = set()
    statement = set()  # clubs where they see a family's statement (common.sees_statement)
    for link in db.family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        site_id, kind, ref_id = link.get("site_id"), link.get("kind"), link.get("ref_id")
        if kind == "family":
            # A parent or sign-in contact, while the family may sign in.
            site = db.sites.get_item(Key={"site_id": site_id}).get("Item") or {}
            family = db.families.get_item(Key={"site_id": site_id, "family_id": ref_id}).get("Item") or {}
            signs_in = bool(site and family) and email in common.family_sign_in_emails(family)
            holds = signs_in and common.family_open(family, common.club_today(site))
            if signs_in and common.sees_statement(family, email):
                statement.add(site_id)
            if holds:
                children.setdefault(site_id, set()).update(common.family_players(family))
            elif signs_in and common.family_pending(family) and common.family_signs_in(family, common.club_today(site)):
                # Joined online, not approved yet: Registration only.
                waiting.add(site_id)
            kind = "parent"
        elif kind == "player":
            player = db.players.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item") or {}
            holds = common.lower(player.get("email")) == email and common.player_may_sign_in(player, today)
        elif kind == "sponsor":
            # Bought a sponsorship (billing Lambda): the Sponsors row says so.
            sponsor = db.sponsors.get_item(Key={"site_id": site_id, "sponsor_id": ref_id}).get("Item") or {}
            holds = str(sponsor.get("owner_email") or "").lower() == email
        elif kind == "scorekeeper":
            # Tagged on a team as its Scorekeeper (not staff): the team says so.
            team = db.teams.get_item(Key={"site_id": site_id, "team_id": ref_id}).get("Item") or {}
            holds = common.keeps_score_for(team, email)
        else:
            holds = False  # an index row from before Families
        if holds:
            found.setdefault(site_id, set()).add(kind)
    # Clubs where an admin disabled this person's access (Edit Access).
    for sid in waiting - set(found):
        found[sid] = {"parent"}
    blocked = {s for s in found if common.access_blocked(s, email)}
    return {
        sid: {"family_roles": [r for r in FAMILY_ROLES if r in kinds],
              "team_parent": bool(common.team_parent_ids(sid, email, children.get(sid))),
              # Only a family waiting for approval: Registration (and Billing) only.
              "family_pending": sid in waiting and sid not in children,
              # Billing and Cart: the original parent, or a Spouse, Mother or Father.
              "statement": sid in statement}
        for sid, kinds in found.items() if sid not in blocked
    }


def _shown_plan(site):
    """The club's plan with what its add-ons turn on, for its screens."""
    return {"plan": common.shown_plan(site)} if site.get("plan") else {}


def _list_clubs(email, me=False):
    """The caller's clubs. With `me`, {clubs, platform_admin}: Home links
    Platform without asking /platform/clubs, which is 404 for everyone else."""
    memberships = db.staff.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    family = _family_roles(email)
    clubs = []
    for member in memberships:
        if member.get("disabled") is True:
            continue  # access disabled (Edit Access)
        site = db.sites.get_item(Key={"site_id": member["site_id"]}).get("Item")
        if site:
            # Stopped for not renewing: Home says so (its Club Managers renew in My Clubs).
            clubs.append({**site, **_shown_plan(site), "roles": _roles(member), "stopped": common.club_stopped(site),
                          **family.pop(member["site_id"], {"family_roles": []})})
    # Clubs where this person is only family: just what the portal shows.
    for site_id, access in family.items():
        site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
        if site:
            # `plan`: what Home offers (a plan without the Store: no Store tool).
            public = {k: site.get(k) for k in ("site_id", "name", "slug", "logo", "theme", "info", "published_at", "updated_at")}
            public.update(_shown_plan(site))
            clubs.append({**public, "roles": [], **access})
    clubs.sort(key=lambda s: s.get("updated_at") or 0, reverse=True)
    if me:
        # `club_manager`: My Clubs, also for one whose entity has no club yet.
        manager = any("club_manager" in (c.get("roles") or []) for c in clubs) or bool(entities.managed_by(email))
        return common.json_response(200, {"clubs": clubs, "platform_admin": email in common.platform_admins(), "club_manager": manager})
    return common.json_response(200, clubs)


MAX_CLUBS_PER_ACCOUNT = int(os.environ.get("MAX_CLUBS_PER_ACCOUNT") or 3)


def _clubs_created_by(email):
    memberships = db.staff.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    count = 0
    for member in memberships:
        site = db.sites.get_item(Key={"site_id": member["site_id"]}).get("Item")
        count += bool(site and site.get("created_by") == email)
    return count


def _check_new_club(email, body, limit=True):
    """A new club's {name, slug, timezone} from a request, or an error."""
    # No limit once clubs cost real money, or for a bundle's clubs.
    if limit and email not in common.platform_admins() and not purchases.real_money() and _clubs_created_by(email) >= MAX_CLUBS_PER_ACCOUNT:
        return None, common.json_response(429, {"error": f"One account can create up to {MAX_CLUBS_PER_ACCOUNT} clubs. Contact support for more."})
    zone = body.get("timezone", common.PACIFIC)
    if zone not in common.CLUB_TIME_ZONES:
        return None, common.json_response(400, {"error": "Choose a U.S. club time zone."})
    name = str(body.get("name") or "").strip()[:100]
    slug = common.lower(body.get("slug"))
    if not name:
        return None, common.json_response(400, {"error": "Give your club a name."})
    if not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        return None, common.json_response(400, {"error": "Addresses use 1-40 lowercase letters, numbers, and dashes."})
    return {"name": name, "slug": slug, "timezone": zone}, None


def _create_club(email, body):
    # Only Club Managers create clubs (decided 2026-12-26): with a price set,
    # by buying one (purchases.py) or a Platform Admin's free set-up; without
    # one, anyone new, or a Club Manager, but not someone who is only staff
    # (an Admin) somewhere.
    free = purchases.unused_grant(email) if email not in common.platform_admins() else None
    if email not in common.platform_admins() and not free:
        if purchases.selling():
            return common.json_response(403, {"error": "Buy a club to set one up."})
        rows = db.staff.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
        if rows and not any("club_manager" in common.staff_roles(m) for m in rows):
            return common.json_response(403, {"error": "Only Club Managers set up clubs. Ask Team Manager, or buy one."})
    new, error = _check_new_club(email, body)
    if error:
        return error
    named = entities.clean_named(body, email)  # every club belongs to an entity
    name, slug, site_id = new["name"], new["slug"], str(uuid.uuid4())
    try:
        db.slugs.put_item(Item={"slug": slug, "site_id": site_id}, ConditionExpression="attribute_not_exists(slug)")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return common.json_response(409, {"error": f"The address '{slug}' is already taken."})
        raise
    # Whoever creates a club is its Club Manager, and its Admin (decided
    # 2026-12-26: only Club Managers create clubs; the Admin role doesn't).
    made = _new_club(site_id, email, name, slug, new["timezone"], theme=body.get("theme"), roles=["admin", "club_manager"])
    entities.place(made["site"], entities.resolve(email, named), email)
    made["staff"] = common.query_all(db.staff, site_id)
    if free:
        purchases.use_grant(free, site_id)
    return common.json_response(201, made)


def _new_club(site_id, email, name, slug, zone, theme=None, roles=("admin",), paid=None):
    """Makes a club whose address is already held. Returns all of it.
    `paid`: a purchase a Platform Admin approved (the club is approved with it)."""
    now, admins, roles = common.now_ms(), common.platform_admins(), list(roles)
    site = {
        "site_id": site_id,
        "name": name,
        "slug": slug,
        "description": "",
        "logo": "",
        "theme": _clean_theme(theme),
        "info": {"timezone": zone},
        "created_by": email,
        "created_at": now,
        "updated_at": now,
    }
    # With platform admins set, a new club builds freely but publishes only
    # once one approves it (publish_blocked).
    # A club whose purchase a Platform Admin approved is approved with it
    # (decided 2026-12-29), so it never waits twice.
    if paid:
        site.update(approved_at=now, approved_by=f"purchase {paid}")
    elif admins and email not in admins:
        site["approval"] = "pending"
    member = {"site_id": site_id, "email": email, "roles": roles, "name": "", "added_at": now, "added_by": email}
    pages = _club_template(site_id, name, slug)
    # The site last: without it there's no club yet (a purchase tries again).
    db.staff.put_item(Item=member)
    common.log_roles(site_id, email, [], roles, email, "Bought the club" if "club_manager" in roles else "Created the club")
    with db.pages.batch_writer() as batch:
        for page in pages:
            batch.put_item(Item=page)
    db.sites.put_item(Item=site)
    if site.get("approval") == "pending":
        common.send_email(sorted(admins), f"New club to approve: {name}",
                   f"{email} created {name} (address /{slug}/). Review it and approve or take it down:\n{common.app_link('#/platform')}")
    return {"site": site, "roles": roles, "pages": pages, "seasons": [], "teams": [], "news": [], "schedule": [], "players": [], "locations": [], "albums": [], "sponsors": [], "staff": [member], "blocks": []}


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
    return common.json_response(409, {
        "error": f"{what} was changed {'by ' + by if by else 'somewhere else'} since you opened it.",
        "conflict": True,
        "updated_by": by,
        "updated_at": site.get(at),
    })


def _club_changes(site, body):
    """(the club's fields from body, error). The slug is fixed at creation:
    changing it would move every published URL."""
    changes = {}
    if "name" in body:
        name = str(body.get("name") or "").strip()[:100]
        if not name:
            return None, "Give your club a name."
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
            return None, error
        info.setdefault("timezone", common.club_timezone(site))
        changes["info"] = info
    return changes, None


def _update_club(site, body, email=""):
    groups = [g for g, fields in (("theme", ("theme",)), ("info", CLUB_INFO_FIELDS)) if set(fields) & set(body)]
    for group in groups:
        at, _by, base, _what = VERSIONS[group]
        if base in body and body.get(base) != site.get(at):
            return _version_conflict(site, group)
    changes, error = _club_changes(site, body)
    if error:
        return common.json_response(400, {"error": error})
    now = common.now_ms()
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
        db.sites.update_item(**update)
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        stored = db.sites.get_item(Key={"site_id": site["site_id"]}).get("Item") or site
        clashed = next((g for g in groups if stored.get(VERSIONS[g][0]) != site.get(VERSIONS[g][0])), groups[0])
        return _version_conflict(stored, clashed)
    site.update(changes)
    # Club Info is live: the published site follows it (the look waits for Publish).
    if set(CLUB_INFO_FIELDS) & set(body):
        common.refresh_site(site["site_id"])
    return common.json_response(200, {**site, **_shown_plan(site)})


def _delete_prefix(prefix):
    paginator = s3.get_paginator("list_objects_v2")
    for result in paginator.paginate(Bucket=common.SITES_BUCKET, Prefix=prefix):
        objects = [{"Key": o["Key"]} for o in result.get("Contents", [])]
        if objects:
            s3.delete_objects(Bucket=common.SITES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _delete_versions(prefix):
    """Every version (and delete marker) of the club's player files."""
    paginator = s3.get_paginator("list_object_versions")
    for result in paginator.paginate(Bucket=common.FILES_BUCKET, Prefix=prefix):
        objects = [{"Key": v["Key"], "VersionId": v["VersionId"]} for v in result.get("Versions", []) + result.get("DeleteMarkers", [])]
        if objects:
            s3.delete_objects(Bucket=common.FILES_BUCKET, Delete={"Objects": objects, "Quiet": True})


def _archive_audit(site, actor):
    """Before a club is deleted: its whole audit log, plus who deleted it,
    as gzipped JSON Lines in the private files bucket at
    archives/<site_id>/audit-<time>.jsonl.gz (outside files/<site_id>/, so
    the deletion doesn't remove it; kept until someone deletes it by hand)."""
    site_id = site["site_id"]
    now = datetime.now(timezone.utc)
    # Role changes (common.log_roles) too, in their own partition.
    rows = common.query_all(db.audit, site_id) + common.query_all(db.audit, site_id + common.ROLE_LOG)
    rows += common.query_all(db.audit, site_id + common.PLATFORM_LOG)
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
        return common.json_response(500, {"error": "Couldn't archive the club's activity log, so nothing was deleted. Try again."})
    _delete_prefix(f"{site['slug']}/")
    _delete_prefix(f"uploads/{site_id}/")  # its public uploads (older ones under a person's folder stay)
    tables = (
        (db.pages, "page_id"),
        (db.seasons, "season_id"),
        (db.teams, "team_id"),
        (db.news, "post_id"),
        (db.schedule, "game_id"),
        (db.published_pages, "page_id"),
        (db.players, "player_id"),
        (db.families, "family_id"),
        (db.locations, "location_id"),
        (db.albums, "album_id"),
        (db.sponsors, "sponsor_id"),
        (db.player_files, "file_id"),
        (db.file_log, "log_id"),
        (db.access_blocks, "email"),
        (db.programs, "program_id"),
        (db.registrations, "registration_id"),
        (db.messages, "msg_key"),
        (db.signups, "sheet_id"),
        (db.outbox, "outbox_id"),
        (db.people, "person_id"),
        (db.bill_schedules, "schedule_id"),
        (db.carts, "email"),
        (db.ledger, "entry_id"),
        (db.payments, "payment_id"),
        (db.discounts, "code"),
        (db.audit, "log_id"),
        (db.contact_prefs, "address"),
        (db.uploads, "upload_key"),
        (db.staff, "email"),
    )
    for table, sort_key in tables:
        with table.batch_writer() as batch:
            for item in common.query_all(table, site_id):
                batch.delete_item(Key={"site_id": site_id, sort_key: item[sort_key]})
    with db.audit.batch_writer() as batch:
        for part in (site_id + common.ROLE_LOG, site_id + common.PLATFORM_LOG):
            for item in common.query_all(db.audit, part):
                batch.delete_item(Key={"site_id": part, "log_id": item["log_id"]})
    alternate = site_id + "#alternate"
    with db.published_pages.batch_writer() as batch:
        for page in common.query_all(db.published_pages, alternate, ConsistentRead=True):
            batch.delete_item(Key={"site_id": alternate, "page_id": page["page_id"]})
    with db.family.batch_writer() as batch:
        for link in common.query_all(db.family, site_id, IndexName="by_site"):
            batch.delete_item(Key={"email": link["email"], "link": link["link"]})
    _delete_versions(f"files/{site_id}/")
    db.slugs.delete_item(Key={"slug": site["slug"]})
    domains.release(site, deleting=True)
    db.sites.delete_item(Key={"site_id": site_id})
    return common.json_response(204, {})


PLATFORM_FIELDS = ("site_id", "name", "slug", "created_by", "created_at", "updated_at", "published_at", "approval", "approved_at",
                   "approved_by", "takedown", "paid_through", "subscription_canceled", "stopped_at", "plan", "entity_id", "bundle",
                   "visits")


def _scan(table):
    kwargs = {}
    while True:
        page = table.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _platform_club(site, staff):
    """A club as platform admins see it: PLATFORM_FIELDS and its Club
    Managers, from the club's `staff` rows (nobody else on them)."""
    managers = [{"email": m["email"], "name": m.get("name") or "", "admin": "admin" in common.staff_roles(m),
                 "only": len(common.staff_roles(m)) == 1, "disabled": m.get("disabled") is True}
                for m in staff if "club_manager" in common.staff_roles(m)]
    return {**{k: site.get(k) for k in PLATFORM_FIELDS if k in site}, "managers": sorted(managers, key=lambda m: m["email"]),
            # The live website's address (its own domain once live), while it's published.
            **({"url": common.site_url(site["slug"], common.live_domain(site))} if site.get("published_at") and site.get("slug") else {}),
            # unpaid (no subscription), paid, due, grace, stopped
            "subscription": purchases._status(site)}


def _unpublish(site_id):
    boto3.client("lambda").invoke(FunctionName=os.environ["PUBLISH_FUNCTION_NAME"], InvocationType="Event",
                                  Payload=json.dumps({"unpublish": site_id}))


@api.job("subscriptions_daily")
def subscriptions_daily(event):
    """The daily subscription check (EventBridge), and own domains: delete
    released ones, re-check those waiting for DNS."""
    done = purchases.daily(_scan, _unpublish, _delete_club)
    done = done if isinstance(done, dict) else {"subscriptions": done}
    try:  # clubs near their plan's limits: their Club Managers are told
        done["limits"] = manager.limits_daily(_scan)
    except Exception as error:  # noqa: BLE001 - subscriptions are done
        print(f"limits daily: {error}")
    try:
        return {**done, "domains": domains.daily(_scan)}
    except Exception as error:  # subscriptions are done: report, don't fail them
        print(f"domains daily: {error}")
        return done


@api.job("visits_daily")
def visits_daily(event):
    """Daily (EventBridge): club website visits from the sites distribution's logs."""
    return visits.daily(_scan)


@api.route("GET /sites/{site_id}/usage", who=common.staff(error="Only Admins see the website's visits and space."))
def club_usage(req):
    """Club Info › Usage: the website's visits and the album space, totals
    and album by album (Content › Photos shows each album's)."""
    s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
    catalog = common.album_catalog(req.site_id, s3)
    limit = int(common.plan_limits(req.site)["storage_gb"] or 0) * common.GB
    return 200, {"visits": visits.report(req.site_id), "space": {**catalog, "used_bytes": catalog["total"], "limit_bytes": limit}}


# --- platform admins ---


def _platform_admin(req):
    """`who`: Platform Admins; anyone else sees nothing here."""
    if req.email not in common.platform_admins():
        raise common.NotFound()


@api.route("GET /platform/clubs", who=_platform_admin)
def platform_clubs(req):
    """Every club with its Club Managers."""
    sites = list(_scan(db.sites))
    entities.ensure_all(sites)  # entities from before their Club Managers were their own
    staff = {}
    for m in _scan(db.staff):
        if "club_manager" in common.staff_roles(m):
            staff.setdefault(m["site_id"], []).append(m)
    clubs = [_platform_club(s, staff.get(s["site_id"], [])) for s in sites]
    clubs.sort(key=lambda s: (s.get("approval") != "pending", -(s.get("created_at") or 0)))
    # Purchases waiting for a Platform Admin (Purchases), so Clubs can say so.
    waiting = sum(1 for p in _scan(db.club_purchases) if p.get("status") == "pending")
    return 200, {"clubs": clubs, "entities": entities.all_entities(), "entity_kinds": common.ENTITY_KINDS, "purchases_waiting": waiting}


@api.route("GET /platform/clubs/{site_id}", who=_platform_admin)
def platform_club(req):
    """One club: its plan or bundle, Club Managers, purchases and codes."""
    site = common.club_exists(req)
    return 200, {"club": _platform_club(site, common.query_all(db.staff, req.site_id)), **purchases.club_history(site, _scan),
                 "visits": visits.report(site["site_id"]), "settings": settings.current(site), "log": settings.log(site["site_id"])}


@api.route("POST /platform/entities", who=_platform_admin)
def create_entity(req):
    row = entities.create(req.body, req.email)
    common.log_platform_wide("entity_create", req.email, entity=row["name"])
    return 201, row


@api.route("PUT /platform/entities/{entity_id}", who=_platform_admin)
def update_entity(req):
    row = entities.update(req.params["entity_id"], req.body, req.email)
    common.log_platform_wide("entity_update", req.email, entity=row["name"])
    return 200, row


@api.route("DELETE /platform/entities/{entity_id}", who=_platform_admin)
def delete_entity(req):
    name = (entities.get(req.params["entity_id"]) or {}).get("name", "")
    entities.delete(req.params["entity_id"], list(_scan(db.sites)))
    common.log_platform_wide("entity_delete", req.email, entity=name)
    return 204, {}


@api.route("POST /platform/entities/{entity_id}/managers", who=_platform_admin)
def add_entity_manager(req):
    """Club Manager (and Admin) of every club of the entity."""
    out = entities.add_manager(req.params["entity_id"], req.body, req.email)
    common.log_platform_wide("manager_add", req.email, entity=(entities.get(req.params["entity_id"]) or {}).get("name", ""),
                             person=common.lower(req.body.get("email")))
    return 200, out


@api.route("DELETE /platform/entities/{entity_id}/managers/{email}", who=_platform_admin)
def remove_entity_manager(req):
    who = unquote(req.params["email"])
    out = entities.remove_manager(req.params["entity_id"], who, req.email)
    common.log_platform_wide("manager_remove", req.email, entity=(entities.get(req.params["entity_id"]) or {}).get("name", ""), person=common.lower(who))
    return 200, out


def _entity_manager(req):
    """`who`: the entity's own Club Managers (My Clubs)."""
    if req.email not in entities.emails(entities.ensure(entities.get(req.params["entity_id"]))):
        raise common.NotFound()


@api.route("POST /entities/{entity_id}/managers", who=_entity_manager)
def add_my_entity_manager(req):
    return 200, entities.add_manager(req.params["entity_id"], req.body, req.email)


@api.route("DELETE /entities/{entity_id}/managers/{email}", who=_entity_manager)
def remove_my_entity_manager(req):
    return 200, entities.remove_manager(req.params["entity_id"], unquote(req.params["email"]), req.email)


def _set_entity(site, body, actor):
    """Puts the club, and the rest of its bundle, in an entity, which needs
    a Club Manager: its Club Managers become the clubs'."""
    entity = entities.ensure(entities.get(str(body.get("entity_id") or "")))
    if not entity:
        raise common.Bad("Pick an entity from the list: every club belongs to one.")
    if not entities.emails(entity):
        raise common.Bad(f"Add a Club Manager to {entity['name']} first (Platform › Management).")
    bundle = purchases._bundle_of(site)
    for club in purchases._bundle_clubs(bundle) if bundle else [site]:
        entities.place(club, entity, actor)


@api.route("PUT /platform/clubs/{site_id}", who=_platform_admin)
def platform_change(req):
    """Approve new clubs, take sites down and restore them, subscriptions,
    which entity a club belongs to, and its settings by hand (settings.py).
    Each is in the club's platform log."""
    site, site_id, email, body = common.club_exists(req), req.site_id, req.email, req.body
    action, now = body.get("action"), common.now_ms()
    name, site_entity = site.get("name") or "Your club", site.get("entity_id")
    admins = common.club_staff_emails(site_id, {"admin"})
    if action == "approve":
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET approved_at = :t, approved_by = :e REMOVE approval",
                                ExpressionAttributeValues={":t": now, ":e": email})
        common.send_email(admins, f"{name} is approved", f"Your club can now publish its website:\n{common.app_link('#/')}", site=site)
    elif action == "takedown":
        reason = " ".join(str(body.get("reason") or "").split())[:500]
        if not reason:
            raise common.Bad("Say why it's taken down (the club's admins are told).")
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET takedown = :d",
                                ExpressionAttributeValues={":d": {"at": now, "by": email, "reason": reason}})
        boto3.client("lambda").invoke(FunctionName=os.environ["PUBLISH_FUNCTION_NAME"], InvocationType="Event",
                                      Payload=json.dumps({"unpublish": site_id}))
        common.send_email(admins, f"{name}'s website was taken down", f"Team Manager took down your club's website.\n\nReason: {reason}\n\n"
                   "Reply to this email to ask about it.", site=site)
    elif action == "restore":
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="REMOVE takedown")
        common.send_email(admins, f"{name}'s website can be published again", "Publish it from the Web Builder when ready.", site=site)
    elif action == "cancel_subscription":
        # No more renewals: the paid year stays, then grace, stopped, deleted.
        reason = " ".join(str(body.get("reason") or "").split())[:500]
        if not reason:
            raise common.Bad("Say why it's canceled (the Club Managers are told).")
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET subscription_canceled = :c",
                                ExpressionAttributeValues={":c": {"at": now, "by": email, "reason": reason}})
        common.send_email(common.club_staff_emails(site_id, {"club_manager"}), f"{name}'s subscription was canceled",
                   f"Team Manager canceled {name}'s yearly subscription, so it can't be renewed. Reason: {reason}\n\n"
                   f"It works until {site.get('paid_through') or 'its paid year ends'}. Reply to this email to ask about it.", site=site)
    elif action == "resume_subscription":
        db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="REMOVE subscription_canceled")
    elif action == "entity":
        _set_entity(site, body, email)
    elif action == "settings":
        settings.change(site, body, email)  # logs each club it changes
    else:  # Club Managers are the entity's (Platform › Management)
        return common.json_response(400, {"error": "Pick approve, takedown, restore, cancel_subscription, resume_subscription, entity or settings."})
    if action != "settings":
        moved = [{"what": "Organization", "before": (entities.get(site_entity) or {}).get("name", "None"),
                  "after": (entities.get(body.get("entity_id")) or {}).get("name", "")}] if action == "entity" else []
        common.log_platform(site_id, email, action, " ".join(str(body.get("reason") or "").split())[:500], moved, club=site.get("name", ""))
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    return 200, _platform_club(site, common.query_all(db.staff, site_id))


@api.route("GET /platform/codes", who=_platform_admin)
def platform_codes(req):
    """Platform › Discount codes: discount codes for buying a club."""
    return 200, codes.overview()


@api.route("POST /platform/codes", who=_platform_admin)
def create_code(req):
    row = codes.create(req.body, req.email, plans.ids(), addons.ids())
    common.log_platform_wide("code_create", req.email, code=req.body.get("code") or "")
    return 201, row


@api.route("PUT /platform/codes/{code}", who=_platform_admin)
def update_code(req):
    row = codes.update(req.params["code"], req.body, req.email, plans.ids(), addons.ids())
    common.log_platform_wide("code_update", req.email, code=req.params["code"], fields=sorted(req.body))
    return 200, row


@api.route("GET /platform/log", who=_platform_admin)
def platform_log(req):
    """Platform › Log: what Platform Admins did and every email the platform
    sent, newest first, a page at a time (`?before=` the last log_id)."""
    return 200, common.platform_log(req.query.get("before", ""))


@api.route("GET /platform/purchases", who=_platform_admin)
def platform_purchases(req):
    """Platform › Management: every purchase and free set-up."""
    return 200, purchases.platform_overview(_scan)


@api.route("PUT /platform/purchases/{purchase_id}", who=_platform_admin)
def change_purchase(req):
    """Refund a paid purchase; approve, decline or mark paid (check or cash)
    one waiting for approval."""
    body, purchase_id, action = req.body, req.params["purchase_id"], req.body.get("action")
    if action == "refund":
        return purchases.refund(body.get("email"), purchase_id, body, req.email)
    if action == "approve":
        return purchases.approve(body.get("email"), purchase_id, req.email)
    if action == "decline":
        return purchases.decline(body.get("email"), purchase_id, body, req.email)
    if action == "paid":
        return purchases.paid_offline(body.get("email"), purchase_id, body, req.email, _new_club)
    raise common.Bad("Pick refund, approve, decline or paid.")


@api.route("GET /platform/plans", who=_platform_admin)
def platform_plans(req):
    """Platform › Bundles: every plan, on sale or not, and the choices."""
    return 200, plans.overview()


@api.route("POST /platform/plans", who=_platform_admin)
def create_plan(req):
    row = plans.create(req.body, req.email)
    common.log_platform_wide("plan_create", req.email, plan=row.get("name", ""))
    return 201, row


@api.route("PUT /platform/plans/{plan_id}", who=_platform_admin)
def update_plan(req):
    row = plans.update(req.params["plan_id"], req.body, req.email)
    common.log_platform_wide("plan_update", req.email, plan=row.get("name", "") if isinstance(row, dict) else "", fields=sorted(req.body))
    return 200, row


@api.route("DELETE /platform/plans/{plan_id}", who=_platform_admin)
def delete_plan(req):
    plans.delete(req.params["plan_id"])
    common.log_platform_wide("plan_delete", req.email, plan=req.params["plan_id"])
    return 204, {}


@api.route("PUT /platform/plan-order", who=_platform_admin)
def order_plans(req):
    return 200, plans.reorder(req.body, req.email)


@api.route("PUT /platform/prices", who=_platform_admin)
def save_prices(req):
    """Platform › Default prices (GET /platform/plans has them)."""
    out = prices.save(req.body, req.email)
    common.log_platform_wide("prices", req.email, fields=sorted(req.body))
    return 200, out


@api.route("GET /platform/addons", who=_platform_admin)
def platform_addons(req):
    """The items clubs can buy, from default prices (addons.py): for discount codes."""
    return 200, addons.overview()


@api.route("POST /platform/grants", who=_platform_admin)
def grant(req):
    """Lets someone set up a club free."""
    return purchases.grant(req.body.get("email"), req.email)


# --- buying a club: everyone sees and pays only their own (purchases.py) ---


@api.route("GET /plans", who=common.PUBLIC)
def plans_on_sale(req):
    """The plans on sale, for the signed-out page (Buy a club): names,
    prices and what's included, nothing else."""
    return 200, purchases.public_offer()


@api.route("GET /purchases", who=common.SIGNED_IN)
def my_purchases(req):
    return purchases.overview(req.email, _new_club)


@api.route("POST /purchases", who=common.SIGNED_IN)
def start_purchase(req):
    return purchases.start(req.email, req.body, _check_new_club)


@api.route("GET /purchases/{purchase_id}", who=common.SIGNED_IN)
def read_purchase(req):
    return purchases.read(req.email, req.params["purchase_id"], _new_club)


@api.route("POST /purchases/{purchase_id}/clubs", who=common.SIGNED_IN)
def bundle_club(req):
    """Sets up another club of a bundle they bought (My Clubs)."""
    return purchases.add_club(req.email, req.params["purchase_id"], req.body, _check_new_club, _new_club)


@api.route("POST /purchases/{purchase_id}/code", who=common.SIGNED_IN)
def purchase_code(req):
    """A discount code on the checkout page (or "" to take it off)."""
    return purchases.apply_code(req.email, req.params["purchase_id"], req.body)


@api.route("POST /purchases/{purchase_id}/pay", who=common.SIGNED_IN)
def pay_purchase(req):
    return purchases.pay(req.email, req.params["purchase_id"], req.body, _new_club)


@api.route("POST /stripe/webhook", who=common.PUBLIC)
def stripe_webhook(req):
    """Stripe's events about club purchases (no sign-in: checked by their
    signature, payments.StripeProvider.verify)."""
    return purchases.stripe_webhook(req.event, _new_club)


# --- one club in My Clubs (manager.py) ---


def _club_manager(req):
    """`who`: the club's Club Managers, from the Staff row itself (so a
    stopped club still opens), and Platform Admins."""
    site = common.club_exists(req)
    if not manager.may_manage(req.email, site):
        raise common.NotFound()
    return site


@api.route("GET /manager/clubs/{site_id}", who=_club_manager)
def managed_club(req):
    return 200, manager.detail(req.site)


@api.route("POST /manager/clubs/{site_id}/domain/search", who=_club_manager)
def club_domain_search(req):
    """Add-Ons › Purchase domain name: which endings of a name are free, and
    Route 53's yearly price for each."""
    return 200, domain_buy.quote(req.body.get("name"))


@api.route("PUT /manager/clubs/{site_id}/website", who=_club_manager)
def club_website(req):
    return manager.set_offline(req.site, req.body, req.email)


# --- clubs ---


@api.route("GET /sites", who=common.SIGNED_IN)
def my_clubs(req):
    return _list_clubs(req.email, me=req.query.get("me") == "1")


@api.route("POST /sites", who=common.SIGNED_IN)
def create(req):
    return _create_club(req.email, req.body)


def _staff_member(req):
    """`who`: anyone on the club's staff; the route checks the roles."""
    req.member = common.staff_member(req.site_id, req.email)
    if req.member is None:
        raise common.NotFound()
    req.roles = _roles(req.member)
    site = common.club_exists(req)
    site["info"] = {**(site.get("info") or {}), "timezone": common.club_timezone(site)}
    return site


def _plan_check(site):
    """Admins' clean-up card on Home: where the club is over its own plan
    (its limits shrank) or over the smaller plan a Club Manager picked
    (`plan_cleanup`, purchases._wants_smaller). None when there's nothing."""
    current, wanted = site.get("plan"), site.get("plan_cleanup")
    if not current and not wanted:
        return None
    limits = {name: common.with_addons({**common.PLAN_LIMITS, **p.get("limits", {})}, site)
              for name, p in (("current", current), ("wanted", wanted)) if p}
    usage = common.plan_usage(site, s3 if common.needs_storage(*limits.values()) else None)
    out = {name: {"plan_id": p.get("plan_id"), "name": p.get("name"), "over": common.over_plan(limits[name], usage)}
           for name, p in (("current", current), ("wanted", wanted)) if p}
    if current:  # near or at a limit (not over): Needs you says so before it's full
        out["current"]["near"] = [r for r in common.usage_levels(limits["current"], usage) if r["level"] and r["used"] <= r["limit"]]
    if not wanted and not out["current"]["over"] and not out["current"]["near"]:
        return None
    return {**out, "usage": usage}


@api.route("GET /sites/{site_id}", who=_staff_member)
def read(req):
    site, site_id, member, roles = req.site, req.site_id, req.member, req.roles
    teams = common.query_all(db.teams, site_id)
    families = common.query_all(db.families, site_id)
    players = [{**p, "guardians": common.family_guardians(families, p["player_id"])} for p in common.query_all(db.players, site_id)]
    seasons = common.query_all(db.seasons, site_id)
    to_place = []
    if not common.RUNS_CLUB & set(roles):
        # Coaches and Team Managers: their teams' private details and
        # guardians; only those teams' players at all, unless they also
        # build the website (which shows every roster).
        mine = {t["team_id"] for t in teams
                if common.coaches_team(t, member["email"], roles) or common.manages_team(t, member["email"], roles)}
        limited = bool({"coach", "team_manager"} & set(roles)) and "site_builder" not in roles
        if "team_manager" in roles and mine:
            to_place = _to_place(site_id, players, seasons)
        players = [
            p if p.get("team_id") in mine else {k: v for k, v in p.items() if k not in PLAYER_PRIVATE_FIELDS}
            for p in players if not limited or p.get("team_id") in mine
        ]
    return 200, {
        # The domain without CloudFront's ids; whether the plan offers one.
        "site": {**{k: v for k, v in site.items() if k != "domain"}, **_shown_plan(site), "domain": domains.view(site),
                 "domain_options": domains.options(site) if common.RUNS_CLUB & set(roles) else None,
                 # Who'd own a domain registered for it (Web address).
                 "entity_name": (entities.get(site.get("entity_id")) or {}).get("name", "") if common.RUNS_CLUB & set(roles) else ""},
        "roles": roles,
        "pages": common.query_all(db.pages, site_id),
        "seasons": seasons,
        "teams": teams,
        "news": common.query_all(db.news, site_id),
        "schedule": common.query_all(db.schedule, site_id),
        "players": players,
        "locations": common.query_all(db.locations, site_id),
        "albums": common.query_all(db.albums, site_id),
        "sponsors": common.query_all(db.sponsors, site_id),
        "staff": common.query_all(db.staff, site_id),
        # Emails whose access an admin disabled (Edit Access).
        "blocks": common.query_all(db.access_blocks, site_id) if common.RUNS_CLUB & set(roles) else [],
        # The day each family sign-in email last opened the portal
        # (family Lambda): admins spot emails nobody uses (typos).
        "seen": _seen(site_id) if common.RUNS_CLUB & set(roles) else {},
        # Over the plan, or the smaller one picked (Home's clean-up card).
        "plan_check": _plan_check(site) if common.RUNS_CLUB & set(roles) else None,
        # Parents' records (the Parents section): admins and Club
        # Managers; Accounting reads them for Registration.
        "families": families if REGISTRATION_ROLES & set(roles) else [],
        # Registration (the registrations Lambda): the same.
        "programs": common.query_all(db.programs, site_id) if REGISTRATION_ROLES & set(roles) else [],
        "registrations": common.query_all(db.registrations, site_id) if REGISTRATION_ROLES & set(roles) else [],
        "discounts": common.query_all(db.discounts, site_id) if REGISTRATION_ROLES & set(roles) else [],
        # Registration blocks: open programs as the public site shows them.
        "public_programs": common.public_programs(common.query_all(db.programs, site_id), seasons),
        # Team Managers: accepted children on no team yet, to place.
        "to_place": to_place,
    }


@api.route("PUT /sites/{site_id}", who=_staff_member)
def update(req):
    """Club settings (name, description, icon, theme) are design: admins and
    Team Managers. Club Info (identity and contacts) is admins' and Club
    Managers'. Payment methods (where families send money) stay admin-only."""
    site, body, roles = req.site, req.body, set(req.roles)
    if not {"admin", "site_builder"} & roles:
        raise common.Forbidden("Only Club Managers and Web Builders can change club settings.")
    if {"info", "name", "description", "logo"} & set(body) and not common.RUNS_CLUB & roles:
        raise common.Forbidden("Only Club Managers can change the club's info.")
    if "theme" in body and body["theme"] != site.get("theme"):
        common.plan_has(site, "site_builder")  # the Website Style
    if isinstance(body.get("info"), dict) and not common.plan_limits(site)["store"]:
        wanted, _error = _clean_store(body["info"].get("store"))
        if wanted != ((site.get("info") or {}).get("store") or []):
            common.plan_has(site, "store")
    if isinstance(body.get("info"), dict) and "admin" not in roles:
        wanted, _error = _clean_payments(body["info"].get("payments"))
        if wanted != ((site.get("info") or {}).get("payments") or []):
            raise common.Forbidden("Only Admins change payment methods.")
        store, _error = _clean_store(body["info"].get("store"))
        if store != ((site.get("info") or {}).get("store") or []):
            raise common.Forbidden("Only Admins change the store.")
    return _update_club(site, body, req.email)


@api.route("DELETE /sites/{site_id}", who=_staff_member)
def delete(req):
    if "admin" not in req.roles:
        raise common.Forbidden("Only Admins can delete the club.")
    try:
        with common.club_lock(db.sites, req.site_id, "publish_lease"), common.club_lock(db.sites, req.site_id, "page_lease"):
            return _delete_club(req.site, req.email)
    except common.ClubBusy:
        raise common.Conflict("The site is being updated. Try again in a moment.") from None


# --- the club's own domain (Club Info › Web address; domains.py) ---


def _runs_club(req):
    if not common.RUNS_CLUB & set(req.roles):
        raise common.Forbidden("Only Admins change the website's address.")


@api.route("PUT /sites/{site_id}/domain", who=_staff_member)
def connect_domain(req):
    _runs_club(req)
    return 200, {"domain": domains.connect(req.site, req.body, req.email)}


@api.route("POST /sites/{site_id}/domain/search", who=_staff_member)
def search_domain(req):
    _runs_club(req)
    return 200, domain_buy.search(req.site, req.body)


@api.route("POST /sites/{site_id}/domain/register", who=_staff_member)
def register_domain(req):
    _runs_club(req)
    # Owned by the club's organization, from Club Info; the address may come in parts.
    body = {**req.body, "contact": domain_buy.owner(req.site, req.email, req.body.get("contact"))}
    return 200, {"domain": domain_buy.register(req.site, body, req.email)}


@api.route("POST /sites/{site_id}/domain/check", who=_staff_member)
def check_domain(req):
    _runs_club(req)
    return 200, {"domain": domains.check(req.site)}


@api.route("DELETE /sites/{site_id}/domain", who=_staff_member)
def remove_domain(req):
    _runs_club(req)
    if not isinstance(req.site.get("domain"), dict):
        raise common.NotFound()
    domains.release(req.site)
    return 204, {}


handler = api
