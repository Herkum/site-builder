# Team Manager roadmap

Open work only. What's built is described in
[docs/architecture.md](docs/architecture.md) (and Git history); legal
follow-ups are in [docs/legal.md](docs/legal.md); ideas for later in
[docs/future-modules.md](docs/future-modules.md).

## Product decisions

- Each site is one club. Clubs start from a template; saving club data
  refreshes published blocks that use it; page and theme changes need
  Publish.
- One verified email works across clubs and sign-in methods. Home combines
  the tools for all of a person's roles in the selected club.
- Roles and permissions: [docs/access.md](docs/access.md). Admins do
  everything in a club, Billing included; Accounting is the money-only role
  (decided 2027-01-01).

## Open decisions

- [ ] **Families' payments on Stripe**: Stripe Connect (each club paid
      directly) or the platform's account. Decides how family Billing, Cart,
      gifts, the store and sponsorships leave the mock provider.
- [ ] **SMS provider**: SNS/End User Messaging or Twilio. US texting needs
      10DLC registration (days to weeks): start early.
- [ ] **Game attendance** (added 2026-12-27): parents or players 13+
      answer going / not going / maybe per game; coaches pick the game-day
      roster. To decide: practices and events too, reply deadline and
      reminders, whether the roster is shared, whether Team Managers or
      Team Parents pick it.

## Refactor into five components (started 2027-01-01)

Copy each component's code into its own directory, test the copy, switch
over, then remove the old code: one component at a time. Each plan has its
inventory and checklist.

- [Common](common/README.md): code shared by the components (pieces, never whole screens)

1. [Platform Admin](platform-admin/architecture.md): **live since 2027-01-01** (steps 1-5); step 6, removing the old code, after it has run a while
2. [Club Manager](club-manager/architecture.md): **live since 2027-01-01** (steps 1-5); step 6, removing the old code, after it has run a while
3. [Team Manager (the club app)](team-manager/architecture.md): **live since 2027-01-02** (4 sub-parts, steps 1-5); step 6 after it has run a while
4. [Payment Processing](payment-processing/architecture.md)
5. [Website Marketing and Online documentation](website-marketing/architecture.md)

## Open work by component

### Platform Admin

- [ ] Terraform state to S3 (`infra/state-bootstrap` is ready;
      docs/aws-and-deploy.md).
- [ ] Email through SES instead of the SNS test inbox and Cognito's
      built-in sender (~50/day), before real traffic (every component's
      emails go through `common.send_email`).
- [ ] The club-domains CloudFormation stack keeps offering a
      description-only change that CloudFormation doesn't apply (harmless).

### Club Manager

- [ ] Limit warnings list album space in S3 for every club each day: a
      stored count would scale better (`manager.limits_daily`).

### Team Manager (the club app)

- [ ] Invite emails reach real recipients (needs SES); Team Parent invites.
- [ ] Registration confirmation emails to real recipients (needs SES).
- [ ] Bulk email via SES (out of the sandbox; bounces and complaints feed
      `email_suppressed`).
- [ ] Bulk SMS once a provider is chosen (STOP/HELP, opted in only, a cost
      estimate first).
- [ ] Per-recipient delivery status; large sends queued per batch (SQS).
- [ ] Version history for pages beyond the session's undo/redo.

### Payment Processing

- [x] Buying clubs through Stripe Checkout (2027-01-01; webhook live,
      sandbox keys, browser test `stripe.spec.js`).
- [ ] Family Billing, Cart, pay at registration, gifts, the store and
      sponsorships on Stripe (after the Connect decision above).
- [ ] Autopay and monthly gifts.
- [ ] Club payouts and risk (Stripe Connect): docs/legal.md.
- [ ] Live Stripe keys (`set_stripe_keys.py --live`) when going live.

### Website Marketing and Online documentation

- [ ] Nothing open yet: the plan's inventory comes first.
