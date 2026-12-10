import json
import os
import re
import uuid
from datetime import datetime
from decimal import Decimal

import boto3

dynamodb = boto3.resource("dynamodb")
sites_table = dynamodb.Table(os.environ["SITES_TABLE_NAME"])
staff_table = dynamodb.Table(os.environ["STAFF_TABLE_NAME"])
teams_table = dynamodb.Table(os.environ["TEAMS_TABLE_NAME"])
schedule_table = dynamodb.Table(os.environ["SCHEDULE_TABLE_NAME"])
lambda_client = boto3.client("lambda", region_name=os.environ["AWS_REGION"])
PUBLISH_FUNCTION = os.environ["PUBLISH_FUNCTION_NAME"]

# Modelled on basketball-website's Schedule: one row per game, practice, or
# other event, always for one team. Location is free text plus an optional
# address for a map link (no Locations table yet).
KINDS = ("game", "practice", "event")
HOME_AWAY = ("home", "away", "neutral")
TEXT_LIMITS = {"title": 100, "time": 40, "opponent": 100, "location": 150, "address": 200, "notes": 500}
SCORE_RE = re.compile(r"[0-9]{1,3}")


class DecimalEncoder(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def _caller_email(event):
    # Club access is granted by email (see the Staff table), so only a
    # verified email counts. HTTP API passes JWT claims as strings.
    claims = ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims", {})
    email = (claims.get("email") or "").strip().lower()
    if not email or str(claims.get("email_verified")).lower() != "true":
        return None
    return email


def _body(event):
    return json.loads(event.get("body") or "{}", parse_float=Decimal)


def _valid_date(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (TypeError, ValueError):
        return False


def _apply_fields(game, body):
    """Copies editable fields from body onto game; returns an error or None.
    team_id is checked by the handler, which knows who may use which team."""
    if "kind" in body:
        if body.get("kind") not in KINDS:
            return "Choose game, practice, or event."
        game["kind"] = body["kind"]
    if "home_away" in body:
        if body.get("home_away") not in HOME_AWAY:
            return "Choose home, away, or neutral."
        game["home_away"] = body["home_away"]
    if "date" in body:
        if not _valid_date(body.get("date")):
            return "Choose a date."
        game["date"] = body["date"]
    for field, limit in TEXT_LIMITS.items():
        if field in body:
            game[field] = str(body.get(field) or "").strip()[:limit]
    for field in ("our_score", "opponent_score"):
        if field in body:
            value = str(body.get(field) if body.get(field) is not None else "").strip()
            if value and not SCORE_RE.fullmatch(value):
                return "Scores must be whole numbers."
            game[field] = value
    if not game.get("date"):
        return "Choose a date."
    if game.get("kind") == "game" and not game.get("opponent"):
        return "Who is the game against?"
    if game.get("kind") == "event" and not game.get("title"):
        return "Give the event a name."
    return None


def _refresh_site(site_id):
    """Asks the publish Lambda to bring the club's live site up to date. It
    runs async and republishes only if what the site shows has changed, so
    calling it after every save is cheap. A failure must not fail the save:
    the nightly check catches up."""
    try:
        lambda_client.invoke(FunctionName=PUBLISH_FUNCTION, InvocationType="Event", Payload=json.dumps({"site_id": site_id}))
    except Exception as e:  # noqa: BLE001
        print(f"refresh request failed for {site_id}: {e!r}")


def handler(event, context):
    email = _caller_email(event)
    if not email:
        return _response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, game_id = params.get("site_id"), params.get("game_id")

    member = staff_table.get_item(Key={"site_id": site_id, "email": email}).get("Item") if site_id else None
    if member is None or not sites_table.get_item(Key={"site_id": site_id}).get("Item"):
        return _response(404, {"error": "not found"})
    is_admin = member["role"] == "admin"

    def may_use(team_id):
        """Admins schedule any team; coaches only the teams they coach."""
        team = teams_table.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id else None
        return team is not None and (is_admin or email in (team.get("coach_emails") or []))

    if method == "POST" and not game_id:
        body = _body(event)
        if not may_use(body.get("team_id")):
            return _response(400 if is_admin else 403, {"error": "Choose one of your teams."})
        game = {
            "site_id": site_id,
            "game_id": str(uuid.uuid4()),
            "team_id": body["team_id"],
            "kind": "game",
            "home_away": "home",
            "our_score": "",
            "opponent_score": "",
            **{field: "" for field in TEXT_LIMITS},
        }
        error = _apply_fields(game, body)
        if error:
            return _response(400, {"error": error})
        schedule_table.put_item(Item=game)
        _refresh_site(site_id)
        return _response(201, game)

    game = schedule_table.get_item(Key={"site_id": site_id, "game_id": game_id}).get("Item") if game_id else None
    if game is None:
        return _response(404, {"error": "not found"})
    if not may_use(game.get("team_id")) and not is_admin:
        return _response(403, {"error": "You can only change your own teams' schedules."})

    if method == "PUT":
        body = _body(event)
        if "team_id" in body and body["team_id"] != game.get("team_id"):
            if not may_use(body.get("team_id")):
                return _response(400 if is_admin else 403, {"error": "Choose one of your teams."})
            game["team_id"] = body["team_id"]
        error = _apply_fields(game, body)
        if error:
            return _response(400, {"error": error})
        schedule_table.put_item(Item=game)
        _refresh_site(site_id)
        return _response(200, game)

    if method == "DELETE":
        schedule_table.delete_item(Key={"site_id": site_id, "game_id": game_id})
        _refresh_site(site_id)
        return _response(204, {})

    return _response(400, {"error": "unsupported request"})
