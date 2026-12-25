import os
import re
import time
import uuid

import boto3

from common import (MAX_TEAM_PARENTS, access_blocked, activity, app_link, audited, caller_email, club_today, family_open, family_pending, family_players, family_sign_in_emails, guardian_extras, json_body, json_response, owner_files, query_all, refresh_site, runs_club, save_family, send_email, staff_member, sync_person, valid_date)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
files_table = dynamodb.Table(os.environ["PLAYER_FILES_TABLE_NAME"])

# Families (admins only; the Parents section): a household the club keeps.
# - parent: the main parent, who signs in with their email
# - contacts: spouses, partners, grandparents...; `notify` marks who gets
#   club messages, `can_sign_in` (needs an email) lets them sign in too
# - player_ids: the children, as their player rows (one per team). The form
#   edits them as `children` (name, birth date, email, phone, team), which
#   this Lambda writes to the Players table (_apply_children)
# - sign_in "off" stops everyone's sign-in; `access_until` ends it after that
#   day (common.family_open)
# The Family index holds each sign-in email (kind "family"), re-put on every
# save. Billing will hang off family_id.
PERSON_TEXT = {"name": 100, "relationship": 30, "email": 254, "phone": 40}
MAX_CONTACTS = 3
MAX_PLAYERS = 20
# What the Parents form edits on a child's player row; the rest (number,
# position, photo...) is managed in Players.
CHILD_TEXT = {"first_name": 50, "last_name": 50, "email": 254, "phone": 40}
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def _now():
    return int(time.time() * 1000)


def _person(value):
    entry = {field: str(value.get(field) or "").strip()[:limit] for field, limit in PERSON_TEXT.items()}
    if entry["email"] and not EMAIL_RE.fullmatch(entry["email"]):
        raise ValueError(f"Check the email for {entry['name'] or entry['email']}.")
    if value.get("contact_email"):
        address = str(value["contact_email"]).strip()[:254]
        if not EMAIL_RE.fullmatch(address):
            raise ValueError("Check the contact email.")
        entry["contact_email"] = address
    return entry


def _apply_fields(family, body, site_id):
    """Copies the editable fields from body onto family; returns an error or
    None."""
    try:
        if "parent" in body:
            if not isinstance(body["parent"], dict):
                return "Invalid parent."
            previous = family.get("parent") or {}
            family["parent"] = _person(body["parent"])
            family["parent"]["hide_contact"] = body["parent"].get("hide_contact") is True
            family["parent"].update(guardian_extras(body["parent"], previous))
        if "contacts" in body:
            contacts = body.get("contacts") or []
            # Up to 3; a family that had more from before keeps them but can't add.
            limit = max(MAX_CONTACTS, len(family.get("contacts") or []))
            if not isinstance(contacts, list) or len(contacts) > limit or not all(isinstance(c, dict) for c in contacts):
                return f"Up to {MAX_CONTACTS} other contacts."
            cleaned = []
            for c in contacts:
                entry = _person(c)
                if not any(entry.values()):
                    continue
                entry["notify"] = c.get("notify") is True
                entry["can_sign_in"] = c.get("can_sign_in") is True
                entry["hide_contact"] = c.get("hide_contact") is True
                entry.update(guardian_extras(c))
                if entry["can_sign_in"] and not entry["email"]:
                    return f"{entry['name'] or 'A contact'} needs an email to sign in."
                cleaned.append(entry)
            family["contacts"] = cleaned
        # Older rows kept `children` [{player_ids}].
        if "children" in family:
            family["player_ids"] = family_players(family)
            del family["children"]
        # Linking existing players only (the form sends `children`).
        if "player_ids" in body and "children" not in body:
            links = body.get("player_ids") or []
            if not isinstance(links, list) or len(links) > MAX_PLAYERS:
                return f"Up to {MAX_PLAYERS} players per family."
            club_players = {p["player_id"] for p in query_all(players_table, site_id)}
            family["player_ids"] = sorted({str(p) for p in links} & club_players)
    except ValueError as e:
        return str(e)
    if "sign_in" in body:
        family["sign_in"] = "off" if body.get("sign_in") == "off" else "on"
    if "access_until" in body:
        until = str(body.get("access_until") or "")
        if until and not valid_date(until):
            return "The access end date must be YYYY-MM-DD."
        family["access_until"] = until
    parent = family.get("parent") or {}
    if not parent.get("name") and not parent.get("email"):
        return "Add the parent's name or email."
    emails = [e for e in [parent.get("email")] + [c["email"] for c in family.get("contacts") or []] if e]
    if len({e.lower() for e in emails}) != len(emails):
        return "Each person in a family needs their own email."
    return None


def _player_emails(player):
    """The Family index links a player row holds: the player's own email."""
    own = str(player.get("email") or "").strip().lower()
    return {"player": {own} if own else set()}


