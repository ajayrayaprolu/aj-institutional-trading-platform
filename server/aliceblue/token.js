// File : server/aliceblue/token.js
// AliceBlue credential and session access is strictly tenant/user/account scoped.
// Broker credentials and sessions are stored in encrypted SQLite settings only.
import { resolveBrokerCallbackUrl } from "../utils/publicOrigin.js";
import { createHash } from "node:crypto";
import { getScopedBrokerSession, saveScopedBrokerSession, clearScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";
import { getSettings } from "../uiauth/sqliteUserSettings.js";

function requireScope(scope) {
  if (!scope?.tenantId || !scope?.userId) {
    throw new Error("[ALICEBLUE TOKEN] Authenticated tenant/user scope is required; unscoped access is disabled.");
  }
  const accountKey = String(scope.accountKey || "primary").trim();
  if (!accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) {
    throw new Error("[ALICEBLUE TOKEN] Invalid broker account scope.");
  }
  return { ...scope, tenantId: String(scope.tenantId), userId: String(scope.userId), accountKey };
}

function savedBrokerValue(scope, name) {
  const safe = requireScope(scope);
  const credentialScope = safe.credentialScope || { type: "user", id: safe.userId };
  const values = getSettings(credentialScope, "broker");
  return typeof values?.[name] === "string" ? values[name].trim() : "";
}

export function loadSession(scope) {
  const safe = requireScope(scope);
  return getScopedBrokerSession(safe, "aliceblue") ?? null;
}

export function saveSession(session, scope) {
  if (!session || typeof session !== "object" || Array.isArray(session)) throw new Error("[ALICEBLUE TOKEN] Invalid session.");
  const safe = requireScope(scope);
  saveScopedBrokerSession(safe, "aliceblue", session);
  return session;
}

export function clearSession(scope) {
  const safe = requireScope(scope);
  return clearScopedBrokerSession(safe, "aliceblue");
}

// Credential values are read only from the encrypted SQLite broker settings
// scope selected by resolveBrokerSessionScope(). Never fall back to .env.
export function getAppCode(scope) {
  return savedBrokerValue(scope, "ALICEBLUE_APPCODE") || loadSession(scope)?.appCode || "";
}
export function getApiSecret(scope) { return savedBrokerValue(scope, "ALICEBLUE_API_SECRET"); }
export function getRedirectUri(scope) { return resolveBrokerCallbackUrl("aliceblue", savedBrokerValue(scope, "ALICEBLUE_REDIRECT_URI")); }

export function getCredentialDiagnostics(scope) {
  const safe = requireScope(scope);
  const appCode = getAppCode(safe);
  const apiSecret = getApiSecret(safe);
  const redirectUri = getRedirectUri(safe);
  let redirectHost = null;
  try { redirectHost = redirectUri ? new URL(redirectUri).host : null; } catch {}
  const credentialScope = safe.credentialScope || { type: "user", id: safe.userId };
  return {
    credentialSource: "encrypted_sqlite_scoped_settings",
    credentialScopeType: String(credentialScope.type || "unknown"),
    credentialScopeIdMatchesUser: credentialScope.type === "user" && String(credentialScope.id) === safe.userId,
    hasAppCode: Boolean(appCode),
    appCodeLength: appCode.length,
    appCodeFingerprint: appCode ? createHash("sha256").update(appCode).digest("hex").slice(0, 12) : null,
    hasApiSecret: Boolean(apiSecret),
    hasRedirectUri: Boolean(redirectUri),
    redirectHost
  };
}

export function getUserId(scope) { return String(loadSession(scope)?.userId || ""); }
export function getAuthCode(scope) { return String(loadSession(scope)?.authCode || ""); }
export function getScopedSession(scope) { return loadSession(scope); }
export function getScopedSessionId(scope) { return String(loadSession(scope)?.userSession || ""); }
export function isScopedLoggedIn(scope) { return Boolean(getScopedSessionId(scope)); }
export function getSessionId(scope) { return String(loadSession(scope)?.userSession || ""); }
export function getClientId(scope) { return String(loadSession(scope)?.clientId || getUserId(scope)); }
export function isLoggedIn(scope) { return Boolean(getUserId(scope) && getSessionId(scope)); }

export function getTokenStatus(scope) {
  const safe = requireScope(scope);
  const session = loadSession(safe);
  const appCode = getAppCode(safe);
  const apiSecret = getApiSecret(safe);
  const redirectUri = getRedirectUri(safe);
  return {
    configured: Boolean(appCode && apiSecret && redirectUri),
    loggedIn: Boolean(session?.userId && session?.userSession),
    appCode,
    userId: String(session?.userId || ""),
    clientId: String(session?.clientId || session?.userId || ""),
    hasSession: Boolean(session?.userSession),
    generatedAt: session?.generatedAt || null,
    credentialSource: "encrypted_sqlite_scoped_settings",
    sessionSource: "encrypted_sqlite_scoped_session"
  };
}

export default { loadSession, saveSession, clearSession, getAppCode, getApiSecret, getRedirectUri, getCredentialDiagnostics, getUserId, getAuthCode, getSessionId, getClientId, isLoggedIn, getTokenStatus };
