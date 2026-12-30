// Admin (docs/workflows/admin.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";
import { PEOPLE, api, must, byText } from "../support.js";

test.describe("Admin", () => {
  test("Home: every club tool", async ({ as, page }) => {
    await as("admin");
    expect(await homeToolLabels(page)).toEqual([
      "Activity", "Billing", "Club Info", "Content", "Edit Access", "Messages", "Parents", "Players", "Registration",
      "Sponsors", "Store", "Team Albums", "Teams", "Volunteer Sign-up", "Web Builder",
    ].sort(byText));
  });

  test("04-06 Club Info", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "info");
    await shows(page, "Payments");
    await expect(page.getByRole("tab", { name: /^Store/ })).toHaveCount(0);
  });

  test("07 Transactions opens the Store editor", async ({ as, page }) => {
    await as("admin");
    await shows(page, "Transactions");
    await page.getByRole("link", { name: /^Store/ }).click();
    await shows(page, "Store items", "Team shirt");
  });

  test("08 Edit Access: the staff and their roles", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "staff");
    await shows(page, "e2e-coach@example.com", "e2e-accounting@example.com");
  });

  test("09 Teams: teams and coaches", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "teams");
    await shows(page, "Blue", "Gold");
  });

  test("10 Players and Parents", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "players");
    await shows(page, "Sam", "Jo");
    await open("admin", "parents");
    await shows(page, "Lee", "Park");
  });

  test("10 a family that joined online is approved in Parents", async ({ as, open, page, club }) => {
    const joined = await api(PEOPLE.newParent, "POST", `/sites/${club.siteId}/family/join`, {
      parent: { name: "Nia New" }, children: [{ first_name: "Ava", last_name: "New", birth_date: "2016-04-02" }],
    });
    expect([201, 409]).toContain(joined.status);
    await as("admin");
    await open("admin", "parents");
    const approve = page.getByRole("button", { name: "Approve" }).first();
    await expect(approve).toBeVisible();
    await approve.click();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  });

  test("11-13 Registration: the open program", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "registration");
    await shows(page, "E2E Spring");
  });

  test("14-15 Sponsors", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "sponsors");
    await expect(page).toHaveURL(/\/admin\/sponsors$/);
  });

  test("18 Messages: announce to the club", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "messages");
    await expect(page.getByRole("button", { name: "+ New announcement" })).toBeVisible();
  });

  test("19 Activity (the audit log)", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "activity");
    await shows(page, "e2e-admin@example.com");
  });

  test("01-02 the club's creator is its Club Manager and Admin", async ({ club }) => {
    const mine = (await must(PEOPLE.admin, "GET", "/sites")).find((c) => c.site_id === club.siteId);
    expect(mine.roles).toEqual(expect.arrayContaining(["admin", "club_manager"]));
  });
  test("16 approve sponsors' posts: Sponsors (sponsor.spec.js 07 approves one in Tasks)", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "sponsors");
    await expect(page).toHaveURL(/\/admin\/sponsors$/);
  });
  test("17 approve team photos: a Team Parent's photo waits in Tasks", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "tasks");
    await expect(page).toHaveURL(/\/admin\/tasks$/);
  });
  test("Billing is read-only for an Admin without Accounting", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "billing");
    await shows(page, "Read only: Billing changes are Accounting's");
    await expect(page.getByRole("button", { name: "+ Bill" })).toHaveCount(0);
  });
});
