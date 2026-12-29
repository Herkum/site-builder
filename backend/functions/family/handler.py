import uuid
from datetime import datetime, timezone

from boto3.dynamodb.conditions import Key

import common
from common import db

api = common.Api(__name__)

# The family portal: access from verified email on club data, not Staff
# (docs/architecture.md, Family roles):
# - parent: parent or sign-in contact of an open family: the family, its
#   children's profiles and schedules, under-13 sign-in approval, contacts
# - player: own email, if 13+ or approved: profile and schedule
# The Family table only finds candidates; Families, player and team rows are
# re-checked. Existing sign-in emails, family sign-in and teams are admins'.
#
# Joining online (`/family/join`, always on): someone signed in with a
# verified email the club doesn't have creates their own family (they head
# it) with their children on no team. It's **waiting for approval**
# (`approval` "pending", common.family_pending) until an admin or Club
# Manager approves it in Parents: until then it can only register and pay
# for it, so a stranger can't message teams, join chats or sign-ups.
# Refused for disabled emails and anyone already in one of the club's
# families.
SIGN_IN_AGE = 13
SITE_FIELDS = ("site_id", "name", "slug", "logo", "theme", "published_at")


def _portal_site(site):
    """What the portal shows of its club, with the time zone its times are
    in (the app shows them in the browser's: format.js localRow)."""
    return {**{f: site.get(f) for f in SITE_FIELDS}, "timezone": (site.get("info") or {}).get("timezone", "")}
TEAM_FIELDS = ("team_id", "name", "division", "season_id", "photo", "description")
# The player's own view of their record: no guardians.
OWN_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "position", "grade", "height", "weight",
              "photo", "bio", "birth_date", "birth_date_public", "email", "contact_email", "phone")
CONTACT_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number")
# What a parent sees of their family: everything but who changed it.
FAMILY_FIELDS = ("family_id", "family_revision", "parent", "contacts", "access_until")
MAX_JOIN_CHILDREN = 6
# Abuse limits on joining online, over the last 24 hours: families joining
# one club, and clubs one account joins.
JOINS_PER_CLUB_PER_DAY = 50
JOINS_PER_ACCOUNT_PER_DAY = 3
DAY_MS = 24 * 60 * 60 * 1000


def _today():
    return datetime.now(timezone.utc).date()


def _needs_approval(player, today):
    """Under 13, or no birth date: a parent must approve the player's own
    sign-in (COPPA). Kept in step with the sites Lambda."""
    age = common.age(player.get("birth_date") or "", today)
    return age is None or age < SIGN_IN_AGE


def _own_email(player):
    return common.lower(player.get("email"))


def _access(site, email):
    """This email's family access to the club, re-checked against the rows:
    {"parent": [players], "families": [families], "player": [players]}."""
    site_id = site["site_id"]
    today = _today()
    access = {"parent": [], "families": [], "player": []}
    # An admin disabled this person's access to the club (Edit Access).
    if common.access_blocked(site_id, email):
        return access
    access["families"] = common.caller_families(site, email)
    for player_id in sorted(common.family_player_ids(access["families"])):
        player = db.players.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item")
        if player:
            access["parent"].append(player)
    links = db.family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    for link in links:
        if link.get("site_id") != site_id:
            continue
        kind, ref_id = link.get("kind"), link.get("ref_id")
        # Legacy team_parent links cannot grant access.
        if kind != "player":
            continue
        player = db.players.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item")
        if not player:
            continue
        if _own_email(player) == email and (not _needs_approval(player, today) or player.get("sign_in_allowed") is True):
            access["player"].append(player)
    return access


def _child_view(player, today):
    """A parent's view of their child: the whole record, plus whether the
    child's own sign-in needs (or has) the parent's approval."""
    view = {k: v for k, v in player.items() if k not in ("guardians", "family_revision")}
    return {**view, "needs_approval": _needs_approval(player, today), "sign_in_allowed": player.get("sign_in_allowed") is True}


def _family_view(family):
    return {f: family.get(f) for f in FAMILY_FIELDS} | {"player_ids": common.family_players(family)}


