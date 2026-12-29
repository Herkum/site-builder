# Club Manager

![Club Manager workflow](club-manager.svg)

The Club Manager **pays for clubs and manages their Admins**, nothing else
(decided 2026-12-26, built 2026-12-27): no messages, no email or texts, no
running the club. **Club Managers belong to the entity** (the organization:
a business, school or non-profit; decided 2026-12-28): each is Club Manager
and Admin of **every club it has**, now and later. You become one by
**buying a club** (its organization's), when a **Platform Admin** or
another of its **Club Managers** adds you, or by a free set-up. Since a
Club Manager is the Admin of each of their clubs, they run it as its Admin.

## Workflow

1. **Buy a club** (off until a plan is on sale, Platform › Plans): on the sign-in
   page, create an account (verify the email), pick the club's name and
   address, and pay for a **year**. That makes you its Club Manager and
   Admin. **Club Manager sign-in** opens **My Clubs**, where you buy more
   the same way. Test cards only until Stripe.
   Buying, pick one of **your organizations** (the club goes straight in
   it, with its other Club Managers) or name a new one.
2. Or a **Platform Admin** (Platform › Entities) or one of the
   organization's Club Managers (My Clubs › **Organizations**) adds you as
   its Club Manager, or a Platform Admin lets you set up a
   club without paying (Platform › Purchases › Free set-up). Only Club
   Managers create clubs: with a price set, by buying one; without, someone
   already on a club's staff must be a Club Manager somewhere.
3. **Become the Admin** of each club you buy or a Platform Admin assigns
   you.
   On a plan with a **range of clubs** (e.g. 2–6), the price is per club:
   pick how many at checkout and pay for that many; set the others up in
   My Clubs. **Add clubs** during the year (up to the plan's most) for the
   rest of the year, and pick the number again at each renewal (never
   fewer than you've set up).
   **Change plan** moves a paid club (a bundle: all its clubs) to a bigger
   plan now: you pay the difference for the rest of the year and it renews
   on the new plan. A cheaper plan waits for the renewal.
   Every Club Manager of the organization can set up a bundle's clubs,
   add clubs and renew it, and sees what's been paid and by whom. Only
   Site Builder's Platform Admins move a club to another organization.
4. **Pay for each club every year**: My Clubs shows what each is paid
   through, and **Pay** from 60 days before; receipts are under Payments.
   It doesn't renew by itself. Not renewed: a **30-day grace period**
   (everything works; a Renew email), then the club is **stopped**: the
   site is unpublished and **everything stops**: no one in the club
   (staff, parents, players) can use it, and no messages, reminders or
   bills go out. Home says so, and only renewing in My Clubs turns it all
   back on (the data is kept; publish again). **A year without renewal,
   the club is deleted** (its audit log archived first); you're **emailed
   30 days and 7 days before**. A Platform Admin may cancel a subscription
   (it can't be renewed then) or refund a payment.
5. **Add a club's Admins** (Edit Access: Admin is the only role offered).
6. **Remove a club's Admins** (take the role away, or delete an Admin-only
   row). The last Admin always stays.
7. **Add and remove your organization's Club Managers** (My Clubs ›
   Organizations: open one). Each gets every club of it; removing takes them
   off all of them. The last one stays.
8. **Nothing else** in Edit Access: no other roles, profiles or disabling;
   Club Manager itself is never granted or removed there, and a Club
   Manager's Admin role can't be taken away there.

## Can see (read-only)

- Their clubs, what each is paid through, and what they've paid (My Clubs)
- Each club's staff, in Edit Access

## Can't

- Anything else as Club Manager: messages, email or texts, other roles,
  Club Info, teams, families, programs, registrations, Billing, Tasks.
  They do those as the club's Admin.

Related: access.md; architecture.md, "Clubs, staff, and roles" and
"Buying a club".
