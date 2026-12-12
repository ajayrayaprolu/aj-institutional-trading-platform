// File : server/fyers/token.js
import { resolveBrokerCallbackUrl } from "../utils/publicOrigin.js";
import { getSettings } from "../uiauth/sqliteUserSettings.js";
import { getScopedBrokerSession, saveScopedBrokerSession, clearScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";

function requireScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) {
    throw new Error("[FYERS TOKEN] Complete tenantId, userId and accountKey scope is required.");
  }
  return { ...scope, tenantId, userId, accountKey };
}
function savedBrokerValue(scope, name) {
  const normalized = requireScope(scope);
  const credentialScope = normalized.credentialScope || { type: "user", id: normalized.userId };
  const values = getSettings(credentialScope, "broker");
  return typeof values?.[name] === "string" ? values[name].trim() : "";
}
export function getSessionPath(scope) {
  const s = requireScope(scope);
  return `sqlite://broker-session/fyers/${encodeURIComponent(s.tenantId)}/${encodeURIComponent(s.userId)}/${encodeURIComponent(s.accountKey)}`;
}
export function loadSession(scope) {
  return getScopedBrokerSession(requireScope(scope), "fyers") ?? null;
}
export function saveSession(session, scope) {
  const s = requireScope(scope);
  if (!session || typeof session !== "object" || Array.isArray(session)) throw new Error("[FYERS TOKEN] Invalid session.");
  const normalized = { ...session };
  if (normalized.accessToken && !normalized.expiresAt) {
    const base = Date.parse(normalized.lastRefreshAt || normalized.generatedAt || new Date().toISOString());
    normalized.expiresAt = (Number.isFinite(base) ? base : Date.now()) + 23 * 60 * 60 * 1000;
  }
  saveScopedBrokerSession(s, "fyers", normalized);
  return normalized;
}
export function clearSession(scope) {
  return clearScopedBrokerSession(requireScope(scope), "fyers");
}
export function getAppId(scope) {
  const s = requireScope(scope);
  return savedBrokerValue(s, "FYERS_APP_ID") || loadSession(s)?.appId || "";
}
export function getSecretId(scope) {
  const s = requireScope(scope);
  return savedBrokerValue(s, "FYERS_SECRET_KEY") || savedBrokerValue(s, "FYERS_SECRET_ID") || "";
}
export function getRedirectUri(scope) { return resolveBrokerCallbackUrl("fyers", savedBrokerValue(requireScope(scope), "FYERS_REDIRECT_URI")); }
export function getPin(scope) {
  const s = requireScope(scope);
  return savedBrokerValue(s, "FYERS_PIN") || savedBrokerValue(s, "FYERS_USER_PIN") || "";
}
export function getAccessToken(scope) {
  const session = loadSession(requireScope(scope));
  if (!session?.accessToken) return "";
  const expiry = typeof session.expiresAt === "number" ? session.expiresAt : Date.parse(session.expiresAt ?? "");
  const generated = Date.parse(session.lastRefreshAt || session.generatedAt || "");
  const effectiveExpiry = Number.isFinite(expiry) ? expiry : (Number.isFinite(generated) ? generated + 23 * 60 * 60 * 1000 : 0);
  return effectiveExpiry > Date.now() ? session.accessToken : "";
}
export function getRefreshToken(scope) { return loadSession(requireScope(scope))?.refreshToken || ""; }
export function saveAccessToken(accessToken, extra = {}, scope) {
  const s = requireScope(scope);
  if (!accessToken) throw new Error("[FYERS TOKEN] Cannot save an empty access token.");
  const previous = loadSession(s) || {};
  const now = new Date().toISOString();
  return saveSession({ ...previous, ...extra, appId: getAppId(s) || previous.appId || "", accessToken,
    generatedAt: now, lastRefreshAt: now, expiresAt: Date.now() + 23 * 60 * 60 * 1000 }, s);
}
export function getFullAccessToken(scope) {
  const s = requireScope(scope), appId = getAppId(s), accessToken = getAccessToken(s);
  if (!appId || !accessToken) throw new Error("[FYERS TOKEN] App ID or access token missing for the selected account.");
  return `${appId}:${accessToken}`;
}
export function isLoggedIn(scope) { const s = requireScope(scope); return Boolean(getAppId(s) && getAccessToken(s)); }
export function getTokenStatus(scope) {
  const s = requireScope(scope), session = loadSession(s), accessToken = getAccessToken(s);
  const rawExpiry = typeof session?.expiresAt === "number" ? session.expiresAt : Date.parse(session?.expiresAt ?? "");
  const generated = Date.parse(session?.lastRefreshAt || session?.generatedAt || "");
  const effectiveExpiry = Number.isFinite(rawExpiry) ? rawExpiry : (Number.isFinite(generated) ? generated + 23 * 60 * 60 * 1000 : 0);
  return { provider: "fyers", configured: Boolean(getAppId(s) && getSecretId(s) && getRedirectUri(s)),
    loggedIn: Boolean(getAppId(s) && accessToken), appId: getAppId(s), hasAccessToken: Boolean(accessToken),
    hasRefreshToken: Boolean(session?.refreshToken), generatedAt: session?.generatedAt || null,
    lastRefreshAt: session?.lastRefreshAt || null, expiresAt: effectiveExpiry ? new Date(effectiveExpiry).toISOString() : null,
    minutesRemaining: accessToken && effectiveExpiry ? Math.max(0, Math.floor((effectiveExpiry - Date.now()) / 60000)) : 0,
    lastAuthError: session?.lastAuthError || null };
}
export default { loadSession, saveSession, clearSession, getSessionPath, getAppId, getSecretId, getRedirectUri,
  getPin, getAccessToken, getRefreshToken, saveAccessToken, getFullAccessToken, isLoggedIn, getTokenStatus };
