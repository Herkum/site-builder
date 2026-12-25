import base64
import os

import boto3
from boto3.dynamodb.conditions import Key

from common import caller_email, json_response, staff_member, staff_roles

dynamodb = boto3.resource("dynamodb")
audit_table = dynamodb.Table(os.environ["AUDIT_TABLE_NAME"])

# The audit log, newest first, for admins only (Activity screen). Rows are
# written by common.audited in every Lambda that changes data; this one only
# reads. Paged: 100 a page, `?before=<cursor>` for the next.
PAGE = 100


def handler(event, context):
    email = caller_email(event)
    if not email:
        return json_response(401, {"error": "unauthorized"})
    site_id = (event.get("pathParameters") or {}).get("site_id")
    member = staff_member(site_id, email) if site_id else None
    if member is None:
        return json_response(404, {"error": "not found"})
    if "admin" not in staff_roles(member):
        return json_response(403, {"error": "Only club admins see the activity log."})
    query = {"KeyConditionExpression": Key("site_id").eq(site_id), "ScanIndexForward": False, "Limit": PAGE}
    cursor = (event.get("queryStringParameters") or {}).get("before")
    if cursor:
        try:
            query["ExclusiveStartKey"] = {"site_id": site_id, "log_id": base64.urlsafe_b64decode(cursor.encode()).decode()}
        except (ValueError, UnicodeDecodeError):
            return json_response(400, {"error": "Bad page."})
    page = audit_table.query(**query)
    rows = [{k: v for k, v in r.items() if k != "site_id"} for r in page.get("Items", [])]
    last = page.get("LastEvaluatedKey")
    return json_response(200, {"entries": rows,
                               "next": base64.urlsafe_b64encode(last["log_id"].encode()).decode() if last else None})
