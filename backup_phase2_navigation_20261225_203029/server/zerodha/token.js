// File : server/zerodha/token.js
import { getScopedBrokerSession, saveScopedBrokerSession, clearScopedBrokerSession, resolveBrokerSessionScope } from "../brokerexecution/scopedBrokerSessions.js";
import { getSettings } from "../uiauth/sqliteUserSettings.js";

function requireScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) {
    throw new Error("[ZERODHA TOKEN] Complete tenantId, userId and accountKey scope is required.");
  }
  return { ...scope, tenantId, userId, accountKey };
}
function brokerCredentials(scope) {
  const s = requireScope(scope);
  const credentialScope = s.credentialScope || { type: "user", id: s.userId };
  return getSettings(credentialScope, "broker") || {};
}
export function sessionExists(scope) { return Boolean(getScopedBrokerSession(requireScope(scope), "zerodha")); }
export function loadSession(scope) { return getScopedBrokerSession(requireScope(scope), "zerodha") || null; }
export function saveSession(session, scope) {
  const s = requireScope(scope);
  if (!session || typeof session !== "object" || Array.isArray(session)) throw new Error("[ZERODHA TOKEN] Invalid session.");
  saveScopedBrokerSession(s, "zerodha", session);
  return session;
}
export function clearSession(scope) { return clearScopedBrokerSession(requireScope(scope), "zerodha"); }
export function getScopedSession(scope) { return loadSession(scope); }
export function getScopedAccessToken(scope) { return String(loadSession(scope)?.accessToken || ""); }
export function getScopedApiKey(scope) {
  const s = requireScope(scope), session = loadSession(s), credentials = brokerCredentials(s);
  return String(session?.apiKey || credentials.ZERODHA_API_KEY || "");
}
export function isScopedLoggedIn(scope) { return Boolean(getScopedAccessToken(scope) && getScopedApiKey(scope)); }
export function loadScopedSession(scope) { return loadSession(scope); }
export function getScopedSessionToken(scope) { return getScopedAccessToken(scope); }
export function getScopedSessionApiKey(scope) { return getScopedApiKey(scope); }
export function isScopedSessionValid(scope) { return isScopedLoggedIn(scope); }
export function getAccessToken(scope) {
  const token = getScopedAccessToken(requireScope(scope));
  if (!token) throw new Error("No Zerodha access token is available for the selected account.");
  return token;
}
export function getPublicToken(scope) { return String(loadSession(requireScope(scope))?.publicToken || ""); }
export function getUserId(scope) { return String(loadSession(requireScope(scope))?.userId || ""); }
export function getApiKey(scope) { return getScopedApiKey(requireScope(scope)); }
export function getAuthorizationHeader(scope) {
  const s = requireScope(scope), apiKey = getApiKey(s), accessToken = getAccessToken(s);
  if (!apiKey) throw new Error("Zerodha API key is not configured for the selected account.");
  return { Authorization: `token ${apiKey}:${accessToken}` };
}
export function isLoggedIn(scope) {
  const s = requireScope(scope);
  try { return Boolean(getAccessToken(s) && getApiKey(s)); } catch { return false; }
}
export function getSessionInfo(scope) {
  const s = requireScope(scope), session = loadSession(s);
  if (!session) return { loggedIn: false, status: "login_required", message: "Please log in to Zerodha.", apiKey: "", userId: "", loginTime: "", accessToken: "" };
  const validation = validateSession(s);
  if (!validation.valid || session.authError) return {
    loggedIn: false, status: session.authError ? "oauth_failed" : "invalid_session",
    message: session.authError || validation.reason, apiKey: getApiKey(s), userId: session.userId || "",
    loginTime: session.loginTime || "", accessToken: ""
  };
  return { loggedIn: true, status: "connected", message: "Connected to Zerodha.",
    apiKey: getApiKey(s), userId: session.userId || "", loginTime: session.loginTime || "",
    accessToken: session.accessToken };
}
export function validateSession(scope) {
  const s = requireScope(scope), session = loadSession(s);
  if (!session) return { valid: false, reason: "SQLite session missing." };
  if (!getApiKey(s)) return { valid: false, reason: "API key missing for selected account." };
  if (!session.accessToken) return { valid: false, reason: "Access token missing." };
  if (!session.userId) return { valid: false, reason: "Broker user ID missing." };
  return { valid: true, reason: "OK" };
}
export function printSession(scope) { console.table(getSessionInfo(requireScope(scope))); }

export function registerTokenRoutes(app, requireAuth, feedManager) {
    if (typeof requireAuth !== "function") {
        throw new TypeError("Zerodha token routes require the application auth middleware.");
    }

    if (typeof feedManager?.stopProvider !== "function") {
        throw new TypeError("Zerodha token routes require the shared FeedManager.");
    }

    const sendScopedStatus = (req, res, mode) =>
        requireAuth(req, res, () => {
            try {
                const scope = resolveBrokerSessionScope(req, "zerodha");
                const headers = res.set("Cache-Control", "no-store");

                if (mode === "validate") {
                    return headers.json(validateSession(scope));
                }

                const info = getSessionInfo(scope);
                const { accessToken, apiKey, ...safeInfo } = info;
                return headers.json(safeInfo);
            } catch (error) {
                const statusCode = Number(error?.httpStatus || 403);
                return res.set("Cache-Control", "no-store").status(
                    statusCode >= 400 && statusCode <= 599 ? statusCode : 403
                ).json({
                    provider: "zerodha",
                    loggedIn: false,
                    status: "login_required",
                    message: "Unable to read the authenticated Zerodha session."
                });
            }
        });

    app.get("/api/zerodha/session", (req, res) =>
        sendScopedStatus(req, res, "status")
    );

    app.get("/api/zerodha/session/validate", (req, res) =>
        sendScopedStatus(req, res, "validate")
    );

    app.post("/api/zerodha/logout", (req, res) =>
        requireAuth(req, res, async () => {
            try {
                const scope = resolveBrokerSessionScope(req, "zerodha");

                // Stop this account's market-data feed before clearing credentials.
                await feedManager.stopProvider("zerodha", { scope });

                clearSession(scope);
                return res.set("Cache-Control", "no-store").json({
                    success: true,
                    provider: "zerodha",
                    loggedIn: false,
                    message: "Scoped session cleared."
                });
            } catch (error) {
                console.error("[ZERODHA LOGOUT]", error?.message || error);
                const statusCode = Number(error?.httpStatus || 403);
                return res.set("Cache-Control", "no-store").status(
                    statusCode >= 400 && statusCode <= 599 ? statusCode : 403
                ).json({
                    success: false,
                    provider: "zerodha",
                    message: "Unable to clear the authenticated Zerodha session."
                });
            }
        })
    );
}
