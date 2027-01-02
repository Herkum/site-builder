# COPY of backend/functions/tasks/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import common
from common import db

api = common.Api(__name__)

# Tasks (docs/architecture.md, Tasks): what needs someone's action, worked
# out from club data on every request (nothing stored, nothing to dismiss:
# a task goes away when the thing is done). Read-only. Each kind is shown
# only to roles that can act on it:
# - family_approval (admins, Club Managers): families that joined online
# - team_photo (admins, Club Managers): a Team Parent's team photo, waiting
#   for approval before it goes public
# - sponsor_review (admins, Club Managers): what a Sponsor sent (name, logo
#   and link; the message; each event), waiting for approval
# - registration_review (admins, Club Managers, Accounting): pending registrations
# - waitlist_spot (admins, Club Managers, Accounting): waitlisted while the program
#   has room
# - overdue (admins, Accounting): families with an overdue balance
# - refund (admins, Accounting): paid at registration, then declined or
#   withdrawn, while the family still has credit on account
# `?summary=1` returns only the count (Home's tile).
MONEY = {"admin", "accounting"}


ORDER = {k: i for i, k in enumerate(("family_approval", "team_photo", "sponsor_review", "registration_review",
                                       "waitlist_spot", "refund", "overdue"))}


def _tasks(site, roles):
    site_id, today = site["site_id"], common.club_today(site)
    runs, money = bool(roles & common.RUNS_CLUB), bool(roles & MONEY)
    families = {f["family_id"]: f for f in common.query_all(db.families, site_id)}
    family_name = {fid: common.person_name(f.get("parent") or {}, "Family") for fid, f in families.items()}
    tasks = []
    if runs:
        tasks += _family_tasks(site_id, families, family_name)
        tasks += _team_photo_tasks(site_id)
        tasks += _sponsor_tasks(site_id)
    registrations = common.query_all(db.registrations, site_id) if runs or money else []
    # Accounting accepts, waitlists and declines too (decided 2026-12-26).
    if runs or "accounting" in roles:
        tasks += _registration_tasks(site_id, registrations, families, family_name)
    if money:  # the money tasks: Admins and Accounting act on them (decided 2027-01-01)
        tasks += _money_tasks(site_id, today, registrations, families, family_name)
    return sorted(tasks, key=lambda t: (ORDER[t["kind"]], t.get("at") or 0, t["title"].lower()))


def _family_tasks(site_id, families, family_name):
    """Families that joined online, waiting for approval."""
    players = {p["player_id"]: p for p in common.query_all(db.players, site_id)}
    tasks = []
    for f in families.values():
        if f.get("approval") == "pending":
            kids = [common.player_name(players[p]) for p in common.family_players(f) if p in players]
            tasks.append({"kind": "family_approval", "id": f["family_id"], "family_id": f["family_id"],
                          "family_revision": f.get("family_revision"), "title": family_name[f["family_id"]],
                          "detail": " · ".join(filter(None, [(f.get("parent") or {}).get("email", ""), ", ".join(kids)])),
                          "at": f.get("created_at", 0)})
    return tasks


def _team_photo_tasks(site_id):
    """Team Parents' team photos, waiting for approval."""
    return [{"kind": "team_photo", "id": t["team_id"], "team_id": t["team_id"], "title": t.get("name", "Team"),
             "detail": pending.get("by", ""), "photo": pending.get("src"), "at": pending.get("at", 0)}
            for t in common.query_all(db.teams, site_id)
            for pending in [t.get("photo_pending") or {}] if pending.get("src")]


def _sponsor_tasks(site_id):
    """What Sponsors sent: name, logo and link; the message; each event."""
    tasks = []
    for s in common.query_all(db.sponsors, site_id):
        sid, name = s["sponsor_id"], s.get("name") or "Sponsor"
        listing, message = s.get("listing_pending") or {}, s.get("message_pending") or {}
        if listing:
            shown = " · ".join(filter(None, (listing.get("name"), listing.get("website"))))
            tasks.append({"kind": "sponsor_review", "id": f"{sid}-listing", "sponsor_id": sid, "part": "listing",
                          "title": name, "detail": f"Name, logo and link: {shown}", "photo": listing.get("logo", ""),
                          "at": listing.get("at", 0)})
        if message:
            tasks.append({"kind": "sponsor_review", "id": f"{sid}-message", "sponsor_id": sid, "part": "message",
                          "title": name, "detail": f"Message: {message.get('text', '')}"[:300], "at": message.get("at", 0)})
        tasks.extend({"kind": "sponsor_review", "id": f"{sid}-{e['event_id']}", "sponsor_id": sid, "part": "event",
                      "event_id": e["event_id"], "title": name,
                      "detail": f"Event: {e.get('title', '')}, {e.get('date', '')}", "at": e.get("at", 0)}
                     for e in s.get("events") or [] if e.get("status") == "pending")
    return tasks


