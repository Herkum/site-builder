"""Online payment providers for Billing (docs/architecture.md, Online
payments) and for buying clubs (sites/purchases.py). Both talk only to this interface, so switching
from the mock to Stripe changes this file, not the flow:

1. `checkout_url(site_id, payment_id)`: where to send the parent to pay.
   Stripe: a Checkout Session's hosted URL. Mock: the editor's own test
   checkout screen (`#/sites/<id>/parent/billing/pay/<payment_id>`).
2. The provider tells us the outcome. Stripe: a signed webhook
   (`checkout.session.completed`). Mock: `charge(card_number)`, called by the
   test checkout screen.
3. Either way the billing Lambda's `record_payment` marks the payment paid
   and adds the ledger entry, once.

The mock moves no money and accepts only the test card numbers below, so
a real card number is refused, never stored.

Stripe (built 2027-01-01, buying clubs only: `club_provider`, env
CLUB_PAYMENT_PROVIDER "stripe"): a hosted Checkout Session per purchase; the
card is typed on Stripe's page, never ours. Keys are in the encrypted
parameter STRIPE_KEYS_PARAM ({"secret_key", "webhook_secret"}, put there by
backend/scripts/set_stripe_keys.py, never in Terraform). No SDK: the few
calls go through `_call` (form-encoded, an idempotency key on every POST),
and webhooks are checked with Stripe's documented signature (`verify`).
"""

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

# Test card numbers (the same ones Stripe's test mode uses) and what each
# does. Anything else is refused as "not a test card".
TEST_CARDS = {
    "4242424242424242": None,  # succeeds
    "4000000000000002": "Your card was declined.",
    "4000000000009995": "Your card has insufficient funds.",
    "4000000000000069": "Your card has expired.",
}


class MockProvider:
    """Test mode: no money moves; the editor's test checkout stands in for a
    hosted payment page."""

    name = "mock"
    label = "Test mode"
    test_mode = True

    def checkout_url(self, site_id, payment_id, give=False):
        # `give`: a gift or store order from the public site (any signed-in
        # person, not only families).
        if give:
            return f"#/club/{site_id}/give/pay/{payment_id}"
        return f"#/sites/{site_id}/parent/billing/pay/{payment_id}"

    def club_checkout_url(self, purchase_id):
        """Buying a club, or another year of one (sites/purchases.py)."""
        return f"#/manager/pay/{purchase_id}"

    def charge(self, card_number):
        """(ok, error, last4) for a test card number."""
        digits = "".join(ch for ch in str(card_number or "") if ch.isdigit())
        if digits not in TEST_CARDS:
            return False, "Test mode takes test card numbers only, such as 4242 4242 4242 4242. Never enter a real card.", ""
        error = TEST_CARDS[digits]
        return error is None, error or "", digits[-4:]

    def public(self):
        """What the screens may know about the provider."""
        return {"provider": self.name, "label": self.label, "test_mode": True,
                "test_cards": [{"number": n, "result": e or "Succeeds"} for n, e in TEST_CARDS.items()]}


STRIPE_API = "https://api.stripe.com/v1/"
SIGNATURE_TOLERANCE_S = 300  # a webhook older than this is refused (replays)
_keys = {}


class StripeError(Exception):
    """A Stripe call that failed: `message` is safe to show."""

    def __init__(self, message, status=0, code=""):
        super().__init__(message)
        self.message, self.status, self.code = message, status, code


def _stripe_keys():
    """{"secret_key", "webhook_secret"}, read once per Lambda instance."""
    if not _keys:
        import boto3  # only where Stripe is on
        name = os.environ.get("STRIPE_KEYS_PARAM", "")
        value = boto3.client("ssm").get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"] if name else "{}"
        _keys.update(json.loads(value or "{}"))
    return _keys


def _form(params, prefix=""):
    """Stripe's form encoding: nested dicts and lists as a[b][0]=..."""
    out = []
    for key, value in params.items():
        name = f"{prefix}[{key}]" if prefix else str(key)
        if isinstance(value, dict):
            out += _form(value, name)
        elif isinstance(value, (list, tuple)):
            for i, item in enumerate(value):
                out += _form(item, f"{name}[{i}]") if isinstance(item, dict) else [(f"{name}[{i}]", str(item))]
        elif value is not None:
            out.append((name, "true" if value is True else "false" if value is False else str(value)))
    return out


