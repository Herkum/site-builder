# Legal and compliance (open)

Items that need counsel, a policy, an agreement or a business decision
rather than code alone. Engineering items (audit log, abuse limits, email
and texting rules, per-contact opt-in, per-club uploads) are in TODO.md and
docs/architecture.md. None of this is legal advice: have counsel review.

## Before a public launch

- [ ] **Under-13 sign-in (COPPA)**: a parent's "Allow my child to sign in"
      (`sign_in_allowed`) is lighter than COPPA's verifiable parental
      consent. Have counsel check it; consider sign-in for 13+ only until
      then (`SIGN_IN_AGE` in common.py and the family Lambda).
- [ ] **Minors' data**: collected from parents, visibility limited (done in
      code: docs/architecture.md, Player and family permissions); the
      platform privacy policy says so.
- [ ] **Counsel review of the platform privacy policy** (`PRIVACY_POLICY`
      in both renderers, every site's `legal/privacy/`, drafted 2026-12-25
      from what the code does; clubs no longer write their own). Check
      COPPA wording, the controller/processor split with clubs, and
      retention claims; update both copies together (the parity test
      checks them).
- [ ] **Platform terms of service** (between Site Builder and the clubs).
      Clubs' own terms pages exist (Club Info), as do Site Builder's
      privacy and cookie policies.
- [ ] **Photo consent for minors**: player photos are public on published
      sites; no record of a parent's consent. Decide on a consent checkbox
      (and who may upload) with counsel.
- [ ] **Club account terms**: what a person accepts when they open an
      account to create clubs and become an Admin (the separate club
      sign-up workflow), and the takedown policy it enforces.

## Before real money moves (Stripe Connect)

- [ ] **Merchant Services Agreement** each club accepts before taking
      payments: explicit right of setoff (deducting from payouts) and an
      ACH debit authorization for anything payouts and the reserve don't
      cover. Counsel writes it; record who accepted, when, and which
      version.
- [ ] **Rolling reserve**: 10% of every transaction held 90 days, then
      released to the club; platform-wide. Show held amounts and release
      dates on the dashboard.
- [ ] **Netting from pending payouts**: refunds and chargebacks come out of
      the club's unsettled balance first (a $500 day with a $50 refund pays
      out $450), then the reserve.
- [ ] **FBO (For Benefit Of) ledger**: each club's exact balance (pending,
      reserve, available, paid out, owed) kept separate from the platform's
      operating funds, every entry traceable to a Stripe event.
- [ ] **Donation receipts** for non-profit clubs (Club Info `nonprofit`,
      `ein`): IRS wording, and a written acknowledgment for gifts of $250+.

## Messaging

- [ ] **Texting (10DLC)**: brand and campaign registration with US carriers
      through the chosen SMS provider (days to weeks); the consent wording
      it approves must match what the app records.
- [ ] **CAN-SPAM** for bulk or optional email: confirm which club emails
      count as commercial; physical address and unsubscribe are in code.

## Data

- [ ] **Retention**: how long deleted player files, file logs, the audit
      log, ended family accounts and payment records are kept (today: until
      the club is deleted; messages 90 days after the season).
- [ ] **Analytics disclosure**: per-club Google Analytics / Meta Pixel need
      a privacy and cookie notice mention before they're offered.
