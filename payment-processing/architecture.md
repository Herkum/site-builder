# Payment Processing

**Status: waiting** (after Platform Admin; TODO.md). Inventory only: the
checklist is filled in when this component becomes active.

Taking money and giving it back: the providers (`mock`, Stripe), checkout
sessions, test cards, webhooks, recording a payment exactly once, refunds,
and the keys. Not what is being bought (Club Manager, the club app) or who
decides (Platform Admin): they call into this component.

## Where the code is today

### Backend

| Where | What |
| --- | --- |
| `backend/common/payments.py` (241 lines) | `MockProvider`, `StripeProvider` (REST with urllib: sessions, expire, refunds, webhook signature), `provider()`, `club_provider()`, keys from `/site-builder/stripe-keys` |
| `backend/functions/sites/purchases.py` | `_pay`, `_stripe_checkout`, `_stripe_reuse`, `_close_stripe`, `_record_stripe`, `_paid_already`, `_refuse_stripe`, `_session_ended`, `_refund_update`, `stripe_webhook`, the Stripe call in `refund` (~450 lines, mixed with buying) |
| `backend/functions/sites/handler.py` | `POST /stripe/webhook` (public), `POST /purchases/{id}/pay` |
| `backend/functions/billing/handler.py` (1,293 lines) | families' and givers' checkouts (mock only): `_checkout`, `_cart_checkout`, `record_payment`, `_gift_entries`, `_gift_receipt`, `.../checkout/{id}/pay`, `.../give/checkout/{id}/pay` |

### Frontend

| Where | What |
| --- | --- |
| `components/Billing.jsx` | `TestCardForm` (the mock's card page, also used by My Clubs), `MockCheckout`, `PayModal` |
| `components/MyClubs.jsx` | `HostedCheckout` (Continue to payment: Stripe), `FreeCheckout` (100% off) |
| `components/Cart.jsx`, `Give.jsx` | start checkouts (mock) |

### Infra, scripts, tests

- `infra/stripe.tf` (the `stripe-keys` parameter, `stripe_webhook_url`),
  `infra/variables.tf` (`payment_provider`, `club_payment_provider`),
  `infra/lambda.tf` (env and IAM for the keys), `infra/api.tf` (the webhook
  route and its throttle).
- `backend/scripts/set_stripe_keys.py`.
- Backend tests: **none for Stripe** (no test of `StripeProvider`,
  `_record_stripe`, the webhook or a Stripe refund). Mock payments are
  tested in `test_purchases.py` and `test_handlers.py` (billing).
- Browser: `e2e/roles/stripe.spec.js` (one club bought on Stripe's page and
  refunded; one payment a run, Stripe's CAPTCHA), `supporter.spec.js` and
  `sponsor.spec.js` (mock card page, `payTestCard`).

## Checklist (first items; the rest when active)

- [ ] **Backend tests for the Stripe path before any copy**: a fake
      `StripeProvider` in the test fakes; a session started and reused; the
      webhook and the buyer's return landing together (recorded once); a
      wrong total refunded automatically; an expired session giving the
      address back; a refund recorded only when Stripe accepts it;
      `charge.refund.updated` failing later. These cover the add-on, plan
      change and renewal paths the browser test can't pay for.
- [ ] Split `purchases.py`: the Stripe functions in their own module
      (shared folder, decided with Platform Admin's step 3).
- [ ] Then the copy / test / switch / remove steps as in
      [Platform Admin](../platform-admin/architecture.md#checklist).
