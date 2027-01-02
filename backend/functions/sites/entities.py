import uuid

import common
from common import db

# Who owns clubs (Platform › Management; docs/architecture.md, "Buying a club"): a
# business, school or non-profit, by name. A club names its entity (Sites
# `entity_id`); Platform Admins make entities and put clubs in them. A
# bundle's clubs move together (they're one purchase). An entity with clubs
# can't be deleted. Its Club Managers are its own (below).

FIELDS = ("entity_id", "name", "kind", "note", "managers", "created_at", "created_by", "updated_at", "updated_by")
MAX_ENTITIES = 2000


def _clean(body):
    name = " ".join(str(body.get("name") or "").split())[:100]
    if not name:
        raise common.Bad("Give the entity a name.")
    kind = str(body.get("kind") or "")
    if kind not in common.ENTITY_KINDS:
        raise common.Bad("Pick business, school or non-profit.")
    return {"name": name, "kind": kind, "note": str(body.get("note") or "").strip()[:500]}


def all_entities():
    rows, kwargs = [], {}
    while True:
        page = db.club_entities.scan(**kwargs)
        rows += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return sorted(({k: r[k] for k in FIELDS if k in r} for r in rows), key=lambda e: e["name"].lower())
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def get(entity_id):
    return db.club_entities.get_item(Key={"entity_id": str(entity_id or "")}).get("Item") if entity_id else None


def clean_named(body, email=None):
    """The entity a buyer picked (`entity_id`: one they're Club Manager
    of) or typed ({name, kind}), or raises Bad."""
    sent = body.get("entity") if isinstance(body.get("entity"), dict) else {}
    if sent.get("entity_id"):
        entity = ensure(get(sent["entity_id"]))
        if not entity or email not in emails(entity):
            raise common.Bad("Pick one of your organizations, or name a new one.")
        return {"entity_id": entity["entity_id"], "name": entity["name"], "kind": entity["kind"]}
    try:
        cleaned = _clean(sent)
    except common.Bad:
        raise common.Bad("Name the business, school or non-profit the club belongs to, and pick which it is.") from None
    return {"name": cleaned["name"], "kind": cleaned["kind"]}


def create(body, actor):
    if len(all_entities()) >= MAX_ENTITIES:
        raise common.Bad(f"Up to {MAX_ENTITIES:,} entities.")
    now = common.now_ms()
    row = {"entity_id": uuid.uuid4().hex[:12], **_clean(body), "managers": [], "created_at": now, "created_by": actor, "updated_at": now, "updated_by": actor}
    db.club_entities.put_item(Item=row)
    return row


def update(entity_id, body, actor):
    row = get(entity_id)
    if not row:
        raise common.NotFound()
    row.update(_clean(body), updated_at=common.now_ms(), updated_by=actor)
    db.club_entities.put_item(Item=row)
    return row


def delete(entity_id, clubs):
    """`clubs`: every club (a scan): one naming it keeps it."""
    if not get(entity_id):
        raise common.NotFound()
    named = [c["name"] for c in clubs if c.get("entity_id") == entity_id]
    if named:
        raise common.Conflict(f"Move its clubs to another entity first: {', '.join(sorted(named)[:5])}.")
    db.club_entities.delete_item(Key={"entity_id": entity_id})


# --- Club Managers belong to the entity (decided 2026-12-28) ---
#
# An entity's `managers` ([{email, name, added_at, added_by}]) are Club
# Manager and Admin of every club it has, now and later; a club has no Club
# Manager of its own. The roles are still written on each club's Staff row
# (`sync_club`), so everything that checks them is unchanged. Losing the role
# takes Admin with it, always (decided 2026-12-28). Platform Admins and the
# entity's Club Managers add and remove them. An entity keeps at least one
# once it has any, so its clubs always have an Admin.

MAX_MANAGERS = 20
GIVES = {"admin", "club_manager"}


def emails(entity):
    return [m["email"] for m in (entity or {}).get("managers") or []]


def _sites():
    kwargs = {}
    while True:
        page = db.sites.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def clubs_of(entity_id, sites=None):
    return sorted((s for s in (_sites() if sites is None else sites) if s.get("entity_id") == entity_id), key=lambda s: str(s.get("name")).lower())


