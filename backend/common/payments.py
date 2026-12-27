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
"""

import os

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


PROVIDERS = {"mock": MockProvider}


def provider():
    """The configured provider (PAYMENT_PROVIDER), or None: online payments
    off."""
    cls = PROVIDERS.get(os.environ.get("PAYMENT_PROVIDER", ""))
    return cls() if cls else None
