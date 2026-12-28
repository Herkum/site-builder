// Local-dev impersonation (Vite dev-server plugin, never built). One of
// DEV_IMPERSONATORS can switch Home to any pool account and back, with
// genuine Cognito tokens, via the custom auth flow (infra/cognito.tf) whose
// secret this reads from SSM with your AWS login. No password changes.
//
// Config (.env.local): DEV_IMPERSONATORS (comma-separated; empty = off),
// DEV_AWS_PROFILE (optional).
//
// Endpoints (Bearer: the impersonator's id token):
// - GET /__dev/accounts: pool accounts with their roles per club
// - POST /__dev/impersonate {email} -> {id_token, expires_in}; creates
//   @example.com test accounts
// - POST /__dev/e2e-auth: saves the caller's own sign-in for the browser
//   tests (e2e/.auth/impersonator.json, gitignored). GET /__dev/e2e-auth is
//   the page that sends it, from the editor's localStorage, once you've
//   signed in in another tab of the same browser (npm run e2e:login opens
//   both in your own Chrome profile).

import { execFile } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";

const CLIENT_ID_RE = /clientId:\s*"([^"]+)"/;
const COGNITO_REGION_RE = /cognito-idp\.([a-z0-9-]+)\.|auth\.([a-z0-9-]+)\.amazoncognito/;
const DEV_PREFIX_RE = /^\/__dev/;
const BEARER_RE = /^Bearer /;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const run = promisify(execFile);
const DEV_HOSTS = new Set(["127.0.0.1:5173", "localhost:5173"]);
const DEV_ORIGINS = new Set(["http://127.0.0.1:5173", "http://localhost:5173"]);
const TEST_DOMAIN = "@example.com";
const E2E_AUTH = new URL("../e2e/.auth/impersonator.json", import.meta.url);

// Waits for a sign-in in another tab (localStorage is shared per origin),
// then posts it to POST /__dev/e2e-auth. No secrets in the page itself.
const E2E_PAGE = `<!doctype html><meta charset="utf-8"><title>Browser tests: sign-in</title>
<body style="font:16px system-ui;margin:3rem;max-width:40rem">
<h1>Browser tests: sign-in</h1><p id="s">Waiting for you to sign in in the other tab (the editor)...</p>
<script>
const say = (t) => (document.getElementById("s").textContent = t);
let sent = false;
setInterval(async () => {
  const token = localStorage.getItem("impersonator_token") || localStorage.getItem("id_token");
  const expires = Number(localStorage.getItem("impersonator_expires_at") || localStorage.getItem("expires_at") || 0);
  if (sent || !token || expires < Date.now()) return;
  sent = true;
  const r = await fetch("/__dev/e2e-auth", { method: "POST", headers: { Authorization: "Bearer " + token,
    "Content-Type": "application/json" }, body: JSON.stringify({ expires_at: expires }) });
  const body = await r.json().catch(() => ({}));
  if (r.ok) say("Saved. The tests can run now; close this tab."); else { sent = false; say("Not saved: " + (body.error || r.status)); }
}, 1000);
</script>`;

// DynamoDB items as plain values (strings, lists of strings, maps).
function plain(attr) {
  if (!attr) return null;
  if ("S" in attr) return attr.S;
  if ("L" in attr) return attr.L.map(plain);
  if ("M" in attr) return Object.fromEntries(Object.entries(attr.M).map(([k, v]) => [k, plain(v)]));
  return null; // a type it doesn't read
}

// email -> [{club, roles}]. Staff roles from Staff rows (or a single `role`
// on older rows); family roles from the Family index, which lists
// candidates (a Player under 13 still needs a parent's approval).
function rolesFrom(sites, staff, family) {
  const clubName = Object.fromEntries(sites.map((s) => [s.site_id, s.name || s.slug]));
  const found = {};
  const add = (email, siteId, role) => {
    const key = String(email).toLowerCase();
    found[key] ||= {};
    found[key][siteId] ||= new Set();
    found[key][siteId].add(role);
  };
  for (const m of staff) for (const role of Array.isArray(m.roles) ? m.roles : [m.role]) if (role) add(m.email, m.site_id, role);
  // The team flag never creates an account role.
  for (const link of family) {
    if (link.kind === "family") add(link.email, link.site_id, "parent");
    if (link.kind === "player") add(link.email, link.site_id, "player");
  }
  return Object.fromEntries(
    Object.entries(found).map(([email, clubs]) => [
      email,
      Object.entries(clubs).map(([siteId, roles]) => ({ club: clubName[siteId] || "Deleted club", roles: [...roles] })),
    ])
  );
}

