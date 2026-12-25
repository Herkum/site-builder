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
ledger `sale` outside every balance).

- Catalog: categories, several photos, sizes and colors as variants with
  their own price and stock (sold out per variant), items on or off by
  date (spirit-wear windows), many more than 30 items.
- Cart and checkout: several items in one order, quantity, coupon codes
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