def _mark_seen(site_id, email, today):
    """Records the day a family email last opened the portal (on its Family
    index rows for this club), so admins can spot emails nobody uses."""
    today = today.isoformat()  # DynamoDB has no date type
    try:
        for link in db.family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
            if link.get("site_id") == site_id and link.get("last_seen") != today:
                db.family.update_item(Key={"email": email, "link": link["link"]},
                                         UpdateExpression="SET last_seen = :d", ExpressionAttributeValues={":d": today})
    except Exception as exc:  # never fail the page over it
        print(f"last_seen not recorded: {exc}")


def _get(site, access, email):
    site_id = site["site_id"]
    today = _today()
    _mark_seen(site_id, email, today)
    children, me = access["parent"], access["player"]
    team_ids = {p.get("team_id") for p in children + me}
    teams = [t for t in common.query_all(db.teams, site_id) if t["team_id"] in team_ids]
    # Their teams' schedule, plus club-wide events.
    schedule = [g for g in common.query_all(db.schedule, site_id) if g.get("team_id") in team_ids or g.get("team_id") == ""]
    rosters = {}
    teammates = []
    own_ids = {child["player_id"] for child in children}
    child_teams = {child["team_id"] for child in children if child.get("team_id")}
    mine = {t["team_id"] for t in teams if t["team_id"] in child_teams and email in (t.get("team_parent_emails") or [])}
    if mine or child_teams:
        families = common.query_all(db.families, site_id)
        for p in common.query_all(db.players, site_id):
            if p.get("team_id") in child_teams and p["player_id"] not in own_ids:
                row = {k: p.get(k, "") for k in (*CONTACT_FIELDS, *common.ROSTER_FIELDS, "photo", "bio")}
                row["guardians"] = [] if p.get("hide_contact") else common.family_guardians(families, p["player_id"], visible_only=True)
                teammates.append(row)
            if p.get("team_id") in mine:
                row = {f: p.get(f, "") for f in CONTACT_FIELDS}
                row["guardians"] = [] if p.get("hide_contact") else common.family_guardians(families, p["player_id"], notify_only=True, visible_only=True)
                rosters.setdefault(p["team_id"], []).append(row)
    return common.json_response(200, {
        "site": _portal_site(site),
        # A family with no children in the club still signs in (its files).
        "roles": [r for r in ("parent", "player") if access["families" if r == "parent" else r]],
        "families": [_family_view(fam) for fam in access["families"]],
        "children": [_child_view(p, today) for p in children],
        "me": [{f: p.get(f, "") for f in OWN_FIELDS} for p in me],
        "teams": [{f: t.get(f, "") for f in TEAM_FIELDS} | {"team_parent": t["team_id"] in mine}
                  # A Team Parent's suggested photo, waiting for an Admin.
                  | ({"photo_pending": (t.get("photo_pending") or {}).get("src", "")} if t["team_id"] in mine else {})
                  for t in teams],
        "schedule": schedule,
        "locations": common.query_all(db.locations, site_id),
        "rosters": rosters,
        "teammates": teammates,
    })


def _update_child(site_id, player, body, email, sub, *, parent):
    if not parent and body.keys() - {*common.ROSTER_FIELDS, "phone", "contact_email", "photo", "photo_preview"}:
        return common.json_response(403, {"error": "Players can only edit roster details, photo and contact information."})
    original = dict(player)
    error = common.apply_roster(player, body)
    if error:
        return common.json_response(400, {"error": error})
    if "photo" in body:
        photo = str(body["photo"] or "").strip()
        if photo and not common.own_upload(site_id, photo, email, sub):
            return common.json_response(400, {"error": "Upload a player photo using the photo picker."})
        player["photo"] = photo
        player["photo_preview"] = str(body.get("photo_preview") or "").strip()[:500]
        common.keep_preview(player, "photo")
    if "contact_email" in body:
        address = str(body["contact_email"] or "").strip()
        if address and (len(address) > 254 or not common.EMAIL_RE.fullmatch(address)):
            return common.json_response(400, {"error": "Check the contact email."})
        player["contact_email"] = address
    before = _own_email(player)
    if "phone" in body:
        player["phone"] = str(body.get("phone") or "").strip()[:40]
    if "email" in body:
        value = str(body.get("email") or "").strip()[:254]
        if value and not common.EMAIL_RE.fullmatch(value):
            return common.json_response(400, {"error": "Check the player's email."})
        player["email"] = value
        if value.lower() != before:
            player["sign_in_allowed"] = False  # an approval was for the old address
    if "sign_in_allowed" in body:
        player["sign_in_allowed"] = body.get("sign_in_allowed") is True
    error = common.save_player(db.resource, player, {"player": {before} - {""}}, {"player": {_own_email(player)} - {""}},
                        actor=email, original=original)
    if error:
        return error
    common.sync_person(db.resource, player, email)  # their rows on other teams too
    if any(original.get(k) != player.get(k) for k in (*common.ROSTER_FIELDS, "photo")):
        common.refresh_site(site_id)
    return common.json_response(200, _child_view(player, _today()) if parent else {k: player.get(k, "") for k in OWN_FIELDS})