// A pool user as the Switch account list shows them.
function accountOf(u, roles) {
  const attr = (name) => u.Attributes?.find((a) => a.Name === name)?.Value || "";
  const email = attr("email").toLowerCase();
  return {
    // The pool matches emails case-sensitively; sign in by Username.
    username: u.Username,
    email,
    verified: attr("email_verified") === "true",
    status: u.UserStatus,
    enabled: u.Enabled,
    created: u.UserCreateDate,
    clubs: roles[email] || [],
  };
}

// The verified email in a Cognito id token, given the pool's keys, or null
// (signature, issuer, audience, expiry).
function tokenEmail(token, jwks, { issuer, clientId }) {
  const [head, body, signature] = (token || "").split(".");
  if (!signature) return null;
  const header = JSON.parse(Buffer.from(head, "base64url"));
  const jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== "RS256") return null;
  const ok = verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"));
  const claims = JSON.parse(Buffer.from(body, "base64url"));
  const valid = ok && claims.iss === issuer && claims.aud === clientId && claims.token_use === "id" && claims.exp * 1000 > Date.now();
  return valid && String(claims.email_verified) === "true" ? String(claims.email).toLowerCase() : null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || "{}");
}

const bearer = (req) => (req.headers.authorization || "").replace(BEARER_RE, "");

// The deployed pool and Cognito calls, through the AWS CLI with `profile`.
function cognito(profile) {
  let settings = null;
  let jwks = null;

  async function aws(...args) {
    const { stdout } = await run("aws", ["--profile", profile, "--output", "json", ...args], { maxBuffer: 10 * 1024 * 1024 });
    return stdout.trim() ? JSON.parse(stdout) : {};
  }

  // The deployed pool, client, and secret, found once per dev-server run.
  async function config() {
    if (settings) return settings;
    const app = readFileSync(new URL("../public/config.js", import.meta.url), "utf8");
    const clientId = CLIENT_ID_RE.exec(app)?.[1];
    const region = COGNITO_REGION_RE.exec(app)?.slice(1).find(Boolean);
    const pools = await aws("cognito-idp", "list-user-pools", "--max-results", "60", "--region", region);
    const pool = pools.UserPools.find((p) => p.Name === "site-builder-users");
    const secret = await aws("ssm", "get-parameter", "--region", region, "--name", "/site-builder/impersonation-secret", "--with-decryption");
    settings = { region, clientId, poolId: pool.Id, secret: secret.Parameter.Value };
    return settings;
  }

  async function verifiedEmail(token) {
    const { region, poolId, clientId } = await config();
    const issuer = `https://cognito-idp.${region}.amazonaws.com/${poolId}`;
    jwks ||= (await (await fetch(`${issuer}/.well-known/jwks.json`)).json()).keys;
    return tokenEmail(token, jwks, { issuer, clientId });
  }

  async function scan(region, table) {
    const { Items = [] } = await aws("dynamodb", "scan", "--region", region, "--table-name", `site-builder-${table}`);
    return Items.map((item) => Object.fromEntries(Object.entries(item).map(([k, v]) => [k, plain(v)])));
  }

  async function accounts({ withRoles = false } = {}) {
    const { region, poolId } = await config();
    const [{ Users = [] }, roles] = await Promise.all([
      aws("cognito-idp", "list-users", "--region", region, "--user-pool-id", poolId),
      withRoles ? Promise.all(["Sites", "Staff", "Family"].map((t) => scan(region, t))).then((tables) => rolesFrom(...tables)) : {},
    ]);
    return Users.map((u) => accountOf(u, roles)).filter((u) => u.email).sort((a, b) => a.email.localeCompare(b.email));
  }

  async function tokensFor(email) {
    const { region, poolId, clientId, secret } = await config();
    let username = (await accounts()).find((a) => a.email === email)?.username;
    if (!username && email.endsWith(TEST_DOMAIN)) {
      // A test persona: no email is sent (and example.com never delivers).
      const created = await aws("cognito-idp", "admin-create-user", "--region", region, "--user-pool-id", poolId, "--username", email,
        "--user-attributes", `Name=email,Value=${email}`, "Name=email_verified,Value=true", "--message-action", "SUPPRESS");
      username = created.User.Username;
    }
    const started = await aws("cognito-idp", "admin-initiate-auth", "--region", region, "--user-pool-id", poolId,
      "--client-id", clientId, "--auth-flow", "CUSTOM_AUTH", "--auth-parameters", `USERNAME=${username}`);
    const done = await aws("cognito-idp", "admin-respond-to-auth-challenge", "--region", region, "--user-pool-id", poolId,
      "--client-id", clientId, "--challenge-name", "CUSTOM_CHALLENGE", "--session", started.Session,
      "--challenge-responses", JSON.stringify({ USERNAME: username, ANSWER: secret }));
    return { id_token: done.AuthenticationResult.IdToken, expires_in: done.AuthenticationResult.ExpiresIn };
  }

  return { verifiedEmail, accounts, tokensFor };
}