def _apply_children(family, children, site_id):
    """The form's children -> player rows. Each child is {player_id?,
    first_name, last_name, birth_date, birth_date_public, hide_contact,
    email, phone, team_id ("" = none)}:
    a known player_id edits that row; a new child reuses the team's player
    of the same name, else becomes a new player row. A child taken out
    stays on the roster (delete in Players). Returns (error, writes):
    nothing is written here; writes are (player, links before, after)."""
    if not isinstance(children, list) or len(children) > MAX_PLAYERS or not all(isinstance(c, dict) for c in children):
        return f"Up to {MAX_PLAYERS} children (one per team they play on).", []
    players = {p["player_id"]: p for p in query_all(players_table, site_id)}
    teams = {t["team_id"] for t in query_all(teams_table, site_id)}
    writes, ids = [], []
    for c in children:
        entry = {field: str(c.get(field) or "").strip()[:limit] for field, limit in CHILD_TEXT.items()}
        name = " ".join(filter(None, (entry["first_name"], entry["last_name"])))
        if not name:
            return "Add each child's name.", []
        birth_date = str(c.get("birth_date") or "")
        if birth_date and not valid_date(birth_date):
            return f"{name}: birth dates are YYYY-MM-DD.", []
        if entry["email"] and not EMAIL_RE.fullmatch(entry["email"]):
            return f"Check {name}'s email.", []
        # "" = no team: a player row on no roster (a sibling not in the club).
        team_id = str(c.get("team_id") or "")
        if team_id and team_id not in teams:
            return f"{name}'s team no longer exists. Pick another.", []
        player = players.get(str(c.get("player_id") or ""))
        if player is None and team_id:
            same = [p for p in players.values() if p.get("team_id") == team_id and p["player_id"] not in ids
                    and (str(p.get("first_name") or "").lower(), str(p.get("last_name") or "").lower())
                    == (entry["first_name"].lower(), entry["last_name"].lower())]
            player = same[0] if same else None
        if player is None:
            player = {"site_id": site_id, "player_id": str(uuid.uuid4()), "number": "", "birth_date_public": False,
                      "sign_in_allowed": False, "grade": "", "weight": "", "position": "", "height": "", "photo": "",
                      "bio": ""}
            before = {}
        elif player["player_id"] in ids:
            return f"{name} is listed twice.", []
        else:
            before = _player_emails(player)
            player = dict(player)
        original = dict(player) if before else {}
        changed = {**entry, "birth_date": birth_date, "team_id": team_id}
        if "birth_date_public" in c:  # Roster blocks show it only when true
            changed["birth_date_public"] = c.get("birth_date_public") is True
        if "hide_contact" in c:
            changed["hide_contact"] = c.get("hide_contact") is True
        ids.append(player["player_id"])
        if before and all(player.get(k, "") == v for k, v in changed.items()):
            continue
        player.update(changed)
        if before and _player_emails(player) != before:
            player["sign_in_allowed"] = False  # a parent's approval was for the old address
        writes.append((player, before, _player_emails(player), original))
    family["player_ids"] = ids
    return None, writes


def _parent_email(family):
    return str((family.get("parent") or {}).get("email") or "").lower()


def _email_taken(site_id, family):
    """An error if the family's parent email is already another family's
    parent, else None (that's the same household twice). Contacts may be in
    several families: a grandparent of two families' children."""
    mine = _parent_email(family)
    for other in query_all(families_table, site_id) if mine else []:
        if other["family_id"] != family["family_id"] and _parent_email(other) == mine:
            return f"{family['parent']['email']} is already the parent of another family. Add them as a contact instead."
    return None


def _links(family):
    return {"family": family_sign_in_emails(family)}


def _prepare_teams(site, family, request, actor, writes, actions, updated):
    """Validate assignments against the edited roster and queue changes for the family transaction."""
    site_id = site["site_id"]
    if not isinstance(request, dict):
        return json_response(400, {"error": "Invalid team parent selection."})
    email = str(request.get("email") or "").strip().lower()
    changes = request.get("changes")
    if (email not in family_sign_in_emails(family) or not isinstance(changes, dict) or not changes
            or len(changes) > MAX_PLAYERS or not all(isinstance(v, bool) for v in changes.values())):
        return json_response(400, {"error": "Select a parent who can sign in and at least one team change."})
    if any(changes.values()) and (not family_open(family, club_today(site)) or access_blocked(site_id, email)):
        return json_response(400, {"error": "Enable parent access before assigning teams."})

    linked = set(family_players(family))
    players = {p["player_id"]: p for p in query_all(players_table, site_id, ConsistentRead=True)}
    players.update({p["player_id"]: p for p, *_ in writes})
    roster = {players[pid].get("team_id") for pid in linked if pid in players}
    teams = {t["team_id"]: t for t in query_all(teams_table, site_id, ConsistentRead=True)}
    event = activity(site_id, "family_id", family["family_id"], actor, "team_parent_updated")
    event["fields"] = []
    for tid, add in changes.items():
        team = teams.get(tid)
        if not team or tid not in roster:
            return json_response(400, {"error": "Choose teams where this family has a player."})
        before = team.get("team_parent_emails") or []
        if (email in before) == add:
            return json_response(409, {"error": "Assignments changed. Reload before saving."})
        if add and len(before) >= MAX_TEAM_PARENTS:
            return json_response(400, {"error": f"{team['name']} already has {MAX_TEAM_PARENTS} team parents."})
        after = sorted([*before, email]) if add else [e for e in before if e != email]
        values = {":after": after}
        condition = "attribute_not_exists(team_parent_emails)"
        if "team_parent_emails" in team:
            values[":before"] = team["team_parent_emails"]
            condition = "team_parent_emails = :before"
        actions.append({"Update": {
            "TableName": teams_table.name, "Key": {"site_id": site_id, "team_id": tid},
            "UpdateExpression": "SET team_parent_emails = :after",
            "ConditionExpression": "attribute_exists(team_id) AND " + condition, "ExpressionAttributeValues": values,
        }})
        key = {"email": email, "link": f"{site_id}#team_parent#{tid}"}
        index = os.environ["FAMILY_TABLE_NAME"]
        if add:
            actions.append({"Put": {"TableName": index, "Item": {**key, "site_id": site_id, "kind": "team_parent", "ref_id": tid}}})
        else:
            actions.append({"Delete": {"TableName": index, "Key": key}})
        updated.append({**team, "team_parent_emails": after})
        event["fields"].append(("Added to " if add else "Removed from ") + team["name"])
    actions.append({"Put": {"TableName": os.environ["FILE_LOG_TABLE_NAME"], "Item": event}})
    return None


