import os
import uuid

import common
from common import db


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
# What the Parents form edits on a child's player row; the rest (number,
# position, photo...) is managed in Players.
CHILD_TEXT = {"first_name": 50, "last_name": 50, "email": 254, "phone": 40}


def _person(value, before=None):
    entry = {field: str(value.get(field) or "").strip()[:limit] for field, limit in PERSON_TEXT.items()}
    # A pick list; old free text stays until it's changed.
    entry["relationship"] = common.clean_relationship(entry["relationship"], (before or {}).get("relationship"))
    if entry["email"] and not common.EMAIL_RE.fullmatch(entry["email"]):
        raise ValueError(f"Check the email for {entry['name'] or entry['email']}.")
    if value.get("contact_email"):
        address = str(value["contact_email"]).strip()[:254]
        if not common.EMAIL_RE.fullmatch(address):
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
            family["parent"] = _person(body["parent"], previous)
            family["parent"]["hide_contact"] = body["parent"].get("hide_contact") is True
            family["parent"].update(common.guardian_extras(body["parent"], previous))
        if "contacts" in body:
            contacts = body.get("contacts") or []
            # Up to 3; a family that had more from before keeps them but can't add.
            limit = max(common.MAX_CONTACTS, len(family.get("contacts") or []))
            if not isinstance(contacts, list) or len(contacts) > limit or not all(isinstance(c, dict) for c in contacts):
                return f"Up to {common.MAX_CONTACTS} other contacts."
            cleaned = []
            old_contacts = family.get("contacts") or []
            for i, c in enumerate(contacts):
                entry = _person(c, old_contacts[i] if i < len(old_contacts) else None)
                if not any(entry.values()):
                    continue
                entry["notify"] = c.get("notify") is True
                entry["can_sign_in"] = c.get("can_sign_in") is True
                entry["hide_contact"] = c.get("hide_contact") is True
                entry.update(common.guardian_extras(c))
                if entry["can_sign_in"] and not entry["email"]:
                    return f"{entry['name'] or 'A contact'} needs an email to sign in."
                cleaned.append(entry)
            if common.spouse_count(cleaned) > max(common.MAX_SPOUSES, common.spouse_count(old_contacts)):
                return "One Spouse at most; the other contacts are someone else."
            family["contacts"] = cleaned
        # Older rows kept `children` [{player_ids}].
        if "children" in family:
            family["player_ids"] = common.family_players(family)
            del family["children"]
        # Linking existing players only (the form sends `children`).
        if "player_ids" in body and "children" not in body:
            links = body.get("player_ids") or []
            if not isinstance(links, list) or len(links) > common.MAX_PLAYERS:
                return f"Up to {common.MAX_PLAYERS} players per family."
            club_players = {p["player_id"] for p in common.query_all(db.players, site_id)}
            family["player_ids"] = sorted({str(p) for p in links} & club_players)
    except ValueError as e:
        return str(e)
    if "sign_in" in body:
        family["sign_in"] = "off" if body.get("sign_in") == "off" else "on"
    if "access_until" in body:
        until = str(body.get("access_until") or "")
        if until and not common.valid_date(until):
            return "The access end date must be YYYY-MM-DD."
        family["access_until"] = until
    parent = family.get("parent") or {}
    if not parent.get("name") and not parent.get("email"):
        return "Add the parent's name or email."
    emails = [e for e in [parent.get("email")] + [c["email"] for c in family.get("contacts") or []] if e]
    if len({e.lower() for e in emails}) != len(emails):
        return "Each person in a family needs their own email."
    return None


