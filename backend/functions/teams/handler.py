import uuid
from decimal import Decimal

from boto3.dynamodb.conditions import Key

import common
from common import db


# Fields a coach may edit on a team they coach. Name, season, and who
# coaches it stay with admins.
COACH_FIELDS = {"description", "photo"}
# A Team Manager on their teams: who coaches it, its Team Parents and its
# Scorekeepers (decided 2026-12-26); never its name, season or division.
MANAGER_FIELDS = {"coach_emails", "team_parent_emails", "scorekeeper_emails"}
# Staff lists on a team, and the role each needs.
STAFF_LISTS = {"coach_emails": ("coach", "Coaches must be on the club staff with the Coach role."),
               "manager_emails": ("team_manager", "Team Managers must be on the club staff with the Team Manager role.")}


def _apply_fields(team, body, site, fields):
    """Copies the allowed fields from body onto team; returns an error or None."""
    site_id = site["site_id"]
    if "name" in fields and "name" in body:
        team["name"] = str(body.get("name") or "").strip()[:100]
    if "season_id" in fields and "season_id" in body:
        season_id = body.get("season_id") or ""
        if season_id and not db.seasons.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item"):
            return "That season doesn't exist."
        team["season_id"] = season_id
    if "division" in fields and "division" in body:
        team["division"] = str(body.get("division") or "").strip()[:60]
    if "description" in fields and "description" in body:
        team["description"] = str(body.get("description") or "")[:2000]
    if "photo" in fields and "photo" in body:
        team["photo"] = str(body.get("photo") or "")[:500]
    # Players + Coaches messaging (the messages Lambda): admins switch it on
    # per team, usually high-school teams; never 13U or younger (checked below).
    if "players_group" in fields and "players_group" in body:
        team["players_group"] = body.get("players_group") is True
    for field, (role, message) in STAFF_LISTS.items():
        if field not in fields or field not in body:
            continue
        emails = body.get(field) or []
        if not isinstance(emails, list):
            return message
        emails = sorted({str(e).strip().lower() for e in emails} - {""})
        holders = {
            m["email"]
            for m in db.staff.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
            if role in common.staff_roles(m) and not m.get("disabled")
        }
        # One already listed stays listed (a disabled one too) until removed.
        if any(e not in holders and e not in (team.get(field) or []) for e in emails):
            return message
        team[field] = emails
    # Scorekeepers aren't staff (decided 2026-12-26): any email, tagged like a
    # Team Parent; one whose access the club disabled can't be added.
    if "scorekeeper_emails" in fields and "scorekeeper_emails" in body:
        emails = body.get("scorekeeper_emails") or []
        if not isinstance(emails, list) or len(emails) > common.MAX_SCOREKEEPERS:
            return f"Up to {common.MAX_SCOREKEEPERS} scorekeepers."
        emails = sorted({str(e).strip().lower() for e in emails} - {""})
        if any(not common.EMAIL_RE.fullmatch(e) or len(e) > 254 for e in emails):
            return "Check the scorekeepers' emails."
        kept = set(team.get("scorekeeper_emails") or [])
        if any(e not in kept and common.access_blocked(site_id, e) for e in emails):
            return "That person's access to the club is disabled (Edit Access)."
        team["scorekeeper_emails"] = emails
    if "team_parent_emails" in fields and "team_parent_emails" in body:
        emails = body.get("team_parent_emails") or []
        if not isinstance(emails, list) or len(emails) > common.MAX_TEAM_PARENTS:
            return f"Up to {common.MAX_TEAM_PARENTS} team parents."
        emails = sorted({str(e).strip().lower() for e in emails} - {""})
        if any(not common.EMAIL_RE.fullmatch(e) or len(e) > 254 for e in emails):
            return "Check the team parents' emails."
        if emails:
            roster = {p["player_id"] for p in common.query_all(db.players, site_id) if p.get("team_id") == team["team_id"]}
            today = common.club_today(site)
            parents = {email for family in common.query_all(db.families, site_id)
                       if common.family_open(family, today) and roster.intersection(common.family_players(family))
                       for email in common.family_sign_in_emails(family)}
            if any(e not in parents or common.access_blocked(site_id, e) for e in emails):
                return "Select active parents with a child on this team. Check sign-in access in Parents."
        team["team_parent_emails"] = emails
    if not team.get("name"):
        return "Give the team a name."
    if team.get("players_group") is True and not common.players_group_allowed(team):
        return "Teams of 13U and younger can't have a Players + Coaches group. Turn it off or change the division."
    return None


def _sync_family(team, before, after, kind="team_parent"):
    """Keeps the Family index (infra/dynamodb.tf) in step with a team's
    Team Parents (or Scorekeepers); every current one is re-put, repairing
    failed writes."""
    link = f"{team['site_id']}#{kind}#{team['team_id']}"
    for email in set(before) - set(after):
        db.family.delete_item(Key={"email": email, "link": link})
    for email in after:
        db.family.put_item(Item={"email": email, "link": link, "site_id": team["site_id"], "kind": kind, "ref_id": team["team_id"]})


def _sync_scorekeepers(site, team, before):
    """The Scorekeepers' Family index rows, and an email to each one newly
    tagged (they may not have an account yet)."""
    after = team.get("scorekeeper_emails") or []
    _sync_family(team, before, after, "scorekeeper")
    new = sorted(set(after) - set(before))
    if new:
        name, club = team.get("name") or "a team", site.get("name") or "the club"
        common.send_email(new, f"Keep score for {name}", f"{club} asked you to keep score for {name}: enter and correct the scores "
                   f"of its games. Sign in with this email to start:\n\n{common.app_link('#/club/' + site['site_id'])}", site=site)


