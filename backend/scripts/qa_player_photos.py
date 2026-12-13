"""QA: give players a generic photo, so Roster cards and the Players grid
can be tested with pictures.

Uploads scripts/qa/player-generic.jpg (a plain silhouette, 960 x 1200; Roster
cards show it cropped square) to the sites bucket once, then sets it as the
photo of players who have none. Only the `photo` field changes; a player's
real photo is never replaced unless you pass --overwrite. Afterwards each
changed club's site is asked to republish (as saving in the editor does).

Shows what it would do unless you pass --apply. Uses the AWS profile
Terraform deploys with (infra/variables.tf aws_profile: basketball-website);
pass --profile to use another. Needs boto3:

    python3 -m venv .venv && .venv/bin/pip install boto3
    .venv/bin/python backend/scripts/qa_player_photos.py ...

    python3 backend/scripts/qa_player_photos.py --site-id <id>             # preview one club
    python3 backend/scripts/qa_player_photos.py --site-id <id> --apply     # do it
    python3 backend/scripts/qa_player_photos.py --all-sites --apply        # every club
    python3 backend/scripts/qa_player_photos.py --site-id <id> --remove --apply   # undo
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import BotoCoreError, ClientError

ROOT = Path(__file__).resolve().parents[2]
IMAGE = Path(__file__).resolve().parent / "qa" / "player-generic.jpg"
S3_KEY = "uploads/qa/player-generic.jpg"
# As the uploads Lambda stores images: the key never changes content.
CACHE_CONTROL = "public, max-age=31536000, immutable"


def sites_origin(args):
    if args.sites_origin:
        return args.sites_origin.rstrip("/")
    try:
        out = subprocess.run(["terraform", f"-chdir={ROOT / 'infra'}", "output", "-raw", "sites_url"],
                             capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError) as e:
        sys.exit(f"Couldn't read the sites URL from Terraform ({e}); pass --sites-origin https://....cloudfront.net")
    return out.stdout.strip().rstrip("/")


def players(table, args):
    kwargs = {} if args.all_sites else {"KeyConditionExpression": Key("site_id").eq(args.site_id)}
    read = table.scan if args.all_sites else table.query
    while True:
        page = read(**kwargs)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--site-id", help="the club whose players get the photo")
    which.add_argument("--all-sites", action="store_true", help="every club's players")
    parser.add_argument("--overwrite", action="store_true", help="also replace photos players already have")
    parser.add_argument("--remove", action="store_true", help="undo: clear the photo of players who have the generic one")
    parser.add_argument("--apply", action="store_true", help="make the changes (otherwise only shows them)")
    parser.add_argument("--profile", default="basketball-website", help="AWS profile (default: Terraform's, basketball-website)")
    parser.add_argument("--project", default="site-builder", help="Terraform project_name (default: site-builder)")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--sites-origin", help="published sites URL (default: terraform output sites_url)")
    args = parser.parse_args()

    try:
        session = boto3.Session(profile_name=args.profile, region_name=args.region)
        account = session.client("sts").get_caller_identity()["Account"]
    except (BotoCoreError, ClientError) as e:
        sys.exit(f"Couldn't sign in with AWS profile '{args.profile}': {e}\n"
                 f"For an SSO profile, run: aws sso login --profile {args.profile}")
    print(f"AWS account {account} (profile {args.profile}, {args.region})")
    bucket = f"{args.project}-sites-{account}"
    table = session.resource("dynamodb").Table(f"{args.project}-Players")
    try:
        table.load()
    except ClientError as e:
        if e.response["Error"]["Code"] != "ResourceNotFoundException":
            raise
        sys.exit(f"No table {table.name} in account {account} ({args.region}): "
                 "is this the account Site Builder is deployed to? Try --profile.")
    url = f"{sites_origin(args)}/{S3_KEY}"

    changes = []
    for p in players(table, args):
        photo = p.get("photo") or ""
        if args.remove:
            if photo == url:
                changes.append(p)
        elif not photo or (args.overwrite and photo != url):
            changes.append(p)

    action = "Clear the generic photo from" if args.remove else "Set the generic photo on"
    print(f"{action} {len(changes)} player(s) ({'all clubs' if args.all_sites else 'site ' + args.site_id}).")
    for p in changes:
        name = f"{p.get('first_name', '')} {p.get('last_name', '')}".strip() or p["player_id"]
        print(f"  {p['site_id']}  {name}" + (f"  (replaces {p['photo']})" if p.get("photo") and not args.remove else ""))
    if not args.apply:
        print("Nothing changed: run again with --apply to do it.")
        return

    if not args.remove:
        session.client("s3").upload_file(str(IMAGE), bucket, S3_KEY,
                                         ExtraArgs={"ContentType": "image/jpeg", "CacheControl": CACHE_CONTROL})
        print(f"Uploaded {url}")
    for p in changes:
        if args.remove:
            table.update_item(Key={"site_id": p["site_id"], "player_id": p["player_id"]},
                              UpdateExpression="SET photo = :empty", ConditionExpression="photo = :generic",
                              ExpressionAttributeValues={":empty": "", ":generic": url})
        else:
            table.update_item(Key={"site_id": p["site_id"], "player_id": p["player_id"]},
                              UpdateExpression="SET photo = :generic", ConditionExpression="attribute_exists(player_id)",
                              ExpressionAttributeValues={":generic": url})

    # Bring each changed club's live site up to date (it republishes only if
    # what it shows changed), as the editor does after a save.
    lam = session.client("lambda")
    for site_id in sorted({p["site_id"] for p in changes}):
        lam.invoke(FunctionName=f"{args.project}-publish", InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    print(f"Done: {len(changes)} player(s) updated; asked {len({p['site_id'] for p in changes})} site(s) to refresh.")


if __name__ == "__main__":
    main()
