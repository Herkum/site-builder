"""Platform Admin's Lambda: the /platform routes (platform-admin/architecture.md)."""
# COPY of these definitions in backend/functions/sites/handler.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import boto3
import common
import entities
import json
import os
import purchases
import settings
import visits
from common import db
from urllib.parse import unquote
import admin_addons
import admin_codes
import admin_entities
import admin_plans
import admin_prices
import admin_purchases
from clubs import _new_club  # common/backend: the sites handler's, shared

api = common.Api(__name__, platform_emails=True)  # every email it sends is in Platform › Log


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


def _platform_admin(req):
    """`who`: Platform Admins; anyone else sees nothing here."""
    if req.email not in common.platform_admins():
        raise common.NotFound()


@api.route("GET /platform/clubs", who=_platform_admin)
def platform_clubs(req):
    """Every club with its Club Managers."""
    sites = list(_scan(db.sites))
    admin_entities.ensure_all(sites)  # entities from before their Club Managers were their own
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
    return 200, {"club": _platform_club(site, common.query_all(db.staff, req.site_id)), **admin_purchases.club_history(site, _scan),
                 "visits": visits.report(site["site_id"]), "settings": settings.current(site), "log": settings.log(site["site_id"])}


@api.route("POST /platform/entities", who=_platform_admin)
def create_entity(req):
    row = entities.create(req.body, req.email)
    common.log_platform_wide("entity_create", req.email, entity=row["name"])
    return 201, row


@api.route("PUT /platform/entities/{entity_id}", who=_platform_admin)
def update_entity(req):
    row = admin_entities.update(req.params["entity_id"], req.body, req.email)
    common.log_platform_wide("entity_update", req.email, entity=row["name"])
    return 200, row


@api.route("DELETE /platform/entities/{entity_id}", who=_platform_admin)
def delete_entity(req):
    name = (entities.get(req.params["entity_id"]) or {}).get("name", "")
    admin_entities.delete(req.params["entity_id"], list(_scan(db.sites)))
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
    return 200, admin_codes.overview()


@api.route("POST /platform/codes", who=_platform_admin)
def create_code(req):
    row = admin_codes.create(req.body, req.email, admin_plans.ids(), admin_addons.ids())
    common.log_platform_wide("code_create", req.email, code=req.body.get("code") or "")
    return 201, row


@api.route("PUT /platform/codes/{code}", who=_platform_admin)
def update_code(req):
    row = admin_codes.update(req.params["code"], req.body, req.email, admin_plans.ids(), admin_addons.ids())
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
    return 200, admin_purchases.platform_overview(_scan)


@api.route("PUT /platform/purchases/{purchase_id}", who=_platform_admin)
def change_purchase(req):
    """Refund a paid purchase; approve, decline or mark paid (check or cash)
    one waiting for approval."""
    body, purchase_id, action = req.body, req.params["purchase_id"], req.body.get("action")
    if action == "refund":
        return purchases.refund(body.get("email"), purchase_id, body, req.email)
    if action == "approve":
        return admin_purchases.approve(body.get("email"), purchase_id, req.email)
    if action == "decline":
        return admin_purchases.decline(body.get("email"), purchase_id, body, req.email)
    if action == "paid":
        return admin_purchases.paid_offline(body.get("email"), purchase_id, body, req.email, _new_club)
    raise common.Bad("Pick refund, approve, decline or paid.")


@api.route("GET /platform/plans", who=_platform_admin)
def platform_plans(req):
    """Platform › Bundles: every plan, on sale or not, and the choices."""
    return 200, admin_plans.overview()


@api.route("POST /platform/plans", who=_platform_admin)
def create_plan(req):
    row = admin_plans.create(req.body, req.email)
    common.log_platform_wide("plan_create", req.email, plan=row.get("name", ""))
    return 201, row


@api.route("PUT /platform/plans/{plan_id}", who=_platform_admin)
def update_plan(req):
    row = admin_plans.update(req.params["plan_id"], req.body, req.email)
    common.log_platform_wide("plan_update", req.email, plan=row.get("name", "") if isinstance(row, dict) else "", fields=sorted(req.body))
    return 200, row


@api.route("DELETE /platform/plans/{plan_id}", who=_platform_admin)
def delete_plan(req):
    admin_plans.delete(req.params["plan_id"])
    common.log_platform_wide("plan_delete", req.email, plan=req.params["plan_id"])
    return 204, {}


@api.route("PUT /platform/plan-order", who=_platform_admin)
def order_plans(req):
    return 200, admin_plans.reorder(req.body, req.email)


@api.route("PUT /platform/prices", who=_platform_admin)
def save_prices(req):
    """Platform › Default prices (GET /platform/plans has them)."""
    out = admin_prices.save(req.body, req.email)
    common.log_platform_wide("prices", req.email, fields=sorted(req.body))
    return 200, out


@api.route("GET /platform/addons", who=_platform_admin)
def platform_addons(req):
    """The items clubs can buy, from default prices (addons.py): for discount codes."""
    return 200, admin_addons.overview()


@api.route("POST /platform/grants", who=_platform_admin)
def grant(req):
    """Lets someone set up a club free."""
    return admin_purchases.grant(req.body.get("email"), req.email)


handler = api
