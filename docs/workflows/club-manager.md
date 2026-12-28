# Club Manager

![Club Manager workflow](club-manager.svg)

The Club Manager **pays for clubs and manages their Admins**, nothing else
(decided 2026-12-26, built 2026-12-27): no messages, no email or texts, no
running the club. You become one only by **buying a club** or when a
**Platform Admin** assigns it (a club, which also makes you its Admin, or a
free set-up). Since a Club Manager is the Admin of each of their clubs,
they run it as its Admin.

## Workflow

1. **Buy a club** (off until `club_yearly_price` is set): on the sign-in
   page, create an account (verify the email), pick the club's name and
   address, and pay for a **year**. That makes you its Club Manager and
   Admin. **Club Manager sign-in** opens **My Clubs**, where you buy more
   the same way. Test cards only until Stripe.
2. Or a **Platform Admin** makes you Club Manager of an existing club
   (Platform › Club Managers; you're its Admin too), or lets you set up a
   club without paying (Platform › Purchases › Free set-up). Only Club
   Managers create clubs: with a price set, by buying one; without, someone
   already on a club's staff must be a Club Manager somewhere.
3. **Become the Admin** of each club you buy or a Platform Admin assigns
   you.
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
7. **Nothing else** in Edit Access: no other roles, profiles or disabling;
   Club Manager itself is never granted or removed there.

## Can see (read-only)

- Their clubs, what each is paid through, and what they've paid (My Clubs)
- Each club's staff, in Edit Access

## Can't

- Anything else as Club Manager: messages, email or texts, other roles,
  Club Info, teams, families, programs, registrations, Billing, Tasks.
  They do those as the club's Admin.

Related: access.md; architecture.md, "Clubs, staff, and roles" and
"Buying a club".
