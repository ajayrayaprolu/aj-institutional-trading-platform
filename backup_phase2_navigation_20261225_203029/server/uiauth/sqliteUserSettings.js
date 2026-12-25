// File : server/uiauth/sqliteUserSettings.js
// SQLite-backed, encrypted user/tenant settings. Requires AJ_CONFIG_ENCRYPTION_KEY
// as 64 hex chars (32 bytes) or base64 encoding of exactly 32 bytes.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const dbPath = path.join(process.cwd(), 'server', 'uiauth', 'data', 'aj-auth.sqlite');
let db;
function database() {
  if (!db) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(`CREATE TABLE IF NOT EXISTS aj_user_settings (
      scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, setting_group TEXT NOT NULL,
      setting_key TEXT NOT NULL, value_ciphertext TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      PRIMARY KEY(scope_type, scope_id, setting_group, setting_key)
    );
    CREATE TABLE IF NOT EXISTS aj_settings_migrations (
      migration_key TEXT PRIMARY KEY, completed_at TEXT NOT NULL, imported_count INTEGER NOT NULL
    );`);
  }
  return db;
}
function keyBytes() {
  const raw = String(process.env.AJ_CONFIG_ENCRYPTION_KEY || '').trim();
  if (!raw) throw new Error('AJ_CONFIG_ENCRYPTION_KEY is required; refusing to store settings without encryption.');
  let key;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) key = Buffer.from(raw, 'hex');
  else key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('AJ_CONFIG_ENCRYPTION_KEY must encode exactly 32 bytes (64 hex chars or base64).');
  return key;
}
function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join(':');
}
function decrypt(payload) {
  const [version, iv64, tag64, data64] = String(payload).split(':');
  if (version !== 'v1' || !iv64 || !tag64 || !data64) throw new Error('Unknown encrypted settings format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(), Buffer.from(iv64, 'base64'));
  decipher.setAuthTag(Buffer.from(tag64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data64, 'base64')), decipher.final()]).toString('utf8');
}
export function scopeForRequest(req, { allowPlatformSelection = false } = {}) {
  const user = req.ajUser || req.user || {};
  const userId = String(user.id ?? user.userId ?? '').trim();
  if (!userId) throw new Error('Authenticated user identity is missing; refusing unscoped settings access.');
  const dbi = database();
  let membership = user.tenantMembership || user.tenantMemberships?.[0] || null;
  if (!membership) {
    try { membership = dbi.prepare(`SELECT m.tenant_id AS tenantId, m.role FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at LIMIT 1`).get(userId) || null; } catch {}
  }
  let platformAdmin = String(user.role || '').toLowerCase() === 'admin';
  try {
    const role = dbi.prepare('SELECT role FROM aj_platform_roles WHERE user_id=?').get(userId)?.role;
    if (['primary_admin','secondary_admin'].includes(String(role || '').toLowerCase())) platformAdmin = true;
  } catch {}
  if (platformAdmin) {
    const requested = allowPlatformSelection ? String(req.query?.tenantId ?? req.body?.tenantId ?? '').trim() : '';
    return requested ? { type: 'tenant', id: requested } : { type: 'platform', id: 'platform' };
  }
  const tenantId = String(membership?.tenantId ?? membership?.tenant_id ?? user.tenantId ?? user.tenant_id ?? '').trim();
  if (tenantId) return { type: 'tenant', id: tenantId };
  return { type: 'user', id: userId };
}
export function getSettings(scope, group) {
  const rows = database().prepare('SELECT setting_key, value_ciphertext FROM aj_user_settings WHERE scope_type=? AND scope_id=? AND setting_group=?').all(scope.type, scope.id, group);
  const out = {};
  for (const row of rows) out[row.setting_key] = decrypt(row.value_ciphertext);
  return out;
}
export function getSetting(scope, group, key) {
  const row = database().prepare('SELECT value_ciphertext FROM aj_user_settings WHERE scope_type=? AND scope_id=? AND setting_group=? AND setting_key=?').get(scope.type, scope.id, group, key);
  return row ? decrypt(row.value_ciphertext) : null;
}
export function setSettings(scope, group, values, { preserveBlank = true } = {}) {
  const d = database();
  const upsert = d.prepare(`INSERT INTO aj_user_settings(scope_type,scope_id,setting_group,setting_key,value_ciphertext,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(scope_type,scope_id,setting_group,setting_key) DO UPDATE SET value_ciphertext=excluded.value_ciphertext, updated_at=excluded.updated_at`);
  const tx = d.transaction(() => {
    for (const [key, value] of Object.entries(values || {})) {
      if (typeof value !== 'string') throw new Error(`Setting ${key} must be text.`);
      if (preserveBlank && !value.trim()) continue;
      if (!value.trim()) { d.prepare('DELETE FROM aj_user_settings WHERE scope_type=? AND scope_id=? AND setting_group=? AND setting_key=?').run(scope.type, scope.id, group, key); continue; }
      upsert.run(scope.type, scope.id, group, key, encrypt(value), new Date().toISOString());
    }
  });
  tx();
  return getSettings(scope, group);
}
export function deleteSettings(scope, group, keys) {
  const d = database();
  const del = d.prepare('DELETE FROM aj_user_settings WHERE scope_type=? AND scope_id=? AND setting_group=? AND setting_key=?');
  const tx = d.transaction(() => { for (const key of keys) del.run(scope.type, scope.id, group, key); });
  tx();
  return getSettings(scope, group);
}
export function hasMigration(key) { return Boolean(database().prepare('SELECT 1 FROM aj_settings_migrations WHERE migration_key=?').get(key)); }
export function markMigration(key, count) { database().prepare('INSERT INTO aj_settings_migrations(migration_key,completed_at,imported_count) VALUES(?,?,?) ON CONFLICT(migration_key) DO NOTHING').run(key, new Date().toISOString(), count); }
export function importSettingsIfAbsent(scope, group, values) {
  const d = database(); let count = 0;
  const insert = d.prepare('INSERT OR IGNORE INTO aj_user_settings(scope_type,scope_id,setting_group,setting_key,value_ciphertext,updated_at) VALUES(?,?,?,?,?,?)');
  const tx = d.transaction(() => { for (const [key, value] of Object.entries(values || {})) if (typeof value === 'string' && value.trim()) count += insert.run(scope.type, scope.id, group, key, encrypt(value), new Date().toISOString()).changes; });
  tx(); return count;
}
