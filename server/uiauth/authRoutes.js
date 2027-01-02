//===================================
// File : server/uiauth/authRoutes.js
//===================================
import express from "express";
import dotenv from "dotenv";
dotenv.config();
import { migrateTenantSchema, writeTenantAudit } from "./tenantModelMigration.js";
import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BROKER_REGISTRY,
  VALID_BROKERS,
  normalizeBrokerId
} from "./brokerRegistry.js";

const router = express.Router();
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, "aj-auth.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS aj_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS aj_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES aj_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_aj_sessions_expiry
    ON aj_sessions(expires_at);
`);

const userColumns = db.prepare("PRAGMA table_info(aj_users)").all();
if (!userColumns.some((column) => column.name === "role")) {
  db.exec("ALTER TABLE aj_users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
}
if (!userColumns.some((column) => column.name === "full_name")) {
  db.exec("ALTER TABLE aj_users ADD COLUMN full_name TEXT");
}
// no implicit administrator promotion.
db.exec(`
  CREATE TABLE IF NOT EXISTS aj_user_access (
    user_id TEXT PRIMARY KEY REFERENCES aj_users(id) ON DELETE CASCADE,
    brokers_json TEXT NOT NULL DEFAULT '[]',
    features_json TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL
  );
`);

function getUserAccess(user) {
  if (!user) return { brokers: [], features: [] };
  if (isPlatformAdmin(user.id)) {
    return {
      brokers: [...VALID_BROKERS],
      features: [...VALID_FEATURES]
    };
  }

  // Tenant users receive only the access policy for their server-resolved active membership.
  const membership = activeTenantMembership(user.id);
  if (!membership) return { brokers: [], features: [] };
  const row = db.prepare(
    "SELECT brokers_json, features_json FROM aj_tenant_access WHERE tenant_id = ? AND user_id = ?"
  ).get(membership.tenant_id, user.id);
  if (!row) return { brokers: [], features: [] };
  try {
    return {
      brokers: JSON.parse(row.brokers_json),
      features: JSON.parse(row.features_json)
    };
  } catch {
    return { brokers: [], features: [] };
  }
}

function requireAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  if (!isPlatformAdmin(user.id)) return jsonError(res, 403, "Administrator access required.");
  req.ajUser = user;
  next();
}

function activeTenantMembership(userId) {
  return db.prepare(`
    SELECT m.id AS membership_id, m.tenant_id, m.role, m.status,
           t.name AS tenant_name, t.status AS tenant_status
    FROM aj_tenant_memberships m
    JOIN aj_tenants t ON t.id = m.tenant_id
    WHERE m.user_id = ?
      AND m.status = 'active'
      AND t.status = 'active'
    ORDER BY m.created_at ASC
    LIMIT 1
  `).get(userId) || null;
}

function tenantAdmin(req) {
  if (!req.ajUser || isPlatformAdmin(req.ajUser.id)) return null;
  const membership = activeTenantMembership(req.ajUser.id);
  return membership && membership.role === "tenant_admin" ? membership : null;
}

function requireTenantOrPlatformAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  req.ajUser = user;

  if (isPlatformAdmin(user.id)) return next();
  if (isAIOpsUser(user.id)) { req.ajOps = true; return next(); }

  const membership = activeTenantMembership(user.id);
  if (!membership || membership.role !== "tenant_admin") {
    return jsonError(res, 403, "Tenant administrator access required.");
  }
  req.ajTenant = membership;
  next();
}

function assertTargetInTenant(userId, tenantId) {
  return Boolean(db.prepare(`
    SELECT 1 FROM aj_tenant_memberships
    WHERE user_id = ? AND tenant_id = ?
      AND status = 'active' AND role = 'tenant_user'
  `).get(userId, tenantId));
}

function saveMembership(userId, tenantId, membershipRole, actorId, brokers, features) {
  const now = Date.now();
  const membershipId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO aj_tenant_memberships
      (id, tenant_id, user_id, role, status, created_at, updated_at, created_by)
    VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
    ON CONFLICT(tenant_id, user_id) DO UPDATE SET
      role = excluded.role,
      status = 'active',
      updated_at = excluded.updated_at,
      created_by = excluded.created_by
  `).run(membershipId, tenantId, userId, membershipRole, now, now, actorId);

  db.prepare(`
    INSERT INTO aj_tenant_access
      (tenant_id, user_id, brokers_json, features_json, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, user_id) DO UPDATE SET
      brokers_json = excluded.brokers_json,
      features_json = excluded.features_json,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by
  `).run(tenantId, userId, JSON.stringify(brokers), JSON.stringify(features), now, actorId);

  writeTenantAudit(db, {
    actorUserId: actorId,
    tenantId,
    action: "membership.create",
    targetType: "user",
    targetId: userId,
    metadata: { changedFields: ["role", "status", "brokers", "features"] }
  });
}

const VALID_FEATURES = new Set([
  "algohome", "terminal", "strategies", "positions", "monitor", "broker-config", "messaging-config"
]);

function normalizeAccessList(input, allowed) {
  if (!Array.isArray(input)) return null;
  const values = [...new Set(input.map(v => String(v).toLowerCase()))];
  return values.every(v => allowed.has(v)) ? values : null;
}

function getTenantPolicyDefaults(tenantId) {
  const row = db.prepare(`
    SELECT brokers_json, features_json
    FROM aj_tenant_policy
    WHERE tenant_id = ?
  `).get(tenantId);

  if (!row) {
    return {
      brokers: [...VALID_BROKERS],
      features: [...VALID_FEATURES]
    };
  }

  let savedBrokers;
  let savedFeatures;

  try {
    savedBrokers = JSON.parse(row.brokers_json);
    savedFeatures = JSON.parse(row.features_json);
  } catch {
    throw new Error("Saved tenant access policy contains invalid JSON.");
  }

  const brokers = normalizeAccessList(savedBrokers, VALID_BROKERS);
  const features = normalizeAccessList(savedFeatures, VALID_FEATURES);

  if (!brokers?.length || !features?.length) {
    throw new Error("Saved tenant access policy is invalid.");
  }

  return { brokers, features };
}

const SESSION_COOKIE = "aj_session";
const SESSION_MS = 8 * 60 * 60 * 1000;
const production = process.env.NODE_ENV === "production";
const attempts = new Map();
const websocketTickets = new Map();
function jsonError(res, status, message) {
  return res.status(status).json({ success: false, message });
}

function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

function hashToken(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function passwordHash(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 8 &&
    password.length <= 1024;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_MS
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/"
  });
}

function getCookie(req, name) {
  const raw = String(req.headers.cookie ?? "");
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

function currentUser(req) {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token || token.length > 256) return null;

  const now = Date.now();
  db.prepare("DELETE FROM aj_sessions WHERE expires_at <= ?").run(now);

  const row = db.prepare(`
    SELECT u.id, u.email, u.role, u.full_name
    FROM aj_sessions s
    JOIN aj_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0
  `).get(hashToken(token), now);

  return row || null;
}

function isAllowedBrowserOrigin(origin, requestHost) {
  if (!origin) return true;

  try {
    const actual = new URL(origin);
    if (actual.protocol !== "https:" || actual.username || actual.password) return false;

    // The deployment installer sets this to the exact customer-facing HTTPS origin.
    // Support multiple origins separated by commas (e.g., "https://domainname.in,https://localhost:5174")
    const configuredValue = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();
    if (configuredValue) {
      const configuredOrigins = configuredValue.split(',').map(o => o.trim()).filter(Boolean);
      for (const configuredOrigin of configuredOrigins) {
        const configured = new URL(configuredOrigin);
        if (configured.protocol !== "https:" || configured.username || configured.password) continue;
        if (actual.origin === configured.origin) return true;
      }
    }

    // Also permit a direct same-host HTTPS deployment when no public origin is configured.
    const host = String(requestHost || "").trim().toLowerCase();
    return Boolean(host && actual.host.toLowerCase() === host);
  } catch {
    return false;
  }
}

function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (!isAllowedBrowserOrigin(origin, req.get("host"))) {
    return jsonError(res, 403, "Request origin rejected.");
  }
  return next();
}
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function readFirstRunBootstrap() {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dataDir, "first-run-bootstrap.json"), "utf8"));
    if (!value || typeof value.email !== "string" || typeof value.tokenHash !== "string") return null;
    return { email: normalizeEmail(value.email), tokenHash: value.tokenHash };
  } catch { return null; }
}
function validFirstRunToken(token) {
  const cfg = readFirstRunBootstrap();
  if (!cfg || typeof token !== "string" || !token) return false;
  const supplied = crypto.createHash("sha256").update(token).digest();
  const expected = Buffer.from(cfg.tokenHash, "hex");
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}
// Deployment compatibility marker for the first-run account bootstrap flow.
// AJ_FIRST_RUN_TOKEN_V1
router.get("/status", (req, res) => {
  const count = db.prepare("SELECT COUNT(*) AS count FROM aj_users").get().count;
  const cfg = count === 0 ? readFirstRunBootstrap() : null;
  const authorized = Boolean(cfg && validFirstRunToken(String(req.query?.setup || "")));
  res.set("Cache-Control", "no-store");
  res.json({
    success: true, registrationRequired: count === 0, bootstrapRequired: count === 0,
    firstRun: authorized, configuredEmail: authorized ? cfg.email : null
  });
});

