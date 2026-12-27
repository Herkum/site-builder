// Web Builder (docs/workflows/web-builder.md).
import { test, expect, homeToolLabels } from "../fixtures.js";

test.describe("Web Builder", () => {
  test("02 Home: the Web Builder only", async ({ as, page }) => {
    await as("web");
    expect(await homeToolLabels(page)).toEqual(["Messages", "Web Builder"]);
  });

  test("05-06 pages and blocks: the home page and its blocks", async ({ as, open, page }) => {
    await as("web");
    await open("site-builder", "pages");
    await expect(page.getByRole("button", { name: "Page Home" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Blocks on this page" })).toBeVisible();
  });

  test("09 the preview draws the site", async ({ as, open, page }) => {
    await as("web");
    await open("site-builder", "pages");
    await expect(page.locator("iframe").first()).toBeVisible();
  });

  test("10 Publish is offered", async ({ as, open, page }) => {
    await as("web");
    await open("site-builder", "pages");
    await expect(page.getByRole("button", { name: /Publish/ }).first()).toBeVisible();
  });
});