class StripeProvider:
    """Stripe Checkout, hosted: `start_session` gives the URL the buyer's
    browser goes to; the outcome comes back as a signed webhook, and is also
    read from the session when the buyer comes back (`session`)."""

    name = "stripe"
    hosted = True

    def __init__(self):
        self.keys = _stripe_keys()
        self.test_mode = str(self.keys.get("secret_key", "")).startswith(("sk_test_", "rk_test_"))
        self.label = "Test mode" if self.test_mode else "Card"

    def ready(self):
        return bool(self.keys.get("secret_key") and self.keys.get("webhook_secret"))

    def club_checkout_url(self, purchase_id):
        """Our own checkout page first (summary, code), which sends the buyer
        on to Stripe's."""
        return f"#/manager/pay/{purchase_id}"

    def charge(self, card_number):
        return False, "Pay on the card page.", ""

    def public(self):
        return {"provider": self.name, "label": self.label, "test_mode": self.test_mode, "hosted": True}

    def _call(self, method, path, params=None, idempotency_key=""):
        data = urllib.parse.urlencode(_form(params or {})).encode() if method == "POST" else None
        url = STRIPE_API + path + ("?" + urllib.parse.urlencode(_form(params or {})) if method == "GET" and params else "")
        request = urllib.request.Request(url, data=data, method=method, headers={  # noqa: S310  # always STRIPE_API, https
            "Authorization": f"Bearer {self.keys['secret_key']}",
            "Content-Type": "application/x-www-form-urlencoded",
            **({"Idempotency-Key": idempotency_key} if idempotency_key else {})})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310  # a fixed https address
                return json.loads(response.read())
        except urllib.error.HTTPError as e:
            try:
                error = json.loads(e.read()).get("error") or {}
            except ValueError:
                error = {}
            print(json.dumps({"stripe_error": e.code, "type": error.get("type"), "code": error.get("code"), "path": path}))
            # Card errors are the buyer's to read; anything else stays in the log.
            shown = error.get("message") if error.get("type") == "card_error" else "The card service didn't answer as expected. Try again in a minute."
            raise StripeError(shown, e.code, error.get("code") or "") from None
        except (urllib.error.URLError, TimeoutError):
            raise StripeError("The card service didn't answer. Try again in a minute.") from None

    def start_session(self, *, key, purchase_id, email, name, amount_cents, expires_at, success_url, cancel_url):
        """A one-time Checkout Session for one purchase. `key` is the
        idempotency key: the same key must come with the same values."""
        return self._call("POST", "checkout/sessions", {
            "mode": "payment",  # hosted: the default ui_mode
            "line_items": [{"quantity": 1, "price_data": {"currency": "usd", "unit_amount": int(amount_cents),
                                                           "product_data": {"name": name[:250]}}}],
            "client_reference_id": purchase_id,
            "metadata": {"purchase_id": purchase_id, "email": email},
            "payment_intent_data": {"metadata": {"purchase_id": purchase_id, "email": email}},
            "customer_email": email, "expires_at": int(expires_at),
            "success_url": success_url, "cancel_url": cancel_url,
        }, idempotency_key=key)

    def session(self, session_id):
        """The session as Stripe has it now, with the card's last 4."""
        return self._call("GET", f"checkout/sessions/{urllib.parse.quote(session_id)}",
                          {"expand": ["payment_intent.latest_charge"]})

    def expire(self, session_id):
        return self._call("POST", f"checkout/sessions/{urllib.parse.quote(session_id)}/expire")

    def refund(self, payment_intent, amount_cents, key, metadata=None):
        """A refund; `metadata` (purchase_id, email) comes back on its
        charge.refund.updated events, so a failed one is caught."""
        return self._call("POST", "refunds", {"payment_intent": payment_intent, "amount": int(amount_cents),
                                              "reason": "requested_by_customer", "metadata": metadata or {}}, idempotency_key=key)

    def get_refund(self, refund_id):
        return self._call("GET", f"refunds/{urllib.parse.quote(refund_id)}")

    def verify(self, raw_body, header):
        """The event, if `header` (Stripe-Signature) signs `raw_body` with
        the webhook secret and is recent; else None."""
        secret = str(self.keys.get("webhook_secret") or "")
        parts = [p.split("=", 1) for p in str(header or "").split(",") if "=" in p]
        stamp = next((v for k, v in parts if k == "t"), "")
        signed = [v for k, v in parts if k == "v1"]
        if not secret or not stamp.isdigit() or not signed or abs(time.time() - int(stamp)) > SIGNATURE_TOLERANCE_S:
            return None
        expected = hmac.new(secret.encode(), f"{stamp}.".encode() + raw_body, hashlib.sha256).hexdigest()
        if not any(hmac.compare_digest(expected, v) for v in signed):
            return None
        return json.loads(raw_body)


def raw_body(event):
    """A webhook's body as the bytes that were signed."""
    body = event.get("body") or ""
    return base64.b64decode(body) if event.get("isBase64Encoded") else body.encode()


PROVIDERS = {"mock": MockProvider, "stripe": StripeProvider}


def _make(name):
    cls = PROVIDERS.get(name)
    if not cls:
        return None
    made = cls()
    if getattr(made, "ready", lambda: True)():
        return made
    print(json.dumps({"payments": f"{name} has no keys: online payments off"}))
    return None


def provider():
    """The configured provider (PAYMENT_PROVIDER), or None: online payments
    off. Billing's: families paying their club (the mock until Connect)."""
    return _make(os.environ.get("PAYMENT_PROVIDER", ""))


def club_provider():
    """Buying clubs (sites/purchases.py): CLUB_PAYMENT_PROVIDER, else the
    same as Billing's."""
    return _make(os.environ.get("CLUB_PAYMENT_PROVIDER") or os.environ.get("PAYMENT_PROVIDER", ""))
