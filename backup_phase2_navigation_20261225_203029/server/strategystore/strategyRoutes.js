//=================================================================================
// File : server/strategystore/strategyRoutes.js
// AjAlgoHomes Strategy Store: SQLite persistence with user + tenant + broker isolation.
//==================================================================================
import express from "express";
import path from "node:path";
import fs from "node:fs";
import Database from "better-sqlite3";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const router = express.Router();
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "strategy-store.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS strategies (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tenant_scope TEXT NOT NULL,
    broker TEXT NOT NULL,
    name TEXT NOT NULL,
    underlying TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    definition_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, tenant_scope, broker, id)
  );
  CREATE INDEX IF NOT EXISTS idx_strategies_scope_updated
    ON strategies(user_id, tenant_scope, broker, updated_at DESC);
`);

const VALID_BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "yahoo", "dhan"]);
const MAX_STRATEGIES_PER_SCOPE = 500;
const MAX_BODY_BYTES = 256 * 1024;
const authDbPath = path.resolve(here, "../uiauth/data/aj-auth.sqlite");
let authDb;
function getAuthDb() {
  if (!fs.existsSync(authDbPath)) throw new Error("AjAlgoHomes Authentication database is unavailable.");
  if (!authDb) authDb = new Database(authDbPath, { readonly: true, fileMustExist: true });
  return authDb;
}
function principal(req) {
  const userId = String(req.ajUser?.id ?? req.ajUser?.sub ?? "").trim();
  if (!userId) return null;
  // Resolve tenant membership from the server-owned auth database, never from request JSON.
  let tenantScope = `private:${userId}`;
  try {
    const membership = getAuthDb().prepare(`
      SELECT m.tenant_id
      FROM aj_tenant_memberships m
      JOIN aj_tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ? AND m.status = 'active' AND t.status = 'active'
      ORDER BY m.created_at ASC LIMIT 1
    `).get(userId);
    if (membership?.tenant_id) tenantScope = `tenant:${String(membership.tenant_id)}`;
  } catch (error) {
    // If tenant tables are unavailable, fail closed rather than accidentally share data.
    throw new Error(`Could not resolve strategy tenant scope: ${error.message}`);
  }
  // User ID remains part of every query even inside a tenant, so tenant members do not share strategies.
  return { userId, tenantScope };
}
function selectedBroker(req, body = false) {
  const raw = body ? req.body?.broker : (req.query?.broker ?? req.get("x-ajalgohomes-broker"));
  const broker = String(raw ?? "").trim().toLowerCase();
  return VALID_BROKERS.has(broker) ? broker : "";
}
function validateStrategy(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "A strategy object is required.";
  if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) return "name must be a non-empty string up to 120 characters.";
  if (typeof body.underlying !== "string" || !body.underlying.trim() || body.underlying.length > 80) return "underlying is required.";
  if (typeof body.timeframe !== "string" || !body.timeframe.trim() || body.timeframe.length > 120) return "timeframe must be a non-empty string up to 120 characters.";
  if (!Array.isArray(body.rules) || body.rules.length > 100) return "rules must be an array with at most 100 entries.";
  if (!Array.isArray(body.legs) || body.legs.length > 50) return "legs must be an array with at most 50 entries.";
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_BODY_BYTES) return "Strategy definition exceeds the 256 KB limit.";
  return null;
}
function sendError(res, status, error, code) {
  return res.status(status).json({ success: false, error, ...(code ? { code } : {}) });
}
router.use((req, res, next) => {
  try {
    const scope = principal(req);
    if (!scope) return sendError(res, 401, "Sign in to use server-side strategy persistence.", "AUTHENTICATION_REQUIRED");
    req.strategyScope = scope;
    next();
  } catch (error) {
    console.error("[STRATEGY STORE] scope resolution failed:", error.message);
    return sendError(res, 503, "Could not resolve account/tenant scope for strategy storage.", "STRATEGY_SCOPE_UNAVAILABLE");
  }
});

router.get("/", (req, res) => {
  const broker = selectedBroker(req);
  if (!broker) return sendError(res, 400, "A valid broker query parameter is required.", "BROKER_REQUIRED");
  try {
    const { userId, tenantScope } = req.strategyScope;
    const rows = db.prepare(`
      SELECT definition_json FROM strategies
      WHERE user_id = ? AND tenant_scope = ? AND broker = ?
      ORDER BY updated_at DESC
    `).all(userId, tenantScope, broker);
    const strategies = rows.map(row => JSON.parse(row.definition_json));
    return res.json({ success: true, broker, strategies });
  } catch (error) {
    console.error("[STRATEGY STORE] list failed:", error.message);
    return sendError(res, 500, "Could not read saved strategies.", "STRATEGY_LIST_FAILED");
  }
});

router.post("/", (req, res) => {
  const broker = selectedBroker(req, true);
  if (!broker) return sendError(res, 400, "A valid broker must be selected before saving this strategy.", "BROKER_REQUIRED");
  const issue = validateStrategy(req.body);
  if (issue) return sendError(res, 400, issue, "INVALID_STRATEGY");
  try {
    const { userId, tenantScope } = req.strategyScope;
    const id = typeof req.body.id === "string" && req.body.id.trim() ? req.body.id.trim().slice(0, 120) : crypto.randomUUID();
    const existing = db.prepare(`SELECT 1 FROM strategies WHERE user_id=? AND tenant_scope=? AND broker=? AND id=?`).get(userId, tenantScope, broker, id);
    if (!existing) {
      const count = db.prepare(`SELECT COUNT(*) AS n FROM strategies WHERE user_id=? AND tenant_scope=? AND broker=?`).get(userId, tenantScope, broker).n;
      if (count >= MAX_STRATEGIES_PER_SCOPE) return sendError(res, 413, `Maximum ${MAX_STRATEGIES_PER_SCOPE} strategies reached for this broker.`, "STRATEGY_LIMIT_REACHED");
    }
    const now = new Date().toISOString();
    const strategy = { ...req.body, id, broker, updatedAt: now };
    db.prepare(`
      INSERT INTO strategies (id,user_id,tenant_scope,broker,name,underlying,timeframe,definition_json,created_at,updated_at)
      VALUES (@id,@userId,@tenantScope,@broker,@name,@underlying,@timeframe,@definitionJson,@createdAt,@updatedAt)
      ON CONFLICT(user_id,tenant_scope,broker,id) DO UPDATE SET
        name=excluded.name, underlying=excluded.underlying, timeframe=excluded.timeframe,
        definition_json=excluded.definition_json, updated_at=excluded.updated_at
    `).run({ id, userId, tenantScope, broker, name: strategy.name.trim(), underlying: strategy.underlying.trim(), timeframe: strategy.timeframe, definitionJson: JSON.stringify(strategy), createdAt: existing ? now : now, updatedAt: now });
    return res.json({ success: true, broker, strategy });
  } catch (error) {
    console.error("[STRATEGY STORE] save failed:", error.message);
    return sendError(res, 500, "Could not persist the strategy.", "STRATEGY_SAVE_FAILED");
  }
});

router.delete("/:id", (req, res) => {
  const broker = selectedBroker(req);
  if (!broker) return sendError(res, 400, "A valid broker query parameter is required.", "BROKER_REQUIRED");
  try {
    const { userId, tenantScope } = req.strategyScope;
    const result = db.prepare(`DELETE FROM strategies WHERE user_id=? AND tenant_scope=? AND broker=? AND id=?`).run(userId, tenantScope, broker, String(req.params.id));
    if (!result.changes) return sendError(res, 404, "Strategy not found in this user/broker scope.", "STRATEGY_NOT_FOUND");
    return res.json({ success: true, id: req.params.id, broker });
  } catch (error) {
    console.error("[STRATEGY STORE] delete failed:", error.message);
    return sendError(res, 500, "Could not delete the strategy.", "STRATEGY_DELETE_FAILED");
  }
});

export default router;
