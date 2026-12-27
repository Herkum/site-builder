// Club Manager (docs/workflows/club-manager.md). Club Manager comes from
// buying a club or from a Platform Admin, never Edit Access, so the only one
// a test can be is the club's maker (P.admin), who is its Admin too. The
// Club-Manager-only steps (04 grace, stop, deletion; 05-07 manages only
// Admins) need a Platform Admin and are in backend/tests (test_purchases,
// test_workflows ClubManagerWorkflow, test_registrations
// test_club_managers_pay_for_clubs_and_manage_admins_only).
import { test, expect, shows } from "../fixtures.js";

test.describe("Club Manager", () => {
  test("01 the club's maker is its Club Manager and Admin", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "staff");
    await shows(page, "e2e-coach@example.com");
    // Their row's roles (Club Manager among them; may sit in a tooltip).
    await expect(page.getByText("Club Manager", { exact: false }).first()).toBeAttached();
  });

  test("05 Edit Access never offers the Club Manager role", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "staff");
    await page.getByRole("button", { name: /Staff member/ }).first().click();
    const roles = page.getByRole("group", { name: "Roles" });
    await expect(roles.getByText("Admin", { exact: true })).toBeVisible();
    await expect(roles.getByText("Club Manager", { exact: true })).toHaveCount(0);
  });
});
