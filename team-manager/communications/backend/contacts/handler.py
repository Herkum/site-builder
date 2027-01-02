# COPY of backend/functions/contacts/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import re

import common
from common import db

api = common.Api(__name__)

# Email and text choices (docs/architecture.md, Email and texts), one
# ContactPrefs row per club + address (an email, or a phone in E.164):
# - Each adult manages their own choices (My Family); the family's original
#   parent also manages the children's (agreeing to texts for a child's
#   phone) and those of contacts who don't sign in. Texts ON need the
#   consent wording ticked (wording, time and who agreed are kept). Staff
#   manage their own too.
# - Three kinds of message, each by email and/or text: announcements
#   (`email_opt_out`, `sms_updates`), team conversations (`email_chat`,
#   `sms_chat`), and reminders: when, for each of games, practices and
#   events (`remind_<kind>`, kept on both addresses), and sent by which
#   (`email_remind`, `sms_remind`; `remind_by` to the editor). Everything shows in Messages whatever they pick.
# - Admins and Club Managers read them (Parents) and may record written
#   consent the club collected (source "club").
# - POST /unsubscribe: an email's unsubscribe link, no sign-in (the token
#   is signed).
# - Direct invoke {"inbound_sms": {"from", "text"}}: STOP / START / HELP from
#   the (future) SMS provider's webhook; returns the reply to send.
REMIND = ("remind_game", "remind_practice", "remind_event")
REMIND_WHEN = ("", "day", "hours", "both")
STOP_WORDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"}
START_WORDS = {"START", "UNSTOP", "YES"}
HELP_WORDS = {"HELP", "INFO"}
STOP_REPLY = "Team Manager: you're unsubscribed and will get no more texts from any club. Reply START to resubscribe."
START_REPLY = "Team Manager: texts are back on for clubs you've agreed to. Reply STOP to opt out, HELP for help."
HELP_REPLY = ("Team Manager: club texts about teams, schedules and registrations. Msg & data rates may apply. "
              "Reply STOP to opt out. Questions: contact your club.")


def _put(site_id, address, **changes):
    row = {**common.contact_pref(site_id, address), "site_id": site_id, "address": address, **changes, "updated_at": common.now_ms()}
    db.contact_prefs.put_item(Item=row)
    return row


@api.job("inbound_sms", payload=True)
def inbound(event):
    """STOP / START / HELP from a phone (carrier rules: these must work)."""
    message = event["inbound_sms"]
    phone = common.normalize_phone(message.get("from"))
    # The first word, letters only: "Stop.", "STOP!" and "stop\nthanks" all count.
    first = re.match(r"[A-Za-z]+", str(message.get("text") or "").strip())
    word = first.group(0).upper() if first else ""
    if not phone:
        return {"reply": ""}
    if word in STOP_WORDS:
        _put(common.PLATFORM, phone, sms_stopped=True, sms_stopped_at=common.now_ms())
        return {"reply": STOP_REPLY}
    if word in START_WORDS:
        _put(common.PLATFORM, phone, sms_stopped=False, sms_started_at=common.now_ms())
        return {"reply": START_REPLY}
    if word in HELP_WORDS:
        return {"reply": HELP_REPLY}
    return {"reply": ""}


@api.route("POST /unsubscribe", who=common.PUBLIC)
def unsubscribe(req):
    found = common.read_email_token(req.body.get("token"))
    if not found:
        raise common.Bad("This unsubscribe link isn't valid.")
    site_id, email = found
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item") or {}
    _put(site_id, email, email_opt_out=True, email_chat=False, email_remind=False, email_opt_out_at=common.now_ms(), email_opt_out_source="unsubscribe link")
    return 200, {"club": site.get("name", ""), "email": email}


