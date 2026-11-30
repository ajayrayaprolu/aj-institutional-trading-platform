// File : server/uiauth/tenantModelMigration.js
/**
 * AJ Institutional tenant model — schema migration foundation.
 *
 * IMPORTANT:
 * - This module only creates the tenant schema and audit helper.
 * - It does NOT integrate tenant checks into existing Express routes.
 * - Do not treat installation of these tables as tenant isolation.
 * - Run only after backing up server/uiauth/data/aj-auth.sqlite.
 */
import crypto from "node:crypto";

const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);
const FEATURES = new Set(["algohome", "terminal", "strategies", "positions", "monitor", "broker-config", "messaging-config"]);
const TENANT_ROLES = new Set(["tenant_admin", "tenant_user"]);
const PLATFORM_ROLES = new Set(["primary_admin", "secondary_admin", "aiops_user"]);

export function migrateTenantSchema(db) {
  if (!db || typeof db.exec !== "function" || typeof db.prepare !== "function") {
    throw new TypeError("A better-sqlite3 database instance is required.");
  }

  db.pragma("foreign_keys = ON");
  const migrate = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS aj_tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active','suspended','archived')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        created_by TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS aj_notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES aj_users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0,1)),
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_aj_notifications_user_read_time
        ON aj_notifications(user_id, read, created_at);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_aj_tenants_active_name
        ON aj_tenants(name COLLATE NOCASE) WHERE status = 'active';

      CREATE TABLE IF NOT EXISTS aj_tenant_memberships (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES aj_tenants(id) ON DELETE RESTRICT,
        user_id TEXT NOT NULL REFERENCES aj_users(id) ON DELETE RESTRICT,
        role TEXT NOT NULL CHECK (role IN ('tenant_admin','tenant_user')),
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active','suspended','revoked')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        created_by TEXT,
        UNIQUE (tenant_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_aj_memberships_user_status
        ON aj_tenant_memberships(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_aj_memberships_tenant_status
        ON aj_tenant_memberships(tenant_id, status);

      CREATE TABLE IF NOT EXISTS aj_tenant_access (
        tenant_id TEXT NOT NULL REFERENCES aj_tenants(id) ON DELETE RESTRICT,
        user_id TEXT NOT NULL REFERENCES aj_users(id) ON DELETE RESTRICT,
        brokers_json TEXT NOT NULL DEFAULT '[]',
        features_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL,
        updated_by TEXT,
        PRIMARY KEY (tenant_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS aj_tenant_audit (
        id TEXT PRIMARY KEY,
        actor_user_id TEXT,
        tenant_id TEXT,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        occurred_at INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_aj_tenant_audit_tenant_time
        ON aj_tenant_audit(tenant_id, occurred_at);
      CREATE INDEX IF NOT EXISTS idx_aj_tenant_audit_actor_time
        ON aj_tenant_audit(actor_user_id, occurred_at);

      CREATE TABLE IF NOT EXISTS aj_platform_roles (
        user_id TEXT PRIMARY KEY REFERENCES aj_users(id) ON DELETE RESTRICT,
        role TEXT NOT NULL CHECK (role IN ('primary_admin','secondary_admin','aiops_user')),
        protected_primary INTEGER NOT NULL DEFAULT 0 CHECK (protected_primary IN (0,1)),
        updated_at INTEGER NOT NULL,
        updated_by TEXT
      );
    `);
    // AJ_AIOPS_ROLE_SCHEMA_V1: safely widen legacy platform-role CHECK constraint.
    const roleSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='aj_platform_roles'").get()?.sql || "";
    if (!roleSql.includes("aiops_user")) {
      db.exec(`
        CREATE TABLE aj_platform_roles_next (
          user_id TEXT PRIMARY KEY REFERENCES aj_users(id) ON DELETE RESTRICT,
          role TEXT NOT NULL CHECK (role IN ('primary_admin','secondary_admin','aiops_user')),
          protected_primary INTEGER NOT NULL DEFAULT 0 CHECK (protected_primary IN (0,1)),
          updated_at INTEGER NOT NULL,
          updated_by TEXT
        );
        INSERT INTO aj_platform_roles_next (user_id, role, protected_primary, updated_at, updated_by)
          SELECT user_id, role, protected_primary, updated_at, updated_by FROM aj_platform_roles;
        DROP TABLE aj_platform_roles;
        ALTER TABLE aj_platform_roles_next RENAME TO aj_platform_roles;
      `);
    }
  });
  migrate();
}

export function validateTenantRole(role) {
  return TENANT_ROLES.has(role);
}
export function validatePlatformRole(role) {
  return PLATFORM_ROLES.has(role);
}
export function validateBrokerList(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string" && BROKERS.has(v));
}
export function validateFeatureList(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string" && FEATURES.has(v));
}

/**
 * Safe audit metadata allowlist. Callers must never pass secrets/passwords/tokens.
 * This intentionally rejects arbitrary nested payloads.
 */
export function writeTenantAudit(db, event) {
  const allowedActions = new Set([
    "tenant.create", "tenant.update", "tenant.suspend", "tenant.archive",
    "membership.create", "membership.update", "membership.revoke",
    "access.update", "platform_role.update"
  ]);
  if (!event || !allowedActions.has(event.action)) throw new Error("Unsupported audit action.");
  const safe = {};
  for (const key of ["changedFields", "reason", "requestId"]) {
    const v = event.metadata?.[key];
    if (typeof v === "string" && v.length <= 200) safe[key] = v;
    else if (Array.isArray(v) && v.length <= 20 && v.every(x => typeof x === "string" && x.length <= 64)) safe[key] = v;
  }
  db.prepare(`
    INSERT INTO aj_tenant_audit
      (id, actor_user_id, tenant_id, action, target_type, target_id, occurred_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    event.actorUserId ?? null,
    event.tenantId ?? null,
    event.action,
    String(event.targetType || "unknown").slice(0, 80),
    event.targetId == null ? null : String(event.targetId).slice(0, 128),
    Date.now(),
    JSON.stringify(safe)
  );
}

/**
 * Authorization design contract for integration in authRoutes.js:
 * 1) Resolve the authenticated user from the existing server-side session.
 * 2) Resolve platform role from aj_platform_roles, not from client input.
 * 3) Resolve tenant membership from aj_tenant_memberships using the requested
 *    tenant ID AND user ID; reject absent/suspended membership.
 * 4) For tenant_admin, enforce tenant equality for every target record.
 * 5) Resolve broker/feature policy server-side and deny if not assigned.
 * 6) Do not trust req.body.tenantId or query tenantId without membership lookup.
 *
 * The existing authRoutes.js and server/index.js must be modified and tested
 * before this module provides any runtime protection.
 */
