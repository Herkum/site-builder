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
- [x] **How members sign in** (decided 2026-12-11): one account for
      everyone, the same Cognito pool as staff. A coach who is also a
      parent has one login and sees both roles. The club website's "Sign
      in" link opens this app's portal for that club, so families and
      staff share the same screens (and tokens stay off the public site's
      origin).
- [x] **Roles** (decided 2026-12-11). Staff: Admin, Site Builder (pages,
      design, publishing), Content Editor (schedule, events, news), Coach
      (their teams) - built, several per person. Families: Parent, Team
      Parent, Player - next (§2). Minors' accounts are still the main
      privacy question (see the compliance notes below).
- [x] **Role-based portal**: after sign-in, a home screen with one tile per
      role per club; each opens only that role's screens (built for staff
      roles).
- [x] **Family roles in the portal** (built 2026-12-11), granted by
      verified email on club data: Parent (guardian email: children's
      profile, schedule, files, contact edits), Player (own email; 13+ or
      approved by a parent), Team Parent (per team: contact list and team
      events). "Sign in" link on every published site. See "Families" in
      architecture.md.
  - [ ] **Have counsel check the under-13 approach.** A parent ticking
    "Allow my child to sign in" is lighter than COPPA's verifiable
    parental consent. Until checked, consider requiring 13+ only.
  - [ ] Team Parent extras: messaging the team (§5), running its sign-up
    sheets (§2b).
  - [ ] Invite emails: nobody is told they've been added (staff,
    guardians, team parents). Needs SES (see CLAUDE.md).
  - [ ] Show admins which guardian emails have signed in, so typos (which
    would send a contract to the wrong person) are easier to catch.
  - Portal actions still "Coming soon" (frontend `workspaces.js`):
    **Registration** for Parent, see Player Registration in §1;
    **Volunteer Sign-up** for Admin, Team Parent, and Parent, see §2b;
    and **Billing** for Admin, see §3/§4. Remove `soon` when each ships.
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
- [ ] A full-story page per news post (basketball-website opens stories
      in a modal). Photo albums are in §1b.
- [x] **Staff on the site**: public profile per staff member (show on site,
      title, photo, profile, phone, opt-in email), listed by Contact blocks.
