"""Fake Billing data for one club, to try Billing and Registration with:
families, three programs with accepted registrations, and about four months of
bills, payments, credits, a refund, gifts and declined cards. All of it can
be removed again.

    python3 backend/scripts/demo_billing.py                      # dry run
    python3 backend/scripts/demo_billing.py --apply              # add it
    python3 backend/scripts/demo_billing.py --remove             # dry run
    python3 backend/scripts/demo_billing.py --remove --apply     # take it out

`--club "Rowdy Bulldogs"` (the default) or `--site-id`. Everything added has
an id starting "demo-" and a family name starting "Demo-". The club's own
families, programs and entries aren't touched.
`--apply` first removes earlier demo data, so running it again starts fresh
(dates count back from today). `--remove` also takes out what was added to
the demo families and programs since (entries, payments, registrations, the
daily monthly billing). The families have no email, so nothing is sent to
them; no child is on a team, and the programs are closed and invite only, so
nothing shows on the public website.

Needs `aws sso login --profile basketball-website`.
"""

import argparse
import calendar
import sys
import time
from datetime import date, datetime, timedelta

DEMO = "demo-"
BY = "demo_billing.py"
# (parent, children, how they pay) - see `_entries`.
FAMILIES = [
    ("Maria", "Alvarez", ["Sofia", "Mateo"], "paid"),
    ("James", "Brooks", ["Tyler"], "late"),
    ("Priya", "Chandra", ["Anika"], "paid"),
    ("Kevin", "Doyle", ["Liam"], "partial"),
    ("Renee", "Foster", ["Jada"], "declined"),
    ("Tom", "Garcia", ["Lucas"], "paid"),
    ("Dana", "Hughes", ["Emma"], "late"),
    ("Chris", "Ito", ["Kenji"], "scholarship"),
    ("Laura", "Jensen", ["Nora"], "soon"),
    ("Marcus", "Kelly", ["Isaiah"], "ahead"),
    ("Beth", "Lopez", ["Diego"], "paid"),
    ("Sam", "Moore", ["Ella"], "late"),
    ("Alicia", "Nguyen", ["Minh"], "refund"),
    ("Greg", "Owens", ["Caleb"], "unpaid"),
    ("Tara", "Patel", ["Rohan"], "soon"),
]
TRAVEL = {"fee": 15000, "monthly": 9000, "months": 6}
CLINIC_FEE = 6000
METHODS = [("venmo", ""), ("check", "Check #1042"), ("zelle", ""), ("cash", ""), ("card", "Online (Test mode) ···· 4242")]


