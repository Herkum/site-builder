# COPY of backend/functions/seasons/handler.py (team-manager/architecture.md): the Lambda is
# packed from this copy; change both until step 6 deletes the original (tests/test_drift.py).
import uuid
from datetime import datetime, timedelta, timezone

from boto3.dynamodb.conditions import Key

import common
from common import db

api = common.Api(__name__)

DATE_FIELDS = ("start_date", "end_date", "registration_opens", "registration_closes")


def _earliest_today():
    """Today in UTC-12, so a date that's still tomorrow for any club passes
    even after UTC moved on."""
    return (datetime.now(timezone.utc) - timedelta(hours=12)).date().isoformat()


def _check_future(season):
    """New seasons start and end after today, and registration can't open or
    close in the past. Create only, so running seasons can be corrected."""
    today = _earliest_today()
    # ISO dates compare correctly as strings.
    if season["start_date"] <= today:
        raise common.Bad("A new season has to start in the future.")
    if season["end_date"] <= today:
        raise common.Bad("A new season has to end in the future.")
    for field, label in (("registration_opens", "open"), ("registration_closes", "close")):
        if season.get(field) and season[field] < today:
            raise common.Bad(f"Registration can't {label} in the past.")


def _apply_fields(season, body):
    """Copies editable fields from body onto season, or raises Bad."""
    if "name" in body:
        season["name"] = str(body.get("name") or "").strip()[:100]
    for field in DATE_FIELDS:
        if field in body:
            value = body.get(field) or ""
            if value and not common.valid_date(value):
                raise common.Bad("Dates must be YYYY-MM-DD.")
            season[field] = value
    if not season.get("name"):
        raise common.Bad("Give the season a name.")
    if not season.get("start_date") or not season.get("end_date"):
        raise common.Bad("A season needs a start and end date.")
    # ISO dates compare correctly as strings.
    if season["end_date"] < season["start_date"]:
        raise common.Bad("The season ends before it starts.")
    opens, closes = season.get("registration_opens"), season.get("registration_closes")
    if opens and closes and closes < opens:
        raise common.Bad("Registration closes before it opens.")


# Admins and Club Managers; not Accounting.
@api.route("POST /sites/{site_id}/seasons", who=())
def create(req):
    season = {"site_id": req.site_id, "season_id": str(uuid.uuid4())}
    _apply_fields(season, req.body)
    _check_future(season)
    db.seasons.put_item(Item=season)
    return 201, season


@api.route("PUT /sites/{site_id}/seasons/{season_id}", who=())
def update(req):
    season = req.get_or_404(db.seasons, season_id=req.params.get("season_id"))
    _apply_fields(season, req.body)
    db.seasons.put_item(Item=season)
    return 200, season


@api.route("DELETE /sites/{site_id}/seasons/{season_id}", who=())
def delete(req):
    season = req.get_or_404(db.seasons, season_id=req.params.get("season_id"))
    teams = db.teams.query(KeyConditionExpression=Key("site_id").eq(req.site_id)).get("Items", [])
    in_use = [t["name"] for t in teams if t.get("season_id") == season["season_id"]]
    if in_use:
        raise common.Bad(f"Move or delete this season's teams first ({', '.join(in_use)}).")
    db.seasons.delete_item(Key={"site_id": req.site_id, "season_id": season["season_id"]})
    return 204, {}


handler = api
