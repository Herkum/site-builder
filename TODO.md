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
links; Club Info with `{{club.*}}` tags (listed in Web Builder's Help),
Site Builder's privacy and cookie policies on every site, club terms, payment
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

- [ ] **Sign in with Google, Microsoft and Amazon** (decided 2026-12-25:
      buttons for everyone beside email and password, not per-organization
      single sign-on). Cognito Hosted UI identity providers:
  - Google: built (`infra/cognito.tf`), off until `google_client_id`/
    `google_client_secret` are in terraform.tfvars.
  - Microsoft (Azure): OIDC provider from an Entra ID app registration.
    Cognito needs one fixed issuer, so personal accounts (the `consumers`
    tenant) plus any named organizations, not every work/school tenant.
  - Amazon: Login with Amazon (built-in `LoginWithAmazon` provider) from a
    security profile.
  - **Verified email**: club access needs `email_verified`; Microsoft and
    Amazon don't send it reliably, so a pre-sign-up trigger marks trusted
    providers' email verified (else every club 404s; docs/gotchas.md).
  - **One person, one account**: the same trigger links a provider
    sign-in to an existing account with that email
    (`AdminLinkProviderForUser`).
  - Buttons on the editor's sign-in screen (`SignIn`, `auth.js`
    `identity_provider`) and the Hosted UI.
  - Needs from you: a Google OAuth client, an Azure app registration, a
    Login with Amazon security profile (client IDs and secrets go in
    terraform.tfvars).
- [x] Role changes built 2026-12-27 (batch 1): coaches get no player
      files; alternate contacts get no files and the statement only as a
      Spouse, Mother or Father, with a relationship pick list the original
      parent sets (one Spouse); only the Admin sets fees and Accounting
      accepts, waitlists and declines; Scorekeepers enter scores only;
      a club's creator is its Club Manager and Admin.
- [x] Team Manager role built 2026-12-27 (batch 2): granted by Admins,
      assigned per team (`manager_emails`); on their teams sets coaches,
      Team Parents and Scorekeepers, places accepted children and moves
      them between their teams, reads private details and downloads player
      files, and has a coach's message channels. Scorekeepers are tagged
      per team (`scorekeeper_emails`) and score only those teams' games.
