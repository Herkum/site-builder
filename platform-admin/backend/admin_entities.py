"""Platform Admin only parts of entities (the rest: common/backend/entities.py)."""
# COPY of these definitions in backend/functions/sites/entities.py; the platform
# Lambda runs this one (since 2027-01-01). Change both until step 6 deletes the
# originals (platform-admin/architecture.md); tests/test_drift.py compares them.
# Calls to another module's Platform Admin only functions go to its admin_
# module here.
import common
from common import db
from entities import _clean, _raw, ensure, get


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


def ensure_all(sites):
    """Platform › Management: every entity, its Club Managers its own."""
    sites = list(sites)
    for row in list(_raw()):
        if "managers" not in row:
            ensure(row, sites)
