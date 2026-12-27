// After the run: delete the throwaway club (its data, files, pages and
// uploads; the audit log is archived first, as for any club). Set
// E2E_KEEP=1 to keep it for a look.
import { existsSync, rmSync } from "node:fs";
import { PEOPLE, STATE_FILE, api, savedClub } from "./support.js";

export default async function globalTeardown() {
  if (!existsSync(STATE_FILE) || process.env.E2E_KEEP) return;
  const { siteId } = savedClub();
  const { status, body } = await api(PEOPLE.admin, "DELETE", `/sites/${siteId}`);
  if (![200, 204, 404].includes(status)) console.warn(`Couldn't delete the e2e club ${siteId}: ${status} ${JSON.stringify(body)}`);
  rmSync(STATE_FILE);
}
