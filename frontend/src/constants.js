// Fixed values: what more than one file uses, and limits that mirror the
// Lambdas (backend/common/constants.py). Only values: no imports, no
// functions. A list only one screen uses stays in that screen; the website's
// own values stay in render/render.js, which mirrors renderer.py.

// --- Clubs ---

// Club Info's Sport: what the club plays, from the sports widely played at
// U.S. high schools (NFHS-sanctioned), plus Multi-sport and Other. Keys
// match CLUB_SPORTS in backend/common/common.py (test_club_sports checks).
export const CLUB_SPORTS = [
  ["", "Not set"],
  ["baseball", "Baseball"],
  ["basketball", "Basketball"],
  ["bowling", "Bowling"],
  ["cheer", "Cheer"],
  ["cross_country", "Cross country"],
  ["dance", "Dance"],
  ["field_hockey", "Field hockey"],
  ["flag_football", "Flag football"],
  ["football", "Football"],
  ["golf", "Golf"],
  ["gymnastics", "Gymnastics"],
  ["ice_hockey", "Ice hockey"],
  ["lacrosse", "Lacrosse"],
  ["rugby", "Rugby"],
  ["skiing", "Skiing"],
  ["soccer", "Soccer"],
  ["softball", "Softball"],
  ["swimming", "Swimming & diving"],
  ["tennis", "Tennis"],
  ["track", "Track & field"],
  ["volleyball", "Volleyball"],
  ["beach_volleyball", "Beach volleyball"],
  ["water_polo", "Water polo"],
  ["wrestling", "Wrestling"],
  ["multi", "Multi-sport"],
  ["other", "Other"],
];

export const PACIFIC = "America/Los_Angeles";

// Representative IANA zones keep the selector short while preserving
// regional differences in daylight saving time.
export const CLUB_TIME_ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona (no daylight saving)"],
  [PACIFIC, "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["America/Adak", "Western Aleutian Islands"],
  ["Pacific/Honolulu", "Hawaii"],
  ["America/Puerto_Rico", "Puerto Rico and U.S. Virgin Islands"],
  ["Pacific/Pago_Pago", "American Samoa"],
  ["Pacific/Guam", "Guam and Northern Mariana Islands"],
];

// Features an add-on can turn on (the sites Lambda's ADDON_FEATURES), kept as
// 1 in its `adds`.
export const ADDON_FEATURES = { site_builder: "Website", store: "Store", albums: "Photo albums", own_domain: "Migrate domain name", register_domain: "Purchase domain name" };

// The hash route of My Clubs: also /buy, /pay/<purchase_id>, /paid/<purchase_id>
export const MY_CLUBS = "#/manager";

// A bought club's subscription (My Clubs, Platform): [label, pill class].
export const CLUB_STATUS = {
  paid: ["Paid", "pill pill-live"],
  due: ["Due soon", "pill pill-warn"],
  // Not renewed (common.subscription_state): 30 days still working, then
  // stopped (website offline, nobody in) until renewed; deleted at a year.
  grace: ["Ended: renew within 30 days", "pill pill-danger"],
  stopped: ["Stopped: renew to turn it back on", "pill pill-danger"],
  // Never bought (a club from before plans, or a free set-up): it works, with
  // no plan's limits; its Club Managers can put it on a plan.
  unpaid: ["No bundle yet", "pill"],
  // A plan put on it (a Platform Admin, not a purchase) with no year paid:
  // it works with the plan's limits; paying gives it its first year.
  no_year: ["Not paid yet", "pill pill-warn"],
};

// --- People and roles ---

// Staff roles, as stored in the Staff table. (Scorekeeper isn't one: a
// team tag. A coach who keeps score for another team scores it in Content,
// Editor's gamesAll.)
export const ROLE_ORDER = ["admin", "club_manager", "site_builder", "content_editor", "team_manager", "coach", "accounting"];

// Family roles, as the sites and family Lambdas return them.
export const FAMILY_ROLES = ["parent", "player", "sponsor", "scorekeeper"];

// Who a family's contacts are to it (common.RELATIONSHIPS).
export const RELATIONSHIPS = ["Spouse", "Mother", "Father", "Grandparent", "Guardian", "Other"];

// Guardian extras (common.guardian_extras): how a parent or contact would
// like to be reached, and whether they're an emergency contact.
export const PREFERS = [["", "No preference"], ["email", "Email"], ["call", "Phone call"], ["text", "Text message"]];

