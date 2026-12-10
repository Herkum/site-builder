# TODO

The roadmap for the sports club platform. Each site built in the editor is
one club. "Admin" means a club's staff, signed into the editor. "Parents"
and "players" are that club's members, signing in on the club's
published site.

## 0. Decisions

- [x] **Generic builder or sports-club platform?** Sports club platform
      (decided 2026-12-10). What follows from that:
  - One site = one club. The slug is the club's address, and the UI should
    say "club" rather than "site" over time.
  - Teams and seasons become the core data. Schedule, rosters, billing,
    and messaging lists all hang off them (see §1a).
  - A new club starts from a club template with Home, About, Schedule,
    News & Events, Sponsors, Store, Donate, and Register pages already
    built, rather than a blank home page.
  - Data-driven blocks (schedule, news, sponsors) stay static. Publishing
    renders the data into the HTML, and saving club data republishes
    automatically, so visitors never call the API.
  - A club needs more than one admin (staff, coaches). Today a site has
    exactly one owner (`owner_id`), so this needs a staff table and a
    change to how the Lambdas check ownership.
- [ ] **How members sign in.** Today's Cognito pool holds site builders.
      Parents and players sign into *a specific club's site*, so pick one:
      (a) one shared member pool plus a `Memberships` table
      (`user → site, role`), or (b) one pool per club. (a) scales better and
      lets a parent with kids in two clubs keep one login.
- [ ] **Roles.** Admin, coach?, parent, player. Can players sign in on their
      own, or only parents? Minors' accounts are the main privacy question
      (see the compliance notes below).
- [ ] **Payment provider.** Recommend Stripe: Stripe Billing handles recurring
      schedules, invoices, coupons/promo codes, and card storage, so we
      never touch card data (no PCI scope). Building our own billing engine
      would be a large, risky project.
- [ ] **SMS provider.** Amazon SNS/End User Messaging (stays in AWS) or Twilio.
      Either way, US texting needs 10DLC brand and campaign registration,
      which takes days to weeks, so start early.

## 1a. Club foundations (needed by nearly everything else)

- [x] **Teams**: name, season, age group/division, coaches, photo,
      description. Rosters come with member profiles (§2).
- [x] **Seasons**: date range and registration window; teams belong to a
      season.
- [x] **Club staff**: add admins and coaches by email. Coaches can edit
      only the teams they coach.
- [ ] Email people when they're added to a club's staff (needs SES).
- [x] **Club template**: new clubs get Home, About Us, Schedule, News &
      Events, Sponsors, Team Store, Donate, and Register pages.
- [x] **Club data screens in the editor**: Teams, Seasons, and Staff
      sections beside the page editor. Schedule, news, and sponsors join
      them in step 2.

## 1. Public website (club site pages)

Some of these are just pages built from existing blocks. Others need new
block types backed by data the admin manages.

- [ ] **About Us**: works today with Text, Image, and Features blocks. Ship
      it as a starter page template.
- [x] **Events / News**: News table + News tab, and a News & Events block
      with list / cards / featured / compact layouts (basketball-website's
      model: news shows in a date window, events until their last day).
- [x] Republish automatically when club data is saved and nightly, only
      when what the site shows changed (fingerprint of current news/events,
      game results, public staff, scheduled teams). Drafts still need
      Publish.
- [ ] Club time zone: "today" is UTC, so date windows roll over at
      4-5pm Pacific. Store a zone per club and run the nightly check per
      zone.
- [ ] News photo albums and a full-story page per post (basketball-website
      links albums to posts and opens stories in a modal).
- [x] **Staff on the site**: public profile per staff member (show on site,
      title, photo, profile, phone, opt-in email), listed by Contact blocks.
