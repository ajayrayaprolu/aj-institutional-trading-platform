//===================================================================================================
// server/utils/historyFallbackScope.js
// Read-only candle-history fallback for users who do not have the fallback broker assigned.
// Uses the user's own scoped session when it exists, otherwise a platform-admin scoped session.
// Only Fyers and INDstocks are allowed here, and only the history fallback call sites use this module.
//====================================================================================================
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";

const DB_PATH = path.join(process.cwd(), "server", "uiauth", "data", "aj-auth.sqlite");
const ALLOWED_BROKERS = new Set(["indstocks", "fyers"]);
const LOG_EVERY_MS = 10 * 60 * 1000;
const lastLogAt = new Map();

function logThrottled(key, level, message) {
    const now = Date.now();
    if (now - (lastLogAt.get(key) ?? 0) < LOG_EVERY_MS) return;
    lastLogAt.set(key, now);
    console[level](message);
}

function platformAdminUserIds() {
    const override = String(process.env.AJ_HISTORY_FALLBACK_USER_ID ?? "").trim();
    if (override) return [override];
    if (!fs.existsSync(DB_PATH)) return [];
    const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
    try {
        const rows = db.prepare("SELECT user_id, role FROM aj_platform_roles").all();
        const roleOf = row => String(row.role ?? "").toLowerCase().replace(/[\s-]+/g, "_");
        return [
            ...rows.filter(row => roleOf(row) === "primary_admin"),
            ...rows.filter(row => roleOf(row) === "secondary_admin")
        ].map(row => String(row.user_id));
    } finally {
        db.close();
    }
}

export function resolveHistoryFallbackScope(broker) {
    const name = String(broker ?? "").toLowerCase();
    if (!ALLOWED_BROKERS.has(name)) {
        throw Object.assign(new Error("History fallback is not enabled for this broker."), { httpStatus: 403, code: "HISTORY_FALLBACK_NOT_ALLOWED" });
    }
    for (const userId of platformAdminUserIds()) {
        const scope = {
            tenantId: "platform",
            userId,
            accountKey: "primary",
            platformAdmin: true,
            brokers: [name],
            credentialScope: { type: "platform", id: "platform" }
        };
        let session = null;
        try { session = getScopedBrokerSession(scope, name); } catch { session = null; }
        if (session) {
            logThrottled(`use:${name}`, "log", `[HISTORY FALLBACK] ${name}: using the platform session for read-only candle history.`);
            return scope;
        }
    }
    logThrottled(`none:${name}`, "warn", `[HISTORY FALLBACK] ${name}: no platform session found. A platform admin must log in to ${name} once.`);
    throw Object.assign(new Error(`No platform ${name} session is available for the history fallback.`), { httpStatus: 503, code: "HISTORY_FALLBACK_UNAVAILABLE" });
}

export function scopeForHistoryFallback(broker, resolveOwnScope) {
    const name = String(broker ?? "").toLowerCase();
    try {
        const own = resolveOwnScope();
        if (own && getScopedBrokerSession(own, name)) return own;
    } catch {
        // The user has no own access to this broker; use the platform session below.
    }
    return resolveHistoryFallbackScope(name);
}

//======================================================
// BACKGROUND SYNC SCOPE (Alice Blue candle refresh only)
// The sync worker has no signed-in user. It may use the platform admin's scoped session for READ-ONLY candle refresh.
//======================================================
const SYNC_ALLOWED_BROKERS = new Set(["aliceblue"]);
const syncScopeCache = new Map();

export function resolveBackgroundSyncScope(broker) {
    const name = String(broker ?? "").toLowerCase();
    if (!SYNC_ALLOWED_BROKERS.has(name)) {
        throw Object.assign(new Error("Background sync is not enabled for this broker."), { httpStatus: 403, code: "BACKGROUND_SYNC_NOT_ALLOWED" });
    }
    const cached = syncScopeCache.get(name);
    if (cached && Date.now() - cached.at < 60000) return cached.scope;
    for (const userId of platformAdminUserIds()) {
        const scope = {
            tenantId: "platform",
            userId,
            accountKey: "primary",
            platformAdmin: true,
            brokers: [name],
            credentialScope: { type: "platform", id: "platform" }
        };
        let session = null;
        try { session = getScopedBrokerSession(scope, name); } catch { session = null; }
        if (session) {
            syncScopeCache.set(name, { at: Date.now(), scope });
            logThrottled(`sync:${name}`, "log", `[BACKGROUND SYNC] ${name}: using the platform session for read-only candle refresh.`);
            return scope;
        }
    }
    syncScopeCache.delete(name);
    throw Object.assign(new Error(`No platform ${name} session is available for background sync.`), { httpStatus: 503, code: "BACKGROUND_SYNC_UNAVAILABLE" });
}