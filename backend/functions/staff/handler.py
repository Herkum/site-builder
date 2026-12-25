import os
import re
import time
from urllib.parse import unquote

import boto3

from common import (keep_preview, PROTECTED_ROLES, ROLES, RUNS_CLUB, app_link, audited, caller_email, club_for_role, json_body, json_response, query_all, refresh_site, send_email, staff_member, staff_roles)

dynamodb = boto3.resource("dynamodb")
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
blocks_table = dynamodb.Table(os.environ["ACCESS_BLOCKS_TABLE_NAME"])

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# Public profile shown by the Contact block when show_on_site is true. The
# sign-in email is only shown with show_email; nothing else here is private.
PROFILE_TEXT = {"name": 100, "title": 100, "photo": 500, "photo_preview": 500, "bio": 2000, "phone": 40}
PROFILE_FLAGS = ("show_on_site", "show_email")


def _apply_profile(member, body):
    """Copies profile fields from body onto member; returns an error or None."""
    for field, limit in PROFILE_TEXT.items():
        if field in body:
            value = str(body.get(field) or "")
            member[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    keep_preview(member, "photo")
    for flag in PROFILE_FLAGS:
        if flag in body:
            member[flag] = body.get(flag) is True
    if member.get("show_on_site") and not member.get("name"):
        return "Add their name to show them on the website."
    return None


def _admin_count(site_id):
    """Admins who can still get in (access not disabled)."""
    return sum(1 for m in query_all(staff_table, site_id) if "admin" in staff_roles(m) and m.get("disabled") is not True)


def _set_access(site_id, email, disabled, caller):
    """Disables or re-enables everything this email can do in the club,
    deleting nothing: the Staff row's `disabled` (staff checks) and an
    AccessBlocks row (family checks)."""
    if not EMAIL_RE.match(email) or len(email) > 254:
        return json_response(400, {"error": "Enter a valid email address."})
    if email == caller:
        return json_response(400, {"error": "You can't disable your own access."})
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item")
    if disabled and member and "admin" in staff_roles(member) and member.get("disabled") is not True and _admin_count(site_id) <= 1:
        return json_response(400, {"error": "A club needs at least one admin with access."})
    now = int(time.time() * 1000)
    if disabled:
        block = {"site_id": site_id, "email": email, "disabled_at": now, "disabled_by": caller}
        blocks_table.put_item(Item=block)
    else:
        blocks_table.delete_item(Key={"site_id": site_id, "email": email})
    if member:
        if disabled:
            member.update(disabled=True, disabled_at=now, disabled_by=caller)
        else:
            for field in ("disabled", "disabled_at", "disabled_by"):
                member.pop(field, None)
        staff_table.put_item(Item=member)
        refresh_site(site_id)  # disabled staff leave the Contact block
    return json_response(200, {"email": email, "disabled": disabled, "staff": member})


def _parse_roles(body):
    """The roles in a request: `roles` (a list), or a single legacy `role`.
    Returns (roles, error)."""
    roles = body.get("roles") if "roles" in body else [body.get("role")]
    if not isinstance(roles, list) or not roles or any(r not in ROLES for r in roles):
        return None, "Choose at least one role."
    return sorted(set(roles), key=ROLES.index), None


def _unassign_from_teams(site_id, email):
    """Someone who's no longer a coach stops coaching their teams."""
    for team in query_all(teams_table, site_id):
        if email in (team.get("coach_emails") or []):
            team["coach_emails"] = [e for e in team["coach_emails"] if e != email]
            teams_table.put_item(Item=team)


PROTECTED_ERROR = "Only club admins grant or remove the Admin and Accounting roles, or change someone who has one."


def _protected(member):
    """Whether only an admin may change this staff row (Admin or Accounting)."""
    return bool(staff_roles(member) & PROTECTED_ROLES)


ROLE_NAMES = {"admin": "Admin", "club_manager": "Club Manager", "site_builder": "Web Builder", "content_editor": "Content Editor",
              "coach": "Coach", "scorekeeper": "Scorekeeper", "accounting": "Accounting"}


def _invite(site, member):
    club = site.get("name") or "a club"
    roles = ", ".join(ROLE_NAMES.get(r, r) for r in member["roles"])
    send_email([member["email"]], f"You've been added to {club}",
               f"You've been added to {club} as {roles}.\n\nSign in (or create an account) with this email address: "
               f"{app_link('#/club/' + site['site_id'])}\n\n{club}")


@audited
def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id = params.get("site_id")
    target = unquote(params.get("email") or "").strip().lower()

    # Any staff member edits their own public profile (name, title, photo,
    # bio, phone, whether it shows on the website); never their roles.
    # Staff who don't run the club (admins and Club Managers use the normal
    # path below) edit only their own profile here.
    me = caller_email(event)
    if method == "PUT" and target and target == me and "/access/" not in event.get("routeKey", ""):
        member = staff_member(site_id, me)
        if member and not staff_roles(member) & RUNS_CLUB:
            body = json_body(event)
            if {"roles", "role"} & body.keys():
                return json_response(403, {"error": "Your roles are set by the club's admins."})
            error = _apply_profile(member, body)
            if error:
                return json_response(400, {"error": error})
            staff_table.put_item(Item=member)
            refresh_site(site_id)
            return json_response(200, member)

    # Admins and Club Managers; a Club Manager can't touch the Admin and
    # Accounting roles or anyone holding them (no self-promotion to admin,
    # no way into Billing).
    site, error = club_for_role(event, site_id)
    if error:
        return error
    is_admin = "admin" in staff_roles(staff_member(site_id, caller_email(event)))
    if not is_admin and target:
        existing = staff_table.get_item(Key={"site_id": site_id, "email": target}).get("Item")
        if existing and _protected(existing):
            return json_response(403, {"error": PROTECTED_ERROR})

    if method == "PUT" and "/access/" in event.get("routeKey", ""):
        return _set_access(site_id, target, json_body(event).get("disabled") is True, caller_email(event))

    # Adding someone writes their row and emails them an invite (test mode:
    # common.send_email); they see the club when they sign in with this email.
    if method == "POST" and not target:
        body = json_body(event)
        email = str(body.get("email") or "").strip().lower()
        roles, error = _parse_roles(body)
        if not EMAIL_RE.match(email) or len(email) > 254:
            return json_response(400, {"error": "Enter a valid email address."})
        if error:
            return json_response(400, {"error": error})
        if not is_admin and set(roles) & PROTECTED_ROLES:
            return json_response(403, {"error": PROTECTED_ERROR})
        if staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item"):
            return json_response(409, {"error": f"{email} is already on the staff."})
        block = blocks_table.get_item(Key={"site_id": site_id, "email": email}).get("Item")
        member = {
            "site_id": site_id,
            "email": email,
            "roles": roles,
            **{field: "" for field in PROFILE_TEXT},
            **{flag: False for flag in PROFILE_FLAGS},
            "added_at": int(time.time() * 1000),
            "added_by": caller_email(event),
        }
        error = _apply_profile(member, body)
        if error:
            return json_response(400, {"error": error})
        if block:
            # Their access was disabled: adding them as staff doesn't undo that.
            member.update(disabled=True, disabled_at=block.get("disabled_at"), disabled_by=block.get("disabled_by"))
        staff_table.put_item(Item=member)
        refresh_site(site_id)
        if not block:
            _invite(site, member)
        return json_response(201, member)

    member = staff_table.get_item(Key={"site_id": site_id, "email": target}).get("Item") if target else None
    if member is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        body = json_body(event)
        was_coach = "coach" in staff_roles(member)
        if "roles" in body or "role" in body:
            roles, error = _parse_roles(body)
            if error:
                return json_response(400, {"error": error})
            if not is_admin and set(roles) & PROTECTED_ROLES:
                return json_response(403, {"error": PROTECTED_ERROR})
            if "admin" in staff_roles(member) and "admin" not in roles and _admin_count(site_id) <= 1:
                return json_response(400, {"error": "A club needs at least one admin."})
            member["roles"] = roles
            member.pop("role", None)
        error = _apply_profile(member, body)
        if error:
            return json_response(400, {"error": error})
        staff_table.put_item(Item=member)
        if was_coach and "coach" not in staff_roles(member):
            _unassign_from_teams(site_id, target)
        refresh_site(site_id)
        return json_response(200, member)

    if method == "DELETE":
        if "admin" in staff_roles(member) and _admin_count(site_id) <= 1:
            return json_response(400, {"error": "A club needs at least one admin."})
        staff_table.delete_item(Key={"site_id": site_id, "email": target})
        _unassign_from_teams(site_id, target)
        refresh_site(site_id)
        return json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
