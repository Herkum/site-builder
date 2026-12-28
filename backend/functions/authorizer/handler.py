import functools
import hashlib
import hmac
import json
import os
import time
import urllib.request

import boto3

import session

# Who's calling (signin.tf): every API route asks this once Google, Microsoft
# or Amazon sign-in is on. Accepts our own pass (common/session.py) or a
# Cognito id token (email + password), checked as API Gateway's own JWT
# authorizer does: signature, issuer, audience, expiry. Handlers read the
# answer with common.caller_claims. API Gateway keeps it for 5 minutes.

ISSUER = os.environ["COGNITO_ISSUER"]
CLIENT_ID = os.environ["COGNITO_CLIENT_ID"]
DENIED = {"isAuthorized": False}
# What an RSA SHA-256 signature signs, before the hash (RFC 8017, 9.2).
SHA256_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")
REFETCH_SECONDS = 60

_keys, _fetched = {}, 0.0


@functools.cache
def _secret():
    ssm = boto3.client("ssm", region_name=os.environ["AWS_REGION"])
    return ssm.get_parameter(Name=os.environ["SESSION_SECRET_PARAM"], WithDecryption=True)["Parameter"]["Value"]


def _fetch_keys():
    with urllib.request.urlopen(f"{ISSUER}/.well-known/jwks.json", timeout=4) as response:  # noqa: S310 - our https issuer
        return json.load(response)["keys"]


def _key(kid):
    """Cognito's public key, fetched again (at most once a minute) for one
    we don't know: it can change its keys."""
    global _keys, _fetched
    if kid not in _keys and time.time() - _fetched > REFETCH_SECONDS:
        _keys = {k["kid"]: k for k in _fetch_keys() if k.get("kty") == "RSA"}
        _fetched = time.time()
    return _keys.get(kid)


def _rsa_signed(key, signed, signature):
    n, e = (int.from_bytes(session.unb64(key[part]), "big") for part in ("n", "e"))
    size = (n.bit_length() + 7) // 8
    if len(signature) != size or int.from_bytes(signature, "big") >= n:
        return False
    # Rebuild the whole padded block and compare it: never parse what came in.
    digest = SHA256_PREFIX + hashlib.sha256(signed).digest()
    expected = b"\x00\x01" + b"\xff" * (size - len(digest) - 3) + b"\x00" + digest
    return hmac.compare_digest(pow(int.from_bytes(signature, "big"), e, n).to_bytes(size, "big"), expected)


def _cognito(token):
    parts = session.decode(token)
    if not parts:
        return None
    header, claims, signature, signed = parts
    if claims.get("iss") != ISSUER or claims.get("aud") != CLIENT_ID or claims.get("token_use") != "id" or not session.unexpired(claims):
        return None
    key = _key(header.get("kid")) if header.get("alg") == "RS256" and isinstance(header.get("kid"), str) else None
    return claims if key and _rsa_signed(key, signed, signature) else None


def handler(event, context):
    value = (event.get("headers") or {}).get("authorization") or ""
    token = value[7:] if value[:7].lower() == "bearer " else value
    claims = session.check(token, _secret()) or _cognito(token)
    if not claims:
        return DENIED
    return {
        "isAuthorized": True,
        "context": {
            "sub": str(claims.get("sub") or ""),
            "email": str(claims.get("email") or ""),
            "email_verified": str(claims.get("email_verified")).lower(),
        },
    }
