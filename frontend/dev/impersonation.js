// Local-dev impersonation: a Vite dev-server plugin (never in the build).
// Signed in as one of DEV_IMPERSONATORS, the Home page can switch to any
// account in the user pool and back. The browser gets genuine Cognito
// tokens, so the deployed API treats you exactly as that person.
//
// How: Cognito's custom auth flow (infra/cognito.tf), whose one challenge
// is a secret in SSM. This server reads it with your local AWS login, so
// impersonating takes AWS access, and nobody's password changes.
//
// Config (frontend/.env.local, gitignored):
//   DEV_IMPERSONATORS=you@example.com   comma-separated; empty = off
//   DEV_AWS_PROFILE=basketball-website  optional
//
// Endpoints, all requiring the impersonator's own id token (Bearer):
//   GET  /__dev/accounts      the pool's accounts, each with its roles per
//                             club (Staff rows, and Family index rows)
//   POST /__dev/impersonate   {email} -> {id_token, expires_in}; creates
//                             the account first for @example.com emails
//                             (test personas; never real addresses)

import { execFile } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const DEV_HOSTS = new Set(["127.0.0.1:5173", "localhost:5173"]);
const DEV_ORIGINS = new Set(["http://127.0.0.1:5173", "http://localhost:5173"]);
const TEST_DOMAIN = "@example.com";

export default function impersonation(env) {
  const impersonators = (env.DEV_IMPERSONATORS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const profile = env.DEV_AWS_PROFILE || "basketball-website";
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
    const clientId = /clientId:\s*"([^"]+)"/.exec(app)?.[1];
    const region = /cognito-idp\.([a-z0-9-]+)\.|auth\.([a-z0-9-]+)\.amazoncognito/.exec(app)?.slice(1).find(Boolean);
    const pools = await aws("cognito-idp", "list-user-pools", "--max-results", "60", "--region", region);
    const pool = pools.UserPools.find((p) => p.Name === "site-builder-users");
    const secret = await aws("ssm", "get-parameter", "--region", region, "--name", "/site-builder/impersonation-secret", "--with-decryption");
    settings = { region, clientId, poolId: pool.Id, secret: secret.Parameter.Value };
    return settings;
  }

  // Verifies a Cognito id token (signature, issuer, audience, expiry) and
  // returns its verified email.
  async function verifiedEmail(token) {
    const { region, poolId, clientId } = await config();
    const issuer = `https://cognito-idp.${region}.amazonaws.com/${poolId}`;
    jwks ||= (await (await fetch(`${issuer}/.well-known/jwks.json`)).json()).keys;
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

  // DynamoDB items as plain values (strings, lists of strings, maps).
  function plain(attr) {
    if (!attr) return undefined;
    if ("S" in attr) return attr.S;
    if ("L" in attr) return attr.L.map(plain);
    if ("M" in attr) return Object.fromEntries(Object.entries(attr.M).map(([k, v]) => [k, plain(v)]));
    return undefined;
  }

  async function scan(region, table) {
    const { Items = [] } = await aws("dynamodb", "scan", "--region", region, "--table-name", `site-builder-${table}`);
    return Items.map((item) => Object.fromEntries(Object.entries(item).map(([k, v]) => [k, plain(v)])));
  }

  // email -> [{club, roles}]. Staff roles from Staff rows (or a single
  // `role` on older rows); family roles from the Family index, which lists
  // candidates (a Player under 13 still needs a parent's approval).
  async function rolesByEmail(region) {
    const [sites, staff, family] = await Promise.all(["Sites", "Staff", "Family"].map((t) => scan(region, t)));
    const clubName = Object.fromEntries(sites.map((s) => [s.site_id, s.name || s.slug]));
    const found = {};
    const add = (email, siteId, role) => {
      const clubs = (found[String(email).toLowerCase()] ||= {});
      (clubs[siteId] ||= new Set()).add(role);
    };
    for (const m of staff) for (const role of Array.isArray(m.roles) ? m.roles : [m.role]) if (role) add(m.email, m.site_id, role);
    for (const link of family) add(link.email, link.site_id, link.kind);
    return Object.fromEntries(
      Object.entries(found).map(([email, clubs]) => [
        email,
        Object.entries(clubs).map(([siteId, roles]) => ({ club: clubName[siteId] || "Deleted club", roles: [...roles] })),
      ])
    );
  }

  async function accounts({ withRoles = false } = {}) {
    const { region, poolId } = await config();
    const [{ Users = [] }, roles] = await Promise.all([
      aws("cognito-idp", "list-users", "--region", region, "--user-pool-id", poolId),
      withRoles ? rolesByEmail(region) : {},
    ]);
    const attr = (u, name) => u.Attributes?.find((a) => a.Name === name)?.Value || "";
    return Users.map((u) => ({
      // The pool matches emails case-sensitively; sign in by Username.
      username: u.Username,
      email: attr(u, "email").toLowerCase(),
      verified: attr(u, "email_verified") === "true",
      status: u.UserStatus,
      enabled: u.Enabled,
      created: u.UserCreateDate,
      clubs: roles[attr(u, "email").toLowerCase()] || [],
    }))
      .filter((u) => u.email)
      .sort((a, b) => a.email.localeCompare(b.email));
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

  return {
    name: "site-builder-dev-impersonation",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__dev", async (req, res) => {
        try {
          // Only this dev server's own pages: not other sites in the
          // browser (Origin), not DNS rebinding (Host).
          if (!DEV_HOSTS.has(req.headers.host) || (req.headers.origin && !DEV_ORIGINS.has(req.headers.origin))) {
            return send(res, 403, { error: "forbidden" });
          }
          if (!impersonators.length) return send(res, 404, { error: "Impersonation is off (DEV_IMPERSONATORS in frontend/.env.local)." });
          const me = await verifiedEmail((req.headers.authorization || "").replace(/^Bearer /, ""));
          if (!me || !impersonators.includes(me)) return send(res, 403, { error: "Only impersonators can switch accounts." });

          const path = (req.originalUrl || req.url).split("?")[0].replace(/^\/__dev/, "");
          if (req.method === "GET" && path === "/accounts") return send(res, 200, await accounts({ withRoles: true }));
          if (req.method === "POST" && path === "/impersonate") {
            if (!String(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: "JSON only" });
            const email = String((await readJson(req)).email || "").trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: "Choose an account." });
            const known = (await accounts()).some((a) => a.email === email);
            if (!known && !email.endsWith(TEST_DOMAIN)) {
              return send(res, 404, { error: `No account for ${email}. Only ${TEST_DOMAIN} test accounts are created here.` });
            }
            const tokens = await tokensFor(email);
            server.config.logger.info(`[impersonation] ${me} -> ${email}`, { timestamp: true });
            return send(res, 200, tokens);
          }
          return send(res, 404, { error: "not found" });
        } catch (e) {
          server.config.logger.error(`[impersonation] ${e.stderr || e.message}`);
          return send(res, 500, { error: String(e.stderr || e.message).trim().split("\n").pop() });
        }
      });
    },
  };
}
