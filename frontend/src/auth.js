// Cognito Hosted UI login via Authorization Code + PKCE (no client secret in
// the browser). Same flow as basketball-website's admin, except the editor
// handles the ?code= callback on its own root URL.

const config = () => window.APP_CONFIG;

function base64UrlEncode(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Base64Url(input) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return base64UrlEncode(digest);
}

export function getIdToken() {
  return sessionStorage.getItem("id_token");
}

export function tokenExpiresAt() {
  return Number(sessionStorage.getItem("expires_at") || 0);
}

export function isLoggedIn() {
  return !!getIdToken() && Date.now() < tokenExpiresAt();
}

// Decoded only to show who's signed in - the API's JWT authorizer is what
// actually verifies the token.
export function currentEmail() {
  const token = getIdToken();
  if (!token) return null;
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)).email || null;
  } catch {
    return null;
  }
}

export async function startLogin() {
  const bytes = new Uint8Array(64);
  crypto.getRandomValues(bytes);
  const verifier = base64UrlEncode(bytes);
  sessionStorage.setItem("pkce_verifier", verifier);
  // Cognito returns to the root URL; come back to where sign-in started
  // (e.g. #/club/<id> from a club website's "Sign in" link).
  sessionStorage.setItem("return_hash", window.location.hash);

  const params = new URLSearchParams({
    client_id: config().clientId,
    response_type: "code",
    scope: "openid email profile",
    redirect_uri: config().redirectUri,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
  });
  window.location.href = `${config().cognitoDomain}/oauth2/authorize?${params}`;
}

export async function exchangeCodeForTokens(code) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config().clientId,
    code,
    redirect_uri: config().redirectUri,
    code_verifier: sessionStorage.getItem("pkce_verifier") || "",
  });
  const response = await fetch(`${config().cognitoDomain}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error(`Sign-in failed (${response.status}). Please try again.`);

  const tokens = await response.json();
  sessionStorage.setItem("id_token", tokens.id_token);
  sessionStorage.setItem("expires_at", String(Date.now() + tokens.expires_in * 1000));
  sessionStorage.removeItem("pkce_verifier");
  const returnHash = sessionStorage.getItem("return_hash");
  sessionStorage.removeItem("return_hash");
  if (returnHash) window.location.hash = returnHash;
}

// Local-dev impersonation (dev/impersonation.js): the impersonator's own
// token is kept aside while the session uses the other account's, and is
// what the dev server checks on every switch.
export function impersonatorToken() {
  return sessionStorage.getItem("impersonator_token") || getIdToken();
}

export function isImpersonating() {
  return !!sessionStorage.getItem("impersonator_token");
}

export function startImpersonating({ id_token, expires_in }) {
  if (!isImpersonating()) {
    sessionStorage.setItem("impersonator_token", getIdToken());
    sessionStorage.setItem("impersonator_expires_at", String(tokenExpiresAt()));
  }
  sessionStorage.setItem("id_token", id_token);
  sessionStorage.setItem("expires_at", String(Math.min(Date.now() + expires_in * 1000, Number(sessionStorage.getItem("impersonator_expires_at")))));
}

export function stopImpersonating() {
  if (!isImpersonating()) return;
  sessionStorage.setItem("id_token", sessionStorage.getItem("impersonator_token"));
  sessionStorage.setItem("expires_at", sessionStorage.getItem("impersonator_expires_at"));
  sessionStorage.removeItem("impersonator_token");
  sessionStorage.removeItem("impersonator_expires_at");
}

export function logout() {
  sessionStorage.clear();
  const params = new URLSearchParams({ client_id: config().clientId, logout_uri: config().logoutUri });
  window.location.href = `${config().cognitoDomain}/logout?${params}`;
}
