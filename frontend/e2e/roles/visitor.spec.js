// Visitor (docs/workflows/visitor.md): the public site, not signed in.
import { test, expect } from "../fixtures.js";
import { appConfig } from "../support.js";

test.describe("Visitor", () => {
  test("01 browses the published site", async ({ page, club }) => {
    test.skip(!club.published, "the club couldn't publish (platform approval on?)");
    await page.goto(`${appConfig().sitesOrigin}/${club.slug}/`);
    await expect(page.getByText("E2E Hoops").first()).toBeVisible();
  });

  test("02 Give asks a signed-out visitor to sign in first", async ({ page, club }) => {
    await page.goto(`/#/club/${club.siteId}/give/donation`);
    await expect(page.getByRole("heading", { name: "Give to E2E Hoops" })).toHaveCount(0);
  });
});
