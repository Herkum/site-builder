# Platform Admin

![Platform Admin workflow](platform-admin.svg)

Platform Admins manage Team Manager across clubs. Terraform lists their
email addresses in `platform_admins`. When this list is empty, new clubs
can publish without approval.

The Platform workspace (`#/platform`) shows organizations and their clubs
with pending tasks and purchases (Management), bundles, default prices and discount codes. Access to a club's internal records
requires a separate club role.

## Workflow

1. **Get access**: add the email to `platform_admins` and apply.
2. Open [Platform Admin sign-in](https://team-manager.us/admin) and
   use that verified email to open **Platform**. Anyone else is
   told they aren't a Platform Admin. After an ordinary sign-in, Platform is
   in the account menu.
3. **Email: New club to approve** arrives when someone creates a club.
4. Review the club in Platform: name, address, who created it.
5. **Approve**: until then the club builds freely but Publish is refused.
6. **Make someone Club Manager of an entity** (Platform › Management: open
   it, **+ Club Manager**): Club Managers belong to the entity (decided
   2026-12-28), so they become Club Manager and Admin of **every club it
   has, and of any added later**. They're emailed, and so are each club's
   Admins. Refused if one of its clubs disabled their access. A club has no
   Club Manager of its own.
7. **Free set-ups** given before 2026-12-30 still work: one club each, as
   its Club Manager and Admin. No screen gives new ones. A person can also [buy a club](club-manager.md)
   or join an organization through an existing Club Manager.
8. **See and manage Club Managers** (Platform › Management: open an entity
   for its Club Managers and clubs); add or remove one there. Removing takes
   the role off every club of the entity, and Admin with it, always; with
   no role left they're off that club's staff. **The last one stays**: add another first. **Every
   club belongs to an entity**: moving one (the shield icon in Clubs; a
   bundle moves together) swaps its Club Managers for the new entity's,
   which needs one first. Entities from before take their clubs' Club
   Managers the first time Platform opens.
9. **See each club's yearly subscription** (Platform › Management, Paid
   through: due, in its 30-day grace period, or stopped for not renewing;
   a stopped club is deleted a year after its year ended) and **every
   purchase and renewal** (Management: an organization's purchases icon,
   or a club's Purchases tab). **Pending tasks**, the first column of
   Management, lists purchases and clubs to approve, approved purchases not
   paid, domains not registered, organizations with no Club Manager,
   renewals due and take-downs, with a **Summary** under it. A new club
   bought and not yet paid is a **Pending** row under its organization
   (or under a Pending organization the buyer named). Open one, review
   the buyer, plan and amount, then select **Approve** or **Decline**.
   Approved ones show **Pending payment** until paid.
10. **Cancel a subscription** (Management: open the club; a reason, emailed
    to its Club Managers: it can't be renewed, so it runs out; **Allow
    renewing again** undoes it) or **refund a purchase** (Management: open
    it from the club's or organization's purchases; a reason, emailed to the buyer, and the club's name typed out; the
    year it paid for is taken back when it's the club's latest; test mode
    moves no money).
11. **Take down** a site with a reason: it's unpublished, Publish is
    refused, and the club's admins get the reason by email. Data stays.
12. **Restore** when it's fixed; the club can publish again.
13. **Set what's sold**: default prices for each option (Platform › Default
    prices), preset bundles compared
    with them (Platform › Bundles; limit how many are sold, or disable one),
    add-ons, and discount codes for one customer or anyone.
    Pick and choose is always available when selling clubs. Approve each
    custom purchase or renewal before accepting payment.
14. **Change a club's settings by hand** to put something right (Management:
    open the club, Settings): its name, bundle and limits, or paid-through
    date. Review the changes, give a reason and type the club's name. It's
    kept in the club's History and its Club Managers are emailed.

15. **Track what happened** (Platform › Log): every approval, decline,
    check or cash payment, refund, take-down and other Platform Admin
    action, with its reason, and every email the platform sent (approvals,
    declines, receipts, renewal and deletion notices, plan-limit warnings),
    with who it went to and when. Filter by approvals and declines, admin
    actions or emails; open a line for everything on it.

## Can see (read-only)

- Every club: name, address, creator (Platform)
- Approval and takedown status, with reasons (Platform)
- Every purchase, renewal, refund and free set-up (Platform › Management)

## Can't

- Open a club's data, pages or people other than its Club Managers (unless also staff of that club).

## Related guides

- [Architecture](../architecture.md)