def _emails(site, family, original, approved):
    """Approval, and invites to sign-in emails new on this family
    (common.send_email: test mode). Not while sign-in is off."""
    club, link = site.get("name") or "The club", app_link(f"#/club/{site['site_id']}")
    if family.get("sign_in") == "off" or family_pending(family):
        return
    if approved:
        send_email(family_sign_in_emails(family), f"{club}: your family is approved",
                   f"Welcome! {club} approved your family. Messages, volunteer sign-ups, your family's details and "
                   f"team features are open now.\n\nSign in: {link}\n\n{club}")
    new = family_sign_in_emails(family) - (family_sign_in_emails(original) if original else set())
    if new:
        send_email(new, f"You've been added to {club}",
                   f"{club} added you to a family so you can see your children's teams, schedules and registrations.\n\n"
                   f"Sign in (or create an account) with this email address: {link}\n\n{club}")


def _save(site, family, body, actor, *, creating=False):
    site_id = site["site_id"]
    original = {} if creating else dict(family)
    if body.get("family_revision", family.get("family_revision")) != family.get("family_revision"):
        return json_response(409, {"error": "Family contacts changed. Reload before editing."})
    error = _apply_fields(family, body, site_id) or _email_taken(site_id, family)
    writes = []
    if not error and "children" in body:
        error, writes = _apply_children(family, body["children"], site_id)
    if error:
        return json_response(400, {"error": error})

    # Approving a family that joined online gives it its parent roles.
    approved = body.get("approval") == "approved" and family_pending(family)
    if approved:
        family.pop("approval")
        family.update(approved_at=_now(), approved_by=actor)
    actions, teams = [], []
    if "team_parent" in body:
        error = _prepare_teams(site, family, body["team_parent"], actor, writes, actions, teams)
        if error:
            return error
    family.update(updated_at=family["created_at"] if creating else _now(), updated_by=actor)
    error = save_family(dynamodb, family, {} if creating else _links(original), _links(family), actor=actor,
                        original=original, children=writes, team_actions=actions)
    if error:
        return error
    for child, _old, _new, prior in writes:
        if prior:  # an edited child: their rows on other teams too
            sync_person(dynamodb, child, actor)
    if writes:
        refresh_site(site_id)
    _emails(site, family, original, approved)
    response = {**family, "players": [w[0] for w in writes]}
    if teams:
        response["teams"] = teams
    return json_response(201 if creating else 200, response)


@audited
def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, family_id = params.get("site_id"), params.get("family_id")

    member = staff_member(site_id, email)
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if not site:
        return json_response(404, {"error": "not found"})
    # Admins and Club Managers manage family membership and sign-in settings.
    if not runs_club(member):
        return json_response(403, {"error": "Only club admins and managers can manage families."})

    if method == "POST" and not family_id:
        family = {
            "site_id": site_id,
            "family_id": str(uuid.uuid4()),
            "parent": {field: "" for field in PERSON_TEXT},
            "contacts": [],
            "player_ids": [],
            "sign_in": "on",
            "access_until": "",
            "created_at": _now(),
            "created_by": email,
        }
        return _save(site, family, json_body(event), email, creating=True)

    family = families_table.get_item(Key={"site_id": site_id, "family_id": family_id}).get("Item") if family_id else None
    if family is None:
        return json_response(404, {"error": "not found"})

    if method == "PUT":
        return _save(site, family, json_body(event), email)

    if method == "DELETE":
        # Files are records (contracts): an admin deletes them first, and
        # their history stays in the log.
        count = sum(1 for f in owner_files(files_table, "family_id", family_id) if f.get("status") == "ready")
        if count:
            return json_response(400, {"error": f"This family has {count} file(s). Delete them first."})
        error = save_family(dynamodb, family, _links(family), {}, actor=email, delete=True)
        return error or json_response(204, {})

    return json_response(400, {"error": "unsupported request"})
