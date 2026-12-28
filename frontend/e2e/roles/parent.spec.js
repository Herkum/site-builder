// Parent (docs/workflows/parent.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";
import { PEOPLE, addFile, api, byText } from "../support.js";

test.describe("Parent", () => {
  test("Home: the family's tools (Store while something is for sale)", async ({ as, page }) => {
    await as("parent");
    expect(await homeToolLabels(page)).toEqual(
      ["Billing", "Messages", "My Family", "Players", "Registration", "Store", "Team Albums", "Volunteer Sign-up"].sort(byText)
    );
  });

  test("02-03 someone the club doesn't have gets the Join form", async ({ as, page, club }) => {
    await as("supporter");  // signed in, no family in this club
    await page.goto(`/#/club/${club.siteId}/register`);
    await expect(page.locator("form").first()).toBeVisible();
  });

  test("05 Registration: the open program", async ({ as, open, page }) => {
    await as("parent");
    await open("parent", "registration");
    await shows(page, "E2E Spring");
  });

  test("09-10 My Family: the children and contacts", async ({ as, open, page }) => {
    await as("parent");
    await open("parent", "family");
    await shows(page, "Sam", "Fran Lee");
  });

  test("13 files: downloads their child's player files and the family's files", async ({ as, open, page, club }) => {
    await addFile(PEOPLE.admin, club.siteId, `players/${club.players.sam}`, "Sam medical form");
    await addFile(PEOPLE.admin, club.siteId, `families/${club.families.lees}`, "Lee family waiver");
    await as("parent");
    await open("parent", "family");
    for (const [person, button, file] of [[/^Sam Lee/, "Player files", "Sam medical form"], [/^Dan Lee/, "Family files", "Lee family waiver"]]) {
      await page.getByRole("button", { name: person }).click();
      await page.getByRole("button", { name: button }).first().click();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: `Download ${file}` }).click();
      expect((await download).suggestedFilename()).toBe(`${file}.pdf`);
      await page.keyboard.press("Escape");
    }
  });

  // The original parent only: alternate contacts get no files (alternate-contact.spec.js).
  test("13 files: Players screen, as the original parent", async ({ as, open, page, club }) => {
    await addFile(PEOPLE.admin, club.siteId, `players/${club.players.sam}`, "Sam physical");
    for (const who of ["parent"]) {
      await as(who);
      await open("parent", "players");
      await page.getByRole("button", { name: "Files" }).first().click();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download Sam physical" }).click();
      expect((await download).suggestedFilename()).toBe("Sam physical.pdf");
    }
  });

  test("13 the season: the team's game on Home's week", async ({ as, page }) => {
    await as("parent");
    await shows(page, "Hawks");
  });

  test("15 statement: what's owed", async ({ as, open, page, club }) => {
    test.skip(!club.billed, "the setup couldn't bill the family");
    await as("parent");
    await open("parent", "billing");
    await shows(page, "Tournament");
    await expect(page.getByRole("button", { name: "Pay online" }).first()).toBeVisible();
  });

  test("09 one Spouse at most; relationships from the list", async ({ club }) => {
    const path = `/sites/${club.siteId}/families/${club.families.lees}`;
    const two = [{ name: "A", relationship: "Spouse" }, { name: "B", relationship: "Spouse" }];
    expect((await api(PEOPLE.admin, "PUT", path, { contacts: two })).status).toBe(400);
    expect((await api(PEOPLE.admin, "PUT", path, { contacts: [{ name: "A", relationship: "Auntie" }] })).status).toBe(400);
  });
});
