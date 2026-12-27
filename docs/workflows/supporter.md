# Supporter

![Supporter workflow](supporter.svg)

**Who:** someone **signed in with a verified email** who has no role in
the club: they give or buy from the club's website. Every financial
transaction needs this login (disabled emails can't). A Parent or Sponsor
who gives or buys does it the same way.

## Workflow

1. **Create an account** and verify the email, or sign in.
2. **Donate** (non-profit clubs) or **support** the club (Payments
   block's Give online).
3. **Buy store items** (Store block's Buy).
4. **Buy a sponsorship** (a Sponsor packages block's Buy, `#/club/<id>/sponsor`):
   becomes a [Sponsor](sponsor.md).
5. **Email receipt** (a non-profit's says no goods or services were
   given, with its EIN).

## Can see (read-only)

- Their receipts (by email)
- The public website, like a [Visitor](visitor.md)

## Can't

- Anything in the club beyond paying: no family, team or staff screens.

Related: architecture.md, "Giving and the store".