def _new_contact(value):
    """A contact a parent adds: with an email they can sign in, and they get
    club messages."""
    person = {f: str(value.get(f) or "").strip()[:limit]
              for f, limit in (("name", 100), ("relationship", 30), ("email", 254), ("phone", 40), ("contact_email", 254))}
    if not person["name"] and not person["email"]:
        raise ValueError("Add the contact's name or email.")
    person["relationship"] = common.clean_relationship(person["relationship"])
    for field in ("email", "contact_email"):
        if person[field] and not common.EMAIL_RE.fullmatch(person[field]):
            raise ValueError(f"Check the email for {person['name'] or person[field]}.")
    return {**person, "notify": True, "can_sign_in": bool(person["email"]), "hide_contact": value.get("hide_contact") is True,
            **common.guardian_extras(value)}


def _new_child(site_id, value):
    """A child a parent adds: on no team until the club places them."""
    child = {"site_id": site_id, "player_id": str(uuid.uuid4()), "team_id": "", "number": "", "grade": "",
             "weight": "", "position": "", "height": "", "photo": "", "bio": "", "birth_date_public": False,
             "sign_in_allowed": False, "email": "", "phone": "",
             "first_name": str(value.get("first_name") or "").strip()[:50],
             "last_name": str(value.get("last_name") or "").strip()[:50],
             "birth_date": str(value.get("birth_date") or "")}
    if not child["first_name"]:
        raise ValueError("Add the child's first name.")
    if not common.valid_date(child["birth_date"]):
        raise ValueError(f"Add {child['first_name']}'s birth date.")
    return child


def is_head(family, email):
    """The family's original parent (the one it was made for): they manage
    the children, add and remove contacts, and keep the details of contacts
    who don't sign in. Everyone else manages only their own entry."""
    return common.lower((family.get("parent") or {}).get("email")) == email


def may_edit_person(family, index, email):
    people = [family.get("parent") or {}, *(family.get("contacts") or [])]
    if not 0 <= index < len(people):
        return False
    person = people[index]
    if common.lower(person.get("email")) == email:
        return True  # their own details
    return is_head(family, email) and index > 0 and not common.signs_in(person)


def _update_family(site_id, family, kids, body, email):
    """Applies only what `body` sends: edits to `parent` and `contacts` (one
    entry per current contact), `remove_contacts` (indexes), `add_contacts`,
    `add_children`. A sign-in email on file can't change here (that would
    hand someone the family's access); sign-in settings and teams are
    admins'."""
    if body.get("family_revision", family.get("family_revision")) != family.get("family_revision"):
        raise common.Conflict("Family contacts changed. Reload before editing.")
    original = dict(family)
    contacts = family.get("contacts") or []
    parent, edits, removed, added, new_kids = _family_changes(body, contacts)
    _check_family_rights(family, email, [parent, *edits], removed, added or new_kids)
    people = [dict(family["parent"]), *(dict(c) for c in contacts)]
    for person, changes in zip(people, [parent, *edits]):
        _apply_person(person, changes)
    kept = [c for i, c in enumerate(people[1:]) if i not in set(removed)]
    try:
        kept += [_new_contact(c) for c in added]
        children = [_new_child(site_id, c) for c in new_kids]
    except ValueError as e:
        raise common.Bad(str(e)) from None
    _check_people(people[0], kept, contacts)
    _check_children(kids, children, family)
    player_ids = common.family_players(family)
    family.update(parent=people[0], contacts=kept, updated_at=common.now_ms(), updated_by=email)
    if children:
        family["player_ids"] = player_ids + [c["player_id"] for c in children]
        family.pop("children", None)
    error = common.save_family(db.resource, family, {"family": common.family_sign_in_emails(original)}, {"family": common.family_sign_in_emails(family)},
                        actor=email, original=original, children=[(c, {}, {"player": set()}, {}) for c in children])
    if error:
        return error
    return common.json_response(200, {**_family_view(family), "added_children": [_child_view(c, _today()) for c in children]})