function createSessionForUser(user, res) {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare(`
    INSERT INTO aj_sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), user.id, now + SESSION_MS, now);
  setSessionCookie(res, token);
  return { id: user.id, email: user.email, role: user.role, full_name: user.full_name || null };
}

function validateRegistration(email, password, confirmPassword) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return "Enter a valid email address.";
  }
  if (!validPassword(password)) {
    return "Use a password of at least 8 characters.";
  }
  if (password !== confirmPassword) {
    return "Passwords do not match.";
  }
  return null;
}

router.post("/register-request", requireSameOrigin, (req, res) => {
  const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim() : "";
  const companyName = typeof req.body?.companyName === "string" ? req.body.companyName.trim() : "";
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const confirmPassword = req.body?.confirmPassword;
  
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return jsonError(res, 400, "Enter a valid email address.");
  }
  
  if (typeof password !== "string" || password.length < 6 || password.length > 1024) {
    return jsonError(res, 400, "Use a password of at least 6 characters.");
  }
  
  if (password !== confirmPassword) {
    return jsonError(res, 400, "Passwords do not match.");
  }
  
  if (!fullName || fullName.length > 100 || /[\u0000-\u001F\u007F]/.test(fullName)) {
    return jsonError(res, 400, "Enter a valid full name (100 characters or fewer).");
  }
  if (companyName.length > 100 || /[\u0000-\u001F\u007F]/.test(companyName)) {
    return jsonError(res, 400, "Company name must be 100 characters or fewer.");
  }
  const brokers = normalizeAccessList(req.body?.selectedBrokers, VALID_BROKERS);
  if (!brokers || brokers.length === 0) return jsonError(res, 400, "Select at least one valid broker.");
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  try {
    db.prepare(`
      INSERT INTO aj_registration_requests
        (id, full_name, email, company_name, requested_brokers_json,
         password_salt, password_hash, status, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', ?
      WHERE NOT EXISTS (SELECT 1 FROM aj_users WHERE email = ? COLLATE NOCASE)
        AND NOT EXISTS (
          SELECT 1 FROM aj_registration_requests
          WHERE email = ? COLLATE NOCASE AND status = 'pending'
        )
    `).run(id, fullName, email, companyName || null, JSON.stringify(brokers),
      salt, passwordHash(password, salt), now, email, email);
    const saved = db.prepare("SELECT id FROM aj_registration_requests WHERE id = ?").get(id);
    if (!saved) return jsonError(res, 409, "An account or pending registration already exists for this email.");

    // Notify relevant admins about the new registration request
    const requestData = { id, fullName, email, companyName, requestedBrokers: brokers, createdAt: now };
    void notifyAdminsOfNewRegistration(requestData);

    return res.status(201).json({ success: true, pending: true, message: "Registration request submitted for administrator review." });
  } catch (error) {
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) {
      return jsonError(res, 409, "An account or pending registration already exists for this email.");
    }
    console.error("[AJ REGISTRATION REQUEST]", error?.message);
    return jsonError(res, 500, "Unable to submit registration request.");
  }
});

function registrationRequestVisibleToTenant(request, tenant) {
  if (!request.company_name) return false;
  const normalize = value => String(value || "").trim().toLocaleLowerCase();
  const normalizeClean = value => normalize(value).replace(/[^a-z0-9]/g, '');

  const companyNorm = normalize(request.company_name);
  const companyClean = normalizeClean(request.company_name);
  const tenantNorm = normalize(tenant.name);
  const tenantClean = normalizeClean(tenant.name);

  // Try exact match first
  if (companyNorm === tenantNorm) return true;

  // Try partial match (remove non-alphanumeric chars)
  // e.g., "nvidia.in" matches "NVIDIA-Inc" -> both become "nvidiainc"
  if (companyClean === tenantClean) return true;

  // Try fuzzy match: check if company name is contained in tenant name or vice versa
  if (tenantClean.includes(companyClean) || companyClean.includes(tenantClean)) return true;

  return false;
}

function findMatchingTenant(companyName) {
  if (!companyName) return null;
  const normalize = value => String(value || "").trim().toLocaleLowerCase();
  const normalizeClean = value => normalize(value).replace(/[^a-z0-9]/g, '');
  const companyNorm = normalize(companyName);
  const companyClean = normalizeClean(companyName);
  const tenants = db.prepare("SELECT id, name FROM aj_tenants WHERE status = 'active'").all();

  // Try exact match first (case-insensitive)
  for (const tenant of tenants) {
    if (normalize(tenant.name) === companyNorm) {
      return tenant;
    }
  }

  // Try partial match (remove non-alphanumeric chars)
  // e.g., "nvidia.in" matches "NVIDIA-Inc" -> both become "nvidiainc"
  for (const tenant of tenants) {
    if (normalizeClean(tenant.name) === companyClean) {
      return tenant;
    }
  }

  // Try fuzzy match: check if company name is contained in tenant name or vice versa
  for (const tenant of tenants) {
    const tenantClean = normalizeClean(tenant.name);
    if (tenantClean.includes(companyClean) || companyClean.includes(tenantClean)) {
      return tenant;
    }
  }

  return null;
}

async function notifyAdminsOfNewRegistration(request) {
  try {
    const now = Date.now();
    const tenant = findMatchingTenant(request.companyName);
    const notifyUserIds = new Set();

    if (tenant) {
      // Company matches existing tenant - notify tenant admins, superadmins, and aiops users
      const tenantAdmins = db.prepare(`
        SELECT user_id FROM aj_tenant_memberships
        WHERE tenant_id = ? AND role = 'tenant_admin' AND status = 'active'
      `).all(tenant.id);
      for (const m of tenantAdmins) notifyUserIds.add(m.user_id);
    } else {
      // No matching tenant - notify superadmins and aiops users
      const platformAdmins = db.prepare(`
        SELECT user_id FROM aj_platform_roles WHERE role IN ('primary_admin', 'secondary_admin')
      `).all();
      for (const p of platformAdmins) notifyUserIds.add(p.user_id);
    }

    // Always notify AIOps users
    const aiopsUsers = db.prepare(`
      SELECT user_id FROM aj_platform_roles WHERE role = 'aiops_user'
    `).all();
    for (const a of aiopsUsers) notifyUserIds.add(a.user_id);

    // Create notifications for each admin
    const insertNotification = db.prepare(`
      INSERT INTO aj_notifications (id, user_id, type, title, message, data_json, read, created_at)
      VALUES (?, ?, 'registration_request', ?, ?, ?, 0, ?)
    `);

    for (const userId of notifyUserIds) {
      const notificationId = crypto.randomUUID();
      const title = tenant
        ? `New registration request for ${tenant.name}`
        : "New registration request (no tenant match)";
      const message = `${request.fullName} (${request.email}) requested access via ${request.companyName || "no company"}.`;
      const data = JSON.stringify({ requestId: request.id, companyName: request.companyName, tenantId: tenant?.id || null });
      insertNotification.run(notificationId, userId, title, message, data, now);
    }
  } catch (error) {
    console.error("[AJ NOTIFICATION] Failed to notify admins of new registration:", error?.message);
  }
}

function notifyAdminsOfReviewAction(requestId, action, actorId, tenantId, requestEmail) {
  try {
    const now = Date.now();
    const notifyUserIds = new Set();

    // Notify tenant admins of the same tenant
    if (tenantId) {
      const tenantAdmins = db.prepare(`
        SELECT user_id FROM aj_tenant_memberships
        WHERE tenant_id = ? AND role = 'tenant_admin' AND status = 'active' AND user_id <> ?
      `).all(tenantId, actorId);
      for (const m of tenantAdmins) notifyUserIds.add(m.user_id);
    }

    // Notify superadmins and aiops users
    const platformAdmins = db.prepare(`
      SELECT user_id FROM aj_platform_roles WHERE role IN ('primary_admin', 'secondary_admin', 'aiops_user') AND user_id <> ?
    `).all(actorId);
    for (const p of platformAdmins) notifyUserIds.add(p.user_id);

    const insertNotification = db.prepare(`
      INSERT INTO aj_notifications (id, user_id, type, title, message, data_json, read, created_at)
      VALUES (?, ?, 'registration_review', ?, ?, ?, 0, ?)
    `);

    const actionText = action === "approve" ? "approved" : "rejected";
    for (const userId of notifyUserIds) {
      const notificationId = crypto.randomUUID();
      const title = `Registration request ${actionText}`;
      const message = `Request for ${requestEmail} was ${actionText} by another admin.`;
      const data = JSON.stringify({ requestId, action, tenantId });
      insertNotification.run(notificationId, userId, title, message, data, now);
    }
  } catch (error) {
    console.error("[AJ NOTIFICATION] Failed to notify admins of review action:", error?.message);
  }
}

router.get("/registration-requests", (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  if (!platformAdmin && !isAIOpsUser(actor.id)) {
    const membership = activeTenantMembership(actor.id);
    if (!membership || membership.role !== "tenant_admin") {
      return jsonError(res, 403, "Tenant administrator access required.");
    }
    req.ajTenant = membership;
  }
  if (isAIOpsUser(actor.id)) return jsonError(res, 403, "AIOps accounts cannot review registration requests.");

  const rows = db.prepare(`
    SELECT id, full_name, email, company_name, requested_brokers_json, status, created_at
    FROM aj_registration_requests
    WHERE status = 'pending'
    ORDER BY created_at ASC
  `).all();

  let requests = rows;
  let tenants = [];
  if (platformAdmin) {
    tenants = db.prepare("SELECT id, name FROM aj_tenants WHERE status = 'active' ORDER BY name COLLATE NOCASE").all();
  } else {
    const tenant = db.prepare("SELECT id, name FROM aj_tenants WHERE id = ? AND status = 'active'").get(req.ajTenant.tenant_id);
    requests = tenant ? rows.filter(row => registrationRequestVisibleToTenant(row, tenant)) : [];
    tenants = tenant ? [{ id: tenant.id, name: tenant.name }] : [];
  }

  return res.json({
    success: true,
    requests: requests.map(row => ({
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      companyName: row.company_name,
      requestedBrokers: JSON.parse(row.requested_brokers_json),
      createdAt: row.created_at
    })),
    tenants,
    platformAdmin
  });
});

router.post("/registration-requests/:id/reject", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = platformAdmin ? null : activeTenantMembership(actor.id);
  if (!platformAdmin && (!membership || membership.role !== "tenant_admin")) {
    return jsonError(res, 403, "Tenant administrator access required.");
  }
  if (isAIOpsUser(actor.id)) return jsonError(res, 403, "AIOps accounts cannot review registration requests.");
  const request = db.prepare("SELECT * FROM aj_registration_requests WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!request) return jsonError(res, 404, "Pending registration request not found.");
  let tenantId = null;
  if (!platformAdmin) {
    const tenant = db.prepare("SELECT id, name FROM aj_tenants WHERE id = ? AND status = 'active'").get(membership.tenant_id);
    if (!tenant || !registrationRequestVisibleToTenant(request, tenant)) return jsonError(res, 403, "This request is outside your tenant scope.");
    tenantId = tenant.id;
  }
  const result = db.prepare(`
    UPDATE aj_registration_requests
    SET status = 'rejected', reviewed_at = ?, reviewed_by = ?, assigned_tenant_id = ?, password_salt = '', password_hash = ''
    WHERE id = ? AND status = 'pending'
  `).run(Date.now(), actor.id, tenantId, request.id);
  if (result.changes !== 1) return jsonError(res, 409, "This request has already been reviewed.");

  // Notify other admins that this request was reviewed
  void notifyAdminsOfReviewAction(request.id, "reject", actor.id, tenantId, request.email);

  return res.json({ success: true });
});

router.post("/registration-requests/:id/approve", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = platformAdmin ? null : activeTenantMembership(actor.id);
  if (!platformAdmin && (!membership || membership.role !== "tenant_admin")) {
    return jsonError(res, 403, "Tenant administrator access required.");
  }
  if (isAIOpsUser(actor.id)) return jsonError(res, 403, "AIOps accounts cannot approve registration requests.");

  const request = db.prepare("SELECT * FROM aj_registration_requests WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!request) return jsonError(res, 404, "Pending registration request not found.");

  const tenantId = platformAdmin ? String(req.body?.tenantId || "").trim() : String(membership.tenant_id);
  if (!tenantId) return jsonError(res, 400, "Select an active tenant.");
  const tenant = db.prepare("SELECT id, name FROM aj_tenants WHERE id = ? AND status = 'active'").get(tenantId);
  if (!tenant) return jsonError(res, 400, "Select a valid active tenant.");
  if (!platformAdmin && !registrationRequestVisibleToTenant(request, tenant)) {
    return jsonError(res, 403, "This request is outside your tenant scope.");
  }

  const membershipRole = String(req.body?.membershipRole || "tenant_user");
  if (!["tenant_user", "tenant_admin"].includes(membershipRole)) return jsonError(res, 400, "Unsupported tenant membership role.");
  
  let tenantDefaults = null;

  if (
    !Object.prototype.hasOwnProperty.call(req.body ?? {}, "brokers") ||
    !Object.prototype.hasOwnProperty.call(req.body ?? {}, "features")
  ) {
    try {
      tenantDefaults = getTenantPolicyDefaults(tenantId);
    } catch (error) {
      console.error("[AJ TENANT POLICY DEFAULTS]", error?.message);
      return jsonError(res, 500, "Unable to load tenant default permissions.");
    }
  }

  const brokersInput = Object.prototype.hasOwnProperty.call(req.body ?? {}, "brokers")
    ? req.body.brokers
    : tenantDefaults?.brokers;

  const featuresInput = Object.prototype.hasOwnProperty.call(req.body ?? {}, "features")
    ? req.body.features
    : tenantDefaults?.features;

  const brokers = normalizeAccessList(brokersInput, VALID_BROKERS);
  const features = normalizeAccessList(featuresInput, VALID_FEATURES);

  if (!brokers?.length || !features?.length) {
    return jsonError(res, 400, "Select at least one valid broker and one feature.");
  }

  const userId = crypto.randomUUID();
  const now = Date.now();
  try {
    db.transaction(() => {
      const claimed = db.prepare(`
        UPDATE aj_registration_requests
        SET status = 'approved', reviewed_at = ?, reviewed_by = ?,
            assigned_tenant_id = ?, created_user_id = ?, password_salt = '', password_hash = ''
        WHERE id = ? AND status = 'pending'
      `).run(now, actor.id, tenantId, userId, request.id);
      if (claimed.changes !== 1) {
        const error = new Error("This request has already been reviewed.");
        error.code = "REQUEST_ALREADY_REVIEWED";
        throw error;
      }
      db.prepare(`
        INSERT INTO aj_users (id, email, password_salt, password_hash, created_at, role, disabled, full_name)
        VALUES (?, ?, ?, ?, ?, 'user', 0, ?)
      `).run(userId, request.email, request.password_salt, request.password_hash, now, request.full_name);
      saveMembership(userId, tenantId, membershipRole, actor.id, brokers, features);
    })();
    // Notify other admins that this request was reviewed
    void notifyAdminsOfReviewAction(request.id, "approve", actor.id, tenantId, request.email);
    return res.json({ success: true, user: { id: userId, email: request.email, tenantId, membershipRole } });
  } catch (error) {
    if (error?.code === "REQUEST_ALREADY_REVIEWED") return jsonError(res, 409, error.message);
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) return jsonError(res, 409, "An account with this email already exists.");
    console.error("[AJ REGISTRATION APPROVAL]", error?.message);
    return jsonError(res, 500, "Unable to approve registration request.");
  }
});

// GET /api/auth/notifications - Get notifications for the current user (2-day retention)
router.get("/notifications", (req, res) => {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");

  const unreadOnly = String(req.query?.unread || "").toLowerCase() === "true";
  const limit = Math.min(parseInt(String(req.query?.limit || "50")), 200);

  // 2-day retention: only show notifications from the last 48 hours
  const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;

  let query = `
    SELECT id, type, title, message, data_json, read, created_at
    FROM aj_notifications
    WHERE user_id = ? AND created_at >= ?
  `;
  const params = [user.id, twoDaysAgo];

  if (unreadOnly) {
    query += ` AND read = 0`;
  }
  query += ` ORDER BY created_at DESC LIMIT ?`;
  params.push(limit);

  const notifications = db.prepare(query).all(...params);

  return res.json({
    success: true,
    notifications: notifications.map(n => ({
      id: n.id,
      type: n.type,
      title: n.title,
      message: n.message,
      data: JSON.parse(n.data_json || "{}"),
      read: Boolean(n.read),
      createdAt: n.created_at
    }))
  });
});

// PATCH /api/auth/notifications/:id/read - Mark notification as read
router.patch("/notifications/:id/read", requireSameOrigin, (req, res) => {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");

  const result = db.prepare(`
    UPDATE aj_notifications SET read = 1 WHERE id = ? AND user_id = ?
  `).run(req.params.id, user.id);

  if (result.changes !== 1) return jsonError(res, 404, "Notification not found.");

  return res.json({ success: true });
});

// PATCH /api/auth/notifications/read-all - Mark all notifications as read
router.patch("/notifications/read-all", requireSameOrigin, (req, res) => {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");

  db.prepare(`
    UPDATE aj_notifications SET read = 1 WHERE user_id = ? AND read = 0
  `).run(user.id);

  return res.json({ success: true });
});

// Admin-driven broadcast / direct messages. Persists each send to
// aj_admin_messages (history) and fans out one aj_notifications row per
// recipient so it appears in the existing bell + polling flow.

router.get("/messages/recipients", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = platformAdmin ? null : activeTenantMembership(actor.id);
  const tenantAdminUser = !platformAdmin && Boolean(membership && membership.role === "tenant_admin");

  if (platformAdmin) {
    const tenants = db.prepare("SELECT id, name FROM aj_tenants WHERE status = 'active' ORDER BY name COLLATE NOCASE").all();
    const users = db.prepare(`
      SELECT u.id, u.email, u.full_name AS fullName, t.id AS tenant_id, t.name AS tenant_name
      FROM aj_users u
      LEFT JOIN aj_tenant_memberships m ON m.user_id = u.id AND m.status = 'active'
      LEFT JOIN aj_tenants t ON t.id = m.tenant_id AND t.status = 'active'
      WHERE u.disabled = 0
      ORDER BY u.email ASC
      LIMIT 2000
    `).all();
    return res.json({ success: true, platformAdmin: true, recipients: { tenants, users } });
  }

  if (tenantAdminUser) {
    const tenantId = membership.tenant_id;
    const tenant = db.prepare("SELECT id, name FROM aj_tenants WHERE id = ? AND status = 'active'").get(tenantId);
    if (!tenant) return jsonError(res, 404, "Tenant not found or inactive.");
    const rows = db.prepare(`
      SELECT u.id, u.email, u.full_name AS fullName, m.role
      FROM aj_users u
      JOIN aj_tenant_memberships m ON m.user_id = u.id AND m.tenant_id = ? AND m.status = 'active'
      WHERE u.disabled = 0
      ORDER BY u.email ASC
    `).all(tenant.id);
    const users = rows.map((u) => ({ id: u.id, email: u.email, fullName: u.fullName, tenant_id: tenant.id, tenant_name: tenant.name, role: u.role }));
    const targetAdminIds = rows.filter((u) => u.role === "tenant_admin").map((u) => u.id);
    return res.json({
      success: true,
      platformAdmin: false,
      tenant: { id: tenant.id, name: tenant.name },
      recipients: { tenants: [tenant], users, adminUserIds: targetAdminIds }
    });
  }

  return jsonError(res, 403, "Tenant administrator access required.");
});

function broadcastTargetIds(actor, platformAdmin, membership, audienceType, tenantId, specificUserIds) {
  const recipients = new Set();
  const platformTenant = platformAdmin ? (tenantId || null) : (membership ? membership.tenant_id : null);
  if (platformAdmin && audienceType === "all") {
    for (const row of db.prepare("SELECT id FROM aj_users WHERE disabled = 0").all()) recipients.add(row.id);
  } else if ((platformAdmin || tenantAdminUserFor(actor)) && audienceType === "tenant_admins" && platformTenant) {
    for (const r of db.prepare(`SELECT m.user_id AS user_id FROM aj_tenant_memberships m WHERE m.tenant_id = ? AND m.role = 'tenant_admin' AND m.status = 'active'`).all(platformTenant)) recipients.add(r.user_id);
  } else if ((platformAdmin || tenantAdminUserFor(actor)) && audienceType === "tenant_users" && platformTenant) {
    for (const r of db.prepare(`SELECT m.user_id AS user_id FROM aj_tenant_memberships m WHERE m.tenant_id = ? AND m.role = 'tenant_user' AND m.status = 'active'`).all(platformTenant)) recipients.add(r.user_id);
  }
  for (const id of specificUserIds) {
    const row = db.prepare("SELECT id FROM aj_users WHERE id = ? AND disabled = 0").get(id);
    if (row) recipients.add(String(row.id));
  }
  return recipients;
}
function tenantAdminUserFor(actor) {
  const membership = activeTenantMembership(actor.id);
  return membership && membership.role === "tenant_admin" ? membership : null;
}
router.post("/messages/broadcast", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = activeTenantMembership(actor.id);
  const tenantAdminUser = !platformAdmin && tenantAdminUserFor(actor);
  if (!platformAdmin && !tenantAdminUser) return jsonError(res, 403, "Tenant administrator access required.");

  const title = String(req.body?.title ?? "").trim();
  const message = String(req.body?.message ?? "").trim();
  const audienceType = String(req.body?.audience || "all");
  const tenantId = platformAdmin ? String(req.body?.tenantId || "").trim() : String(membership ? membership.tenant_id : "");
  const specificUserIds = Array.isArray(req.body?.userIds) ? req.body.userIds.map((id) => String(id)).filter(Boolean) : [];

  if (!title) return jsonError(res, 400, "Title is required.");
  if (!message) return jsonError(res, 400, "Message is required.");
  if (audienceType !== "all" && audienceType !== "tenant_admins" && audienceType !== "tenant_users") {
    return jsonError(res, 400, "Audience must be 'all', 'tenant_admins' or 'tenant_users'.");
  }
  if ((audienceType === "tenant_admins" || audienceType === "tenant_users") && !tenantId) {
    return jsonError(res, 400, "Select a tenant for this audience.");
  }
  if (audienceType === "all" && !platformAdmin) {
    return jsonError(res, 400, "Broadcast to all users requires platform administrator access.");
  }
  if (!platformAdmin && audienceType === "all") return jsonError(res, 403, "Platform administrator access required.");
  if (!platformAdmin && tenantId && tenantId !== membership.tenant_id) {
    return jsonError(res, 403, "You can only broadcast within your own tenant.");
  }
  if (audienceType !== "all" && specificUserIds.length > 0) {
    return jsonError(res, 400, "Choose either an audience or specific users, not both.");
  }

  const recipients = broadcastTargetIds(actor, platformAdmin, membership, audienceType, tenantId, specificUserIds);
  if (recipients.size === 0) return jsonError(res, 400, "No recipients resolved for this audience.");

  const now = Date.now();
  const insertMessage = db.prepare(`
    INSERT INTO aj_admin_messages (id, sender_id, sender_email, sender_name, audience_type, tenant_id, title, message, recipient_count, data_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const messageId = crypto.randomUUID();
  insertMessage.run(messageId, actor.id, actor.email, actor.full_name || "", audienceType, audienceType === "all" ? null : tenantId, title, message, recipients.size, JSON.stringify({ audienceType, tenantId }), now);

  const insertNotification = db.prepare(`
    INSERT INTO aj_notifications (id, user_id, type, title, message, data_json, read, created_at)
    VALUES (?, ?, 'admin_message', ?, ?, ?, 0, ?)
  `);
  let delivered = 0;
  for (const userId of recipients) {
    const notificationId = crypto.randomUUID();
    insertNotification.run(notificationId, userId, title, message, JSON.stringify({ messageId, kind: "admin_message" }), now);
    delivered += 1;
  }

  writeTenantAudit(db, {
    actorUserId: actor.id,
    tenantId: platformAdmin ? null : membership.tenant_id,
    action: "membership.create",
    targetType: "user",
    targetId: actor.id,
    metadata: { changedFields: ["role"] }
  });

  return res.status(201).json({ success: true, messageId, delivered });
});

router.post("/messages/direct", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = activeTenantMembership(actor.id);
  const tenantAdminUser = !platformAdmin && tenantAdminUserFor(actor);
  if (!platformAdmin && !tenantAdminUser) return jsonError(res, 403, "Tenant administrator access required.");

  const title = String(req.body?.title ?? "").trim();
  const message = String(req.body?.message ?? "").trim();
  const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds.map((id) => String(id)).filter(Boolean) : [];
  const senderTenantId = membership ? membership.tenant_id : null;

  if (!title) return jsonError(res, 400, "Title is required.");
  if (!message) return jsonError(res, 400, "Message is required.");
  if (userIds.length === 0) return jsonError(res, 400, "Select at least one recipient.");
  if (userIds.length > 50) return jsonError(res, 400, "Maximum 50 recipients per direct message.");

  const recipients = new Set();
  for (const id of userIds) {
    const row = db.prepare("SELECT id FROM aj_users WHERE id = ? AND disabled = 0").get(id);
    if (!row) continue;
    const recipientTenantMembership = activeTenantMembership(row.id);
    if (!platformAdmin && senderTenantId && recipientTenantMembership && recipientTenantMembership.tenant_id !== senderTenantId) {
      continue;
    }
    recipients.add(String(row.id));
  }
  if (recipients.size === 0) return jsonError(res, 400, "No valid recipients resolved.");

  const now = Date.now();
  const insertMessage = db.prepare(`
    INSERT INTO aj_admin_messages (id, sender_id, sender_email, sender_name, audience_type, tenant_id, title, message, recipient_count, data_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const messageId = crypto.randomUUID();
  insertMessage.run(messageId, actor.id, actor.email, actor.full_name || "", "direct", senderTenantId, title, message, recipients.size, JSON.stringify({ userIds: [...recipients] }), now);

  const insertNotification = db.prepare(`
    INSERT INTO aj_notifications (id, user_id, type, title, message, data_json, read, created_at)
    VALUES (?, ?, 'admin_message', ?, ?, ?, 0, ?)
  `);
  let delivered = 0;
  for (const userId of recipients) {
    const notificationId = crypto.randomUUID();
    insertNotification.run(notificationId, userId, title, message, JSON.stringify({ messageId, kind: "admin_message" }), now);
    delivered += 1;
  }

  writeTenantAudit(db, {
    actorUserId: actor.id,
    tenantId: senderTenantId,
    action: "membership.create",
    targetType: "user",
    targetId: actor.id,
    metadata: { changedFields: ["role"] }
  });

  return res.status(201).json({ success: true, messageId, delivered });
});

router.get("/messages/sent", requireSameOrigin, (req, res) => {
  const actor = currentUser(req);
  if (!actor) return jsonError(res, 401, "Sign in required.");
  const platformAdmin = isPlatformAdmin(actor.id);
  const membership = activeTenantMembership(actor.id);
  const tenantAdminUser = !platformAdmin && tenantAdminUserFor(actor);
  if (!platformAdmin && !tenantAdminUser) return jsonError(res, 403, "Tenant administrator access required.");

  let rows;
  if (platformAdmin) {
    rows = db.prepare(`
      SELECT id, sender_id, sender_email, sender_name, audience_type, tenant_id, title, message, recipient_count, data_json, created_at
      FROM aj_admin_messages ORDER BY created_at DESC LIMIT 200
    `).all();
  } else {
    const tenantId = membership.tenant_id;
    rows = db.prepare(`
      SELECT id, sender_id, sender_email, sender_name, audience_type, tenant_id, title, message, recipient_count, data_json, created_at
      FROM aj_admin_messages
      WHERE sender_id = ? OR (tenant_id = ? AND audience_type IN ('tenant_admins','tenant_users'))
      ORDER BY created_at DESC LIMIT 200
    `).all(actor.id, tenantId);
  }

  return res.json({ success: true, sent: rows });
});

// Public registration is permitted only for the first account.
// The SQLite transaction serializes concurrent attempts.
router.post("/register-first", requireSameOrigin, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const confirmPassword = req.body?.confirmPassword;
  const bootstrap = readFirstRunBootstrap();
  if (!bootstrap || !validFirstRunToken(String(req.body?.setupToken || "")))
    return jsonError(res, 403, "A valid one-time deployment setup link is required.");
  if (email !== bootstrap.email)
    return jsonError(res, 403, "Use the SuperAdmin email configured by the installer.");
  const validationError = validateRegistration(email, password, confirmPassword);

  if (validationError) return jsonError(res, 400, validationError);

  try {
    const user = db.transaction(() => {
      const count = db.prepare("SELECT COUNT(*) AS count FROM aj_users").get().count;
      if (count !== 0) {
        const error = new Error("Initial registration is already complete.");
        error.code = "REGISTRATION_CLOSED";
        throw error;
      }

      const salt = crypto.randomBytes(32).toString("hex");
      const id = crypto.randomUUID();
      const now = Date.now();
      db.prepare(`
        INSERT INTO aj_users (id, email, password_salt, password_hash, created_at, role)
        VALUES (?, ?, ?, ?, ?, 'admin')
      `).run(id, email, salt, passwordHash(password, salt), now);

      // The first account becomes the protected Primary Admin in SQLite.
      // Production startup never depends on  or
      // environment variables.
      db.prepare(`
        INSERT INTO aj_platform_roles
          (user_id, role, protected_primary, updated_at, updated_by)
        VALUES (?, 'primary_admin', 1, ?, ?)
      `).run(id, now, id);

      return { id, email, role: "admin" };
    })();

    try { fs.unlinkSync(path.join(dataDir, "first-run-bootstrap.json")); } catch { }
    const publicUser = createSessionForUser(user, res);
    return res.status(201).json({ success: true, authenticated: true, user: publicUser });
  } catch (error) {
    if (error?.code === "REGISTRATION_CLOSED") {
      return jsonError(res, 409, "An administrator already exists. Please sign in.");
    }
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) {
      return jsonError(res, 409, "An account with this email already exists.");
    }
    console.error("[AJ AUTH REGISTER FIRST]", error?.message);
    return jsonError(res, 500, "Unable to create the initial administrator.");
  }
});
router.post("/login", requireSameOrigin, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const ip = String(req.ip ?? "unknown");
  const key = `${ip}:${email}`;
  const now = Date.now();
  const previous = attempts.get(key);

  if (previous && previous.count >= 8 && now - previous.startedAt < 15 * 60 * 1000) {
    return jsonError(res, 429, "Too many sign-in attempts. Wait 15 minutes and try again.");
  }

  const user = db.prepare(`
    SELECT id, email, password_salt, password_hash, disabled
    FROM aj_users WHERE email = ?
  `).get(email);

  let valid = false;
  if (user && !user.disabled && typeof password === "string" && password.length <= 1024) {
    const calculated = passwordHash(password, user.password_salt);
    valid = safeEqual(calculated, user.password_hash);
  } else {
    // Reduce timing differences for unknown users.
    passwordHash(typeof password === "string" ? password.slice(0, 1024) : "", "aj-auth-timing-salt");
  }

  if (!valid) {
    const current = attempts.get(key);
    if (!current || now - current.startedAt >= 15 * 60 * 1000) {
      attempts.set(key, { startedAt: now, count: 1 });
    } else {
      current.count += 1;
    }
    return jsonError(res, 401, "Invalid email or password.");
  }

  attempts.delete(key);
  const oldToken = getCookie(req, SESSION_COOKIE);
  if (oldToken) {
    db.prepare("DELETE FROM aj_sessions WHERE token_hash = ?").run(hashToken(oldToken));
  }

  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare(`
    INSERT INTO aj_sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), user.id, now + SESSION_MS, now);

  setSessionCookie(res, token);
  res.json({
    success: true,
    user: { id: user.id, email: user.email }
  });
});

