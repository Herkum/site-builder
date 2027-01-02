# COPY of backend/functions/staff/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
from urllib.parse import unquote

import common
from common import db

api = common.Api(__name__)

# Public profile shown by the Contact block when show_on_site is true. The
# sign-in email is only shown with show_email; nothing else here is private.
PROFILE_TEXT = {"name": 100, "title": 100, "photo": 500, "photo_preview": 500, "bio": 2000, "phone": 40}
PROFILE_FLAGS = ("show_on_site", "show_email")


def _apply_profile(member, body):
    """Copies profile fields from body onto member, or raises Bad."""
    for field, limit in PROFILE_TEXT.items():
        if field in body:
            value = str(body.get(field) or "")
            member[field] = value[:limit] if field == "bio" else value.strip()[:limit]
    common.keep_preview(member, "photo")
    for flag in PROFILE_FLAGS:
        if flag in body:
            member[flag] = body.get(flag) is True
    if member.get("show_on_site") and not member.get("name"):
        raise common.Bad("Add their name to show them on the website.")


def _admin_count(site_id):
    """Admins who can still get in (access not disabled)."""
    return sum(1 for m in common.query_all(db.staff, site_id) if "admin" in common.staff_roles(m) and m.get("disabled") is not True)


def _set_access(site_id, email, disabled, caller):
    """Disables or re-enables everything this email can do in the club,
    deleting nothing: the Staff row's `disabled` (staff checks) and an
    AccessBlocks row (family checks)."""
    if not common.EMAIL_RE.match(email) or len(email) > 254:
        raise common.Bad("Enter a valid email address.")
    if email == caller:
        raise common.Bad("You can't disable your own access.")
    member = db.staff.get_item(Key={"site_id": site_id, "email": email}).get("Item")
    if disabled and member and "admin" in common.staff_roles(member) and member.get("disabled") is not True and _admin_count(site_id) <= 1:
        raise common.Bad("A club needs at least one admin with access.")
    now = common.now_ms()
    if disabled:
        block = {"site_id": site_id, "email": email, "disabled_at": now, "disabled_by": caller}
        db.access_blocks.put_item(Item=block)
    else:
        db.access_blocks.delete_item(Key={"site_id": site_id, "email": email})
    if member:
        if disabled:
            member.update(disabled=True, disabled_at=now, disabled_by=caller)
        else:
            for field in ("disabled", "disabled_at", "disabled_by"):
                member.pop(field, None)
        db.staff.put_item(Item=member)
        roles = common.staff_roles(member)
        common.log_roles(site_id, email, roles, roles, caller, "Edit Access", "disabled" if disabled else "enabled")
        common.refresh_site(site_id)  # disabled staff leave the Contact block
    return 200, {"email": email, "disabled": disabled, "staff": member}


def _parse_roles(body, adding=False):
    """The roles in a request: `roles` (a list), or a single legacy `role`.
    Returns (roles, error)."""
    roles = body.get("roles") if "roles" in body else [body.get("role")]
    if isinstance(roles, list) and "scorekeeper" in roles:
        # An older row's own role comes back as stored: dropped on a save,
        # refused only when someone asks for it (_parse_roles(body, adding)).
        if adding:
            return None, "Scorekeepers aren't staff: tag them on a team (Teams › Scorekeepers)."
        roles = [r for r in roles if r != "scorekeeper"]
    if not isinstance(roles, list) or not roles or any(r not in common.ROLES for r in roles):
        return None, "Choose at least one role."
    return sorted(set(roles), key=common.ROLES.index), None


# A team's staff lists and the role each needs: losing the role takes them
# off every team.
TEAM_LISTS = {"coach": "coach_emails", "team_manager": "manager_emails"}


def _unassign_from_teams(site_id, email, roles=()):
    """Someone who no longer holds a role leaves its list on every team
    (roles: the ones they keep; none = they left the staff)."""
    fields = [field for role, field in TEAM_LISTS.items() if role not in roles]
    for team in common.query_all(db.teams, site_id):
        changed = False
        for field in fields:
            if email in (team.get(field) or []):
                team[field] = [e for e in team[field] if e != email]
                changed = True
        if changed:
            db.teams.put_item(Item=team)


PROTECTED_ERROR = "Only Admins grant or remove the Admin, Accounting and Team Manager roles, or change someone who has one."