def _family_changes(body, contacts):
    """(parent edits, contact edits, removed indexes, added contacts, added
    children), checked for shape."""
    parent = body.get("parent", {})
    edits = body.get("contacts", [{} for _ in contacts])
    removed = body.get("remove_contacts") or []
    added = body.get("add_contacts") or []
    new_kids = body.get("add_children") or []
    if (not isinstance(parent, dict) or not isinstance(edits, list) or len(edits) != len(contacts)
            or not all(isinstance(c, dict) for c in edits)
            or not isinstance(removed, list) or not all(isinstance(i, int) and 0 <= i < len(contacts) for i in removed)
            or not isinstance(added, list) or not all(isinstance(c, dict) for c in added)
            or not isinstance(new_kids, list) or not all(isinstance(c, dict) for c in new_kids)):
        raise common.Bad("Reload the family before editing contacts.")
    return parent, edits, removed, added, new_kids


def _check_family_rights(family, email, changes_by_person, removed, adding):
    """Each person edits their own details; the original parent sets
    relationships (a pick list: it decides who sees the statement), adds
    and removes people. Anyone may remove themselves."""
    head = is_head(family, email)
    main = family["parent"].get("name") or "the family’s main parent"
    people_before = [family["parent"], *(family.get("contacts") or [])]
    for index, changes in enumerate(changes_by_person):
        relationship = "relationship" in changes and str(changes["relationship"] or "").strip() != str(
            people_before[index].get("relationship") or "").strip()
        if relationship and not head:
            raise common.Forbidden(f"Only {main} sets relationships.")
        if {k for k in changes if k != "relationship"} and not may_edit_person(family, index, email):
            raise common.Forbidden("Each person manages their own details. Ask them to sign in and change them.")
    if not head and (adding or any(not may_edit_person(family, i + 1, email) for i in removed)):
        raise common.Forbidden(f"Only {main} adds or removes people here. You can remove yourself.")


def _apply_person(person, changes):
    """One person's own fields from `changes`."""
    for field, limit in (("phone", 40), ("name", 100), ("relationship", 30), ("contact_email", 254)):
        if field not in changes:
            continue
        value = str(changes[field] or "").strip()[:limit]
        if field == "contact_email" and value and not common.EMAIL_RE.fullmatch(value):
            raise common.Bad("Check the contact email.")
        if field == "relationship":
            try:
                value = common.clean_relationship(value, person.get("relationship"))
            except ValueError as e:
                raise common.Bad(str(e)) from None
        person[field] = value
    if "hide_contact" in changes:
        person["hide_contact"] = changes["hide_contact"] is True
    person.update(common.guardian_extras(changes, person))


def _check_people(parent, kept, contacts):
    """Up to 3 contacts (a family that had more from before keeps them but
    can't add), one Spouse, an email each."""
    if len(kept) > max(common.MAX_CONTACTS, len(contacts)):
        raise common.Bad(f"A family can have up to {common.MAX_CONTACTS} other contacts.")
    if common.spouse_count(kept) > max(common.MAX_SPOUSES, common.spouse_count(contacts)):
        raise common.Bad("A family can have one Spouse; the other contacts are someone else.")
    emails = [e.lower() for e in [parent.get("email"), *(c.get("email") for c in kept)] if e]
    if len(set(emails)) != len(emails):
        raise common.Bad("Each person in a family needs their own email.")


