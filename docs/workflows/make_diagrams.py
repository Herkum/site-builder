"""Draws the role workflow diagrams (docs/workflows/*.svg).

Each role is stages left to right, each stage a column of numbered steps,
then a "Can see (read-only)" column from its `readonly` list.
A step is (what, where) or (what, where, PLANNED): planned steps are drawn
dashed in amber. Edit ROLES, then run:

    python3 docs/workflows/make_diagrams.py

The Markdown pages beside the SVGs are written by hand: keep their numbered
steps in step with these.
"""

import os
from xml.sax.saxutils import escape

PLANNED = True
HERE = os.path.dirname(os.path.abspath(__file__))

ROLES = {
    "overview": {
        "title": "Who grants each role",
        "subtitle": "Access is club data: granting it writes a row and (for staff and family sign-ins) emails an invite.",
        "color": "#334155",
        "stages": [
            ("Platform", [
                ("A Club Manager (or someone new) creates a club (up to 3): its Club Manager and Admin", "Home › New club"),
                ("Platform admin approves the club so it can publish (when approval is on)", "#/platform"),
                ("Anyone signed in buys a sponsorship: becomes the club's Sponsor", "Sponsor packages › Buy"),
                ("Platform Admin makes someone an entity's Club Manager: Admin of all its clubs", "Platform › Management"),
                ("Buying a club makes you its Club Manager and Admin (once a price is set)", "Sign-in, My Clubs"),
                ("Platform Admin lets someone set up a club free", "Platform › Purchases"),
            ]),
            ("Club staff", [
                ("Admin adds staff with any roles", "Edit Access"),
                ("Club Managers add and remove Admins, nothing else", "Edit Access"),
            ]),
            ("Teams", [
                ("Admin or Team Manager assigns Coach-role staff to teams", "Teams"),
                ("Admin or Team Manager flags Team Parents (up to 6 a team)", "Teams, Parents"),
                ("Accepting a registration puts the child on the team", "Registration"),
                ("Team Manager, on assigned teams: places kids, assigns coaches, Team Parents, Scorekeepers", "Teams, Players"),
            ]),
            ("Families", [
                ("Admin adds a family, or approves one that joined online", "Parents, Tasks"),
                ("Original parent adds sign-in contacts and children", "My Family"),
                ("Parent approves an under-13 child's sign-in (13+ is automatic)", "My Family"),
            ]),
        ],
    },
    "platform-admin": {
        "readonly": [
            ('Every club: name, address, creator, Club Managers', 'Platform'),
            ('Approval and takedown status, with reasons', 'Platform'),
            ("Every purchase, renewal, refund and free set-up", 'Platform › Purchases'),
        ],
        "title": "Platform Admin",
        "subtitle": "Outside any club: listed in Terraform platform_admins. Off until that list is set.",
        "color": "#0f172a",
        "stages": [
            ("Get access", [
                ("Email added to platform_admins, then terraform apply", "terraform.tfvars"),
                ("Platform Admin sign-in: lands in Platform", "Sign-in"),
            ]),
            ("Approve clubs", [
                ("Email: New club to approve", "Email"),
                ("Review new clubs: name, address, creator (no club data)", "Platform"),
                ("Approve: the club can publish", "Platform"),
            ]),
            ("Club Managers", [
                ("Make someone an entity's Club Manager (and Admin of its clubs)", "Platform › Management"),
                ("Let someone set up a club without paying", "Platform › Purchases"),
                ("See and manage Club Managers: their clubs; add or remove", "Platform › Management"),
            ]),
            ("Purchases", [
                ("See each club's subscription: paid through, grace, stopped", "Platform › Management"),
                ("Cancel a subscription, or refund a purchase (reason; name typed out)", "Platform"),
                ("Set default prices, bundles, add-ons and discount codes", "Platform › Bundles"),
                ("Change a club's settings by hand (reviewed and logged)", "Platform › Management"),
            ]),
            ("Keep sites safe", [
                ("Take a site down with a reason (emailed to the club's admins)", "Platform"),
                ("Restore it when fixed; data was kept", "Platform"),
            ]),
        ],
    },
    "club-manager": {
        "readonly": [
            ("Their clubs and what each is paid through", "My Clubs"),
            ("What they've paid for each club, with receipts", "My Clubs › Payments"),
        ],
        "title": "Club Manager",
        "subtitle": "Belongs to the organization: Club Manager and Admin of all its clubs. Pays for them and manages their Admins.",
        "color": "#7c3aed",
        "stages": [
            ("Get clubs", [
                ("Buy a club: account, name and address, pay for a year (once a price is set)", "Sign-in, My Clubs"),
                ("Or a Platform Admin or your organization's Club Manager adds you", "Platform, My Clubs"),
                ("Or a Platform Admin lets you set up a club free", "Platform"),
                ("Become the Admin of each club you buy or are assigned", "My Clubs, Platform"),
            ]),
            ("Pay", [
                ("Pay for each club every year, from 60 days before it ends", "My Clubs"),
                ("Not renewed: 30-day grace, then unpublished and stopped; deleted after a year (emailed 30 and 7 days before)", "Daily check"),
            ]),
            ("Manage Admins", [
                ("Add a club's Admins", "Edit Access"),
                ("Remove a club's Admins", "Edit Access"),
                ("Add or remove your organization's Club Managers", "My Clubs › Organizations"),
            ]),
        ],
    },
    "admin": {
        "readonly": [
            ('Activity: who changed what, when', 'Activity'),
            ("Every team's messages and one-to-one messages (remove any; post only as a member)", 'Messages'),
            ("Everyone's email and text choices (can record written text consent)", 'Send Messages'),
            ('Billing: statements, payments, totals, carts (changing it is Accounting\'s)', 'Billing'),
            ('Who has signed in, and when', 'Parents'),
            ('Under-13 sign-in approvals (parents decide)', 'Players'),
        ],
        "title": "Admin",
        "subtitle": "Granted by another Admin; a club's Club Manager is its Admin too.",
        "color": "#1d4ed8",
        "stages": [
            ("Create the club", [
                ("Its Club Manager creates it (New club or Buy a club) and is its Admin", "Home"),
                ("Starter pages are made; publish waits for approval when it's on", "Home"),
            ]),
            ("Club Info", [
                ("Name, logo, contacts, time zone, sport", "Club Info › Overview"),
                ("Social links, terms, analytics, file retention", "Club Info"),
                ("Payment methods: Venmo, Zelle, PayPal, check...", "Club Info › Payments"),
                ("Populate the Store: items, prices, pictures", "Transactions › Store"),
            ]),
            ("People", [
                ("Add staff and assign roles, other Admins too: invite emailed", "Edit Access"),
                ("Seasons, teams, coaches, Team Parents", "Teams"),
                ("Players and families: new sign-ins get an invite", "Players, Parents"),
            ]),
            ("Programs", [
                ("Create programs: divisions, camps, clinics", "Registration"),
                ("Fees, waivers, questions, discount codes", "Registration"),
                ("Open it, then accept registrations: the fee is billed", "Registration, Tasks"),
            ]),
            ("Sponsors", [
                ("Sponsors: logo, level, message, dates", "Sponsors"),
                ("Sponsor levels: price, benefits, limits", "Sponsors"),
                ("Approve or reject sponsors' logos, links, messages and events", "Tasks"),
            ]),
            ("Run the club", [
                ("Approve team photos Team Parents upload", "Tasks"),
                ("Send messages to the club or any team; read every team's", "Messages"),
                ("Tasks and Activity (who changed what)", "Tasks, Activity"),
            ]),
        ],
    },
    "web-builder": {
        "readonly": [
            ('Club Info used in blocks and tags', 'Help, preview'),
            ("Every team's schedule, scores, news, albums", 'Preview'),
            ('Teams, seasons, public rosters, staff on the site', 'Preview'),
            ('Sponsors, levels, programs, store items', 'Preview'),
            ('Their own club announcements', 'Messages'),
        ],
        "title": "Web Builder",
        "subtitle": "Staff role: the website's pages, look and publishing. Club data comes from other roles.",
        "color": "#0891b2",
        "stages": [
            ("Get access", [
                ("Added with the Web Builder role; invite emailed", "Edit Access"),
                ("Sign in: the Web Builder tile", "Home"),
            ]),
            ("Set the look", [
                ("Colors, fonts, menu layout", "Website Style"),
                ("Header, footer, page background, buttons, tags", "Website Style"),
            ]),
            ("Build pages", [
                ("Add pages, sub-menus, outside links, dividers", "Page outline"),
                ("Add blocks: Content, Schedule & News, Roster, Store...", "Block menu"),
                ("Block width, background panel, title bar", "Block settings"),
                ("Use club tags such as {{club.email}}", "Help"),
            ]),
            ("Go live", [
                ("Preview on desktop and phone", "Preview"),
                ("Publish: see what changed since last time", "Publish"),
                ("Unpublish if needed", "Publish"),
            ]),
        ],
    },
    "content-editor": {
        "readonly": [
            ('Club Info', 'Club data'),
            ('Teams and seasons', 'Content'),
            ("Every team's public roster", 'Club data'),
            ('Sponsors and levels, to link events', 'Sponsors'),
            ('Their own club announcements', 'Messages'),
        ],
        "title": "Content Editor",
        "subtitle": "Staff role: news, every team's schedule, albums. Live without Publish. Sponsors are the Admin's.",
        "color": "#059669",
        "stages": [
            ("Get access", [
                ("Added with the Content Editor role; invite emailed", "Edit Access"),
                ("Sign in: Content tile (Sponsors are the Admin's)", "Home"),
            ]),
            ("Schedule", [
                ("Games, practices and events for every team", "Content › Schedule"),
                ("Club-wide events; link an event to a sponsor", "Content › Schedule"),
                ("Locations with map addresses", "Content › Locations"),
            ]),
            ("Stories and photos", [
                ("News with show dates, photo, album", "Content › News"),
                ("Albums of photos and videos", "Content › Albums"),
            ]),
            ("Live", [
                ("The website updates itself after each save", "Automatic"),
            ]),
        ],
    },
    "accounting": {
        "readonly": [
            ('Programs, with their fees', 'Registration'),
            ('Registrations and their status', 'Registration'),
            ('Seasons', 'Registration › Seasons'),
            ('Families (for registration and billing)', 'Registration, Billing'),
            ('Club Info, teams, public rosters', 'Club data'),
            ('Their own club announcements', 'Messages'),
        ],
        "title": "Accounting",
        "subtitle": "Staff role granted only by an Admin: money. All of Billing; deciding registrations.",
        "color": "#b45309",
        "stages": [
            ("Get access", [
                ("An Admin adds you with Accounting", "Edit Access"),
                ("Invite email; sign in", "Email, Sign-in"),
            ]),
            ("Registration", [

                ("Discount codes: amount or percent, limits", "Registration › Discount codes"),
                ("Read registrations; see what's paid", "Registration"),
                ("Accept, waitlist, decline registrations; notes", "Registration"),
            ]),
            ("Billing", [
                ("Bill a team or every family", "Billing"),
                ("Record payments, credits, refunds; void with a reason", "Billing"),
                ("Recurring bills and overdue reminders", "Billing › Recurring"),
                ("Receipts, CSV, store sales, gifts, carts", "Billing"),
            ]),
            ("Follow up", [
                ("Tasks: overdue balances, refunds to decide", "Tasks"),
            ]),
        ],
    },
    "scorekeeper": {
        "readonly": [
            ("Their tagged teams' games: date, time, opponent, place, scores", "Scores"),
        ],
        "title": "Scorekeeper",
        "subtitle": "Not staff: tagged per team; the scores of those teams' games only.",
        "color": "#dc2626",
        "stages": [
            ("Get access", [
                ("An Admin or the team's Team Manager tags your email; you're emailed", "Teams"),
                ("Sign in: Scores", "Home"),
            ]),
            ("Scores", [
                ("Enter the score of a game of their teams", "Scores"),
                ("Correct a score", "Scores"),
            ]),
            ("Live", [
                ("The website updates itself", "Automatic"),
            ]),
        ],
    },
    "team-manager": {
        "readonly": [
            ("Their teams' private player details and guardian contacts (hidden ones too), like a coach", 'Players'),
            ("Download their teams' player files (coaches won't)", 'Players'),
            ("Other teams' public details, like other staff", 'Teams'),
        ],
        "title": "Team Manager",
        "subtitle": "Granted only by an Admin; on assigned teams, handles what coaches and parents can't.",
        "color": "#a16207",
        "stages": [
            ("Get access", [
                ("Admin adds you with the Team Manager role", "Edit Access"),
                ("Admin assigns you teams (Admins create teams)", "Teams"),
            ]),
            ("Staff the teams", [
                ("Assign Coach-role staff to their teams", "Teams"),
                ("Flag Team Parents (up to 6 a team)", "Teams, Parents"),
                ("Tag Scorekeepers for their teams", "Teams"),
            ]),
            ("Place kids", [
                ("Place children already accepted onto their teams", "Players › Children to place"),
                ("Move a child to another of their teams", "Players"),
                ("Check rosters per team", "Players"),
            ]),
            ("Team messages", [
                ("Messages: the same channels as a coach, on their teams", "Messages"),
            ]),
        ],
    },
    "coach": {
        "readonly": [
            ("Their teams' roster, private details, guardian contacts (hidden ones too)", 'Players'),
            ("Their teams' volunteer sign-ups and who's helping", 'Volunteer Sign-up'),
            ('Club-wide events', 'Content › Schedule'),
            ('Other teams, seasons, Club Info', 'Club data'),
            ('News, locations, albums, sponsors', 'Club data'),
        ],
        "title": "Coach",
        "subtitle": "Staff role, assigned to teams. Everything is for their own teams only.",
        "color": "#4f46e5",
        "stages": [
            ("Get access", [
                ("Added with the Coach role; invite emailed", "Edit Access"),
                ("Assigned to teams by an Admin or the team's Team Manager", "Teams"),
            ]),
            ("Their teams", [
                ("Team description and photo", "Teams"),
                ("Roster, private details, guardian contacts", "Players"),
                ("No player files (the Team Manager's)", "Players"),
                ("Add and update games, practices, team events of their teams", "Content › Schedule"),
            ]),
            ("Messages", [
                ("Announcements to the whole team, players too", "Messages"),
                ("Parents & Coaches; Coaches & Team Parents", "Messages"),
                ("Players + Coaches with files, if on (not 13U)", "Messages"),
                ("Message chosen adults, never a single player", "Messages"),
                ("Send messages to their team, now or later", "Messages"),
            ]),
            ("Volunteers", [
                ("See the team's sign-ups (read-only)", "Volunteer Sign-up"),
            ]),
        ],
    },
    "team-parent": {
        "readonly": [
            ('Everything a Parent can see', 'Parent'),
            ("The team's shared contacts", 'My Team'),
            ("The team's games, practices, club-wide events", 'My Team'),
        ],
        "title": "Team Parent",
        "subtitle": "A Parent of the team flagged by an Admin or Team Manager. Everything a Parent does, plus these.",
        "color": "#be185d",
        "stages": [
            ("Get access", [
                ("Be a parent with a child on the team", "Parents"),
                ("An Admin or the team's Team Manager flags you Team Parent", "Parents, Teams"),
            ]),
            ("My Team", [
                ("The team's shared contacts", "My Team"),
                ("Add and edit team events", "My Team"),
            ]),
            ("Messages", [
                ("Announcements to the team's parents and players", "Messages"),
                ("Coaches & Team Parents channel", "Messages"),
                ("Send messages to the team, now or later", "Messages"),
            ]),
            ("Volunteers", [
                ("Post sign-ups with slots; link a game or event", "Volunteer Sign-up"),
                ("Message volunteers; download the list", "Volunteer Sign-up"),
                ("Remove a volunteer", "Volunteer Sign-up"),
            ]),
            ("Photos", [
                ("Create the team's albums; upload photos and videos (up to 100 an album, 10 MB / 30 MB)", "Team Albums"),
                ("Manage their own albums: captions, remove, delete", "Team Albums"),
                ("Albums are team-only: never on the public website", "Team Albums"),
                ("Upload or change the team photo: public only after Admin approval", "My Team"),
            ]),
        ],
    },
    "parent": {
        "readonly": [
            ("Children's teams' schedule and club-wide events", 'Home'),
            ("Teammates' public details; contacts families shared", 'Players'),
            ('Team Announcements', 'Messages'),
            ("Volunteer sign-ups and who's helping (names)", 'Volunteer Sign-up'),
            ("Children's name, birth date, team, bio (the club sets them)", 'My Family'),
            ('Sign-in emails already on file', 'My Family'),
            ('Files: download and add, not replace or delete', 'My Family, Players'),
            ('Registration status; the statement', 'Registration, Billing'),
        ],
        "title": "Parent",
        "subtitle": "The family's original parent: joins online or is added by the club.",
        "color": "#16a34a",
        "stages": [
            ("Join", [
                ("Create an account and verify the email", "Sign-in"),
                ("On the website: Sign in or Register", "Club website"),
                ("Join form: your family and up to 6 children", "Join"),
                ("Club approves (meanwhile: register and pay only)", "Waiting"),
            ]),
            ("Register", [
                ("Pick a program and division: team, camp or clinic", "Registration"),
                ("Sign waivers, answer questions, discount code", "Registration"),
                ("Cart: pay several registrations and store items", "Cart"),
                ("Email: accepted; the child is placed on a team", "Email"),
            ]),
            ("Family and contact info", [
                ("Add children and up to 3 contacts (one Spouse); pick their relationship", "My Family"),
                ("Your contact details and who can see them", "My Family"),
                ("Email, text and reminder choices", "My Family › Preferences"),
                ("Approve an under-13 child's sign-in", "My Family"),
            ]),
            ("The season", [
                ("Schedule, team messages, files", "Home"),
                ("Take a volunteer spot", "Volunteer Sign-up"),
                ("Statement; pay online", "Billing"),
            ]),
        ],
    },
    "alternate-contact": {
        "readonly": [
            ("The children's profiles", 'My Family'),
            ("The family's other contacts", 'My Family'),
            ("Teammates' public details", 'Players'),
            ('Schedule, Announcements, volunteer sign-ups', 'Home'),
            
            ("The family's statement, as a Spouse, Mother or Father", 'Billing'),
        ],
        "title": "Alternate Contact",
        "subtitle": "A family contact who signs in. Sees the family; manages only their own details.",
        "color": "#0d9488",
        "stages": [
            ("Get access", [
                ("Original parent adds you with an email, or the club does", "My Family, Parents"),
                ("Invite email: You've been added", "Email"),
                ("Sign in with that email", "Sign-in"),
            ]),
            ("See", [
                ("The family and its children (read-only)", "My Family"),
                ("Schedule, team messages (no files)", "Home"),
                ("The family's statement; pay online (Spouse, Mother or Father)", "Billing"),
            ]),
            ("Your contact info", [
                ("Name, phone, contact email (the original parent sets your relationship)", "My Family"),
                ("Hide your contact from other parents", "My Family"),
                ("Email, text and reminder choices", "My Family › Preferences"),
            ]),
            ("Leave", [
                ("Remove yourself from the family", "My Family"),
            ]),
        ],
    },
    "player": {
        "readonly": [
            ("Own team's schedule and club-wide events", 'My Profile'),
            ('Team Announcements', 'Messages'),
            ('Own name, birth date, team, bio (the club sets them)', 'My Profile'),
        ],
        "title": "Player (child)",
        "subtitle": "Signs in with their own email: automatic at 13+, under 13 once a parent approves.",
        "color": "#ea580c",
        "stages": [
            ("Sign in", [
                ("A parent or the club sets the player's email", "My Family, Players"),
                ("Under 13: a parent approves sign-in", "My Family"),
                ("Sign in with that email", "Sign-in"),
            ]),
            ("My Profile", [
                ("Roster details, phone, contact email, photo", "My Profile"),
                ("Own team's schedule and club-wide events", "My Profile"),
            ]),
            ("Messages", [
                ("Read the team's Announcements (from coaches, Team Parents)", "Messages"),
                ("Players + Coaches group, if the team has it (not 13U)", "Messages"),
                ("Never a one-to-one message", "Messages"),
            ]),
        ],
    },
    "sponsor": {
        "readonly": [
            ("Their sponsorship: level, dates, benefits, limits", "My Sponsorship"),
            ("Their posts and whether each is approved", "My Sponsorship"),
            ("What they've paid: receipts", "My Sponsorship"),
        ],
        "title": "Sponsor",
        "subtitle": "Buys a sponsorship; logo, link, message and events show only once the Admin approves (Tasks).",
        "color": "#0369a1",
        "stages": [
            ("Buy", [
                ("Sign up and verify the email", "Sign-in"),
                ("Pick a sponsorship level on the club's website", "Sponsor packages"),
                ("Pay for it; email receipt", "Checkout"),
            ]),
            ("Post", [
                ("Upload their logo and website link (changes re-approved)", "My Sponsorship"),
                ("Write the sponsor message (up to the level's limit)", "My Sponsorship"),
                ("Post events for the sponsorship (up to the level's event limit)", "My Sponsorship"),
            ]),
            ("Approval", [
                ("The Admin approves or rejects the logo, link, message and each event; nothing shows before", "Admin › Tasks"),
                ("A post can't be changed once submitted; a rejected one is rewritten as a new post", "My Sponsorship"),
            ]),
            ("Live", [
                ("Approved posts show on the website for the sponsorship's dates", "Club website"),
            ]),
        ],
    },
    "visitor": {
        "readonly": [
            ("Schedule, scores, news, public rosters", "Club website"),
            ("Staff who chose to show, sponsors, programs", "Club website"),
            ("Store items, payment methods, sponsor packages", "Club website"),
            ("Privacy and cookie policies, club terms", "Footer"),
        ],
        "title": "Visitor",
        "subtitle": "Anyone on the public website, not signed in. Browses only: paying for anything needs a login.",
        "color": "#64748b",
        "stages": [
            ("Browse", [
                ("Schedule, scores, news, rosters, sponsors, programs", "Club website"),
            ]),
            ("Want to pay or join?", [
                ("Give, Buy, Register or a sponsor package: asked to sign in or create an account", "Sign-in"),
                ("Signed in, they continue as a Supporter, Parent or Sponsor", "Supporter, Parent, Sponsor"),
            ]),
        ],
    },
    "supporter": {
        "readonly": [
            ("Their receipts (by email)", "Email"),
            ("The public website, like a visitor", "Club website"),
        ],
        "title": "Supporter",
        "subtitle": "Signed in with a verified email but no club role. Every payment needs this login.",
        "color": "#475569",
        "stages": [
            ("Sign in", [
                ("Create an account and verify the email (or sign in)", "Sign-in"),
            ]),
            ("Pay", [
                ("Donate or support the club", "Give"),
                ("Buy store items", "Store"),
                ("Buy a sponsorship: becomes a Sponsor", "Sponsor packages"),
            ]),
            ("After", [
                ("Email receipt (a non-profit's says no goods or services given)", "Email"),
            ]),
        ],
    },
}