MANAGER_ERROR = "A Club Manager adds and removes the club's Admins, nothing else."
CLUB_MANAGER_ERROR = ("Club Managers belong to the club's organization: they come from buying a club, from its other Club Managers "
                      "(My Clubs) or from Team Manager, not from Edit Access.")
MANAGER_ADMIN_ERROR = "Club Managers are Admins of every club of their organization: remove them as Club Manager in My Clubs instead."


def _manager_change(method, member, body):
    """A Club Manager who isn't the club's Admin (decided 2026-12-26) only
    adds Admins and removes the Admin role: anything else is refused."""
    if method == "POST":
        roles, _ = _parse_roles(body)
        allowed = roles == ["admin"]
    elif member is None:
        allowed = True  # 404 later
    elif method == "PUT":
        roles, _ = _parse_roles(body) if {"roles", "role"} & body.keys() else (None, None)
        changes_only_admin = roles is not None and (set(roles) ^ common.staff_roles(member)) <= {"admin"}
        allowed = changes_only_admin and not set(body) - {"roles", "role"}
    else:
        allowed = common.staff_roles(member) <= {"admin"}
    if not allowed:
        raise common.Forbidden(MANAGER_ERROR)


def _protected(member):
    """Whether only an admin may change this staff row (Admin, Accounting, Team Manager)."""
    return bool(common.staff_roles(member) & common.PROTECTED_ROLES)


ROLE_NAMES = {"admin": "Admin", "club_manager": "Club Manager", "site_builder": "Web Builder", "content_editor": "Content Editor",
              "team_manager": "Team Manager", "coach": "Coach", "accounting": "Accounting"}


def _invite(site, member):
    club = site.get("name") or "a club"
    roles = ", ".join(ROLE_NAMES.get(r, r) for r in member["roles"])
    common.send_email([member["email"]], f"You've been added to {club}",
               f"You've been added to {club} as {roles}.\n\nSign in (or create an account) with this email address: "
               f"{common.app_link('#/club/' + site['site_id'])}\n\n{club}")


def _target(req):
    return unquote(req.params.get("email") or "").strip().lower()


def _manager(req):
    """`who`: Admins; and a Club Manager who isn't one, who only adds and
    removes Admins (`req.manager_only`; _manager_change)."""
    roles = common.staff_roles(common.staff_member(req.site_id, req.email))
    req.manager_only = "club_manager" in roles and not roles & common.RUNS_CLUB
    req.own_profile = False
    return common.staff(*(("club_manager",) if req.manager_only else ()))(req)


def _manager_or_self(req):
    """`who`: as _manager, and any staff member for their own public profile
    (name, title, photo, bio, phone, whether it shows on the website), never
    their roles. Those who run the club edit theirs the normal way."""
    member = common.staff_member(req.site_id, req.email) if _target(req) == req.email else None
    if member and not common.staff_roles(member) & common.RUNS_CLUB:
        req.member, req.own_profile = member, True
        return None
    return _manager(req)


def _allowed_change(req, existing):
    """The request's body, once this caller may make this change to this
    staff row (`existing`, None = adding or not there)."""
    body, method = req.body if req.method != "DELETE" else {}, req.method
    if req.manager_only:
        _manager_change(method, existing, body)
    # The Club Manager role isn't granted, taken or deleted here: asking for
    # it is refused; leaving it out keeps it (Edit Access doesn't show it).
    if {"roles", "role"} & body.keys():
        wanted, _ = _parse_roles(body)
        if wanted is not None and "club_manager" in wanted and "club_manager" not in common.staff_roles(existing):
            raise common.Forbidden(CLUB_MANAGER_ERROR)
        if wanted is not None and {"club_manager", "admin"} <= common.staff_roles(existing) and "admin" not in wanted:
            raise common.Forbidden(MANAGER_ADMIN_ERROR)
        if wanted is not None and "club_manager" in common.staff_roles(existing) and "club_manager" not in wanted:
            body = {**body, "roles": [*wanted, "club_manager"]}
            body.pop("role", None)
    if method == "DELETE" and "club_manager" in common.staff_roles(existing):
        raise common.Forbidden(CLUB_MANAGER_ERROR)
    if existing and not _grants_protected(req) and _protected(existing):
        raise common.Forbidden(PROTECTED_ERROR)
    return body


def _grants_protected(req):
    """Whether they may grant, change or remove the protected roles."""
    return "admin" in req.roles or req.manager_only


