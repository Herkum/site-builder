# Accounting

![Accounting workflow](accounting.svg)

**Who:** staff with the Accounting role, granted only by an **Admin**
(never Club Managers). Money, and deciding
registrations. **The only role that changes Billing** (Admins read it;
since 2026-12-27), so an Admin who handles money is also given Accounting.

**Tiles:** Tasks (registrations and money), Registration (accept,
waitlist, decline, notes, discount codes; programs and fees read-only),
Billing.

## Workflow

1. An Admin adds you with Accounting in Edit Access.
2. Invite email; sign in.
3. Read programs and their **fees** (only the Admin sets fees, since
   2026-12-27).
4. **Discount codes**: percent or amount, programs, last day, total and
   per-family uses; also usable on bills.
5. Read registrations; the Billing column shows what's paid.
6. **Accept, waitlist or decline registrations** (accepting puts the
   child on the team you pick and bills the fee), and keep staff notes.
7. **Bill** one family, a team (one charge per player) or every family.
8. Record **payments, credits, refunds**; fix wording or **void** with a
   reason (nothing is deleted).
9. **Recurring bills** and **overdue reminders** (Billing › Recurring &
   reminders).
10. **Receipts**, CSV export, store sales and gifts, parents' **carts**.
11. **Tasks**: registrations to review, waitlisted with room, overdue
    balances, refunds to decide.

## Can see (read-only)

- Programs, with their fees (Registration)
- Seasons (Registration › Seasons)
- Families (for registration and billing) (Registration, Billing)
- Club Info, teams, public rosters (Club data)
- Their own club announcements (Messages)

## Can't

- **Program details and fees** (Registration): name, season, dates,
  divisions, capacity, waivers, questions, donation ask, invite list are
  the Admin's and Club Manager's; fees the Admin's.
- **Add, move or delete registrations**: Admins and Club Managers.
- **Families**: add or edit families, children or contacts, or approve
  families that joined online (the Parents screen, which Accounting
  doesn't have; it sees families only in Registration and Billing).
- **Teams and players**: teams, rosters, coaches, Team Parents.
- **Club Info**: including payment methods and the store, which only the
  Admin changes.
- **Staff and roles** (Edit Access), the **website** (Web Builder,
  Content, Sponsors), **volunteer sign-ups**, and team messages (it gets
  only its own club announcements).

## Built 2026-12-27

- **Only the Admin sets fees** (program, division, monthly, registration;
  `may_set_fees` in the registrations Lambda, `canSetFees` in
  RegistrationAdmin).
- **Accounting accepts, waitlists and declines** and keeps notes
  (`ACCOUNTING_FIELDS`, `canDecide`), with those Tasks.

Related: architecture.md, "Billing", "Registration".
