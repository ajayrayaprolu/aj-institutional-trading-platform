import https from "node:https";
import { EventEmitter } from "node:events";
import axios from "axios";
import speakeasy from "speakeasy";
import { createHash } from "node:crypto";
import { getSettings } from "../uiauth/sqliteUserSettings.js";
import { getScopedBrokerSession, saveScopedBrokerSession, clearScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";

const INDSTOCKS_BASE = "https://api.indstocks.com";
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const BACKOFF_BASE_MS = 60 * 1000;
const BACKOFF_MAX_MS = 15 * 60 * 1000;
const EDGE_BLOCK_MS = 10 * 60 * 1000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
export const tokenEvents = new EventEmitter();
const cachedTokens = new Map(), cachedExpiries = new Map(), inFlights = new Map(), refreshFlights = new Map();
const cooldowns = new Map(), failureCounts = new Map(), failureReasons = new Map(), scopeEpochs = new Map();
const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 4 });
const http = axios.create({
  timeout: 15000, httpsAgent: keepAliveAgent, headers: {
    "User-Agent": USER_AGENT, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
    Origin: "https://indstocks.com", Referer: "https://indstocks.com/", Connection: "keep-alive",
  }, validateStatus: () => true
});

// Broker credentials are read only from the encrypted SQLite settings store.
// Platform-wide credentials are used only for platform-scoped requests; tenant
// requests can never fall back to platform or legacy JSON credentials.
function effectiveScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) {
    throw new Error("[INDSTOCKS TOKEN] Complete tenantId, userId and accountKey scope is required.");
  }
  let credentialScope = scope?.credentialScope;
  if (credentialScope == null) {
    credentialScope = tenantId === "platform" ? { type: "platform", id: "platform" } : { type: "user", id: userId };
  } else {
    const type = String(credentialScope.type ?? "").trim().toLowerCase();
    const id = String(credentialScope.id ?? "").trim();
    if (!["platform", "tenant", "user"].includes(type) || !id || id.length > 256 || /[\r\n\0]/.test(id)) {
      throw new Error("[INDSTOCKS TOKEN] Invalid credential scope.");
    }
    if (type === "platform" && id !== "platform") throw new Error("[INDSTOCKS TOKEN] Invalid platform credential scope.");
    credentialScope = { type, id };
  }
  return { ...scope, tenantId, userId, accountKey, credentialScope };
}
function settingsScope(scope) { return effectiveScope(scope).credentialScope; }
function savedCredential(scope, name) {
  const normalized = effectiveScope(scope);
  const values = getSettings(settingsScope(normalized), "broker");
  return typeof values?.[name] === "string" ? values[name].trim() : "";
}
function scopeKey(scope) {
  const s = effectiveScope(scope);
  return createHash("sha256").update(`${s.tenantId}\\0${s.userId}\\0${s.accountKey}`).digest("hex");
}
function readSessionFile(scope) {
  const s = effectiveScope(scope);
  const session = getScopedBrokerSession(s, "indstocks");
  if (!session?.accessToken) return null;
  const expiresAt = Number(session.expiresAt);
  return Number.isFinite(expiresAt) ? { accessToken: session.accessToken, expiresAt } : null;
}
function writeSessionFile(accessToken, expiresAt, scope) {
  saveScopedBrokerSession(effectiveScope(scope), "indstocks", { accessToken, expiresAt });
}
function deleteSession(scope) { clearScopedBrokerSession(effectiveScope(scope), "indstocks"); }
function isChallengeBody(data) {
  return typeof data === "string" && /Just a moment|_cf_chl_opt|cf-browser-verification|challenge-platform/i.test(data);
}
function decodeJwtExpiry(token) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const payload = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const parsed = JSON.parse(payload);
    return typeof parsed.exp === "number" ? parsed.exp * 1000 : null;
  } catch { return null; }
}
function generateTotpCode(scope) {
  const secret = savedCredential(scope, "INDSTOCKS_TOTP_SECRET");
  if (!secret) throw new Error("[INDSTOCKS TOKEN] TOTP secret is not configured for this authenticated user/tenant.");
  return speakeasy.totp({ secret, encoding: "base32" });
}
function enterCooldown(key, ms, reason) {
  cooldowns.set(key, Date.now() + ms); failureReasons.set(key, reason);
  console.warn(`[INDSTOCKS TOKEN] Scope cooldown ${Math.round(ms / 1000)}s (${reason}).`);
}
function cooldownError(key) {
  const remaining = Math.max(0, (cooldowns.get(key) || 0) - Date.now());
  const err = new Error(`[INDSTOCKS TOKEN] In cooldown for ${Math.ceil(remaining / 1000)}s after ${failureCounts.get(key) || 0} failure(s): ${failureReasons.get(key) || "unknown"}`);
  err.indstocksReason = "TOKEN_COOLDOWN"; err.retryAfterMs = remaining; return err;
}
async function requestNewToken(scope) {
  const key = scopeKey(scope), epoch = scopeEpochs.get(key) || 0;
  const clientId = savedCredential(scope, "INDSTOCKS_CLIENT_ID");
  const mpin = savedCredential(scope, "INDSTOCKS_MPIN");
  const totpSecret = savedCredential(scope, "INDSTOCKS_TOTP_SECRET");
  if (!clientId || !mpin || !totpSecret) throw new Error("[INDSTOCKS TOKEN] Client ID, MPIN and TOTP secret must be configured for this user/tenant.");
  const totp = speakeasy.totp({ secret: totpSecret, encoding: "base32" });
  let response;
  try {
    response = await http.post(`${INDSTOCKS_BASE}/generate/token`, { mpin, totp }, {
      headers: { "x-api-key": clientId, "Content-Type": "application/json" },
    });
  } catch (error) {
    const failures = (failureCounts.get(key) || 0) + 1; failureCounts.set(key, failures);
    enterCooldown(key, Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS), `network: ${error?.code ?? error?.message}`);
    const err = new Error(`[INDSTOCKS TOKEN] Network failure: ${error?.message}`); err.indstocksReason = "NETWORK"; throw err;
  }
  const status = response.status, data = response.data, headers = response.headers ?? {};
  if (isChallengeBody(data) || headers["cf-mitigated"]) {
    const failures = (failureCounts.get(key) || 0) + 1; failureCounts.set(key, failures);
    const retry = Number(headers["retry-after"]) * 1000;
    enterCooldown(key, Number.isFinite(retry) && retry > 0 ? retry : EDGE_BLOCK_MS, `cloudflare challenge (HTTP ${status})`);
    const err = new Error("[INDSTOCKS TOKEN] Blocked by Cloudflare challenge on /generate/token."); err.indstocksReason = "EDGE_BLOCKED"; throw err;
  }
  if (status === 429 || status === 401 || status === 403 || status < 200 || status >= 300) {
    const failures = (failureCounts.get(key) || 0) + 1; failureCounts.set(key, failures);
    const wait = status === 401 || status === 403 ? BACKOFF_MAX_MS : Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
    enterCooldown(key, wait, `HTTP ${status}`);
    console.warn(`[INDSTOCKS TOKEN] ${new Date().toISOString()} generate/token rejected: HTTP ${status} ${JSON.stringify(data ?? null).slice(0, 300)}`);
    const err = new Error(`[INDSTOCKS TOKEN] Login failed with HTTP ${status}.`);
    err.indstocksReason = status === 401 || status === 403 ? "BAD_CREDENTIALS" : status === 429 ? "RATE_LIMITED" : "HTTP_ERROR";
    err.retryAfterMs = wait; throw err;
  }
  const accessToken = data?.token ?? data?.data?.token ?? null;
  if (!accessToken) {
    const failures = (failureCounts.get(key) || 0) + 1; failureCounts.set(key, failures);
    enterCooldown(key, BACKOFF_MAX_MS, "unexpected response shape");
    const err = new Error("[INDSTOCKS TOKEN] No access token in response."); err.indstocksReason = "BAD_SHAPE"; throw err;
  }
  if ((scopeEpochs.get(key) || 0) !== epoch) throw new Error("[INDSTOCKS TOKEN] Session was cleared while authentication was in progress.");
  const expiresAt = decodeJwtExpiry(accessToken) ?? Date.now() + 23 * 60 * 60 * 1000;
  cachedTokens.set(key, accessToken); cachedExpiries.set(key, expiresAt); failureCounts.set(key, 0);
  cooldowns.delete(key); failureReasons.delete(key); writeSessionFile(accessToken, expiresAt, scope);
  // The event carries only the opaque credential-session path, never the token.
  tokenEvents.emit("token-replaced", { sessionPath: getSessionPath(scope) });
  console.log(`[INDSTOCKS TOKEN] ${new Date().toISOString()} token issued; expires ${new Date(expiresAt).toISOString()}`);
  return accessToken;
}
export async function getAccessToken(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope), now = Date.now();
  if (refreshFlights.has(key)) return refreshFlights.get(key);
  const token = cachedTokens.get(key), expiry = cachedExpiries.get(key) || 0;
  if (token && expiry - now > REFRESH_BUFFER_MS) return token;
  const fromDisk = readSessionFile(scope);
  if (fromDisk && fromDisk.expiresAt - now > REFRESH_BUFFER_MS) {
    cachedTokens.set(key, fromDisk.accessToken); cachedExpiries.set(key, fromDisk.expiresAt); return fromDisk.accessToken;
  }
  if (now < (cooldowns.get(key) || 0)) throw cooldownError(key);
  if (inFlights.has(key)) return inFlights.get(key);
  const task = requestNewToken(scope).finally(() => { if (inFlights.get(key) === task) inFlights.delete(key); });
  inFlights.set(key, task); return task;
}
export async function refreshToken(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope);
  if (refreshFlights.has(key)) return refreshFlights.get(key);

  // Serialize refreshes behind any token generation already in progress.
  // Deleting an in-flight request here could let two TOTP generations race;
  // the second successful generation invalidates the first at the provider.
  const refreshTask = Promise.resolve().then(async () => {
    const pending = inFlights.get(key);
    if (pending) {
      try {
        const pendingToken = await pending;
        const pendingExpiry = cachedExpiries.get(key) || 0;
        if (pendingToken && pendingExpiry - Date.now() > REFRESH_BUFFER_MS) {
          return pendingToken;
        }
      } catch { /* inspect cooldown before attempting another generation */ }
    }

    if ((cooldowns.get(key) || 0) > Date.now()) throw cooldownError(key);

    scopeEpochs.set(key, (scopeEpochs.get(key) || 0) + 1);
    cachedTokens.delete(key);
    cachedExpiries.delete(key);
    failureCounts.set(key, 0);
    deleteSession(scope);

    const tokenTask = requestNewToken(scope);
    inFlights.set(key, tokenTask);
    try {
      return await tokenTask;
    } finally {
      if (inFlights.get(key) === tokenTask) inFlights.delete(key);
    }
  }).finally(() => {
    if (refreshFlights.get(key) === refreshTask) refreshFlights.delete(key);
  });

  refreshFlights.set(key, refreshTask);
  return refreshTask;
}
export function logout(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope);
  scopeEpochs.set(key, (scopeEpochs.get(key) || 0) + 1);
  cachedTokens.delete(key); cachedExpiries.delete(key); inFlights.delete(key); cooldowns.delete(key); failureCounts.delete(key); failureReasons.delete(key);
  deleteSession(scope);
  return { success: true, loggedIn: false };
}
export function getTokenStatus(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope), disk = readSessionFile(scope), expiry = cachedExpiries.get(key) || disk?.expiresAt || 0;
  const hasToken = Boolean((cachedTokens.get(key) || disk?.accessToken) && expiry > Date.now());
  const configured = Boolean(savedCredential(scope, "INDSTOCKS_CLIENT_ID") && savedCredential(scope, "INDSTOCKS_MPIN") && savedCredential(scope, "INDSTOCKS_TOTP_SECRET"));
  return {
    configured, hasToken, expiresAt: expiry ? new Date(expiry).toISOString() : null,
    minutesRemaining: expiry ? Math.max(0, Math.round((expiry - Date.now()) / 60000)) : 0,
    sessionStoredInSqlite: Boolean(disk), consecutiveFailures: failureCounts.get(key) || 0,
    lastFailureReason: failureReasons.get(key) || null,
    cooldownSecondsRemaining: Math.max(0, Math.ceil(((cooldowns.get(key) || 0) - Date.now()) / 1000))
  };
}
export function getSessionPath(scope) {
  const s = effectiveScope(scope);
  return `sqlite://broker-session/indstocks/${encodeURIComponent(s.tenantId)}/${encodeURIComponent(s.userId)}/${encodeURIComponent(s.accountKey)}`;
}
export default { getAccessToken, refreshToken, logout, getTokenStatus, getSessionPath };
