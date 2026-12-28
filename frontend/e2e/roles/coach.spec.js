// Coach (docs/workflows/coach.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";
import { byText } from "../support.js";

test.describe("Coach", () => {
  test("Home: their teams' tools", async ({ as, page }) => {
    await as("coach");
    expect(await homeToolLabels(page)).toEqual(["Content", "Messages", "Players", "Team Albums", "Teams", "Volunteer Sign-up"].sort(byText));
  });

  test("03 reads the club's teams (edits only their own: backend/tests)", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "teams");
    await shows(page, "Blue", "Gold");
  });

  test("04 roster with guardian contacts", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "players");
    await shows(page, "Sam", "Jo");
  });

  test("06 schedule: their team's game and practice", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "schedule");
    await shows(page, "Hawks");
  });

  test("07-11 Messages: announces to the team", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "messages");
    await expect(page.getByRole("button", { name: "+ New announcement" })).toBeVisible();
    await expect(page.getByRole("button", { name: "+ New message" })).toBeVisible();
  });

  test("12 volunteer sign-ups (read-only)", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "signups");
    await expect(page).toHaveURL(/\/coach\/signups$/);
  });

  test("05 no player files: no Files button on Players", async ({ as, open, page }) => {
    await as("coach");
    await open("coach", "players");
    await expect(page.getByRole("button", { name: /^Files$/ })).toHaveCount(0);
  });
});