- [ ] Let staff edit their own profile (today only admins can).
- [x] **Schedule**: Schedule table + Schedule tab (coaches manage their own
      teams' games and scores) and a Schedule block: table by month /
      cards / compact, upcoming / results / all, one team or all with a
      team filter on the page.
- [x] Locations list so venues aren't retyped (Edit Content > Locations).
- [ ] Schedule calendar view (basketball-website has List and Calendar)
      and a CSV import for a season's games.
- [ ] **Sponsors**: new data type (name, logo, link, tier, order) and a logo
      grid block.
- [ ] **Team Store**: decide between an embed/link to an outside store
      (fast; the basketball site does this) and our own store on Stripe
      Checkout (much bigger). Start with an "Embed / Link out" block.
- [x] **Payment methods** (2026-12-13): Club Info lists how to pay the
      club (Venmo, PayPal, Zelle, Cash App, check, or a payment link) and
      what each is for (support payments, donations); the Payments block
      shows them. No money goes through the platform.
- [ ] **Donate / pay on the site (next)**: Stripe Connect. The club
      connects its own Stripe account (Express onboarding from Club Info),
      and Stripe becomes one more payment method: one-time and monthly
      donations and support payments through Stripe Checkout on the
      club's account, with webhooks, receipts, and refunds in Stripe.
- [ ] **Player Registration**, a signed-in Parent portal action (the
      "Registration" tile, now "Coming soon"), as Jersey Watch sites like
      builduphoops.com require an account before registering. The parent
      picks a program (season, price, deadline, open / invite only), picks
      or adds a child, fills in player + parent details (see §2) and any
      waivers, applies a discount code (§4), and pays through Stripe
      Checkout; a confirmation email follows. Admin sets up programs and
      sees the submissions.
  - [ ] **Registration block** for the public site: program cards (name,
        deadline, price, status by the season's registration window) whose
        Register button sends visitors to sign in and register in the
        portal. Until the portal action ships, the button can link out to
        wherever the club registers today.
- [ ] **Parent / Player Login**: sign-in link in the site header (an
      account icon at the top right, as builduphoops.com has) and a member
      area on the published site (needs the §0 sign-in decision).

## 1b. Site design and navigation

From comparing the builder with builduphoops.com (a Jersey Watch site),
2026-12-10. All static: renderers + `site.css` + editor, no new backend
(albums add one table and Lambda). Suggested batches: 1-3 and 6 together,
then 4-5, then 7-8, then 9.

- [ ] **1. Branded header banner**: a large logo with the club name and a
      tagline across the top of every page (a site setting, like the
      icon), instead of only the small icon + name.
- [ ] **2. Page background image**: an uploaded image (e.g. an oversized
      logo) behind every page, with position/opacity options; today only
      a background color.
- [ ] **3. Boxed section style**: a theme option rendering blocks as cards
      with dark title bars (builduphoops.com's look), alongside today's
      full-width sections.
- [ ] **4. Two-column layout**: a main column plus a sidebar on a page
      (e.g. schedule cards, albums beside the main content), collapsing to
      one column on phones. Needs a per-block "sidebar" placement or a
      layout block in the page model and both renderers.
- [ ] **5. Image carousel**: a sliding photo block with arrows and dots
      (SITE_SCRIPT drives it; without JavaScript it shows the first photo
      or a scrollable row).
- [ ] **6. Fuller footer**: social links (Instagram, Facebook, X, YouTube,
      TikTok) stored per club, contact email, and legal links on every
      page. Today's footer is just the copyright line.
- [ ] **7. Dropdown menus**: nav folders with sub-pages (e.g. About Us >
      Coaching Staff, Mission). Needs a parent page/folder in the page
      model, a hover/tap menu (SITE_SCRIPT on phones), and the editor's
      page list to nest.
- [ ] **8. External links in the nav**: nav items that point to another
      site (LeagueApps registration, Shopify store), optionally opening in
      a new tab. A "link" page type with a URL and no blocks.
- [x] **9. Photo albums**: albums as club data (title, date, photos,
      optional link to a game or news post, like basketball-website), an
      albums block, and a page per album. Photos via the existing uploads.
      A news story (and a game) linked to an album shows a "Photos" link
      to it in every News & Events layout. Done: Edit Content > Photos
      (bulk upload, captions, cover = first photo), Photo albums and
      Photo album blocks, a page per album, album pickers on stories,
      events, and the Schedule grid. Videos (MP4/MOV/WebM, 30 MB) and
      browser-made previews (thumbnails, video still frames) too. Still
      open: a lightbox (photos open the full image for now), album pages
      in the editor preview (links there don't navigate), a "make
      previews" button for items uploaded without one (needs CORS GET on
      the sites distribution so the editor can read the originals),
      previews for the other image fields (news, staff, player photos),
      and cleaning up uploads nothing uses any more (removed from an
      album, album deleted mid-conversion). Videos are converted to H.264
      MP4 by MediaConvert, and the original is deleted once converted
      (done).

## 2. Member profile (after login)

- [x] **Player**: name, date of birth, jersey number, position, grade,
      height, weight, contact phone/email, team, photo, bio (Players tab;
      Roster block shows public fields).
- [x] **Parent / guardian contacts**: up to 4 per player (name,
      relationship, phone, email). Private to admins and the team's coaches.
- [ ] Guardian extras: preferred contact method, emergency-contact flag.
- [x] Parents edit their family's phones and the player's email (family
      portal). Names, birth dates, and guardian emails stay with admins.
- [x] **Player files** (contracts, forms): admins attach, replace, and
      delete; guardians and the team's coaches download; every change and
      download is logged; old versions kept for admins (built 2026-12-11).
  - [ ] Retention: decide how long deleted files and the log are kept
    (today: until the club is deleted), and whether deleting a player
    should be allowed once their files are deleted.
- [ ] One player across teams/seasons: today a returning player is a new
      row per team. Link rows to a person record once families sign in.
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

## 2b. Volunteer sign-up sheets (like SignUpGenius)

- [ ] **Sheets and slots**: admins create sheets for the club or any team
      (Team Parents for their own team), such as "Snack duty",
      "Scorekeeper", "Car wash shifts", or "Tournament concessions", with
      slots (the tasks people sign up for) that each have a task, date/time,
      and how many people are needed. Slots can hang off a scheduled game
      or event, so the schedule can show "Snacks: 1 spot left".
- [ ] **Families claim slots** on the published site: pick a slot, add
      name, email, and optional phone or note, and see who else signed up
      (first name and last initial only). They can cancel their own claim.
      Full slots close automatically.
- [ ] **Who can sign up**: start with sign-up by name and email (a magic
      link to change or cancel), then tie claims to member accounts once
      families can sign in (§0, §2).
- [ ] **Reminders**: email (and SMS for opted-in contacts) a day or two
      before a slot (EventBridge Scheduler + SES, see §5). Confirmation
      email on sign-up.
- [ ] **Admin view**: fill status per sheet, contact everyone signed up for
      a slot or sheet, and export to CSV. Add or remove people by hand.
- [ ] **Needs a public API**: like the subscribe and contact forms, claims
      are the first writes from the public site, so they need bot
      protection (Turnstile or reCAPTCHA), rate limits, and abuse
      handling. Slot counts must update without a republish (the sheet
      reads live availability, or claims trigger a refresh).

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
- [ ] **Analytics**: per-club Google Analytics measurement ID and Meta
      Pixel ID (club settings), injected into published pages only. The
      privacy policy and a cookie notice need to mention them.
- [ ] Audit log of admin actions (billing changes, data edits, messages
      sent).
- [ ] Items already in CLAUDE.md "Not yet done": SES for auth email,
      sign-up abuse controls, custom domains, remote Terraform state.

## Suggested order

1. Club foundations (§1a): teams, seasons, staff, club template.
2. Public content that needs no login: About, Events/News, Schedule,
   Sponsors, Store/Donate embeds. Then the site design and navigation
   batch (§1b).
3. Member sign-in + profiles (§2). Start the 10DLC registration here.
   Scouting reports (§2a) follow once players can sign in. Volunteer
   sign-up sheets (§2b) can start before sign-in with name + email.
4. Registration (Parent portal action + public Registration block) +
   Stripe + discount codes.
5. Billing statements + admin bills/recurring (§3, §4).
6. Messaging (§5).
7. Social posting (§6). Start Meta app review early, it's slow.
