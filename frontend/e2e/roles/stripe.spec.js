// Buying through Stripe (docs/architecture.md "Buying clubs through Stripe
// Checkout"): a new club paid on Stripe's own checkout page with its 4242
// test card, then refunded through Stripe by a Platform Admin (you, signed in
// by `npm run e2e:login`).
//
// One payment a run: Stripe's page shows a CAPTCHA to automated browsers
// that pay again soon after. Add-ons, plan changes and renewals use the same
// Stripe code and have no Stripe test yet (payment-processing/architecture.md).
//
// Only in Stripe test mode: a purchase whose provider isn't Stripe with test
// keys (`online.test_mode`, `online.hosted`) skips the file, so a live key
// never takes a real card. The bought club is deleted at the end; its
// purchase and refund stay (in ClubPurchases and the Stripe sandbox).
import { test, expect } from "@playwright/test";
import { ME, PEOPLE, api, must, signIn } from "../support.js";

const BUYER = PEOPLE.buyer;
const slug = `e2e-buy-${Date.now().toString(36)}`;
const NAME = "E2E Bought Club";
let purchaseId = "";
let siteId = "";

// The cheapest one-club bundle on sale (GET /plans).
async function cheapestBundle() {
  const { plans = [] } = await must(BUYER, "GET", "/plans");
  return plans.filter((p) => Number(p.limits?.clubs || 1) === 1 && !Number(p.limits?.clubs_min)).sort((a, b) => a.price_cents - b.price_cents)[0];
}

// Approve it (as you) if it's waiting, then check it's Stripe in test mode.
async function readyToPay() {
  let purchase = await must(BUYER, "GET", `/purchases/${purchaseId}`);
  if (purchase.status === "pending") {
    await must(ME, "PUT", `/platform/purchases/${purchaseId}`, { action: "approve", email: BUYER });
    purchase = await must(BUYER, "GET", `/purchases/${purchaseId}`);
  }
  expect(purchase.status).toBe("open");
  return purchase;
}

// Stripe's hosted page: the whole payment form, Pay included, is one embedded
// frame ("Secure embedded form frame"). Card is one of several ways to pay
// (Cash App, Klarna...), picked first. Link (saving the card) stays off.
async function payOnStripe(page) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
  const form = page.frameLocator('iframe[title="Secure embedded form frame"], iframe[src*="elements-inner-habanero"]').first();
  const field = (name) => form.locator(`input[name="${name}"]`);
  const cardChoice = form.getByRole("button", { name: /^Card/ });
  await field("number").or(cardChoice).first().waitFor({ timeout: 30_000 });
  if (!(await field("number").isVisible())) await cardChoice.click();
  const email = field("email");
  if (await email.isVisible() && !(await email.inputValue())) await email.fill(BUYER);
  await field("number").fill("4242424242424242");
  await field("expiry").fill("12 / 34");
  await field("cvc").fill("123");
  if (await field("name").isVisible()) await field("name").fill("E2E Buyer");
  if (await field("postalCode").isVisible()) await field("postalCode").fill("94110");
  const link = field("linkOptIn");
  if (await link.isVisible() && await link.isChecked()) await link.uncheck();
  await form.getByTestId("payment-form-submit-button").click();
}

// The checkout page (#/manager/pay/<id>) -> Stripe -> back to My Clubs' paid banner.
async function buyOnStripe(page, banner) {
  await signIn(page, BUYER);
  await page.goto(`/#/manager/pay/${purchaseId}`);
  await expect(page.getByText("Stripe test mode")).toBeVisible();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await payOnStripe(page);
  await page.waitForURL(/team-manager\.us|127\.0\.0\.1/, { timeout: 60_000 });
  await expect(page.getByRole("status").filter({ hasText: "Payment received" })).toContainText(banner, { timeout: 30_000 });
  expect((await must(BUYER, "GET", `/purchases/${purchaseId}`)).status).toBe("paid");
}

test.describe.serial("Buying through Stripe", () => {
  test.setTimeout(120_000);

  test.beforeAll(async () => {
    // A crashed run's club, if any (the buyer is its Club Manager and Admin).
    const { status, body } = await api(BUYER, "GET", "/sites");
    for (const club of status === 200 ? body : []) {
      if ((club.slug || "").startsWith("e2e-buy-") && (club.roles || []).includes("admin")) await api(BUYER, "DELETE", `/sites/${club.site_id}`);
    }
  });

  test.afterAll(async () => {
    if (siteId && !process.env.E2E_KEEP) await api(BUYER, "DELETE", `/sites/${siteId}`);
  });

  test("01 buy a club: approved, paid on Stripe's page, the club is made", async ({ page }) => {
    const bundle = await cheapestBundle();
    test.skip(!bundle, "No bundle on sale.");
    const started = await must(BUYER, "POST", "/purchases", {
      name: NAME, slug, timezone: "America/Los_Angeles", plan_id: bundle.plan_id,
      entity: { name: "E2E Buyer LLC", kind: "business" },
    });
    purchaseId = started.purchase_id;
    const purchase = await readyToPay();
    test.skip(!purchase.online?.hosted || !purchase.online?.test_mode, "Club buying isn't on Stripe test mode.");
    await buyOnStripe(page, `${NAME} is yours`);
    siteId = (await must(BUYER, "GET", `/purchases/${purchaseId}`)).site_id;
    const mine = await must(BUYER, "GET", "/sites");
    expect(mine.find((c) => c.site_id === siteId)?.roles).toEqual(expect.arrayContaining(["club_manager", "admin"]));
  });

  test("02 a Platform Admin refunds it through Stripe", async () => {
    test.skip(!siteId, "Nothing paid.");
    const refunded = await must(ME, "PUT", `/platform/purchases/${purchaseId}`, {
      action: "refund", email: BUYER, reason: "E2E test refund", confirm: NAME,
    });
    expect(["succeeded", "pending"]).toContain(refunded.refund?.stripe_status);
    expect((await must(BUYER, "GET", `/purchases/${purchaseId}`)).refund?.stripe_refund).toMatch(/^re_/);
  });
});
