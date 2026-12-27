import base64
import hashlib
import hmac
import json
import time

# Our own sign-in pass, for people who sign in with Google, Microsoft or
# Amazon (functions/signin makes it, functions/authorizer checks it): a JWT
# signed with a secret only those two can read. Email sign-in keeps Cognito's.

ISSUER = "site-builder"
HOURS = 8  # as long as Cognito's (cognito.tf)


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def decode(token):
    """A JWT's (header, claims, signature, signed text), nothing checked.
    None if it isn't one."""
    try:
        head, body, signature = str(token or "").split(".")
        header, claims = json.loads(unb64(head)), json.loads(unb64(body))
        if not (isinstance(header, dict) and isinstance(claims, dict)):
            return None
        return header, claims, unb64(signature), f"{head}.{body}".encode()
    except (ValueError, RecursionError):  # bad base64, UTF-8 or JSON
        return None


def _signature(signed, secret):
    return hmac.new(secret.encode(), signed, hashlib.sha256).digest()


def make(sub, email, secret):
    now = int(time.time())
    claims = {"iss": ISSUER, "sub": sub, "email": email, "email_verified": "true", "iat": now, "exp": now + HOURS * 3600}
    signed = ".".join(b64(json.dumps(part).encode()) for part in ({"alg": "HS256", "typ": "JWT"}, claims))
    return f"{signed}.{b64(_signature(signed.encode(), secret))}"


def check(token, secret):
    """The claims of a pass we made that hasn't expired, or None."""
    parts = decode(token)
    if not parts or not secret:
        return None
    header, claims, signature, signed = parts
    if header.get("alg") != "HS256" or not hmac.compare_digest(signature, _signature(signed, secret)):
        return None
    return claims if claims.get("iss") == ISSUER and unexpired(claims) else None


def unexpired(claims):
    exp = claims.get("exp")
    return isinstance(exp, (int, float)) and exp > time.time()
