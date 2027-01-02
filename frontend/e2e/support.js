// Shared by the e2e setup, teardown and specs: who the test people are,
// getting their sign-in, calling the API as them, and signing a page in.
import { readFileSync, existsSync } from "node:fs";

// The dev server (sign-ins for the test people) and the editor under test.
export const APP = "http://127.0.0.1:5173";
export const BASE = process.env.E2E_BASE_URL || "https://team-manager.us";
export const DOMAIN = "team-manager.us";
export const AUTH_FILE = new URL("./.auth/impersonator.json", import.meta.url);
export const STATE_FILE = new URL("./.state/club.json", import.meta.url);

// Fixed @example.com test people (the dev server creates their accounts on
// first use; example.com never receives mail). One per role page.
export const PEOPLE = {
  admin: "e2e-admin@example.com",
  manager: "e2e-manager@example.com",
  web: "e2e-web@example.com",
  content: "e2e-content@example.com",
  accounting: "e2e-accounting@example.com",
  scorekeeper: "e2e-scorekeeper@example.com",
  coach: "e2e-coach@example.com",
  parent: "e2e-parent@example.com",
  contact: "e2e-contact@example.com",
  aunt: "e2e-aunt@example.com",  // the Lees' other sign-in contact (relationship Other)
  teamParent: "e2e-teamparent@example.com",
  player: "e2e-player@example.com",
  supporter: "e2e-supporter@example.com",
  newParent: "e2e-newparent@example.com",
  teamManager: "e2e-teammanager@example.com",
  sponsor: "e2e-sponsor@example.com",
  buyer: "e2e-buyer@example.com",  // buys a club through Stripe (stripe.spec.js)
};

// public/config.js (Local dev, frontend/CLAUDE.md): the API it talks to.
export function appConfig() {
  const text = readFileSync(new URL("../public/config.js", import.meta.url), "utf8");
  const value = (key) => new RegExp(`${key}:\\s*"([^"]+)"`).exec(text)?.[1];
  return { apiBase: value("apiBase"), sitesOrigin: value("sitesOrigin") };
}

// The impersonator's own sign-in, saved once by `npm run e2e:login`.
function impersonatorToken() {
  if (!existsSync(AUTH_FILE)) throw new Error("No saved sign-in: run `npm run e2e:login` first (e2e/README.md).");
  const state = JSON.parse(readFileSync(AUTH_FILE, "utf8"));
  const local = state.origins.find((o) => o.origin === APP)?.localStorage || [];
  const get = (name) => local.find((i) => i.name === name)?.value;
  const token = get("impersonator_token") || get("id_token");
  const expires = Number(get("impersonator_expires_at") || get("expires_at") || 0);
  if (!token || expires < Date.now() + 5 * 60_000) {
    throw new Error("The saved sign-in has expired (it lasts an hour): run `npm run e2e:login` again.");
  }
  return token;
}

// A test person's Cognito id token, from the dev server's impersonation
// endpoint (dev/impersonation.js). Cached for the run.
const tokens = new Map();
export async function tokenFor(email) {
  const cached = tokens.get(email);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached;
  const response = await fetch(`${APP}/__dev/impersonate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${impersonatorToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Couldn't sign in as ${email}: ${body.error || response.status}`);
  const token = { idToken: body.id_token, expiresAt: Date.now() + body.expires_in * 1000 };
  tokens.set(email, token);
  return token;
}

// Stands for the impersonator (you, signed in by `npm run e2e:login`) in
// api() and must(): for the Platform Admin calls a run needs.
export const ME = "me";

// The deployed API, as a test person (or ME). Returns { status, body }.
export async function api(email, method, path, body) {
  const idToken = email === ME ? impersonatorToken() : (await tokenFor(email)).idToken;
  const response = await fetch(`${appConfig().apiBase}${path}`, {
    method,
    headers: { Authorization: `Bearer ${idToken}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

// Same, but a failure stops the run with the API's reason.
export async function must(email, method, path, body, ok = [200, 201, 204]) {
  const result = await api(email, method, path, body);
  if (!ok.includes(result.status)) {
    throw new Error(`${method} ${path} as ${email}: ${result.status} ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

// Adds a small PDF to a player's or family's files (owner: "players/<id>"
// or "families/<id>"), as the files screen does: presigned POST, then confirm.
export async function addFile(email, siteId, owner, name) {
  const base = `/sites/${siteId}/${owner}/files`;
  const { file_id, upload } = await must(email, "POST", base, { name, filename: `${name}.pdf`, content_type: "application/pdf" });
  const form = new FormData();
  for (const [k, v] of Object.entries(upload.fields)) form.append(k, v);
  form.append("file", new Blob(["%PDF-1.4\n% e2e test file\n"], { type: "application/pdf" }), `${name}.pdf`);
  const s3 = await fetch(upload.url, { method: "POST", body: form });
  if (!s3.ok) throw new Error(`S3 upload of ${name}: ${s3.status} ${await s3.text()}`);
  await must(email, "PUT", `${base}/${file_id}`, { confirm: true });
  return file_id;
}

export function savedClub() {
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}

// Signs `page` in as `email` (the app keeps its sign-in in localStorage,
// src/auth.js) with `siteId` as the club Home shows (TopBar's home_club).
export async function signIn(page, email, siteId) {
  const { idToken, expiresAt } = await tokenFor(email);
  await page.addInitScript(
    ({ idToken: token, expiresAt: expires, siteId: site }) => {
      if (window !== window.top) return; // the sandboxed preview has no storage (and needs none)
      localStorage.setItem("id_token", token);
      localStorage.setItem("expires_at", String(expires));
      if (site) localStorage.setItem("home_club", site);
    },
    { idToken, expiresAt, siteId }
  );
}

// The tool names on Home (ClubHome.jsx: `a.home-tool strong`), with the
// non-breaking hyphen it draws turned back into "-".
export async function homeToolLabels(page) {
  await page.locator("a.home-tool").first().waitFor();
  const texts = await page.locator("a.home-tool strong").allInnerTexts();
  return texts.map((t) => t.replace(/\u2011/g, "-").replace("Coming soon", "").trim()).sort(byText);
}

// The order lists of names are compared in.
export const byText = (a, b) => a.localeCompare(b);

// A screen's address: #/sites/<site_id>/<role slug>/<action> (workspaces.js).
export const screen = (siteId, slug, action) => `/#/sites/${siteId}/${slug}/${action}`;
