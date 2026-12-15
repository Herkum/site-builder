import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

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
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])
file_log_table = dynamodb.Table(os.environ["FILE_LOG_TABLE_NAME"])
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])
FILES_BUCKET = os.environ["FILES_BUCKET"]

# Players' contact details and birth dates (see the players Lambda). Coaches
# only get them for the teams they coach.
PLAYER_PRIVATE_FIELDS = ("birth_date", "email", "phone", "guardians")
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])
SITES_BUCKET = os.environ["SITES_BUCKET"]
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# A slug is the club's top-level folder on the sites distribution, so it
# can't collide with the folders the platform itself serves from.
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")
RESERVED_SLUGS = {"_assets", "uploads", "assets", "api", "admin", "www", "static"}
# Website Style. Stored as short strings; the renderers accept only their
# listed choices or a hex color for each (STYLE_VARS, LAYOUT_DEFAULTS), so
# nothing stored here reaches a page as raw CSS.
THEME_KEYS = (
    "primary", "background", "text", "secondary", "surface", "on_primary", "fonts", "nav", "heading_font", "body_font",
    "body_size", "h1_size", "h2_size", "h3_size", "h1_weight", "h2_weight", "h3_weight", "h1_font", "h2_font", "h3_font",
    "h1_case", "h2_case", "h3_case", "heading_spacing", "h1_color", "h2_color", "h3_color", "link_color", "link_underline",
    "button_color", "button_text_color", "button_shape", "button_case",
    "tag_game_color", "tag_result_color", "tag_practice_color", "tag_event_color", "tag_news_color", "tag_text_color",
    "filter_color", "filter_text_color", "title_weight", "title_font", "title_case", "title_color",
    "h1_spacing", "h2_spacing", "h3_spacing", "title_spacing", "h1_scale", "h2_scale", "h3_scale",
    "block_align", "block_width", "block_spacing", "block_position",
    "header_style", "header_logo_size", "header_tagline", "footer_contact", "footer_socials",
    "header_custom", "header_bg", "header_text", "header_title_size", "header_title_align", "header_icon", "header_icon_size", "header_icon_place",
    "header_links", "header_signin", "header_signin_label", "header_fixed", "toc",
)
# Theme values are short choices (32 characters is plenty), except these
# texts, which the renderers escape.
THEME_TEXT_LIMITS = {"header_tagline": 120}

# Club Info (admins): how to reach the club, for members in the app and for
# the website's {{club.*}} tags. Live data, not a draft setting: saving it
# refreshes the published site. Socials must be on the network's own site.
# "mailing_address" is the mailing address; "street_address" where the club is.
# privacy and terms are the club's own policy texts (Markdown), each
# published as a page linked from the footer.
INFO_TEXT = {"phone": 40, "street_address": 300, "mailing_address": 300, "privacy": 30000, "terms": 30000}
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

# Club Info "Payment methods": how people can pay the club, and what each
# is for. The platform takes no money. Venmo, Cash App, and PayPal have
# standard payment links, so only the name is saved (no @, $, or
# paypal.me/) and the renderers build the link from it; Zelle saves the
# email or phone registered with it (it has no link), a check who it's
# payable to (mailed to Club Info's mailing address), and a payment link
# (Stripe, Square, a donation site) its own https URL and a name.
PAYMENT_KINDS = ("venmo", "paypal", "zelle", "cashapp", "check", "link")
# The apps' own QR codes, uploaded as images; Zelle's link is the one its
# QR code opens (enroll.zellepay.com/qr-codes?data=...).
PAYMENT_QR_KINDS = ("venmo", "paypal", "zelle", "cashapp")
ZELLE_HOSTS = ("zellepay.com",)
PAYMENT_PURPOSES = ("support", "donation")
MAX_PAYMENTS = 10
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