router.post("/register-admin", requireSameOrigin, (req, res) => {
  const creator = currentUser(req);
  if (!creator || !isPrimaryAdmin(creator.id)) {
    return jsonError(res, 403, "Only the Primary Administrator can create a Secondary Administrator.");
  }

  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const confirmPassword = req.body?.confirmPassword;
  const validationError = validateRegistration(email, password, confirmPassword);
  if (validationError) return jsonError(res, 400, validationError);

  const salt = crypto.randomBytes(32).toString("hex");
  const id = crypto.randomUUID();
  try {
    db.prepare(`
      INSERT INTO aj_users (id, email, password_salt, password_hash, created_at, role)
      VALUES (?, ?, ?, ?, ?, 'admin')
    `).run(id, email, salt, passwordHash(password, salt), Date.now());
    db.prepare("INSERT INTO aj_platform_roles (user_id, role, protected_primary, updated_at, updated_by) VALUES (?, 'secondary_admin', 0, ?, ?)").run(id, Date.now(), creator.id);
    writeTenantAudit(db, { actorUserId: creator.id, tenantId: null, action: "platform_role.update", targetType: "user", targetId: id, metadata: { changedFields: ["platform_role"] } });

    return res.status(201).json({
      success: true,
      user: { id, email, role: "admin", platform_role: "secondary_admin" }
    });
  } catch (error) {
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) {
      return jsonError(res, 409, "An account with this email already exists.");
    }
    console.error("[AJ AUTH REGISTER ADMIN]", error?.message);
    return jsonError(res, 500, "Unable to create administrator.");
  }
});

