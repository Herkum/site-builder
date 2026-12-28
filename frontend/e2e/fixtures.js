// `test` for the role specs: `club` (the run's club, e2e/.state/club.json)
// and `as(person)`, which signs the page in as that test person and opens
// Home on the club. Planned steps use `planned(...)`, a skipped test.
import { test as base, expect } from "@playwright/test";
import { PEOPLE, homeToolLabels, savedClub, screen, signIn } from "./support.js";

export const test = base.extend({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a fixture's first parameter to destructure
  // eslint-disable-next-line no-empty-pattern
  club: async ({}, provide) => provide(savedClub()),
  as: async ({ page, club }, provide) => {
    await provide(async (who) => {
      await signIn(page, PEOPLE[who] || who, club.siteId);
      await page.goto("/#/");
      return page;
    });
  },
  open: async ({ page, club }, provide) => {
    await provide(async (slug, action) => {
      await page.goto(screen(club.siteId, slug, action));
      // biome-ignore lint/suspicious/noPlaywrightNetworkidle: each screen fills from several API calls; specs read it right after
      await page.waitForLoadState("networkidle");
      return page;
    });
  },
});

export { expect, homeToolLabels };

// A planned step (docs/workflows, "Planned"): listed, skipped, with what to
// build. Remove the `planned` wrapper and write the steps once it's built.
export const planned = (title, why) => test.fixme(`${title} (planned: ${why})`, async () => {});

// Expect a screen to show these words (the club's own test data).
export async function shows(page, ...words) {
  for (const word of words) await expect(page.getByText(word, { exact: false }).first()).toBeVisible();
}
