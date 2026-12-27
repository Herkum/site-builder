# Visitor

![Visitor workflow](visitor.svg)

**Who:** anyone on the club's public website who **isn't signed in**.
Browses only. **Anyone paying for anything needs a valid login**: the
Give, Buy, Register and sponsor-package buttons ask them to sign in (or
create an account) first, and they continue as a
[Supporter](supporter.md), [Parent](parent.md) or [Sponsor](sponsor.md).

## Workflow

1. Browse: schedule and scores, news, rosters, staff, sponsors, programs.
2. Give, Buy, Register or a sponsor package: asked to **sign in or create
   an account** (verified email) first.
3. Signed in, they continue as a Supporter (gives or buys), Parent (joins
   and registers) or Sponsor (planned: buys a sponsorship).

## Can see (read-only)

- Schedule, scores, news, public rosters (Club website)
- Staff who chose to show, sponsors, programs (Club website)
- Store items, payment methods, sponsor packages (Club website)
- Privacy and cookie policies, club terms (Footer)

## Can't

- Donate or support, buy store items, buy a sponsorship, or register
  without signing in. Never anonymous (built: the billing Lambda refuses
  a checkout without a verified email).

Related: architecture.md, "Giving and the store".
