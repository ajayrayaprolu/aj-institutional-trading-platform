// File : server/brokerexecution/readonlyBrokerRoutes.js
//==================================
// server\brokerexecution\readonlyBrokerRoute.js
//=================================
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import axios from "axios";
import { getFullAccessToken, isLoggedIn as isFyersLoggedIn } from "../fyers/token.js";
import { getScopedBrokerSession, resolveBrokerSessionScope } from "./scopedBrokerSessions.js";
import { resolveAliceBlueToken } from "../aliceblue/symbolMaster.js";
import { getAccessToken as getIndstocksAccessToken, refreshToken as refreshIndstocksAccessToken } from "../indstocks/token.js";
import { getAccessToken as getDhanAccessToken, refreshToken as refreshDhanAccessToken } from "../dhan/token.js";


const router = express.Router();
const TIMEOUT = 10_000;
const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);
const INDEX_LABELS = [
  { key: "nifty", label: "NIFTY 50" },
  { key: "banknifty", label: "BANK NIFTY" },
  { key: "sensex", label: "SENSEX" },
];

const authDbPath=path.join(process.cwd(),"server","uiauth","data","aj-auth.sqlite");

// Resolve the log identity from the authenticated user row. Never trust an
// email/login supplied by the client request. Cache briefly because the
// verification and market-snapshot endpoints are polled frequently.
const LOG_IDENTITY_CACHE_TTL_MS = 60_000;
const logIdentityCache = new Map();
function resolveLogUserEmail(userId) {
  const id = String(userId ?? "").trim();
  if (!id || id === "unknown") return null;
  const now = Date.now();
  const cached = logIdentityCache.get(id);
  if (cached && now - cached.cachedAt < LOG_IDENTITY_CACHE_TTL_MS) return cached.email;
  try {
    if (!fs.existsSync(authDbPath)) return null;
    const db = new Database(authDbPath, { readonly: true, fileMustExist: true });
    let email = null;
    try {
      const row = db.prepare("SELECT email FROM aj_users WHERE id = ? LIMIT 1").get(id);
      email = String(row?.email ?? "").trim() || null;
    } finally {
      db.close();
    }
    logIdentityCache.set(id, { email, cachedAt: now });
    return email;
  } catch {
    return null;
  }
}
function resolveReadonlyScope(req,broker) { return resolveBrokerSessionScope(req,broker); }
/* Previous resolver retained in patch history only; never called. */
function _legacyResolveReadonlyScope(req,broker) {
  const userId=String(req.ajUser?.id ?? req.ajUser?.sub ?? "").trim();
  if(!userId) throw Object.assign(new Error("Sign in required."),{code:"AUTHENTICATION_REQUIRED",httpStatus:401});
  if(!fs.existsSync(authDbPath)) throw Object.assign(new Error("Authentication database is unavailable."),{code:"AUTH_DATABASE_UNAVAILABLE",httpStatus:503});
  const db=new Database(authDbPath,{readonly:true,fileMustExist:true});
  try {
    const platformRole=String(db.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(userId)?.role ?? "").toLowerCase();
    const platformAdmin=["primary_admin","secondary_admin"].includes(platformRole);
    let tenantId="platform", brokers=["fyers","indstocks","aliceblue","zerodha", "dhan"];
    if(platformAdmin) {
      const requested=String(req.query?.tenantId ?? req.body?.tenantId ?? "").trim();
      if(requested){ const row=db.prepare("SELECT id FROM aj_tenants WHERE id=? AND status='active'").get(requested); if(!row) throw Object.assign(new Error("Selected tenant is not active."),{code:"TENANT_NOT_FOUND",httpStatus:404}); tenantId=String(row.id); }
    } else {
      const requested=String(req.query?.tenantId ?? req.body?.tenantId ?? "").trim();
      const membership=requested ? db.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.tenant_id=? AND m.status='active' AND t.status='active' LIMIT 1").get(userId,requested) : db.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(userId);
      if(!membership) throw Object.assign(new Error("An active tenant membership is required."),{code:"TENANT_MEMBERSHIP_REQUIRED",httpStatus:403});
      tenantId=String(membership.tenant_id);
      const access=db.prepare("SELECT brokers_json FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenantId,userId);
      try{brokers=JSON.parse(access?.brokers_json ?? "[]");}catch{brokers=[];}
      if(!Array.isArray(brokers) || !brokers.includes(broker)) throw Object.assign(new Error("This broker is not assigned to your account."),{code:"BROKER_ACCESS_DENIED",httpStatus:403});
    }
    const accountKey=String(req.query?.accountKey ?? req.body?.accountKey ?? "primary").trim();
    if(!accountKey || accountKey.length>128 || /[\r\n\0]/.test(accountKey)) throw Object.assign(new Error("Invalid broker account selector."),{code:"INVALID_ACCOUNT_KEY",httpStatus:400});
    return {tenantId,userId,accountKey,platformAdmin,brokers};
  } finally { db.close(); }
}
function scopeCacheKey(scope) { return `${scope.tenantId}\0${scope.userId}\0${scope.accountKey}`; }

// ---------------------------------------------------------------------------
// Log de-duplication.
//
// The AlgoHome header polls every broker's verification endpoint on a fixed
// interval. Without de-duplication, a single disconnected broker produces a
// WARN line every 10 seconds forever, which is what was flooding backend.log.
//
// The first occurrence of an event for a scope/broker/result combination is
// written normally. Repeats within LOG_DEDUP_TTL_MS are suppressed, and the
// suppressed count is folded into the first line. When the result changes
// (for example failed -> connected), the new state is written immediately,
// so a recovery is still visible in the log.
// ---------------------------------------------------------------------------
const LOG_DEDUP_TTL_MS = 60_000;
const logDedupe = new Map();
function writeBackendLog(event) {
  try {
    const logDirectory = path.join(process.cwd(), ".logs");
    fs.mkdirSync(logDirectory, { recursive: true });
    const dedupeKey = [
      event?.event,
      event?.tenantId,
      event?.userId,
      event?.accountKey,
      event?.broker,
      event?.result,
      event?.errorCode,
      event?.source,
    ].join("|");
    const now = Date.now();
    const prior = logDedupe.get(dedupeKey);
    if (prior && now - prior.firstAt < LOG_DEDUP_TTL_MS) {
      prior.count += 1;
      prior.lastAt = now;
      return;
    }
    if (prior) {
      // TTL expired: write one summary and begin the next suppression window.
      // Do not also write a fresh event for the same continuing failure.
      fs.appendFileSync(
        path.join(logDirectory, "backend.log"),
        JSON.stringify({
          timestamp: new Date(prior.lastAt).toISOString(),
          service: "broker-readonly",
          ...event,
          repeatCount: prior.count,
          deduped: true,
        }) + "\n",
        { encoding: "utf8", flag: "a" }
      );
      logDedupe.set(dedupeKey, { firstAt: now, lastAt: now, count: 1 });
      return;
    }
    logDedupe.set(dedupeKey, { firstAt: now, lastAt: now, count: 1 });
    fs.appendFileSync(
      path.join(logDirectory, "backend.log"),
      JSON.stringify({
        timestamp: new Date().toISOString(),
        service: "broker-readonly",
        ...event,
        repeatCount: 1,
      }) + "\n",
      { encoding: "utf8", flag: "a" }
    );
  } catch {
    // Logging failures must not break broker reads or leak into normal output.
  }
}

function finite(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}
function firstFinite(...values) {
  for (const value of values) {
    const parsed = finite(value);
    if (parsed !== null) return parsed;
  }
  return null;
}
function payloadData(payload) {
  return payload?.data ?? payload?.result ?? payload;
}
function assertProviderSuccess(payload, broker) {
  const status = String(payload?.status ?? payload?.s ?? payload?.stat ?? "").toLowerCase();
  if (payload?.success === false || ["error", "failed", "not_ok", "not ok"].includes(status)) {
    throw Object.assign(new Error(`${broker} rejected the read-only API request.`), { code: "BROKER_API_REJECTED" });
  }
}
async function getJson(url, headers = {}, params = undefined) {
  const response = await axios.get(url, { headers, params, timeout: TIMEOUT, validateStatus: () => true });
  if (response.status < 200 || response.status >= 300) {
    throw Object.assign(new Error(`Broker API returned HTTP ${response.status}${response.data?.error_type || response.data?.errorType ? " (" + String(response.data.error_type ?? response.data.errorType).slice(0,120) + ")" : ""}${response.data?.message ? ": " + String(response.data.message).replace(/[\r\n]+/g, " ").slice(0,300) : ""}.`), {
      httpStatus: response.status,
      code: response.status === 401 || response.status === 403 ? "BROKER_NOT_AUTHENTICATED" : "BROKER_API_ERROR",
      providerErrorType: String(response.data?.error_type ?? response.data?.errorType ?? ""),
      providerMessage: String(response.data?.message ?? ""),
    });
  }
  return response.data;
}
async function optionalJson(url, headers, broker) {
  try {
    const payload = await getJson(url, headers);
    assertProviderSuccess(payload, broker);
    return payload;
  } catch {
    return null;
  }
}
function sumPositionPnl(rows, fieldNames) {
  if (!Array.isArray(rows)) return null;
  let total = 0;
  let found = false;
  for (const row of rows) {
    for (const field of fieldNames) {
      const value = finite(row?.[field]);
      if (value !== null) { total += value; found = true; break; }
    }
  }
  return found ? total : null;
}

async function fyersAccount(scope) {
  // AJ_SCOPED_SESSION_V2: FYERS reads must use the authenticated tenant/user
  // scope only. No legacy/global session fallback is permitted, because that
  // would silently serve another user's credentials to a tenant user.
  if (!scope?.userId || !scope?.tenantId) {
    throw Object.assign(
      new Error("FYERS account access requires an authenticated user and tenant scope."),
      { code: "BROKER_SCOPE_REQUIRED", httpStatus: 401 }
    );
  }
  if (!isFyersLoggedIn(scope)) throw Object.assign(new Error("FYERS login required for the current account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
  const authorization = getFullAccessToken(scope);
  const base = String(process.env.FYERS_API_BASE_URL || "https://api-t1.fyers.in").replace(/\/+$/, "");
  const headers = { Authorization: authorization, Accept: "application/json" };
  const [fundsPayload, positionsPayload] = await Promise.all([
    getJson(`${base}/api/v3/funds`, headers),
    optionalJson(`${base}/api/v3/positions`, headers, "FYERS"),
  ]);
  assertProviderSuccess(fundsPayload, "FYERS");
  const funds = payloadData(fundsPayload);
  const fundRows = Array.isArray(funds?.fund_limit) ? funds.fund_limit : Array.isArray(funds) ? funds : [];
  const availableRow =
    fundRows.find((row) => /available\s*balance/i.test(String(row?.title ?? ""))) ??
    fundRows.find((row) => Number(row?.id) === 10) ??
    fundRows.find((row) => /available|cash|fund/i.test(String(row?.title ?? "")));
  let balance = firstFinite(
    availableRow?.equityAmount,
    availableRow?.commodityAmount,
    availableRow?.value,
    funds?.availableBalance,
    funds?.available_balance,
    funds?.net,
    funds?.equity?.available?.live_balance
  );
  const positionRows = positionsPayload ? (payloadData(positionsPayload)?.netPositions ?? payloadData(positionsPayload)?.positions ?? []) : null;
  return { broker: "fyers", apiVerified: true, account: { availableBalance: balance, unrealizedPnl: positionRows ? sumPositionPnl(positionRows, ["unrealizedPnl", "unrealisedPnl", "unrealized_pnl", "unrealised_pnl", "unrealizedProfit", "unrealisedProfit", "unrealizedPNL", "unrealisedPNL", "unrealized_profit", "unrealised_profit"]) : null, unrealizedPnlSource: "BROKER_REPORTED_IF_AVAILABLE", positionPnl: positionRows ? sumPositionPnl(positionRows, ["pl", "pnl"]) : null, positionCount: Array.isArray(positionRows) ? positionRows.length : null }, source: "FYERS_READ_ONLY_REST", verifiedAt: new Date().toISOString() };
}

async function indstocksAccount(scope) {
  // AJ_SCOPED_SESSION_V2: INDSTOCKS reads must use the authenticated tenant/user
  // scope only. Do not fall back to a synthetic "platform" scope or a global
  // token, because that would leak another user's credentials across tenants.
  let token = "";
  let scopedTokenError = null;
  try {
    token = await getIndstocksAccessToken(scope);
  } catch (error) {
    scopedTokenError = error;
  }
  if (!token) {
    throw Object.assign(
      new Error(scopedTokenError?.message || "INDSTOCKS login required for the current account."),
      { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 }
    );
  }
  const headers = { Authorization: token, Accept: "application/json" };
  const [profilePayload, fundsPayload, positionsPayload] = await Promise.all([
    getJson("https://api.indstocks.com/user/profile", headers),
    getJson("https://api.indstocks.com/funds", headers),
    optionalJson("https://api.indstocks.com/portfolio/positions", headers, "INDSTOCKS"),
  ]);
  for (const payload of [profilePayload, fundsPayload]) assertProviderSuccess(payload, "INDSTOCKS");
  const funds = payloadData(fundsPayload) ?? {};
  const positions = positionsPayload ? payloadData(positionsPayload) : null;
  const rows = Array.isArray(positions) ? positions : Array.isArray(positions?.positions) ? positions.positions : null;
  const balance = firstFinite(funds?.detailed_avl_balance?.eq_mis, funds?.detailed_avl_balance?.eq_cnc, funds?.withdrawal_balance, funds?.sod_balance);
  const fundsPnl = firstFinite(funds?.unrealized_pnl, funds?.unrealised_pnl);
  const positionsPnl = sumPositionPnl(rows, ["unrealized_pnl", "unrealised_pnl", "unrealizedPnl", "unrealisedPnl", "unrealizedProfit", "unrealisedProfit", "unrealized_profit", "unrealised_profit"]);
  const pnl = fundsPnl ?? positionsPnl;
  const pnlSource = fundsPnl !== null ? "BROKER_REPORTED_FUNDS" : positionsPnl !== null ? "BROKER_REPORTED_POSITIONS" : null;
  return { broker: "indstocks", apiVerified: true, account: { availableBalance: balance, unrealizedPnl: pnl, unrealizedPnlSource: pnlSource, positionPnl: positionsPnl, realizedPnl: firstFinite(funds?.realized_pnl), positionCount: rows?.length ?? null }, profile: { userId: payloadData(profilePayload)?.user_id ?? null }, source: "INDSTOCKS_READ_ONLY_REST", verifiedAt: new Date().toISOString() };
}

async function aliceblueAccount(scope) {
  if (!scope?.userId || !scope?.tenantId) {
    throw Object.assign(
      new Error("Alice Blue account access requires an authenticated user and tenant scope."),
      { code: "BROKER_SCOPE_REQUIRED", httpStatus: 401 }
    );
  }

  const scopedSession = getScopedBrokerSession(scope, "aliceblue");
  if (!scopedSession?.userSession) throw Object.assign(new Error("Alice Blue login required for this tenant/user/account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
  const session = scopedSession.userSession;
  const base = String(process.env.ALICEBLUE_API_BASE_URL || "https://a3.aliceblueonline.com").replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${session}`, Accept: "application/json" };
  const [limitsPayload, positionsPayload] = await Promise.all([
    getJson(`${base}/open-api/od/v1/limits`, headers),
    optionalJson(`${base}/open-api/od/v1/positions`, headers, "ALICEBLUE"),
  ]);
  assertProviderSuccess(limitsPayload, "ALICEBLUE");
  const limits = payloadData(limitsPayload);
  const limitRow = Array.isArray(limits) ? limits[0] : Array.isArray(limits?.result) ? limits.result[0] : limits;
  const rowsValue = positionsPayload ? payloadData(positionsPayload) : null;
  const rows = Array.isArray(rowsValue) ? rowsValue : Array.isArray(rowsValue?.positions) ? rowsValue.positions : null;
  let pnl = rows ? sumPositionPnl(rows, ["unrealisedPnl", "unrealizedPnl", "unrealisedPNL", "unrealized_pnl", "unrealised_pnl"]) : null;
  let pnlSource = pnl === null ? null : "BROKER_REPORTED";
  if (pnl === null && rows) {
    const openRows = rows.filter((row) => finite(row?.netQuantity) !== null && finite(row?.netQuantity) !== 0 && finite(row?.netAveragePrice) !== null && row?.instrumentId && row?.exchange);
    if (openRows.length === 0) {
      pnl = rows.length === 0 ? 0 : null;
      pnlSource = rows.length === 0 ? "BROKER_REPORTED_EMPTY_POSITION_BOOK" : null;
    } else {
      try {
        const quoteResponse = await axios.post(`${base}/open-api/od/ChartAPIService/chart/get/multi/ohlc`, openRows.map((row) => ({ exchange: String(row.exchange).toUpperCase(), token: String(row.instrumentId) })), { headers, timeout: TIMEOUT, validateStatus: () => true });
        if (quoteResponse.status >= 200 && quoteResponse.status < 300) {
          assertProviderSuccess(quoteResponse.data, "ALICEBLUE");
          const quoteRows = payloadData(quoteResponse.data);
          if (Array.isArray(quoteRows)) {
            let total = 0;
            let complete = true;
            for (const position of openRows) {
              const quote = quoteRows.find((row) => String(row?.tk ?? row?.token ?? "") === String(position.instrumentId) && String(row?.e ?? row?.exchange ?? "").toUpperCase() === String(position.exchange).toUpperCase());
              const ltp = firstFinite(quote?.ltp, quote?.lastPrice);
              const quantity = finite(position.netQuantity);
              const average = finite(position.netAveragePrice);
              if (ltp === null || quantity === null || average === null) { complete = false; break; }
              total += quantity * (ltp - average);
            }
            if (complete) { pnl = total; pnlSource = "LOCAL_LIVE_PRICE_ESTIMATE"; }
          }
        }
      } catch {
        // The authenticated limits/positions responses still verify the account;
        // leave P&L unavailable rather than substituting a fabricated value.
      }
    }
  }
  return { broker: "aliceblue", apiVerified: true, account: { availableBalance: firstFinite(limitRow?.tradingLimit, limitRow?.availableBalance), collateral: firstFinite(limitRow?.collateralMargin), utilizedMargin: firstFinite(limitRow?.utilizedMargin), unrealizedPnl: pnl, unrealizedPnlSource: pnlSource, positionPnl: rows ? sumPositionPnl(rows, ["pnl", "realisedPnl", "realizedPnl", "unrealisedPnl", "unrealizedPnl"]) : null, positionCount: rows?.length ?? null }, source: "ALICEBLUE_OPEN_API_READ_ONLY", verifiedAt: new Date().toISOString() };
}

async function zerodhaAccount(scope) {
  if (!scope?.userId || !scope?.tenantId) {
    throw Object.assign(
      new Error("Zerodha account access requires an authenticated user and tenant scope."),
      { code: "BROKER_SCOPE_REQUIRED", httpStatus: 401 }
    );
  }
  const scopedSession = getScopedBrokerSession(scope, "zerodha");
  if (!scopedSession?.accessToken || !scopedSession?.apiKey) throw Object.assign(new Error("Zerodha login required for this tenant/user/account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
  const apiKey = scopedSession.apiKey;
  const token = scopedSession.accessToken;
  const headers = { Authorization: `token ${apiKey}:${token}`, "X-Kite-Version": "3", Accept: "application/json" };
  const [profilePayload, marginsPayload, positionsPayload] = await Promise.all([
    getJson("https://api.kite.trade/user/profile", headers),
    getJson("https://api.kite.trade/user/margins/equity", headers),
    optionalJson("https://api.kite.trade/portfolio/positions", headers, "ZERODHA"),
  ]);
  for (const payload of [profilePayload, marginsPayload]) assertProviderSuccess(payload, "ZERODHA");
  const margins = payloadData(marginsPayload) ?? {};
  const equity = margins.equity ?? margins;
  const positions = positionsPayload ? (payloadData(positionsPayload)?.net ?? []) : null;
  return { broker: "zerodha", apiVerified: true, account: { availableBalance: firstFinite(equity?.available?.live_balance, equity?.net, equity?.available?.cash), collateral: firstFinite(equity?.available?.collateral), utilizedMargin: firstFinite(equity?.utilised?.debits), unrealizedPnl: firstFinite(equity?.utilised?.m2m_unrealised, positions ? sumPositionPnl(positions, ["unrealised", "unrealizedPnl"]) : null), unrealizedPnlSource: "BROKER_REPORTED", positionPnl: positions ? sumPositionPnl(positions, ["pnl"]) : null, realizedPnl: firstFinite(equity?.utilised?.m2m_realised), positionCount: positions?.length ?? null }, profile: { userId: payloadData(profilePayload)?.user_id ?? null }, source: "ZERODHA_KITE_READ_ONLY", verifiedAt: new Date().toISOString() };
}

const responseCache = new Map();
const responseInFlight = new Map();
const ACCOUNT_CACHE_DB_PATH = path.join(process.cwd(), "server", "brokerexecution", "data", "account-snapshots.sqlite");
const ACCOUNT_CACHE_TTL_MS = Math.max(60_000, Number(process.env.AJ_ACCOUNT_CACHE_TTL_MS) || 10 * 60_000);
const ACCOUNT_CACHE_STALE_FALLBACK_MS = Math.max(ACCOUNT_CACHE_TTL_MS, Number(process.env.AJ_ACCOUNT_CACHE_STALE_FALLBACK_MS) || 15 * 60_000);
let accountCacheDbInstance = null;
function accountCacheDb() {
  if (!accountCacheDbInstance) {
    fs.mkdirSync(path.dirname(ACCOUNT_CACHE_DB_PATH), { recursive: true });
    accountCacheDbInstance = new Database(ACCOUNT_CACHE_DB_PATH);
    accountCacheDbInstance.pragma("journal_mode = WAL");
    accountCacheDbInstance.pragma("busy_timeout = 5000");
    accountCacheDbInstance.exec(`CREATE TABLE IF NOT EXISTS broker_account_snapshots (
      tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, account_key TEXT NOT NULL, broker TEXT NOT NULL,
      payload_json TEXT NOT NULL, fetched_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id,user_id,account_key,broker)
    )`);
  }
  return accountCacheDbInstance;
}
function readPersistedAccountSnapshot(broker, scope) {
  const row = accountCacheDb().prepare(`SELECT payload_json,fetched_at FROM broker_account_snapshots
    WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=?`)
    .get(scope.tenantId, scope.userId, String(scope.accountKey || "primary"), broker);
  if (!row) return null;
  try {
    const value = JSON.parse(row.payload_json);
    const fetchedAtMs = Date.parse(row.fetched_at);
    if (!Number.isFinite(fetchedAtMs) || value?.apiVerified !== true) return null;
    return { value, fetchedAt: row.fetched_at, fetchedAtMs, ageMs: Math.max(0, Date.now() - fetchedAtMs) };
  } catch { return null; }
}
function persistAccountSnapshot(broker, scope, value) {
  if (value?.apiVerified !== true) return;
  const fetchedAt = String(value.verifiedAt || new Date().toISOString());
  accountCacheDb().prepare(`INSERT INTO broker_account_snapshots (tenant_id,user_id,account_key,broker,payload_json,fetched_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(tenant_id,user_id,account_key,broker) DO UPDATE SET
    payload_json=excluded.payload_json,fetched_at=excluded.fetched_at`)
    .run(scope.tenantId, scope.userId, String(scope.accountKey || "primary"), broker, JSON.stringify(value), fetchedAt);
}
function deletePersistedAccountSnapshot(broker, scope) {
  try { accountCacheDb().prepare(`DELETE FROM broker_account_snapshots WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=?`)
    .run(scope.tenantId, scope.userId, String(scope.accountKey || "primary"), broker); } catch { /* Cache cleanup must not block logout. */ }
}
async function cachedRead(key, reader, ttlMs = ACCOUNT_CACHE_TTL_MS, authErrorTtlMs = 0) {
  const cached = responseCache.get(key);
  if (cached) {
    const cachedTtlMs = cached.error ? cached.errorTtlMs : ttlMs;
    if (Date.now() - cached.at < cachedTtlMs) {
      if (cached.error) throw cached.error;
      return cached.value;
    }
    responseCache.delete(key);
  }

  if (responseInFlight.has(key)) return responseInFlight.get(key);

  const task = Promise.resolve().then(reader).then((value) => {
    responseCache.set(key, { at: Date.now(), value });
    return value;
  }).catch((error) => {
    const status = Number(error?.httpStatus);
    const isAuthenticationFailure =
      status === 401 ||
      status === 403 ||
      error?.code === "BROKER_NOT_AUTHENTICATED";

    if (authErrorTtlMs > 0 && isAuthenticationFailure) {
      responseCache.set(key, {
        at: Date.now(),
        error,
        errorTtlMs: authErrorTtlMs,
      });
    }

    throw error;
  }).finally(() => responseInFlight.delete(key));

  responseInFlight.set(key, task);
  return task;
}

async function dhanAccount(scope) {
  // AJ_BROKER_ORCHESTRATOR:dhan - read-only account snapshot (GET /v2/fundlimit + /v2/positions) for the current tenant/user scope only.
  let token = "", scopedTokenError = null;
  try { token = await getDhanAccessToken(scope); } catch (error) { scopedTokenError = error; }
  if (!token) {
    throw Object.assign(new Error(scopedTokenError?.message || "DHAN login required for the current account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
  }
  const { getClientId } = await import("../dhan/token.js");
  const headers = { "access-token": token, "client-id": getClientId(scope), Accept: "application/json" };
  const [fundsPayload, positionsPayload] = await Promise.all([
    getJson("https://api.dhan.co/v2/fundlimit", headers),
    optionalJson("https://api.dhan.co/v2/positions", headers, "DHAN"),
  ]);
  if (fundsPayload?.errorCode) throw Object.assign(new Error(`DHAN rejected the funds request (${fundsPayload.errorCode}).`), { code: "BROKER_API_REJECTED", httpStatus: 502 });
  const rows = Array.isArray(positionsPayload) ? positionsPayload : Array.isArray(positionsPayload?.data) ? positionsPayload.data : null;
  const balance = firstFinite(fundsPayload?.availabelBalance, fundsPayload?.availableBalance, fundsPayload?.withdrawableBalance);
  const positionsPnl = sumPositionPnl(rows, ["unrealizedProfit"]);
  return { broker: "dhan", apiVerified: true, account: { availableBalance: balance, unrealizedPnl: positionsPnl, unrealizedPnlSource: positionsPnl !== null ? "BROKER_REPORTED_POSITIONS" : null, positionPnl: positionsPnl, realizedPnl: sumPositionPnl(rows, ["realizedProfit"]), positionCount: rows?.length ?? null }, profile: { userId: fundsPayload?.dhanClientId ?? null }, source: "DHAN_READ_ONLY_REST", verifiedAt: new Date().toISOString() };
}

async function accountFor(broker, scope) {
  if (broker === "fyers") return fyersAccount(scope);
  if (broker === "indstocks") return indstocksAccount(scope);
  if (broker === "dhan") return dhanAccount(scope);
  if (broker === "aliceblue") return aliceblueAccount(scope);
  if (broker === "zerodha") return zerodhaAccount(scope);
  throw Object.assign(new Error("Unsupported broker."), { code: "BROKER_NOT_SUPPORTED", httpStatus: 400 });
}

const INDSTOCKS_MARKET_DATA_API_CACHE_TTL_MS = 60 * 1000;
const INDSTOCKS_MARKET_DATA_API_RETRY_MS = 60 * 1000;
const indstocksOptionChainCaches = new Map();

// Clear only the requested tenant/user/account verification and quote cache
// after logout or reconnect. This avoids a cached 401/403 masking a new login.
export function invalidateBrokerReadonlyCache(scope, broker) {
  if (!scope?.tenantId || !scope?.userId || !BROKERS.has(String(broker || "").toLowerCase())) return;
  const normalizedBroker = String(broker).toLowerCase();
  const scopedKey = scopeCacheKey(scope);
  deletePersistedAccountSnapshot(normalizedBroker, scope);
  for (const key of responseCache.keys()) {
    if (key === `account:${normalizedBroker}:${scopedKey}` ||
        key === `market:${normalizedBroker}:${scopedKey}`) {
      responseCache.delete(key);
    }
  }
  for (const key of responseInFlight.keys()) {
    if (key === `account:${normalizedBroker}:${scopedKey}` ||
        key === `market:${normalizedBroker}:${scopedKey}`) {
      responseInFlight.delete(key);
    }
  }
  if (normalizedBroker === "indstocks") indstocksOptionChainCaches.delete(scopedKey);
}
async function marketSnapshot(broker, scope) {
  if (broker === "fyers") {
    // AJ_SCOPED_SESSION_V2: FYERS market data must use the authenticated
    // tenant/user scope only. No legacy/global session fallback is permitted,
    // because that would serve another user's credentials to this tenant.
    if (!scope?.userId || !scope?.tenantId) {
      throw Object.assign(
        new Error("FYERS market data requires an authenticated user and tenant scope."),
        { code: "BROKER_SCOPE_REQUIRED", httpStatus: 401 }
      );
    }
    if (!isFyersLoggedIn(scope)) throw Object.assign(new Error("FYERS login required for the current account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
    const symbols = "NSE:NIFTY50-INDEX,NSE:NIFTYBANK-INDEX,BSE:SENSEX-INDEX";
    const payload = await getJson("https://api-t1.fyers.in/data/quotes", { Authorization: getFullAccessToken(scope), Accept: "application/json" }, { symbols });
    assertProviderSuccess(payload, "FYERS");
    const rows = Array.isArray(payload?.d) ? payload.d : [];
    const bySymbol = new Map(rows.map((row) => [String(row?.n ?? "").toUpperCase(), row?.v ?? {}]));
    const map = [
      ["NSE:NIFTY50-INDEX", "NIFTY 50"], ["NSE:NIFTYBANK-INDEX", "BANK NIFTY"], ["BSE:SENSEX-INDEX", "SENSEX"],
    ];
    return map.map(([symbol, name]) => { const row = bySymbol.get(symbol) ?? {}; return { symbol, name, available: firstFinite(row.lp) !== null, ltp: firstFinite(row.lp), change: firstFinite(row.ch), changePercent: firstFinite(row.chp), previousClose: firstFinite(row.prev_close_price, row.prev_close), retrievedAt: new Date().toISOString(), source: "FYERS_MARKET_DATA_API" }; });
  }
  if (broker === "zerodha") {
    const scopedSession = getScopedBrokerSession(scope, "zerodha");
    if (!scopedSession?.accessToken || !scopedSession?.apiKey) throw Object.assign(new Error("Zerodha login required for this tenant/user/account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
    const headers = { Authorization: `token ${scopedSession.apiKey}:${scopedSession.accessToken}`, "X-Kite-Version": "3", Accept: "application/json" };
    const names = [
      ["NSE:NIFTY 50", "NIFTY 50"], ["NSE:NIFTY BANK", "BANK NIFTY"], ["BSE:SENSEX", "SENSEX"],
    ];

    try {
      const payload = await getJson("https://api.kite.trade/quote/ohlc?i=NSE%3ANIFTY%2050&i=NSE%3ANIFTY%20BANK&i=BSE%3ASENSEX", headers);
      assertProviderSuccess(payload, "ZERODHA");
      const data = payloadData(payload) ?? {};
      return names.map(([symbol, name]) => {
        const row = data[symbol] ?? {};
        const ltp = firstFinite(row.last_price);
        const close = firstFinite(row.ohlc?.close);
        const change = ltp !== null && close !== null ? ltp - close : null;
        return { symbol, name, available: ltp !== null, ltp, change, changePercent: change !== null && close ? change / close * 100 : null, previousClose: close, retrievedAt: new Date().toISOString(), source: "ZERODHA_MARKET_DATA_API" };
      });
    } catch (error) {
      const kiteMarketDataDenied = error?.httpStatus === 403 &&
        error?.providerErrorType === "PermissionException" &&
        /insufficient permission/i.test(error?.providerMessage ?? "");
      if (!kiteMarketDataDenied || !isFyersLoggedIn(scope)) throw error;

      // Some Zerodha API plans allow profile/account access but deny quote access.
      // Keep the dashboard’s index cards current through the already-connected
      // FYERS market-data API and identify that source in every returned quote.
      const symbols = "NSE:NIFTY50-INDEX,NSE:NIFTYBANK-INDEX,BSE:SENSEX-INDEX";
      const payload = await getJson("https://api-t1.fyers.in/data/quotes", { Authorization: getFullAccessToken(scope), Accept: "application/json" }, { symbols });
      assertProviderSuccess(payload, "FYERS");
      const rows = Array.isArray(payload?.d) ? payload.d : [];
      const bySymbol = new Map(rows.map((row) => [String(row?.n ?? "").toUpperCase(), row?.v ?? {}]));
      const fyersMap = [
        ["NSE:NIFTY50-INDEX", "NIFTY 50"], ["NSE:NIFTYBANK-INDEX", "BANK NIFTY"], ["BSE:SENSEX-INDEX", "SENSEX"],
      ];
      return fyersMap.map(([symbol, name]) => {
        const row = bySymbol.get(symbol) ?? {};
        return { symbol, name, available: firstFinite(row.lp) !== null, ltp: firstFinite(row.lp), change: firstFinite(row.ch), changePercent: firstFinite(row.chp), previousClose: firstFinite(row.prev_close_price, row.prev_close), retrievedAt: new Date().toISOString(), source: "FYERS_MARKET_DATA_API_FALLBACK" };
      });
    }
  }
  if (broker === "indstocks") {
    const now = Date.now();
    const cacheKey=scopeCacheKey(scope);
    const cache = indstocksOptionChainCaches.get(cacheKey) ?? { quotes:null,fetchedAt:0,nextAttemptAt:0 };

    if (cache.quotes && cache.nextAttemptAt > 0 && now < cache.nextAttemptAt) {
      return cache.quotes;
    }

    if (cache.quotes && now - cache.fetchedAt < INDSTOCKS_MARKET_DATA_API_CACHE_TTL_MS) {
      return cache.quotes;
    }

    const targets = [
      { key: "nifty", name: "NIFTY 50", exchange: "NSE", id: "40000001", underlying: "NIFTY" },
      { key: "banknifty", name: "BANK NIFTY", exchange: "NSE", id: "40000003", underlying: "BANKNIFTY" },
      { key: "sensex", name: "SENSEX", exchange: "BSE", id: "40000006", underlying: "SENSEX" },
    ];

    const previous = new Map(
      (cache.quotes ?? []).map((quote) => [quote.key, quote])
    );

    const unavailable = () => targets.map((item) => ({
      symbol: `${item.exchange}:${item.id}`,
      name: item.name,
      available: false,
      ltp: null,
      change: null,
      changePercent: null,
      previousClose: null,
      source: "INDSTOCKS_MARKET_DATA_API",
      freshness: "unavailable",
      quoteTimestamp: null,
      key: item.key,
    }));

    if (now < cache.nextAttemptAt) {
      return cache.quotes ?? unavailable();
    }

    // AJ_SCOPED_SESSION_V2: INDSTOCKS market data must use the authenticated
    // tenant/user scope only. No legacy/global token fallback is permitted,
    // because that would serve another user's credentials to this tenant.
    let token = "";
    let scopedTokenError = null;
    try {
      token = await getIndstocksAccessToken(scope);
    } catch (error) {
      scopedTokenError = error;
    }
    if (!token) {
      throw Object.assign(
        new Error(scopedTokenError?.message || "INDSTOCKS login required for the current account."),
        { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 }
      );
    }
    const headers = { Authorization: token, Accept: "application/json" };

    // Retry one explicit revoked/expired-token rejection per snapshot.
    // Refresh only the scope that supplied this request's token.
    let indstocksAuthRefreshAttempted = false;
    async function indstocksGetJson(url, _requestHeaders, params) {
      try {
        return await getJson(url, headers, params);
      } catch (error) {
        const providerText = [
          error?.message,
          error?.providerMessage,
          error?.providerErrorType
        ].filter(Boolean).join(" ");

        const invalidToken =
          [401, 403].includes(Number(error?.httpStatus)) &&
          /access[_ ]?token.*(incorrect|expired|revoked)|token.*(incorrect|expired|revoked)|re-authenticate/i.test(providerText);

        if (!invalidToken || indstocksAuthRefreshAttempted) throw error;

        indstocksAuthRefreshAttempted = true;
        console.warn("[INDSTOCKS TOKEN] Provider rejected the cached token; refreshing the same account scope once.");

        const freshToken = await refreshIndstocksAccessToken(scope);
        headers.Authorization = freshToken;

        // A second rejection is returned to the caller; no retry loop.
        return await getJson(url, headers, params);
      }
    }

    const refreshed = [];
    let requestFailed = false;

    for (const item of targets) {
      try {
        const expiryPayload = await indstocksGetJson(
          "https://api.indstocks.com/market/instruments/expiries",
          headers,
          { underlying: item.underlying, segment: "DERIVATIVE" }
        );
        assertProviderSuccess(expiryPayload, "INDSTOCKS");

        const expiries = payloadData(expiryPayload);
        const expiry = Array.isArray(expiries)
          ? expiries.find((value) =>
              typeof value === "string" &&
              /^\d{4}-\d{2}-\d{2}$/.test(value)
            )
          : null;

        if (!expiry) {
          throw Object.assign(
            new Error(`No valid INDSTOCKS expiry found for ${item.underlying}.`),
            { code: "INDEX_EXPIRY_UNAVAILABLE", httpStatus: 503 }
          );
        }

        const chainPayload = await indstocksGetJson(
          "https://api.indstocks.com/market/option-chain",
          headers,
          {
            exchange: item.exchange,
            segment: "INDEX",
            "underlying-scrip": item.id,
            expiry,
            strike_count: 1,
          }
        );
        assertProviderSuccess(chainPayload, "INDSTOCKS");

        const chain = payloadData(chainPayload);
        const ltp = firstFinite(chain?.underlying_ltp);

        // Prefer provider-supplied previous close; otherwise use the
        // most recent valid historical candle before today's IST session.
        const providerPreviousClose = firstFinite(
          chain?.underlying_prev_close,
          chain?.prev_close,
          chain?.previous_close,
          chain?.underlying_previous_close
        );

        let historicalPreviousClose = null;

        try {
          const endMs = Date.now();
          const startMs = endMs - 7 * 24 * 60 * 60 * 1000;
          const istDateKey = (timestampMs) => {
            const parts = new Intl.DateTimeFormat("en-GB", {
              timeZone: "Asia/Kolkata",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).formatToParts(new Date(timestampMs));
            const values = Object.fromEntries(
              parts.filter((part) => part.type !== "literal")
                .map((part) => [part.type, part.value])
            );
            return `${values.year}-${values.month}-${values.day}`;
          };

          const historyPayload = await indstocksGetJson(
            "https://api.indstocks.com/market/historical/1day",
            headers,
            {
              "scrip-codes": `${item.exchange}_${item.id}`,
              start_time: startMs,
              end_time: endMs,
            }
          );

          if (historyPayload?.success === true) {
            const historyData = historyPayload.data;
            const candles = historyData?.[`${item.exchange}_${item.id}`]?.candles;
            const todayKey = istDateKey(endMs);

            if (Array.isArray(candles)) {
              const validCandles = candles
                .map((candle) => {
                  const ts = firstFinite(candle?.ts);
                  const close = firstFinite(candle?.c);
                  if (
                    ts === null || ts <= 0 ||
                    close === null || close <= 0
                  ) return null;

                  const timestampMs = ts * 1000;
                  if (
                    !Number.isFinite(timestampMs) ||
                    timestampMs > endMs ||
                    timestampMs < startMs
                  ) return null;

                  const sessionDate = istDateKey(timestampMs);
                  if (sessionDate >= todayKey) return null;

                  return { timestampMs, sessionDate, close };
                })
                .filter(Boolean)
                .sort((a, b) => b.timestampMs - a.timestampMs);

              historicalPreviousClose = validCandles[0]?.close ?? null;
            }
          }
        } catch (historyError) {
          // Historical data is optional; preserve a valid live option-chain LTP.
          console.warn(
            `[INDSTOCKS history] ${item.name} previous-close lookup failed:`,
            String(historyError?.message ?? historyError)
          );
        }

        const previousClose = providerPreviousClose ?? historicalPreviousClose;
        const providerChange = firstFinite(
          chain?.underlying_day_change,
          chain?.day_change,
          chain?.underlying_change
        );
        const providerChangePercent = firstFinite(
          chain?.underlying_day_change_percentage,
          chain?.day_change_percentage,
          chain?.underlying_change_percentage
        );
        const change = providerChange !== null
          ? providerChange
          : ltp !== null && previousClose !== null
            ? ltp - previousClose
            : null;
        const changePercent = providerChangePercent !== null
          ? providerChangePercent
          : change !== null && previousClose !== null && previousClose > 0
            ? (change / previousClose) * 100
            : null;

        if (ltp === null || ltp <= 0) {
          throw Object.assign(
            new Error(`No valid underlying_ltp returned for ${item.name}.`),
            { code: "INDEX_LTP_UNAVAILABLE", httpStatus: 503 }
          );
        }

        refreshed.push({
          key: item.key,
          symbol: `${item.exchange}:${item.id}`,
          name: item.name,
          available: true,
          ltp,
          change,
          changePercent,
          previousClose,
          source: "INDSTOCKS_MARKET_DATA_API",
          freshness: "unverified",
          quoteTimestamp: null,
          retrievedAt: new Date().toISOString(),
          expiry,
        });
      } catch (error) {
        requestFailed = true;
        const old = previous.get(item.key);

        if (old && firstFinite(old.ltp) !== null) {
          refreshed.push({
            ...old,
            freshness: "stale",
            lastRefreshFailed: true,
          });
        } else {
          refreshed.push({
            key: item.key,
            symbol: `${item.exchange}:${item.id}`,
            name: item.name,
            available: false,
            ltp: null,
            change: null,
            changePercent: null,
            previousClose: null,
            source: "INDSTOCKS_MARKET_DATA_API",
            freshness: "unavailable",
            quoteTimestamp: null,
          });
        }

        writeBackendLog({
          level: "WARN",
          event: "option_chain_refresh_failed",
          broker: "indstocks",
          tenantId: String(scope?.tenantId ?? "unknown"),
          userId: String(scope?.userId ?? "unknown"),
          userEmail: resolveLogUserEmail(scope?.userId),
          accountKey: String(scope?.accountKey ?? "primary"),
          symbol: String(item?.name ?? item?.key ?? "unknown"),
          errorCode: String(error?.code ?? "OPTION_CHAIN_REFRESH_FAILED"),
          httpStatus: Number.isFinite(Number(error?.httpStatus))
            ? Number(error.httpStatus)
            : null,
          message: String(error?.message ?? error).replace(/[\r\n]+/g, " ").slice(0, 500)
        });
      }

      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    // Quote-only emergency fallback: keep index cards live if Indstocks
    // option-chain calls fail. Use FYERS credentials for the SAME user/tenant.
    if (
      !refreshed.every(
        (quote) => quote.available && firstFinite(quote.ltp) !== null
      ) &&
      isFyersLoggedIn(scope)
    ) {
      try {
        const symbols =
          "NSE:NIFTY50-INDEX,NSE:NIFTYBANK-INDEX,BSE:SENSEX-INDEX";

        const fyersPayload = await getJson(
          "https://api-t1.fyers.in/data/quotes",
          {
            Authorization: getFullAccessToken(scope),
            Accept: "application/json",
          },
          { symbols }
        );

        assertProviderSuccess(fyersPayload, "FYERS");

        const rows = Array.isArray(fyersPayload?.d)
          ? fyersPayload.d
          : [];

        const bySymbol = new Map(
          rows.map((row) => [
            String(row?.n ?? "").toUpperCase(),
            row?.v ?? {},
          ])
        );

        const fallbackSpecs = {
          nifty: "NSE:NIFTY50-INDEX",
          banknifty: "NSE:NIFTYBANK-INDEX",
          sensex: "BSE:SENSEX-INDEX",
        };

        const merged = refreshed.map((quote) => {
          // Keep a valid Indstocks quote rather than replacing it.
          if (
            quote.available &&
            firstFinite(quote.ltp) !== null
          ) {
            return quote;
          }

          const symbol = fallbackSpecs[quote.key];
          const row = symbol ? bySymbol.get(symbol) : null;
          const ltp = firstFinite(row?.lp);

          if (ltp === null || ltp <= 0) return quote;

          return {
            ...quote,
            symbol,
            available: true,
            ltp,
            change: firstFinite(row?.ch),
            changePercent: firstFinite(row?.chp),
            previousClose: firstFinite(
              row?.prev_close_price,
              row?.prev_close
            ),
            source: "FYERS_MARKET_DATA_API_FALLBACK",
            freshness: "live",
            quoteTimestamp: null,
            retrievedAt: new Date().toISOString(),
          };
        });

        if (
          merged.some(
            (quote) =>
              quote.available && firstFinite(quote.ltp) !== null
          )
        ) {
          indstocksOptionChainCaches.set(cacheKey, {
            quotes: merged,
            fetchedAt: Date.now(),
            // Keep retrying Indstocks later without hammering its API.
            nextAttemptAt:
              Date.now() + INDSTOCKS_MARKET_DATA_API_RETRY_MS,
          });

          console.warn(
            "[FYERS index quote fallback] Serving available same-scope index quotes; Indstocks option-chain refresh remains separate."
          );

          return merged;
        }
      } catch (fallbackError) {
        console.warn(
          "[FYERS index quote fallback] Failed:",
          String(fallbackError?.message ?? fallbackError)
        );
      }
    }
    const hasValidPrice = refreshed.some(
      (quote) => quote.available && firstFinite(quote.ltp) !== null
    );

    if (hasValidPrice) {
      indstocksOptionChainCaches.set(cacheKey, {
        quotes: refreshed,
        fetchedAt: Date.now(),
        nextAttemptAt: requestFailed ? Date.now() + INDSTOCKS_MARKET_DATA_API_RETRY_MS : 0,
      });
    } else {
      indstocksOptionChainCaches.set(cacheKey, {
        quotes: cache.quotes ?? null,
        fetchedAt: cache.fetchedAt,
        nextAttemptAt: Date.now() + INDSTOCKS_MARKET_DATA_API_RETRY_MS,
      });

      if (cache.quotes) return cache.quotes;
    }

    return refreshed;
  }
  if (broker === "aliceblue") {
    const scopedSession = getScopedBrokerSession(scope, "aliceblue");
    if (!scopedSession?.userSession) throw Object.assign(new Error("Alice Blue login required for this tenant/user/account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
    const tokenPairs = [
      ["nifty", "NSE", "NIFTY 50", "NIFTY 50"], ["banknifty", "NSE", "NIFTY BANK", "BANK NIFTY"], ["sensex", "BSE", "SENSEX", "SENSEX"],
    ];
    const instruments = tokenPairs.map(([key, exchange, symbol, name]) => ({ key, exchange, token: resolveAliceBlueToken(exchange, symbol), name })).filter((x) => x.token);
    if (!instruments.length) throw Object.assign(new Error("Alice Blue index contracts are not loaded in the contract master."), { code: "INDEX_INSTRUMENTS_UNAVAILABLE", httpStatus: 503 });
    const response = await axios.post("https://a3.aliceblueonline.com/open-api/od/ChartAPIService/chart/get/multi/ohlc", instruments.map(({ exchange, token }) => ({ exchange, token: String(token) })), { headers: { Authorization: `Bearer ${scopedSession.userSession}`, Accept: "application/json", "Content-Type": "application/json" }, timeout: TIMEOUT, validateStatus: () => true });
    if (response.status === 429 && scope.brokers.includes("fyers") && isFyersLoggedIn(scope)) {
      console.warn("[ALICEBLUE quotes] Provider rate limit reached; using the verified FYERS index snapshot.");
      const symbols = "NSE:NIFTY50-INDEX,NSE:NIFTYBANK-INDEX,BSE:SENSEX-INDEX";
      const fallbackPayload = await getJson("https://api-t1.fyers.in/data/quotes", { Authorization: getFullAccessToken(scope), Accept: "application/json" }, { symbols });
      assertProviderSuccess(fallbackPayload, "FYERS");
      const fallbackRows = Array.isArray(fallbackPayload?.d) ? fallbackPayload.d : [];
      const fallbackBySymbol = new Map(fallbackRows.map((row) => [String(row?.n ?? "").toUpperCase(), row?.v ?? {}]));
      return [
        ["NSE:NIFTY50-INDEX", "NIFTY 50"], ["NSE:NIFTYBANK-INDEX", "BANK NIFTY"], ["BSE:SENSEX-INDEX", "SENSEX"],
      ].map(([symbol, name]) => {
        const row = fallbackBySymbol.get(symbol) ?? {};
        return { symbol, name, available: firstFinite(row.lp) !== null, ltp: firstFinite(row.lp), change: firstFinite(row.ch), changePercent: firstFinite(row.chp), previousClose: firstFinite(row.prev_close_price, row.prev_close), retrievedAt: new Date().toISOString(), source: "FYERS_MARKET_DATA_API_FALLBACK" };
      });
    }
    if (response.status < 200 || response.status >= 300) throw Object.assign(new Error(`Alice Blue market quote returned HTTP ${response.status}.`), { httpStatus: response.status, code: response.status === 401 || response.status === 403 ? "BROKER_NOT_AUTHENTICATED" : "BROKER_API_ERROR" });
    assertProviderSuccess(response.data, "ALICEBLUE");
    const rows = payloadData(response.data);
    const result = Array.isArray(rows) ? rows : [];
    return instruments.map((instrument) => { const row = result.find((x) => String(x?.tk ?? x?.token ?? "") === String(instrument.token) && String(x?.e ?? x?.exchange ?? "").toUpperCase() === instrument.exchange) ?? {}; const ltp = firstFinite(row.ltp, row.lastPrice); const close = firstFinite(row.close, row.c, row.prev_close, row.prevClose, row.prev_close_price, row.prevClosePrice, row.previousClose, row.previous_close); const change = ltp !== null && close !== null ? ltp - close : null; return { symbol: `${instrument.exchange}|${instrument.token}`, name: instrument.name, available: ltp !== null, ltp, change, changePercent: change !== null && close ? change / close * 100 : null, previousClose: close, retrievedAt: new Date().toISOString(), source: "ALICEBLUE_MARKET_DATA_API" }; });
  }
  throw Object.assign(new Error("Unsupported broker."), { code: "BROKER_NOT_SUPPORTED", httpStatus: 400 });
}

router.get("/:broker", async (req, res) => {
  const broker = String(req.params.broker ?? "").toLowerCase();
  if (!BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "Unsupported broker." });

  let scopeForLog = null;
  const startedAt = Date.now();

  try {
    const scope = resolveReadonlyScope(req, broker);
    scopeForLog = scope;
    const persisted = readPersistedAccountSnapshot(broker, scope);
    if (persisted && persisted.ageMs < ACCOUNT_CACHE_TTL_MS) {
      return res.set("Cache-Control", "private, no-store").json({
        success: true, ...persisted.value,
        cache: { source: "sqlite", stale: false, ageMs: persisted.ageMs, ttlMs: ACCOUNT_CACHE_TTL_MS, fetchedAt: persisted.fetchedAt },
      });
    }

    try {
      const result = await cachedRead(
        `account:${broker}:${scopeCacheKey(scope)}`,
        async () => {
          const fresh = await accountFor(broker, scope);
          persistAccountSnapshot(broker, scope, fresh);
          return fresh;
        },
        ACCOUNT_CACHE_TTL_MS,
        15_000
      );
      writeBackendLog({
        level: "INFO", event: "broker_account_verification", userId: scope.userId,
        userEmail: resolveLogUserEmail(scope.userId), tenantId: scope.tenantId,
        accountKey: scope.accountKey, broker, result: result?.apiVerified === true ? "connected" : "unverified",
        apiVerified: result?.apiVerified === true, durationMs: Date.now() - startedAt,
      });
      const latest = readPersistedAccountSnapshot(broker, scope);
      return res.set("Cache-Control", "private, no-store").json({
        success: true, ...result,
        cache: { source: "sqlite", stale: false, ageMs: 0, ttlMs: ACCOUNT_CACHE_TTL_MS, fetchedAt: latest?.fetchedAt ?? result?.verifiedAt ?? null },
      });
    } catch (error) {
      const status = Number(error?.httpStatus);
      const authFailure = status === 401 || status === 403 || error?.code === "BROKER_NOT_AUTHENTICATED";
      const stale = readPersistedAccountSnapshot(broker, scope);
      if (!authFailure && stale && stale.ageMs <= ACCOUNT_CACHE_STALE_FALLBACK_MS) {
        writeBackendLog({
          level: "WARN", event: "broker_account_cache_fallback", userId: scope.userId,
          userEmail: resolveLogUserEmail(scope.userId), tenantId: scope.tenantId,
          accountKey: scope.accountKey, broker, result: "stale_cache_served", apiVerified: true,
          errorCode: String(error?.code ?? "BROKER_READ_FAILED"), durationMs: Date.now() - startedAt,
        });
        return res.set("Cache-Control", "private, no-store").json({
          success: true, ...stale.value, stale: true,
          cache: { source: "sqlite", stale: true, ageMs: stale.ageMs, ttlMs: ACCOUNT_CACHE_TTL_MS, fetchedAt: stale.fetchedAt, refreshError: String(error?.code ?? "BROKER_READ_FAILED") },
        });
      }
      throw error;
    }
  } catch (error) {
    const status = Number(error?.httpStatus ?? 502);
    writeBackendLog({
      level: status >= 500 ? "ERROR" : "WARN", event: "broker_account_verification",
      userId: scopeForLog?.userId ?? String(req.ajUser?.id ?? req.ajUser?.sub ?? "unknown"),
      userEmail: resolveLogUserEmail(scopeForLog?.userId ?? req.ajUser?.id ?? req.ajUser?.sub),
      tenantId: scopeForLog?.tenantId ?? "unresolved", accountKey: scopeForLog?.accountKey ?? "primary",
      broker, result: "failed", apiVerified: false, httpStatus: status,
      errorCode: String(error?.code ?? "BROKER_READ_FAILED"),
      message: String(error?.message ?? "Broker account verification failed.").replace(/[\r\n]+/g, " ").slice(0, 300),
      durationMs: Date.now() - startedAt,
    });
    return res.status(status).set("Cache-Control", "private, no-store").json({
      success: false, broker, apiVerified: false, code: String(error?.code ?? "BROKER_READ_FAILED"),
      message: status >= 500 ? "Broker account verification failed. Check the broker session and server diagnostics." : String(error?.message ?? "Broker account verification failed."),
    });
  }
});

router.get("/:broker/market-snapshot", async (req, res) => {
  const broker = String(req.params.broker ?? "").toLowerCase();
  if (!BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "Unsupported broker." });

  let scopeForLog = null;
  const startedAt = Date.now();

  try {
    const scope = resolveReadonlyScope(req, broker);
    scopeForLog = scope;

    const quotes = await cachedRead(
      `market:${broker}:${scopeCacheKey(scope)}`,
      () => marketSnapshot(broker, scope),
      5_000
    );

    const sources = [...new Set(quotes.map((quote) => quote?.source).filter(Boolean))];
    const source = sources.length === 1
      ? sources[0]
      : sources.length
        ? "MIXED_MARKET_DATA_APIS"
        : `${broker.toUpperCase()}_MARKET_DATA_API`;

    const unavailable = quotes.filter((quote) => quote?.available !== true).map((quote) => String(quote?.name ?? quote?.symbol ?? "unknown"));

    if (unavailable.length || quotes.length === 0) {
      writeBackendLog({
        level: "WARN",
        event: "market_snapshot_partial",
        userId: scope.userId,
        userEmail: resolveLogUserEmail(scope.userId),
        tenantId: scope.tenantId,
        accountKey: scope.accountKey,
        broker,
        source,
        quoteCount: quotes.length,
        unavailableSymbols: unavailable,
        durationMs: Date.now() - startedAt
      });
    } else {
      writeBackendLog({
        level: "INFO",
        event: "market_snapshot_succeeded",
        userId: scope.userId,
        userEmail: resolveLogUserEmail(scope.userId),
        tenantId: scope.tenantId,
        accountKey: scope.accountKey,
        broker,
        source,
        quoteCount: quotes.length,
        durationMs: Date.now() - startedAt
      });
    }

    return res.set("Cache-Control", "no-store").json({
      success: true, broker, source, fetchedAt: new Date().toISOString(), quotes
    });
  } catch (error) {
    const status = Number(error?.httpStatus ?? 502);

    writeBackendLog({
      level: status >= 500 ? "ERROR" : "WARN",
      event: "market_snapshot_failed",
      userId: scopeForLog?.userId ?? String(req.ajUser?.id ?? req.ajUser?.sub ?? "unknown"),
      userEmail: resolveLogUserEmail(scopeForLog?.userId ?? req.ajUser?.id ?? req.ajUser?.sub),
      tenantId: scopeForLog?.tenantId ?? "unresolved",
      accountKey: scopeForLog?.accountKey ?? "primary",
      broker,
      httpStatus: status,
      errorCode: String(error?.code ?? "MARKET_DATA_FAILED"),
      message: String(error?.message ?? "Live index quote refresh failed.").replace(/[\r\n]+/g, " ").slice(0, 300),
      durationMs: Date.now() - startedAt
    });

    return res.status(status).set("Cache-Control", "no-store").json({
      success: false,
      broker,
      code: String(error?.code ?? "MARKET_DATA_FAILED"),
      message: status >= 500
        ? "Live index quote refresh failed. Check broker API access and instrument mappings."
        : String(error?.message ?? "Live index quote refresh failed.")
    });
  }
});

export default router;





