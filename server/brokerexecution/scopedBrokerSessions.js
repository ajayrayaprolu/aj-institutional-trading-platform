//=====================================================
// File : server/brokerexecution/scopedBrokerSessions.js
//======================================================
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getSettings, setSettings, deleteSettings } from "../uiauth/sqliteUserSettings.js";

import {
  VALID_BROKERS,
  normalizeBrokerId
} from "../uiauth/brokerRegistry.js";

const DB_PATH = path.join(process.cwd(), "server", "uiauth", "data", "aj-auth.sqlite");
const PENDING_GROUP = "broker-login-pending";
const SESSION_GROUP_PREFIX = "broker-session:";
const TTL_MS = 10 * 60 * 1000;
function stateKey() {
  const raw = String(process.env.AJ_CONFIG_ENCRYPTION_KEY || "").trim();
  if (!raw) throw new Error("AJ_CONFIG_ENCRYPTION_KEY is required to validate broker login state.");
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}
function b64url(value) { return Buffer.from(value).toString("base64url"); }
function sign(payload) { return crypto.createHmac("sha256", stateKey()).update(payload).digest("base64url"); }
function safeEqual(a, b) { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

function validBroker(b) {
  const normalized = normalizeBrokerId(b);
  if (!normalized) {
    throw new Error("Unsupported scoped-session broker.");
  }
  return normalized;
}

function settingsScope(scope) {
  const parts = [String(scope?.tenantId || ""), String(scope?.userId || ""), String(scope?.accountKey || "primary")];
  if (parts.some(x => !x.trim()) || parts.some(x => /[\r\n\0]/.test(x))) throw new Error("Complete tenant, user and account scope is required.");
  return { type: "broker_session", id: b64url(JSON.stringify(parts)) };
}
export function resolveBrokerSessionScope(req, broker) {
  broker = validBroker(broker);
  const userId = String(req.ajUser?.id ?? req.ajUser?.sub ?? req.user?.id ?? req.user?.userId ?? "").trim();
  if (!userId) throw Object.assign(new Error("Authenticated AJ user is required."), { httpStatus: 401, code: "AUTHENTICATION_REQUIRED" });
  if (!fs.existsSync(DB_PATH)) throw Object.assign(new Error("Authentication database unavailable."), { httpStatus: 503, code: "AUTH_DATABASE_UNAVAILABLE" });
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  try {
    const role = String(db.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(userId)?.role || "").toLowerCase().replace(/[\s-]+/g, "_");
    const platformAdmin = ["primary_admin", "secondary_admin"].includes(role);
    const requested = String(req.query?.tenantId ?? req.body?.tenantId ?? "").trim();
	
    let tenantId = "platform",
    brokers = [...VALID_BROKERS];
	
    if (platformAdmin) {
      if (requested) { const t = db.prepare("SELECT id FROM aj_tenants WHERE id=? AND status='active'").get(requested); if (!t) throw Object.assign(new Error("Selected tenant is not active."), { httpStatus: 404, code: "TENANT_NOT_FOUND" }); tenantId = String(t.id); }
    } else {
      const m = requested ? db.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.tenant_id=? AND m.status='active' AND t.status='active' LIMIT 1").get(userId, requested) : db.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(userId);
      if (!m) throw Object.assign(new Error("Active tenant membership required."), { httpStatus: 403, code: "TENANT_MEMBERSHIP_REQUIRED" });
      tenantId = String(m.tenant_id);
      const row = db.prepare("SELECT brokers_json FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenantId, userId);
      try { brokers = JSON.parse(row?.brokers_json || "[]"); } catch { brokers = []; }
      if (!Array.isArray(brokers) || !brokers.includes(broker)) throw Object.assign(new Error("Broker is not assigned to this user in the selected tenant."), { httpStatus: 403, code: "BROKER_ACCESS_DENIED" });
    }
    const accountKey = String(req.query?.accountKey ?? req.body?.accountKey ?? "primary").trim();
    if (!accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) throw Object.assign(new Error("Invalid broker account selector."), { httpStatus: 400, code: "INVALID_ACCOUNT_KEY" });
    // Credential lookup follows brokerConfigRoutes.js.
    // Tenant users use their own user-scoped credentials. Platform admins use
    // platform-scoped credentials by default, or selected-tenant credentials
    // when a tenant is explicitly selected. Session storage remains separately
    // scoped by tenant, user, and account.
    const credentialScope = platformAdmin
      ? (requested
        ? { type: "tenant", id: tenantId }
        : { type: "platform", id: "platform" })
      : { type: "user", id: userId };
    return { tenantId, userId, accountKey, platformAdmin, brokers, credentialScope };
  } finally { db.close(); }
}
export function beginScopedBrokerLogin(scope, broker) {
  broker = validBroker(broker); const safeScope = { tenantId: String(scope.tenantId), userId: String(scope.userId), accountKey: String(scope.accountKey || "primary"), credentialScope: scope.credentialScope };
  const now = Date.now(), nonce = crypto.randomBytes(32).toString("base64url");
  const payload = b64url(JSON.stringify({ v: 1, broker, scope: safeScope, iat: now, nonce }));
  const state = `${payload}.${sign(payload)}`;
  const s = settingsScope(safeScope);
  setSettings(s, PENDING_GROUP, { [broker]: JSON.stringify({ state, createdAt: now, expiresAt: now + TTL_MS, scope: safeScope, broker }) }, { preserveBlank: false });
  return state;
}
export function requireScopedBrokerCallback(state, broker) {
  broker = validBroker(broker); const raw = String(state || ""); const parts = raw.split(".");
  if (parts.length !== 2) {
    console.warn("[SCOPED BROKER STATE] Rejected.", {
      broker, reason: "state_parts_invalid",
      statePresent: Boolean(raw), partCount: parts.length
    });
    throw Object.assign(new Error("Missing or invalid broker login state. Start login again from the authenticated AJ account."), { httpStatus: 400, code: "BROKER_CALLBACK_STATE_INVALID" });
  }
  const signatureValid = safeEqual(sign(parts[0]), parts[1]);
  if (!signatureValid) {
    console.warn("[SCOPED BROKER STATE] Rejected.", {
      broker, reason: "signature_mismatch", statePresent: Boolean(raw)
    });
    throw Object.assign(new Error("Missing or invalid broker login state. Start login again from the authenticated AJ account."), { httpStatus: 400, code: "BROKER_CALLBACK_STATE_INVALID" });
  }
  let payload; try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch { payload = null; }
  const now = Date.now();
  const issuedAt = Number(payload?.iat);
  let payloadReason = null;
  if (!payload) payloadReason = "payload_parse_failed";
  else if (payload.v !== 1) payloadReason = "payload_version_mismatch";
  else if (payload.broker !== broker) payloadReason = "broker_mismatch";
  else if (!payload.scope) payloadReason = "scope_missing";
  else if (!Number.isFinite(issuedAt)) payloadReason = "issued_at_invalid";
  else if (now - issuedAt > TTL_MS) payloadReason = "state_expired";
  else if (issuedAt > now + 30000) payloadReason = "issued_at_in_future";

  if (payloadReason) {
    console.warn("[SCOPED BROKER STATE] Rejected.", {
      broker, reason: payloadReason,
      payloadParsed: Boolean(payload),
      versionMatches: payload?.v === 1,
      brokerMatches: payload?.broker === broker,
      scopePresent: Boolean(payload?.scope),
      issuedAtValid: Number.isFinite(issuedAt),
      ageMs: Number.isFinite(issuedAt) ? now - issuedAt : null
    });
    throw Object.assign(new Error("Expired or mismatched broker login state."), { httpStatus: 400, code: "BROKER_CALLBACK_STATE_INVALID" });
  }
  const s = settingsScope(payload.scope); let pending = {}; try { pending = JSON.parse(getSettings(s, PENDING_GROUP)[broker] || "{}"); } catch { }
  if (!pending.state || !safeEqual(pending.state, raw) || pending.broker !== broker || pending.expiresAt < Date.now() || JSON.stringify(pending.scope) !== JSON.stringify(payload.scope)) throw Object.assign(new Error("No matching pending login attempt for this broker account. No session was saved."), { httpStatus: 400, code: "BROKER_CALLBACK_ATTEMPT_NOT_FOUND" });
  setSettings(s, PENDING_GROUP, { [broker]: "" }, { preserveBlank: false });
  return { scope: { ...payload.scope, credentialScope: payload.scope.credentialScope }, settingsScope: s, broker };
}
export function saveScopedBrokerSession(attempt, broker, session) {
  broker = validBroker(broker);
  if (!session || typeof session !== "object" || Array.isArray(session)) {
    throw new Error("A valid broker session is required.");
  }

  // OAuth callbacks pass a verified attempt object. Token managers may pass
  // the already-resolved tenant/user/account scope directly.
  let scope;
  let targetSettingsScope;
  if (attempt?.scope && attempt.broker === broker) {
    scope = attempt.scope;
    targetSettingsScope = attempt.settingsScope || settingsScope(scope);
  } else if (attempt?.tenantId && attempt?.userId) {
    scope = {
      tenantId: String(attempt.tenantId),
      userId: String(attempt.userId),
      accountKey: String(attempt.accountKey || "primary"),
      credentialScope: attempt.credentialScope
    };
    targetSettingsScope = settingsScope(scope);
  } else {
    throw new Error("Verified callback attempt or complete tenant/user/account scope is required.");
  }

  // settingsScope validates the required identity and account key. The
  // stored identity is always normalized to the same exact scope used by reads.
  settingsScope(scope);
  setSettings(targetSettingsScope, SESSION_GROUP_PREFIX + broker, {
    session_json: JSON.stringify({
      ...session,
      broker,
      scope: {
        tenantId: String(scope.tenantId),
        userId: String(scope.userId),
        accountKey: String(scope.accountKey || "primary")
      },
      savedAt: new Date().toISOString()
    })
  }, { preserveBlank: false });
}

export function clearScopedBrokerSession(scope, broker) {
  broker = validBroker(broker);
  if (!scope?.tenantId || !scope?.userId) {
    throw new Error("Authenticated tenant and user scope are required to clear a broker session.");
  }
  const normalized = {
    tenantId: String(scope.tenantId),
    userId: String(scope.userId),
    accountKey: String(scope.accountKey || "primary"),
    credentialScope: scope.credentialScope
  };
  const targetSettingsScope = settingsScope(normalized);
  deleteSettings(targetSettingsScope, SESSION_GROUP_PREFIX + broker, ["session_json"]);
  // Also invalidate a pending OAuth attempt for this same broker/account.
  setSettings(targetSettingsScope, PENDING_GROUP, { [broker]: "" }, { preserveBlank: false });
  return { success: true, broker };
}
export function getScopedBrokerSession(scope, broker) {
  broker = validBroker(broker); const raw = getSettings(settingsScope(scope), SESSION_GROUP_PREFIX + broker).session_json;
  if (!raw) return null; try { const session = JSON.parse(raw); if (session.broker !== broker || session.scope?.tenantId !== String(scope.tenantId) || session.scope?.userId !== String(scope.userId) || session.scope?.accountKey !== String(scope.accountKey || "primary")) return null; return session; } catch { return null; }
}

// the caller's own unexpired pending state (read-only).
export function peekPendingBrokerState(scope, broker) {
  broker = validBroker(broker);
  const safeScope = { tenantId: String(scope.tenantId), userId: String(scope.userId), accountKey: String(scope.accountKey || "primary"), credentialScope: scope.credentialScope };
  const s = settingsScope(safeScope);
  let pending = {}; try { pending = JSON.parse(getSettings(s, PENDING_GROUP)[broker] || "{}"); } catch { }
  if (!pending.state || pending.broker !== broker || !(pending.expiresAt > Date.now())) return "";
  return String(pending.state);
}