def _entries(site_id, families, email):
    """Everyone whose choices this caller sees: the adults on their families,
    and the children of families they head. Each: (key, person, may_manage,
    may_agree_to_texts). Adults manage their own; the original parent also
    manages the children (and agrees to texts for their phones) and contacts
    who don't sign in."""
    players = db.players
    out, seen = [], set()
    for family in families:
        head = common.lower((family.get("parent") or {}).get("email")) == email
        for i, person in enumerate([family.get("parent") or {}, *(family.get("contacts") or [])]):
            me = common.lower(person.get("email")) == email
            manage = me or (head and i > 0 and not common.signs_in(person))
            out.append((f"{family['family_id']}:{i}", person, manage, me, me))
        if head:
            for pid in common.family_players(family):
                if pid in seen:
                    continue
                seen.add(pid)
                child = players.get_item(Key={"site_id": site_id, "player_id": pid}).get("Item")
                if child:
                    person = {"name": common.player_name(child, "Child"),
                              "email": child.get("contact_email") or child.get("email") or "", "phone": child.get("phone")}
                    out.append((f"child:{pid}", person, True, True, False))
    return out


def _staff_entry(member, email, entries):
    """A staff member's own choices, unless they're on their family's rows
    already (choices belong to the address, not the role)."""
    if not member:
        return []
    mine = [p for _key, p, _manage, _agree, me in entries if me]
    if any(common.normalize_phone(p.get("phone")) == common.normalize_phone(member.get("phone")) or not common.normalize_phone(member.get("phone")) for p in mine):
        return []
    return [("staff", {"name": member.get("name"), "email": email, "phone": member.get("phone")}, True, True, True)]


def _address(person):
    """Where their email goes (outbox.py sends to the same one)."""
    return common.lower(person.get("contact_email") or person.get("email"))


def _view(site_id, key, person, manage, agree, me):
    email = _address(person)
    phone = common.normalize_phone(person.get("phone"))
    email_pref, phone_pref = common.contact_pref(site_id, email), common.contact_pref(site_id, phone)
    by_email = email_pref.get("email_remind") is True
    by_text = phone_pref.get("sms_opt_in") is True and phone_pref.get("sms_remind") is True
    remind = email_pref if by_email else phone_pref if by_text else {}
    return {"key": key, "child": key.startswith("child:"), "name": person.get("name") or email or "Contact",
            "email": email, "phone": phone, "me": me, "may_manage": manage, "may_agree": agree,
            "email_opt_out": email_pref.get("email_opt_out") is True,
            "email_chat": email_pref.get("email_chat") is True,
            "sms_opt_in": phone_pref.get("sms_opt_in") is True,
            "sms_updates": phone_pref.get("sms_opt_in") is True and phone_pref.get("sms_updates") is not False,
            "sms_chat": phone_pref.get("sms_opt_in") is True and phone_pref.get("sms_chat") is True,
            **{k: remind.get(k) or "" for k in REMIND},
            "remind_by": "both" if by_email and by_text else "email" if by_email else "sms" if by_text else "",
            "sms_consent": phone_pref.get("sms_consent"),
            "sms_stopped": common.contact_pref(common.PLATFORM, phone).get("sms_stopped") is True if phone else False}


def _save_reminders(site_id, person, body, now_set):
    """When to be reminded of games, practices and events, and by which
    way. Returns an error, or "". Nothing to be reminded of = both ways off."""
    if any(body.get(k, "") not in REMIND_WHEN for k in REMIND) or body.get("remind_by", "email") not in ("email", "sms", "both"):
        return "Pick when to be reminded."
    email, phone = _address(person), common.normalize_phone(person.get("phone"))
    when = {k: body.get(k, now_set[k]) for k in REMIND}
    by = body.get("remind_by") or now_set["remind_by"] or ("email" if email else "sms")
    on = any(when.values())
    by_email, by_text = on and by in ("email", "both"), on and by in ("sms", "both")
    if by_email and not email:
        return "This person has no email."
    if by_text and not common.contact_pref(site_id, phone).get("sms_opt_in"):
        return "Agree to texts first."
    if email:
        _put(site_id, email, **when, email_remind=by_email)
    if phone:
        _put(site_id, phone, **when, sms_remind=by_text)
    return ""


def _chooser(req):
    """`who`: someone with choices to see here (theirs, their children's:
    `req.entries`), from a family or the staff."""
    site = common.club_exists(req)
    families = common.caller_families(site, req.email, pending=True)
    entries = _entries(req.site_id, families, req.email)
    req.entries = entries + _staff_entry(common.staff_member(req.site_id, req.email), req.email, entries)
    if not req.entries:
        raise common.NotFound()
    return site


