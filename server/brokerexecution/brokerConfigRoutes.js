// File : server/brokerexecution/brokerConfigRoutes.js
// AJ_BROKER_CONFIG_TENANT_SCOPE_V2
// Credentials are stored per tenant. Platform admin's legacy global files remain
// isolated from tenant files. Secret values are never returned by this API.
import express from "express";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getSettings, setSettings, deleteSettings } from "../uiauth/sqliteUserSettings.js";

const router = express.Router();
const authDbFile = path.join(process.cwd(), "server", "uiauth", "data", "aj-auth.sqlite");
let authDb = null;

const brokerKeys = [
  "FYERS_APP_ID", "FYERS_SECRET_KEY", "FYERS_REDIRECT_URI", "FYERS_PIN",
  "INDSTOCKS_CLIENT_ID", "INDSTOCKS_MPIN", "INDSTOCKS_TOTP_SECRET",
  "ALICEBLUE_APPCODE", "ALICEBLUE_API_SECRET", "ALICEBLUE_REDIRECT_URI",
  "ZERODHA_API_KEY", "ZERODHA_API_SECRET", "ZERODHA_CALLBACK_URL",
  "DELTA_API_KEY", "DELTA_API_SECRET",
  "DHAN_CLIENT_ID", "DHAN_ACCESS_TOKEN", "DHAN_PIN", "DHAN_TOTP_SECRET",
];
const integrationKeys = [
  "GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY",
  
];
// AJ_TELEGRAM_USER_SCOPE_V1: Telegram is configured per individual user (never per tenant / app).
const telegramKeys = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
const allowedKeys = [...brokerKeys, ...integrationKeys, ...telegramKeys];

function authDatabase() {
  try {
    if (!authDb && fs.existsSync(authDbFile)) {
      authDb = new Database(authDbFile, { readonly: true, fileMustExist: true });
    }
    return authDb;
  } catch (error) {
    console.error("[CONFIG] Unable to open auth database for membership lookup:", String(error?.message || error));
    return null;
  }
}

function userFor(req) {
  return req.ajUser || req.user || {};
}

function userIdFor(user) { return String(user?.id ?? user?.userId ?? "").trim(); }

function membershipFor(user) {
  const supplied = user.tenantMembership || user.tenantMemberships?.[0];
  if (supplied) return supplied;
  const userId = userIdFor(user);
  if (!userId) return null;

  const database = authDatabase();
  if (!database) return null;
  try {
    return database.prepare(`
      SELECT m.tenant_id, m.role, m.status, t.name AS tenant_name
      FROM aj_tenant_memberships m
      JOIN aj_tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ?
        AND m.status = 'active'
        AND t.status = 'active'
      ORDER BY m.created_at ASC
      LIMIT 1
    `).get(userId) || null;
  } catch (error) {
    console.error("[CONFIG] Membership lookup failed:", String(error?.message || error));
    return null;
  }
}

function isPlatformAdmin(user) {
  const userId = userIdFor(user);
  // The platform role takes precedence over an optional tenant assignment.
  const database = authDatabase();
  if (database && userId) {
    try {
      const platform = database.prepare("SELECT role FROM aj_platform_roles WHERE user_id = ?").get(userId);
      if (platform && ["primary_admin", "secondary_admin"].includes(String(platform.role).toLowerCase())) return true;
    } catch {}
  }

  const membership = membershipFor(user) || {};
  const tenantRole = String(membership.role || user.tenantRole || "").toLowerCase();
  if (tenantRole === "tenant_admin" || tenantRole === "tenant_user") return false;

  return String(user.role || "").toLowerCase() === "admin";
}
function tenantIdFor(user) {
  const membership = membershipFor(user) || {};
  const raw = membership.tenantId ?? membership.tenant_id ?? user.tenantId ?? user.tenant_id ?? user.tenant?.id;
  return raw == null ? "" : String(raw).trim();
}
function isTenantAdmin(user) {
  const membership = membershipFor(user) || {};
  return String(membership.role || user.tenantRole || "").toLowerCase() === "tenant_admin";
}
function resolveScope(req, res) {
  const user = userFor(req);

  // Preserve platform administrator access to platform-wide and selected-tenant settings.
  if (isPlatformAdmin(user)) {
    const requestedTenant = String(req.query?.tenantId ?? req.body?.tenantId ?? "").trim();
    return requestedTenant
      ? { kind: "tenant", id: requestedTenant, platformActor: true, userId: userIdFor(user) }
      : { kind: "platform", id: "platform", platformActor: true, userId: userIdFor(user) };
  }

  const userId = userIdFor(user);
  const tenantId = tenantIdFor(user);
  const membership = membershipFor(user) || {};
  const role = String(membership.role || user.tenantRole || "").toLowerCase();

  if (!userId || !tenantId || !["tenant_admin", "tenant_user"].includes(role)) {
    res.status(403).json({
      success: false,
      error: "An authenticated user with active tenant membership is required."
    });
    return null;
  }

  // Broker credentials are user-specific. Integration settings remain tenant-scoped.
  return { kind: "user", id: userId, tenantId, tenantRole: role, platformActor: false, userId };
}