def _apply_children(family, children, site_id):
    """The form's children -> player rows. Each child is {player_id?,
    first_name, last_name, birth_date, birth_date_public, hide_contact,
    email, phone, team_id ("" = none)}:
    a known player_id edits that row; a new child reuses the team's player
    of the same name, else becomes a new player row. A child taken out
    stays on the roster (delete in Players). Returns (error, writes):
    nothing is written here; writes are (player, links before, after)."""
    if not isinstance(children, list) or len(children) > common.MAX_PLAYERS or not all(isinstance(c, dict) for c in children):
        return f"Up to {common.MAX_PLAYERS} children (one per team they play on).", []
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
    teams = {t["team_id"] for t in common.query_all(db.teams, site_id)}
    writes, ids = [], []
    for c in children:
        entry = {field: str(c.get(field) or "").strip()[:limit] for field, limit in CHILD_TEXT.items()}
        name = " ".join(filter(None, (entry["first_name"], entry["last_name"])))
        if not name:
            return "Add each child's name.", []
        birth_date = str(c.get("birth_date") or "")
        if birth_date and not common.valid_date(birth_date):
            return f"{name}: birth dates are YYYY-MM-DD.", []
        if entry["email"] and not common.EMAIL_RE.fullmatch(entry["email"]):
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
            before = common.player_links(player)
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
        if before and common.player_links(player) != before:
            player["sign_in_allowed"] = False  # a parent's approval was for the old address
        writes.append((player, before, common.player_links(player), original))
    family["player_ids"] = ids
    return None, writes


def _parent_email(family):
    return str((family.get("parent") or {}).get("email") or "").lower()


def _email_taken(site_id, family):
    """An error if the family's parent email is already another family's
    parent, else None (that's the same household twice). Contacts may be in
    several families: a grandparent of two families' children."""
    mine = _parent_email(family)
    for other in common.query_all(db.families, site_id) if mine else []:
        if other["family_id"] != family["family_id"] and _parent_email(other) == mine:
            return f"{family['parent']['email']} is already the parent of another family. Add them as a contact instead."
    return None


def _links(family):
    return {"family": common.family_sign_in_emails(family)}


