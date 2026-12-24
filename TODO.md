# TODO

Roadmap. One site = one club. "Admin" = club staff in the editor;
"parents"/"players" = members signing in from the club's site.

## Decided

- Sports-club platform, not a generic builder (2026-12-10): club template,
  teams/seasons as core data, static data blocks republished on save.
- One Cognito account for everyone; the site's "Sign in" opens this app's
  portal (2026-12-11).
- Roles: Admin, Web Builder, Content Editor, Coach (staff); Parent, Team
  Parent, Player (family). Home shows one set of tiles per club.

## Open decisions

- [ ] **Payment provider**: recommend Stripe (Billing for schedules,
      invoices, coupons, cards; no PCI scope).
- [ ] **SMS provider**: SNS/End User Messaging or Twilio. US texting needs
      10DLC registration (days to weeks): start early.
- [ ] **Have counsel check the under-13 approach**: a parent's "Allow my
      child to sign in" is lighter than COPPA's verifiable consent. Consider
      13+ only until checked.

## Done (details in docs/)

Teams, seasons, staff and roles, club template; family portal and Sign-in
links; Club Info with `{{club.*}}` tags, privacy/terms pages, payment
methods and the Payments block; Edit Access with disable/enable; player
profiles, guardians, and player files with logs; News, Schedule (grid,
locations, calendar), Schedule & News block; sponsors (levels, dates,
Spotlight, beside Content); photo albums with MediaConvert video; staff
profiles; Content, Image, Video, Custom HTML, Staff, Roster blocks;
Markdown; Web Builder (outline, inline editing, undo, autosave with
conflicts, publish review, templates); Website Style (colors, fonts, text
styles, layout, header settings, footer, menus with drop-downs and
dividers, external-link pages, table of contents); automatic and nightly
republishing; dev impersonation.

## Members and portal

- [x] Parent portal: My Family and Registration use the Players directory
      layout; a child may register for several divisions of a program.
- [ ] Portal tiles still "Coming soon" (`workspaces.js`): Volunteer Sign-up
      (Admin, Team Parent, Parent), Billing
      (Admin). Remove `soon` when each ships.
- [ ] Invite emails when someone is added (staff, guardians, team parents);
      needs SES.
- [ ] Show admins which guardian emails have signed in (catch typos).
- [ ] Team Parent extras: team messaging (§Messaging), sign-up sheets.
- [ ] Let staff edit their own profile.
- [ ] Guardian extras: preferred contact method, emergency-contact flag.
- [ ] Player files retention: how long deleted files and the log are kept
      (today: until the club is deleted); allow deleting a player whose
      files are deleted?
- [ ] One player across teams/seasons (today a row per team): link rows to a
      person record.
- [ ] SMS/email opt-in per contact (needed for messaging).

## Public website

- [ ] Club time zone: "today" is UTC (rolls over 4-5pm Pacific). Store a
      zone per club; run the nightly check per zone.
- [ ] CSV import for a season's games.
- [ ] Own store on Stripe Checkout, if clubs need it (today: link out).
- [ ] **Donate / pay on the site (next)**: Stripe Connect (Express
      onboarding from Club Info); one-time and monthly donations and support
      payments via Checkout on the club's account; webhooks, receipts,
      refunds in Stripe.
- [ ] **Player Registration** (Parent portal action, as Jersey Watch sites
      require an account). Done: programs with divisions (team, fee,
      capacity), parents pick or add a child, admins accept (onto the team),
      waitlist, or decline, fees marked paid by hand. Still open: waivers and
      extra questions, invite-only programs, discount codes, Stripe Checkout,
      confirmation emails (SES).
  - [ ] **Registration block**: program cards (name, deadline, price,
        status by the registration window) sending visitors to the portal;
        until then, link out.
- [ ] Account icon for the Sign-in link.
- [ ] Site-wide alignment default offers only Left and Centered.

## Site design (from comparing with builduphoops.com)

- [ ] Page background image (position/opacity), not just a color.
- [ ] Boxed sections with dark title bars as a site-wide option (block
      backgrounds with borders and rounded corners exist).
- [ ] Two columns / Columns block: main column plus sidebar, one column on
      phones; needs a layout block in the page model and both renderers.
- [ ] Image carousel (SITE_SCRIPT; first photo or a scrollable row without
      JS).
- [ ] Albums: a lightbox; album pages in the editor preview; a "make
      previews" button for items without one (needs CORS GET on the sites
      distribution); previews for other image fields (news, staff,
      players); cleanup of unused uploads.

## Scouting reports (team members only)

- [ ] A team's coach (or admin) uploads a report (PDF/images) and/or notes
      per scheduled game; players on that team can view it (parents too?).
- [ ] Private: never published; a private bucket served by short-lived
      presigned GETs after checking roster or staff.
- [ ] Replace/delete; optional team notification.

## Volunteer sign-up sheets (like SignUpGenius)

