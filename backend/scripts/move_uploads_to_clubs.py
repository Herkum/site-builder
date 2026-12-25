"""Move public uploads from the uploader's folder (uploads/<Cognito sub>/)
to the club's, by what they're used for (uploads/<site_id>/<category>/), as
the uploads Lambda now stores them.

For each club: find every upload URL in its data (Club Info, pages, published
snapshots, teams, staff, news, players, sponsors, albums), copy each file and
the files made from it (album preview, converted MP4, stills) to the club's
folder, catalog them in Uploads, and rewrite the URLs in those rows. A file
used by two clubs is copied to each. Old files are NOT deleted: pages
already published keep working until the club's next refresh or Publish
redraws them with the new URLs. Safe to run again.

    python3 backend/scripts/move_uploads_to_clubs.py            # dry run
    python3 backend/scripts/move_uploads_to_clubs.py --apply    # copy and rewrite

Run it when nobody is editing (an editor open during the run may save the
old URLs back; they still work). Needs `aws sso login --profile basketball-website`.
"""

import argparse
import re
import time

# uploads/<folder>/<uuid> (the rest: .ext, .preview.jpg, -web.mp4, -still.N.jpg)
UPLOAD = re.compile(r"uploads/([A-Za-z0-9-]+)/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})")
TABLES = ("Pages", "PublishedPages", "Teams", "Staff", "News", "Players", "Sponsors", "Albums")
# A file's category is where it's used, the first that applies (the
# uploads Lambda's CATEGORIES): Website Style counts as the Web Builder.
CATEGORY_ORDER = (("Albums", "albums"), ("News", "news"), ("Teams", "teams"), ("Staff", "staff"), ("Players", "players"),
                  ("Sponsors", "sponsors"), ("info", "info"), ("theme", "pages"), ("Pages", "pages"), ("PublishedPages", "pages"))


def moves(site_id, places):
    """{old prefix: new prefix} for every upload not yet in the club's
    folder, e.g. uploads/<sub>/<uuid> -> uploads/<site_id>/teams/<uuid>.
    `places`: {place name (CATEGORY_ORDER): rows}."""
    found = {}

    def walk(value, category):
        if isinstance(value, str):
            for folder, name in UPLOAD.findall(value):
                if folder != site_id:
                    found.setdefault(f"uploads/{folder}/{name}", f"uploads/{site_id}/{category}/{name}")
        elif isinstance(value, dict):
            for v in value.values():
                walk(v, category)
        elif isinstance(value, list):
            for v in value:
                walk(v, category)

    for place, category in CATEGORY_ORDER:
        walk(places.get(place), category)
    walk(places, "other")
    return found


def rewrite(value, mapping):
    """`value` with every old prefix replaced (strings anywhere inside)."""
    if isinstance(value, str):
        return UPLOAD.sub(lambda m: mapping.get(m.group(0), m.group(0)), value)
    if isinstance(value, dict):
        return {k: rewrite(v, mapping) for k, v in value.items()}
    if isinstance(value, list):
        return [rewrite(v, mapping) for v in value]
    return value


def _scan(table):
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="copy files and rewrite rows (default: dry run)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    parser.add_argument("--bucket", help="the sites bucket (default: site-builder-sites-<account>)")
    args = parser.parse_args()

    import boto3

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    dynamodb, s3 = session.resource("dynamodb"), session.client("s3")
    bucket = args.bucket or f"{args.prefix}-sites-{session.client('sts').get_caller_identity()['Account']}"
    sites = dynamodb.Table(f"{args.prefix}-Sites")
    uploads = dynamodb.Table(f"{args.prefix}-Uploads")
    tables = {name: dynamodb.Table(f"{args.prefix}-{name}") for name in TABLES}
    rows_by_table = {name: _scan(table) for name, table in tables.items()}
    copied = rewritten = 0
    for site in _scan(sites):
        site_id = site["site_id"]
        own = {name: [r for r in rows if str(r.get("site_id", "")).split("#")[0] == site_id] for name, rows in rows_by_table.items()}
        rest = {k: v for k, v in site.items() if k not in ("info", "theme", "published_site")}
        mapping = moves(site_id, {**own, "info": [site.get("info"), rest], "theme": [site.get("theme"), site.get("published_site")]})
        if not mapping:
            continue
        print(f"{site.get('name') or site_id}: {len(mapping)} upload(s) to move")
        for old, new in sorted(mapping.items()):
            listing = s3.list_objects_v2(Bucket=bucket, Prefix=old).get("Contents", [])
            if not listing:
                print(f"  missing {old}* (left as is in the rows)")
            for obj in listing:
                target = new + obj["Key"][len(old):]
                print(f"  {'copy' if args.apply else 'would copy'} {obj['Key']} -> {target}")
                if args.apply:
                    s3.copy_object(Bucket=bucket, Key=target, CopySource={"Bucket": bucket, "Key": obj["Key"]},
                                   MetadataDirective="COPY")
                    uploads.put_item(Item={"site_id": site_id, "upload_key": target, "uploader": "",
                                           "uploader_sub": old.split("/")[1], "created_at": int(time.time() * 1000),
                                           "moved_from": obj["Key"]})
                copied += 1
        for name, table in [("Sites", sites), *tables.items()]:
            for row in [site] if name == "Sites" else own[name]:
                new_row = rewrite(row, mapping)
                if new_row != row:
                    rewritten += 1
                    print(f"  {'rewrite' if args.apply else 'would rewrite'} {name} row")
                    if args.apply:
                        table.put_item(Item=new_row)
    done = "done" if args.apply else "dry run; --apply to copy and rewrite"
    print(f"{copied} file(s) copied, {rewritten} row(s) rewritten ({done}). Old files are kept; "
          "published pages pick up the new URLs at the next refresh or Publish.")


if __name__ == "__main__":
    main()