def _check_children(kids, children, family):
    """New children: not a name the family has, within the limit."""
    names = {(str(k.get("first_name", "")).lower(), str(k.get("last_name", "")).lower()) for k in kids}
    for child in children:
        name = (child["first_name"].lower(), child["last_name"].lower())
        if name in names:
            raise common.Bad(f"{child['first_name']} is already in your family.")
        names.add(name)
    if len(common.family_players(family)) + len(children) > common.MAX_PLAYERS:
        raise common.Bad("Ask the club to add more children.")


def _joined_today(email, since):
    """Clubs this account joined online since `since` (any club)."""
    count = 0
    for link in db.family.query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("kind") != "family":
            continue
        family = db.families.get_item(Key={"site_id": link.get("site_id"), "family_id": link.get("ref_id")}).get("Item") or {}
        if family.get("source") == "online" and family.get("created_by") == email and int(family.get("created_at") or 0) >= since:
            count += 1
    return count


def _family_of(site_id, email):
    """The club's family this email heads or signs in to, if any."""
    return next((f for f in common.query_all(db.families, site_id) if email in common.family_sign_in_emails(f)), None)


def _join_info(site, email, access):
    """For the join screen: the club's name and whether this person can join."""
    member = bool(access and any(access.values()))
    blocked = common.access_blocked(site["site_id"], email)
    family = None if member or blocked else _family_of(site["site_id"], email)
    pending = bool(family and common.family_pending(family) and common.family_signs_in(family, common.club_today(site)))
    return common.json_response(200, {"club": site.get("name", ""), "logo": site.get("logo", ""), "member": member,
                               "open": not blocked and not member and not family, "pending": pending,
                               "in_family": bool(family) and not pending})


def _join(site, email, body):
    """Creates the caller's family: them as its parent, their children on
    no team (the club places them through Registration)."""
    site_id = site["site_id"]
    if common.access_blocked(site_id, email):
        return common.json_response(403, {"error": "Ask the club about your access."})
    since = common.now_ms() - DAY_MS
    families = common.query_all(db.families, site_id)
    if common.plan_full(site, "families", len(families)):
        # Full (the plan's family limit): refused, and the admins told.
        name = site.get("name") or "The club"
        common.send_email(common.club_staff_emails(site_id, {"admin"}), f"{name} is full: a family couldn't join",
                   f"{email} tried to join {name} online, but the club has as many families as its plan allows. {common.CHANGE_PLAN} "
                   f"Or remove families you no longer need (Parents), then ask them to try again.\n\n{common.app_link('#/')}", site=site)
        return common.json_response(403, {"error": f"{name} can't take new families online right now. Contact the club to join."})
    recent = [f for f in families if f.get("source") == "online" and int(f.get("created_at") or 0) >= since]
    if len(recent) >= JOINS_PER_CLUB_PER_DAY:
        return common.json_response(429, {"error": "Lots of families are joining right now. Try again tomorrow, or ask the club to add you."})
    if _joined_today(email, since) >= JOINS_PER_ACCOUNT_PER_DAY:
        return common.json_response(429, {"error": "You've joined several clubs today. Try again tomorrow."})
    existing = _family_of(site_id, email)
    if existing:
        return common.json_response(409, {"error": "Your email is already on a family at this club. If you can't get in, ask the club "
                                            "to turn your family's sign-in back on."})
    parent, kids = body.get("parent"), body.get("children")
    if not isinstance(parent, dict) or not isinstance(kids, list) or not all(isinstance(k, dict) for k in kids):
        return common.json_response(400, {"error": "Fill in your details and your children's."})
    person = {f: str(parent.get(f) or "").strip()[:limit] for f, limit in (("name", 100), ("relationship", 30), ("phone", 40))}
    if not person["name"]:
        return common.json_response(400, {"error": "Add your name."})
    try:
        person["relationship"] = common.clean_relationship(person["relationship"])
    except ValueError as e:
        return common.json_response(400, {"error": str(e)})
    if not kids:
        return common.json_response(400, {"error": "Add at least one child."})
    if len(kids) > MAX_JOIN_CHILDREN:
        return common.json_response(400, {"error": f"Add up to {MAX_JOIN_CHILDREN} children here; the club can add more."})
    try:
        children = [_new_child(site_id, k) for k in kids]
    except ValueError as e:
        return common.json_response(400, {"error": str(e)})
    names = [(c["first_name"].lower(), c["last_name"].lower()) for c in children]
    if len(set(names)) != len(names):
        return common.json_response(400, {"error": "A child is listed twice."})
    now = common.now_ms()
    family = {"site_id": site_id, "family_id": str(uuid.uuid4()),
              "parent": {**person, "email": email, "contact_email": "", "hide_contact": False},
              "contacts": [], "player_ids": [c["player_id"] for c in children], "sign_in": "on", "access_until": "",
              "source": "online", "approval": "pending", "created_at": now, "created_by": email, "updated_at": now, "updated_by": email}
    error = common.save_family(db.resource, family, {}, {"family": common.family_sign_in_emails(family)}, actor=email,
                        children=[(c, {}, {"player": set()}, {}) for c in children])
    if error:
        return error
    # Emails (common.send_email: test mode): a welcome to them, a heads-up
    # to the staff who approve families.
    club, kids = site.get("name") or "The club", ", ".join(common.player_name(c, 'your child') for c in children)
    common.send_email([email], f"{club}: thanks for joining",
               f"Thanks for joining {club}! You can register {kids} now: {common.app_link(f'#/sites/{site_id}/parent/registration')}"
               f"\n\nThe club will approve your family soon; messages and team features open then.\n\n{club}")
    common.send_email(common.club_staff_emails(site_id, ("admin",)), f"{club}: new family to approve",
               f"{person['name']} ({email}) joined {club} online with {kids}.\n\n"
               f"Approve them in Tasks: {common.app_link(f'#/sites/{site_id}/admin/tasks')}")
    return common.json_response(201, {"family_id": family["family_id"], "children": [_child_view(c, _today()) for c in children]})


