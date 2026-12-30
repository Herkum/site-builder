# Visitor

![Visitor workflow](visitor.svg)

Visitors can browse the public website without signing in. To pay or
register, they must sign in with a verified email. They can then continue
as a [Supporter](supporter.md), [Parent](parent.md) or [Sponsor](sponsor.md).

## Workflow

1. Browse the club's public pages.
2. Choose **Give**, **Buy**, **Register** or a sponsorship package.
3. Sign in or create an account and verify the email address. Continue
   with the purchase, donation or registration.

## Can see (read-only)

- Schedule, scores, news, public rosters (Club website)
- Staff who chose to show, sponsors, programs (Club website)
- Store items, payment methods, sponsor packages (Club website)
- Privacy and cookie policies, club terms (Footer)

## Can't

- Donate or support, buy store items, buy a sponsorship, or register
  without signing in. Never anonymous (built: the billing Lambda refuses
  a checkout without a verified email).

## Related guides

- [Architecture](../architecture.md)
