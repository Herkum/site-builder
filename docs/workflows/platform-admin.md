# Platform Admin

![Platform Admin workflow](platform-admin.svg)

**Who:** people running Site Builder itself, not a club. Listed in
Terraform's `platform_admins` (terraform.tfvars). **Off today**: with the
list empty, new clubs publish without approval.

**Sees:** `#/platform`: every club's name, address, creator and Club
Managers, never club data.

## Workflow

1. **Get access**: add the email to `platform_admins` and apply.
2. **Platform Admin sign-in** (a link on the sign-in page, or `#/platform`):
   sign in with that verified email and land in **Platform**. Anyone else is
   told they aren't a Platform Admin. After an ordinary sign-in, Platform is
   in the account menu.
3. **Email: New club to approve** arrives when someone creates a club.
4. Review the club in Platform: name, address, who created it.
5. **Approve**: until then the club builds freely but Publish is refused.
6. **Make someone Club Manager of an existing club** (**+ Club Manager**, or
   the people icon on a club's row); they also become its Admin. They're
   emailed, and so are the club's other Admins. Refused if the club disabled
   their access.
7. **Let someone set up a club without paying** (Platform › Purchases ›
   **+ Free set-up**, by email; they're emailed how): one club each, as its
   Club Manager and Admin. The only other way to become a Club Manager is
   buying a club ([club-manager.md](club-manager.md)).
8. **See and manage Club Managers** (Platform › Club Managers): a row for
   each person and club, including those a club's Admin made; add or remove
   one. Removing takes only that role: they stay the club's Admin if they
   are one. If it was their only role there, they're off the club's staff.
9. **See each club's yearly subscription** (Platform › Clubs, Paid
   through: due, in its 30-day grace period, or stopped for not renewing;
   a stopped club is deleted a year after its year ended) and **every
   purchase and renewal** (Platform › Purchases), with free set-ups.
10. **Cancel a subscription** (a reason, emailed to its Club Managers: it
    can't be renewed, so it runs out; **Allow renewing again** undoes it)
    or **refund a purchase** (a reason, emailed to the buyer; the year it
    paid for is taken back when it's the club's latest; test mode moves no
    money).
11. **Take down** a site with a reason: it's unpublished, Publish is
    refused, and the club's admins get the reason by email. Data stays.
12. **Restore** when it's fixed; the club can publish again.

## Can see (read-only)

- Every club: name, address, creator (Platform)
- Approval and takedown status, with reasons (Platform)
- Every purchase, renewal, refund and free set-up (Platform › Purchases)

## Can't

- Open a club's data, pages or people other than its Club Managers (unless also staff of that club).

Related: architecture.md, "Abuse protection".