migrateTenantSchema(db);
// Tenant-wide default access policy. Existing member permissions remain independent.
db.exec(`
  CREATE TABLE IF NOT EXISTS aj_tenant_policy (
    tenant_id TEXT PRIMARY KEY REFERENCES aj_tenants(id) ON DELETE RESTRICT,
    brokers_json TEXT NOT NULL,
    features_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS aj_password_resets (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_aj_password_resets_email_expires
    ON aj_password_resets(email, expires_at);
`);

// Password material is scrypt-hashed before persistence; plaintext is never stored.
db.exec(`
  CREATE TABLE IF NOT EXISTS aj_registration_requests (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    company_name TEXT,
    requested_brokers_json TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    reviewed_by TEXT,
    assigned_tenant_id TEXT,
    created_user_id TEXT,
    rejection_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_aj_registration_requests_status_created
    ON aj_registration_requests(status, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_aj_registration_requests_pending_email
    ON aj_registration_requests(email COLLATE NOCASE) WHERE status = 'pending';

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

  CREATE TABLE IF NOT EXISTS aj_admin_messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL REFERENCES aj_users(id) ON DELETE SET NULL,
    sender_email TEXT,
    sender_name TEXT,
    audience_type TEXT NOT NULL,
    tenant_id TEXT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    recipient_count INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_aj_admin_messages_created
    ON aj_admin_messages(created_at);
`);

