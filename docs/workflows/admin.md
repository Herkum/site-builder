# Admin

![Admin workflow](admin.svg)

Admins manage club operations. An Admin or Club Manager can grant the
Admin role. Every Club Manager also holds this role in each club their
organization owns. The last Admin must retain access.

**Tools** include Tasks, Activity, Club Info, Web Builder, Content, Sponsors,
Players, Parents, Teams, Registration, Messages, Team Albums, Volunteer
Sign-up, Store, Billing and Edit Access. Updating Billing requires Accounting.

## Workflow

1. Create a club through **New club** or **Buy a club**, depending on
   the plans on sale. Choose a name and permanent slug. The default
   account limit for free clubs is three.
2. Creating a club grants Club Manager and Admin access. The Admin role
   alone does not grant permission to create another club.
3. Starter pages are made (Home, About Us, Schedule, News & Events,
   Sponsors, Team Store, Donate, Register). With platform approval on,
   Publish waits for a Platform Admin.
4. **Club Info › Overview**: name, description, logo, email, phone,
   addresses, website, time zone, sport, nonprofit status and EIN.
   Use **Club Info › Web address** to [connect or register a domain](../aws-and-deploy.md#custom-domains)
   when the plan allows it.
5. **Club Info**: social links, terms (the privacy and cookie policies are from
   team-manager.us), analytics IDs, how long deleted files are kept.
6. **Payment methods** (Club Info › Payments): Venmo, PayPal, Zelle, Cash
   App, check, link, with QR codes. Admin-only.
7. **Populate the Store** (Transactions › Store): up to 30 items with name,
   price, description and picture, each on or off. Admin-only.
8. **Add staff and assign roles** (Edit Access), other Admins included:
   one or more roles each; each new person gets an invite email.
9. **Seasons and teams** (Teams): teams per season and division, coaches,
   Team Parents, Players + Coaches for older teams.
10. **Players and families** (Players, Parents): rosters, families,
    contacts; new sign-in emails get an invite. Approve families that
    joined online.
11. **Create programs** (Registration): divisions on teams, camps or
    clinics; capacity; dates.
12. Fees, waivers, questions, donation ask, **discount codes**,
    invite-only lists.
13. **Open** the program; **accept** registrations (fee billed to the
    family), waitlist or decline.
14. **Sponsors**: logo, level, message, website, start and end dates;
    drag to reorder.
15. **Sponsor levels**: price, description, benefits, event and message
    limits, when each is offered.
16. **Approve or reject sponsors' logos, website links, messages and
    events** before they show (Tasks; Sponsors marks one bought online);
    once posted they can't be changed. An approved event goes on the
    club's schedule.
17. **Approve team photos** that Team Parents upload before they go
    public (Tasks: Approve or Reject). **Team Albums**: read every team's,
    remove anything.
18. **Send messages** to the club or any team; read every team's
    messages and remove any.
19. **Tasks** (what needs doing) and **Activity** (who changed what).

Also: Web Builder and Content (same as those roles), Volunteer
Sign-up for every team, Disable access, delete the club.

## Can see (read-only)

- Activity: who changed what, when (Activity)
- Every team's messages and one-to-one messages (remove any; post only as a member) (Messages)
- Everyone's email and text choices (can record written text consent)
- Billing: statements, payments, totals, carts (Billing; changing it is
  Accounting's: add that role to yourself to record payments)
- Who has signed in, and when (Parents)
- Under-13 sign-in approvals (parents decide) (Players)

## Role boundaries

- Admins can view Billing. To record payments, issue credits, void entries
  or manage recurring bills, an Admin also needs Accounting.
- Admins grant club staff roles through Edit Access. Manage Club Manager
  access through the [organization](club-manager.md). Club Managers can
  also add and remove Admins.

## Related guides

- [Access and permissions](../access.md)
- [Architecture](../architecture.md)
