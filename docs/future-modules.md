# Possible future modules

Ideas kept out of TODO.md: each would be its own module, if built at all.
Nothing here is planned.

## Scouting reports (team members only)

- A team's coach (or admin) uploads a report (PDF/images) and/or notes
  per scheduled game; players on that team can view it (parents too?).
- Private: never published; a private bucket served by short-lived
  presigned GETs after checking roster or staff.
- Replace/delete; optional team notification.

## Social posting (moved from TODO.md, 2026-12-25)

- Compose once (text, photos, link) to the site's news plus connected
  accounts.
- Instagram: Graph API with a Business/Creator account linked to a
  Facebook Page, Meta app review (start early), media required. Facebook
  comes almost free.
- X: paid API tier; check pricing first.
- Per-club OAuth, encrypted tokens (Secrets Manager/KMS), refresh;
  scheduled posts and per-platform history.

## Storefront (added 2026-12-25)

A full shop, growing out of today's Store (Club Info › Store, up to 30
items, one price each, a Buy button, signed-in buyers, recorded as a
ledger `sale` outside every balance). Sizes and colors to pick from,
start and end dates (spirit-wear windows), and one
cart for store items and registrations, came 2026-12-26.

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

## Website addresses and schools (added 2026-12-26)

Today every site is a folder on the sites CloudFront address
(`d32521faw7s6yt.cloudfront.net/<slug>/`). The club would pick its address
in Club Info › Web & social (Admins only), instead of only typing its Main
website:

1. **Part of a school**: `newbury-park.<domain>/football`,
   `newbury-park.<domain>/basketball`. For a school with several clubs.
2. **Its own subdomain**: `rowdy-bulldogs.<domain>`.
3. **Its own domain, in Route 53** (our AWS account): the app adds the DNS
   records itself.
4. **Its own domain, at another provider**: the app shows the records to
   copy, and a Check button. A root domain (no `www`) can't be a CNAME at
   every provider: use `www` and forward the root to it.

A **School** is new: a name, a subdomain, and the clubs in it.

- A club's folder name is unique within its school (slugs are unique across
  the whole app today, and fixed at creation).
- Schools and clubs' own subdomains share one list of names.
- Clubs in a school share only the address: staff, families, billing and
  website stay separate.
- The school's own address lists its clubs (icon, name, link).
- A school could have its own domain later (options 3 and 4).

How it might be built:

- One wildcard certificate (`*.<domain>`, ACM in us-east-1) and Route 53
  records cover options 1 and 2. Clubs' own domains: CloudFront SaaS Manager
  (a multi-tenant distribution, a tenant and managed certificate per
  domain); its Terraform resources need a recent AWS provider.
  It can't be on a CloudFront flat-rate plan (see Traffic floods and cost).
- Pages are published with `/<slug>/` in every link, so a new address means
  a new base path and a republish. Old addresses redirect.
- Published sites stay on a different origin from the editor's.

To decide first:

- The application's domain, and whether it's in Route 53 in the same AWS
  account.
- Who approves a club joining a school: an Admin of a club already in it
  (suggested), or the platform admins. Without approval, anyone could
  publish under a school's name.

## Traffic floods and cost (added 2026-12-26)

A DoS attempt probably wouldn't take the published sites down (static files
on CloudFront, AWS Shield Standard), but nothing caps what it costs: they're
pay-as-you-go per request and per GB. The API is capped at 50 requests a
second (burst 100, `infra/api.tf`), shared by everyone, so a flood there
could lock people out of the app. There is no AWS budget, alarm or WAF in
Terraform.

Rough cost (typical US prices, not checked): 100 million page requests about
$100; 10 TB of downloads, e.g. one video over and over, about $800; the API
at its cap for a month about $130 plus Lambda and DynamoDB.

In this order:

1. **Spending alert**: an AWS Budget that emails when the month passes an
   amount (Terraform). It warns; it doesn't stop charges.
2. **CloudFront flat-rate plan** for the sites distribution, and maybe the
   app's: no overage charges, WAF and per-IP rate limiting included. Free: 1M
   requests and 100 GB a month, 3 per account; Pro: 10M and 50 TB, $15 a
   month. Well over it for months, AWS may slow the site instead of billing.
   - First replace `forwarded_values` and the TTLs in `infra/s3_sites.tf` and
     `infra/s3_app.tf` with cache policies: plans don't support them.
   - A WAF web ACL per distribution (not shared), then pick the plan in the
     AWS console (or CLI).
   - Not for AWS Free Tier accounts or multi-tenant distributions (clubs' own
     domains, above).
3. **Cache pages for about a minute**: they're `no-cache` now
   (`publish/handler.py`), so every view also asks S3. A published change
   would then take up to a minute to show.
4. Maybe: a concurrency limit on the Lambdas, and a WAF rate limit in front
   of the API (through CloudFront; an HTTP API can't have one itself).

To decide first: the monthly amount for the alert, Free or Pro, and whether
a minute's delay after publishing is fine.

Sources: AWS docs, "CloudFront flat-rate pricing plans"
(docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html),
read 2026-12-26. Check prices and limits again before building.
