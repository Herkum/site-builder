"""A Sponsor's own sponsorship, and the Admin's review of what they send
(decided 2026-12-26).

Anyone signed in buys a sponsorship (billing Lambda, `gift` "sponsor"),
which writes their Sponsors row (`owner_email`, `approval` "pending") and
a Family index row (`kind` "sponsor"). From then on they:

- read **only their own** sponsorships: level, dates, benefits, limits,
  what they sent and whether each is approved, and what they paid;
- send their **name, logo and website link** (`listing_pending`): nothing
  shows until an Admin approves it; a later change waits again while the
  approved one stays;
- post the sponsorship's **message** (`message_pending`, up to the level's
  `message_limit`) and **events** (`events`, up to its `event_limit`, dated
  within the sponsorship): **final once posted** (no edit, no delete); a
  rejected one is written again as a new post.

Admins and Club Managers approve or reject each (`review` on the staff PUT,
Tasks "Sponsor posts to approve"). An approved event becomes a club-wide
Schedule event with `sponsor_id`, so every schedule reader already handles
it; the website shows the sponsor only once its listing is approved
(`common.shown_sponsors`).
"""
import uuid
from decimal import Decimal

from boto3.dynamodb.conditions import Key

import common

NAME_LIMIT, URL_LIMIT, MESSAGE_MAX = 100, 500, 1000
EVENT_TEXT = {"title": 100, "details": 1000}
REVIEW_PARTS = ("listing", "message", "event")
DECISIONS = ("approve", "reject")


def _level(site, sponsor):
    return common.sponsor_level(common.sponsor_levels(site), sponsor) or {}


def _dates(site, sponsor):
    shown = common.with_level_dates(site, [sponsor])[0]
    return shown.get("start_date") or "", shown.get("end_date") or ""


def owned(ctx, site_id, email):
    """The caller's sponsorships here: Sponsors rows they bought, found
    through the Family index and re-checked on the row."""
    rows = []
    for link in ctx["family"].query(KeyConditionExpression=Key("email").eq(email)).get("Items", []):
        if link.get("site_id") == site_id and link.get("kind") == "sponsor":
            row = ctx["sponsors"].get_item(Key={"site_id": site_id, "sponsor_id": link.get("ref_id")}).get("Item")
            if row and str(row.get("owner_email") or "").lower() == email:
                rows.append(row)
    return rows


def _view(site, sponsor):
    level = _level(site, sponsor)
    start, end = _dates(site, sponsor)
    return {
        **{k: sponsor.get(k) for k in ("sponsor_id", "name", "logo", "website", "message", "tier", "listing_pending",
                                       "listing_rejected", "message_pending", "message_rejected", "paid")},
        "approved": sponsor.get("approval") != "pending",
        "events": sponsor.get("events") or [],
        "level": {k: level.get(k) for k in ("name", "period", "description", "benefits", "event_limit", "message_limit")},
        "start_date": start, "end_date": end,
    }


def _clean_event(body, start, end):
    event = {k: " ".join(str(body.get(k) or "").split())[:limit] for k, limit in EVENT_TEXT.items()}
    event["details"] = str(body.get("details") or "").strip()[:EVENT_TEXT["details"]]
    if not event["title"]:
        return None, "Give the event a title."
    day = str(body.get("date") or "")
    if not common.valid_date(day):
        return None, "Pick the event's date."
    if (start and day < start) or (end and day > end):
        return None, f"Events must be within your sponsorship ({start or 'any time'} to {end or 'no end'})."
    for field in ("time", "end_time"):
        value = str(body.get(field) or "")
        if value and not common.TIME_RE.fullmatch(value):
            return None, "Times are HH:MM."
        event[field] = value
    link = str(body.get("link") or "").strip()[:URL_LIMIT]
    if link and not common.LINK_RE.fullmatch(link):
        return None, "The link must start with http:// or https://"
    event.update(date=day, link=link)
    return event, None


def _events_used(ctx, site_id, sponsor, start, end):
    """Events counting against the level's limit: the club's events linked
    to this sponsor within its dates, plus its posts still waiting."""
    linked = [g for g in common.query_all(ctx["schedule"], site_id) if g.get("sponsor_id") == sponsor["sponsor_id"]
              and g.get("kind") == "event" and (not start or g.get("date", "") >= start) and (not end or g.get("date", "") <= end)]
    waiting = [e for e in sponsor.get("events") or [] if e.get("status") == "pending"]
    return len(linked) + len(waiting)