function platformRole(userId) {
  return db.prepare("SELECT role, protected_primary FROM aj_platform_roles WHERE user_id = ?").get(userId) || null;
}
function isPlatformAdmin(userId) { const r = platformRole(userId)?.role; return r === "primary_admin" || r === "secondary_admin"; }
function isAIOpsUser(userId) { return platformRole(userId)?.role === "aiops_user"; }
function isPrimaryAdmin(userId) {
  const role = platformRole(userId);
  return Boolean(role && role.role === "primary_admin" && role.protected_primary === 1);
}
function requirePrimaryAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  if (!isPrimaryAdmin(user.id)) return jsonError(res, 403, "Primary Administrator access required.");
  req.ajUser = user;
  next();
}
// Primary-admin identity and authorization are stored in SQLite only.
// Do not require, compare, or promote users from  or
// during production server startup.
// Existing primary_admin rows are intentionally preserved. On a fresh
// installation, /register-first creates the first user and its protected
// primary_admin role in one SQLite transaction. We never silently promote an
// arbitrary existing account during startup.
let primaryAdminRows = db.prepare(
  "SELECT user_id FROM aj_platform_roles WHERE role = 'primary_admin'"
).all();

// Upgrade a legacy database only when there is exactly one enabled admin
// account and no Primary Admin role yet. If there are multiple candidates,
// preserve the database unchanged and report the ambiguity.
if (primaryAdminRows.length === 0) {
  const legacyAdminCandidates = db.prepare(
    "SELECT id FROM aj_users WHERE role = 'admin' AND disabled = 0 ORDER BY created_at ASC"
  ).all();

  if (legacyAdminCandidates.length === 1) {
    const legacyAdminId = legacyAdminCandidates[0].id;
    db.transaction(() => {
      db.prepare(`
        INSERT INTO aj_platform_roles
          (user_id, role, protected_primary, updated_at, updated_by)
        VALUES (?, 'primary_admin', 1, ?, ?)
        ON CONFLICT(user_id) DO NOTHING
      `).run(legacyAdminId, Date.now(), legacyAdminId);
      db.prepare("UPDATE aj_users SET role = 'admin' WHERE id = ?").run(legacyAdminId);
    })();
    primaryAdminRows = db.prepare(
      "SELECT user_id FROM aj_platform_roles WHERE role = 'primary_admin'"
    ).all();
    console.info("[AJ AUTH] Migrated the sole existing admin account to SQLite Primary Admin role.");
  } else if (legacyAdminCandidates.length > 1) {
    console.error(
      `[AJ AUTH] WARNING: ${legacyAdminCandidates.length} legacy admin accounts exist but no Primary Admin role is recorded. ` +
      "No account was promoted automatically; resolve the Primary Admin selection in SQLite."
    );
  }
}

if (primaryAdminRows.length > 1) {
  console.error(
    `[AJ AUTH] WARNING: ${primaryAdminRows.length} Primary Admin roles exist in SQLite. ` +
    "Server startup continues, but administrator role integrity requires review."
  );
}

router.get("/admin-access/tenants", (req, res, next) => { const u = currentUser(req); if (u && (isPlatformAdmin(u.id) || isAIOpsUser(u.id))) { req.ajUser = u; return next(); } return requireAdmin(req, res, next); }, (_req, res) => {
  try {
    const tenants = db.prepare(`
      SELECT id, name, status, created_at, updated_at
      FROM aj_tenants
      WHERE status = 'active'
      ORDER BY name COLLATE NOCASE ASC
    `).all();

    return res.json({ success: true, tenants });
  } catch (error) {
    console.error("[AJ TENANTS LIST]", error?.message);
    return jsonError(res, 500, "Unable to load tenants.");
  }
});

router.post("/admin-access/tenants", requireSameOrigin, requireAdmin, (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";

  if (!name) return jsonError(res, 400, "Tenant name is required.");
  if (name.length > 100) {
    return jsonError(res, 400, "Tenant name must be 100 characters or fewer.");
  }
  if (/[\u0000-\u001F\u007F]/.test(name)) {
    return jsonError(res, 400, "Tenant name contains invalid control characters.");
  }

  const now = Date.now();
  const id = crypto.randomUUID();

  try {
    db.transaction(() => {
      const duplicate = db.prepare(`
        SELECT id FROM aj_tenants
        WHERE name = ? COLLATE NOCASE AND status = 'active'
        LIMIT 1
      `).get(name);

      if (duplicate) {
        const error = new Error("A tenant with this name already exists.");
        error.code = "TENANT_NAME_EXISTS";
        throw error;
      }

      db.prepare(`
        INSERT INTO aj_tenants
          (id, name, status, created_at, updated_at, created_by, metadata_json)
        VALUES (?, ?, 'active', ?, ?, ?, '{}')
      `).run(id, name, now, now, req.ajUser.id);

      writeTenantAudit(db, {
        actorUserId: req.ajUser.id,
        tenantId: id,
        action: "tenant.create",
        targetType: "tenant",
        targetId: id,
        metadata: { changedFields: ["name", "status"] }
      });
    })();

    return res.status(201).json({
      success: true,
      tenant: {
        id,
        name,
        status: "active",
        created_at: now,
        updated_at: now
      }
    });
  } catch (error) {
    const message = String(error?.message ?? "");
    if (error?.code === "TENANT_NAME_EXISTS" ||
      message.includes("UNIQUE constraint failed")) {
      return jsonError(res, 409, "A tenant with this name already exists.");
    }
    console.error("[AJ TENANT CREATE]", message);
    return jsonError(res, 500, "Unable to create tenant.");
  }
});

router.delete(
  "/admin-access/tenants/:id",
  requireSameOrigin,
  requireAdmin,
  (req, res) => {
    const tenantId = String(req.params.id || "").trim();

    if (!tenantId) {
      return jsonError(res, 400, "Tenant ID is required.");
    }

    const now = Date.now();

    try {
      const archived = db.transaction(() => {
        const tenant = db.prepare(`
          SELECT id, name, status
          FROM aj_tenants
          WHERE id = ?
        `).get(tenantId);

        if (!tenant || tenant.status !== "active") {
          return null;
        }

        // Count active memberships before revoking
        const activeMemberships = db.prepare(`
          SELECT id, user_id, role
          FROM aj_tenant_memberships
          WHERE tenant_id = ?
            AND status = 'active'
        `).all(tenantId);

        // Revoke all active memberships for this tenant
        if (activeMemberships.length > 0) {
          const revokeStmt = db.prepare(`
            UPDATE aj_tenant_memberships
            SET status = 'revoked', updated_at = ?
            WHERE tenant_id = ?
              AND status = 'active'
          `);
          revokeStmt.run(now, tenantId);

          // Write audit entries for each revoked membership
          for (const membership of activeMemberships) {
            writeTenantAudit(db, {
              actorUserId: req.ajUser.id,
              tenantId,
              action: "membership.revoke",
              targetType: "user",
              targetId: membership.user_id,
              metadata: {
                changedFields: ["status"],
                previousStatus: "active",
                status: "revoked",
                role: membership.role
              }
            });
          }
        }

        const result = db.prepare(`
          UPDATE aj_tenants
          SET status = 'archived',
              updated_at = ?
          WHERE id = ?
            AND status = 'active'
        `).run(now, tenantId);

        if (result.changes !== 1) {
          return null;
        }

        writeTenantAudit(db, {
          actorUserId: req.ajUser.id,
          tenantId,
          action: "tenant.archive",
          targetType: "tenant",
          targetId: tenantId,
          metadata: {
            changedFields: ["status"],
            previousStatus: "active",
            status: "archived",
            revokedMemberships: String(activeMemberships.length)
          }
        });

        return {
          id: tenant.id,
          name: tenant.name,
          status: "archived",
          updated_at: now,
          revokedMemberships: activeMemberships.length
        };
      })();

      if (!archived) {
        return jsonError(res, 404, "Active tenant not found.");
      }

      return res.json({
        success: true,
        tenant: archived
      });
    } catch (error) {
      console.error("[AJ TENANT ARCHIVE]", error?.message);
      return jsonError(res, 500, "Unable to archive tenant.");
    }
  }
);
router.get("/admin-access/tenants/:id/policy", requireAdmin, (req, res) => {
  const tenantId = String(req.params.id || "").trim();

  const tenant = db.prepare(
    "SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'"
  ).get(tenantId);

  if (!tenant) return jsonError(res, 404, "Active tenant not found.");

  const row = db.prepare(`
    SELECT brokers_json, features_json, updated_at
    FROM aj_tenant_policy
    WHERE tenant_id = ?
  `).get(tenantId);

  try {
    return res.json({
      success: true,
      tenantId,
      brokers: row ? JSON.parse(row.brokers_json) : [...VALID_BROKERS],
      features: row ? JSON.parse(row.features_json) : [...VALID_FEATURES],
      updatedAt: row?.updated_at ?? null,
      isDefault: !row
    });
  } catch (error) {
    console.error("[AJ TENANT POLICY READ]", error?.message);
    return jsonError(res, 500, "Unable to read tenant policy.");
  }
});