- [ ] Let staff edit their own profile (today only admins can).
- [x] **Schedule**: Schedule table + Schedule tab (coaches manage their own
      teams' games and scores) and a Schedule block: table by month /
      cards / compact, upcoming / results / all, one team or all with a
      team filter on the page.
- [ ] Schedule calendar view (basketball-website has List and Calendar),
      a Locations list so venues aren't retyped, and a CSV import for a
      season's games.
- [ ] **Sponsors**: new data type (name, logo, link, tier, order) and a logo
      grid block.
- [ ] **Team Store**: decide between an embed/link to an outside store
      (fast; the basketball site does this) and our own store on Stripe
      Checkout (much bigger). Start with an "Embed / Link out" block.
- [ ] **Donate**: Stripe Payment Link or Checkout (one-time and recurring
      amounts), or an embed block for an existing donation provider.
- [ ] **Player Registration**: registration form (player + parent details;
      see §2), season/program selection, fee with discount code (§4),
      payment through Stripe Checkout, and a confirmation email. Admin sees
      the submissions.
- [ ] **Parent / Player Login**: sign-in link in the site header and a
      member area on the published site (needs the §0 sign-in decision).

## 2. Member profile (after login)

- [ ] **Player**: name, date of birth, jersey number, height, weight,
      contact phone/email, team, photo.
- [ ] **Parent / guardian contacts**: one or more per player (name,
      relationship, phone, email, preferred contact method, emergency
      contact flag).
- [ ] Parents can edit their own family's details; admins can edit everyone.
- [ ] SMS/email opt-in captured per contact (required for §5).

## 2a. Game scouting reports (team members only)

- [ ] **Scouting report per scheduled game**: a coach of the team uploads
      a report (PDF, or images) and/or writes notes on a game from the
      Schedule (§1). Admins can too.
- [ ] **Players on that team can view it** after signing in to the club
      site (needs §0 sign-in and §2 rosters). Decide whether parents see
      it too.
- [ ] **Private, not published.** Reports never go into the static site
      or the public sites bucket (today's uploads are public and
      image-only). Store them in a private bucket and serve them through
      a short-lived presigned GET, issued only after checking the caller
      is on that team's roster or staff.
- [ ] Coaches can replace or delete a report; optionally notify the team
      when one is posted (§5).

## 3. Parent billing statement page

- [ ] Statement page: charges, payments, credits, discounts applied, current
      balance, due dates, and status (paid/due/overdue).
- [ ] Pay outstanding balance (Stripe Checkout or the Stripe customer portal).
- [ ] Download/print a statement or receipt (PDF).
- [ ] Saved payment method and autopay for recurring bills (Stripe customer
      portal).

## 4. Admin billing

- [ ] **Create a bill**: description, amount, due date, assigned to one
      player/family, a team, or everyone.
- [ ] **Recurring schedule**: monthly/weekly/custom with a start/end or a set
      number of installments (Stripe Subscriptions or subscription
      schedules; EventBridge Scheduler for anything Stripe doesn't cover).
- [ ] **Discount codes**: percent or fixed amount, applies to registration,
      billing, or both, with expiry date, max uses, and per-family limits.
      Stripe coupons and promotion codes.
- [ ] Billing dashboard: outstanding balances, overdue list, payments
      received, export to CSV.
- [ ] Payment reminders (email/SMS) before due date and when overdue.
- [ ] Refunds and manual adjustments (credits, waived fees, cash/check
      payments recorded by hand).
- [ ] Stripe webhook Lambda to keep payment status in sync.

## 5. Admin messaging

- [ ] **Distribution lists**: built from member data (everyone, a team, all
      parents, unpaid balances, ...) plus hand-made lists.
- [ ] **Bulk email**: Amazon SES (needs moving out of the SES sandbox),
      unsubscribe link, bounce/complaint handling.
- [ ] **Bulk SMS**: SNS/End User Messaging or Twilio, STOP/HELP handling,
      send only to opted-in numbers, per-message cost estimate before
      sending.
- [ ] Message history: who was sent what, and delivery status.
- [ ] Sending runs as a queued background job (SQS + Lambda), not inside
      an API request, so large lists don't time out.

## 6. Admin social posting

- [ ] Compose once: text, photo(s), link. Post to the site's Events/News
      plus connected accounts.
- [ ] **Instagram**: Graph API needs an Instagram Business/Creator account
      linked to a Facebook Page, plus Meta app review. Instagram posts
      must include an image or video (no text-only posts).
- [ ] **X (Twitter)**: posting requires a paid API tier. Check current
      pricing before committing to it.
- [ ] Facebook Page posting comes almost free with the Instagram/Meta setup.
      Worth including?
- [ ] OAuth "Connect account" flow per club, tokens stored encrypted
      (Secrets Manager or KMS), and token refresh/expiry handling.
- [ ] Scheduled posts (EventBridge Scheduler) and a post history with
      per-platform success/failure.

## Compliance and platform work (applies across the list)

- [ ] **Minors' data**: player height/weight/DOB and contact details for
      children. Collect from parents, limit who can see it, and get a
      privacy policy. COPPA applies to anyone under 13 signing up
      themselves.
- [ ] Terms of service and privacy policy per club site.
- [ ] Audit log of admin actions (billing changes, data edits, messages
      sent).
- [ ] Items already in CLAUDE.md "Not yet done": SES for auth email,
      sign-up abuse controls, custom domains, remote Terraform state.

## Suggested order

1. Club foundations (§1a): teams, seasons, staff, club template.
2. Public content that needs no login: About, Events/News, Schedule,
   Sponsors, Store/Donate embeds.
3. Member sign-in + profiles (§2). Start the 10DLC registration here.
   Scouting reports (§2a) follow once players can sign in.
4. Registration + Stripe + discount codes.
5. Billing statements + admin bills/recurring (§3, §4).
6. Messaging (§5).
7. Social posting (§6). Start Meta app review early, it's slow.
