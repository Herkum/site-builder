# Possible future modules

These ideas are separate from the [roadmap](../TODO.md). Each would need
a scope, a cost estimate and a decision to proceed.

## Scouting reports

- Let coaches or Admins attach notes, PDFs and images to scheduled games.
- Limit access to the team's players and authorized staff. Decide whether
  parents should also have access.
- Use private storage and short-lived download links. Check team membership
  before issuing a link.
- Support replacing and deleting reports, with optional team notifications.

## Social posting

- Publish news, photos and links to the club website and connected accounts.
- Evaluate Instagram, Facebook and X. Confirm account requirements,
  permissions, app review, media restrictions and pricing before planning
  each integration.
- Use per-club OAuth credentials, encrypted token storage, token refresh,
  scheduled posts and a publishing history for each platform.

## Storefront (added 2026-12-25)

The existing Store supports up to 30 items, one price per item, size and
color choices, and sales windows. Signed-in customers can check out with
store items and registrations in the same cart. Store sales appear in the
ledger without affecting family balances.

Possible extensions include the following.

- Catalog: categories, several photos, each size and color with its own
  price and stock (sold out per variant), many more than 30 items.
- Checkout: coupon codes
  (Discounts `applies`), sales tax, guest checkout or sign-in only (sign-in
  only today).
- Fulfillment: pickup at a club Location or shipping (address, rates);
  order statuses (paid, packed, ready, picked up, shipped, refunded) with
  emails; staff order list, packing list and CSV; partial refunds.
- Pre-orders: collect orders until a date, then one bulk order to the
  supplier with size totals.
- Print-on-demand option (a vendor such as Printful): the vendor prints
  and ships, so no stock; needs its API and a webhook.
- A storefront page (`<slug>/store/`) with item pages, beyond the Store
  block.
- Needs real payments first (Stripe Connect, TODO.md) and a new role or
  Accounting for orders.

## Shared addresses for schools and organizations

Clubs already have [individual subdomains and custom domain options](aws-and-deploy.md#custom-domains).
A school could also list its clubs under one address, with separate paths
such as `newbury-park.team-manager.us/football/` and
`newbury-park.team-manager.us/basketball/`.

- Use the existing organization record to group clubs. Each club would
  retain its own staff, families, billing records and published pages.
- Reserve organization subdomains alongside club subdomains. Decide
  whether club paths must be unique globally or only within a school.
- Map the hostname to the organization in the CloudFront function, then
  route each path to the corresponding club. Update the renderer's base
  path and preserve existing links through redirects.
- Decide who can approve new clubs under a school's address and whether
  schools can use a custom domain. The school's landing page could list
  each club's name, icon and link.

## Traffic spikes and cost controls

The [API configuration](../infra/api.tf) sets a default throttle of
50 requests per second with a burst limit of 100. Several routes have
lower limits. Heavy traffic can affect other clubs and increase costs.

1. Evaluate a monthly AWS Budget alert and choose recipients and a threshold.
2. Compare current CloudFront pricing options for the editor, published
   sites and multi-tenant distribution. Verify eligibility, cache policy
   requirements and web application firewall support for each distribution.
3. Consider caching published pages for one minute. Determine whether clubs
   can tolerate that delay after publishing and how to handle takedowns.
4. Evaluate Lambda concurrency limits and per-client rate limits. Measure
   their impact on legitimate traffic before choosing thresholds.

For pricing research, see the [CloudFront pricing plan guide](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html).