router.put(
  "/admin-access/tenants/:id/policy",
  requireSameOrigin,
  requireAdmin,
  (req, res) => {
    const tenantId = String(req.params.id || "").trim();

    const tenant = db.prepare(
      "SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'"
    ).get(tenantId);

    if (!tenant) return jsonError(res, 404, "Active tenant not found.");

    const brokers = normalizeAccessList(req.body?.brokers, VALID_BROKERS);
    const features = normalizeAccessList(req.body?.features, VALID_FEATURES);

    if (!brokers || !features) {
      return jsonError(res, 400, "Invalid broker or feature permissions.");
    }

    if (brokers.length === 0 || features.length === 0) {
      return jsonError(
        res,
        400,
        "Select at least one broker and one feature."
      );
    }

    const now = Date.now();

    try {
      db.transaction(() => {
        db.prepare(`
          INSERT INTO aj_tenant_policy
            (tenant_id, brokers_json, features_json, updated_at, updated_by)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET
            brokers_json = excluded.brokers_json,
            features_json = excluded.features_json,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        `).run(
          tenantId,
          JSON.stringify(brokers),
          JSON.stringify(features),
          now,
          req.ajUser.id
        );

        writeTenantAudit(db, {
          actorUserId: req.ajUser.id,
          tenantId,
          action: "tenant.update",
          targetType: "tenant",
          targetId: tenantId,
          metadata: {
            changedFields: ["default_brokers", "default_features"]
          }
        });
      })();

      return res.json({
        success: true,
        tenantId,
        brokers,
        features,
        updatedAt: now
      });
    } catch (error) {
      console.error("[AJ TENANT POLICY SAVE]", error?.message);
      return jsonError(res, 500, "Unable to save tenant policy.");
    }
  }
);
router.get("/admin-access/users", requireTenantOrPlatformAdmin, (req, res) => {
  const platformAdmin = isPlatformAdmin(req.ajUser.id);
  const aiOps = isAIOpsUser(req.ajUser.id);
  const membership = (platformAdmin || aiOps) ? null : req.ajTenant;

  const rows = (platformAdmin || aiOps)
    ? db.prepare(`
        SELECT u.id, u.email, u.role, u.full_name, u.disabled, u.created_at,
               pr.role AS platform_role,
               m.tenant_id, t.name AS tenant_name, m.role AS membership_role
        FROM aj_users u
        LEFT JOIN aj_platform_roles pr ON pr.user_id = u.id
        LEFT JOIN aj_tenant_memberships m
          ON m.user_id = u.id AND m.status = 'active'
        LEFT JOIN aj_tenants t ON t.id = m.tenant_id
        ORDER BY u.created_at ASC
      `).all()
    : db.prepare(`
        SELECT u.id, u.email, u.role, u.full_name, u.disabled, u.created_at,
               pr.role AS platform_role,
               m.tenant_id, t.name AS tenant_name, m.role AS membership_role
        FROM aj_users u
        LEFT JOIN aj_platform_roles pr ON pr.user_id = u.id
        JOIN aj_tenant_memberships m ON m.user_id = u.id
        JOIN aj_tenants t ON t.id = m.tenant_id
        WHERE m.tenant_id = ?
          AND m.status = 'active'
          AND m.role IN ('tenant_user', 'tenant_admin')
          AND m.user_id <> ?
        ORDER BY u.created_at ASC
      `).all(membership.tenant_id, req.ajUser.id);

  const users = rows.map(user => {
    const accessRow = user.tenant_id
      ? db.prepare(`
          SELECT brokers_json, features_json
          FROM aj_tenant_access WHERE tenant_id = ? AND user_id = ?
        `).get(user.tenant_id, user.id)
      : null;

    const access = accessRow
      ? {
        brokers: JSON.parse(accessRow.brokers_json),
        features: JSON.parse(accessRow.features_json)
      }
      : getUserAccess(user);

    return { ...user, access };
  });

  return res.json({
    success: true,
    users,
    tenant: membership
      ? { id: membership.tenant_id, name: membership.tenant_name }
      : null
  });
});

router.post("/admin-access/users", requireSameOrigin, requireTenantOrPlatformAdmin, (req, res) => {
  const platformAdmin = isPlatformAdmin(req.ajUser.id);
  const aiOpsActor = isAIOpsUser(req.ajUser.id);
  const requestedRole = String(req.body?.role ?? "user");
  if (!["admin", "user", "aiops_user"].includes(requestedRole)) {
    return jsonError(res, 400, "Unsupported account role.");
  }
  const role = requestedRole;

  if (role === "admin" && !isPrimaryAdmin(req.ajUser.id)) {
    return jsonError(res, 403, "Only the Primary Administrator can create Secondary Administrators.");
  }
  if (role === "aiops_user" && !platformAdmin) {
    return jsonError(res, 403, "Only a platform administrator can create an AIOpsUser.");
  }

  const tenantId = (platformAdmin || aiOpsActor)
    ? String(req.body?.tenantId || "").trim()
    : req.ajTenant.tenant_id;

  if (role !== "admin" && !tenantId) {
    return jsonError(res, 400, "Select a tenant for this account.");
  }

  if (role !== "admin") {
    const tenant = db.prepare(
      "SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'"
    ).get(tenantId);
    if (!tenant) return jsonError(res, 400, "Select a valid active tenant.");
  }

  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  const confirmPassword = req.body?.confirmPassword;
  const validationError = validateRegistration(email, password, confirmPassword);
  if (validationError) return jsonError(res, 400, validationError);

  let tenantDefaults = null;

  if (
    role !== "admin" &&
    (
      !Object.prototype.hasOwnProperty.call(req.body ?? {}, "brokers") ||
      !Object.prototype.hasOwnProperty.call(req.body ?? {}, "features")
    )
  ) {
    try {
      tenantDefaults = getTenantPolicyDefaults(tenantId);
    } catch (error) {
      console.error("[AJ TENANT POLICY DEFAULTS]", error?.message);
      return jsonError(res, 500, "Unable to load tenant default permissions.");
    }
  }

  const brokersInput = Object.prototype.hasOwnProperty.call(req.body ?? {}, "brokers")
    ? req.body.brokers
    : tenantDefaults?.brokers;

  const featuresInput = Object.prototype.hasOwnProperty.call(req.body ?? {}, "features")
    ? req.body.features
    : tenantDefaults?.features;

  const brokers = normalizeAccessList(brokersInput, VALID_BROKERS);
  const features = normalizeAccessList(featuresInput, VALID_FEATURES);

  if (!brokers || !features) {
    return jsonError(res, 400, "Invalid broker or feature permissions.");
  }

  if (role !== "admin" && brokers.length === 0) {
    return jsonError(res, 400, "Select at least one broker.");
  }

  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(32).toString("hex");
  const now = Date.now();

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO aj_users (id, email, password_salt, password_hash, created_at, role)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, email, salt, passwordHash(password, salt), now, role);

      if (role === "admin") {
        db.prepare(`
          INSERT INTO aj_user_access (user_id, brokers_json, features_json, updated_at)
          VALUES (?, ?, ?, ?)
        `).run(id, JSON.stringify([...VALID_BROKERS]), JSON.stringify([...VALID_FEATURES]), now);
        db.prepare("INSERT INTO aj_platform_roles (user_id, role, protected_primary, updated_at, updated_by) VALUES (?, 'secondary_admin', 0, ?, ?)").run(id, now, req.ajUser.id);
        writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId: null, action: "platform_role.update", targetType: "user", targetId: id, metadata: { changedFields: ["platform_role"] } });
      } else {
        saveMembership(id, tenantId, platformAdmin && role === "user" ? "tenant_admin" : "tenant_user", req.ajUser.id, brokers, features);
        if (role === "aiops_user") {
          db.prepare("INSERT INTO aj_platform_roles (user_id, role, protected_primary, updated_at, updated_by) VALUES (?, 'aiops_user', 0, ?, ?)").run(id, now, req.ajUser.id);
          writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId, action: "platform_role.update", targetType: "user", targetId: id, metadata: { changedFields: ["platform_role", "tenant_id"] } });
        }
      }
    })();

    return res.status(201).json({
      success: true,
      user: { id, email, role: role === "admin" ? "admin" : "user", platform_role: role === "aiops_user" ? "aiops_user" : (role === "admin" ? "secondary_admin" : null), tenantId: role === "admin" ? null : tenantId }
    });
  } catch (error) {
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) {
      return jsonError(res, 409, "An account with this email already exists.");
    }
    console.error("[AJ TENANT ACCOUNT CREATE]", error?.message);
    return jsonError(res, 500, "Unable to create account.");
  }
});