def _consent_text(site):
    return common.SMS_CONSENT_TEXT.format(club=site.get("name") or "the club")


@api.route("GET /sites/{site_id}/family/preferences", who=_chooser)
def my_choices(req):
    return 200, {"consent_text": _consent_text(req.site), "people": [_view(req.site_id, *e) for e in req.entries]}


def _save_texts(site, email, key, person, agree, body):
    """Texts on (with the consent wording agreed) or off, and which ones."""
    site_id = site["site_id"]
    if "sms_opt_in" in body:
        phone = common.normalize_phone(person.get("phone"))
        if not phone:
            raise common.Bad("Add a US mobile number first.")
        if body["sms_opt_in"] is True:
            if not agree:
                raise common.Forbidden("Only the phone's owner (or a child's parent) can agree to texts.")
            if body.get("agree") is not True:
                raise common.Bad("Tick the box to agree to texts.")
            _put(site_id, phone, sms_opt_in=True, sms_updates=body.get("sms_updates") is not False,
                 sms_chat=body.get("sms_chat") is True, sms_remind=False, sms_consent={
                "at": common.now_ms(), "by": email, "source": "family portal" + (" (parent for child)" if key.startswith("child:") else ""),
                "text": _consent_text(site)})
            # A STOP is undone only by START from that phone: a typed number
            # proves nothing about who owns it (the STOP covers every club).
        else:
            _put(site_id, phone, sms_opt_in=False, sms_opt_out_at=common.now_ms(), sms_opt_out_by=email)
    elif "sms_updates" in body or "sms_chat" in body:
        phone = common.normalize_phone(person.get("phone"))
        if not common.contact_pref(site_id, phone).get("sms_opt_in"):
            raise common.Bad("Agree to texts first.")
        _put(site_id, phone, **{k: body[k] is True for k in ("sms_updates", "sms_chat") if k in body})


@api.route("PUT /sites/{site_id}/family/preferences", who=_chooser)
def save_choices(req):
    site, site_id, email, body = req.site, req.site_id, req.email, req.body
    match = next((e for e in req.entries if e[0] == body.get("key")), None)
    if match is None:
        raise common.NotFound()
    key, person, manage, agree, me = match
    if not manage:
        raise common.Forbidden("Each person manages their own choices. Ask them to sign in and change them.")
    now_set = _view(site_id, *match)
    if "email_opt_out" in body or "email_chat" in body:
        address = _address(person)
        if not address:
            raise common.Bad("This person has no email.")
        if "email_opt_out" in body:
            _put(site_id, address, email_opt_out=body["email_opt_out"] is True, email_opt_out_at=common.now_ms(),
                 email_opt_out_source=f"family portal ({email})")
        if "email_chat" in body:
            _put(site_id, address, email_chat=body["email_chat"] is True)
    _save_texts(site, email, key, person, agree, body)
    if any(k in body for k in (*REMIND, "remind_by")):
        wrong = _save_reminders(site_id, person, body, now_set)
        if wrong:
            raise common.Bad(wrong)
    return 200, _view(site_id, key, person, manage, agree, me)


# Admins and Club Managers: every recorded choice; record written consent the
# club collected (paper or its own form).
CLUB = common.staff(error="Only Club Managers see contact preferences.")


def _shown(row):
    return {k: v for k, v in row.items() if k != "site_id"}


@api.route("GET /sites/{site_id}/preferences", who=CLUB)
def club_choices(req):
    return 200, {"prefs": [_shown(r) for r in common.query_all(db.contact_prefs, req.site_id)]}


@api.route("POST /sites/{site_id}/preferences", who=CLUB)
def record_consent(req):
    body = req.body
    phone = common.normalize_phone(body.get("phone"))
    if not phone or body.get("sms_opt_in") is not True or not str(body.get("note") or "").strip():
        raise common.Bad("Give the phone and a note saying how the club got written consent.")
    row = _put(req.site_id, phone, sms_opt_in=True, sms_consent={
        "at": common.now_ms(), "by": req.email, "source": "club", "note": str(body["note"]).strip()[:300],
        "text": _consent_text(req.site)})
    return 200, _shown(row)


handler = api
