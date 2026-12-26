import os

import boto3

from common import RUNS_CLUB, caller_email, club_today, family_players, json_response, query_all, staff_member, staff_roles, statement

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
families_table = dynamodb.Table(os.environ["FAMILIES_TABLE_NAME"])
players_table = dynamodb.Table(os.environ["PLAYERS_TABLE_NAME"])
programs_table = dynamodb.Table(os.environ["PROGRAMS_TABLE_NAME"])
registrations_table = dynamodb.Table(os.environ["REGISTRATIONS_TABLE_NAME"])
ledger_table = dynamodb.Table(os.environ["LEDGER_TABLE_NAME"])

# Tasks (docs/architecture.md, Tasks): what needs someone's action, worked
# out from club data on every request (nothing stored, nothing to dismiss:
# a task goes away when the thing is done). Read-only. Each kind is shown
# only to roles that can act on it:
# - family_approval (admins, Club Managers): families that joined online
# - registration_review (admins, Club Managers): pending registrations
# - waitlist_spot (admins, Club Managers): waitlisted while the program
#   has room
# - overdue (admins, Accounting): families with an overdue balance
# - refund (admins, Accounting): paid at registration, then declined or
#   withdrawn, while the family still has credit on account
# `?summary=1` returns only the count (Home's tile).
MONEY = {"admin", "accounting"}


def _name(person, fallback):
    return str(person.get("name") or "").strip() or str(person.get("email") or "").strip() or fallback


def _child(player):
    return " ".join(filter(None, (player.get("first_name"), player.get("last_name")))) or "Player"


def _tasks(site, roles):
    site_id, today = site["site_id"], club_today(site)
    runs, money = bool(roles & RUNS_CLUB), bool(roles & MONEY)
    families = {f["family_id"]: f for f in query_all(families_table, site_id)}
    family_name = {fid: _name(f.get("parent") or {}, "Family") for fid, f in families.items()}
    tasks = []
    if runs:
        players = {p["player_id"]: p for p in query_all(players_table, site_id)}
        for f in families.values():
            if f.get("approval") == "pending":
                kids = [_child(players[p]) for p in family_players(f) if p in players]
                tasks.append({"kind": "family_approval", "id": f["family_id"], "family_id": f["family_id"],
                              "family_revision": f.get("family_revision"), "title": family_name[f["family_id"]],
                              "detail": " · ".join(filter(None, [(f.get("parent") or {}).get("email", ""), ", ".join(kids)])),
                              "at": f.get("created_at", 0)})
    registrations = query_all(registrations_table, site_id) if runs or money else []
    if runs:
        programs = {p["program_id"]: p for p in query_all(programs_table, site_id)}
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

        for r in registrations:
            key = (r.get("program_id"), r.get("division_id"))
            room = spots(key)
            name = " ".join(filter(None, (r.get("first_name"), r.get("last_name")))) or "Player"
            base = {"id": r["registration_id"], "registration_id": r["registration_id"], "program_id": r.get("program_id"),
                    "title": name, "detail": where(r), "family": family_name.get(r.get("family_id"), ""),
                    "at": r.get("created_at", 0)}
            if r.get("status") == "pending":
                tasks.append({**base, "kind": "registration_review",
                              "pending_family": families.get(r.get("family_id"), {}).get("approval") == "pending"})
            elif r.get("status") == "waitlisted" and key in divisions and (room is None or room > 0):
                tasks.append({**base, "kind": "waitlist_spot",
                              "spots": room})
    if money:
        entries = query_all(ledger_table, site_id)
        by_family = {}
        for e in entries:
            by_family.setdefault(e.get("family_id"), []).append(e)
        figures = {fid: statement(own, today) for fid, own in by_family.items()}
        for fid, fig in figures.items():
            if fid in families and fig["overdue_cents"] > 0:
                tasks.append({"kind": "overdue", "id": fid, "family_id": fid, "title": family_name[fid],
                              "amount_cents": fig["overdue_cents"], "balance_cents": fig["balance_cents"], "at": 0})
        paid = {e.get("registration_id"): e for e in entries
                if e.get("kind") == "payment" and e.get("registration_id") and not e.get("voided_at")}
        for r in registrations:
            entry = paid.get(r["registration_id"])
            fig = figures.get(r.get("family_id"))
            if entry and r.get("status") in ("declined", "withdrawn") and fig and fig["balance_cents"] < 0:
                name = " ".join(filter(None, (r.get("first_name"), r.get("last_name")))) or "Player"
                tasks.append({"kind": "refund", "id": r["registration_id"], "family_id": r.get("family_id"),
                              "registration_id": r["registration_id"], "title": family_name.get(r.get("family_id"), "Family"),
                              "detail": f"{name}: {r['status']}", "amount_cents": min(int(entry.get("amount_cents", 0)),
                                                                                      -fig["balance_cents"]),
                              "at": r.get("updated_at", 0)})
    order = {k: i for i, k in enumerate(("family_approval", "registration_review", "waitlist_spot", "refund", "overdue"))}
    return sorted(tasks, key=lambda t: (order[t["kind"]], t.get("at") or 0, t["title"].lower()))


def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    site_id = (event.get("pathParameters") or {}).get("site_id")
    member = staff_member(site_id, email) if site_id else None
    site = sites_table.get_item(Key={"site_id": site_id}).get("Item") if member else None
    if not site:
        return json_response(404, {"error": "not found"})
    roles = staff_roles(member)
    if not roles & (RUNS_CLUB | MONEY):
        return json_response(403, {"error": "Tasks are for Club Managers and Accounting."})
    tasks = _tasks(site, roles)
    if ((event.get("queryStringParameters") or {}).get("summary")) == "1":
        return json_response(200, {"count": len(tasks)})
    return json_response(200, {"today": club_today(site), "tasks": tasks})
