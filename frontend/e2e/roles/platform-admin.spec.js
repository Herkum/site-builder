// Platform Admin (docs/workflows/platform-admin.md). Platform admins are a
// Terraform list (platform_admins), so a test person can't be made one: the
// built steps are covered by backend/tests (PlatformAdminWorkflow).
import { test, expect } from "../fixtures.js";
import { BASE, DOMAIN } from "../support.js";

test.describe("Platform Admin", () => {
  test("01-02 someone not listed is turned away from Platform", async ({ as, page }) => {
    await as("admin");
    await page.goto("/#/platform");
    await expect(page.getByRole("heading", { name: "Not a Platform Admin" })).toBeVisible();
    await expect(page.getByText("E2E Hoops")).toHaveCount(0);
  });

  test("02 its own sign-in, linked from the sign-in page", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Platform Admin sign-in" }).click();
    await expect(page.getByRole("heading", { name: "Platform Admin sign-in" })).toBeVisible();
  });

  test("02 the Platform Admin sign-in is at /admin/login (and /admin/login/)", async ({ page }) => {
    for (const path of ["/admin/login", "/admin/login/"]) {
      await page.goto(`${BASE}${path}`);
      await expect(page.getByRole("heading", { name: "Platform Admin sign-in" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }
  });

  test("02 www. and the old CloudFront address go to the domain, keeping #/...", async ({ page }) => {
    test.skip(!BASE.includes(DOMAIN), "only on the live domain");
    await page.goto(`https://www.${DOMAIN}/admin/login`);
    await expect(page).toHaveURL(`https://${DOMAIN}/admin/login`);
    await page.goto("https://d3p9xzwzg80ozy.cloudfront.net/#/platform");
    await expect(page).toHaveURL(`https://${DOMAIN}/#/platform`);
  });

  test("02 signed in at /admin/login, someone not listed is turned away", async ({ as, page }) => {
    await as("admin");
    await page.goto(`${BASE}/admin/login`);
    await expect(page.getByRole("heading", { name: "Not a Platform Admin" })).toBeVisible();
  });

  // 07 free set-up, 09 subscriptions in Clubs and Purchases, 10 cancel and
  // refund: a Platform Admin only, so backend/tests (PlatformAdminWorkflow).
});