def _registration_tasks(site_id, registrations, families, family_name):
    """Pending registrations, and waitlisted ones while there's room."""
    programs = {p["program_id"]: p for p in common.query_all(db.programs, site_id)}
    divisions = {(pid, d["division_id"]): d for pid, p in programs.items() for d in p.get("divisions") or []}
    accepted, joined = {}, {}  # by division, and by program
    for r in registrations:
        if r.get("status") == "accepted":
            key = (r.get("program_id"), r.get("division_id"))
            accepted[key] = accepted.get(key, 0) + 1
            joined[key[0]] = joined.get(key[0], 0) + 1

    def spots(key):
        """Open spots: the program's, or a division's own limit; None = no limit."""
        limits = [(int(programs.get(key[0], {}).get("capacity") or 0), joined.get(key[0], 0)),
                  (int(divisions.get(key, {}).get("capacity") or 0), accepted.get(key, 0))]
        left = [limit - taken for limit, taken in limits if limit]
        return min(left) if left else None

    def where(r):
        program = programs.get(r.get("program_id"), {})
        division = divisions.get((r.get("program_id"), r.get("division_id")), {})
        return " · ".join(filter(None, [program.get("name", ""), division.get("name", "")]))

    tasks = []
    for r in registrations:
        key = (r.get("program_id"), r.get("division_id"))
        room = spots(key)
        base = {"id": r["registration_id"], "registration_id": r["registration_id"], "program_id": r.get("program_id"),
                "title": common.player_name(r, "Player"), "detail": where(r), "family": family_name.get(r.get("family_id"), ""),
                "at": r.get("created_at", 0)}
        if r.get("status") == "pending":
            tasks.append({**base, "kind": "registration_review",
                          "pending_family": families.get(r.get("family_id"), {}).get("approval") == "pending"})
        elif r.get("status") == "waitlisted" and key in divisions and (room is None or room > 0):
            tasks.append({**base, "kind": "waitlist_spot", "spots": room})
    return tasks


def _money_tasks(site_id, today, registrations, families, family_name):
    """Overdue balances, and refunds to decide."""
    entries = common.query_all(db.ledger, site_id)
    by_family = {}
    for e in entries:
        by_family.setdefault(e.get("family_id"), []).append(e)
    figures = {fid: common.statement(own, today) for fid, own in by_family.items()}
    tasks = [{"kind": "overdue", "id": fid, "family_id": fid, "title": family_name[fid],
              "amount_cents": fig["overdue_cents"], "balance_cents": fig["balance_cents"], "at": 0}
             for fid, fig in figures.items() if fid in families and fig["overdue_cents"] > 0]
    paid = {e.get("registration_id"): e for e in entries
            if e.get("kind") == "payment" and e.get("registration_id") and not e.get("voided_at")}
    for r in registrations:
        entry = paid.get(r["registration_id"])
        fig = figures.get(r.get("family_id"))
        if entry and r.get("status") in ("declined", "withdrawn") and fig and fig["balance_cents"] < 0:
            name = common.player_name(r, "Player")
            tasks.append({"kind": "refund", "id": r["registration_id"], "family_id": r.get("family_id"),
                          "registration_id": r["registration_id"], "title": family_name.get(r.get("family_id"), "Family"),
                          "detail": f"{name}: {r['status']}",
                          "amount_cents": min(int(entry.get("amount_cents", 0)), -fig["balance_cents"]),
                          "at": r.get("updated_at", 0)})
    return tasks


@api.route("GET /sites/{site_id}/tasks", who=common.staff(*MONEY, error="Tasks are for Club Managers and Accounting."))
def tasks(req):
    found = _tasks(req.site, req.roles)
    if req.query.get("summary") == "1":
        return 200, {"count": len(found)}
    return 200, {"today": common.club_today(req.site), "tasks": found}


handler = api
