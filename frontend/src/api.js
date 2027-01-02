import { getIdToken, logout } from "./auth.js";
import { FILE_LIMIT, FILE_TYPES, TEAM_ALBUM_TYPES, UPLOAD_LIMITS } from "./constants.js";
import { imagePreview } from "./media.js";

const SITE_ACTION_RE = /^#\/sites\/([\w-]+)(?:\/[\w-]+)?(?:\/([\w-]+))?/;

async function apiFetch(path, { method = "GET", body } = {}) {
  const response = await fetch(`${window.APP_CONFIG.apiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getIdToken()}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  // 403 "Forbidden" is our authorizer's no (infra/signin.tf), like API
  // Gateway's own 401; the handlers' 403s come with an `error`.
  if (response.status === 401 || (response.status === 403 && (await response.clone().json().catch(() => ({}))).message === "Forbidden")) {
    logout();
    throw new Error("Your session has ended.");
  }
  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // The status and body ride along, for callers that tell errors apart
    // (e.g. a save conflict: 409 with { conflict: true }).
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

// The owners that hold private files.
export const playerFiles = (playerId) => `players/${playerId}`;
export const familyFiles = (familyId) => `families/${familyId}`;

// Why a file can't be uploaded because of its size, or "".
export function tooLarge(file) {
  const video = file.type.startsWith("video/");
  const limit = video ? UPLOAD_LIMITS.video : UPLOAD_LIMITS.image;
  if (file.size <= limit) return "";
  const mb = (bytes) => Math.round(bytes / (1024 * 1024));
  return `${file.name} is ${mb(file.size)} MB; ${video ? "videos" : "images"} can be up to ${mb(limit)} MB.`;
}

export const api = {
  listSites: () => apiFetch("/sites"),
  // The clubs and whether this person is a Platform admin: { clubs, platform_admin }.
  // (A backend from before `me` answers the list alone: not a Platform admin.)
  listSitesAndMe: () => apiFetch("/sites?me=1").then((me) => (Array.isArray(me) ? { clubs: me, platform_admin: false } : me)),
  createSite: (site) => apiFetch("/sites", { method: "POST", body: site }),
  getSite: (siteId) => apiFetch(`/sites/${siteId}`),
  updateSite: (siteId, fields) => apiFetch(`/sites/${siteId}`, { method: "PUT", body: fields }),
  deleteSite: (siteId) => apiFetch(`/sites/${siteId}`, { method: "DELETE" }),
  // The website on a domain the club owns (sites/domains.py).
  connectDomain: (siteId, domain) => apiFetch(`/sites/${siteId}/domain`, { method: "PUT", body: { domain } }),
  checkDomain: (siteId) => apiFetch(`/sites/${siteId}/domain/check`, { method: "POST" }),
  // A new domain we register for the club (sites/domain_buy.py).
  // My Clubs' Add-Ons › Purchase domain name (Club Managers, before the club can register one).
  searchClubDomain: (siteId, name) => apiFetch(`/manager/clubs/${siteId}/domain/search`, { method: "POST", body: { name } }),
  searchDomain: (siteId, name) => apiFetch(`/sites/${siteId}/domain/search`, { method: "POST", body: { name } }),
  registerDomain: (siteId, body) => apiFetch(`/sites/${siteId}/domain/register`, { method: "POST", body }),
  removeDomain: (siteId) => apiFetch(`/sites/${siteId}/domain`, { method: "DELETE" }),

  createPage: (siteId, page) => apiFetch(`/sites/${siteId}/pages`, { method: "POST", body: page }),
  updatePage: (siteId, pageId, fields) => apiFetch(`/sites/${siteId}/pages/${pageId}`, { method: "PUT", body: fields }),
  deletePage: (siteId, pageId, version) => apiFetch(`/sites/${siteId}/pages/${pageId}`, { method: "DELETE", body: { base_updated_at: version ?? null } }),

  addStaff: (siteId, member) => apiFetch(`/sites/${siteId}/staff`, { method: "POST", body: member }),
  updateStaff: (siteId, email, fields) =>
    apiFetch(`/sites/${siteId}/staff/${encodeURIComponent(email)}`, { method: "PUT", body: fields }),
  removeStaff: (siteId, email) => apiFetch(`/sites/${siteId}/staff/${encodeURIComponent(email)}`, { method: "DELETE" }),
  // Disable or re-enable everything an email can do in the club (staff and
  // family roles), keeping their roles and links.
  setAccess: (siteId, email, disabled) =>
    apiFetch(`/sites/${siteId}/access/${encodeURIComponent(email)}`, { method: "PUT", body: { disabled } }),

  createSeason: (siteId, season) => apiFetch(`/sites/${siteId}/seasons`, { method: "POST", body: season }),
  updateSeason: (siteId, seasonId, fields) => apiFetch(`/sites/${siteId}/seasons/${seasonId}`, { method: "PUT", body: fields }),
  deleteSeason: (siteId, seasonId) => apiFetch(`/sites/${siteId}/seasons/${seasonId}`, { method: "DELETE" }),

  createTeam: (siteId, team) => apiFetch(`/sites/${siteId}/teams`, { method: "POST", body: team }),
  updateTeam: (siteId, teamId, fields) => apiFetch(`/sites/${siteId}/teams/${teamId}`, { method: "PUT", body: fields }),
  deleteTeam: (siteId, teamId) => apiFetch(`/sites/${siteId}/teams/${teamId}`, { method: "DELETE" }),
  createGame: (siteId, game) => apiFetch(`/sites/${siteId}/schedule`, { method: "POST", body: game }),
  // A Scorekeeper's teams and games (the schedule Lambda; not staff).
  getScores: (siteId) => apiFetch(`/sites/${siteId}/scores`),
  updateGame: (siteId, gameId, fields) => apiFetch(`/sites/${siteId}/schedule/${gameId}`, { method: "PUT", body: fields }),
  deleteGame: (siteId, gameId) => apiFetch(`/sites/${siteId}/schedule/${gameId}`, { method: "DELETE" }),
  createPlayer: (siteId, player) => apiFetch(`/sites/${siteId}/players`, { method: "POST", body: player }),
  updatePlayer: (siteId, playerId, fields) => apiFetch(`/sites/${siteId}/players/${playerId}`, { method: "PUT", body: fields }),
  deletePlayer: (siteId, playerId) => apiFetch(`/sites/${siteId}/players/${playerId}`, { method: "DELETE" }),
  createLocation: (siteId, location) => apiFetch(`/sites/${siteId}/locations`, { method: "POST", body: location }),
  updateLocation: (siteId, locationId, fields) =>
    apiFetch(`/sites/${siteId}/locations/${locationId}`, { method: "PUT", body: fields }),
  deleteLocation: (siteId, locationId) => apiFetch(`/sites/${siteId}/locations/${locationId}`, { method: "DELETE" }),
  createAlbum: (siteId, album) => apiFetch(`/sites/${siteId}/albums`, { method: "POST", body: album }),
  updateAlbum: (siteId, albumId, fields) => apiFetch(`/sites/${siteId}/albums/${albumId}`, { method: "PUT", body: fields }),
  deleteAlbum: (siteId, albumId) => apiFetch(`/sites/${siteId}/albums/${albumId}`, { method: "DELETE" }),
  createSponsor: (siteId, sponsor) => apiFetch(`/sites/${siteId}/sponsors`, { method: "POST", body: sponsor }),
  updateSponsor: (siteId, sponsorId, fields) => apiFetch(`/sites/${siteId}/sponsors/${sponsorId}`, { method: "PUT", body: fields }),
  deleteSponsor: (siteId, sponsorId) => apiFetch(`/sites/${siteId}/sponsors/${sponsorId}`, { method: "DELETE" }),
  // Levels with their details ({name, price_cents, ...}); answers both
  // sponsor_tiers (names) and sponsor_levels.
  setSponsorLevels: (siteId, levels) => apiFetch(`/sites/${siteId}/sponsor-tiers`, { method: "PUT", body: { levels } }),
  createPost: (siteId, post) => apiFetch(`/sites/${siteId}/news`, { method: "POST", body: post }),
  updatePost: (siteId, postId, fields) => apiFetch(`/sites/${siteId}/news/${postId}`, { method: "PUT", body: fields }),
  deletePost: (siteId, postId) => apiFetch(`/sites/${siteId}/news/${postId}`, { method: "DELETE" }),

  // Team messages (the messages Lambda): every team and channel the
  // caller reads, with unread counts; one channel's messages (newest page,
  // or older than `before`); post ("direct" + `to` starts a conversation);
  // remove (the writer or an admin).
  getMessages: (siteId) => apiFetch(`/sites/${siteId}/messages`),
  // Billing (the billing Lambda), records only: the club's ledger and
  // balances (admins, Accounting); add a charge, payment or credit (a
  // charge may go to a player, a team, or every family); edit words or void
  // ({ void: true, reason }); a parent's own statement.
  getBilling: (siteId) => apiFetch(`/sites/${siteId}/billing`),
  // What needs action (tasks Lambda); summary = only the count.
  getTasks: (siteId) => apiFetch(`/sites/${siteId}/tasks`),
  taskCount: (siteId) => apiFetch(`/sites/${siteId}/tasks?summary=1`),
  // The audit log (admins); `before` = the previous page's `next`.
  // Email and text choices (contacts Lambda).
  getMyPreferences: (siteId) => apiFetch(`/sites/${siteId}/family/preferences`),
  updateMyPreferences: (siteId, change) => apiFetch(`/sites/${siteId}/family/preferences`, { method: "PUT", body: change }),
  getClubPreferences: (siteId) => apiFetch(`/sites/${siteId}/preferences`),
  getAudit: (siteId, before) => apiFetch(`/sites/${siteId}/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`),
  addBillingEntry: (siteId, entry) => apiFetch(`/sites/${siteId}/billing`, { method: "POST", body: entry }),
  updateBillingEntry: (siteId, entryId, fields) => apiFetch(`/sites/${siteId}/billing/${entryId}`, { method: "PUT", body: fields }),
  getFamilyBilling: (siteId) => apiFetch(`/sites/${siteId}/family/billing`),
  // Recurring bills, overdue-reminder settings, discount codes on bills.
  saveBillSchedule: (siteId, scheduleId, body) =>
    apiFetch(`/sites/${siteId}/billing/schedules${scheduleId ? `/${scheduleId}` : ""}`, { method: scheduleId ? "PUT" : "POST", body }),
  deleteBillSchedule: (siteId, scheduleId) => apiFetch(`/sites/${siteId}/billing/schedules/${scheduleId}`, { method: "DELETE" }),
  saveBillingSettings: (siteId, body) => apiFetch(`/sites/${siteId}/billing/settings`, { method: "PUT", body }),
  applyBillCode: (siteId, body) => apiFetch(`/sites/${siteId}/family/billing/code`, { method: "POST", body }),
  // Online payments (billing Lambda, payments.py): open a checkout, read it,
  // and pay it in the mock provider's test checkout.
  startCheckout: (siteId, familyId, amountCents) =>
    apiFetch(`/sites/${siteId}/family/billing/checkout`, { method: "POST", body: { family_id: familyId, amount_cents: amountCents } }),
  getCheckout: (siteId, paymentId) => apiFetch(`/sites/${siteId}/family/billing/checkout/${paymentId}`),
  // Giving and the store from the public site (any signed-in person).
  getGiveInfo: (siteId) => apiFetch(`/sites/${siteId}/give`),
  startGive: (siteId, body) => apiFetch(`/sites/${siteId}/give/checkout`, { method: "POST", body }),
  // A Sponsor's own sponsorships (sponsors Lambda, sponsorship.py).
  getSponsorship: (siteId) => apiFetch(`/sites/${siteId}/sponsorship`),
  updateSponsorship: (siteId, sponsorId, fields) => apiFetch(`/sites/${siteId}/sponsorship/${sponsorId}`, { method: "PUT", body: fields }),
  postSponsorEvent: (siteId, sponsorId, fields) => apiFetch(`/sites/${siteId}/sponsorship/${sponsorId}/events`, { method: "POST", body: fields }),
  // Admins and Club Managers: {part listing/message/event, event_id, decision approve/reject, reason}.
  reviewSponsor: (siteId, sponsorId, review) => apiFetch(`/sites/${siteId}/sponsors/${sponsorId}`, { method: "PUT", body: { review } }),
  getGiveCheckout: (siteId, paymentId) => apiFetch(`/sites/${siteId}/give/checkout/${paymentId}`),
  payGiveCheckout: (siteId, paymentId, cardNumber) =>
    apiFetch(`/sites/${siteId}/give/checkout/${paymentId}/pay`, { method: "POST", body: { card_number: cardNumber } }),
  payCheckout: (siteId, paymentId, cardNumber) =>
    apiFetch(`/sites/${siteId}/family/billing/checkout/${paymentId}/pay`, { method: "POST", body: { card_number: cardNumber } }),
  // Volunteer sign-ups (the signups Lambda): the caller's teams' sheets;
  // Team Parents and admins save and delete them; parents take a spot or
  // give it up; managers remove someone by their opaque id (`person`).
  getSignups: (siteId) => apiFetch(`/sites/${siteId}/signups`),
  saveSignup: (siteId, sheetId, sheet) =>
    apiFetch(sheetId ? `/sites/${siteId}/signups/${sheetId}` : `/sites/${siteId}/signups`, { method: sheetId ? "PUT" : "POST", body: sheet }),
  deleteSignup: (siteId, sheetId) => apiFetch(`/sites/${siteId}/signups/${sheetId}`, { method: "DELETE" }),
  messageVolunteers: (siteId, sheetId, body) => apiFetch(`/sites/${siteId}/signups/${sheetId}/message`, { method: "POST", body }),
  volunteer: (siteId, sheetId, slotId, joining, person) =>
    apiFetch(`/sites/${siteId}/signups/${sheetId}/slots/${slotId}${person ? `?person=${encodeURIComponent(person)}` : ""}`, {
      method: joining ? "POST" : "DELETE",
    }),
  unreadMessages: (siteId) => apiFetch(`/sites/${siteId}/messages?summary=1`),
  // One mail thread, whole; opening it reads it.
  getMail: (siteId, teamId, channel, thread) => apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}?thread=${encodeURIComponent(thread)}`),
  getChannel: (siteId, teamId, channel, before) =>
    apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}${before ? `?before=${encodeURIComponent(before)}` : ""}`),
  postMessage: (siteId, teamId, channel, body, to, attachments, extra) =>
    apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}`, {
      method: "POST",
      body: { body, ...(to ? { to } : {}), ...(attachments?.length ? { attachments } : {}), ...extra },
    }),
  // Announcements (messages Lambda, outbox.py): to the whole club or a
  // team's parents, coaches, players (club: staff too), now or at send_at
  // (epoch ms), each person the way they chose. Scheduled ones can be edited or canceled until they go.
  saveSendLists: (siteId, lists) => apiFetch(`/sites/${siteId}/outbox-lists`, { method: "PUT", body: { lists } }),
  // Platform admins only (404 for everyone else).
  getPlatformClubs: () => apiFetch("/platform/clubs"),
  platformAction: (siteId, body) => apiFetch(`/platform/clubs/${siteId}`, { method: "PUT", body }),
  // One club for Platform Admins: plan or bundle, Club Managers, purchases, codes.
  getPlatformClub: (siteId) => apiFetch(`/platform/clubs/${siteId}`),
  saveEntity: (entity, entityId) => apiFetch(entityId ? `/platform/entities/${encodeURIComponent(entityId)}` : "/platform/entities",
    { method: entityId ? "PUT" : "POST", body: entity }),
  deleteEntity: (entityId) => apiFetch(`/platform/entities/${encodeURIComponent(entityId)}`, { method: "DELETE" }),
  // An entity's Club Managers: Platform Admins (`platform`), or its own Club Managers (My Clubs).
  addEntityManager: (entityId, body, platform) => apiFetch(`${platform ? "/platform" : ""}/entities/${encodeURIComponent(entityId)}/managers`, { method: "POST", body }),
  removeEntityManager: (entityId, email, platform) =>
    apiFetch(`${platform ? "/platform" : ""}/entities/${encodeURIComponent(entityId)}/managers/${encodeURIComponent(email)}`, { method: "DELETE" }),
  getPlatformPurchases: () => apiFetch("/platform/purchases"),
  // Platform › Log: Platform Admins' actions and every platform email, a page at a time.
  getPlatformLog: (before) => apiFetch(`/platform/log${before ? `?before=${encodeURIComponent(before)}` : ""}`),
  // `confirm`: the club's name, typed out.
  refundPurchase: (purchase, reason, confirm) => apiFetch(`/platform/purchases/${encodeURIComponent(purchase.purchase_id)}`,
    { method: "PUT", body: { action: "refund", email: purchase.email, reason, confirm } }),
  // A purchase waiting for approval: {action: "approve"}, {action: "decline", reason},
  // or {action: "paid", method: "check"|"cash", reference}.
  reviewPurchase: (purchase, body) => apiFetch(`/platform/purchases/${encodeURIComponent(purchase.purchase_id)}`,
    { method: "PUT", body: { email: purchase.email, ...body } }),
  // Plans clubs are bought on (sites/plans.py): {plans, integrations, defaults}.
  getPlatformPlans: () => apiFetch("/platform/plans"),
  // Another club of a bundle the person bought (My Clubs).
  addBundleClub: (purchaseId, club) => apiFetch(`/purchases/${encodeURIComponent(purchaseId)}/clubs`, { method: "POST", body: club }),
  deletePlan: (planId) => apiFetch(`/platform/plans/${encodeURIComponent(planId)}`, { method: "DELETE" }),
  orderPlans: (planIds) => apiFetch("/platform/plan-order", { method: "PUT", body: { plan_ids: planIds } }),
  // The plan's album space a club uses (uploads Lambda): {used_bytes, limit_bytes}.
  getStorage: (siteId) => apiFetch(`/sites/${siteId}/storage`),
  // Club Info › Usage (sites Lambda, Admins): the website's visits and album space.
  getUsage: (siteId) => apiFetch(`/sites/${siteId}/usage`),
  // What each option costs on its own (sites/prices.py); GET /platform/plans has them (`prices`).
  savePrices: (prices) => apiFetch("/platform/prices", { method: "PUT", body: prices }),
  // The extra items clubs buy, priced from Default prices (sites/addons.py): {addons, adds, features}.
  getPlatformAddons: () => apiFetch("/platform/addons"),
  // One club in My Clubs (sites/manager.py), and its website sent elsewhere
  // or on a maintenance page ({offline: {mode, url, message}} or {offline: null}).
  getManagedClub: (siteId) => apiFetch(`/manager/clubs/${encodeURIComponent(siteId)}`),
  setClubWebsite: (siteId, offline) => apiFetch(`/manager/clubs/${encodeURIComponent(siteId)}/website`, { method: "PUT", body: { offline } }),
  // Discount codes for buying a club (sites/codes.py).
  getPlatformCodes: () => apiFetch("/platform/codes"),
  saveCode: (body, code) => apiFetch(code ? `/platform/codes/${encodeURIComponent(code)}` : "/platform/codes",
    { method: code ? "PUT" : "POST", body }),
  savePlan: (plan, planId) => apiFetch(planId ? `/platform/plans/${encodeURIComponent(planId)}` : "/platform/plans",
    { method: planId ? "PUT" : "POST", body: plan }),
  // Buying clubs and paying for another year (sites/purchases.py): the
  // person's own. `body`: {name, slug, timezone}, or {site_id}.
  getPurchases: () => apiFetch("/purchases"),
  startPurchase: (body) => apiFetch("/purchases", { method: "POST", body }),
  getPurchase: (id) => apiFetch(`/purchases/${id}`),
  // A discount code on the checkout page ("" takes it off); answers the purchase.
  applyPurchaseCode: (id, code) => apiFetch(`/purchases/${id}/code`, { method: "POST", body: { code } }),
  payPurchase: (id, cardNumber) => apiFetch(`/purchases/${id}/pay`, { method: "POST", body: { card_number: cardNumber } }),
  getOutbox: (siteId) => apiFetch(`/sites/${siteId}/outbox`),
  sendOutbox: (siteId, body) => apiFetch(`/sites/${siteId}/outbox`, { method: "POST", body }),
  updateOutbox: (siteId, outboxId, body) => apiFetch(`/sites/${siteId}/outbox/${outboxId}`, { method: "PUT", body }),
  cancelOutbox: (siteId, outboxId) => apiFetch(`/sites/${siteId}/outbox/${outboxId}`, { method: "DELETE" }),
  removeMessage: (siteId, teamId, channel, messageId) =>
    apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}/${messageId}`, { method: "DELETE" }),
  // Team albums (messages Lambda, team_albums.py): team-only, private files
  // shown through links that last an hour.
  getTeamAlbums: (siteId, teamId) => apiFetch(`/sites/${siteId}/team-albums/${teamId}`),
  createTeamAlbum: (siteId, teamId, title) => apiFetch(`/sites/${siteId}/team-albums/${teamId}`, { method: "POST", body: { title } }),
  updateTeamAlbum: (siteId, teamId, albumId, fields) =>
    apiFetch(`/sites/${siteId}/team-albums/${teamId}/${albumId}`, { method: "PUT", body: fields }),
  deleteTeamAlbum: (siteId, teamId, albumId) => apiFetch(`/sites/${siteId}/team-albums/${teamId}/${albumId}`, { method: "DELETE" }),
  // One photo or video: presigned POST, then the album adds it. Resolves to the album.
  async addTeamAlbumItem(siteId, teamId, albumId, file) {
    const video = TEAM_ALBUM_TYPES.video.includes(file.type);
    if (!video && !TEAM_ALBUM_TYPES.image.includes(file.type)) throw new Error(`${file.name}: photos can be JPEG, PNG or WebP; videos MP4 or MOV.`);
    const limit = video ? UPLOAD_LIMITS.video : UPLOAD_LIMITS.image;
    if (file.size > limit) throw new Error(`${file.name} is over ${limit / 1024 / 1024} MB.`);
    const base = `/sites/${siteId}/team-albums/${teamId}/${albumId}`;
    const { item_id, upload } = await apiFetch(`${base}/uploads`, { method: "POST", body: { content_type: file.type } });
    await postToS3(upload, file, `${file.name} is too large.`);
    return apiFetch(`${base}/items/${item_id}`, { method: "POST", body: {} });
  },
  // A coach's file for Players + Coaches: presigned POST to the private
  // bucket; resolves to its attachment id, which the next message names.
  async attachMessageFile(siteId, teamId, channel, file) {
    if (!FILE_TYPES[file.type]) throw new Error(`${file.name}: files can be PDF, JPEG, or PNG.`);
    if (file.size > FILE_LIMIT) throw new Error(`${file.name} is over 10 MB.`);
    const { attachment_id, upload } = await apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}/attachments`, {
      method: "POST",
      body: { filename: file.name, content_type: file.type },
    });
    await postToS3(upload, file, "That file is too large (10 MB max).");
    return attachment_id;
  },
  // Opens a short-lived download link (logged by the server).
  async downloadMessageFile(siteId, teamId, channel, messageId, attachmentId) {
    const { url } = await apiFetch(`/sites/${siteId}/messages/${teamId}/${channel}/${messageId}/attachments/${attachmentId}`, {
      method: "POST",
    });
    window.location.assign(url);
  },

  // The family portal (Parents and Players).
  getFamily: (siteId) => apiFetch(`/sites/${siteId}/family`),
  updateChild: (siteId, playerId, fields) =>
    apiFetch(`/sites/${siteId}/family/players/${playerId}`, { method: "PUT", body: fields }),
  // Parent and contact details, adding/removing contacts and adding children.
  // Sign-in addresses already on file stay admin-managed.
  updateMyFamily: (siteId, familyId, fields) =>
    apiFetch(`/sites/${siteId}/family/families/${familyId}`, { method: "PUT", body: fields }),

  // Families (the Parents section; admins).
  createFamily: (siteId, family) => apiFetch(`/sites/${siteId}/families`, { method: "POST", body: family }),
  updateFamily: (siteId, familyId, fields) => apiFetch(`/sites/${siteId}/families/${familyId}`, { method: "PUT", body: fields }),
  deleteFamily: (siteId, familyId) => apiFetch(`/sites/${siteId}/families/${familyId}`, { method: "DELETE" }),

  // Registration (registrations Lambda). Programs and registrations come
  // with the club GET (admins).
  createProgram: (siteId, program) => apiFetch(`/sites/${siteId}/programs`, { method: "POST", body: program }),
  updateProgram: (siteId, programId, fields) => apiFetch(`/sites/${siteId}/programs/${programId}`, { method: "PUT", body: fields }),
  deleteProgram: (siteId, programId) => apiFetch(`/sites/${siteId}/programs/${programId}`, { method: "DELETE" }),
  createRegistration: (siteId, fields) => apiFetch(`/sites/${siteId}/registrations`, { method: "POST", body: fields }),
  updateRegistration: (siteId, registrationId, fields) =>
    apiFetch(`/sites/${siteId}/registrations/${registrationId}`, { method: "PUT", body: fields }),
  deleteRegistration: (siteId, registrationId) => apiFetch(`/sites/${siteId}/registrations/${registrationId}`, { method: "DELETE" }),
  // Parents: open programs, their registrations, and their children.
  getMyRegistrations: (siteId) => apiFetch(`/sites/${siteId}/family/registrations`),
  // Joining a club online as a new family (family Lambda).
  getJoinInfo: (siteId) => apiFetch(`/sites/${siteId}/family/join`),
  joinClub: (siteId, fields) => apiFetch(`/sites/${siteId}/family/join`, { method: "POST", body: fields }),
  // What a discount code takes off a division's fee, before submitting.
  checkCode: (siteId, fields) => apiFetch(`/sites/${siteId}/family/registrations/code`, { method: "POST", body: fields }),
  // Pay a registration's fee (and an optional donation) when submitting it.
  startRegistrationCheckout: (siteId, registrationId, donationCents) =>
    apiFetch(`/sites/${siteId}/family/billing/checkout`, {
      method: "POST",
      body: { registration_id: registrationId, donation_cents: donationCents || 0 },
    }),
  // The signed-in parent's own cart, the same on every device: { cart: { registrations, items, version } }.
  getCart: (siteId) => apiFetch(`/sites/${siteId}/family/billing/cart`),
  saveCart: (siteId, cart) => apiFetch(`/sites/${siteId}/family/billing/cart`, { method: "PUT", body: cart }),
  // A parent's cart: { registrations: [{ registration_id, donation_cents }], items, note }, one payment.
  startCart: (siteId, cart) => apiFetch(`/sites/${siteId}/family/billing/checkout`, { method: "POST", body: { cart } }),
  // Discount codes (registrations Lambda; admins and Accounting).
  createDiscount: (siteId, fields) => apiFetch(`/sites/${siteId}/discounts`, { method: "POST", body: fields }),
  updateDiscount: (siteId, code, fields) => apiFetch(`/sites/${siteId}/discounts/${encodeURIComponent(code)}`, { method: "PUT", body: fields }),
  deleteDiscount: (siteId, code) => apiFetch(`/sites/${siteId}/discounts/${encodeURIComponent(code)}`, { method: "DELETE" }),
  register: (siteId, fields) => apiFetch(`/sites/${siteId}/family/registrations`, { method: "POST", body: fields }),
  withdrawRegistration: (siteId, registrationId) =>
    apiFetch(`/sites/${siteId}/family/registrations/${registrationId}`, { method: "PUT", body: { status: "withdrawn" } }),

  // Private files (contracts, forms) of an owner: playerFiles(id) or
  // familyFiles(id). See the files Lambda.
  listFiles: (siteId, owner) => apiFetch(`/sites/${siteId}/${owner}/files`),
  renameFile: (siteId, owner, fileId, name) =>
    apiFetch(`/sites/${siteId}/${owner}/files/${fileId}`, { method: "PUT", body: { name } }),
  deleteFile: (siteId, owner, fileId) => apiFetch(`/sites/${siteId}/${owner}/files/${fileId}`, { method: "DELETE" }),

  // A new file (name) or a new version of one (fileId): presigned POST to
  // the private bucket, then confirm so the server records the version.
  async uploadFile(siteId, owner, file, { name, fileId } = {}) {
    if (!FILE_TYPES[file.type]) throw new Error(`${file.name}: files can be PDF, JPEG, or PNG.`);
    if (file.size > FILE_LIMIT) throw new Error(`${file.name} is over 10 MB.`);
    const base = `/sites/${siteId}/${owner}/files`;
    const { file_id, upload } = await apiFetch(base, {
      method: "POST",
      body: { name, file_id: fileId, filename: file.name, content_type: file.type },
    });
    await postToS3(upload, file, "That file is too large (10 MB max).");
    return apiFetch(`${base}/${file_id}`, { method: "PUT", body: { confirm: true } });
  },

  // Opens a short-lived download link (logged by the server). versionId:
  // an older version (admins only).
  async downloadFile(siteId, owner, fileId, versionId) {
    const { url } = await apiFetch(`/sites/${siteId}/${owner}/files/${fileId}/download`, {
      method: "POST",
      body: versionId ? { version_id: versionId } : {},
    });
    window.location.assign(url);
  },

  // What's changed since the last Publish (pages and Website Style only).
  getChanges: (siteId) => apiFetch(`/sites/${siteId}/publish`),
  publish: (siteId) => apiFetch(`/sites/${siteId}/publish`, { method: "POST" }),
  unpublish: (siteId) => apiFetch(`/sites/${siteId}/publish`, { method: "DELETE" }),

  // Presigned POST straight to S3 (the uploads Lambda never sees the file);
  // resolves to the image's public URL on the sites distribution.
  async uploadImage(file) {
    if (tooLarge(file)) throw new Error(tooLarge(file));
    const { upload, url } = await apiFetch("/uploads", { method: "POST", body: { content_type: file.type, ...uploadPlace() } });
    await postToS3(upload, file, "That image is too large (10 MB max).");
    return url;
  },

  // A photo with an 800px preview beside it when it's large (news, staff and
  // player photos: cards show the preview). Resolves to { url, preview }.
  async uploadPhoto(file) {
    if (tooLarge(file)) throw new Error(tooLarge(file));
    const blob = file.type === "image/gif" ? null : await imagePreview(file);
    const result = await apiFetch("/uploads", { method: "POST", body: { content_type: file.type, preview: !!blob, ...uploadPlace() } });
    await postToS3(result.upload, file, "That image is too large (10 MB max).");
    let preview = "";
    if (blob) {
      try {
        await postToS3(result.preview_upload, blob, "");
        preview = result.preview_url;
      } catch {
        // cards use the photo itself
      }
    }
    return { url: result.url, preview };
  },

  // An album photo or video with its preview stored beside it; resolves to an
  // album item. A failed preview upload is dropped.
  async uploadMedia(file, preview) {
    if (tooLarge(file)) throw new Error(tooLarge(file));
    const video = file.type.startsWith("video/");
    const result = await apiFetch("/uploads", {
      method: "POST",
      body: { content_type: file.type, video, preview: !!preview, ...uploadPlace("albums") },
    });
    await postToS3(result.upload, file, video ? "That video is too large (30 MB max)." : "That image is too large (10 MB max).");
    let previewUrl = "";
    if (preview) {
      try {
        await postToS3(result.preview_upload, preview, "");
        previewUrl = result.preview_url;
      } catch {
        // keep going without it
      }
    }
    return { src: result.url, preview: previewUrl, type: video ? "video" : "image", caption: "" };
  },

  // A preview for a photo already uploaded (Albums' "Make previews"):
  // stored beside it; resolves to its URL.
  async uploadPreviewFor(src, blob) {
    const { preview_upload, preview_url } = await apiFetch("/uploads", {
      method: "POST",
      body: { preview_for: src, ...uploadPlace("albums") },
    });
    await postToS3(preview_upload, blob, "That preview is too large.");
    return preview_url;
  },
};

