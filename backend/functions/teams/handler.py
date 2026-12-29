import uuid
from decimal import Decimal

from boto3.dynamodb.conditions import Key

import common
from common import db

api = common.Api(__name__)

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
    """Copies the allowed fields from body onto team, or raises Bad."""
    wanted = {f for f in fields if f in body}  # what this caller may set and sent
    _apply_details(team, body, site["site_id"], wanted)
    _apply_staff_lists(team, body, site["site_id"], wanted)
    if "scorekeeper_emails" in wanted:
        _apply_scorekeepers(team, body.get("scorekeeper_emails") or [], site["site_id"])
    if "team_parent_emails" in wanted:
        _apply_team_parents(team, body.get("team_parent_emails") or [], site)
    if not team.get("name"):
        raise common.Bad("Give the team a name.")
    if team.get("players_group") is True and not common.players_group_allowed(team):
        raise common.Bad("Teams of 13U and younger can't have a Players + Coaches group. Turn it off or change the division.")


def _apply_details(team, body, site_id, wanted):
    """Name, season, division, description, photo and the players' group."""
    if "name" in wanted:
        team["name"] = str(body.get("name") or "").strip()[:100]
    if "season_id" in wanted:
        season_id = body.get("season_id") or ""
        if season_id and not db.seasons.get_item(Key={"site_id": site_id, "season_id": season_id}).get("Item"):
            raise common.Bad("That season doesn't exist.")
        team["season_id"] = season_id
    if "division" in wanted:
        team["division"] = str(body.get("division") or "").strip()[:60]
    if "description" in wanted:
        team["description"] = str(body.get("description") or "")[:2000]
    if "photo" in wanted:
        team["photo"] = str(body.get("photo") or "")[:500]
    # Players + Coaches messaging (the messages Lambda): admins switch it on
    # per team, usually high-school teams; never 13U or younger (checked after).
    if "players_group" in wanted:
        team["players_group"] = body.get("players_group") is True


def _apply_staff_lists(team, body, site_id, wanted):
    """Coaches and Team Managers: staff with the role."""
    for field, (role, message) in STAFF_LISTS.items():
        if field not in wanted:
            continue
        emails = body.get(field) or []
        if not isinstance(emails, list):
            raise common.Bad(message)
        emails = sorted({str(e).strip().lower() for e in emails} - {""})
        holders = {
            m["email"]
            for m in db.staff.query(KeyConditionExpression=Key("site_id").eq(site_id)).get("Items", [])
            if role in common.staff_roles(m) and not m.get("disabled")
        }
        # One already listed stays listed (a disabled one too) until removed.
        if any(e not in holders and e not in (team.get(field) or []) for e in emails):
            raise common.Bad(message)
        team[field] = emails


def _email_list(emails, most, what):
    """A list of up to `most` emails, lowercased, once each, sorted."""
    if not isinstance(emails, list) or len(emails) > most:
        raise common.Bad(f"Up to {most} {what}.")
    emails = sorted({str(e).strip().lower() for e in emails} - {""})
    if any(not common.EMAIL_RE.fullmatch(e) or len(e) > 254 for e in emails):
        raise common.Bad(f"Check the {what}' emails.")
    return emails


def _apply_scorekeepers(team, emails, site_id):
    """Scorekeepers aren't staff (decided 2026-12-26): any email, tagged like a
    Team Parent; one whose access the club disabled can't be added."""
    emails = _email_list(emails, common.MAX_SCOREKEEPERS, "scorekeepers")
    kept = set(team.get("scorekeeper_emails") or [])
    if any(e not in kept and common.access_blocked(site_id, e) for e in emails):
        raise common.Bad("That person's access to the club is disabled (Edit Access).")
    team["scorekeeper_emails"] = emails


def _apply_team_parents(team, emails, site):
    """Team Parents: active parents with a child on the team."""
    site_id = site["site_id"]
    emails = _email_list(emails, common.MAX_TEAM_PARENTS, "team parents")
    if emails:
        roster = {p["player_id"] for p in common.query_all(db.players, site_id) if p.get("team_id") == team["team_id"]}
        today = common.club_today(site)
        parents = {email for family in common.query_all(db.families, site_id)
                   if common.family_open(family, today) and roster.intersection(common.family_players(family))
                   for email in common.family_sign_in_emails(family)}
        if any(e not in parents or common.access_blocked(site_id, e) for e in emails):
            raise common.Bad("Select active parents with a child on this team. Check sign-in access in Parents.")
    team["team_parent_emails"] = emails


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


def _suggest_photo(req, team):
    """A Team Parent uploads or changes the team photo (decided 2026-12-26):
    it waits in `photo_pending` and goes public only once an Admin approves
    it; the approved photo stays until then. Only their own upload."""
    body, email = req.body, req.email
    if set(body) - {"photo", "photo_preview"}:
        raise common.Forbidden("Team Parents only suggest the team photo.")
    photo = str(body.get("photo") or "").strip()[:500]
    if not photo:
        team.pop("photo_pending", None)
    elif not common.own_upload(req.site_id, photo, email, (common.caller_claims(req.event) or {}).get("sub", "")):
        raise common.Bad("Upload the photo here first.")
    else:
        team["photo_pending"] = {"src": photo, "preview": str(body.get("photo_preview") or "").strip()[:500],
                                 "by": email, "at": common.now_ms()}
    db.teams.put_item(Item=team)
    return 200, team


