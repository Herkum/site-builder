// Supporter (docs/workflows/supporter.md): signed in, no club role.
import { test, expect } from "../fixtures.js";

test.describe("Supporter", () => {
  test("02, 05 donate: test checkout, then thank you", async ({ as, page, club }) => {
    await as("supporter");
    await page.goto(`/#/club/${club.siteId}/give/donation`);
    await expect(page.getByRole("heading", { name: "Give to E2E Hoops" })).toBeVisible();
    await page.locator(".btn").filter({ hasText: "$" }).first().click();  // a suggested amount
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByPlaceholder("4242 4242 4242 4242").fill("4242424242424242");
    await page.getByRole("button", { name: /^Pay \$/ }).click();
    await expect(page.getByRole("heading", { name: "Thank you!" })).toBeVisible();
  });

  test("03 the store lists the shirt", async ({ as, page, club }) => {
    await as("supporter");
    await page.goto(`/#/club/${club.siteId}/store`);
    await expect(page.getByRole("heading", { name: "E2E Hoops store" })).toBeVisible();
    await expect(page.getByText("Team shirt")).toBeVisible();
  });

  test("04 a sponsorship is for sale (buying it: sponsor.spec.js)", async ({ as, page, club }) => {
    await as("supporter");
    await page.goto(`/#/club/${club.siteId}/sponsor`);
    await expect(page.getByText("E2E Banner")).toBeVisible();
  });
});
