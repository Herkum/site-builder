"""Delete public uploads no club uses any more.

Every public image and video lives at uploads/<site_id>/<category>/<uuid>.<ext>
(plus files made from it: <uuid>.preview.jpg, <uuid>-web.mp4,
<uuid>-still.N.jpg). A file is **unused** when its <uuid> appears in none of
its club's data: Club Info, Website Style (draft and published), pages and
published snapshots, teams, staff, news, players, people, sponsors, albums,
schedule. Files newer than --grace-days (default 7) are kept: an editor may
have uploaded one and not saved yet. Folders of clubs that no longer exist
and the old uploads/<Cognito sub>/ folders are only reported.

    python3 backend/scripts/cleanup_uploads.py            # dry run: lists what would go
    python3 backend/scripts/cleanup_uploads.py --apply    # deletes them and their Uploads rows

The sites bucket isn't versioned: --apply can't be undone. Needs
`aws sso login --profile basketball-website`.
"""

import argparse
import re
import time

UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
CLUB_FILE = re.compile(rf"uploads/([A-Za-z0-9-]+)/(?:[a-z]+/)?({UUID})")
FILE_UUID = re.compile(rf"/({UUID})[^/]*$")
# Every table whose rows may hold an upload URL (not Uploads: the catalog
# itself is no use).
TABLES = ("Pages", "PublishedPages", "Teams", "Staff", "News", "Players", "People", "Sponsors", "Albums", "Schedule")


def used_ids(site_id, rows):
    """The upload uuids of this club named anywhere in `rows`."""
    found = set()

    def walk(value):
        if isinstance(value, str):
            found.update(name for folder, name in CLUB_FILE.findall(value) if folder == site_id)
        elif isinstance(value, dict):
            for v in value.values():
                walk(v)
        elif isinstance(value, list):
            for v in value:
                walk(v)

    walk(rows)
    return found


def unused(objects, used, now_ms, grace_days):
    """Keys of `objects` ({Key, LastModified ms}) whose uuid isn't used and
    that are older than the grace period."""
    cutoff = now_ms - grace_days * 86400 * 1000
    out = []
    for obj in objects:
        match = FILE_UUID.search(obj["Key"])
        if match and match.group(1) not in used and obj["LastModified"] < cutoff:
            out.append(obj["Key"])
    return out


def _scan(table):
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items += page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _objects(s3, bucket, prefix):
    out = []
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
        out += [{"Key": o["Key"], "LastModified": int(o["LastModified"].timestamp() * 1000), "Size": o["Size"]}
                for o in page.get("Contents", [])]
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="delete the unused files (default: dry run)")
    parser.add_argument("--grace-days", type=int, default=7, help="keep files newer than this (default 7)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--prefix", default="site-builder")
    parser.add_argument("--bucket", help="the sites bucket (default: site-builder-sites-<account>)")
    args = parser.parse_args()

    import boto3

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    dynamodb, s3 = session.resource("dynamodb"), session.client("s3")
    bucket = args.bucket or f"{args.prefix}-sites-{session.client('sts').get_caller_identity()['Account']}"
    uploads = dynamodb.Table(f"{args.prefix}-Uploads")
    sites = {s["site_id"]: s for s in _scan(dynamodb.Table(f"{args.prefix}-Sites"))}
    rows_by_table = {name: _scan(dynamodb.Table(f"{args.prefix}-{name}")) for name in TABLES}
    now = int(time.time() * 1000)
    total = size = 0
    for site_id, site in sorted(sites.items(), key=lambda kv: kv[1].get("name") or kv[0]):
        own = [r for rows in rows_by_table.values() for r in rows if str(r.get("site_id", "")).split("#")[0] == site_id]
        used = used_ids(site_id, [site, own])
        objects = _objects(s3, bucket, f"uploads/{site_id}/")
        doomed = unused(objects, used, now, args.grace_days)
        if not doomed:
            continue
        sizes = {o["Key"]: o["Size"] for o in objects}
        print(f"{site.get('name') or site_id}: {len(doomed)} of {len(objects)} file(s) unused")
        for key in doomed:
            print(f"  {'delete' if args.apply else 'would delete'} {key} ({sizes[key] // 1024} KB)")
            size += sizes[key]
        total += len(doomed)
        if args.apply:
            for i in range(0, len(doomed), 1000):
                s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": k} for k in doomed[i:i + 1000]], "Quiet": True})
            with uploads.batch_writer() as batch:
                for key in doomed:
                    batch.delete_item(Key={"site_id": site_id, "upload_key": key})
    # Reported only: folders of deleted clubs and the old per-person folders.
    folders = s3.list_objects_v2(Bucket=bucket, Prefix="uploads/", Delimiter="/").get("CommonPrefixes", [])
    others = [f["Prefix"] for f in folders if f["Prefix"].split("/")[1] not in sites]
    if others:
        print(f"{len(others)} folder(s) not belonging to a club (old per-person folders or deleted clubs), left as is:")
        for prefix in others:
            print(f"  {prefix}")
    done = "deleted" if args.apply else "dry run; --apply to delete"
    print(f"{total} unused file(s), {size // (1024 * 1024)} MB ({done}).")


if __name__ == "__main__":
    main()