def _review_photo(team, decision, email):
    """An Admin approves (makes it the team photo) or rejects a suggested one."""
    pending = team.pop("photo_pending", None)
    if not pending:
        raise common.Bad("No team photo is waiting for approval.")
    if decision == "approve":
        team["photo"] = pending.get("src", "")
        team["photo_approved_by"] = email
        team["photo_approved_at"] = common.now_ms()


ALL_FIELDS = {"name", "season_id", "division", "description", "photo", "coach_emails", "team_parent_emails", "players_group",
              "manager_emails", "scorekeeper_emails"}


def _editor(req):
    """`who` of a team's PUT: the club's staff (update() says which fields),
    or an active Team Parent of the team, who isn't staff and only suggests
    its photo (`req.member` stays None)."""
    site = common.club_exists(req)
    req.member = common.staff_member(req.site_id, req.email)
    req.roles = common.staff_roles(req.member)
    if req.member is None:
        mine = common.team_parent_ids(req.site_id, req.email, common.family_player_ids(common.caller_families(site, req.email)))
        if req.params.get("team_id") not in mine:
            raise common.NotFound()
    return site


def _team(req):
    return req.get_or_404(db.teams, team_id=req.params.get("team_id"))


@api.route("POST /sites/{site_id}/teams", who=common.staff(error="Only Club Managers can add teams."))
def create(req):
    # The plan's team limit counts teams whose season hasn't ended.
    full = common.plan_full(req.site, "teams", len(common.active_teams(req.site_id, common.club_today(req.site))))
    if full:
        raise common.Forbidden(full)
    team = {
        "site_id": req.site_id,
        "team_id": str(uuid.uuid4()),
        "coach_emails": [],
        "team_parent_emails": [],
        "manager_emails": [],
        "scorekeeper_emails": [],
        # New teams go to the end; order is only ever set here.
        "order": common.now_ms(),
    }
    _apply_fields(team, req.body, req.site, ALL_FIELDS)
    db.teams.put_item(Item=team)
    _sync_family(team, [], team["team_parent_emails"])
    _sync_scorekeepers(req.site, team, [])
    common.refresh_site(req.site_id)
    return 201, team


@api.route("PUT /sites/{site_id}/teams/{team_id}", who=_editor)
def update(req):
    team, body = _team(req), req.body
    if req.member is None:
        return _suggest_photo(req, team)
    is_admin = common.runs_club(req.member)
    if is_admin:
        fields = ALL_FIELDS | {"order"}
    else:
        fields = set()
        if req.email in (team.get("coach_emails") or []):
            fields |= COACH_FIELDS
        if common.manages_team(team, req.email, req.roles):
            fields |= MANAGER_FIELDS
        if not fields:
            raise common.Forbidden("You can only edit teams you coach or manage.")
    if "photo_review" in body:
        if not is_admin or body["photo_review"] not in PHOTO_REVIEW:
            raise common.Forbidden("Only Admins approve the team photo.")
        _review_photo(team, body["photo_review"], req.email)
        db.teams.put_item(Item=team)
        common.refresh_site(req.site_id)
        return 200, team
    before = list(team.get("team_parent_emails") or [])
    keepers = list(team.get("scorekeeper_emails") or [])
    _apply_fields(team, body, req.site, fields)
    if "order" in fields and isinstance(body.get("order"), (int, Decimal)) and not isinstance(body.get("order"), bool):
        team["order"] = body["order"]
    db.teams.put_item(Item=team)
    _sync_family(team, before, team.get("team_parent_emails") or [])
    _sync_scorekeepers(req.site, team, keepers)
    common.refresh_site(req.site_id)
    return 200, team


@api.route("DELETE /sites/{site_id}/teams/{team_id}", who=common.staff(error="Only Club Managers can delete teams."))
def delete(req):
    team = _team(req)
    team_id, site_key = team["team_id"], Key("site_id").eq(req.site_id)
    count = sum(1 for g in db.schedule.query(KeyConditionExpression=site_key).get("Items", []) if g.get("team_id") == team_id)
    if count:
        raise common.Bad(f"“{team['name']}” has {count} scheduled item(s). Delete those first.")
    count = sum(1 for p in db.players.query(KeyConditionExpression=site_key).get("Items", []) if p.get("team_id") == team_id)
    if count:
        raise common.Bad(f"“{team['name']}” has {count} player(s) on its roster. Move or delete them first.")
    db.teams.delete_item(Key={"site_id": req.site_id, "team_id": team_id})
    _sync_family(team, team.get("team_parent_emails") or [], [])
    _sync_family(team, team.get("scorekeeper_emails") or [], [], "scorekeeper")
    common.refresh_site(req.site_id)
    return 204, {}


handler = api
