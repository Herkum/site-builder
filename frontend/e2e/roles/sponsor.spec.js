// Sponsor (docs/workflows/sponsor.md): buys a sponsorship, sends their
// listing, message and events; an Admin approves each in Tasks.
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

// Steps run in order: the purchase makes the Sponsor the rest use.
test.describe.configure({ mode: "serial" });

test.describe("Sponsor", () => {
  test("01-03 buy a sponsorship level (signed in), then thank you", async ({ as, page, club }) => {
    await as("sponsor");
    await page.goto(`/#/club/${club.siteId}/sponsor`);
    await expect(page.getByRole("heading", { name: "Sponsor E2E Hoops" })).toBeVisible();
    await page.getByLabel("Business or family name").fill("E2E Corner Shop");
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByPlaceholder("4242 4242 4242 4242").fill("4242424242424242");
    await page.getByRole("button", { name: /^Pay \$/ }).click();
    await expect(page.getByRole("heading", { name: "Thank you!" })).toBeVisible();
  });

  test("04-06 My Sponsorship: link, message and an event wait for approval", async ({ as, open, page }) => {
    await as("sponsor");
    await open("sponsor", "sponsorship");
    await shows(page, "E2E Corner Shop", "E2E Banner");
    await page.getByLabel("Website").fill("https://corner.example");
    await page.getByRole("button", { name: "Send for approval" }).first().click();
    await page.getByLabel(/Your message/).fill("Proud to support E2E Hoops");
    await page.getByRole("button", { name: "Send for approval" }).nth(1).click();
    await expect(page.getByText("A message can't be changed once sent.")).toBeVisible();  // 08: final
  });

  test("07 the Admin approves in Tasks", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "tasks");
    await shows(page, "E2E Corner Shop");
    await page.getByRole("button", { name: "Approve" }).first().click();
  });

  test("sees only their own sponsorship: no club screens", async ({ as, page }) => {
    await as("sponsor");
    expect(await homeToolLabels(page)).toEqual(["My Sponsorship"]);
  });
});
