"""Convert every Schedule and News & Events block to a Schedule & News block.

The two older block types were merged into one (`feed`). This rewrites the
blocks in both Pages (the drafts) and PublishedPages (what live sites render
from), then asks the publish Lambda to refresh each club whose published
pages changed. Dry run by default; --apply writes.

    python3 backend/scripts/convert_feed_blocks.py            # what would change
    python3 backend/scripts/convert_feed_blocks.py --apply    # convert

Needs an AWS login (`aws sso login --profile basketball-website`). Pages keep
their `updated_at`, so nobody editing one gets a conflict; an editor that
still holds an old block converts it on its next edit anyway (feedFromOld in
frontend/src/blockTypes.js, which this mirrors).
"""

import argparse
import json

OLD_TYPES = ("schedule", "news")


def feed_props(block_type, props):
    """An older block's props as a Schedule & News block's: what it showed
    becomes `types`; News & Events had no team filter. Mirrors feedFromOld."""
    rest = {k: v for k, v in props.items() if k not in ("show", "paging")}
    show = props.get("show")
    if block_type == "news":
        types = ["news"] if show == "news" else ["events"] if show == "events" else ["events", "news"]
        return {**rest, "types": types, "layout": rest.get("layout") or "cards", "team": "", "team_filter": "off"}
    types = ["results"] if show == "results" else ["games", "results", "practices", "events"] if show == "all" else ["games", "practices", "events"]
    return {**rest, "types": types, "layout": rest.get("layout") or "table"}


def convert_blocks(blocks):
    """(new blocks, how many changed)."""
    out, changed = [], 0
    for block in blocks if isinstance(blocks, list) else []:
        if isinstance(block, dict) and block.get("type") in OLD_TYPES:
            props = block.get("props") if isinstance(block.get("props"), dict) else {}
            out.append({**block, "type": "feed", "props": feed_props(block["type"], props)})
            changed += 1
        else:
            out.append(block)
    return out, changed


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

    import boto3  # only for a real run; the tests import the conversion alone

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    dynamodb = session.resource("dynamodb")
    refresh = set()
    for name in ("Pages", "PublishedPages"):
        table = dynamodb.Table(f"{args.prefix}-{name}")
        pages = blocks = 0
        for item in scan(table):
            new, changed = convert_blocks(item.get("blocks"))
            if not changed:
                continue
            pages += 1
            blocks += changed
            print(f"{name}: {item['site_id']} / {item.get('title') or item['page_id']}: {changed} block(s)")
            if name == "PublishedPages":
                refresh.add(item["site_id"])
            if args.apply:
                table.update_item(
                    Key={"site_id": item["site_id"], "page_id": item["page_id"]},
                    UpdateExpression="SET blocks = :b",
                    ExpressionAttributeValues={":b": new},
                )
        print(f"{name}: {blocks} block(s) on {pages} page(s){'' if args.apply else ' would change'}")

    # Re-render the live sites from their converted published pages.
    if args.apply and refresh:
        lam = session.client("lambda")
        for site_id in sorted(refresh):
            lam.invoke(FunctionName=f"{args.prefix}-publish", InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
        print(f"Refresh started for {len(refresh)} club(s).")
    elif refresh:
        print(f"Would refresh {len(refresh)} club(s).")


if __name__ == "__main__":
    main()
