"""Sign-in with Google, Microsoft or Amazon (signin Lambda), our own pass
(common/session.py), and the authorizer that checks it or Cognito's token."""

import base64
import hashlib
import io
import json
import os
import random
import sys
import time
import unittest
import urllib.error
import urllib.parse
from unittest import mock

import test_handlers as th
from test_handlers import DAN, event

ISSUER, CLIENT = "https://cognito-idp.us-west-2.amazonaws.com/pool", "client-1"
APP = "https://app.example.com/"
KEYS = {name: {"client_id": f"{name}-id", "client_secret": f"{name}-secret"} for name in ("google", "microsoft", "amazon")}
PARAMETERS = {"/session": "s" * 64, "/providers": json.dumps(KEYS)}
WORK, PERSONAL = "11111111-2222-3333-4444-555555555555", "9188040d-6c67-4c5b-b112-36a304b66dad"


class SSM:
    def get_parameter(self, Name, WithDecryption):
        return {"Parameter": {"Value": PARAMETERS[Name]}}


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jwt(claims, header=None, sign=lambda signed: b"x"):
    signed = f"{b64(json.dumps(header or {'alg': 'RS256', 'kid': 'k1'}).encode())}.{b64(json.dumps(claims).encode())}"
    return f"{signed}.{b64(sign(signed.encode()))}"


def prime(bits):
    while True:
        n = random.getrandbits(bits) | 1 | 3 << (bits - 2)
        if n % 65537 != 1 and all(pow(a, n - 1, n) == 1 for a in (2, 3, 5, 7, 11, 13)):
            return n


class SignInTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p, q = prime(512), prime(512)
        cls.n, cls.d = p * q, pow(65537, -1, (p - 1) * (q - 1))
        cls.jwks = [{"kid": "k1", "kty": "RSA", "n": b64(cls.n.to_bytes(128, "big")), "e": "AQAB"}]

    def rsa(self, signed):
        digest = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(signed).digest()
        block = b"\x00\x01" + b"\xff" * (128 - len(digest) - 3) + b"\x00" + digest
        return pow(int.from_bytes(block, "big"), self.d, self.n).to_bytes(128, "big")

    def setUp(self):
        self.tables, *_ = th.install_fakes()
        sys.modules["boto3"].client = lambda service, **kwargs: SSM()
        env = mock.patch.dict(os.environ, {
            "COGNITO_ISSUER": ISSUER, "COGNITO_CLIENT_ID": CLIENT, "SESSION_SECRET_PARAM": "/session",
            "SIGNIN_PROVIDERS_PARAM": "/providers", "SIGNIN_ORIGINS": "https://app.example.com,http://127.0.0.1:5173"})
        env.start()
        self.addCleanup(env.stop)
        self.signin, self.authorizer = th.load_handler("signin"), th.load_handler("authorizer")
        self.authorizer._fetch_keys = lambda: self.jwks
        self.session = self.signin.session

    # The authorizer

    def who(self, token, scheme="Bearer "):
        answer = self.authorizer.handler({"headers": {"authorization": f"{scheme}{token}"}}, None)
        return answer["context"] if answer["isAuthorized"] else None

    def cognito(self, sign=None, header=None, **claims):
        claims = {"iss": ISSUER, "aud": CLIENT, "token_use": "id", "exp": time.time() + 60, "sub": "u1", "email": DAN, "email_verified": True, **claims}
        return jwt(claims, header, sign or self.rsa)

    def test_authorizer_takes_cognitos_tokens(self):
        self.assertEqual(self.who(self.cognito()), {"sub": "u1", "email": DAN, "email_verified": "true"})
        self.assertEqual(self.who(self.cognito(), scheme="")["email"], DAN)
        self.assertEqual(self.who(self.cognito(email_verified=False))["email_verified"], "false")

    def test_authorizer_refuses_everything_else(self):
        good = self.cognito()
        head, body, signature = good.split(".")
        forged = b64(json.dumps({"iss": ISSUER, "aud": CLIENT, "token_use": "id", "exp": time.time() + 60, "email": "boss@example.com"}).encode())
        secret = PARAMETERS["/session"]
        public = self.session.b64(self.n.to_bytes(128, "big"))
        bad = {
            "nothing": "", "junk": "a.b.c", "not text": "é.é.é", "two parts": f"{head}.{body}",
            "other claims": f"{head}.{forged}.{signature}", "no signature": f"{head}.{body}.",
            "short signature": f"{head}.{body}.{b64(b'x' * 64)}", "zeros": self.cognito(sign=lambda s: b"\x00" * 128),
            "too big": self.cognito(sign=lambda s: (int.from_bytes(self.rsa(s), "big") + self.n).to_bytes(129, "big")),
            "expired": self.cognito(exp=time.time() - 1), "no expiry": self.cognito(exp=None),
            "other pool": self.cognito(iss=ISSUER + "2"), "other app": self.cognito(aud="client-2"),
            "access token": self.cognito(token_use="access"), "unknown key": self.cognito(header={"alg": "RS256", "kid": "k9"}),
            "alg none": self.cognito(header={"alg": "none", "kid": "k1"}, sign=lambda s: b""),
            "alg swapped, signed with the public key": self.cognito(header={"alg": "HS256", "kid": "k1"}, sign=lambda s: self.session._signature(s, public)),
            "ours, another secret": self.session.make("google:1", DAN, "other"),
            "ours by name, Cognito's signature": self.cognito(iss="site-builder"),
            "Cognito's by name, our signature": self.cognito(header={"alg": "HS256"}, sign=lambda s: self.session._signature(s, secret)),
            "deep": f"{b64(b'[' * 6000)}.{body}.{signature}",
        }
        for why, token in bad.items():
            self.assertIsNone(self.who(token), why)
        self.assertEqual(self.authorizer.handler({}, None), {"isAuthorized": False})
        self.assertIsNotNone(self.who(good))

    def test_authorizer_takes_our_pass_until_it_expires(self):
        token = self.session.make("google:1", DAN, PARAMETERS["/session"])
        self.assertEqual(self.who(token), {"sub": "google:1", "email": DAN, "email_verified": "true"})
        with mock.patch("time.time", return_value=time.time() + 8 * 3600 + 1):
            self.assertIsNone(self.who(token))

    def test_authorizer_refetches_keys_at_most_once_a_minute(self):
        fetched = []
        self.authorizer._fetch_keys = lambda: fetched.append(1) or self.jwks
        for _ in range(5):
            self.who(self.cognito(header={"alg": "RS256", "kid": "k9"}))
        self.assertEqual(len(fetched), 1)
        self.jwks = [*self.jwks, {**self.jwks[0], "kid": "k9"}]
        self.authorizer._fetched = 0
        self.assertIsNotNone(self.who(self.cognito(header={"alg": "RS256", "kid": "k9"})))

    def test_handlers_read_either_authorizer(self):
        caller = th.load_handler("sites").common.caller_email
        for claims, email in (({"email": "Dan@Example.com", "email_verified": "true"}, DAN), ({"email": DAN, "email_verified": "false"}, None), ({}, None)):
            for authorizer in ({"jwt": {"claims": claims}}, {"lambda": claims}):
                self.assertEqual(caller({"requestContext": {"authorizer": authorizer}}), email)
        self.assertIsNone(caller({"requestContext": {"authorizer": {"lambda": None}}}))

    # Signing in

    def sign_in(self, name, claims=None, profile=None, fail=None, **body):
        """What the app gets, with the provider answering `claims` (its id
        token) or `profile` (Amazon)."""
        self.sent = []

        def urlopen(request, timeout):
            form = dict(urllib.parse.parse_qsl((request.data or b"").decode()))
            self.sent.append((request.full_url, form, request.get_header("Authorization")))
            if fail:
                raise fail
            answer = profile if request.data is None else {"access_token": "at", **({"id_token": jwt(claims)} if claims else {})}
            return io.BytesIO(json.dumps(answer).encode())

        body = {"provider": name, "code": "c1", "verifier": "v1", "redirect_uri": APP, **body}
        with mock.patch("urllib.request.urlopen", urlopen), mock.patch("builtins.print"):
            result = self.signin.handler(event("POST", user=None, body=body) | {"routeKey": "POST /signin"}, None)
        return result["statusCode"], json.loads(result["body"])

    def google(self, **claims):
        return {"iss": "https://accounts.google.com", "aud": "google-id", "exp": time.time() + 60, "sub": "g1", "email": "Dan@Example.com", "email_verified": True, **claims}

    def microsoft(self, tenant=WORK, **claims):
        return {"iss": f"https://login.microsoftonline.com/{tenant}/v2.0", "tid": tenant, "aud": "microsoft-id", "exp": time.time() + 60, "sub": "m1", "email": DAN, **claims}

    def test_each_provider_signs_in(self):
        for provider, answer, sub in (
            ("google", {"claims": self.google()}, "google:g1"),
            ("microsoft", {"claims": self.microsoft(xms_edov=True)}, "microsoft:m1"),
            ("microsoft", {"claims": self.microsoft(xms_edov="1")}, "microsoft:m1"),
            ("microsoft", {"claims": self.microsoft(PERSONAL)}, "microsoft:m1"),
            ("amazon", {"profile": {"user_id": "amzn1.x", "email": DAN}}, "amazon:amzn1.x"),
        ):
            status, body = self.sign_in(provider, **answer)
            self.assertEqual(status, 200, body)
            self.assertEqual(self.who(body["id_token"]), {"sub": sub, "email": DAN, "email_verified": "true"})
            self.assertEqual(body["expires_in"], 8 * 3600)
            _, form, _ = self.sent[0]
            self.assertEqual((form["code"], form["code_verifier"], form["redirect_uri"], form["client_id"], form["client_secret"]),
                             ("c1", "v1", APP, f"{provider}-id", f"{provider}-secret"))
        self.assertEqual(self.sent[1][2], "Bearer at")

    def test_an_unverified_email_never_gets_a_pass(self):
        for provider, answer in (
            ("google", {"claims": self.google(email_verified=False)}),
            ("google", {"claims": {k: v for k, v in self.google().items() if k != "email_verified"}}),
            ("microsoft", {"claims": self.microsoft()}),
            ("microsoft", {"claims": self.microsoft(xms_edov=False)}),
            ("microsoft", {"claims": self.microsoft(xms_edov="0")}),
            ("microsoft", {"claims": self.microsoft(email_verified=True)}),  # not something Microsoft says
            ("google", {"claims": self.google(email="")}),
            ("amazon", {"profile": {"user_id": "a1"}}),
        ):
            status, body = self.sign_in(provider, **answer)
            self.assertEqual(status, 400, answer)
            self.assertNotIn("id_token", body)
            self.assertIn("Sign in with your email instead", body["error"])

    def test_someone_elses_token_is_refused(self):
        for claims in (self.google(aud="other-app"), self.google(iss="https://evil.example"), self.google(exp=time.time() - 1)):
            self.assertEqual(self.sign_in("google", claims)[0], 400)
        for claims in (
            self.microsoft(aud="other-app", xms_edov=True),
            self.microsoft(iss=f"https://login.microsoftonline.com/{PERSONAL}/v2.0"),  # says personal, isn't
            {**self.microsoft(WORK), "tid": PERSONAL},
            self.microsoft("common", xms_edov=True),
            self.microsoft(tid=None),
        ):
            self.assertEqual(self.sign_in("microsoft", claims)[0], 400)
        self.assertEqual(self.sign_in("google")[0], 400)  # no id token

    def test_bad_requests_go_nowhere(self):
        for body in ({"code": ""}, {"code": ["x"]}, {"verifier": None}, {"redirect_uri": "https://evil.example/"}, {"provider": "facebook"}, {"provider": ["google"]}):
            status, _ = self.sign_in("google", self.google(), **body)
            self.assertEqual((status, self.sent), (400, []), body)
        with mock.patch.dict(PARAMETERS, {"/providers": json.dumps({"google": KEYS["google"]})}):
            self.signin._parameter.cache_clear()
            self.assertEqual(self.sign_in("amazon", profile={"user_id": "a", "email": DAN})[0], 400)
        for raw in ("not json", "[]", None):
            self.assertEqual(self.signin.handler(event("POST", user=None) | {"routeKey": "POST /signin", "body": raw}, None)["statusCode"], 400)

    def test_a_provider_that_fails_says_so(self):
        refused = urllib.error.HTTPError("u", 400, "Bad", {}, io.BytesIO(b'{"error":"invalid_client"}'))
        for fail in (refused, urllib.error.URLError("down"), TimeoutError()):
            status, body = self.sign_in("google", self.google(), fail=fail)
            self.assertEqual((status, body["error"]), (400, "Google sign-in didn't work. Please try again."))


if __name__ == "__main__":
    unittest.main()
