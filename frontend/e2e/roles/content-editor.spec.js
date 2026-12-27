// Content Editor (docs/workflows/content-editor.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

test.describe("Content Editor", () => {
  test("02 Home: Content and Messages (Sponsors are the Admin's)", async ({ as, page }) => {
    await as("content");
    expect(await homeToolLabels(page)).toEqual(["Content", "Messages"]);
  });

  test("03-04 every team's schedule and club-wide events", async ({ as, open, page }) => {
    await as("content");
    await open("content", "schedule");
    await shows(page, "Hawks");
    await page.getByRole("tab", { name: /Events/ }).click();
    await expect(page.getByRole("row", { name: /Picture day/ })).toBeVisible();
  });

  test("02 Sponsors moved to the Admin: not on Home", async ({ as, page }) => {
    await as("content");
    expect(await homeToolLabels(page)).not.toContain("Sponsors");
  });
});
