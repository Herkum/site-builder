# COPY of backend/functions/audit/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import base64

from boto3.dynamodb.conditions import Key

import common
from common import db

api = common.Api(__name__)

# The audit log, newest first, for admins only (Activity screen). Rows are
# written by common.Api in every Lambda that changes data; this one only
# reads. Paged: 100 a page, `?before=<cursor>` for the next.
PAGE = 100


@api.route("GET /sites/{site_id}/audit", who=common.staff(error="Only Admins see the activity log."))
def entries(req):
    query = {"KeyConditionExpression": Key("site_id").eq(req.site_id), "ScanIndexForward": False, "Limit": PAGE}
    cursor = req.query.get("before")
    if cursor:
        try:
            query["ExclusiveStartKey"] = {"site_id": req.site_id, "log_id": base64.urlsafe_b64decode(cursor.encode()).decode()}
        except (ValueError, UnicodeDecodeError):
            raise common.Bad("Bad page.") from None
    page = db.audit.query(**query)
    rows = [{k: v for k, v in r.items() if k != "site_id"} for r in page.get("Items", [])]
    last = page.get("LastEvaluatedKey")
    return 200, {"entries": rows, "next": base64.urlsafe_b64encode(last["log_id"].encode()).decode() if last else None}


handler = api
