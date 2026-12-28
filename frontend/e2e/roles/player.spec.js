// Player (docs/workflows/player.md): Sam, 13+, so no approval needed.
import { test, expect, homeToolLabels, shows } from "../fixtures.js";

test.describe("Player", () => {
  test("03-04 Home: My Profile, Messages and their team's albums", async ({ as, page }) => {
    await as("player");
    expect(await homeToolLabels(page)).toEqual(["Messages", "My Profile", "Team Albums"]);
  });

  test("04 My Profile shows their roster details", async ({ as, open, page }) => {
    await as("player");
    await open("player", "me");
    await shows(page, "Sam");
  });

  test("06-08 Messages: announcements only, no one-to-one", async ({ as, open, page }) => {
    await as("player");
    await open("player", "messages");
    await expect(page.getByRole("button", { name: "+ New announcement" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ New message" })).toHaveCount(0);
  });
});
