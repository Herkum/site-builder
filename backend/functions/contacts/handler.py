import os
import re
from datetime import datetime, timezone

import boto3

from common import (PLATFORM, RUNS_CLUB, SMS_CONSENT_TEXT, audited, caller_email, caller_families, contact_pref, family_players,
                    json_body,
                    json_response, normalize_phone, query_all, read_email_token, staff_member, staff_roles)

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
prefs_table = dynamodb.Table(os.environ["CONTACT_PREFS_TABLE_NAME"])

# Email and text choices (docs/architecture.md, Email and texts), one
# ContactPrefs row per club + address (an email, or a phone in E.164):
# - Each adult manages their own choices (My Family); the family's original
#   parent also manages the children's (agreeing to texts for a child's
#   phone) and those of contacts who don't sign in. Texts ON need the
#   consent wording ticked (wording, time and who agreed are kept).
# - Admins and Club Managers read them (Parents) and may record written
#   consent the club collected (source "club").
# - POST /unsubscribe: an email's unsubscribe link, no sign-in (the token
#   is signed).
# - Direct invoke {"inbound_sms": {"from", "text"}}: STOP / START / HELP from
#   the (future) SMS provider's webhook; returns the reply to send.
STOP_WORDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"}
START_WORDS = {"START", "UNSTOP", "YES"}
HELP_WORDS = {"HELP", "INFO"}
STOP_REPLY = "Site Builder: you're unsubscribed and will get no more texts from any club. Reply START to resubscribe."
START_REPLY = "Site Builder: texts are back on for clubs you've agreed to. Reply STOP to opt out, HELP for help."
HELP_REPLY = ("Site Builder: club texts about teams, schedules and registrations. Msg & data rates may apply. "
              "Reply STOP to opt out. Questions: contact your club.")


def _now():
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def _put(site_id, address, **changes):
    row = {**contact_pref(site_id, address), "site_id": site_id, "address": address, **changes, "updated_at": _now()}
    prefs_table.put_item(Item=row)
    return row


def _inbound(message):
    """STOP / START / HELP from a phone (carrier rules: these must work)."""
    phone = normalize_phone(message.get("from"))
    # The first word, letters only: "Stop.", "STOP!" and "stop\nthanks" all count.
    first = re.match(r"[A-Za-z]+", str(message.get("text") or "").strip())
    word = first.group(0).upper() if first else ""
    if not phone:
        return {"reply": ""}
    if word in STOP_WORDS:
        _put(PLATFORM, phone, sms_stopped=True, sms_stopped_at=_now())
        return {"reply": STOP_REPLY}
    if word in START_WORDS:
        _put(PLATFORM, phone, sms_stopped=False, sms_started_at=_now())
        return {"reply": START_REPLY}
    if word in HELP_WORDS:
        return {"reply": HELP_REPLY}
    return {"reply": ""}


def _unsubscribe(body):
    found = read_email_token(body.get("token"))
    if not found:
        return json_response(400, {"error": "This unsubscribe link isn't valid."})
    site_id, email = found
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") or {}
    _put(site_id, email, email_opt_out=True, email_opt_out_at=_now(), email_opt_out_source="unsubscribe link")
    return json_response(200, {"club": site.get("name", ""), "email": email})


def _signs_in(person):
    return person.get("can_sign_in") is True and bool(person.get("email"))


def _lower(value):
    return str(value or "").strip().lower()


def _entries(site_id, families, email):
    """Everyone whose choices this caller sees: the adults on their families,
    and the children of families they head. Each: (key, person, may_manage,
    may_agree_to_texts). Adults manage their own; the original parent also
    manages the children (and agrees to texts for their phones) and contacts
    who don't sign in."""
    players = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
    out, seen = [], set()
    for family in families:
        head = _lower((family.get("parent") or {}).get("email")) == email
        for i, person in enumerate([family.get("parent") or {}, *(family.get("contacts") or [])]):
            me = _lower(person.get("email")) == email
            manage = me or (head and i > 0 and not _signs_in(person))
            out.append((f"{family['family_id']}:{i}", person, manage, me, me))
        if head:
            for pid in family_players(family):
                if pid in seen:
                    continue
                seen.add(pid)
                child = players.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item")
                if child:
                    person = {"name": " ".join(filter(None, (child.get("first_name"), child.get("last_name")))) or "Child",
                              "email": child.get("contact_email") or child.get("email") or "", "phone": child.get("phone")}
                    out.append((f"child:{pid}", person, True, True, False))
    return out