router.put("/admin-access/users/:id", requireSameOrigin, requireTenantOrPlatformAdmin, (req, res) => {
  const target = db.prepare("SELECT id, email, role FROM aj_users WHERE id = ?").get(req.params.id);
  if (!target) return jsonError(res, 404, "User not found.");
  const targetPlatformRole = platformRole(target.id);
  if (targetPlatformRole?.role === "primary_admin") {
    if (!isPrimaryAdmin(req.ajUser.id) || target.id !== req.ajUser.id) {
      return jsonError(res, 403, "Only the signed-in Primary Administrator may change their tenant-group assignment.");
    }

    const tenantId = String(req.body?.tenantId ?? "").trim();
    if (tenantId) {
      const tenant = db.prepare(
        "SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'"
      ).get(tenantId);
      if (!tenant) return jsonError(res, 400, "Select a valid active tenant.");
    }

    try {
      db.transaction(() => {
        // Revoke any previous group assignment first. An empty tenantId clears it.
        db.prepare(`
          UPDATE aj_tenant_memberships
          SET status = 'revoked', updated_at = ?
          WHERE user_id = ? AND status = 'active'
        `).run(Date.now(), target.id);

        if (tenantId) {
          saveMembership(
            target.id,
            tenantId,
            "tenant_admin",
            req.ajUser.id,
            [...VALID_BROKERS],
            [...VALID_FEATURES]
          );
        } else {
          writeTenantAudit(db, {
            actorUserId: req.ajUser.id,
            tenantId: null,
            action: "membership.update",
            targetType: "user",
            targetId: target.id,
            metadata: { changedFields: ["tenant_id"], reason: "Primary Admin tenant group cleared" }
          });
        }
      })();

      return res.json({ success: true, user: { id: target.id, email: target.email, tenantId: tenantId || null } });
    } catch (error) {
      console.error("[AJ PRIMARY ADMIN TENANT ASSIGNMENT]", error?.message);
      return jsonError(res, 500, "Unable to update Primary Admin tenant group.");
    }
  }

  if (targetPlatformRole?.role === "aiops_user") {
    if (!isPlatformAdmin(req.ajUser.id)) return jsonError(res, 403, "Only platform administrators may edit AIOpsUser profiles.");
    const email = normalizeEmail(req.body?.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError(res, 400, "Enter a valid email address.");
    try { db.prepare("UPDATE aj_users SET email = ? WHERE id = ?").run(email, target.id); return res.json({ success: true, user: { id: target.id, email, platform_role: "aiops_user" } }); }
    catch (error) { if (String(error?.message ?? "").includes("UNIQUE constraint failed")) return jsonError(res, 409, "An account with this email already exists."); return jsonError(res, 500, "Unable to update AIOpsUser profile."); }
  }
  if (targetPlatformRole) {
    if (!isPrimaryAdmin(req.ajUser.id) || targetPlatformRole.role !== "secondary_admin") {
      return jsonError(res, 403, "Only the Primary Administrator may edit Secondary Administrator profiles.");
    }
    const email = normalizeEmail(req.body?.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError(res, 400, "Enter a valid email address.");
    try {
      db.transaction(() => {
        db.prepare("UPDATE aj_users SET email = ? WHERE id = ?").run(email, target.id);
        writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId: null, action: "platform_role.update", targetType: "user", targetId: target.id, metadata: { changedFields: ["email"] } });
      })();
      return res.json({ success: true, user: { id: target.id, email, role: "admin", platform_role: "secondary_admin" } });
    } catch (error) {
      if (String(error?.message ?? "").includes("UNIQUE constraint failed")) return jsonError(res, 409, "An account with this email already exists.");
      return jsonError(res, 500, "Unable to update Secondary Administrator profile.");
    }
  }

  const platformAdmin = isPlatformAdmin(req.ajUser.id);
  const aiOps = isAIOpsUser(req.ajUser.id);
  const actorTenant = !platformAdmin && !aiOps ? req.ajTenant : null;

  // Resolve the target's current membership before validating requested changes.
  const currentMembership = actorTenant
    ? db.prepare(`
        SELECT tenant_id, role FROM aj_tenant_memberships
        WHERE user_id = ? AND tenant_id = ? AND status = 'active'
        LIMIT 1
      `).get(target.id, actorTenant.tenant_id)
    : db.prepare(`
        SELECT tenant_id, role FROM aj_tenant_memberships
        WHERE user_id = ? AND status = 'active'
        ORDER BY created_at ASC LIMIT 1
      `).get(target.id);

  if (targetPlatformRole) {
    return jsonError(res, 403, "Platform accounts cannot be edited through tenant access settings.");
  }
  if (target.role !== "user") {
    return jsonError(res, 403, "Only tenant accounts can be edited here.");
  }
  if (!platformAdmin && !aiOps && !currentMembership) {
    return jsonError(res, 403, "You can only edit accounts in your assigned tenant.");
  }
  if (!platformAdmin && !aiOps && currentMembership.role === "tenant_admin" &&
    req.body?.membershipRole !== "tenant_user") {
    return jsonError(res, 403, "Tenant Admins may only demote an existing Tenant Admin to Tenant User.");
  }
  if (aiOps && (!currentMembership || currentMembership.role !== "tenant_user")) {
    return jsonError(res, 403, "AIOpsUsers can edit only normal Tenant Users, not Tenant Admins or platform accounts.");
  }
  if (target.id === req.ajUser.id) {
    return jsonError(res, 403, "You cannot change your own tenant role or permissions.");
  }

  const tenantId = (platformAdmin || aiOps)
    ? String(req.body?.tenantId || currentMembership?.tenant_id || "").trim()
    : actorTenant.tenant_id;

  if (!tenantId) return jsonError(res, 400, "Select a tenant.");
  const tenant = db.prepare(
    "SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'"
  ).get(tenantId);
  if (!tenant) return jsonError(res, 400, "Select a valid active tenant.");

  // Role is a tenant-membership role, separate from the platform account role.
  // If omitted by an older client, preserve the existing role when staying in
  // the same tenant rather than silently demoting a Tenant Admin.
  const requestedMembershipRole = req.body?.membershipRole;
  let membershipRole = currentMembership?.tenant_id === tenantId
    ? currentMembership.role
    : "tenant_user";

  if (requestedMembershipRole !== undefined) {
    if (!["tenant_admin", "tenant_user"].includes(String(requestedMembershipRole))) {
      return jsonError(res, 400, "Unsupported tenant role.");
    }
    if (aiOps && requestedMembershipRole !== "tenant_user") {
      return jsonError(res, 403, "AIOpsUsers cannot promote users to Tenant Admin.");
    }
    membershipRole = String(requestedMembershipRole);
  }

  const brokers = normalizeAccessList(req.body?.brokers, VALID_BROKERS);
  const features = normalizeAccessList(req.body?.features, VALID_FEATURES);
  if (!brokers || !features) return jsonError(res, 400, "Invalid broker or feature permissions.");
  if (brokers.length === 0) return jsonError(res, 400, "Select at least one broker.");

  try {
    db.transaction(() => {
      if (platformAdmin || aiOps) {
        db.prepare(`
          UPDATE aj_tenant_memberships
          SET status = 'revoked', updated_at = ?
          WHERE user_id = ? AND status = 'active' AND tenant_id <> ?
        `).run(Date.now(), target.id, tenantId);
      }

      saveMembership(
        target.id, tenantId, membershipRole, req.ajUser.id, brokers, features
      );
      writeTenantAudit(db, {
        actorUserId: req.ajUser.id,
        tenantId,
        action: "membership.update",
        targetType: "user",
        targetId: target.id,
        metadata: {
          changedFields: [
            "brokers",
            "features",
            ...(requestedMembershipRole !== undefined ? ["role"] : [])
          ],
          membershipRole
        }
      });
    })();

    return res.json({ success: true, user: { id: target.id, tenantId, membershipRole } });
  } catch (error) {
    console.error("[AJ TENANT ACCOUNT UPDATE]", error?.message);
    return jsonError(res, 500, "Unable to update tenant access.");
  }
});

router.patch("/admin-access/users/:id/disabled", requireSameOrigin, requireTenantOrPlatformAdmin, (req, res) => {
  const disabled = req.body?.disabled;
  if (typeof disabled !== "boolean") return jsonError(res, 400, "disabled must be true or false.");
  const target = db.prepare("SELECT id, role FROM aj_users WHERE id = ?").get(req.params.id);
  if (!target) return jsonError(res, 404, "User not found.");
  const targetPlatformRole = platformRole(target.id);
  if (targetPlatformRole) {
    if (isPrimaryAdmin(target.id)) return jsonError(res, 403, "The Primary Administrator cannot be disabled.");
    if (targetPlatformRole.role === "aiops_user") {
      if (!isPlatformAdmin(req.ajUser.id)) return jsonError(res, 403, "Only platform administrators may disable AIOpsUsers.");
    } else if (!isPrimaryAdmin(req.ajUser.id) || targetPlatformRole.role !== "secondary_admin") return jsonError(res, 403, "Only the Primary Administrator may disable Secondary Administrators.");
    db.transaction(() => {
      db.prepare("UPDATE aj_users SET disabled = ? WHERE id = ?").run(disabled ? 1 : 0, target.id);
      if (disabled) db.prepare("DELETE FROM aj_sessions WHERE user_id = ?").run(target.id);
      writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId: null, action: "platform_role.update", targetType: "user", targetId: target.id, metadata: { changedFields: [disabled ? "disabled" : "enabled"] } });
    })();
    return res.json({ success: true });
  }
  if (isAIOpsUser(req.ajUser.id)) {
    if (target.role !== "user" || targetPlatformRole || !db.prepare("SELECT 1 FROM aj_tenant_memberships WHERE user_id = ? AND status = 'active' AND role = 'tenant_user' LIMIT 1").get(target.id)) return jsonError(res, 403, "AIOpsUsers can change only normal Tenant Users, not Tenant Admins or platform accounts.");
  } else if (!isPlatformAdmin(req.ajUser.id) &&
    (target.role !== "user" || !assertTargetInTenant(target.id, req.ajTenant.tenant_id))) {
    return jsonError(res, 403, "You can only change users in your assigned tenant.");
  }
  if (target.id === req.ajUser.id) return jsonError(res, 400, "You cannot disable your own account.");
  db.transaction(() => {
    db.prepare("UPDATE aj_users SET disabled = ? WHERE id = ?").run(disabled ? 1 : 0, target.id);
    if (disabled) db.prepare("DELETE FROM aj_sessions WHERE user_id = ?").run(target.id);
    writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId: null, action: "access.update", targetType: "user", targetId: target.id, metadata: { changedFields: [disabled ? "disabled" : "enabled"] } });
  })();
  res.json({ success: true });
});

router.delete("/admin-access/users/:id", requireSameOrigin, requireTenantOrPlatformAdmin, (req, res) => {
  const target = db.prepare(
    "SELECT id, role FROM aj_users WHERE id = ?"
  ).get(req.params.id);

  if (!target) return jsonError(res, 404, "User not found.");
  if (target.id === req.ajUser.id) return jsonError(res, 400, "You cannot delete your own account.");
  const targetPlatformRole = platformRole(target.id);
  if (targetPlatformRole) {
    if (isPrimaryAdmin(target.id)) return jsonError(res, 403, "The Primary Administrator cannot be deleted.");
    if (targetPlatformRole.role === "aiops_user") {
      if (!isPlatformAdmin(req.ajUser.id)) return jsonError(res, 403, "Only platform administrators may delete AIOpsUsers.");
    } else if (!isPrimaryAdmin(req.ajUser.id) || targetPlatformRole.role !== "secondary_admin") return jsonError(res, 403, "Only the Primary Administrator may delete Secondary Administrators.");
  } else if (isAIOpsUser(req.ajUser.id)) {
    if (target.role !== "user" || !db.prepare("SELECT 1 FROM aj_tenant_memberships WHERE user_id = ? AND status = 'active' AND role = 'tenant_user' LIMIT 1").get(target.id)) return jsonError(res, 403, "AIOpsUsers can delete only normal Tenant Users, not Tenant Admins or platform accounts.");
  } else if (!isPlatformAdmin(req.ajUser.id) &&
    (target.role !== "user" || !assertTargetInTenant(target.id, req.ajTenant.tenant_id))) {
    return jsonError(res, 403, "You can only delete users in your assigned tenant.");
  }
  if (target.role !== "user" && !targetPlatformRole) return jsonError(res, 403, "Administrator accounts cannot be deleted here.");

  const removeAccount = db.transaction(() => {
    db.prepare("DELETE FROM aj_sessions WHERE user_id = ?").run(target.id);
    db.prepare("DELETE FROM aj_user_access WHERE user_id = ?").run(target.id);
    db.prepare("DELETE FROM aj_tenant_access WHERE user_id = ?").run(target.id);
    db.prepare("DELETE FROM aj_tenant_memberships WHERE user_id = ?").run(target.id);
    writeTenantAudit(db, { actorUserId: req.ajUser.id, tenantId: null, action: targetPlatformRole ? "platform_role.update" : "access.update", targetType: "user", targetId: target.id, metadata: { changedFields: ["account_deleted"] } });
    db.prepare("DELETE FROM aj_platform_roles WHERE user_id = ?").run(target.id);
    db.prepare("DELETE FROM aj_users WHERE id = ?").run(target.id);
  });

  removeAccount();
  res.json({ success: true });
});
router.get("/me", (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(200).json({ authenticated: false });
  // Return the assigned active tenant membership for platform admins too, so the
  // profile popup can display their assigned tenant group. Platform-admin
  // authorization remains governed by isPlatformAdmin/getUserAccess below.
  const membership = activeTenantMembership(user.id);
  res.json({
    authenticated: true,
    user: {
      ...user,
      platformRole: platformRole(user.id)?.role || null,
      isPrimaryAdmin: isPrimaryAdmin(user.id),
      access: getUserAccess(user),
      tenantMembership: membership ? {
        tenantId: membership.tenant_id,
        tenantName: membership.tenant_name,
        role: membership.role
      } : null
    }
  });
});

router.post("/logout", requireSameOrigin, (req, res) => {
  const token = getCookie(req, SESSION_COOKIE);
  if (token) {
    db.prepare("DELETE FROM aj_sessions WHERE token_hash = ?").run(hashToken(token));
  }
  clearSessionCookie(res);
  res.json({ success: true });
});

// Password reset flow: request token, then reset with token
// Tokens are stored in SQLite with expiration (1 hour) and single-use enforcement.

function generateResetToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashResetToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function saveResetToken(email, token) {
  const now = Date.now();
  const expiresAt = now + 60 * 60 * 1000; // 1 hour
  const tokenHash = hashResetToken(token);
  db.prepare(`
    INSERT INTO aj_password_resets (id, email, code_hash, expires_at, created_at, used)
    VALUES (?, ?, ?, ?, ?, 0)
  `).run(crypto.randomUUID(), email, tokenHash, expiresAt, now);
}