// Uploads are stored per club and by what they're for
// (uploads/<site_id>/<category>/…; CATEGORIES in the uploads Lambda). Every
// screen that uploads is under #/sites/<site_id>/<role>/<action>, so both
// come from the URL; album photos and videos say so themselves.
const UPLOAD_CATEGORIES = { info: "info", pages: "pages", teams: "teams", staff: "staff", schedule: "news", sponsors: "sponsors",
  players: "players", family: "players", me: "players", team: "teams", sponsorship: "sponsors" };
function uploadPlace(category) {
  const [, siteId = "", action = ""] = window.location.hash.match(SITE_ACTION_RE) || [];
  return { site_id: siteId, category: category || UPLOAD_CATEGORIES[action] || "other", screen: action };
}

async function postToS3(upload, file, oversize) {
  const form = new FormData();
  Object.entries(upload.fields).forEach(([key, value]) => { form.append(key, value); });
  form.append("file", file);
  const response = await fetch(upload.url, { method: "POST", body: form });
  if (!response.ok) throw new Error(response.status === 400 && oversize ? oversize : `Upload failed (${response.status})`);
}

// A club website's address: its own domain once live there, its subdomain
// when the sites domain is set (common.site_url), else its folder.
export function publishedUrl(site) {
  if (site.domain?.status === "live") return `https://${site.domain.name}/`;
  const domain = window.APP_CONFIG.sitesDomain;
  return domain ? `https://${site.slug}.${domain}/` : `${window.APP_CONFIG.sitesOrigin}/${site.slug}/`;
}
