import json
import os
import re
import time
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
pages_table = dynamodb.Table(os.environ["PAGES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])

# A page's path becomes a folder under the site's slug; the home page is
# the only one with an empty path.
PATH_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$")
# A page that's a link to another website (an outside store, say): https
# only, no spaces or quotes (the renderers check the same).
EXTERNAL_LINK = re.compile("https://[^ \t\n\r\f\"'<>]+")
MAX_PAGES = 50
MAX_BLOCKS = 200


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def _caller_email(event):
    # Club access is granted by email (see the Staff table), so only a
    # verified email counts. HTTP API passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email

# Staff roles. A person can hold several in one club:
#   admin          - everything
#   site_builder   - pages, design (club settings), and publishing
#   content_editor - schedule, events, and news for every team
#   coach          - their own teams (coach_emails): roster, schedule, details
ROLES = ("admin", "site_builder", "content_editor", "coach")


def _roles(member):
    """A staff row's roles. Rows written before people could hold several
    roles have a single `role` instead of `roles`."""
    if not member:
        return set()
    roles = member.get("roles")
    return {r for r in roles if r in ROLES} if isinstance(roles, list) else {member.get("role")} & set(ROLES)



def _club_for_admin(event, site_id, allowed=()):
    """(site, error_response): the club, if the caller holds one of the
    `allowed` roles there (admins always do)."""
    email = _caller_email(event)
    if not email:
        return None, _response(401, {"error": "unauthorized"})
    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member and member.get("disabled") is True:
        member = None  # access disabled (Edit Access): as if not on the staff
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if site is None:
        return None, _response(404, {"error": "not found"})
    if not _roles(member) & ({"admin"} | set(allowed)):
        return None, _response(403, {"error": "Your role in this club can't do that."})
    return site, None


def _body(event):
    # parse_float=Decimal: DynamoDB rejects Python floats.
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _site_pages(site_id):
    pages, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id)}
    while True:
        result = pages_table.query(**kwargs)
        pages.extend(result.get("Items", []))
        if "LastEvaluatedKey" not in result:
            return pages
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def _clean_blocks(blocks):
    """Checks the block envelope only. Props are free-form per block type;
    the renderer treats anything unexpected in them as empty."""
    if not isinstance(blocks, list) or len(blocks) > MAX_BLOCKS:
        raise ValueError(f"A page can hold up to {MAX_BLOCKS} blocks.")
    cleaned = []
    for block in blocks:
        if not (
            isinstance(block, dict)
            and isinstance(block.get("id"), str)
            and isinstance(block.get("type"), str)
            and isinstance(block.get("props", {}), dict)
        ):
            raise ValueError("Invalid block.")
        cleaned.append({"id": block["id"][:64], "type": block["type"][:32], "props": block.get("props") or {}})
    return cleaned


def _apply_fields(page, body, siblings):
    """Copies editable fields from body onto page, returning an error
    message or None. siblings: the site's other pages."""
    # A divider's title is its optional label (empty: just a line).
    if "title" in body:
        title = str(body.get("title") or "").strip()[:100]
        page["title"] = title if page.get("divider") else title or "Untitled"
    if "path" in body and page.get("path") != "":
        path = str(body.get("path") or "").strip().lower()
        if not PATH_RE.match(path):
            return "Page addresses use lowercase letters, numbers, and dashes."
        if any(p.get("path") == path for p in siblings):
            return f"Another page already uses the address '{path}'."
        page["path"] = path
    if "description" in body:
        page["description"] = str(body.get("description") or "")[:300]
    if "showInNav" in body:
        page["showInNav"] = bool(body.get("showInNav"))
    if "link" in body:
        link = str(body.get("link") or "").strip()[:500]
        if link and page.get("path") == "":
            return "The home page can't be a link to another website."
        if link and not EXTERNAL_LINK.fullmatch(link):
            return "The link should be a full web address starting with https://."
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
        return "A page that links to another website can't have blocks. Remove its blocks first."
    # A divider is only a line (and label) in the menu.
    if page.get("divider") and (page.get("blocks") or page.get("link")):
        return "A divider can't have blocks or a link."
    return None


# Links to a page are written with the club's address in front
# ("/my-club/about/", or a full https://.../my-club/about/), so a page's
# address can't change while any block still links to it: those links
# would break. Every text in every block counts (buttons, "more" links,
# custom HTML, ...).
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
        for block in p.get("blocks") or []:
            if isinstance(block, dict) and _mentions(block.get("props"), pattern):
                found.append(f"{_block_name(block)} on {p.get('title') or 'Untitled'}")
    return found