PHOTO_REVIEW = ("approve", "reject")


def _suggest_photo(site, team, body, email, claims):
    """A Team Parent uploads or changes the team photo (decided 2026-12-26):
    it waits in `photo_pending` and goes public only once an Admin approves
    it; the approved photo stays until then. Only their own upload."""
    if set(body) - {"photo", "photo_preview"}:
        return common.json_response(403, {"error": "Team Parents only suggest the team photo."})
    photo = str(body.get("photo") or "").strip()[:500]
    if not photo:
        team.pop("photo_pending", None)
    elif not common.own_upload(site["site_id"], photo, email, claims.get("sub", "")):
        return common.json_response(400, {"error": "Upload the photo here first."})
    else:
        team["photo_pending"] = {"src": photo, "preview": str(body.get("photo_preview") or "").strip()[:500],
                                 "by": email, "at": common.now_ms()}
    db.teams.put_item(Item=team)
    return common.json_response(200, team)


def _review_photo(team, decision, email):
    """An Admin approves (makes it the team photo) or rejects a suggested one."""
    pending = team.pop("photo_pending", None)
    if not pending:
        return "No team photo is waiting for approval."
    if decision == "approve":
        team["photo"] = pending.get("src", "")
        team["photo_approved_by"] = email
        team["photo_approved_at"] = common.now_ms()
    return None


@common.audited
def handler(event, context):
    email = common.caller_email(event)
    if not email:
        return common.json_response(401, {"error": "unauthorized"})

    method = event["requestContext"]["http"]["method"]
    params = event.get("pathParameters") or {}
    site_id, team_id = params.get("site_id"), params.get("team_id")

    member = common.staff_member(site_id, email)
    site = db.sites.get_item(Key={"site_id": site_id}).get("Item")
    if member is None and site and method == "PUT" and team_id:
        # Team Parents (active, a child on the team) suggest the team photo.
        mine = common.team_parent_ids(site_id, email, common.family_player_ids(common.caller_families(site, email)))
        team = db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id in mine else None
        if team:
            return _suggest_photo(site, team, common.json_body(event), email, common.caller_claims(event) or {})
    if member is None or not site:
        return common.json_response(404, {"error": "not found"})
    is_admin = common.runs_club(member)
    all_fields = {"name", "season_id", "division", "description", "photo", "coach_emails", "team_parent_emails", "players_group",
                  "manager_emails", "scorekeeper_emails"}

    if method == "POST" and not team_id:
        if not is_admin:
            return common.json_response(403, {"error": "Only Club Managers can add teams."})
        team = {
            "site_id": site_id,
            "team_id": str(uuid.uuid4()),
            "coach_emails": [],
            "team_parent_emails": [],
            "manager_emails": [],
            "scorekeeper_emails": [],
            # New teams go to the end; order is only ever set here.
            "order": common.now_ms(),
        }
        error = _apply_fields(team, common.json_body(event), site, all_fields)
        if error:
            return common.json_response(400, {"error": error})
        db.teams.put_item(Item=team)
        _sync_family(team, [], team["team_parent_emails"])
        _sync_scorekeepers(site, team, [])
        common.refresh_site(site_id)
        return common.json_response(201, team)

    team = db.teams.get_item(Key={"site_id": site_id, "team_id": team_id}).get("Item") if team_id else None
    if team is None:
        return common.json_response(404, {"error": "not found"})

    if method == "PUT":
        roles = common.staff_roles(member)
        if is_admin:
            fields = all_fields | {"order"}
        else:
            fields = set()
            if email in (team.get("coach_emails") or []):
                fields |= COACH_FIELDS
            if common.manages_team(team, email, roles):
                fields |= MANAGER_FIELDS
            if not fields:
                return common.json_response(403, {"error": "You can only edit teams you coach or manage."})
        body = common.json_body(event)
        if "photo_review" in body:
            if not is_admin or body["photo_review"] not in PHOTO_REVIEW:
                return common.json_response(403, {"error": "Only Admins approve the team photo."})
            error = _review_photo(team, body["photo_review"], email)
            if error:
                return common.json_response(400, {"error": error})
            db.teams.put_item(Item=team)
            common.refresh_site(site_id)
            return common.json_response(200, team)
        before = list(team.get("team_parent_emails") or [])
        keepers = list(team.get("scorekeeper_emails") or [])
        error = _apply_fields(team, body, site, fields)
        if error:
            return common.json_response(400, {"error": error})
        if "order" in fields and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
            team["order"] = body["order"]
        db.teams.put_item(Item=team)
        _sync_family(team, before, team.get("team_parent_emails") or [])
        _sync_scorekeepers(site, team, keepers)
        common.refresh_site(site_id)
        return common.json_response(200, team)

    if method == "DELETE":
        if not is_admin:
            return common.json_response(403, {"error": "Only Club Managers can delete teams."})
        games = db.schedule.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        count = sum(1 for g in games if g.get("team_id") == team_id)
        if count:
            return common.json_response(400, {"error": f"“{team['name']}” has {count} scheduled item(s). Delete those first."})
        players = db.players.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
        count = sum(1 for p in players if p.get("team_id") == team_id)
        if count:
            return common.json_response(400, {"error": f"“{team['name']}” has {count} player(s) on its roster. Move or delete them first."})
        db.teams.delete_item(Key={"site_id": site_id, "team_id": team_id})
        _sync_family(team, team.get("team_parent_emails") or [], [])
        _sync_family(team, team.get("scorekeeper_emails") or [], [], "scorekeeper")
        common.refresh_site(site_id)
        return common.json_response(204, {})

    return common.json_response(400, {"error": "unsupported request"})
