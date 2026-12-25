// File : server/__id__/token.js
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/server/token.js)
//
// __label__ credentials come ONLY from the encrypted per-user SQLite settings store
// (Integrations & Settings -> __label__ card). Sessions are stored per tenant/user/account in the
// scoped broker-session SQLite store, never in JSON files.
//
// Two ways to get a token (the user chooses by which fields they fill in):
//   1. DHAN_CLIENT_ID + DHAN_ACCESS_TOKEN  -> token pasted from web.dhan.co (valid 24h). When it is
//      close to expiry we try GET /v2/RenewToken to extend it.
//   2. DHAN_CLIENT_ID + DHAN_PIN + DHAN_TOTP_SECRET -> POST auth.dhan.co/app/generateAccessToken.
import https from "node:https";
import { EventEmitter } from "node:events";
import axios from "axios";
import speakeasy from "speakeasy";
import { createHash } from "node:crypto";
import { getSettings } from "../uiauth/sqliteUserSettings.js";
import { getScopedBrokerSession, saveScopedBrokerSession, clearScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";

const AUTH_BASE = process.env.__UPPER___AUTH_BASE_URL || "https://auth.dhan.co";
const API_BASE = process.env.__UPPER___API_BASE_URL || "https://api.dhan.co/v2";
const REFRESH_BUFFER_MS = 5 * 60 * 1000;      // refresh/renew when <5 min left
const RENEW_WINDOW_MS = 6 * 60 * 60 * 1000;   // try /RenewToken when <6h left
const BACKOFF_BASE_MS = 60 * 1000;
const BACKOFF_MAX_MS = 15 * 60 * 1000;
export const tokenEvents = new EventEmitter();
const cachedTokens = new Map(), cachedExpiries = new Map(), cachedClients = new Map();
const inFlights = new Map(), refreshFlights = new Map();
const cooldowns = new Map(), failureCounts = new Map(), failureReasons = new Map(), scopeEpochs = new Map();
const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 4 });
const http = axios.create({ timeout: 15000, httpsAgent: keepAliveAgent, validateStatus: () => true,
  headers: { Accept: "application/json" } });

function effectiveScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) {
    throw new Error("[__UPPER__ TOKEN] Complete tenantId, userId and accountKey scope is required.");
  }
  let credentialScope = scope?.credentialScope;
  if (credentialScope == null) {
    credentialScope = tenantId === "platform" ? { type: "platform", id: "platform" } : { type: "user", id: userId };
  } else {
    const type = String(credentialScope.type ?? "").trim().toLowerCase();
    const id = String(credentialScope.id ?? "").trim();
    if (!["platform", "tenant", "user"].includes(type) || !id || id.length > 256 || /[\r\n\0]/.test(id)) {
      throw new Error("[__UPPER__ TOKEN] Invalid credential scope.");
    }
    if (type === "platform" && id !== "platform") throw new Error("[__UPPER__ TOKEN] Invalid platform credential scope.");
    credentialScope = { type, id };
  }
  return { ...scope, tenantId, userId, accountKey, credentialScope };
}
function savedCredential(scope, name) {
  const normalized = effectiveScope(scope);
  const values = getSettings(normalized.credentialScope, "broker");
  return typeof values?.[name] === "string" ? values[name].trim() : "";
}
function scopeKey(scope) {
  const s = effectiveScope(scope);
  return createHash("sha256").update(`${s.tenantId}\0${s.userId}\0${s.accountKey}`).digest("hex");
}
function readSession(scope) {
  const session = getScopedBrokerSession(effectiveScope(scope), "__id__");
  if (!session?.accessToken) return null;
  const expiresAt = Number(session.expiresAt);
  return Number.isFinite(expiresAt) ? { accessToken: session.accessToken, expiresAt, clientId: session.clientId ?? "" } : null;
}
function writeSession(accessToken, expiresAt, clientId, scope) {
  saveScopedBrokerSession(effectiveScope(scope), "__id__", { accessToken, expiresAt, clientId });
}
function deleteSession(scope) { clearScopedBrokerSession(effectiveScope(scope), "__id__"); }
function decodeJwtExpiry(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch { return null; }
}
function parseExpiry(value) {
  // Dhan returns e.g. "2025-01-01T09:00:00.000" (IST, no zone). Treat as IST.
  if (!value) return null;
  const raw = String(value).trim();
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}+05:30`;
  const t = Date.parse(withZone);
  return Number.isFinite(t) ? t : null;
}
function enterCooldown(key, ms, reason) {
  cooldowns.set(key, Date.now() + ms); failureReasons.set(key, reason);
  console.warn(`[__UPPER__ TOKEN] Scope cooldown ${Math.round(ms / 1000)}s (${reason}).`);
}
function cooldownError(key) {
  const remaining = Math.max(0, (cooldowns.get(key) || 0) - Date.now());
  const err = new Error(`[__UPPER__ TOKEN] In cooldown for ${Math.ceil(remaining / 1000)}s after ${failureCounts.get(key) || 0} failure(s): ${failureReasons.get(key) || "unknown"}`);
  err.__id__Reason = "TOKEN_COOLDOWN"; err.retryAfterMs = remaining; return err;
}
function fail(key, reason, message, status, waitMs) {
  const failures = (failureCounts.get(key) || 0) + 1; failureCounts.set(key, failures);
  enterCooldown(key, waitMs ?? Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS), reason);
  const err = new Error(`[__UPPER__ TOKEN] ${message}`); err.__id__Reason = reason; err.httpStatus = status; err.retryAfterMs = waitMs; return err;
}
function remember(key, accessToken, expiresAt, clientId, scope) {
  cachedTokens.set(key, accessToken); cachedExpiries.set(key, expiresAt); cachedClients.set(key, clientId);
  failureCounts.set(key, 0); cooldowns.delete(key); failureReasons.delete(key);
  writeSession(accessToken, expiresAt, clientId, scope);
  tokenEvents.emit("token-replaced", { sessionPath: getSessionPath(scope) }); // never carries the token
}

// Method 1: user pasted a token. Validate it with GET /profile, renew if it is near expiry.
async function adoptPastedToken(scope, key, clientId, pasted) {
  const exp = decodeJwtExpiry(pasted);
  if (exp && exp <= Date.now()) throw fail(key, "TOKEN_EXPIRED", "The saved access token has expired. Paste a fresh token from web.dhan.co.", 401, BACKOFF_MAX_MS);
  let token = pasted, expiresAt = exp ?? Date.now() + 23 * 60 * 60 * 1000;
  if (expiresAt - Date.now() < RENEW_WINDOW_MS) {
    try {
      const r = await http.get(`${API_BASE}/RenewToken`, { headers: { "access-token": pasted, dhanClientId: clientId } });
      if (r.status === 200 && r.data?.accessToken) {
        token = r.data.accessToken;
        expiresAt = parseExpiry(r.data.expiryTime) ?? decodeJwtExpiry(token) ?? Date.now() + 23 * 60 * 60 * 1000;
      }
    } catch { /* keep the pasted token; /profile below decides if it is usable */ }
  }
  const profile = await http.get(`${API_BASE}/profile`, { headers: { "access-token": token } });
  if (profile.status === 401 || profile.status === 403 || profile.data?.errorCode === "DH-901") {
    throw fail(key, "BAD_CREDENTIALS", "Dhan rejected the saved access token (invalid or expired).", 401, BACKOFF_MAX_MS);
  }
  if (profile.status < 200 || profile.status >= 300) throw fail(key, "HTTP_ERROR", `Profile check failed with HTTP ${profile.status}.`, 502);
  remember(key, token, expiresAt, clientId, scope);
  console.log(`[__UPPER__ TOKEN] ${new Date().toISOString()} pasted token adopted; expires ${new Date(expiresAt).toISOString()}`);
  return token;
}

// Method 2: PIN + TOTP -> generateAccessToken
async function generateToken(scope, key, clientId) {
  const pin = savedCredential(scope, "DHAN_PIN"), totpSecret = savedCredential(scope, "DHAN_TOTP_SECRET");
  const totp = speakeasy.totp({ secret: totpSecret, encoding: "base32" });
  let response;
  try {
    response = await http.post(`${AUTH_BASE}/app/generateAccessToken`, null, { params: { dhanClientId: clientId, pin, totp } });
  } catch (error) {
    const err = fail(key, "NETWORK", `Network failure: ${error?.message}`, 502); err.__id__Reason = "NETWORK"; throw err;
  }
  const { status, data } = response;
  if (status === 429) throw fail(key, "RATE_LIMITED", "Dhan rate-limited token generation.", 429);
  if (status < 200 || status >= 300 || !data?.accessToken) {
    const msg = data?.errorMessage || data?.message || data?.status || "";
    throw fail(key, status === 401 || status === 403 || !data?.accessToken ? "BAD_CREDENTIALS" : "HTTP_ERROR",
      `Login failed (HTTP ${status}${msg ? `: ${String(msg).slice(0, 120)}` : ""}).`, status === 401 || status === 403 ? 401 : 502,
      status === 401 || status === 403 ? BACKOFF_MAX_MS : undefined);
  }
  const expiresAt = parseExpiry(data.expiryTime) ?? decodeJwtExpiry(data.accessToken) ?? Date.now() + 23 * 60 * 60 * 1000;
  remember(key, data.accessToken, expiresAt, clientId, scope);
  console.log(`[__UPPER__ TOKEN] ${new Date().toISOString()} token issued; expires ${new Date(expiresAt).toISOString()}`);
  return data.accessToken;
}

async function requestNewToken(scope) {
  const key = scopeKey(scope), epoch = scopeEpochs.get(key) || 0;
  const clientId = savedCredential(scope, "DHAN_CLIENT_ID");
  const pasted = savedCredential(scope, "DHAN_ACCESS_TOKEN");
  const pin = savedCredential(scope, "DHAN_PIN"), totpSecret = savedCredential(scope, "DHAN_TOTP_SECRET");
  if (!clientId) { const e = new Error("[__UPPER__ TOKEN] Client ID is not configured for this user/tenant."); e.__id__Reason = "NOT_CONFIGURED"; throw e; }
  let token;
  if (pin && totpSecret) token = await generateToken(scope, key, clientId);          // preferred: fully automatic
  else if (pasted) token = await adoptPastedToken(scope, key, clientId, pasted);
  else { const e = new Error("[__UPPER__ TOKEN] Provide an access token, or PIN + TOTP secret."); e.__id__Reason = "NOT_CONFIGURED"; throw e; }
  if ((scopeEpochs.get(key) || 0) !== epoch) throw new Error("[__UPPER__ TOKEN] Session was cleared while authentication was in progress.");
  return token;
}

export async function getAccessToken(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope), now = Date.now();
  if (refreshFlights.has(key)) return refreshFlights.get(key);
  const token = cachedTokens.get(key), expiry = cachedExpiries.get(key) || 0;
  if (token && expiry - now > REFRESH_BUFFER_MS) return token;
  const disk = readSession(scope);
  if (disk && disk.expiresAt - now > REFRESH_BUFFER_MS) {
    cachedTokens.set(key, disk.accessToken); cachedExpiries.set(key, disk.expiresAt); cachedClients.set(key, disk.clientId); return disk.accessToken;
  }
  if (now < (cooldowns.get(key) || 0)) throw cooldownError(key);
  if (inFlights.has(key)) return inFlights.get(key);
  const task = requestNewToken(scope).finally(() => { if (inFlights.get(key) === task) inFlights.delete(key); });
  inFlights.set(key, task); return task;
}

/** Client ID is needed in the WebSocket URL and in data-API headers. */
export function getClientId(scope) {
  scope = effectiveScope(scope);
  return cachedClients.get(scopeKey(scope)) || readSession(scope)?.clientId || savedCredential(scope, "DHAN_CLIENT_ID");
}

export async function refreshToken(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope);
  if (refreshFlights.has(key)) return refreshFlights.get(key);
  const refreshTask = Promise.resolve().then(async () => {
    const pending = inFlights.get(key);
    if (pending) { try { return await pending; } catch { /* inspect cooldown below */ } }
    if ((cooldowns.get(key) || 0) > Date.now()) throw cooldownError(key);
    scopeEpochs.set(key, (scopeEpochs.get(key) || 0) + 1);
    cachedTokens.delete(key); cachedExpiries.delete(key); failureCounts.set(key, 0); deleteSession(scope);
    const task = requestNewToken(scope);
    inFlights.set(key, task);
    try { return await task; } finally { if (inFlights.get(key) === task) inFlights.delete(key); }
  }).finally(() => { if (refreshFlights.get(key) === refreshTask) refreshFlights.delete(key); });
  refreshFlights.set(key, refreshTask);
  return refreshTask;
}

export function logout(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope);
  scopeEpochs.set(key, (scopeEpochs.get(key) || 0) + 1);
  cachedTokens.delete(key); cachedExpiries.delete(key); cachedClients.delete(key);
  inFlights.delete(key); cooldowns.delete(key); failureCounts.delete(key); failureReasons.delete(key);
  deleteSession(scope);
  return { success: true, loggedIn: false };
}

export function getTokenStatus(scope) {
  scope = effectiveScope(scope);
  const key = scopeKey(scope), disk = readSession(scope), expiry = cachedExpiries.get(key) || disk?.expiresAt || 0;
  const hasToken = Boolean((cachedTokens.get(key) || disk?.accessToken) && expiry > Date.now());
  const clientId = savedCredential(scope, "DHAN_CLIENT_ID");
  const configured = Boolean(clientId && (savedCredential(scope, "DHAN_ACCESS_TOKEN") || (savedCredential(scope, "DHAN_PIN") && savedCredential(scope, "DHAN_TOTP_SECRET"))));
  return { configured, hasToken, expiresAt: expiry ? new Date(expiry).toISOString() : null,
    minutesRemaining: expiry ? Math.max(0, Math.round((expiry - Date.now()) / 60000)) : 0,
    sessionStoredInSqlite: Boolean(disk), consecutiveFailures: failureCounts.get(key) || 0,
    lastFailureReason: failureReasons.get(key) || null,
    cooldownSecondsRemaining: Math.max(0, Math.ceil(((cooldowns.get(key) || 0) - Date.now()) / 1000)) };
}

export function getSessionPath(scope) {
  const s = effectiveScope(scope);
  return `sqlite://broker-session/__id__/${encodeURIComponent(s.tenantId)}/${encodeURIComponent(s.userId)}/${encodeURIComponent(s.accountKey)}`;
}
export default { getAccessToken, getClientId, refreshToken, logout, getTokenStatus, getSessionPath };
