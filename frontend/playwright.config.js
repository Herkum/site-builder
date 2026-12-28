// Browser end-to-end tests of the role workflows (docs/workflows/*.md):
// `npm run e2e` (from frontend/). How they sign in and what they touch:
// e2e/README.md.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e/roles",
  // One throwaway club per run, made and deleted around the whole run.
  globalSetup: "./e2e/global-setup.js",
  globalTeardown: "./e2e/global-teardown.js",
  // The deployed API is shared: one test at a time keeps runs predictable.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    // The live editor (infra/dns.tf); E2E_BASE_URL=http://127.0.0.1:5173
    // tests the local one instead.
    baseURL: process.env.E2E_BASE_URL || "https://team-manager.us",
    // The installed Chrome: no browser download.
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // The editor's dev server: the tests get their people's sign-ins from its
  // impersonation endpoints (dev only), whichever editor they open.
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
