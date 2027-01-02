# COPY of backend/functions/pages/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import functools
import re
import uuid
from decimal import Decimal

from botocore.exceptions import ClientError

import common
from common import db

api = common.Api(__name__)

# A page's path becomes a folder under the site's slug; the home page is
# the only one with an empty path.
PATH_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$")
# A page that's a link to another website (an outside store, say): https
# only, no spaces or quotes (the renderers check the same).
EXTERNAL_LINK = re.compile("https://[^ \t\n\r\f\"'<>]+")
MAX_PAGES = 50
MAX_BLOCKS = 200


def _clean_blocks(blocks):
    """Checks the block envelope only. Props are free-form per block type;
    the renderer treats anything unexpected in them as empty."""
    if not isinstance(blocks, list) or len(blocks) > MAX_BLOCKS:
        raise common.Bad(f"A page can hold up to {MAX_BLOCKS} blocks.")
    cleaned = []
    for block in blocks:
        if not (
            isinstance(block, dict)
            and isinstance(block.get("id"), str)
            and isinstance(block.get("type"), str)
            and isinstance(block.get("props", {}), dict)
        ):
            raise common.Bad("Invalid block.")
        cleaned.append({"id": block["id"][:64], "type": block["type"][:32], "props": block.get("props") or {}})
    return cleaned


def _apply_fields(page, body, siblings):
    """Copies editable fields from body onto page, or raises Bad. siblings: the site's other pages."""
    # A divider's title is its optional label (empty: just a line).
    if "title" in body:
        title = str(body.get("title") or "").strip()[:100]
        page["title"] = title if page.get("divider") else title or "Untitled"
    if "path" in body and page.get("path") != "":
        path = common.lower(body.get("path"))
        if not PATH_RE.match(path):
            raise common.Bad("Page addresses use lowercase letters, numbers, and dashes.")
        if any(p.get("path") == path for p in siblings):
            raise common.Bad(f"Another page already uses the address '{path}'.")
        page["path"] = path
    if "description" in body:
        page["description"] = str(body.get("description") or "")[:300]
    if "showInNav" in body:
        page["showInNav"] = bool(body.get("showInNav"))
    if "link" in body:
        link = str(body.get("link") or "").strip()[:500]
        if link and page.get("path") == "":
            raise common.Bad("The home page can't be a link to another website.")
        if link and not EXTERNAL_LINK.fullmatch(link):
            raise common.Bad("The link should be a full web address starting with https://.")
        page["link"] = link
    # A child page sits in a sub-menu under the page above it. The home page
    # and dividers can't be children.
    if "child" in body:
        page["child"] = bool(body.get("child")) and page.get("path") != "" and not page.get("divider")
    if "order" in body and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
        page["order"] = body["order"]
    if "blocks" in body:
        page["blocks"] = _clean_blocks(body.get("blocks"))
    # A link to another website is only a menu item: no blocks.
    if page.get("link") and page.get("blocks"):
        raise common.Bad("A page that links to another website can't have blocks. Remove its blocks first.")
    # A divider is only a line (and label) in the menu.
    if page.get("divider") and (page.get("blocks") or page.get("link")):
        raise common.Bad("A divider can't have blocks or a link.")


# Links to a page start with the club's address ("/my-club/about/" or a full
# URL), so its address can't change while any block text links to it.
def _block_name(block):
    props = block.get("props") if isinstance(block.get("props"), dict) else {}
    for key in ("heading", "caption", "alt", "buttonText"):
        if isinstance(props.get(key), str) and props[key].strip():
            return f"“{props[key].strip()[:60]}”"
    return f"a {str(block.get('type') or 'untitled')} block"


def _mentions(value, pattern):
    if isinstance(value, str):
        return bool(pattern.search(value))
    if isinstance(value, dict):
        return any(_mentions(v, pattern) for v in value.values())
    if isinstance(value, list):
        return any(_mentions(v, pattern) for v in value)
    return False


def _links_to(slug, path, pages):
    """Where blocks link to the page at `path`: ["“Join us” on Home", ...]."""
    pattern = re.compile("/" + re.escape(slug) + "/" + re.escape(path) + r"(?=[/?#\"'\s<>)]|$)")
    found = []
    for p in sorted(pages, key=lambda p: (int(p.get("order") or 0), str(p.get("path") or ""))):
        found.extend(f"{_block_name(block)} on {p.get('title') or 'Untitled'}" for block in p.get("blocks") or []
                     if isinstance(block, dict) and _mentions(block.get("props"), pattern))
    return found


def _address_in_use(slug, path, links, action="change the address"):
    shown = ", ".join(links[:3]) + (f", and {len(links) - 3} more" if len(links) > 3 else "")
    return (
        f"Other blocks link to this page's address (/{slug}/{path}/): {shown}. "
        f"Change or remove those links first, then {action}."
    )


# Two people editing one page: saves name the version they're based on
# (base_updated_at); if someone saved since, it's a conflict, and the editor
# offers reload or save over (no base).
def _check_version(page, body):
    if "base_updated_at" not in body or body.get("base_updated_at") == page.get("updated_at"):
        return
    by = str(page.get("updated_by") or "")
    who = f"by {by}" if by else "somewhere else"
    raise common.Conflict(f"This page was changed {who} since you opened it.", conflict=True, updated_by=by,
                          updated_at=page.get("updated_at"))


