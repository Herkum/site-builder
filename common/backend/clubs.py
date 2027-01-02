"""Making a club: its site row, first Admin and template pages.

The sites handler's club creation (Register a new club), which purchases
also run when a purchase is paid (they take it as `new_club`), and so does
Platform Admin (approve, paid by check or cash).
"""
# COPY of backend/functions/sites/handler.py (these definitions), which the app
# still uses: change both until the switch-over (common/README.md);
# tests/test_drift.py compares them.
import uuid

import common
from common import db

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