def _refresh_site(site_id):
    """Asks the publish Lambda to bring the club's live site up to date (it
    republishes only if what the site shows changed). A failure must not
    fail the save: the nightly check catches up."""
    try:
        lambda_client.invoke(FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


def _clean_info(body):
    """Club Info from a request: (info, error)."""
    if not isinstance(body, dict):
        return None, "Invalid club info."
    info = {}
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
    return info, None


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
    """A staff row's roles, in ROLES order. Rows written before people could
    hold several roles have a single `role` instead of `roles`."""
    if not member:
        return []
    roles = member.get("roles") if isinstance(member.get("roles"), list) else [member.get("role")]
    return [r for r in ROLES if r in roles]



def _body(event):
    # parse_float=Decimal: DynamoDB rejects Python floats.
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _now():
    return int(time.time() * 1000)


def _query_all(table, site_id, **extra):
    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id), **extra}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return items
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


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
            _block("feed", heading="Upcoming games", team="", types=["games", "practices", "events"], layout="cards", limit="3",
                   moreText="Full schedule", moreUrl=link("schedule")),
            _block("feed", heading="Latest news", team="", team_filter="off", types=["events", "news"], layout="featured", limit="4",
                   moreText="All news & events", moreUrl=link("news")),
            _block("content", layout_align="center", layout_background="light", heading="Join us this season", text="Registration is open for players of all levels.",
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
            _block("content", layout_align="center", layout_background="light", heading="Become a sponsor", text="Sponsorships help cover uniforms, gym time, and tournament fees.",
                   buttonText="Get in touch", buttonUrl=link("about")),
        ]),
        ("Team Store", "store", [
            _block("content", layout_align="center", layout_background="light", heading="Team store", text="Uniforms, warm-ups, and fan gear.",
                   buttonText="Visit the store", buttonUrl="#"),
        ]),
        ("Donate", "donate", [
            _block("content", layout_align="center", layout_background="light", heading="Support the club", text="Donations keep fees low and help every player take part.",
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
FAMILY_ROLES = ("parent", "team_parent", "player")
SIGN_IN_AGE = 13  # younger players need a parent's approval (COPPA)


def _age(birth_date, today):
    try:
        born = datetime.strptime(str(birth_date), "%Y-%m-%d").date()
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def _player_may_sign_in(player, today):
    """A player signs in at 13 or older, or younger once a parent approves.
    No birth date counts as younger."""
    age = _age(player.get("birth_date") or "", today)
    return (age is not None and age >= SIGN_IN_AGE) or player.get("sign_in_allowed") is True


def _family_roles(email):
    """{site_id: [family roles]} for this email. The index only finds
    candidates: each is re-checked against the player or team row."""
    today = datetime.now(timezone.utc).date()
    found = {}
    for link in family_table.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        site_id, kind, ref_id = link.get("site_id"), link.get("kind"), link.get("ref_id")
        if kind == "team_parent":
            team = teams_table.get_item(Key={"site_id": site_id, "team_id": ref_id}).get("Item") or {}
            holds = email in (team.get("team_parent_emails") or [])
        else:
            player = players_table.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item") or {}
            if kind == "parent":
                holds = email in {str(g.get("email") or "").strip().lower() for g in player.get("guardians") or []}
            else:
                holds = str(player.get("email") or "").strip().lower() == email and _player_may_sign_in(player, today)
        if holds:
            found.setdefault(site_id, set()).add(kind)
    # Clubs where an admin disabled this person's access (Edit Access).
    blocked = {s for s in found if blocks_table.get_item(Key={"site_id": s, "email": email}).get("Item")}
    return {site_id: [r for r in FAMILY_ROLES if r in kinds] for site_id, kinds in found.items() if site_id not in blocked}


def _list_clubs(email):
    memberships = staff_table.query(IndexName="by_email", KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    family = _family_roles(email)
    clubs = []
    for member in memberships:
        if member.get("disabled") is True:
            continue  # access disabled (Edit Access)
        site = sites_table.get_item(Key={"site_id": member["site_id"]}).get("Item")
        if site:
            clubs.append({**site, "roles": _roles(member), "family_roles": family.pop(member["site_id"], [])})
    # Clubs where this person is only family: just what the portal shows.
    for site_id, roles in family.items():
        site = sites_table.get_item(Key={"site_id": site_id}).get("Item")
        if site:
            public = {k: site.get(k) for k in ("site_id", "name", "slug", "logo", "theme", "info", "published_at", "updated_at")}
            clubs.append({**public, "roles": [], "family_roles": roles})
    clubs.sort(key=lambda s: s.get("updated_at") or 0, reverse=True)
    return _response(200, clubs)


def _create_club(email, body):
    name = str(body.get("name") or "").strip()[:100]
    slug = str(body.get("slug") or "").strip().lower()
    if not name:
        return _response(400, {"error": "Give your club a name."})
    if not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        return _response(400, {"error": "Addresses use 1-40 lowercase letters, numbers, and dashes."})

    site_id = str(uuid.uuid4())
    try:
        slugs_table.put_item(Item={"slug": slug, "site_id": site_id}, ConditionExpression="attribute_not_exists(slug)")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return _response(409, {"error": f"The address '{slug}' is already taken."})
        raise

    now = _now()
    site = {
        "site_id": site_id,
        "name": name,
        "slug": slug,
        "description": "",
        "logo": "",
        "theme": _clean_theme(body.get("theme")),
        "created_by": email,
        "created_at": now,
        "updated_at": now,
    }
    member = {"site_id": site_id, "email": email, "roles": ["admin"], "name": "", "added_at": now, "added_by": email}
    pages = _club_template(site_id, name, slug)
    sites_table.put_item(Item=site)
    staff_table.put_item(Item=member)
    with pages_table.batch_writer() as batch:
        for page in pages:
            batch.put_item(Item=page)
    return _response(201, {"site": site, "roles": ["admin"], "pages": pages, "seasons": [], "teams": [], "news": [], "schedule": [], "players": [], "locations": [], "albums": [], "sponsors": [], "staff": [member], "blocks": []})


# Two people saving the club at once: Website Style (theme) and Club Info
# (name, description, icon, and info) each carry a version, as pages do
# (see _conflict in the pages Lambda). A save based on an older version
# (base_theme_updated_at / base_info_updated_at) is refused with a conflict
# instead of silently overwriting; the write itself re-checks the version
# this request read, so two saves at the same moment can't both win. Only
# the fields a save changes are written, so a Website Style save can't undo
# a Club Info save (or a publish) that landed in between.
CLUB_INFO_FIELDS = ("name", "description", "logo", "info")
VERSIONS = {
    "theme": ("theme_updated_at", "theme_updated_by", "base_theme_updated_at", "The Website Style"),
    "info": ("info_updated_at", "info_updated_by", "base_info_updated_at", "Club Info"),
}


def _version_conflict(site, group):
    at, by_field, _base, what = VERSIONS[group]
    by = str(site.get(by_field) or "")
    return _response(409, {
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
            return _response(400, {"error": "Give your club a name."})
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
            return _response(400, {"error": error})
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
        _refresh_site(site["site_id"])
    return _response(200, site)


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


def _delete_club(site):
    site_id = site["site_id"]
    _delete_prefix(f"{site['slug']}/")
    tables = (
        (pages_table, "page_id"),
        (seasons_table, "season_id"),
        (teams_table, "team_id"),
        (news_table, "post_id"),
        (schedule_table, "game_id"),
        (published_table, "page_id"),
        (players_table, "player_id"),
        (locations_table, "location_id"),
        (albums_table, "album_id"),
        (sponsors_table, "sponsor_id"),
        (files_table, "file_id"),
        (file_log_table, "log_id"),
        (blocks_table, "email"),
        (staff_table, "email"),
    )
    for table, sort_key in tables:
        with table.batch_writer() as batch:
            for item in _query_all(table, site_id):
                batch.delete_item(Key={"site_id": site_id, sort_key: item[sort_key]})
    with family_table.batch_writer() as batch:
        for link in _query_all(family_table, site_id, IndexName="by_site"):
            batch.delete_item(Key={"email": link["email"], "link": link["link"]})
    _delete_versions(f"files/{site_id}/")
    slugs_table.delete_item(Key={"slug": site["slug"]})
    sites_table.delete_item(Key={"site_id": site_id})
    return _response(204, {})


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    site_id = (event.get("pathParameters") or {}).get("site_id")

    if not site_id:
        if method == "GET":
            return _list_clubs(email)
        if method == "POST":
            return _create_club(email, _body(event))
        return _response(400, {"error": "unsupported request"})

    # Not on the club's staff looks the same as no such club.
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item")
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return _response(404, {"error": "not found"})

    if method == "GET":
        teams = _query_all(teams_table, site_id)
        players = _query_all(players_table, site_id)
        if "admin" not in _roles(member):
            mine = {t["team_id"] for t in teams if member["email"] in (t.get("coach_emails") or [])}
            players = [
                p if p.get("team_id") in mine else {k: v for k, v in p.items() if k not in PLAYER_PRIVATE_FIELDS}
                for p in players
            ]
        return _response(200, {
            "site": site,
            "roles": _roles(member),
            "pages": _query_all(pages_table, site_id),
            "seasons": _query_all(seasons_table, site_id),
            "teams": teams,
            "news": _query_all(news_table, site_id),
            "schedule": _query_all(schedule_table, site_id),
            "players": players,
            "locations": _query_all(locations_table, site_id),
            "albums": _query_all(albums_table, site_id),
            "sponsors": _query_all(sponsors_table, site_id),
            "staff": _query_all(staff_table, site_id),
            # Emails whose access an admin disabled (Edit Access).
            "blocks": _query_all(blocks_table, site_id) if "admin" in _roles(member) else [],
        })

    # Club settings (name, description, icon, theme) are design: admins and
    # site builders. Deleting the club is admins only.
    roles = _roles(member)
    if method == "PUT" and not {"admin", "site_builder"} & set(roles):
        return _response(403, {"error": "Only admins and web builders can change club settings."})
    body = _body(event) if method == "PUT" else {}
    # Club Info (identity and contacts) is admins'; the look is Site Builders' too.
    if method == "PUT" and {"info", "name", "description", "logo"} & set(body) and "admin" not in roles:
        return _response(403, {"error": "Only club admins can change the club's info."})
    if method == "DELETE" and "admin" not in roles:
        return _response(403, {"error": "Only club admins can delete the club."})
    if method == "PUT":
        return _update_club(site, body, email)
    if method == "DELETE":
        return _delete_club(site)
    return _response(400, {"error": "unsupported request"})