function dbScope(scope, group) {
  if (scope.kind === "user") {
    return group === "broker"
      ? { type: "user", id: scope.id }
      : { type: "tenant", id: scope.tenantId };
  }
  return { type: scope.kind, id: scope.id };
}
function telegramScope(scope) {
  const id = String(scope.userId || (scope.kind === "user" ? scope.id : "")).trim();
  if (!id) throw new Error("Authenticated user identity is missing; refusing unscoped Telegram settings.");
  return { type: "user", id };
}
function statusFor(values, key) {
  const saved = typeof values[key] === "string" && Boolean(values[key].trim());
  return { configured: saved, saved, source: saved ? "Saved in encrypted SQLite settings" : "Not configured for this account" };
}
function brokerForKey(key) {
  if (key.startsWith("FYERS_")) return "fyers";
  if (key.startsWith("INDSTOCKS_")) return "indstocks";
  if (key.startsWith("DHAN_")) return "dhan";
  if (key.startsWith("ALICEBLUE_")) return "aliceblue";
  if (key.startsWith("ZERODHA_")) return "zerodha";
  if (key.startsWith("DELTA_")) return "delta";
  return null;
}

function assignedBrokers(scope) {
  if (scope.kind !== "user") return null;
  const database = authDatabase();
  if (!database) throw new Error("Cannot verify broker assignments because the auth database is unavailable.");
  try {
    const row = database.prepare(
      "SELECT brokers_json FROM aj_tenant_access WHERE tenant_id = ? AND user_id = ?"
    ).get(scope.tenantId, scope.id);
    if (!row) return [];
    const brokers = JSON.parse(row.brokers_json);
    if (!Array.isArray(brokers)) return [];
    return brokers.map(value => String(value).toLowerCase());
  } catch (error) {
    console.error("[CONFIG] Broker assignment lookup failed:", String(error?.message || error));
    throw new Error("Cannot verify broker assignments.");
  }
}

function keyAccessError(scope, key, operation) {
  if (telegramKeys.includes(key)) return null;
  if (integrationKeys.includes(key)) {
    if (scope.kind === "user" && scope.tenantRole !== "tenant_admin") {
      return "Only a tenant administrator can " + operation + " tenant integration settings.";
    }
    return null;
  }

  if (scope.kind !== "user") return null;

  const broker = brokerForKey(key);
  const assigned = assignedBrokers(scope);
  if (!broker || !assigned.includes(broker)) {
    return "This broker is not assigned to your account: " + (broker || key) + ".";
  }
  return null;
}

function authorizeKeys(scope, keys, res, operation) {
  for (const key of keys) {
    const message = keyAccessError(scope, key, operation);
    if (message) {
      res.status(403).json({ success: false, error: message });
      return false;
    }
  }
  return true;
}

function makeResponseKeys(values, scope) {
  const keys = {};
  let assigned = null;
  if (scope.kind === "user") assigned = assignedBrokers(scope);

  for (const key of allowedKeys) {
    const broker = brokerForKey(key);
    if (scope.kind === "user" && broker && (!assigned || !assigned.includes(broker))) {
      keys[key] = {
        configured: false,
        saved: false,
        source: "Broker is not assigned to this account"
      };
    } else if (scope.kind === "user" && integrationKeys.includes(key) && scope.tenantRole !== "tenant_admin") {
      keys[key] = {
        configured: false,
        saved: false,
        source: "Tenant administrator access required"
      };
    } else {
      keys[key] = statusFor(values, key, scope);
    }
  }
  return keys;
}

function loadScopeValues(scope) {
  return {
    broker: getSettings(dbScope(scope, "broker"), "broker"),
    integration: getSettings(dbScope(scope, "integration"), "integration"),
    telegram: getSettings(telegramScope(scope), "telegram")
  };
}

function saveScopeValues(scope, old, incoming, deleting = []) {
  const brokerChanges = {}, integrationChanges = {}, telegramChanges = {};
  for (const [key, value] of Object.entries(incoming)) {
    (telegramKeys.includes(key) ? telegramChanges : integrationKeys.includes(key) ? integrationChanges : brokerChanges)[key] = value;
  }

  const brokerScope = dbScope(scope, "broker");
  const integrationScope = dbScope(scope, "integration");

  const broker = Object.keys(brokerChanges).length
    ? setSettings(brokerScope, "broker", brokerChanges) : old.broker;
  const integration = Object.keys(integrationChanges).length
    ? setSettings(integrationScope, "integration", integrationChanges) : old.integration;

  const brokerDeletes = deleting.filter(key => brokerKeys.includes(key));
  const integrationDeletes = deleting.filter(key => integrationKeys.includes(key));
  const telegramDeletes = deleting.filter(key => telegramKeys.includes(key));
  const telegramSaved = Object.keys(telegramChanges).length
    ? setSettings(telegramScope(scope), "telegram", telegramChanges) : old.telegram;
  const nextTelegram = telegramDeletes.length
    ? deleteSettings(telegramScope(scope), "telegram", telegramDeletes) : telegramSaved;

  const nextBroker = brokerDeletes.length
    ? deleteSettings(brokerScope, "broker", brokerDeletes) : broker;
  const nextIntegration = integrationDeletes.length
    ? deleteSettings(integrationScope, "integration", integrationDeletes) : integration;

  return {
    values: { broker: nextBroker, integration: nextIntegration, telegram: nextTelegram },
    backupCreated: false,
    savedFiles: ["server/uiauth/data/aj-auth.sqlite"]
  };
}

