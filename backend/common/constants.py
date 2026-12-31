"""Fixed values shared by every Lambda (bundled with common.py; handlers
read them as common.<NAME>, which re-exports them). Settings that come from
the environment stay in common.py."""
import re

PACIFIC = "America/Los_Angeles"

# Club Info's sport (Sport in Club Info; labels in CLUB_SPORTS, frontend/src/constants.js).
CLUB_SPORTS = ("", "baseball", "basketball", "bowling", "cheer", "cross_country", "dance", "field_hockey", "flag_football", "football", "golf", "gymnastics", "ice_hockey", "lacrosse", "rugby", "skiing", "soccer", "softball", "swimming", "tennis", "track", "volleyball", "beach_volleyball", "water_polo", "wrestling", "multi", "other")

CLUB_TIME_ZONES = (
    "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
    PACIFIC, "America/Anchorage", "America/Adak", "Pacific/Honolulu",
    "America/Puerto_Rico", "Pacific/Pago_Pago", "Pacific/Guam",
)

# Staff roles (several per person):
# - admin: everything
# - site_builder: pages, design, publishing
# - content_editor: schedule, events, news for every team
# - coach: their own teams (coach_emails)
# (Scorekeepers aren't staff since 2026-12-27: a per-team tag, below.)
# - team_manager: the teams that list them (manager_emails): their coaches,
#   Team Parents and Scorekeepers, placing accepted children, team
#   messages and player files like a coach; never creates teams or sets a
#   team's name, season or division (granted only by an admin)
# - club_manager: pays for the club and adds and removes its Admins
#   (staff Lambda _manager_change); nothing else
# - accounting: Billing, discount codes, and accepting, waitlisting and
#   declining registrations (fees are the admin's)
ROLES = ("admin", "club_manager", "site_builder", "content_editor", "team_manager", "coach", "accounting")

# Who runs the club: Admins. The Club Manager pays for clubs and manages
# their Admins, nothing else (decided 2026-12-26; staff Lambda, purchases).
RUNS_CLUB = frozenset({"admin"})

# Only admins grant or remove these, or change anyone who holds them.
PROTECTED_ROLES = frozenset({"admin", "accounting", "team_manager"})

# Scorekeepers (decided 2026-12-26, built 2026-12-27): not staff, a tag on a
# team like Team Parents: any signed-in email in its `scorekeeper_emails`
# (set by Admins and its Team Managers) enters and corrects the scores of
# its scheduled games, nothing else. No Staff row or staff profile; the
# Family index (`<site>#scorekeeper#<team>`) only lists the club for them.
MAX_SCOREKEEPERS = 6

# A club's yearly subscription (sites Lambda, purchases.py), once it has a
# `paid_through` (bought; clubs from before, or set up free, have none and
# never stop): the year ends, then GRACE_DAYS when everything still works,
# then **everything stops** (decided 2026-12-26: the site unpublished, no one
# in the club gets in, nothing is sent) until a Club Manager renews, and
# DELETE_DAYS after the year ended the club is deleted.
GRACE_DAYS = 30

DELETE_DAYS = 365

# A contact's relationship to the family: a pick list the original parent
# sets (decided 2026-12-26). Only a Spouse, Mother or Father contact sees the
# statement and pays; only the original parent gets files. Up to one Spouse.
RELATIONSHIPS = ("Spouse", "Mother", "Father", "Grandparent", "Guardian", "Other")

STATEMENT_RELATIONSHIPS = {"Spouse", "Mother", "Father"}

MAX_SPOUSES = 1

SIGN_IN_AGE = 13  # younger players need a parent's approval (COPPA)

# Sponsor level names every club starts with (no details).
DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"]

MAX_TEAM_PARENTS = 6

# No Players + Coaches group (messages Lambda) for teams of 13U and
# younger: a division naming such an age ("13U", "U12", "U-10",
# "Under 13", "12 & Under") never has one. Divisions without an age
# ("Varsity", "") may. Same patterns in frontend/src/teams.js.
PLAYERS_GROUP_MIN_AGE = 14

# Guardian extras on a family's parent and contacts: how they'd like to be
# reached, and whether they're an emergency contact.
PREFERS = ("email", "call", "text")

# How long the private files bucket keeps a deleted player or family file,
# and an old version of one, before the daily purge erases it (decided
# 2026-12-29: one month for every club; it was Club Info `file_retention_days`).
# The bucket's lifecycle rule expires anything left a day later (s3_files.tf).
FILE_KEEP_DAYS = 30

ROSTER_FIELDS = ("number", "position", "grade", "height", "weight")

