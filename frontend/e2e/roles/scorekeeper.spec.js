// Scorekeeper (docs/workflows/scorekeeper.md). Not staff: tagged on Blue
// (global-setup's scorekeeper_emails), with no Staff row.
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

test.describe("Scorekeeper", () => {
  test("02 Home: Scores, nothing else", async ({ as, page }) => {
    await as("scorekeeper");
    expect(await homeToolLabels(page)).toEqual(["Scores"]);
  });

  test("03 Scores shows the tagged team's game to score", async ({ as, open, page }) => {
    await as("scorekeeper");
    await open("scorekeeper", "scores");
    await shows(page, "Hawks");
    await expect(page.getByRole("heading", { name: /Gold/ })).toHaveCount(0);
  });

  test("06 scores only: no adding or editing games", async ({ as, open, page }) => {
    await as("scorekeeper");
    await open("scorekeeper", "scores");
    await expect(page.getByRole("button", { name: /^\+ (Game|Add)/ })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /^Our score/ }).first()).toBeVisible();
  });

  test("07 not staff: Edit Access never offers the role", async ({ as, open, page }) => {
    await as("admin");
    await open("admin", "staff");
    await page.getByRole("button", { name: /Staff member/ }).first().click();
    await expect(page.getByRole("group", { name: "Roles" }).getByText("Scorekeeper", { exact: true })).toHaveCount(0);
  });
});