_NEW = object()
DELETED = "This page was deleted somewhere else."


class TooLarge(common.HttpError):
    status, default = 413, "This page is too large to save. Try splitting it into two pages."


def _save(site, page, prev=_NEW):
    """Writes the page, conditioned on the version this request read (_NEW
    when creating), so simultaneous saves can't both win."""
    if prev is _NEW:
        condition = {"ConditionExpression": "attribute_not_exists(page_id)"}
    elif prev is None:
        condition = {"ConditionExpression": "attribute_exists(page_id) AND attribute_not_exists(updated_at)"}
    else:
        condition = {"ConditionExpression": "updated_at = :prev", "ExpressionAttributeValues": {":prev": prev}}
    try:
        db.pages.put_item(Item=page, **condition)
    except ClientError as e:
        # DynamoDB's 400KB item limit is the effective page size limit.
        if e.response["Error"]["Code"] == "ValidationException":
            raise TooLarge() from e
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            stored = db.pages.get_item(Key={"site_id": page["site_id"], "page_id": page["page_id"]}).get("Item")
            if stored is None:
                raise common.NotFound(DELETED, deleted=True) from e
            _check_version(stored, {"base_updated_at": prev})
            raise common.Conflict("This page was changed somewhere else since you opened it.", conflict=True, updated_by="") from e
        raise
    db.sites.update_item(
        Key={"site_id": site["site_id"]},
        UpdateExpression="SET updated_at = :now",
        ExpressionAttributeValues={":now": common.now_ms()},
    )


BUILDERS = ("site_builder",)  # and Admins


def _locked(fn):
    """One page change at a time per club, so path checks, moves and link
    checks hold until the write. The route gets the club's pages as read
    under the lock."""
    @functools.wraps(fn)
    def wrapper(req):
        try:
            with common.club_lock(db.sites, req.site_id, "page_lease"):
                return fn(req, common.query_all(db.pages, req.site_id, ConsistentRead=True))
        except common.ClubBusy:
            raise common.Conflict("Another page is saving. Try again.") from None
    return wrapper


def _page_of(req, pages):
    """(the page, the club's other pages)."""
    page_id = req.params.get("page_id")
    page = next((p for p in pages if p["page_id"] == page_id), None)
    if page is None:
        raise common.NotFound(DELETED, deleted=True)
    return page, [p for p in pages if p["page_id"] != page_id]


@api.route("POST /sites/{site_id}/pages", who=BUILDERS)
@_locked
def create(req, pages):
    common.plan_has(req.site, "site_builder")
    if len(pages) >= MAX_PAGES:
        raise common.Bad(f"A site can have up to {MAX_PAGES} pages.")
    body = req.body
    page = {
        "site_id": req.site_id,
        "page_id": str(uuid.uuid4()),
        "title": "Untitled",
        "order": max([int(p.get("order", 0)) for p in pages] + [0]) + 1,
        "showInNav": True,
        "blocks": [],
    }
    # A divider (a line or label in the menu) gets an address of its own
    # so addresses stay unique, but nothing is published there.
    if body.get("divider") is True:
        page["divider"] = True
        body = {**body, "path": f"divider-{uuid.uuid4().hex[:8]}", "blocks": [], "link": ""}
    _apply_fields(page, {**body, "path": body.get("path", "")}, pages)
    page["updated_at"] = common.now_ms()
    page["updated_by"] = req.email
    _save(req.site, page)
    return 201, page


@api.route("PUT /sites/{site_id}/pages/{page_id}", who=BUILDERS)
@_locked
def update(req, pages):
    common.plan_has(req.site, "site_builder")
    page, siblings = _page_of(req, pages)
    read_version, old_path, slug = page.get("updated_at"), page.get("path"), req.site["slug"]
    _check_version(page, req.body)
    _apply_fields(page, req.body, siblings)
    if page.get("path") != old_path:
        # This page's own blocks as they're being saved, too.
        links = _links_to(slug, old_path, siblings + [page])
        if links:
            raise common.Conflict(_address_in_use(slug, old_path, links), links=links)
    page["updated_at"] = max(common.now_ms(), int(read_version or 0) + 1)
    page["updated_by"] = req.email
    _save(req.site, page, read_version)
    return 200, page


@api.route("DELETE /sites/{site_id}/pages/{page_id}", who=BUILDERS)
@_locked
def delete(req, pages):
    page, siblings = _page_of(req, pages)
    read_version, slug = page.get("updated_at"), req.site["slug"]
    if page.get("path") == "":
        raise common.Bad("The home page can't be deleted.")
    if "base_updated_at" not in req.body:
        raise common.Bad("Reload the editor before deleting this page.")
    _check_version(page, req.body)
    links = _links_to(slug, page["path"], siblings)
    if links:
        raise common.Conflict(_address_in_use(slug, page["path"], links, "delete the page"), links=links)
    condition = {"ConditionExpression": "attribute_exists(page_id) AND attribute_not_exists(updated_at)"}
    if read_version is not None:
        condition = {"ConditionExpression": "updated_at = :prev", "ExpressionAttributeValues": {":prev": read_version}}
    try:
        db.pages.delete_item(Key={"site_id": req.site_id, "page_id": page["page_id"]}, **condition)
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        raise common.Conflict("Page changed. Reload before deleting.", conflict=True) from exc
    return 204, {}


handler = api
