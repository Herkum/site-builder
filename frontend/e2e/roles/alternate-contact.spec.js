// Alternate contact (docs/workflows/alternate-contact.md): Fran, the Lees'
// sign-in contact (Mother).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

test.describe("Alternate contact", () => {
  test("03-04 signs in and sees the family and children", async ({ as, open, page }) => {
    await as("contact");
    await open("parent", "family");
    await shows(page, "Sam", "Dan Lee");
  });

  test("05 schedule and team messages", async ({ as, open, page }) => {
    await as("contact");
    await open("parent", "messages");
    await expect(page.locator("option", { hasText: "Blue" })).not.toHaveCount(0);  // the team picker
  });

  test("06 a Mother sees the family statement", async ({ as, open, page, club }) => {
    test.skip(!club.billed, "the setup couldn't bill the family");
    await as("contact");
    await open("parent", "billing");
    await shows(page, "Tournament");
  });

  test("06 any other relationship: no Billing or Cart on Home", async ({ as, page }) => {
    await as("aunt");
    await expect(page.locator("a.home-tool", { hasText: "My Family" })).toBeVisible();
    const tools = await homeToolLabels(page);
    expect(tools).not.toContain("Billing");
    expect(tools).not.toContain("Cart");
  });

  test("no files for alternate contacts", async ({ as, open, page }) => {
    await as("contact");
    await open("parent", "family");
    await page.getByRole("button", { name: /^Sam Lee/ }).click();
    await expect(page.getByRole("button", { name: "Player files" })).toHaveCount(0);
    await page.getByRole("button", { name: /^Fran Lee/ }).click();
    await expect(page.getByRole("button", { name: "Family files" })).toHaveCount(0);
  });

  test("07 relationship: a pick list only the original parent sets", async ({ as, open, page }) => {
    await as("contact");
    await open("parent", "family");
    await page.getByRole("button", { name: /^Fran Lee/ }).click();
    await page.getByRole("button", { name: "Edit contact" }).click();
    await expect(page.getByRole("combobox", { name: "Relationship" })).toBeDisabled();
  });
  // 10 Remove yourself: changes the family the other specs use; covered by
  // backend/tests (AlternateContactWorkflow.test_10_remove_yourself).
});