def _view(site_id, key, person, manage, agree, me):
    email = _lower(person.get("email") or person.get("contact_email"))
    phone = normalize_phone(person.get("phone"))
    email_pref, phone_pref = contact_pref(site_id, email), contact_pref(site_id, phone)
    return {"key": key, "child": key.startswith("child:"), "name": person.get("name") or email or "Contact",
            "email": email, "phone": phone, "me": me, "may_manage": manage, "may_agree": agree,
            "email_opt_out": email_pref.get("email_opt_out") is True,
            "sms_opt_in": phone_pref.get("sms_opt_in") is True,
            "sms_consent": phone_pref.get("sms_consent"),
            "sms_stopped": contact_pref(PLATFORM, phone).get("sms_stopped") is True if phone else False}


def _family_prefs(site, email, method, body):
    site_id = site["site_id"]
    families = caller_families(site, email, pending=True)
    if not families:
        return json_response(404, {"error": "not found"})
    entries = _entries(site_id, families, email)
    if method == "GET":
        return json_response(200, {"consent_text": SMS_CONSENT_TEXT.format(club=site.get("name") or "the club"),
                                   "people": [_view(site_id, *e) for e in entries]})
    match = next((e for e in entries if e[0] == body.get("key")), None)
    if match is None:
        return json_response(404, {"error": "not found"})
    key, person, manage, agree, me = match
    if not manage:
        return json_response(403, {"error": "Each person manages their own choices. Ask them to sign in and change them."})
    if "email_opt_out" in body:
        address = _lower(person.get("email") or person.get("contact_email"))
        if not address:
            return json_response(400, {"error": "This person has no email."})
        _put(site_id, address, email_opt_out=body["email_opt_out"] is True, email_opt_out_at=_now(),
             email_opt_out_source=f"family portal ({email})")
    if "sms_opt_in" in body:
        phone = normalize_phone(person.get("phone"))
        if not phone:
            return json_response(400, {"error": "Add a US mobile number first."})
        if body["sms_opt_in"] is True:
            if not agree:
                return json_response(403, {"error": "Only the phone's owner (or a child's parent) can agree to texts."})
            if body.get("agree") is not True:
                return json_response(400, {"error": "Tick the box to agree to texts."})
            _put(site_id, phone, sms_opt_in=True, sms_consent={
                "at": _now(), "by": email, "source": "family portal" + (" (parent for child)" if key.startswith("child:") else ""),
                "text": SMS_CONSENT_TEXT.format(club=site.get("name") or "the club")})
            # A STOP is undone only by START from that phone: a typed number
            # proves nothing about who owns it (the STOP covers every club).
        else:
            _put(site_id, phone, sms_opt_in=False, sms_opt_out_at=_now(), sms_opt_out_by=email)
    return json_response(200, _view(site_id, key, person, manage, agree, me))


def _club_prefs(site, member, method, body, email):
    """Admins and Club Managers: every recorded choice; record written
    consent the club collected (paper or its own form)."""
    site_id = site["site_id"]
    if method == "GET":
        return json_response(200, {"prefs": [{k: v for k, v in r.items() if k != "site_id"} for r in query_all(prefs_table, site_id)]})
    phone = normalize_phone(body.get("phone"))
    if not phone or body.get("sms_opt_in") is not True or not str(body.get("note") or "").strip():
        return json_response(400, {"error": "Give the phone and a note saying how the club got written consent."})
    row = _put(site_id, phone, sms_opt_in=True, sms_consent={
        "at": _now(), "by": email, "source": "club", "note": str(body["note"]).strip()[:300],
        "text": SMS_CONSENT_TEXT.format(club=site.get("name") or "the club")})
    return json_response(200, {k: v for k, v in row.items() if k != "site_id"})


@audited
def handler(event, context):
    if "inbound_sms" in event and "requestContext" not in event:
        return _inbound(event["inbound_sms"] or {})
    method = event["requestContext"]["http"]["method"]
    route = event.get("routeKey") or ""
    if route.endswith("/unsubscribe"):
        return _unsubscribe(json_body(event))
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    site_id = (event.get("pathParameters") or {}).get("site_id")
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if site_id else None
    if not site:
        return json_response(404, {"error": "not found"})
    body = json_body(event) if method in ("PUT", "POST") else {}
    if "/family/" in route:
        return _family_prefs(site, email, method, body)
    member = staff_member(site_id, email)
    if member is None:
        return json_response(404, {"error": "not found"})
    if not staff_roles(member) & RUNS_CLUB:
        return json_response(403, {"error": "Only club admins and managers see contact preferences."})
    return _club_prefs(site, member, method, body, email)