// A family's other contacts, and the children someone joining online adds
// (common.MAX_CONTACTS, the family Lambda's MAX_JOIN_CHILDREN).
export const MAX_CONTACTS = 3;
export const MAX_JOIN_CHILDREN = 6;

// --- Teams, schedule and places ---

// The divisions teams and programs pick from (teams.js, divisionOptions).
export const DIVISIONS = Array.from({ length: 11 }, (_, i) => `${i + 7}U`);

// Players + Coaches groups: only teams of this age and up.
export const PLAYERS_GROUP_MIN_AGE = 14;

// U.S. states, for addresses (address.js).
export const STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"],
  ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"],
  ["OR", "Oregon"], ["PA", "Pennsylvania"], ["PR", "Puerto Rico"], ["RI", "Rhode Island"], ["SC", "South Carolina"],
  ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

// --- Registration and billing ---

export const REGISTRATION_STATUSES = [
  ["pending", "Pending"],
  ["accepted", "Accepted"],
  ["waitlisted", "Waitlisted"],
  ["declined", "Declined"],
  ["withdrawn", "Withdrawn"],
];

// Pending, waitlisted and accepted registrations count; withdrawn and
// declined ones free the division up again.
export const ACTIVE_REGISTRATIONS = ["pending", "waitlisted", "accepted"];

// How a charge's status looks (Billing, and Registration's Billing column).
export const CHARGE_CLASS = { paid: "pill pill-live", partial: "pill", due: "pill", overdue: "pill pill-danger" };

// Of one store item in a cart.
export const MAX_QUANTITY = 20;
export const QUANTITIES = Array.from({ length: MAX_QUANTITY }, (_, n) => n + 1); // 1..MAX_QUANTITY, for pickers

// --- Sponsors ---

export const DEFAULT_SPONSOR_TIERS = ["Banner", "Court", "Friend of the Program"];

// Limits (mirror the sponsors Lambda).
export const MAX_LEVELS = 30;
export const MAX_BENEFITS = 12;
export const MAX_SPONSOR_MESSAGE = 1000;

// --- Messages ---

// Limits (mirror common.py's MAX_SUBJECT and MAX_BODY, and the messages
// Lambda's MAX_ATTACHMENTS); MAX_TEXT: one text message.
export const MAX_SUBJECT = 120;
export const MAX_BODY = 2000;
export const MAX_FILES = 5;
export const MAX_TEXT = 480;

// A person's own club announcements, as a team with one channel; and every
// team's groups at once.
export const CLUB_INBOX = "club";
export const ALL_GROUPS = "all";

export const TEAM_GROUPS = ["parents", "coaches", "players"]; // everyone on a team

export const EMAIL_ONLY_NOTE = "Until the latest backend is deployed, scheduled ones go by email only.";

// Reminders: when, for each kind (announce.js).
export const REMIND_KINDS = [["remind_game", "Games"], ["remind_practice", "Practices"], ["remind_event", "Events"]];
export const REMIND_WHEN = [["", "Off"], ["day", "Day before"], ["hours", "2 hours before"], ["both", "Both times"]];

// --- Volunteer sign-ups ---

// Limits (mirror the signups Lambda).
export const MAX_SLOTS = 20;
export const MAX_NEEDED = 50;

// --- Uploads and files ---

// Upload size limits, matching the uploads Lambda (S3 enforces them; the
// editor checks first so nobody waits through an upload that will fail).
export const UPLOAD_LIMITS = { image: 10 * 1024 * 1024, video: 30 * 1024 * 1024 };

// Team albums' types (team_albums.py IMAGE_TYPES, VIDEO_TYPES).
export const TEAM_ALBUM_TYPES = { image: ["image/jpeg", "image/png", "image/webp"], video: ["video/mp4", "video/quicktime"] };

// Player and family files, and files on messages (the files Lambda's TYPES
// and MAX_BYTES).
export const FILE_TYPES = { "application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG" };
export const FILE_ACCEPT = Object.keys(FILE_TYPES).join(",");
export const FILE_LIMIT = 10 * 1024 * 1024;

// Who owns clubs (the sites Lambda's ENTITY_KINDS; GET /plans sends them too).
export const ENTITY_KINDS = { business: "Business", school: "School", nonprofit: "Non-profit" };