- [ ] Sheets (club or team; Team Parents for their team) with slots: task,
      date/time, how many. Slots can hang off a game or event ("Snacks: 1
      spot left").
- [ ] Families claim slots on the site (name, email, optional phone/note),
      see others (first name, last initial), cancel their own; full slots
      close.
- [ ] Start with name + email (magic link to change), then tie to accounts.
- [ ] Reminders and confirmations (EventBridge Scheduler + SES, SMS if
      opted in).
- [ ] Admin view: fill status, contact signers, CSV export, manual edits.
- [ ] First public writes: bot protection (Turnstile/reCAPTCHA), rate
      limits, abuse handling; live slot counts without a republish.

## Billing

- [ ] Parent statement: charges, payments, credits, discounts, balance, due
      dates, status; pay (Checkout or customer portal); PDF receipt;
      autopay.
- [ ] Admin bills: description, amount, due date, to a player/family, team,
      or everyone; recurring schedules (Stripe Subscriptions; EventBridge
      Scheduler for the rest).
- [ ] Discount codes: percent or fixed; registration, billing, or both;
      expiry, max uses, per-family limits (Stripe coupons/promo codes).
- [ ] Dashboard (outstanding, overdue, received, CSV), reminders, refunds
      and manual adjustments, Stripe webhook Lambda.
- [ ] **Club payouts and risk** (Stripe Connect):
  - [ ] **Rolling reserve**: 10% of every transaction held 90 days, then
        released to the club; platform-wide (no per-club rates). Show held
        amounts and release dates on the dashboard.
  - [ ] **Netting from pending payouts**: refunds and chargebacks come out
        of the club's unsettled balance first (a $500 day with a $50
        refund pays out $450), then the reserve.
  - [ ] **Merchant Services Agreement** each club accepts before taking
        payments: explicit right of setoff (deducting from payouts) and an
        ACH debit authorization for anything payouts and the reserve
        don't cover. Have counsel write it; record who accepted, when,
        and which version.
  - [ ] **FBO (For Benefit Of) ledger**: each club's exact balance
        (pending, reserve, available, paid out, owed) kept separate from
        the platform's operating funds, every entry traceable to a Stripe
        event.

## Messaging

- [ ] **Team messaging, in-app** (decided 2026-12-24; email/SMS later,
      below). Built: Messages, Announcements and the Players + Coaches
      group with files (docs/architecture.md, Messages). Left: email/SMS
      alerts (below).
      Per team, three sections:
  - **Messages**: group conversations. Coaches and the Team Parent to
    parents and/or coaches; parents to the group, other parents, coaches.
  - **Announcements**: coaches or the Team Parent to everyone on the
    team; one-way, no replies.
  - **Players + Coaches**: all the team's players and coaches, private to
    that group (no parents). Coaches attach PDFs and images up to 10 MB
    (plays, strategies). **Never a coach to a single player.** Off by
    default; admins switch it on per team in Edit Teams (high-school
    teams). Under-13 players join only once a parent approves their
    sign-in (`sign_in_allowed`).
  - Admins read every group and conversation and can remove messages.
  - Unread counts on Home tiles.
  - Read-only after the team's season ends; messages and attachments
    deleted 90 days later.
  - Attachments in the private files bucket at
    `files/<site_id>/teams/<team_id>/messages/<message_id>/<file_id>`,
    a catalog row each, downloads logged, short-lived links for members
    and admins; deletion removes every version under the team's prefix.
- [ ] Distribution lists from member data (everyone, a team, parents,
      unpaid) plus hand-made ones.
- [ ] Bulk email via SES (out of sandbox; unsubscribe; bounces/complaints).
- [ ] Bulk SMS (STOP/HELP, opted-in only, cost estimate first).
- [ ] History with delivery status; sending as a queued job (SQS + Lambda).

## Social posting

- [ ] Compose once (text, photos, link) to the site's news plus connected
      accounts.
- [ ] Instagram: Graph API with a Business/Creator account linked to a
      Facebook Page, Meta app review, media required. Facebook comes almost
      free.
- [ ] X: paid API tier; check pricing first.
- [ ] Per-club OAuth, encrypted tokens (Secrets Manager/KMS), refresh;
      scheduled posts and per-platform history.

## Compliance and platform

- [ ] Minors' data: collect from parents, limit visibility, privacy policy;
      COPPA for under-13 sign-ups.
- [ ] Platform's own terms of service (clubs' own exist).
- [ ] Analytics: per-club GA and Meta Pixel IDs, published pages only;
      mention in privacy policy and cookie notice.
- [ ] Audit log of admin actions.
- [ ] **Public uploads by club**: `uploads/<site_id>/<uuid>.<ext>`
      instead of `uploads/<Cognito sub>/…` (uploads Lambda takes the
      club and checks the caller can edit it), a catalog row per upload,
      and cleanup of files no page, album, sponsor or record uses (on
      replace and delete, plus a sweep). Deleting a club then removes its
      uploads. Existing files: migrate and rewrite stored URLs, or keep
      the old paths. Today's layout: "File storage" in
      docs/architecture.md.
- [ ] Platform cleanup in CLAUDE.md (SES, sign-up abuse, custom domains,
      remote state).

## Suggested order

1. Scouting reports and sign-up sheets (start 10DLC registration now).
2. Registration (portal action + block) with Stripe and discount codes.
3. Billing.
4. Messaging.
5. Social posting (start Meta app review early).
