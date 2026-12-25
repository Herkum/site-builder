"""Link existing Players rows to people (docs/architecture.md, People): rows
of the same child on different teams get one `person_id`, and every person
gets a People record. Safe to run again.

Rows are the same person when, in one club, they share
- a family (in its player_ids) and the same first + last name, or
- the same sign-in email, or
- the same first + last name and the same birth date.
The person's id is the oldest row's player_id (rows without person_id
already count as their own person, so single rows need no change).
Profiles that differ between a person's rows are reported, not merged:
the next save on any row copies its profile to the others.

    python3 backend/scripts/link_people.py            # dry run
    python3 backend/scripts/link_people.py --apply    # write

Needs `aws sso login --profile basketball-website`.
"""

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from common import PERSON_FIELDS  # noqa: E402


def _scan(table):
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _name(row):
    return " ".join(str(row.get(k) or "").strip().lower() for k in ("first_name", "last_name")).strip()


def _family_ids(family):
    ids = list(family.get("player_ids") or [])
    for child in family.get("children") or []:  # older families
        ids += child.get("player_ids") or []
    return ids


def group_people(players, families):
    """{player_id: person_id} for one club's rows."""
    parent = {p["player_id"]: p["player_id"] for p in players}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    by_id = {p["player_id"]: p for p in players}
    keys = {}
    for family in families:
        for pid in _family_ids(family):
            if pid in by_id and _name(by_id[pid]):
                keys.setdefault(("family", family["family_id"], _name(by_id[pid])), []).append(pid)
    for p in players:
        email = str(p.get("email") or "").strip().lower()
        if email:
            keys.setdefault(("email", email), []).append(p["player_id"])
        if _name(p) and p.get("birth_date"):
            keys.setdefault(("born", _name(p), p["birth_date"]), []).append(p["player_id"])
    for ids in keys.values():
        for other in ids[1:]:
            union(ids[0], other)
    groups = {}
    for pid in by_id:
        groups.setdefault(find(pid), []).append(by_id[pid])
    out = {}
    for rows in groups.values():
        rows.sort(key=lambda r: (int(r.get("created_at") or 0), r["player_id"]))
        # Keep a person_id a row already has, if its group agrees on one.
        existing = {r["person_id"] for r in rows if r.get("person_id")}
        person = existing.pop() if len(existing) == 1 else rows[0]["player_id"]
        for r in rows:
            out[r["player_id"]] = person
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    args = parser.parse_args()
    import boto3

    db = boto3.Session(profile_name=args.profile, region_name=args.region).resource("dynamodb")
    players_t, families_t, people_t = (db.Table(f"site-builder-{n}") for n in ("Players", "Families", "People"))
    players, families = _scan(players_t), _scan(families_t)
    by_site = {}
    for p in players:
        by_site.setdefault(p["site_id"], ([], []))[0].append(p)
    for f in families:
        by_site.setdefault(f["site_id"], ([], []))[1].append(f)

    linked = people = 0
    now = int(time.time() * 1000)
    for site_id, (rows, fams) in sorted(by_site.items()):
        mapping = group_people(rows, fams)
        persons = {}
        for r in rows:
            persons.setdefault(mapping[r["player_id"]], []).append(r)
        for person_id, members in persons.items():
            if len(members) > 1:
                names = ", ".join(f"{_name(r) or '?'} [{r.get('team_id') or 'no team'}]" for r in members)
                print(f"{site_id}: person {person_id[:8]}… = {names}")
                for field in PERSON_FIELDS:
                    values = {str(r.get(field, "")) for r in members}
                    if len(values) > 1:
                        print(f"    differs: {field}")
            for r in members:
                if r.get("person_id", r["player_id"]) != person_id or ("person_id" not in r and len(members) > 1):
                    linked += 1
                    if args.apply:
                        players_t.update_item(Key={"site_id": site_id, "player_id": r["player_id"]},
                                              UpdateExpression="SET person_id = :p", ExpressionAttributeValues={":p": person_id})
            # The People record takes the most recently updated row's profile.
            newest = max(members, key=lambda r: int(r.get("updated_at") or r.get("created_at") or 0))
            people += 1
            if args.apply:
                people_t.put_item(Item={"site_id": site_id, "person_id": person_id,
                                        "player_ids": sorted(r["player_id"] for r in members),
                                        **{k: newest[k] for k in PERSON_FIELDS if k in newest},
                                        "updated_at": now, "updated_by": "link_people.py"})
    print(f"{'Linked' if args.apply else 'Would link'} {linked} row(s); {'wrote' if args.apply else 'would write'} {people} People record(s).")


if __name__ == "__main__":
    main()
