"""Club Manager's Lambda: buying and paying for clubs, My Clubs, organizations'
own Club Managers, creating a club (club-manager/architecture.md)."""
# COPY of these definitions in backend/functions/sites/handler.py; the club_manager
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (club-manager/architecture.md); tests/test_drift.py compares them.
import os
import re
import uuid
from urllib.parse import unquote
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError
import domain_buy
import entities
import manager
import purchases
import common
from common import db
from clubs import _new_club  # common/backend: the sites handler's, shared

api = common.Api(__name__, platform_emails=True)  # every email it sends is in Platform › Log


# A slug is the club's top-level folder on the sites distribution, so it
# can't collide with the folders the platform itself serves from.
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")


# Also each club's subdomain (common.site_url): names a site domain needs for itself.
RESERVED_SLUGS = {"_assets", "uploads", "assets", "api", "admin", "www", "static", "app", "auth", "mail", "email", "smtp", "ftp",
                  "help", "support", "status", "docs", "blog", "sites", "ns1", "ns2"}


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


@api.route("POST /sites", who=common.SIGNED_IN)
def create(req):
    return _create_club(req.email, req.body)


handler = api