def own_route(ctx, event, site, email, method, params, body):
    """GET/PUT/POST .../sponsorship...: the Sponsor's own screen."""
    site_id = site["site_id"]
    if common.access_blocked(site_id, email):
        return common.json_response(404, {"error": "not found"})
    rows = owned(ctx, site_id, email)
    if method == "GET":
        return common.json_response(200, {"club": site.get("name", ""), "sponsorships": [_view(site, s) for s in rows]})
    sponsor = next((s for s in rows if s["sponsor_id"] == params.get("sponsor_id")), None)
    if sponsor is None:
        return common.json_response(404, {"error": "not found"})
    now = common.now_ms()

    if method == "POST" and (event.get("routeKey") or "").endswith("/events"):
        start, end = _dates(site, sponsor)
        posted, error = _clean_event(body, start, end)
        if error:
            return common.json_response(400, {"error": error})
        limit = _level(site, sponsor).get("event_limit")
        if isinstance(limit, (int, Decimal)) and _events_used(ctx, site_id, sponsor, start, end) >= int(limit):
            return common.json_response(400, {"error": f"Your sponsorship includes up to {int(limit)} events."})
        sponsor.setdefault("events", []).append({**posted, "event_id": uuid.uuid4().hex[:12], "status": "pending", "at": now})
        ctx["sponsors"].put_item(Item=sponsor)
        return common.json_response(201, _view(site, sponsor))

    if method != "PUT":
        return common.json_response(405, {"error": "method not allowed"})
    if "message" in body:
        if sponsor.get("message_pending"):
            return common.json_response(409, {"error": "Your message is waiting for the club's approval: it can't be changed."})
        text = str(body.get("message") or "").strip()[:MESSAGE_MAX]
        limit = _level(site, sponsor).get("message_limit")
        if not text:
            return common.json_response(400, {"error": "Write your message."})
        if isinstance(limit, (int, Decimal)) and len(text) > int(limit):
            return common.json_response(400, {"error": f"Your level allows a message of up to {int(limit)} characters."})
        sponsor["message_pending"] = {"text": text, "at": now}
        sponsor.pop("message_rejected", None)
    if any(k in body for k in ("name", "logo", "website")):
        before = sponsor.get("listing_pending") or {k: sponsor.get(k, "") for k in ("name", "logo", "website")}
        listing = {k: str(body.get(k, before.get(k)) or "").strip()[:URL_LIMIT if k != "name" else NAME_LIMIT]
                   for k in ("name", "logo", "website")}
        if not listing["name"]:
            return common.json_response(400, {"error": "Give the name to show."})
        if listing["website"] and not common.LINK_RE.fullmatch(listing["website"]):
            return common.json_response(400, {"error": "The website must start with http:// or https://"})
        sub = str(common.caller_claims(event).get("sub") or "")
        if listing["logo"] and listing["logo"] != sponsor.get("logo") and not common.own_upload(site_id, listing["logo"], email, sub):
            return common.json_response(400, {"error": "Upload your logo here."})
        sponsor["listing_pending"] = {**listing, "at": now}
        sponsor.pop("listing_rejected", None)
    ctx["sponsors"].put_item(Item=sponsor)
    return common.json_response(200, _view(site, sponsor))


def review(ctx, site, sponsor, body, email):
    """An Admin or Club Manager approves or rejects what a Sponsor sent:
    `review` {part listing/message/event, event_id, decision, reason}."""
    data = body.get("review") if isinstance(body.get("review"), dict) else {}
    part, decision = data.get("part"), data.get("decision")
    if part not in REVIEW_PARTS or decision not in DECISIONS:
        return common.json_response(400, {"error": "Say what to approve or reject."})
    now, reason = common.now_ms(), " ".join(str(data.get("reason") or "").split())[:300]
    stamp = {"by": email, "at": now}
    if part == "event":
        posted = next((e for e in sponsor.get("events") or [] if e.get("event_id") == data.get("event_id")), None)
        if not posted or posted.get("status") != "pending":
            return common.json_response(400, {"error": "That event isn't waiting for approval."})
        if decision == "approve":
            game = {"site_id": site["site_id"], "game_id": str(uuid.uuid4()), "kind": "event", "team_id": "",
                    "title": posted["title"], "date": posted["date"], "time": posted.get("time", ""),
                    "end_time": posted.get("end_time", ""), "details": posted.get("details", ""), "link": posted.get("link", ""),
                    "tags": [], "sponsor_id": sponsor["sponsor_id"], "created_at": now, "created_by": email}
            ctx["schedule"].put_item(Item=game)
            posted.update(status="approved", game_id=game["game_id"], reviewed=stamp)
        else:
            posted.update(status="rejected", reason=reason, reviewed=stamp)
    else:
        pending = sponsor.get(f"{part}_pending")
        if not pending:
            return common.json_response(400, {"error": "Nothing is waiting for approval."})
        if decision == "approve":
            if part == "listing":
                sponsor.update({k: pending.get(k, "") for k in ("name", "logo", "website")})
                if sponsor.get("approval") == "pending":
                    sponsor.pop("approval")
                    sponsor.update(approved_at=now, approved_by=email)
            else:
                sponsor["message"] = pending["text"]
        else:
            sponsor[f"{part}_rejected"] = {**pending, "reason": reason, **stamp}
        sponsor.pop(f"{part}_pending")
    ctx["sponsors"].put_item(Item=sponsor)
    common.refresh_site(site["site_id"])
    return common.json_response(200, sponsor)