def _member(req):
    """`who`: someone with family access to the club, kept as `req.access`
    (_access). None looks the same as no such club."""
    site = common.club_exists(req)
    req.access = _access(site, req.email)
    if not any(req.access.values()):
        raise common.NotFound()
    return site


@api.route("GET /sites/{site_id}/family", who=common.club_exists)
def portal(req):
    access = _access(req.site, req.email)
    if any(access.values()):
        return _get(req.site, access, req.email)
    # A family waiting for approval gets only what the portal needs to offer
    # Registration (and Billing for paying it).
    if not common.caller_families(req.site, req.email, pending=True):
        raise common.NotFound()
    return 200, {"site": _portal_site(req.site), "roles": ["parent"], "pending": True,
                 "families": [], "children": [], "me": [], "teams": [], "schedule": []}


@api.route("GET /sites/{site_id}/family/join", who=common.club_exists)
def join_info(req):
    return _join_info(req.site, req.email, _access(req.site, req.email))


@api.route("POST /sites/{site_id}/family/join", who=common.club_exists)
def join(req):
    if any(_access(req.site, req.email).values()):
        raise common.Conflict("You're already part of this club.")
    return _join(req.site, req.email, req.body)


@api.route("PUT /sites/{site_id}/family/families/{family_id}", who=_member)
def update_family(req):
    family = next((f for f in req.access["families"] if f["family_id"] == req.params.get("family_id")), None)
    if family is None:
        raise common.NotFound()
    kids = [p for p in req.access["parent"] if p["player_id"] in common.family_players(family)]
    return _update_family(req.site_id, family, kids, req.body, req.email)


@api.route("PUT /sites/{site_id}/family/players/{player_id}", who=_member)
def update_player(req):
    player_id = req.params.get("player_id")
    player = next((p for p in req.access["parent"] if p["player_id"] == player_id), None)
    parent = player is not None
    # Only the family's original parent manages the children.
    if parent and not any(is_head(f, req.email) and player_id in common.family_players(f) for f in req.access["families"]):
        raise common.Forbidden("Only the family's main parent changes the children's details.")
    if not parent:
        player = next((p for p in req.access["player"] if p["player_id"] == player_id), None)
    if player is None:
        raise common.NotFound()
    sub = common.caller_claims(req.event).get("sub")
    return _update_child(req.site_id, player, req.body, req.email, sub, parent=parent)


handler = api
