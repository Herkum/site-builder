// Team Parent (docs/workflows/team-parent.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";
import { PEOPLE, api } from "../support.js";

test.describe("Team Parent", () => {
  test("02-03 Home adds My Team", async ({ as, page }) => {
    await as("teamParent");
    expect(await homeToolLabels(page)).toContain("My Team");
  });

  test("03 My Team: the team's shared contacts", async ({ as, open, page }) => {
    await as("teamParent");
    await open("parent", "team");
    await shows(page, "Sam");
  });

  test("05-07 announces to the team", async ({ as, open, page }) => {
    await as("teamParent");
    await open("parent", "messages");
    await expect(page.getByRole("button", { name: "+ New announcement" })).toBeVisible();
  });

  test("08 volunteer sign-ups: can post one", async ({ as, open, page }) => {
    await as("teamParent");
    await open("parent", "signups");
    await expect(page.getByRole("button", { name: "+ Sign-up" })).toBeVisible();
  });

  test("02 the team's Team Manager can flag Team Parents", async ({ club }) => {
    const result = await api(PEOPLE.teamManager, "PUT", `/sites/${club.siteId}/teams/${club.teams.blue}`, { team_parent_emails: [PEOPLE.teamParent] });
    expect(result.status).toBe(200);
  });

  test("11-12 team albums: a Team Parent makes one", async ({ as, open, page }) => {
    await as("teamParent");
    await open("parent", "team_albums");
    await page.getByRole("button", { name: "+ New album" }).click();
    await page.getByLabel("Title").fill("E2E tournament");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByRole("button", { name: "Add photos and videos" })).toBeVisible();
  });

  test("13 team albums are the team's: a plain parent sees them, can't make one", async ({ as, open, page }) => {
    await as("parent");
    await open("parent", "team_albums");
    await shows(page, "Team Albums");
    await expect(page.getByRole("button", { name: "+ New album" })).toHaveCount(0);
  });

  test("14 team photo: My Team uploads one for Admin approval", async ({ as, open, page }) => {
    await as("teamParent");
    await open("parent", "team");
    await shows(page, "Team photo", "goes on the website once an Admin approves it");
  });
});