- [x] Team Parent albums and team photo built 2026-12-27 (batch 3): Team
      Albums for the team only (private files, `team_albums.py`; 10 a team
      a season, 100 an album, 10 MB / 30 MB, MP4 or MOV played as uploaded,
      deleted with the team's messages 90 days after the season); the team
      photo a Team Parent uploads waits for an Admin (Tasks).
- [x] Sponsor role built 2026-12-27 (batch 4): anyone signed in buys a
      sponsorship (Sponsor packages' Buy); My Sponsorship sends name,
      logo and link, a message and events, each approved in Tasks, final
      once sent; sponsors and levels are the Admin's (not Content Editors').
- [x] Club subscriptions and the platform built 2026-12-27 (batch 5):
      a yearly subscription per bought club: 30 days' grace, then stopped
      (unpublished, nobody in, no scheduled sends), Club Managers emailed
      30 and 7 days before deletion at a year (daily `subscriptions_daily`);
      Platform › Purchases (refunds, free set-ups) and cancel/resume a
      subscription. The Club Manager only pays for clubs and adds or
      removes their Admins (`RUNS_CLUB` = admin), and comes only from
      buying a club or a Platform Admin; only Club Managers create clubs;
      Admins read Billing and Accounting changes it.
- [x] Scorekeepers aren't staff (built 2026-12-27): a tag on a team
      (`scorekeeper_emails`, any email, up to 6, emailed when tagged) by
      Admins and the team's Team Managers; their Scores screen shows only
      their teams' games (`GET .../scores`), scores only. Every planned
      step from the role workflows is now built.
- [x] Parent portal: My Family and Registration use the Players directory
      layout; a child may register for several divisions of a program.
- [x] Portal tiles: none "Coming soon" now (Billing shipped as records
      only, 2026-12-24).
- [ ] Invite emails when someone is added: staff and family sign-in
      emails send in test mode (every email to one inbox through SNS,
      docs/architecture.md, Email). Left: SES for real recipients, team
      parents.
- [x] Show admins which guardian emails have signed in (Parents: "Last
      signed in" / "Never signed in", and a filter).
- [x] Team Parent extras: team messaging (§Messaging), sign-up sheets.
- [x] Staff edit their own website profile (My Staff Profile).
- [x] Guardian extras: preferred contact method, emergency-contact flag.
- [x] Player files retention: Club Info "Keep deleted files" (forever, 30
      days ... 7 years); a daily run erases older deleted files (every
      version); FileLog stays. A player whose files are all deleted can be
      deleted.
- [x] One player across teams/seasons: rows point to a person (People,
      `person_id`; profile and files shared). Run
      `backend/scripts/link_people.py --apply` after deploying (dry run:
      nothing to link yet, 21 People records).
- [x] SMS/email opt-in per contact (My Family; ContactPrefs).

## Public website

- [x] Club time zone (Club Info `timezone`; the hourly refresh rolls
      date windows per zone).
- [x] CSV import for a season's games (Schedule › Import CSV).
- [x] Store (Club Info › Store, Store block; buyers sign in and pay
      online; mock provider until Stripe).
- [x] Donations and support payments on the site (Payments block "Give
      online"; signed in, never anonymous; mock provider).
- [ ] **Stripe (next)**: Stripe Connect (Express onboarding from Club
      Info) replacing the mock for every checkout; monthly gifts; webhooks,
      refunds in Stripe.
- [ ] **Player Registration** (Parent portal action, as Jersey Watch sites
      require an account). Done: programs with divisions, accept / waitlist
      / decline, fees to Billing, waivers and questions, discount codes,
      pay at registration (mock provider) with an optional donation for
      non-profit clubs, the Registration block (docs/architecture.md,
      Registration), new families joining online (Join form, approved in
      Parents), invite-only programs (chosen families and teams, emailed).
      Still open: confirmation emails (SES), Stripe instead of the mock.
  - [x] **Registration block**: program cards (dates, price, divisions)
        with a Register button to the club's sign-in.
- [x] Account icon for the Sign-in link (Header: Icon).
- [x] Site-wide alignment offers Right too.

## Site design (from comparing with builduphoops.com)

- [x] Page background image (Website Style: cover/left, fade).
- [x] Boxed sections with title bars as a site-wide option (Website Style
      › Blocks › Boxed blocks).
- [x] Columns: block widths (2/3, 1/2, 1/3) form a main column and
      sidebar, stacked on phones.
- [x] Image carousel (Image block `carousel`/`auto`, arrows or dots).
- [x] Albums: a lightbox; album pages in the editor preview; "Make
      previews" (CORS on the sites distribution's `uploads/*`).
- [x] Previews for news, staff and player photos (`*_preview`; cards use
      them); cleanup of unused uploads (`cleanup_uploads.py`).

## Volunteer sign-up sheets (like SignUpGenius)

- [x] In-app (2026-12-24): Team Parents (their teams) and admins post a
      team's sign-up (date, time, place, slots: task + how many); the
      team's parents take a spot or drop out (docs/architecture.md,
      Volunteer Sign-up). **Internal only, never on the public site**
      (decided 2026-12-24): volunteers are signed-in parents of the club.

- [x] Link a sign-up to a game or event; club-wide sheets (admins).
- [x] Confirmation email on signing up; a reminder the day before (daily
      EventBridge run); managers email a sheet's volunteers; CSV export.
- [x] Texts for reminders (phones with text consent; test mode).

## Game attendance (added 2026-12-27)

- [ ] **Player attendance for games**, to organize the roster for each
      scheduled game of a club team. Parents (or players 13+) answer
      going / not going / maybe per game; the team's coaches see who's
      available and pick the game-day roster. Internal only, like
      sign-ups. Still to decide: practices and events too, a reply
      deadline and reminders (Reminders already run every 15 minutes),
      whether the picked roster is shared with the team, and whether
      Team Managers or Team Parents also pick it.

## Billing

- [x] Records only (2026-12-24): family ledger (charges to a family,
      player, team or everyone; payments with method and reference;
      credits; void, never delete), balances and overdue (oldest due date
      paid first), dashboard totals, CSV, parent statement with the club's
      payment methods (docs/architecture.md, Billing). Admins and
      Accounting.
- [x] Accepted registrations' fees post to the ledger; Registration shows
      Billing's status (its Paid checkbox is gone).
- [x] Monthly registration fees billed daily for each month due, from
      2027-01 (registrations Lambda `{"monthly_fees": true}`).
- [x] Refunds as their own entry kind (up to the family's credit).
- [x] Online payments with a **mock provider** (test mode, test cards,
      no money moves): parents pay all or part of their balance; a paid
      checkout becomes a ledger Card payment once (docs/architecture.md,
      Online payments). Next: a Stripe provider in `billing/payments.py`
      (Checkout Session + signed webhook calling `record_payment`).

- [x] Printable receipts, recurring bills (Recurring & reminders),
      overdue reminders (test mode), discount codes on bills (a code's
      "Works on").
- [ ] Autopay (needs Stripe).
- [ ] **Club payouts and risk** (Stripe Connect): moved to docs/legal.md.

## Messaging

- [x] **Team messaging, in-app** (decided 2026-12-24): Messages,
      Announcements and the Players + Coaches group with files
      (docs/architecture.md, Messages). Email/SMS copies go through Send
      email/text (below); real delivery waits on SES and an SMS provider.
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
- [x] Distribution lists: families who owe, overdue, saved lists (Send
      email/text › Lists).
- [ ] Bulk email via SES (out of sandbox; unsubscribe; bounces/complaints).
- [ ] Bulk SMS (STOP/HELP, opted-in only, cost estimate first).
- [ ] Per-recipient delivery status (bounces, failures) once SES and an
      SMS provider are in. Large sends: queue per batch (SQS) instead of
      sending in the request or the sweep.

## Compliance and platform

Legal items (counsel, policies, agreements): docs/legal.md.

- [x] Analytics: per-club GA and Meta Pixel IDs (Club Info), published
      pages only; the cookie policy lists them. Consent banner: docs/legal.md.
- [x] Audit log of every change (Activity; archived to S3 when a club is deleted).
- [x] **Public uploads by club and category**
      (`uploads/<site_id>/<category>/…`, Uploads catalog); existing files
      moved with `move_uploads_to_clubs.py --apply` (2026-12-24).
      Layout: "File storage" in docs/architecture.md.
- [x] **Cleanup of unused uploads**: `backend/scripts/cleanup_uploads.py`
      (dry run 2026-12-24: 0 unused). The old `uploads/<sub>/`, `seed/`,
      `qa/`, `placeholder/` folders are only reported.
- [x] Club approval (platform admins, `#/platform`), 3 clubs per
      account, takedown; S3 state prepared (`infra/state-bootstrap`, not
      migrated).
- [ ] Platform cleanup in CLAUDE.md (SES, custom domains, migrating
      state).

## Suggested order

1. Sign-up sheets (start 10DLC registration now).
2. Registration (portal action + block) with Stripe and discount codes.
3. Billing.
4. Messaging.

Social posting moved to docs/future-modules.md (2026-12-25).