COL_W, ARROW_W, PAD, TOP = 232, 34, 24, 74
BOX_PAD, LINE, SMALL_LINE, BOX_GAP = 10, 17, 15, 12
TEXT_CHARS, WHERE_CHARS = 27, 34
FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"


def wrap(text, width):
    lines, line = [], ""
    for word in text.split():
        if line and len(line) + 1 + len(word) > width:
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    return lines + ([line] if line else [])


def step_height(step):
    return BOX_PAD * 2 + LINE * len(wrap(step[0], TEXT_CHARS)) + SMALL_LINE * len(wrap(step[1], WHERE_CHARS))


def draw(role):
    stages = role["stages"]
    readonly = role.get("readonly", [])
    n = len(stages)
    cols = n + (1 if readonly else 0)
    width = PAD * 2 + cols * COL_W + (cols - 1) * ARROW_W
    head_y = TOP + 24
    body_y = head_y + 46
    col_h = max(sum(step_height(s) + BOX_GAP for s in steps) for _, steps in stages + [("", readonly)])
    legend_y = body_y + col_h + 12
    height = legend_y + 40
    color = role["color"]
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
        f'font-family="{FONT}" role="img" aria-label="{escape(role["title"])} workflow">',
        f'<title>{escape(role["title"])} workflow</title>',
        '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">'
        f'<path d="M0,0 L10,5 L0,10 z" fill="{color}"/></marker></defs>',
        f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
        f'<rect width="{width}" height="{TOP}" fill="{color}"/>',
        f'<text x="{PAD}" y="32" font-size="22" font-weight="700" fill="#ffffff">{escape(role["title"])}</text>',
        f'<text x="{PAD}" y="56" font-size="13" fill="#ffffff" fill-opacity="0.9">{escape(role["subtitle"])}</text>',
    ]
    number = 0
    for i, (stage, steps) in enumerate(stages):
        x = PAD + i * (COL_W + ARROW_W)
        planned_stage = all(len(s) > 2 and s[2] for s in steps)
        fill = "#fef3c7" if planned_stage else "#f1f5f9"
        out.append(f'<rect x="{x}" y="{head_y}" width="{COL_W}" height="34" rx="8" fill="{fill}" stroke="{color}" stroke-width="1.5"'
                   + (' stroke-dasharray="6 4"' if planned_stage else "") + "/>")
        out.append(f'<text x="{x + COL_W / 2}" y="{head_y + 22}" font-size="14" font-weight="700" fill="#0f172a" '
                   f'text-anchor="middle">{escape(stage)}</text>')
        if i < n - 1:
            ay = head_y + 17
            out.append(f'<line x1="{x + COL_W + 4}" y1="{ay}" x2="{x + COL_W + ARROW_W - 4}" y2="{ay}" stroke="{color}" '
                       'stroke-width="2" marker-end="url(#arrow)"/>')
        y = body_y
        for step in steps:
            number += 1
            planned = len(step) > 2 and step[2]
            h = step_height(step)
            stroke = "#d97706" if planned else "#cbd5e1"
            out.append(f'<rect x="{x}" y="{y}" width="{COL_W}" height="{h}" rx="8" fill="{"#fffbeb" if planned else "#ffffff"}" '
                       f'stroke="{stroke}" stroke-width="1.5"' + (' stroke-dasharray="6 4"' if planned else "") + "/>")
            badge = "#d97706" if planned else color
            out.append(f'<circle cx="{x + 16}" cy="{y + 18}" r="10" fill="{badge}"/>')
            out.append(f'<text x="{x + 16}" y="{y + 22}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">{number}</text>')
            ty = y + BOX_PAD + 13
            for line in wrap(step[0], TEXT_CHARS):
                out.append(f'<text x="{x + 34}" y="{ty}" font-size="13" fill="#0f172a">{escape(line)}</text>')
                ty += LINE
            for line in wrap(step[1], WHERE_CHARS):
                out.append(f'<text x="{x + 34}" y="{ty}" font-size="11" fill="{"#b45309" if planned else "#64748b"}">{escape(line)}</text>')
                ty += SMALL_LINE
            y += h + BOX_GAP
    if readonly:
        x = PAD + n * (COL_W + ARROW_W)
        out.append(f'<rect x="{x}" y="{head_y}" width="{COL_W}" height="34" rx="8" fill="#f8fafc" stroke="#94a3b8" '
                   'stroke-width="1.5" stroke-dasharray="2 3"/>')
        out.append(f'<text x="{x + COL_W / 2}" y="{head_y + 22}" font-size="14" font-weight="700" fill="#475569" '
                   'text-anchor="middle">Can see (read-only)</text>')
        y = body_y
        for step in readonly:
            planned = len(step) > 2 and step[2]
            h = step_height(step)
            out.append(f'<rect x="{x}" y="{y}" width="{COL_W}" height="{h}" rx="8" fill="{"#fffbeb" if planned else "#f8fafc"}" '
                       f'stroke="{"#d97706" if planned else "#cbd5e1"}" stroke-width="1.5" stroke-dasharray="{"6 4" if planned else "2 3"}"/>')
            # An eye: what they can see.
            out.append(f'<ellipse cx="{x + 16}" cy="{y + 18}" rx="9" ry="5.5" fill="none" stroke="#64748b" stroke-width="1.5"/>')
            out.append(f'<circle cx="{x + 16}" cy="{y + 18}" r="2.5" fill="#64748b"/>')
            ty = y + BOX_PAD + 13
            for line in wrap(step[0], TEXT_CHARS):
                out.append(f'<text x="{x + 34}" y="{ty}" font-size="13" fill="#334155">{escape(line)}</text>')
                ty += LINE
            for line in wrap(step[1], WHERE_CHARS):
                out.append(f'<text x="{x + 34}" y="{ty}" font-size="11" fill="{"#b45309" if planned else "#64748b"}">{escape(line)}</text>')
                ty += SMALL_LINE
            y += h + BOX_GAP
    out += [
        f'<rect x="{PAD}" y="{legend_y}" width="18" height="14" rx="3" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>',
        f'<text x="{PAD + 26}" y="{legend_y + 12}" font-size="12" fill="#334155">Built (grey text: where in the app)</text>',
        f'<rect x="{PAD + 260}" y="{legend_y}" width="18" height="14" rx="3" fill="#fffbeb" stroke="#d97706" stroke-width="1.5" stroke-dasharray="4 3"/>',
        f'<text x="{PAD + 286}" y="{legend_y + 12}" font-size="12" fill="#334155">Planned, not built yet</text>',
        f'<rect x="{PAD + 460}" y="{legend_y}" width="18" height="14" rx="3" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="2 3"/>',
        f'<text x="{PAD + 486}" y="{legend_y + 12}" font-size="12" fill="#334155">Can see, can\'t change</text>',
        "</svg>",
    ]
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    for key, role in ROLES.items():
        with open(os.path.join(HERE, f"{key}.svg"), "w") as f:
            f.write(draw(role))
    print(f"wrote {len(ROLES)} diagrams")
