// `npm run e2e:login`: sign in once, by hand, as yourself (an account in
// DEV_IMPERSONATORS, frontend/.env.local), in your own Chrome profile
// (E2E_CHROME_PROFILE, default "Profile 1"). It opens two tabs there: the
// local editor (sign in) and the dev server's hand-off page
// (/__dev/e2e-auth), which saves the sign-in to e2e/.auth/impersonator.json
// (gitignored) for the tests to switch to their @example.com people. Lasts
// an hour; run it again after that. Needs `npm run dev` running.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { APP, AUTH_FILE } from "./support.js";

const profile = process.env.E2E_CHROME_PROFILE || "Profile 1";
const started = Date.now();
execFileSync("open", ["-na", "Google Chrome", "--args", `--profile-directory=${profile}`, `${APP}/__dev/e2e-auth`, `${APP}/login`]);
console.log(`Opened the editor in Chrome (${profile}). Sign in there; waiting up to 10 minutes...`);

while (Date.now() - started < 10 * 60_000) {
  if (existsSync(AUTH_FILE) && statSync(AUTH_FILE).mtimeMs >= started) {
    console.log(`Saved: ${AUTH_FILE.pathname}`);
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
console.error("No sign-in within 10 minutes. Run `npm run e2e:login` again.");
process.exit(1);
