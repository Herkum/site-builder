"""Give clubs without sponsor level details the sample ones
(SAMPLE_SPONSOR_LEVELS) for the levels they have by those names; a club that
never saved levels gets the default names too. Clubs with any level details
are left alone. Published clubs are refreshed.

    python3 backend/scripts/sample_sponsor_levels.py            # dry run
    python3 backend/scripts/sample_sponsor_levels.py --apply    # write

Needs `aws sso login --profile basketball-website`.
"""

import argparse
import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from common import DEFAULT_SPONSOR_TIERS  # noqa: E402

# Sample data for a club to edit or replace; passes the sponsors Lambda's
# _clean_level (no dates: always offered). New clubs start without details.
SAMPLE_SPONSOR_LEVELS = [
    {
        "name": "Banner",
        "price_cents": 100000,
        "description": "Your banner hangs in our gym all season, and your logo leads the sponsor list on our website.",
        "benefits": [
            "Banner in the gym all season",
            "Large logo at the top of our sponsor list",
            "Your message on our website (up to 500 characters)",
            "2 sponsored events on our schedule",
            "Thank-you shout-outs at home games",
        ],
        "event_limit": 2,
        "message_limit": 500,
    },
    {
        "name": "Court",
        "price_cents": 50000,
        "description": "Your logo on our website, seen by the families who follow our teams all season.",
        "benefits": [
            "Logo on our sponsor list",
            "Your message on our website (up to 300 characters)",
            "1 sponsored event on our schedule",
            "A shout-out at a home game",
        ],
        "event_limit": 1,
        "message_limit": 300,
    },
    {
        "name": "Friend of the Program",
        "price_cents": 15000,
        "description": "For families and local businesses who want to help. Every gift keeps fees down for our players.",
        "benefits": ["Your name on our sponsor list", "A thank-you certificate"],
        "event_limit": 0,
        "message_limit": 0,
    },
]


def sample_levels(site):
    """(sponsor_tiers, sponsor_levels) to write, or None to leave the club."""
    if site.get("sponsor_levels"):
        return None
    tiers = site.get("sponsor_tiers") if isinstance(site.get("sponsor_tiers"), list) else list(DEFAULT_SPONSOR_TIERS)
    samples = {lv["name"]: lv for lv in SAMPLE_SPONSOR_LEVELS}
    levels = [copy.deepcopy(samples[t]) for t in tiers if t in samples]
    return (tiers, levels) if levels else None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    args = parser.parse_args()

    import boto3

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    table = session.resource("dynamodb").Table(f"{args.prefix}-Sites")
    kwargs, refresh, changed = {}, [], 0
    while True:
        page = table.scan(**kwargs)
        for site in page.get("Items", []):
            new = sample_levels(site)
            if not new:
                continue
            tiers, levels = new
            changed += 1
            print(f"{site['site_id']} {site.get('name')}: {', '.join(lv['name'] for lv in levels)}")
            if args.apply:
                table.update_item(
                    Key={"site_id": site["site_id"]},
                    UpdateExpression="SET sponsor_tiers = :t, sponsor_levels = :l",
                    ConditionExpression="attribute_not_exists(sponsor_levels) OR size(sponsor_levels) = :zero",
                    ExpressionAttributeValues={":t": tiers, ":l": levels, ":zero": 0},
                )
            if site.get("published_at"):
                refresh.append(site["site_id"])
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    print(f"{changed} club(s){'' if args.apply else ' would change'}")
    if args.apply and refresh:
        lam = session.client("lambda")
        for site_id in refresh:
            lam.invoke(FunctionName=f"{args.prefix}-publish", InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
        print(f"Refresh started for {len(refresh)} club(s).")


if __name__ == "__main__":
    main()