def _month_back(day, n):
    """The 1st of the month `n` months before `day`'s."""
    index = day.year * 12 + day.month - 1 - n
    return date(index // 12, index % 12 + 1, 1)


def build(site_id, today):
    """{table: [rows]} of the demo data, dated back from `today`."""
    now = int(time.time() * 1000)
    stamp = {"created_at": now, "created_by": BY, "updated_at": now, "updated_by": BY}
    out = {t: [] for t in ("Families", "Players", "Programs", "Registrations", "Ledger", "Payments", "BillSchedules")}

    def program(key, name, divisions, **fields):
        row = {"site_id": site_id, "program_id": f"{DEMO}{key}", "name": name, "status": "closed", "season_id": "", "location": "",
               "schedule": "", "summary": "Fake data (demo_billing.py).", "invite_only": True, "invited_families": [], "invited_teams": [],
               "registration_opens": "", "registration_closes": "", "fee_cents": 0, "monthly_cents": 0, "months": 0, "capacity": 0,
               "waivers": [], "questions": [], "donation": {"on": False, "amounts": [], "message": ""}, **fields, **stamp,
               "divisions": [{"division_id": f"{DEMO}{key}-{d.lower()}", "name": d, "team_id": "", "capacity": 0, "schedule": ""} for d in divisions]}
        out["Programs"].append(row)
        return row

    travel = program("travel", "Demo Winter Travel", ["12U", "14U", "16U"], fee_cents=TRAVEL["fee"], monthly_cents=TRAVEL["monthly"],
                     months=TRAVEL["months"], schedule="Tue & Thu 6 PM")
    clinic = program("clinic", "Demo Skills Clinic", ["10U", "12U", "14U"], fee_cents=CLINIC_FEE, schedule="Sat 9 AM")
    camp = program("camp", "Demo Spring Camp", ["12U", "14U"], fee_cents=20000)

    start = _month_back(today, 3)  # travel starts three months back
    count = [0]

    def entry(family, kind, cents, day, description="", **more):
        count[0] += 1
        row = {"site_id": site_id, "entry_id": more.pop("entry_id", f"{DEMO}{count[0]:03d}"), "family_id": family, "kind": kind,
               "amount_cents": cents, "date": min(day, today).isoformat(), "description": description, "note": "",
               "created_at": now - (today - min(day, today)).days * 86_400_000 + count[0], "created_by": BY, **more}
        if kind == "charge":
            row.setdefault("due_date", "")
        if kind in ("payment", "donation", "sale", "refund"):
            row.setdefault("method", "check")
            row.setdefault("reference", "")
        out["Ledger"].append(row)

    def register(family, kid, prog, division, accepted, fees):
        rid = f"{DEMO}reg-{prog['program_id'][len(DEMO):]}-{kid['player_id'][len(DEMO):]}"
        out["Registrations"].append({
            "site_id": site_id, "registration_id": rid, "program_id": prog["program_id"], "division_id": prog["divisions"][division]["division_id"],
            "family_id": family, "player_id": kid["player_id"], "first_name": kid["first_name"], "last_name": kid["last_name"],
            "birth_date": kid["birth_date"], "status": "accepted", "accepted_at": accepted.isoformat(), "fee_cents": fees, "months": prog["months"],
            "monthly_cents": prog["monthly_cents"], "paid": False, "paid_at": 0, "paid_by": "", "note": "", "admin_note": "",
            "roster_player_id": "", "answers": [], "waivers": [], "revision": rid, **stamp})
        child = {"player_id": kid["player_id"], "player_name": f"{kid['first_name']} {kid['last_name']}", "program_id": prog["program_id"]}
        name = f"{prog['name']} · {prog['divisions'][division]['name']}"
        entry(family, "charge", fees, accepted, f"{name} registration", registration_id=rid, due_date=(accepted + timedelta(days=14)).isoformat(), **child)
        return rid, name, child

    for i, (first, last, kids, pays) in enumerate(FAMILIES):
        family, last = f"{DEMO}family-{i + 1:02d}", f"Demo-{last}"
        children = [{
            "site_id": site_id, "player_id": f"{DEMO}player-{i + 1:02d}-{n + 1}", "team_id": "", "first_name": kid, "last_name": last,
            "birth_date": f"{today.year - 11 - (i + n) % 4}-0{1 + i % 9}-15", "number": "", "grade": "", "weight": "", "position": "", "height": "",
            "photo": "", "bio": "", "birth_date_public": False, "sign_in_allowed": False, "email": "", "phone": "", "family_revision": BY, **stamp} for n, kid in enumerate(kids)]
        out["Players"] += children
        out["Families"].append({
            "site_id": site_id, "family_id": family, "contacts": [], "player_ids": [c["player_id"] for c in children],
            "parent": {"name": f"{first} {last}", "relationship": "Parent", "email": "", "phone": ""},
            "sign_in": "off", "access_until": "", "family_revision": BY, **stamp})
        method, reference = METHODS[i % len(METHODS)]
        pay = lambda cents, day, **more: entry(family, "payment", cents, day, method=method, reference=reference, **more)  # noqa: B023

        # Most play travel; every third also (or only) takes the clinic.
        in_travel = pays not in ("soon", "unpaid")
        for kid in children if in_travel else []:
            joined = start + timedelta(days=i % 5)
            rid, name, child = register(family, kid, travel, i % 3, joined, TRAVEL["fee"])
            if pays != "declined":
                pay(TRAVEL["fee"], joined + timedelta(days=3 + i % 7))
            # The ids and dates the daily monthly billing uses, so it goes on
            # from here and never bills one of these months twice.
            for n in range(3, -1, -1):
                month = _month_back(today, n)
                billed = max(month, joined)
                label = f"{calendar.month_name[month.month]} {month.year}"
                child_charge = {**child, "monthly_registration_id": rid, "month": month.isoformat()[:7]}
                entry(family, "charge", TRAVEL["monthly"], billed, f"{name} monthly fee ({label})", due_date=(billed + timedelta(days=9)).isoformat(),
                      entry_id=f"monthly-{rid}-{month.isoformat()[:7]}", **child_charge)
                paid_on = billed + timedelta(days=2 + i % 6)
                if pays == "scholarship":
                    entry(family, "credit", 4500, billed, "Scholarship (half)")
                    pay(4500, paid_on)
                elif pays == "partial" and n == 0:
                    pay(4000, paid_on)
                elif pays == "late" and n <= i % 3 or pays == "declined" and n == 0:
                    pass  # still owed
                elif paid_on <= today:
                    pay(TRAVEL["monthly"], paid_on)
        if not in_travel or i % 3 == 0:
            joined = today - timedelta(days=9 if pays == "soon" else 45)
            register(family, children[0], clinic, i % 3, joined, CLINIC_FEE)
            if pays not in ("soon", "unpaid", "late"):
                pay(CLINIC_FEE, joined + timedelta(days=4))
        if i % 4 == 0:  # last year's camp, all paid
            then = today - timedelta(days=300 + i)
            register(family, children[0], camp, i % 2, then, 20000)
            pay(20000, then + timedelta(days=5))
        if pays == "ahead":
            pay(18000, today - timedelta(days=6))
        if pays == "refund":
            pay(5000, today - timedelta(days=20))
            entry(family, "refund", 5000, today - timedelta(days=12), "Paid twice", method="check", reference="Check #311")
        if pays == "unpaid":  # by hand, with no date to be received by
            entry(family, "charge", 4500, today - timedelta(days=40), "Uniform", player_id=children[0]["player_id"],
                  player_name=f"{children[0]['first_name']} {last}")
        if pays == "declined":
            tries = [{"outcome": "declined", "reason": reason, "last4": "0002", "at": now - days * 86_400_000}
                     for days, reason in ((5, "The card was declined."), (3, "The card has insufficient funds."))]
            out["Payments"].append({
                "site_id": site_id, "payment_id": f"{DEMO}pay-{i + 1:02d}", "family_id": family, "amount_cents": 24000, "fee_cents": 24000,
                "donation_cents": 0, "description": "Online payment", "status": "expired", "provider": "mock", "attempts": 2, "tries": tries,
                "error": "", "expires_at": now, **stamp})

    # A bill made by mistake and voided, a gift, a fee toward costs, a sale.
    first_family = f"{DEMO}family-01"
    entry(first_family, "charge", 7500, today - timedelta(days=25), "Tournament hotel", voided_at=now, voided_by=BY, void_reason="Billed to the wrong family")
    entry(f"{DEMO}family-03", "donation", 10000, today - timedelta(days=18), "Donation", purpose="donation")
    for n, (who, kind, cents, description, more) in enumerate((
            ("Pat Demo-Fan", "donation", 5000, "Donation", {"purpose": "donation"}),
            ("Lee Demo-Neighbor", "donation", 2500, "Support payment", {"purpose": "support"}),
            ("Jo Demo-Shopper", "sale", 3500, "Demo hoodie × 1", {}))):
        entry("", kind, cents, today - timedelta(days=4 + 9 * n), description, method="card", reference="Online (Test mode) ···· 4242",
              donor_name=who, donor_email="", **more)
    out["BillSchedules"].append({
        "site_id": site_id, "schedule_id": f"{DEMO}schedule", "description": "Demo gym time", "amount_cents": 2000, "family_id": first_family,
        "team_id": "", "all": False, "day": 1, "due_days": 10, "start_month": today.isoformat()[:7], "end_month": "", "active": False,
        "last_month": "", **stamp})
    return out


KEYS = {"Families": "family_id", "Players": "player_id", "Programs": "program_id", "Registrations": "registration_id", "Ledger": "entry_id",
        "Payments": "payment_id", "BillSchedules": "schedule_id",
        "People": "person_id"}  # People: only once a demo child was edited


def is_demo(row, key):
    """Whether this script made the row, or it was added to a demo family or
    program since."""
    return any(str(row.get(k) or "").startswith(DEMO) for k in (key, "family_id", "program_id"))


def _rows(table, site_id, **index):
    from boto3.dynamodb.conditions import Key

    items, kwargs = [], {"KeyConditionExpression": Key("site_id").eq(site_id), **index}
    while True:
        page = table.query(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def remove(table, site_id, apply):
    """Deletes the club's demo rows; {table: how many}."""
    counts = {}
    for name, key in KEYS.items():
        found = [r for r in _rows(table(name), site_id) if is_demo(r, key)]
        counts[name] = len(found)
        for row in found if apply else []:
            table(name).delete_item(Key={"site_id": site_id, key: row[key]})
    # Sign-in links, there only if a demo family was edited in Parents.
    for row in _rows(table("Family"), site_id, IndexName="by_site") if apply else []:
        if str(row.get("ref_id") or "").startswith(DEMO):
            table("Family").delete_item(Key={"email": row["email"], "link": row["link"]})
    return counts


def add(table, site_id, today, apply):
    data = build(site_id, today)
    for name, rows in data.items():
        for row in rows if apply else []:
            table(name).put_item(Item=row)
    return {name: len(rows) for name, rows in data.items()}


def find_club(table, name, site_id=""):
    sites, kwargs = [], {}
    while True:
        page = table("Sites").scan(ProjectionExpression="site_id, #n", ExpressionAttributeNames={"#n": "name"}, **kwargs)
        sites += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    found = [s for s in sites if (s["site_id"] == site_id if site_id else str(s.get("name") or "").strip().lower() == name.strip().lower())]
    if len(found) != 1:
        listed = "\n".join(f"  {s['site_id']}  {s.get('name')}" for s in (found or sites))
        sys.exit(f"{'No club' if not found else 'More than one club'} matches. Pick one with --site-id:\n{listed}")
    return found[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write (default: dry run)")
    parser.add_argument("--remove", action="store_true", help="take the demo data out")
    parser.add_argument("--club", default="Rowdy Bulldogs")
    parser.add_argument("--site-id", default="")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    args = parser.parse_args()

    import boto3

    dynamodb = boto3.Session(profile_name=args.profile, region_name=args.region).resource("dynamodb")
    table = lambda name: dynamodb.Table(f"{args.prefix}-{name}")
    club = find_club(table, args.club, args.site_id)
    print(f"{club.get('name')} ({club['site_id']})")
    say = lambda verb, counts: print(f"  {verb}: " + ", ".join(f"{n} {name}" for name, n in counts.items() if n) if any(counts.values())
                                     else f"  {verb}: nothing")
    say("removed" if args.apply else "would remove", remove(table, club["site_id"], args.apply))
    if not args.remove:
        say("added" if args.apply else "would add", add(table, club["site_id"], datetime.now().astimezone().date(), args.apply))
    if not args.apply:
        print("Dry run: nothing changed. Add --apply to do it.")


if __name__ == "__main__":
    main()