def ensure(entity, sites=None):
    """An entity from before its Club Managers were its own: its clubs'
    Club Managers become its, and get every club of it."""
    if not entity or "managers" in entity:
        return entity
    clubs, found = clubs_of(entity["entity_id"], sites), {}
    for club in clubs:
        for m in common.query_all(db.staff, club["site_id"]):
            if "club_manager" in common.staff_roles(m):
                row = found.setdefault(m["email"], {"email": m["email"], "name": "", "added_at": m.get("added_at") or common.now_ms(),
                                                    "added_by": m.get("added_by") or ""})
                row["name"] = row["name"] or m.get("name") or ""
    entity["managers"] = sorted(found.values(), key=lambda m: m["email"])
    db.club_entities.put_item(Item=entity)
    for club in clubs:
        sync_club(club["site_id"], entity)
    return entity


def ensure_all(sites):
    """Platform › Management: every entity, its Club Managers its own."""
    sites = list(sites)
    for row in list(_raw()):
        if "managers" not in row:
            ensure(row, sites)


def _raw():
    kwargs = {}
    while True:
        page = db.club_entities.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _grant(site_id, row, manager, actor):
    """Club Manager and Admin of one club. True if anything changed."""
    roles = common.staff_roles(row)
    if roles >= GIVES:
        return False
    row = row or {"site_id": site_id, "email": manager["email"], "name": "", "added_at": common.now_ms(), "added_by": actor}
    row["roles"] = sorted(roles | GIVES, key=common.ROLES.index)
    row.pop("role", None)
    row["name"] = row.get("name") or manager.get("name") or ""
    db.staff.put_item(Item=row)
    common.log_roles(site_id, row["email"], roles, row["roles"], actor, "Organization's Club Managers")
    return True


def _revoke(site_id, row, actor=""):
    """No longer Club Manager there, nor Admin; other roles stay."""
    common.log_roles(site_id, row["email"], common.staff_roles(row), common.staff_roles(row) - GIVES, actor, "Organization's Club Managers")
    roles = common.staff_roles(row) - GIVES
    if roles:
        row["roles"] = sorted(roles, key=common.ROLES.index)
        row.pop("role", None)
        db.staff.put_item(Item=row)
    else:
        db.staff.delete_item(Key={"site_id": site_id, "email": row["email"]})
        common.refresh_site(site_id)  # they leave the website's staff blocks


def sync_club(site_id, entity, actor=""):
    """Makes one club's Club Managers exactly the entity's."""
    wanted = {m["email"]: m for m in (entity or {}).get("managers") or []}
    rows = {m["email"]: m for m in common.query_all(db.staff, site_id)}
    for email, manager in wanted.items():
        _grant(site_id, rows.get(email), manager, actor or entity.get("updated_by") or "")
    for email, row in rows.items():
        if email not in wanted and "club_manager" in common.staff_roles(row):
            _revoke(site_id, row, actor)


def place(site, entity, actor=""):
    """Puts a club in an entity, with the entity's Club Managers."""
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET entity_id = :e", ExpressionAttributeValues={":e": entity["entity_id"]})
    site["entity_id"] = entity["entity_id"]
    sync_club(site["site_id"], entity, actor)


def _save_managers(entity, managers, actor):
    entity.update(managers=sorted(managers, key=lambda m: m["email"]), updated_at=common.now_ms(), updated_by=actor)
    db.club_entities.put_item(Item=entity)


def _blocked(clubs, email):
    """Clubs that turned this email's access off (their Admins decide)."""
    return [c["name"] for c in clubs if common.access_blocked(c["site_id"], email)
            or (db.staff.get_item(Key={"site_id": c["site_id"], "email": email}).get("Item") or {}).get("disabled") is True]


def add_manager(entity_id, body, actor, notify=True):
    """Makes someone Club Manager (and Admin) of every club of the entity."""
    entity = ensure(get(entity_id))
    if not entity:
        raise common.NotFound()
    email = common.lower(body.get("email"))
    if not common.EMAIL_RE.match(email) or len(email) > 254:
        raise common.Bad("Enter a valid email address.")
    if email in emails(entity):
        raise common.Conflict(f"{email} is already {entity['name']}'s Club Manager.")
    if len(emails(entity)) >= MAX_MANAGERS:
        raise common.Bad(f"Up to {MAX_MANAGERS} Club Managers.")
    clubs = clubs_of(entity_id)
    blocked = _blocked(clubs, email)
    if blocked:
        raise common.Conflict(f"{', '.join(blocked[:3])} disabled {email}'s access. One of its Admins has to enable it first, in Edit Access.")
    manager = {"email": email, "name": " ".join(str(body.get("name") or "").split())[:100], "added_at": common.now_ms(), "added_by": actor}
    _save_managers(entity, [*entity["managers"], manager], actor)
    for club in clubs:
        _grant(club["site_id"], db.staff.get_item(Key={"site_id": club["site_id"], "email": email}).get("Item"), manager, actor)
    if notify:
        _tell_added(entity, clubs, email, actor)
    return entity


