import functools
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

import boto3

import session
import common

api = common.Api(__name__)

# Sign-in with Google, Microsoft or Amazon, straight with them, not through
# Cognito (which keeps email + password). The app sends the person to the
# provider (auth.js) and gets back a code; this trades it, with our secret,
# for who they are, and answers with our own pass (common/session.py).
#
# Clubs give access by email, so an email the provider hasn't checked must
# never get a pass:
# - Google says so (`email_verified`).
# - Microsoft, work or school: only with `xms_edov`, "this organization owns
#   the email's domain". Its administrators can put any email on an account.
# - Microsoft, personal, and Amazon: neither says. We rely on both making
#   people prove an address before it's their account's.
#
# The id token comes straight from the provider over HTTPS, in answer to our
# own request, so its signature needs no check (OpenID Connect Core 3.1.3.7).

MICROSOFT = "https://login.microsoftonline.com"
MICROSOFT_PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad"  # everyone's personal accounts
TOKEN_URLS = {
    "google": "https://oauth2.googleapis.com/token",
    "microsoft": f"{MICROSOFT}/common/oauth2/v2.0/token",
    "amazon": "https://api.amazon.com/auth/o2/token",
}
NAMES = {"google": "Google", "microsoft": "Microsoft", "amazon": "Amazon"}
REDIRECTS = [f"{origin}/" for origin in os.environ["SIGNIN_ORIGINS"].split(",")]


class Refused(Exception):
    """Why someone can't sign in, in words for them."""


@functools.cache
def _parameter(env_name):
    ssm = boto3.client("ssm", region_name=os.environ["AWS_REGION"])
    return ssm.get_parameter(Name=os.environ[env_name], WithDecryption=True)["Parameter"]["Value"]


def _fetch(url, form=None, token=None):
    headers = {"Accept": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
    data = urllib.parse.urlencode(form).encode() if form else None
    # noqa below: `url` is always one of the providers' fixed https endpoints.
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers), timeout=5) as response:  # noqa: S310
        return json.load(response)


def _google(tokens, client_id):
    claims = _claims(tokens, client_id)
    if claims.get("iss") not in ("https://accounts.google.com", "accounts.google.com"):
        raise ValueError("issuer")
    return claims["sub"], claims.get("email"), claims.get("email_verified") in (True, "true")


def _microsoft(tokens, client_id):
    claims = _claims(tokens, client_id)
    tenant = str(claims.get("tid") or "")
    if not re.fullmatch(r"[0-9a-f-]{36}", tenant) or claims.get("iss") != f"{MICROSOFT}/{tenant}/v2.0":
        raise ValueError("issuer")
    verified = tenant == MICROSOFT_PERSONAL or claims.get("xms_edov") in (True, 1, "1", "true")
    return claims["sub"], claims.get("email"), verified


def _amazon(tokens, client_id):
    profile = _fetch("https://api.amazon.com/user/profile", token=tokens["access_token"])
    return profile["user_id"], profile.get("email"), True


def _claims(tokens, client_id):
    parts = session.decode(tokens.get("id_token"))
    if not parts or parts[1].get("aud") != client_id or not session.unexpired(parts[1]):
        raise ValueError("id token")
    return parts[1]


WHO = {"google": _google, "microsoft": _microsoft, "amazon": _amazon}


def _sign_in(body):
    provider = body.get("provider")
    keys = json.loads(_parameter("SIGNIN_PROVIDERS_PARAM")).get(provider) if isinstance(provider, str) and provider in WHO else None
    code, verifier, redirect = (body.get(k) for k in ("code", "verifier", "redirect_uri"))
    if not keys:
        raise Refused("That way of signing in isn't available.")
    if not (isinstance(code, str) and code and isinstance(verifier, str) and verifier) or redirect not in REDIRECTS:
        raise Refused("Sign-in didn't finish. Please try again.")
    name = NAMES[provider]
    try:
        tokens = _fetch(TOKEN_URLS[provider], {
            "grant_type": "authorization_code", "code": code, "code_verifier": verifier, "redirect_uri": redirect,
            "client_id": keys["client_id"], "client_secret": keys["client_secret"],
        })
        sub, email, verified = WHO[provider](tokens, keys["client_id"])
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError) as e:
        # Its answer says what's wrong with our settings (never the secret).
        detail = e.read()[:500] if isinstance(e, urllib.error.HTTPError) else repr(e)
        print(json.dumps({"signin": provider, "failed": str(detail)}))
        raise Refused(f"{name} sign-in didn't work. Please try again.") from e
    email = common.lower(email)
    if not email:
        raise Refused(f"{name} didn't share an email address, and your club knows you by yours. Sign in with your email instead.")
    if not verified:
        raise Refused(f"{name} hasn't verified {email}. Sign in with your email instead.")
    return {"id_token": session.make(f"{provider}:{sub}", email, _parameter("SESSION_SECRET_PARAM")), "expires_in": session.HOURS * 3600}


@api.route("POST /signin", who=common.PUBLIC)
def sign_in(req):
    try:
        return 200, _sign_in(req.body if isinstance(req.body, dict) else {})
    except Refused as e:
        raise common.Bad(str(e)) from e
    except ValueError:
        raise common.Bad("Sign-in didn't finish. Please try again.") from None


handler = api