router.get("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  const scope = resolveScope(req, res);
  if (!scope) return;
  try {
    const values = loadScopeValues(scope);
    const combined = { ...values.broker, ...values.integration, ...values.telegram };
    return res.json({
      success: true,
      scope: scope.kind,
      storage: "sqlite-encrypted",
      envModified: false,
      assignedBrokers: scope.kind === "user" ? assignedBrokers(scope) : null,
      keys: makeResponseKeys(combined, scope),
    });
  } catch (error) {
    console.error("[CONFIG] Read failed:", String(error?.message || error));
    return res.status(500).json({ success: false, error: "Unable to read saved configuration. No file was changed." });
  }
});

router.put("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  const scope = resolveScope(req, res);
  if (!scope) return;
  const incoming = req.body?.values;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return res.status(400).json({ success: false, error: "Expected a values object." });
  const unknown = Object.keys(incoming).filter(key => !allowedKeys.includes(key));
  if (unknown.length) return res.status(400).json({ success: false, error: "Unsupported configuration fields: " + unknown.join(", ") });
  const changes = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (typeof value !== "string") return res.status(400).json({ success: false, error: "Configuration values must be text." });
    if (value.length > 10000) return res.status(400).json({ success: false, error: "A configuration value is too long." });
    if (value.trim()) changes[key] = value.trim();
  }
  if (!Object.keys(changes).length) return res.status(400).json({ success: false, error: "Enter at least one non-empty value. Blank fields preserve existing credentials." });
  if (!authorizeKeys(scope, Object.keys(changes), res, "save")) return;
  try {
    const old = loadScopeValues(scope);
    const result = saveScopeValues(scope, old, changes);
    const combined = { ...result.values.broker, ...result.values.integration, ...result.values.telegram };
    return res.json({ success: true, message: "Saved and verified.", savedFiles: result.savedFiles, backupCreated: result.backupCreated, envModified: false, restartRequired: false, keys: makeResponseKeys(combined, scope) });
  } catch (error) {
    console.error("[CONFIG] Save failed:", String(error?.message || error));
    // AJ_CONFIG_REASON: say WHY the save failed using a fixed phrase (never the raw error text).
    const failure = String(error?.message || error);
    const reason = /AJ_CONFIG_ENCRYPTION_KEY/.test(failure) ? "the server process has no valid AJ_CONFIG_ENCRYPTION_KEY"
      : /unable to authenticate data|unsupported state|unknown encrypted settings format/i.test(failure) ? "stored values cannot be decrypted with the server's AJ_CONFIG_ENCRYPTION_KEY"
      : /SQLITE_BUSY|database is locked/i.test(failure) ? "the database is locked by another process"
      : /readonly|read-only/i.test(failure) ? "the database is read-only for the server process"
      : /constraint/i.test(failure) ? "a database constraint rejected the value"
      : /cannot verify broker assignments/i.test(failure) ? "the server could not read your broker assignments"
      : "see the server console line starting [CONFIG] Save failed";
    return res.status(500).json({ success: false, reason, error: `Configuration save failed: ${reason}. Previous values were retained.` });
  }
});

router.delete("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  const scope = resolveScope(req, res);
  if (!scope) return;
  const requested = req.body?.keys;
  if (!Array.isArray(requested) || !requested.length || requested.some(key => typeof key !== "string" || !allowedKeys.includes(key))) {
    return res.status(400).json({ success: false, error: "Provide a non-empty keys array containing supported configuration fields." });
  }
  if (!authorizeKeys(scope, [...new Set(requested)], res, "clear")) return;
  try {
    const old = loadScopeValues(scope);
    const result = saveScopeValues(scope, old, {}, [...new Set(requested)]);
    const combined = { ...result.values.broker, ...result.values.integration, ...result.values.telegram };
    return res.json({ success: true, message: "Saved credentials cleared. Environment variables were not changed.", savedFiles: result.savedFiles, backupCreated: result.backupCreated, envModified: false, keys: makeResponseKeys(combined, scope) });
  } catch (error) {
    console.error("[CONFIG] Clear failed:", String(error?.message || error));
    return res.status(500).json({ success: false, error: "Unable to clear saved configuration. Previous database values were retained where the transaction rolled back." });
  }
});

export default router;