function consumeResetToken(token) {
  const now = Date.now();
  const tokenHash = hashResetToken(token);
  const row = db.prepare(`
    SELECT email FROM aj_password_resets
    WHERE code_hash = ? AND expires_at > ? AND used = 0
  `).get(tokenHash, now);
  if (!row) return null;
  db.prepare(`
    UPDATE aj_password_resets SET used = 1 WHERE code_hash = ?
  `).run(tokenHash);
  const user = db.prepare("SELECT id FROM aj_users WHERE email = ? AND disabled = 0").get(row.email);
  return user ? user.id : null;
}

// Request a reset token (rate-limited per email/IP)
router.post("/password-reset/request", requireSameOrigin, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return jsonError(res, 400, "Enter a valid email address.");
  }

  const user = db.prepare("SELECT id FROM aj_users WHERE email = ? AND disabled = 0").get(email);
  if (!user) {
    return jsonError(res, 404, "Email address not found in the database.");
  }

  // Rate limit: max 5 requests per email per hour
  const recentCount = db.prepare(`
    SELECT COUNT(*) as cnt FROM aj_password_resets
    WHERE email = ? AND created_at > ?
  `).get(email, Date.now() - 60 * 60 * 1000).cnt;
  if (recentCount >= 5) {
    return jsonError(res, 429, "Too many reset requests. Please wait before trying again.");
  }

  const token = generateResetToken();
  saveResetToken(email, token);

  return res.json({
    success: true,
    message: "Email verified successfully. Set your new password.",
    token
  });
});

// Reset password with valid token
router.post("/password-reset", requireSameOrigin, (req, res) => {
  const token = req.body?.token;
  const password = req.body?.password;
  const confirmPassword = req.body?.confirmPassword;

  if (!token || typeof token !== "string") {
    return jsonError(res, 400, "Reset token is required.");
  }
  if (!validPassword(password)) {
    return jsonError(res, 400, "Use a password of at least 8 characters.");
  }
  if (password !== confirmPassword) {
    return jsonError(res, 400, "Passwords do not match.");
  }

  const userId = consumeResetToken(token);
  if (!userId) {
    return jsonError(res, 400, "Invalid or expired reset token.");
  }

  const salt = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE aj_users SET password_salt = ?, password_hash = ? WHERE id = ?
      `).run(salt, passwordHash(password, salt), userId);
      // Invalidate all existing sessions
      db.prepare("DELETE FROM aj_sessions WHERE user_id = ?").run(userId);
    })();
    return res.json({ success: true, message: "Password successfully changed. You may now log in." });
  } catch (error) {
    console.error("[AJ PASSWORD RESET]", error?.message);
    return jsonError(res, 500, "Unable to reset password.");
  }
});

router.requireAdmin = function requireAdminAccess(req, res, next) {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  if (!isPlatformAdmin(user.id)) return jsonError(res, 403, "Administrator access required.");
  req.ajUser = user;
  next();
};

router.requireFeature = function requireFeature(feature) {
  return function featureAccess(req, res, next) {
    const user = currentUser(req);
    if (!user) return jsonError(res, 401, "Sign in required.");
    req.ajUser = user;
    if (isPlatformAdmin(user.id)) return next();
    const access = getUserAccess(user);
    if (!Array.isArray(access.features) || !access.features.includes(feature)) {
      return jsonError(res, 403, "This feature is not assigned to your account.");
    }
    next();
  };
};

router.requireBroker = function requireBroker(broker) {
  const normalized = normalizeBrokerId(broker);
  return function brokerAccess(req, res, next) {
    const user = currentUser(req);
    if (!user) return jsonError(res, 401, "Sign in required.");
    req.ajUser = user;
    if (!normalized) {
      return jsonError(res, 400, "Unknown broker.");
    }
    if (isPlatformAdmin(user.id)) return next();
    const access = getUserAccess(user);
    if (
      !Array.isArray(access.brokers) ||
      !access.brokers.includes(normalized)
    ) {
      return jsonError(res, 403, "This broker is not assigned to your account.");
    }
    next();
  };
};

router.requireBrokerFromPath = function requireBrokerFromPath(req, res, next) {
  const segments = String(req.path || "").split("/").filter(Boolean);
  const broker = normalizeBrokerId(segments[0] || "");
  if (!broker) {
    return jsonError(res, 404, "Unknown broker resource.");
  }
  return router.requireBroker(broker)(req, res, next);
};

router.post("/ws-ticket", requireSameOrigin, (req, res) => {
  const user = currentUser(req);
  const sessionToken = getCookie(req, SESSION_COOKIE);
  if (!user || !sessionToken) {
    return jsonError(res, 401, "An authenticated AJ session is required.");
  }

  const now = Date.now();
  for (const [key, ticket] of websocketTickets) {
    if (!ticket || ticket.expiresAt <= now) websocketTickets.delete(key);
  }
  while (websocketTickets.size >= 5000) {
    const oldest = websocketTickets.keys().next().value;
    if (oldest === undefined) break;
    websocketTickets.delete(oldest);
  }

  const ticket = crypto.randomBytes(32).toString("base64url");
  websocketTickets.set(hashToken(ticket), {
    userId: user.id,
    sessionTokenHash: hashToken(sessionToken),
    expiresAt: now + 30_000
  });

  res.set("Cache-Control", "no-store");
  return res.json({ success: true, ticket, expiresInMs: 30_000 });
});
// Reuse the exact aj_session cookie + SQLite session validation used by HTTP routes.
router.authenticateWebSocket = function authenticateWebSocket(req) {
  const origin = String(req.headers?.origin || "");
  if (!isAllowedBrowserOrigin(origin, req.headers?.host)) return null;

  // Browser WebSocket subprotocols carry only a short-lived, one-use ticket.
  // Never log this header or the ticket value.
  const offeredProtocols = String(req.headers?.["sec-websocket-protocol"] || "")
    .split(",").map(value => value.trim()).filter(Boolean);
  const ticketProtocol = offeredProtocols.find(value => value.startsWith("aj-ticket."));
  if (ticketProtocol) {
    const ticketValue = ticketProtocol.slice("aj-ticket.".length);
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(ticketValue)) return null;

    const ticketKey = hashToken(ticketValue);
    const ticket = websocketTickets.get(ticketKey);
    websocketTickets.delete(ticketKey);
    const now = Date.now();
    if (!ticket || ticket.expiresAt <= now) return null;

    // Re-check the original SQLite session at consumption time. A logout,
    // expiry, or disabled user invalidates an already-issued ticket.
    const row = db.prepare(`
      SELECT u.id, u.email, u.role
      FROM aj_sessions s
      JOIN aj_users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.user_id = ? AND s.expires_at > ? AND u.disabled = 0
    `).get(ticket.sessionTokenHash, ticket.userId, now);
    return row || null;
  }

  // Compatibility path for existing clients that still send aj_session.
  return currentUser(req);
};

router.canAccessBroker = function canAccessBroker(user, broker) {
  const normalized = normalizeBrokerId(broker);
  if (!user || !normalized) return false;
  if (isPlatformAdmin(user.id)) return true;
  const access = getUserAccess(user);
  return Array.isArray(access.brokers) &&
    access.brokers.includes(normalized);
};

// Shared execution-scope resolver. Execution routes use this process-wide auth
// database connection so scoped requests do not open a second read-only SQLite
// connection against the live WAL database.
router.resolveExecutionScope = function resolveExecutionScope({ userId, requestedTenant = "", broker = "" } = {}) {
  const id = String(userId ?? "").trim();
  if (!id) throw Object.assign(new Error("Sign in required."), { code: "AUTHENTICATION_REQUIRED", httpStatus: 401 });
  const role = platformRole(id)?.role ?? "";
  const platformAdmin = ["primary_admin", "secondary_admin"].includes(String(role).toLowerCase());
  const selectedTenant = String(requestedTenant ?? "").trim();
  let tenantId = "platform";
  let membershipRole = "platform_admin";
  let brokers = [...VALID_BROKERS];
  let features = [...VALID_FEATURES];

  if (platformAdmin) {
    if (selectedTenant) {
      const tenant = db.prepare("SELECT id FROM aj_tenants WHERE id = ? AND status = 'active'").get(selectedTenant);
      if (!tenant) throw Object.assign(new Error("Selected tenant is not active or does not exist."), { code: "TENANT_NOT_FOUND", httpStatus: 404 });
      tenantId = String(tenant.id);
    }
  } else {
    const membership = selectedTenant
      ? db.prepare(`
          SELECT m.tenant_id, m.role
          FROM aj_tenant_memberships m
          JOIN aj_tenants t ON t.id = m.tenant_id
          WHERE m.user_id = ? AND m.tenant_id = ? AND m.status = 'active' AND t.status = 'active'
          LIMIT 1
        `).get(id, selectedTenant)
      : activeTenantMembership(id);
    if (!membership) throw Object.assign(new Error("An active tenant membership is required."), { code: "TENANT_MEMBERSHIP_REQUIRED", httpStatus: 403 });
    tenantId = String(membership.tenant_id);
    membershipRole = String(membership.role);
    const access = db.prepare("SELECT brokers_json, features_json FROM aj_tenant_access WHERE tenant_id = ? AND user_id = ?").get(tenantId, id);
    if (!access) throw Object.assign(new Error("Execution access has not been assigned to this user."), { code: "EXECUTION_ACCESS_NOT_ASSIGNED", httpStatus: 403 });
    try {
      brokers = JSON.parse(access.brokers_json);
      features = JSON.parse(access.features_json);
    } catch {
      throw Object.assign(new Error("User execution access policy is invalid."), { code: "INVALID_EXECUTION_ACCESS_POLICY", httpStatus: 403 });
    }
    if (!Array.isArray(brokers) || !Array.isArray(features)) throw Object.assign(new Error("User execution access policy is invalid."), { code: "INVALID_EXECUTION_ACCESS_POLICY", httpStatus: 403 });
  }

  const normalizedBroker = String(broker ?? "").trim().toLowerCase();
  if (normalizedBroker && !brokers.includes(normalizedBroker)) {
    throw Object.assign(new Error("This broker is not assigned to your account."), { code: "BROKER_ACCESS_DENIED", httpStatus: 403 });
  }
  return { userId: id, tenantId, membershipRole, platformAdmin, brokers, features };
};

router.requireAuth = function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  req.ajUser = user;
  next();
};

router.requirePlatformAdmin = function requirePlatformAdmin(req, res, next) {
  const user = req.ajUser || currentUser(req);
  if (!user) return jsonError(res, 401, "Sign in required.");
  if (!isPlatformAdmin(user.id)) return jsonError(res, 403, "Platform Administrator access required.");
  req.ajUser = user;
  next();
};

router.isPrimaryAdmin = userId => platformRole(String(userId))?.role === "primary_admin";

export default router;

