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
- [x] Portal tiles: none "Coming soon" now (Billing shipped as records
      only, 2026-12-24).
- [ ] Invite emails when someone is added: staff and family sign-in
      emails send in test mode (every email to one inbox through SNS,
      docs/architecture.md, Email). Left: SES for real recipients, team
      parents.
- [ ] Show admins which guardian emails have signed in (catch typos).
- [x] Team Parent extras: team messaging (§Messaging), sign-up sheets.
- [ ] Let staff edit their own profile.
- [ ] Guardian extras: preferred contact method, emergency-contact flag.
- [ ] Player files retention: how long deleted files and the log are kept
      (today: until the club is deleted); allow deleting a player whose
      files are deleted?
- [ ] One player across teams/seasons (today a row per team): link rows to a
      person record.
- [x] SMS/email opt-in per contact (My Family; ContactPrefs).

## Public website

- [x] Club time zone (Club Info `timezone`; the hourly refresh rolls
      date windows per zone).
- [ ] CSV import for a season's games.
- [ ] Own store on Stripe Checkout, if clubs need it (today: link out).
- [ ] **Donate / pay on the site (next)**: Stripe Connect (Express
      onboarding from Club Info); one-time and monthly donations and support
      payments via Checkout on the club's account; webhooks, receipts,
      refunds in Stripe.
- [ ] **Player Registration** (Parent portal action, as Jersey Watch sites
      require an account). Done: programs with divisions, accept / waitlist
      / decline, fees to Billing, waivers and questions, discount codes,
      pay at registration (mock provider) with an optional donation for
      non-profit clubs, the Registration block (docs/architecture.md,
      Registration), new families joining online (Join form, approved in Parents). Still open:
      invite-only programs, confirmation emails (SES), Stripe instead of
      the mock.
  - [x] **Registration block**: program cards (dates, price, divisions)
        with a Register button to the club's sign-in.
- [ ] Account icon for the Sign-in link.
- [ ] Site-wide alignment default offers only Left and Centered.

## Site design (from comparing with builduphoops.com)

- [x] Page background image (Website Style: cover/left, fade).
- [ ] Boxed sections with dark title bars as a site-wide option (block
      backgrounds with borders and rounded corners exist).
- [x] Columns: block widths (2/3, 1/2, 1/3) form a main column and
      sidebar, stacked on phones.
- [x] Image carousel (Image block `carousel`/`auto`, arrows or dots).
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

- [x] In-app (2026-12-24): Team Parents (their teams) and admins post a
      team's sign-up (date, time, place, slots: task + how many); the
      team's parents take a spot or drop out (docs/architecture.md,
      Volunteer Sign-up). The items below are what's left.

- [ ] Link a sign-up to a game or event ("Snacks: 1 spot left"); club-wide
      sheets (today one team's).
- [ ] Families claim slots on the site (name, email, optional phone/note),
      see others (first name, last initial), cancel their own; full slots
      close.
- [ ] Start with name + email (magic link to change), then tie to accounts.
- [ ] Reminders and confirmations (EventBridge Scheduler + SES, SMS if
      opted in).
- [ ] Admin extras: contact signers (Send email/text), CSV export.
- [ ] First public writes: bot protection (Turnstile/reCAPTCHA), rate
      limits, abuse handling; live slot counts without a republish.

## Billing

- [x] Records only (2026-12-24): family ledger (charges to a family,
      player, team or everyone; payments with method and reference;
      credits; void, never delete), balances and overdue (oldest due date
      paid first), dashboard totals, CSV, parent statement with the club's
      payment methods (docs/architecture.md, Billing). Admins and
      Accounting.
- [x] Accepted registrations' fees post to the ledger; Registration shows
      Billing's status (its Paid checkbox is gone).
- [ ] Monthly registration fees: bill them on a schedule (EventBridge
      Scheduler), not by hand.
- [ ] Refunds as their own entry kind (today: void the payment, or a
      negative adjustment by charge).
- [x] Online payments with a **mock provider** (test mode, test cards,
      no money moves): parents pay all or part of their balance; a paid
      checkout becomes a ledger Card payment once (docs/architecture.md,
      Online payments). Next: a Stripe provider in `billing/payments.py`
      (Checkout Session + signed webhook calling `record_payment`).

- [ ] Still open from the original Billing list: PDF receipts, autopay,
      recurring bills, overdue reminders (Send email/text can do them by
      hand), discount codes on bills (today registration fees only).
- [ ] **Club payouts and risk** (Stripe Connect): moved to docs/legal.md.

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
- [x] **Send email/text**, now or at a set time (2026-12-24): to the
      whole club or a team's parents, coaches, players (club: staff), from
      its own screen or an Announcement's "also email/text" (messages
      Lambda, outbox.py; one-minute sweep). Still test mode (no SES or
      SMS provider).
- [ ] Distribution lists: unpaid families, hand-made lists.
- [ ] Bulk email via SES (out of sandbox; unsubscribe; bounces/complaints).
- [ ] Bulk SMS (STOP/HELP, opted-in only, cost estimate first).
- [ ] Per-recipient delivery status (bounces, failures) once SES and an
      SMS provider are in. Large sends: queue per batch (SQS) instead of
      sending in the request or the sweep.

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

Legal items (counsel, policies, agreements): docs/legal.md.

- [ ] Analytics: per-club GA and Meta Pixel IDs, published pages only;
      mention in privacy policy and cookie notice.
- [x] Audit log of every change (Activity; archived to S3 when a club is deleted).
- [x] **Public uploads by club and category**
      (`uploads/<site_id>/<category>/…`, Uploads catalog); existing files
      moved with `move_uploads_to_clubs.py --apply` (2026-12-24).
      Layout: "File storage" in docs/architecture.md.
- [ ] **Cleanup of old uploads** (its own task): files under
      `uploads/<site_id>/<category>/` nothing in the club uses (the Uploads
      catalog says who uploaded each and for what); also the old
      `uploads/<sub>/` copies left by `move_uploads_to_clubs.py`.
- [ ] Platform cleanup in CLAUDE.md (SES, sign-up abuse, custom domains,
      remote state).

## Suggested order

1. Scouting reports and sign-up sheets (start 10DLC registration now).
2. Registration (portal action + block) with Stripe and discount codes.
3. Billing.
4. Messaging.
5. Social posting (start Meta app review early).