# One person across teams and seasons (docs/architecture.md, People): each
# Players row (one per team) points to a person (`person_id`; a row without
# one is its own person, id = its player_id). The **People** row holds the
# person's shared profile; every write to a row copies these fields to the
# person's other rows (with their sign-in links) and to People, so rosters,
# renderers and family links keep reading rows. Number and position stay
# per team.
PERSON_FIELDS = ("first_name", "last_name", "birth_date", "birth_date_public", "email", "contact_email", "phone", "photo",
                 "photo_preview", "bio", "grade", "height", "weight", "sign_in_allowed", "hide_contact")

# Email and texts (rules: common.py, above normalize_phone).
PLATFORM = "*"

SMS_CONSENT_TEXT = ("I agree to receive text messages from {club} about my family's teams, schedules and registrations "
                    "through Team Manager. Message frequency varies. Message and data rates may apply. "
                    "Reply STOP to opt out, HELP for help.")

SMS_HOURS = (8, 21)  # outside 8:00-20:59 club time, senders get a warning

# Methods the audit log records (common.Api).
AUDIT_METHODS = ("POST", "PUT", "DELETE")

# Shared by several Lambdas.
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
LINK_RE = re.compile(r"https?://\S+", re.IGNORECASE)
TIME_RE = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")
FILENAME_RE = re.compile(r"[^A-Za-z0-9._ -]")
DOWNLOAD_SECONDS = 300
UPLOAD_SECONDS = 600
MAX_CONTACTS = 3
MAX_PLAYERS = 20
CHECKOUT_MS = 60 * 60 * 1000  # a checkout is good for an hour
MAX_BODY = 2000
MAX_SUBJECT = 120
MAX_CENTS = 10_000_000  # $100,000 per entry

# Plans a club is bought on (Platform › Bundles; sites/plans.py). A club keeps
# a copy of its plan's limits on its Sites row (`plan`); common.plan_limits
# reads it. A club with no plan (made before plans, or free) has these: no
# limits, as before. Counts and sizes: 0 = no limit.
PLAN_LIMITS = {
    "site_builder": True,  # Web Builder and Publish
    "families": 0,  # families the club can have
    "store": True,
    "albums": True,  # Photo Albums
    "storage_gb": 0,  # album disk space
    "integrations": [],  # INTEGRATIONS keys
    "clubs": 1,  # clubs one purchase covers (a bundle; sites/purchases.py)
    # Fewest clubs, when the bundle is a range (clubs_min to clubs; 0 = a
    # fixed `clubs`): the buyer picks how many, and the price is per club.
    "clubs_min": 0,
    # The club's website on its own domain instead of <slug>.team-manager.us
    # (aws-and-deploy.md, "Club website addresses"); OWN_DOMAIN keys,
    # recorded, not built yet.
    "own_domain": "",
}
# What an extra item can add to a club's plan (sites/addons.py, priced from
# Default prices).
ADDON_ADDS = {"storage_gb": "GB of album space", "families": "families"}
# ...or turn on, when the plan leaves it out (since 2026-12-30).
ADDON_FEATURES = {"site_builder": "Website", "store": "Store", "albums": "Photo albums", "own_domain": "Migrate domain name",
                  "register_domain": "Purchase domain name"}
# My Clubs and Home warn when a club uses this much of a plan's limit.
USAGE_NEAR = 0.8
# Role changes' own AuditLog partition: "<site_id>#roles" (common.log_roles).
ROLE_LOG = "#roles"
# What Platform Admins did to a club (common.log_platform), values and
# reasons included: "<site_id>#platform". Only Platform Admins read it.
PLATFORM_LOG = "#platform"
# Platform › Log (common.log_platform_wide): everything Platform Admins did
# and every email the platform (the sites Lambda) sent, across clubs, in one
# AuditLog partition. Not under a club, so deleting one keeps its lines.
PLATFORM_ALL = "*#platform"
PLATFORM_LOG_PAGE = 100
# How a plan's club gets its own domain: one it already owns (a DNS record
# at its registrar), one we register for it (the yearly fee in the plan's
# price), or the buyer picks.
OWN_DOMAIN = {"": "No", "connect": "Migrate domain name", "register": "Purchase domain name", "either": "Both"}
MAX_BUNDLE_CLUBS = 50
# Who owns clubs (Platform › Management; sites/entities.py).
ENTITY_KINDS = {"business": "Business", "school": "School", "nonprofit": "Non-profit"}
# Add-ons a plan can include; none built yet. Instagram was listed and taken
# off (2026-12-30) until it's built: bundles that recorded it keep nothing.
INTEGRATIONS = {}
MAX_PLANS = 30


__all__ = [name for name in dir() if name.isupper()]