def _address_in_use(slug, path, links):
    shown = ", ".join(links[:3]) + (f", and {len(links) - 3} more" if len(links) > 3 else "")
    return (
        f"Other blocks link to this page's address (/{slug}/{path}/): {shown}. "
        "Change or remove those links first, then change the address."
    )


# Two people editing one page: each save names the version it was based on
# (base_updated_at, the updated_at it last saw). If the page was saved since
# by someone else, the save is refused with a conflict instead of silently
# overwriting their work; the editor then offers to reload or to save over
# it (a save without base_updated_at).
def _conflict(page, body):
    if "base_updated_at" not in body:
        return None
    if body.get("base_updated_at") == page.get("updated_at"):
        return None
    by = str(page.get("updated_by") or "")
    who = f"by {by}" if by else "somewhere else"
    return _response(409, {
        "error": f"This page was changed {who} since you opened it.",
        "conflict": True,
        "updated_by": by,
        "updated_at": page.get("updated_at"),
    })


_NEW = object()


def _save(site, page, prev=_NEW):
    """Writes the page. The write itself checks that the stored page is
    still the version this request read (prev, its updated_at; _NEW for a
    page being created), so two saves landing at the same moment can't both
    win: the later one gets the same conflict _conflict gives."""
    if prev is _NEW:
        condition = {"ConditionExpression": "attribute_not_exists(page_id)"}
    elif prev is None:
        condition = {"ConditionExpression": "attribute_exists(page_id) AND attribute_not_exists(updated_at)"}
    else:
        condition = {"ConditionExpression": "updated_at = :prev", "ExpressionAttributeValues": {":prev": prev}}
    try:
        pages_table.put_item(Item=page, **condition)
    except ClientError as e:
        # DynamoDB's 400KB item limit is the effective page size limit.
        if e.response["Error"]["Code"] == "ValidationException":
            return _response(413, {"error": "This page is too large to save. Try splitting it into two pages."})
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            stored = pages_table.get_item(Key={"site_id": page["site_id"], "page_id": page["page_id"]}).get("Item")
            if stored is None:
                return _response(404, {"error": "This page was deleted somewhere else.", "deleted": True})
            return _conflict(stored, {"base_updated_at": prev}) or _response(
                409, {"error": "This page was changed somewhere else since you opened it.", "conflict": True, "updated_by": ""}
            )
        raise
    sites_table.update_item(
        Key={"site_id": site["site_id"]},
        UpdateExpression="SET updated_at = :now",
        ExpressionAttributeValues={":now": int(time.time() * 1000)},
    )
    return None


def handler(event, context):
    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, page_id = params.get("site_id"), params.get("page_id")

    site, error = _club_for_admin(event, site_id, allowed=("site_builder",))
    if error:
        return error

    pages = _site_pages(site_id)

    if method == "POST" and not page_id:
        if len(pages) >= MAX_PAGES:
            return _response(400, {"error": f"A site can have up to {MAX_PAGES} pages."})
        body = _body(event)
        page = {
            "site_id": site_id,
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
        try:
            error = _apply_fields(page, {**body, "path": body.get("path", "")}, pages)
        except ValueError as e:
            error = str(e)
        if error:
            return _response(400, {"error": error})
        page["updated_at"] = int(time.time() * 1000)
        page["updated_by"] = _caller_email(event)
        return _save(site, page) or _response(201, page)

    page = next((p for p in pages if p["page_id"] == page_id), None)
    if page is None:
        return _response(404, {"error": "This page was deleted somewhere else.", "deleted": True})
    read_version = page.get("updated_at")

    if method == "PUT":
        siblings = [p for p in pages if p["page_id"] != page_id]
        old_path = page.get("path")
        body = _body(event)
        clash = _conflict(page, body)
        if clash:
            return clash
        try:
            error = _apply_fields(page, body, siblings)
        except ValueError as e:
            error = str(e)
        if error:
            return _response(400, {"error": error})
        if page.get("path") != old_path:
            # This page's own blocks as they're being saved, too.
            links = _links_to(site["slug"], old_path, siblings + [page])
            if links:
                return _response(409, {"error": _address_in_use(site["slug"], old_path, links), "links": links})
        page["updated_at"] = int(time.time() * 1000)
        page["updated_by"] = _caller_email(event)
        return _save(site, page, read_version) or _response(200, page)

    if method == "DELETE":
        if page.get("path") == "":
            return _response(400, {"error": "The home page can't be deleted."})
        pages_table.delete_item(Key={"site_id": site_id, "page_id": page_id})
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
