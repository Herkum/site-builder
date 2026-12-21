"""Move players' `guardians` lists into Families (the Parents section).

Guardians listed on the same player, or sharing an email, become one family:
its parent is the one with an email listed first on the most players (else
the first of them), the rest are contacts (notified; those with an email may sign in, as they could before).
The players they were listed on become the family's children (`player_ids`:
the player rows, one per team). Then the
players lose `guardians` and the Family index swaps their old `parent` rows
for the families' `family` rows. Clubs that already have families are
skipped.

    python3 backend/scripts/migrate_guardians_to_families.py            # dry run
    python3 backend/scripts/migrate_guardians_to_families.py --apply    # migrate

Needs `aws sso login --profile basketball-website`, and the families
deploy first (the Families table).
"""

import argparse
import time
import uuid

MAX_CONTACTS = 6
MAX_PLAYERS = 20
PERSON = ("name", "relationship", "email", "phone")


def _lower(value):
    return str(value or "").strip().lower()


def build_families(site_id, players, now=0, new_id=lambda: str(uuid.uuid4())):
    """(families, warnings) for one club's players. Pure, for the tests."""
    players = sorted(players, key=lambda p: (_lower(p.get("last_name")), _lower(p.get("first_name")), p["player_id"]))
    parent_of = {}

    def find(node):
        while parent_of[node] != node:
            parent_of[node] = parent_of[parent_of[node]]
            node = parent_of[node]
        return node

    people, order, seen_on, listed_first = {}, [], {}, {}
    for p in players:
        nodes = []
        for i, g in enumerate(p.get("guardians") or []):
            if not isinstance(g, dict):
                continue
            person = {k: str(g.get(k) or "").strip() for k in PERSON}
            if not any(person.values()):
                continue
            node = _lower(person["email"]) or f"{p['player_id']}#{i}"
            if node not in parent_of:
                parent_of[node] = node
                people[node] = person
                order.append(node)
            if not nodes:
                listed_first[node] = listed_first.get(node, 0) + 1
            nodes.append(node)
            seen_on.setdefault(node, []).append(p)
        for other in nodes[1:]:
            parent_of[find(other)] = find(nodes[0])

    groups = {}
    for node in order:
        groups.setdefault(find(node), []).append(node)

    families, warnings = [], []
    for nodes in groups.values():
        emailed = [n for n in nodes if people[n]["email"]] or nodes
        head = max(emailed, key=lambda n: listed_first.get(n, 0))  # first of the most-listed
        contacts = [dict(people[n], notify=True, can_sign_in=bool(people[n]["email"])) for n in nodes if n != head]
        player_ids = sorted({p["player_id"] for n in nodes for p in seen_on[n]})
        name = people[head]["name"] or people[head]["email"]
        if len(contacts) > MAX_CONTACTS:
            warnings.append(f"{site_id}: {name}: {len(contacts)} contacts, keeping {MAX_CONTACTS}")
        if len(player_ids) > MAX_PLAYERS:
            warnings.append(f"{site_id}: {name}: {len(player_ids)} players, keeping {MAX_PLAYERS}")
        families.append({
            "site_id": site_id,
            "family_id": new_id(),
            "parent": dict(people[head]),
            "contacts": contacts[:MAX_CONTACTS],
            "player_ids": player_ids[:MAX_PLAYERS],
            "sign_in": "on",
            "access_until": "",
            "created_at": now,
            "created_by": "migration",
            "updated_at": now,
            "updated_by": "migration",
            "family_revision": uuid.uuid4().hex,
        })
    return families, warnings


def sign_in_emails(family):
    emails = {_lower(family["parent"].get("email"))}
    emails |= {_lower(c.get("email")) for c in family["contacts"] if c.get("can_sign_in")}
    return sorted(emails - {""})


def query_all(table, **kwargs):
    items = []
    while True:
        page = table.query(**kwargs)
        items.extend(page.get("Items", []))
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def has_families(table, condition, apply):
    """Whether the club already has families. A dry run before the deploy
    (no Families table yet) counts as none."""
    try:
        return bool(table.query(KeyConditionExpression=condition, Limit=1).get("Items"))
    except Exception as e:  # noqa: BLE001
        if apply or "ResourceNotFoundException" not in str(e):
            raise
        return False


def scan(table):
    kwargs = {}
    while True:
        page = table.scan(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    args = parser.parse_args()

    import boto3  # only for a real run; the tests import build_families alone
    from boto3.dynamodb.conditions import Key

    dynamodb = boto3.Session(profile_name=args.profile, region_name=args.region).resource("dynamodb")
    sites = dynamodb.Table(f"{args.prefix}-Sites")
    players_table = dynamodb.Table(f"{args.prefix}-Players")
    families_table = dynamodb.Table(f"{args.prefix}-Families")
    index = dynamodb.Table(f"{args.prefix}-Family")
    now = int(time.time() * 1000)
    totals = {"clubs": 0, "families": 0, "contacts": 0, "children": 0, "players": 0}
    for site in scan(sites):
        site_id = site["site_id"]
        players = query_all(players_table, KeyConditionExpression=Key("site_id").eq(site_id))
        listed = [p for p in players if p.get("guardians")]
        if not listed:
            continue
        if has_families(families_table, Key("site_id").eq(site_id), args.apply):
            print(f"{site.get('name') or site_id}: already has families, skipped ({len(listed)} player(s) still list guardians)")
            continue
        families, warnings = build_families(site_id, players, now)
        for w in warnings:
            print("WARNING", w)
        contacts = sum(len(f["contacts"]) for f in families)
        children = sum(len(f["player_ids"]) for f in families)
        print(f"{site.get('name') or site_id}: {len(families)} families, {contacts} contacts, {children} players "
              f"from {len(listed)} player(s)")
        totals["clubs"] += 1
        totals["families"] += len(families)
        totals["contacts"] += contacts
        totals["children"] += children
        totals["players"] += len(listed)
        if not args.apply:
            continue
        for f in families:
            families_table.put_item(Item=f, ConditionExpression="attribute_not_exists(family_id)")
            for email in sign_in_emails(f):
                index.put_item(Item={"email": email, "link": f"{site_id}#family#{f['family_id']}", "site_id": site_id,
                                     "kind": "family", "ref_id": f["family_id"]})
        for p in listed:
            players_table.update_item(Key={"site_id": site_id, "player_id": p["player_id"]}, UpdateExpression="REMOVE guardians")
        old = query_all(index, IndexName="by_site", KeyConditionExpression=Key("site_id").eq(site_id))
        for link in old:
            if link.get("kind") == "parent":
                index.delete_item(Key={"email": link["email"], "link": link["link"]})
    verb = "migrated" if args.apply else "would migrate"
    print(f"{verb}: {totals['clubs']} club(s), {totals['families']} families, {totals['contacts']} contacts, "
          f"{totals['children']} players, from {totals['players']} player(s)")


if __name__ == "__main__":
    main()