// The routes an impersonator (`me`, already checked) may call.
function routes(pool, logger) {
  return {
    "GET /accounts": async (_req, res) => send(res, 200, await pool.accounts({ withRoles: true })),
    "POST /e2e-auth": async (req, res, me) => {
      const expires = Math.min(Number((await readJson(req)).expires_at) || 0, Date.now() + 3600 * 1000);
      mkdirSync(new URL("./", E2E_AUTH), { recursive: true });
      writeFileSync(E2E_AUTH, JSON.stringify({ cookies: [], origins: [{ origin: "http://127.0.0.1:5173", localStorage: [
        { name: "id_token", value: bearer(req) }, { name: "expires_at", value: String(expires) }] }] }));
      logger.info(`[impersonation] saved ${me}'s sign-in for the browser tests`, { timestamp: true });
      send(res, 200, { saved: true });
    },
    "POST /impersonate": async (req, res, me) => {
      if (!String(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: "JSON only" });
      const email = String((await readJson(req)).email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return send(res, 400, { error: "Choose an account." });
      const known = (await pool.accounts()).some((a) => a.email === email);
      if (!known && !email.endsWith(TEST_DOMAIN)) {
        return send(res, 404, { error: `No account for ${email}. Only ${TEST_DOMAIN} test accounts are created here.` });
      }
      const tokens = await pool.tokensFor(email);
      logger.info(`[impersonation] ${me} -> ${email}`, { timestamp: true });
      return send(res, 200, tokens);
    },
  };
}

export default function impersonation(env) {
  const impersonators = (env.DEV_IMPERSONATORS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const pool = cognito(env.DEV_AWS_PROFILE || "basketball-website");

  async function handle(req, res, handlers) {
    // Only this dev server's own pages: not other sites in the browser
    // (Origin), not DNS rebinding (Host).
    if (!DEV_HOSTS.has(req.headers.host) || (req.headers.origin && !DEV_ORIGINS.has(req.headers.origin))) {
      return send(res, 403, { error: "forbidden" });
    }
    if (!impersonators.length) return send(res, 404, { error: "Impersonation is off (DEV_IMPERSONATORS in frontend/.env.local)." });
    // The path under /__dev (Vite 8 hands middleware the whole URL).
    const route = new URL(req.originalUrl || req.url, "http://127.0.0.1:5173").pathname.replace(DEV_PREFIX_RE, "");
    if (req.method === "GET" && route === "/e2e-auth") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(E2E_PAGE);
    }
    const me = await pool.verifiedEmail(bearer(req));
    if (!me || !impersonators.includes(me)) return send(res, 403, { error: "Only impersonators can switch accounts." });
    const key = `${req.method} ${route}`;
    if (!Object.hasOwn(handlers, key)) return send(res, 404, { error: "not found" });
    return handlers[key](req, res, me);
  }

  return {
    name: "site-builder-dev-impersonation",
    apply: "serve",
    configureServer(server) {
      const handlers = routes(pool, server.config.logger);
      server.middlewares.use("/__dev", async (req, res) => {
        try {
          await handle(req, res, handlers);
        } catch (e) {
          server.config.logger.error(`[impersonation] ${e.stderr || e.message}`);
          send(res, 500, { error: String(e.stderr || e.message).trim().split("\n").pop() });
        }
      });
    },
  };
}