def _tell_added(entity, clubs, email, actor):
    names = ", ".join(c["name"] for c in clubs) or "no clubs yet"
    common.send_email([email], f"You're now Club Manager of {entity['name']}",
                      f"{actor} made you Club Manager of {entity['name']}: Club Manager and Admin of every club it has ({names}).\n\n"
                      f"Sign in (or create an account) with this email address: {common.app_link('#/manager')}")
    for club in clubs:
        admins = [a for a in common.club_staff_emails(club["site_id"], {"admin"}) if a not in (email, actor)]
        common.send_email(admins, f"{club['name']} has a new Club Manager",
                          f"{actor} made {email} Club Manager of {entity['name']}, so they're {club['name']}'s Club Manager and Admin.\n\n"
                          "Reply to this email if that's a surprise.", site=club)


def remove_manager(entity_id, email, actor):
    """Takes the role away on every club of the entity (and Admin, where
    the entity gave it). The last one stays: add another first."""
    entity = ensure(get(entity_id))
    if not entity:
        raise common.NotFound()
    email = common.lower(email)
    if email not in emails(entity):
        raise common.NotFound("They aren't this entity's Club Manager any more. Reload the page.")
    if len(emails(entity)) == 1:
        raise common.Conflict(f"{entity['name']} needs a Club Manager: add another before removing {email}.")
    _save_managers(entity, [m for m in entity["managers"] if m["email"] != email], actor)
    for club in clubs_of(entity_id):
        row = db.staff.get_item(Key={"site_id": club["site_id"], "email": email}).get("Item")
        if row and "club_manager" in common.staff_roles(row):
            _revoke(club["site_id"], row, actor)
    return entity


def managed_by(email, also=()):
    """Entities this person is Club Manager of (`also`: entity ids of clubs
    they manage, for entities from before)."""
    for entity_id in set(also):
        ensure(get(entity_id))
    return sorted((e for e in _raw() if email in emails(e)), key=lambda e: e["name"].lower())


def mine(email, managed=()):
    """My Clubs: the entities they manage, each with its clubs (the clubs
    they manage: an entity's Club Managers manage all of its clubs)."""
    rows = managed_by(email, [s["entity_id"] for s in managed if s.get("entity_id")])
    sites = list(managed)
    return [{**{k: e[k] for k in FIELDS if k in e}, "clubs": [{"site_id": c["site_id"], "name": c["name"], "slug": c["slug"]}
                                                           for c in clubs_of(e["entity_id"], sites)]} for e in rows]


def resolve(email, named, actor=None):
    """The entity a new club goes in, as its buyer or maker named it (one
    of theirs by id, or a name and type), with them as its Club Manager."""
    actor = actor or email
    entity = ensure(get(named.get("entity_id"))) if named.get("entity_id") else None
    if not entity:
        mine_ = [e for e in _raw() if (email in emails(e) or e.get("created_by") == email)
                 and e["name"].lower() == named["name"].lower() and e["kind"] == named["kind"]]
        entity = ensure(mine_[0]) if mine_ else None
    if not entity:
        row = create({"name": named["name"], "kind": named["kind"], "note": "Named by its buyer."}, actor)
        _save_managers(row, [{"email": email, "name": "", "added_at": common.now_ms(), "added_by": actor}], actor)
        return row
    if email not in emails(entity):
        _save_managers(entity, [*entity["managers"], {"email": email, "name": "", "added_at": common.now_ms(), "added_by": actor}], actor)
        for club in clubs_of(entity["entity_id"]):
            _grant(club["site_id"], db.staff.get_item(Key={"site_id": club["site_id"], "email": email}).get("Item"), {"email": email}, actor)
    return entity
