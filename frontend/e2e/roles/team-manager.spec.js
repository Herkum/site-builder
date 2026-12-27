// Team Manager (docs/workflows/team-manager.md). Rules in detail:
// backend/tests/test_workflows.py TeamManagerWorkflow.
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

test.describe("Team Manager", () => {
  test("01-02 Home: the tools for the teams they manage", async ({ as, page }) => {
    await as("teamManager");
    expect(await homeToolLabels(page)).toEqual(["Messages", "Players", "Team Albums", "Teams"]);
  });

  test("03-05 Teams: assign coaches, Team Parents and Scorekeepers", async ({ as, open, page }) => {
    await as("teamManager");
    await open("team-manager", "teams");
    // The screen's tip (a tooltip until hovered).
    await expect(page.getByText("Assign the coaches, Team Parents and Scorekeepers").first()).toBeAttached();
    await page.getByRole("row", { name: /Blue/ }).click();
    await expect(page.getByText("Scorekeepers", { exact: true })).toBeVisible();
  });

  test("08 rosters of their teams, with player files", async ({ as, open, page }) => {
    await as("teamManager");
    await open("team-manager", "players");
    await shows(page, "Sam", "Jo");
    await expect(page.getByRole("button", { name: "Files" }).first()).toBeVisible();
  });

  test("09 a coach's channels on their teams", async ({ as, open, page }) => {
    await as("teamManager");
    await open("team-manager", "messages");
    await expect(page.getByRole("button", { name: "+ New announcement" })).toBeVisible();
  });
});
