import os
import re
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key

from common import (ROSTER_FIELDS, access_blocked, apply_roster, caller_email, caller_families, family_guardians,
                    family_player_ids, family_players, family_sign_in_emails, json_body, json_response, query_all,
                    refresh_site, save_family, save_player, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
locations_table = dynamodb.Table(os.environ["LOCATIONS_TABLE_NAME"])
family_table = dynamodb.Table(os.environ["FAMILY_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])

# The family portal. Access from verified email on club data, not Staff:
# - parent: the parent or a sign-in contact of a family (Families; while its
#   sign-in is on and not past access_until): the family record, its linked
#   children's profiles and team schedules, under-13 sign-in approval
# - player: own email, if 13+ or approved: profile and team schedule
# Parents may have an extra flag to manage events for a linked child’s team.
# The Family table only finds candidates; everything is re-checked against
# Families, player, and team rows. Parents and players can edit roster details.
# Only parents can approve player access. Parents may add and remove their
# family's contacts (one with an email can sign in) and add children (on no
# team); sign-in emails of existing people, family sign-in and teams are
# admins'.
SIGN_IN_AGE = 13
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
SITE_FIELDS = ("site_id", "name", "slug", "logo", "theme", "published_at")
TEAM_FIELDS = ("team_id", "name", "division", "season_id", "photo", "description")
# The player's own view of their record: no guardians.
OWN_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number", "position", "grade", "height", "weight",
              "photo", "bio", "birth_date", "birth_date_public", "email", "contact_email", "phone")
CONTACT_FIELDS = ("player_id", "team_id", "first_name", "last_name", "number")
# What a parent sees of their family: everything but who changed it.
FAMILY_FIELDS = ("family_id", "family_revision", "parent", "contacts", "access_until")
MAX_CONTACTS = 6
MAX_PLAYERS = 20


def _today():
    return datetime.now(timezone.utc).date()


def _age(birth_date, today):
    try:
        born = datetime.strptime(str(birth_date), "%Y-%m-%d").date()
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def _needs_approval(player, today):
    """Under 13, or no birth date: a parent must approve the player's own
    sign-in (COPPA). Kept in step with the sites Lambda."""
    age = _age(player.get("birth_date") or "", today)
    return age is None or age < SIGN_IN_AGE


def _own_email(player):
    return str(player.get("email") or "").strip().lower()


def _access(site, email):
    """This email's family access to the club, re-checked against the rows:
    {"parent": [players], "families": [families], "player": [players]}."""
    site_id = site["site_id"]
    today = _today()
    access = {"parent": [], "families": [], "player": []}
    # An admin disabled this person's access to the club (Edit Access).
    if access_blocked(site_id, email):
        return access
    access["families"] = caller_families(site, email)
    for player_id in sorted(family_player_ids(access["families"])):
        player = players_table.get_item(Key={"site_id": site_id, "player_id": player_id}).get("Item")
        if player:
            access["parent"].append(player)
    links = family_table.query(KeyConditionExpression=Key("email").eq(email)).get("Items", [])
    for link in links:
        if link.get("site_id") != site_id:
            continue
        kind, ref_id = link.get("kind"), link.get("ref_id")
        # Legacy team_parent links cannot grant access.
        if kind != "player":
            continue
        player = players_table.get_item(Key={"site_id": site_id, "player_id": ref_id}).get("Item")
        if not player:
            continue
        if _own_email(player) == email:
            if not _needs_approval(player, today) or player.get("sign_in_allowed") is True:
                access["player"].append(player)
    return access


def _child_view(player, today):
    """A parent's view of their child: the whole record, plus whether the
    child's own sign-in needs (or has) the parent's approval."""
    view = {k: v for k, v in player.items() if k not in ("guardians", "family_revision")}
    return {**view, "needs_approval": _needs_approval(player, today), "sign_in_allowed": player.get("sign_in_allowed") is True}


def _family_view(family):
    return {f: family.get(f) for f in FAMILY_FIELDS} | {"player_ids": family_players(family)}


def _get(site, access, email):
    site_id = site["site_id"]
    today = _today()
    children, me = access["parent"], access["player"]
    team_ids = {p.get("team_id") for p in children + me}
    teams = [t for t in query_all(teams_table, site_id) if t["team_id"] in team_ids]
    # Their teams' schedule, plus club-wide events.
    schedule = [g for g in query_all(schedule_table, site_id) if g.get("team_id") in team_ids or g.get("team_id") == ""]
    rosters = {}
    teammates = []
    own_ids = {child["player_id"] for child in children}
    child_teams = {child["team_id"] for child in children if child.get("team_id")}
    mine = {t["team_id"] for t in teams if t["team_id"] in child_teams and email in (t.get("team_parent_emails") or [])}
    if mine or child_teams:
        families = query_all(families_table, site_id)
        for p in query_all(players_table, site_id):
            if p.get("team_id") in child_teams and p["player_id"] not in own_ids:
                row = {k: p.get(k, "") for k in (*CONTACT_FIELDS, *ROSTER_FIELDS, "photo", "bio")}
                row["guardians"] = [] if p.get("hide_contact") else family_guardians(families, p["player_id"], visible_only=True)
                teammates.append(row)
            if p.get("team_id") in mine:
                row = {f: p.get(f, "") for f in CONTACT_FIELDS}
                row["guardians"] = [] if p.get("hide_contact") else family_guardians(families, p["player_id"], notify_only=True, visible_only=True)
                rosters.setdefault(p["team_id"], []).append(row)
    return json_response(200, {
        "site": {f: site.get(f) for f in SITE_FIELDS},
        # A family with no children in the club still signs in (its files).
        "roles": [r for r in ("parent", "player") if access["families" if r == "parent" else r]],
        "families": [_family_view(fam) for fam in access["families"]],
        "children": [_child_view(p, today) for p in children],
        "me": [{f: p.get(f, "") for f in OWN_FIELDS} for p in me],
        "teams": [{f: t.get(f, "") for f in TEAM_FIELDS} | {"team_parent": t["team_id"] in mine}
                  for t in teams],
        "schedule": schedule,
        "locations": query_all(locations_table, site_id),
        "rosters": rosters,
        "teammates": teammates,
    })


def _update_child(site_id, player, body, email, sub, *, parent):
    if not parent and body.keys() - {*ROSTER_FIELDS, "phone", "contact_email", "photo"}:
        return json_response(403, {"error": "Players can only edit roster details, photo and contact information."})
    original = dict(player)
    error = apply_roster(player, body)
    if error:
        return json_response(400, {"error": error})
    if "photo" in body:
        photo = str(body["photo"] or "").strip()
        prefix = f"{os.environ['SITES_ORIGIN']}/uploads/{sub}/"
        if photo and (not sub or not photo.startswith(prefix) or not re.fullmatch(r"[0-9a-f-]{36}\.(jpg|png|webp|gif)", photo[len(prefix):])):
            return json_response(400, {"error": "Upload a player photo using the photo picker."})
        player["photo"] = photo
    if "contact_email" in body:
        address = str(body["contact_email"] or "").strip()
        if address and (len(address) > 254 or not EMAIL_RE.fullmatch(address)):
            return json_response(400, {"error": "Check the contact email."})
        player["contact_email"] = address
    before = _own_email(player)
    if "phone" in body:
        player["phone"] = str(body.get("phone") or "").strip()[:40]
    if "email" in body:
        value = str(body.get("email") or "").strip()[:254]
        if value and not EMAIL_RE.fullmatch(value):
            return json_response(400, {"error": "Check the player's email."})
        player["email"] = value
        if value.lower() != before:
            player["sign_in_allowed"] = False  # an approval was for the old address
    if "sign_in_allowed" in body:
        player["sign_in_allowed"] = body.get("sign_in_allowed") is True
    error = save_player(dynamodb, player, {"player": {before} - {""}}, {"player": {_own_email(player)} - {""}},
                        actor=email, original=original)
    if error:
        return error
    if any(original.get(k) != player.get(k) for k in (*ROSTER_FIELDS, "photo")):
        refresh_site(site_id)
    return json_response(200, _child_view(player, _today()) if parent else {k: player.get(k, "") for k in OWN_FIELDS})


def _new_contact(value):
    """A contact a parent adds: with an email they can sign in, and they get
    club messages."""
    person = {f: str(value.get(f) or "").strip()[:limit]
              for f, limit in (("name", 100), ("relationship", 30), ("email", 254), ("phone", 40), ("contact_email", 254))}
    if not person["name"] and not person["email"]:
        raise ValueError("Add the contact's name or email.")
    for field in ("email", "contact_email"):
        if person[field] and not EMAIL_RE.fullmatch(person[field]):
            raise ValueError(f"Check the email for {person['name'] or person[field]}.")
    return {**person, "notify": True, "can_sign_in": bool(person["email"]), "hide_contact": value.get("hide_contact") is True}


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
    if not valid_date(child["birth_date"]):
        raise ValueError(f"Add {child['first_name']}'s birth date.")
    return child


def _update_family(site_id, family, kids, body, email):
    """Edits the family's people (`parent`, `contacts`: one entry per current
    contact), removes contacts (`remove_contacts`: their indexes), adds
    contacts (`add_contacts`) and children (`add_children`). A sign-in email
    already on file can't be changed here (that would hand someone else the
    family's access); sign-in settings and teams remain admin-only."""
    if body.get("family_revision", family.get("family_revision")) != family.get("family_revision"):
        return json_response(409, {"error": "Family contacts changed. Reload before editing."})
    original = dict(family)
    parent = body.get("parent", {})
    contacts = family.get("contacts") or []
    edits = body.get("contacts", [{} for _ in contacts])
    removed = body.get("remove_contacts") or []
    added = body.get("add_contacts") or []
    new_kids = body.get("add_children") or []
    if (not isinstance(parent, dict) or not isinstance(edits, list) or len(edits) != len(contacts)
            or not all(isinstance(c, dict) for c in edits)
            or not isinstance(removed, list) or not all(isinstance(i, int) and 0 <= i < len(contacts) for i in removed)
            or not isinstance(added, list) or not all(isinstance(c, dict) for c in added)
            or not isinstance(new_kids, list) or not all(isinstance(c, dict) for c in new_kids)):
        return json_response(400, {"error": "Reload the family before editing contacts."})
    people = [dict(family["parent"]), *(dict(c) for c in contacts)]
    for person, changes in zip(people, [parent, *edits]):
        for field, limit in (("phone", 40), ("name", 100), ("relationship", 30), ("contact_email", 254)):
            if field in changes:
                value = str(changes[field] or "").strip()[:limit]
                if field == "contact_email" and value and not EMAIL_RE.fullmatch(value):
                    return json_response(400, {"error": "Check the contact email."})
                person[field] = value
        if "hide_contact" in changes:
            person["hide_contact"] = changes["hide_contact"] is True
    kept = [c for i, c in enumerate(people[1:]) if i not in set(removed)]
    try:
        kept += [_new_contact(c) for c in added]
        children = [_new_child(site_id, c) for c in new_kids]
    except ValueError as e:
        return json_response(400, {"error": str(e)})
    if len(kept) > MAX_CONTACTS:
        return json_response(400, {"error": f"A family can have up to {MAX_CONTACTS} other contacts."})
    emails = [e.lower() for e in [people[0].get("email"), *(c.get("email") for c in kept)] if e]
    if len(set(emails)) != len(emails):
        return json_response(400, {"error": "Each person in a family needs their own email."})
    names = {(str(k.get("first_name", "")).lower(), str(k.get("last_name", "")).lower()) for k in kids}
    for child in children:
        name = (child["first_name"].lower(), child["last_name"].lower())
        if name in names:
            return json_response(400, {"error": f"{child['first_name']} is already in your family."})
        names.add(name)
    player_ids = family_players(family)
    if len(player_ids) + len(children) > MAX_PLAYERS:
        return json_response(400, {"error": "Ask the club to add more children."})
    family.update(parent=people[0], contacts=kept, updated_at=int(datetime.now(timezone.utc).timestamp() * 1000), updated_by=email)
    if children:
        family["player_ids"] = player_ids + [c["player_id"] for c in children]
        family.pop("children", None)
    error = save_family(dynamodb, family, {"family": family_sign_in_emails(original)}, {"family": family_sign_in_emails(family)},
                        actor=email, original=original, children=[(c, {}, {"player": set()}, {}) for c in children])
    if error:
        return error
    return json_response(200, {**_family_view(family), "added_children": [_child_view(c, _today()) for c in children]})


def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, player_id = params.get("site_id"), params.get("player_id")

    family_id = params.get("family_id")
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    access = _access(site, email) if site else None
    # No family access looks the same as no such club.
    if not access or not any(access.values()):
        return json_response(404, {"error": "not found"})

    if method == "GET" and not player_id and not family_id:
        return _get(site, access, email)

    if method == "PUT" and family_id:
        family = next((f for f in access["families"] if f["family_id"] == family_id), None)
        if family is None:
            return json_response(404, {"error": "not found"})
        kids = [p for p in access["parent"] if p["player_id"] in family_players(family)]
        return _update_family(site_id, family, kids, json_body(event), email)

    if method == "PUT" and player_id:
        player = next((p for p in access["parent"] if p["player_id"] == player_id), None)
        parent = player is not None
        if not parent:
            player = next((p for p in access["player"] if p["player_id"] == player_id), None)
        if player is None:
            return json_response(404, {"error": "not found"})
        sub = event["requestContext"]["authorizer"]["jwt"]["claims"].get("sub")
        return _update_child(site_id, player, json_body(event), email, sub, parent=parent)

    return json_response(400, {"error": "unsupported request"})