def _prepare_teams(site, family, request, actor, writes, actions, updated):
    """Validate assignments against the edited roster and queue changes for the family transaction."""
    site_id = site["site_id"]
    if not isinstance(request, dict):
        return common.json_response(400, {"error": "Invalid team parent selection."})
    email = common.lower(request.get("email"))
    changes = request.get("changes")
    if (email not in common.family_sign_in_emails(family) or not isinstance(changes, dict) or not changes
            or len(changes) > common.MAX_PLAYERS or not all(isinstance(v, bool) for v in changes.values())):
        return common.json_response(400, {"error": "Select a parent who can sign in and at least one team change."})
    if any(changes.values()) and (not common.family_open(family, common.club_today(site)) or common.access_blocked(site_id, email)):
        return common.json_response(400, {"error": "Enable parent access before assigning teams."})

    linked = set(common.family_players(family))
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id, ConsistentRead=True)}
    players.update({p["player_id"]: p for p, *_ in writes})
    roster = {players[pid].get("team_id") for pid in linked if pid in players}
    teams = {t["team_id"]: t for t in common.query_all(db.teams, site_id, ConsistentRead=True)}
    event = common.activity(site_id, "family_id", family["family_id"], actor, "team_parent_updated")
    event["fields"] = []
    for tid, add in changes.items():
        team = teams.get(tid)
        if not team or tid not in roster:
            return common.json_response(400, {"error": "Choose teams where this family has a player."})
        before = team.get("team_parent_emails") or []
        if (email in before) == add:
            return common.json_response(409, {"error": "Assignments changed. Reload before saving."})
        if add and len(before) >= common.MAX_TEAM_PARENTS:
            return common.json_response(400, {"error": f"{team['name']} already has {common.MAX_TEAM_PARENTS} team parents."})
        after = sorted([*before, email]) if add else [e for e in before if e != email]
        values = {":after": after}
        condition = "attribute_not_exists(team_parent_emails)"
        if "team_parent_emails" in team:
            values[":before"] = team["team_parent_emails"]
            condition = "team_parent_emails = :before"
        actions.append({"Update": {
            "TableName": db.teams.name, "Key": {"site_id": site_id, "team_id": tid},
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
    club, link = site.get("name") or "The club", common.app_link(f"#/club/{site['site_id']}")
    if family.get("sign_in") == "off" or common.family_pending(family):
        return
    if approved:
        common.send_email(common.family_sign_in_emails(family), f"{club}: your family is approved",
                   f"Welcome! {club} approved your family. Messages, volunteer sign-ups, your family's details and "
                   f"team features are open now.\n\nSign in: {link}\n\n{club}")
    new = common.family_sign_in_emails(family) - (common.family_sign_in_emails(original) if original else set())
    if new:
        common.send_email(new, f"You've been added to {club}",
                   f"{club} added you to a family so you can see your children's teams, schedules and registrations.\n\n"
                   f"Sign in (or create an account) with this email address: {link}\n\n{club}")


def _save(site, family, body, actor, *, creating=False):
    site_id = site["site_id"]
    original = {} if creating else dict(family)
    if body.get("family_revision", family.get("family_revision")) != family.get("family_revision"):
        return common.json_response(409, {"error": "Family contacts changed. Reload before editing."})
    error = _apply_fields(family, body, site_id) or _email_taken(site_id, family)
    writes = []
    if not error and "children" in body:
        error, writes = _apply_children(family, body["children"], site_id)
    if error:
        return common.json_response(400, {"error": error})

    # Approving a family that joined online gives it its parent roles.
    approved = body.get("approval") == "approved" and common.family_pending(family)
    if approved:
        family.pop("approval")
        family.update(approved_at=common.now_ms(), approved_by=actor)
    actions, teams = [], []
    if "team_parent" in body:
        error = _prepare_teams(site, family, body["team_parent"], actor, writes, actions, teams)
        if error:
            return error
    family.update(updated_at=family["created_at"] if creating else common.now_ms(), updated_by=actor)
    error = common.save_family(db.resource, family, {} if creating else _links(original), _links(family), actor=actor,
                        original=original, children=writes, team_actions=actions)
    if error:
        return error
    for child, _old, _new, prior in writes:
        if prior:  # an edited child: their rows on other teams too
            common.sync_person(db.resource, child, actor)
    if writes:
        common.refresh_site(site_id)
    _emails(site, family, original, approved)
    response = {**family, "players": [w[0] for w in writes]}
    if teams:
        response["teams"] = teams
    return common.json_response(201 if creating else 200, response)


@common.audited
def handler(event, context):
    email = common.caller_email(event)
    if not email:
        return common.json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, family_id = params.get("site_id"), params.get("family_id")

    member = common.staff_member(site_id, email)
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if not site:
        return common.json_response(404, {"error": "not found"})
    # Admins and Club Managers manage family membership and sign-in settings.
    if not common.runs_club(member):
        return common.json_response(403, {"error": "Only Club Managers can manage families."})

    if method == "POST" and not family_id:
        family = {
            "site_id": site_id,
            "family_id": str(uuid.uuid4()),
            "parent": {field: "" for field in PERSON_TEXT},
            "contacts": [],
            "player_ids": [],
            "sign_in": "on",
            "access_until": "",
            "created_at": common.now_ms(),
            "created_by": email,
        }
        return _save(site, family, common.json_body(event), email, creating=True)

    family = db.families.get_item(Key={"site_id": site_id, "family_id": family_id}).get("Item") if family_id else None
    if family is None:
        return common.json_response(404, {"error": "not found"})

    if method == "PUT":
        return _save(site, family, common.json_body(event), email)

    if method == "DELETE":
        # Files are records (contracts): an admin deletes them first, and
        # their history stays in the log.
        count = sum(1 for f in common.owner_files(db.player_files, "family_id", family_id) if f.get("status") == "ready")
        if count:
            return common.json_response(400, {"error": f"This family has {count} file(s). Delete them first."})
        error = common.save_family(db.resource, family, _links(family), {}, actor=email, delete=True)
        return error or common.json_response(204, {})

    return common.json_response(400, {"error": "unsupported request"})
