# Sponsor

![Sponsor workflow](sponsor.svg)

**Who:** anyone signed in who **bought a sponsorship** (built 2026-12-27).
A sponsor the club enters itself in Sponsors is still just a record; this
role is for the ones bought online.

**Tiles:** My Sponsorship (`#/sites/<id>/sponsor/sponsorship`).

**Decided (2026-12-26):** **nothing shows until the Admin approves it**:
the name, logo and link (so no one can pose as another business), the
message and each event. **A message or event can't be changed once
posted**, so nothing inappropriate can be swapped in after approval.

## Workflow

1. Sign up and verify the email (every payment needs a login).
2. Pick a sponsorship level on the club's website: a **Sponsor packages**
   block with Buy buttons on (`online`), or `#/club/<id>/sponsor`. Only
   levels with a price that haven't ended are for sale.
3. Give the business or family name and **pay** (the same checkout as the
   store; mock provider until Stripe). Email receipt.
4. **Name, logo and website link** (My Sponsorship). A change waits for
   approval again; the approved one stays until then.
5. Write the **sponsor message** (up to the level's message limit).
6. **Post events** (up to the level's event limit, within the
   sponsorship's dates).
7. **The Admin approves or rejects** each in **Tasks** ("Sponsor posts to
   approve"); nothing shows before. An approved event becomes a club-wide
   event on the schedule, "Sponsored by" them.
8. A message or event **can't be changed once sent**; a rejected one is
   written again as a new post.
9. Approved, they show on the website for the sponsorship's dates.

## Can see (read-only)

- Their sponsorship: level, dates, benefits, limits (My Sponsorship)
- What they sent and whether each is approved (My Sponsorship)
- What they've paid (My Sponsorship; receipts by email)

## Can't

- Change or delete a post after posting it.
- Post beyond the level's message and event limits, or outside its dates.
- See anything but their own sponsorship, posts and payments: no other
  sponsors and no club data beyond the public website.

How it works: the billing Lambda's `gift` "sponsor" checkout writes the
Sponsors row (`owner_email`, `approval` "pending", `listing_pending`) and
a Family index row (`kind` "sponsor") with the payment; the sponsors
Lambda's `sponsorship.py` serves `.../sponsorship` and the Admin's
`review`. Websites skip a row while `approval` is "pending"
(`shown_sponsors`, Preview.jsx).

Related: architecture.md, "Sponsors"; rendering.md, "Sponsor packages".
