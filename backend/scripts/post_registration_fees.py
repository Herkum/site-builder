"""Post registration fees accepted before fees went to Billing: for each
accepted registration with a fee and no live Billing charge, add the charge
(as accepting does now); if it was marked paid in Registration, add a
payment for it too ("Marked paid in Registration"). Safe to run again.

    python3 backend/scripts/post_registration_fees.py            # dry run
    python3 backend/scripts/post_registration_fees.py --apply    # write

Needs `aws sso login --profile basketball-website`.
"""

import argparse
import time
import uuid
from datetime import datetime, timezone


def _scan(table):
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _day(ms):
    return datetime.fromtimestamp(int(ms) / 1000, timezone.utc).strftime("%Y-%m-%d") if ms else time.strftime("%Y-%m-%d")


def _name(row):
    return " ".join(filter(None, (str(row.get("first_name") or "").strip(), str(row.get("last_name") or "").strip())))


def entries_for(registration, program, ledger):
    """The ledger rows to add for one registration (empty when none are needed)."""
    fee = int(registration.get("fee_cents") or 0)
    rid = registration["registration_id"]
    if registration.get("status") != "accepted" or not fee:
        return []
    if any(e.get("registration_id") == rid and e.get("kind") == "charge" and not e.get("voided_at") for e in ledger):
        return []
    division = next((d for d in (program or {}).get("divisions") or [] if d.get("division_id") == registration.get("division_id")), {})
    base = {"site_id": registration["site_id"], "family_id": registration["family_id"], "amount_cents": fee,
            "registration_id": rid, "note": "Posted by post_registration_fees.py", "created_at": int(time.time() * 1000),
            "created_by": "post_registration_fees.py"}
    rows = [{**base, "entry_id": str(uuid.uuid4()), "kind": "charge", "date": _day(registration.get("updated_at")), "due_date": "",
             "description": f"{(program or {}).get('name') or 'Program'} · {division.get('name') or 'Division'} registration",
             "player_id": registration.get("roster_player_id") or registration.get("player_id", ""),
             "player_name": _name(registration)}]
    if registration.get("paid") is True:
        rows.append({**base, "entry_id": str(uuid.uuid4()), "kind": "payment", "date": _day(registration.get("paid_at")),
                     "method": "other", "reference": "Marked paid in Registration", "description": ""})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write (default: dry run)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    args = parser.parse_args()

    import boto3

    dynamodb = boto3.Session(profile_name=args.profile, region_name=args.region).resource("dynamodb")
    registrations = _scan(dynamodb.Table(f"{args.prefix}-Registrations"))
    programs = {(p["site_id"], p["program_id"]): p for p in _scan(dynamodb.Table(f"{args.prefix}-Programs"))}
    ledger_table = dynamodb.Table(f"{args.prefix}-Ledger")
    ledger = _scan(ledger_table)
    added = 0
    for registration in registrations:
        rows = entries_for(registration, programs.get((registration["site_id"], registration["program_id"])), ledger)
        for row in rows:
            print(f"{'ADD' if args.apply else 'would add'} {row['kind']} ${row['amount_cents'] / 100:,.2f} "
                  f"{row.get('description') or row.get('reference')} (family {row['family_id']}, site {row['site_id']})")
            if args.apply:
                ledger_table.put_item(Item=row, ConditionExpression="attribute_not_exists(entry_id)")
            added += 1
    print(f"{added} entr{'y' if added == 1 else 'ies'} {'added' if args.apply else 'to add (dry run; --apply to write)'}.")


if __name__ == "__main__":
    main()
