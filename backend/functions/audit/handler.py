import base64

from boto3.dynamodb.conditions import Key

import common
from common import db


# The audit log, newest first, for admins only (Activity screen). Rows are
# written by common.audited in every Lambda that changes data; this one only
# reads. Paged: 100 a page, `?before=<cursor>` for the next.
PAGE = 100


def handler(event, context):
    email = common.caller_email(event)
    if not email:
        return common.json_response(401, {"error": "unauthorized"})
    site_id = (event.get("pathParameters") or {}).get("site_id")
    member = common.staff_member(site_id, email) if site_id else None
    if member is None:
        return common.json_response(404, {"error": "not found"})
    if "admin" not in common.staff_roles(member):
        return common.json_response(403, {"error": "Only Admins see the activity log."})
    query = {"KeyConditionExpression": Key("site_id").eq(site_id), "ScanIndexForward": False, "Limit": PAGE}
    cursor = (event.get("queryStringParameters") or {}).get("before")
    if cursor:
        try:
            query["ExclusiveStartKey"] = {"site_id": site_id, "log_id": base64.urlsafe_b64decode(cursor.encode()).decode()}
        except (ValueError, UnicodeDecodeError):
            return common.json_response(400, {"error": "Bad page."})
    page = db.audit.query(**query)
    rows = [{k: v for k, v in r.items() if k != "site_id"} for r in page.get("Items", [])]
    last = page.get("LastEvaluatedKey")
    return common.json_response(200, {"entries": rows,
                               "next": base64.urlsafe_b64encode(last["log_id"].encode()).decode() if last else None})