def _existing(req):
    return db.staff.get_item(Key={"site_id": req.site_id, "email": _target(req)}).get("Item") if _target(req) else None


# Adding someone writes their row and emails them an invite (test mode:
# common.send_email); they see the club when they sign in with this email.
@api.route("POST /sites/{site_id}/staff", who=_manager)
def add(req):
    body = _allowed_change(req, None)
    email = common.lower(body.get("email"))
    roles, error = _parse_roles(body, adding=True)
    if not common.EMAIL_RE.match(email) or len(email) > 254:
        raise common.Bad("Enter a valid email address.")
    if error:
        raise common.Bad(error)
    if not _grants_protected(req) and set(roles) & common.PROTECTED_ROLES:
        raise common.Forbidden(PROTECTED_ERROR)
    if db.staff.get_item(Key={"site_id": req.site_id, "email": email}).get("Item"):
        raise common.Conflict(f"{email} is already on the staff.")
    block = db.access_blocks.get_item(Key={"site_id": req.site_id, "email": email}).get("Item")
    member = {
        "site_id": req.site_id,
        "email": email,
        "roles": roles,
        **dict.fromkeys(PROFILE_TEXT, ""),
        **dict.fromkeys(PROFILE_FLAGS, False),
        "added_at": common.now_ms(),
        "added_by": req.email,
    }
    _apply_profile(member, body)
    if block:
        # Their access was disabled: adding them as staff doesn't undo that.
        member.update(disabled=True, disabled_at=block.get("disabled_at"), disabled_by=block.get("disabled_by"))
    db.staff.put_item(Item=member)
    common.log_roles(req.site_id, email, [], roles, req.email, "Edit Access")
    common.refresh_site(req.site_id)
    if not block:
        _invite(req.site, member)
    return 201, member


def _own_profile(req):
    if {"roles", "role"} & req.body.keys():
        raise common.Forbidden("Your roles are set by the club's admins.")
    _apply_profile(req.member, req.body)
    db.staff.put_item(Item=req.member)
    common.refresh_site(req.site_id)
    return 200, req.member


@api.route("PUT /sites/{site_id}/staff/{email}", who=_manager_or_self)
def update(req):
    if req.own_profile:
        return _own_profile(req)
    member = _existing(req)
    body = _allowed_change(req, member)
    if member is None:
        raise common.NotFound()
    before = common.staff_roles(member)
    if "roles" in body or "role" in body:
        had = member.get("roles") if isinstance(member.get("roles"), list) else [member.get("role")]
        roles, error = _parse_roles(body, adding="scorekeeper" not in had)
        if error:
            raise common.Bad(error)
        if not _grants_protected(req) and set(roles) & common.PROTECTED_ROLES:
            raise common.Forbidden(PROTECTED_ERROR)
        if "admin" in common.staff_roles(member) and "admin" not in roles and _admin_count(req.site_id) <= 1:
            raise common.Bad("A club needs at least one admin.")
        member["roles"] = roles
        member.pop("role", None)
    _apply_profile(member, body)
    db.staff.put_item(Item=member)
    common.log_roles(req.site_id, member["email"], before, common.staff_roles(member), req.email, "Edit Access")
    _unassign_from_teams(req.site_id, member["email"], common.staff_roles(member))
    common.refresh_site(req.site_id)
    return 200, member


@api.route("DELETE /sites/{site_id}/staff/{email}", who=_manager)
def remove(req):
    member = _existing(req)
    _allowed_change(req, member)
    if member is None:
        raise common.NotFound()
    if "admin" in common.staff_roles(member) and _admin_count(req.site_id) <= 1:
        raise common.Bad("A club needs at least one admin.")
    db.staff.delete_item(Key={"site_id": req.site_id, "email": member["email"]})
    common.log_roles(req.site_id, member["email"], common.staff_roles(member), [], req.email, "Edit Access")
    _unassign_from_teams(req.site_id, member["email"])
    common.refresh_site(req.site_id)
    return 204, {}


@api.route("PUT /sites/{site_id}/access/{email}", who=_manager)
def access(req):
    if req.manager_only:
        raise common.Forbidden(MANAGER_ERROR)
    _allowed_change(req, _existing(req))
    return _set_access(req.site_id, _target(req), req.body.get("disabled") is True, req.email)


handler = api
