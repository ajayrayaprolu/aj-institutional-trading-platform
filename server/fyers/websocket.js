import { Worker } from "node:worker_threads";
// File : server/fyers/websocket.js
// Scope-required FYERS WebSocket facade. Each authenticated account owns its own worker.
import { createHash } from "node:crypto";
import { getFullAccessToken, isLoggedIn } from "./token.js";
import { normalizeFyersTick } from "./tickNormalizer.js";
export { normalizeFyersTick } from "./tickNormalizer.js";

const clients = new Map();
let tickHandler = null;

function requireScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey) throw new Error("[FYERS WS] tenantId, userId and accountKey are required.");
  return { ...scope, tenantId, userId, accountKey };
}
function keyFor(scope) {
  const s = requireScope(scope);
  return createHash("sha256").update(`${s.tenantId}\0${s.userId}\0${s.accountKey}`).digest("hex");
}
function state(scope) {
  const key = keyFor(scope);
  let entry = clients.get(key);
  if (!entry) {
    entry = { scope: requireScope(scope), client: null, subscriptions: new Set() };
    clients.set(key, entry);
  }
  return entry;
}
export function setTickHandler(handler) {
  if (handler !== null && typeof handler !== "function") throw new Error("[FYERS WS] Tick handler must be a function.");
  tickHandler = handler;
}
export function isConnected(scope) { return Boolean(state(scope).client?.connected); }
export async function connectFyersWebSocket(scope) {
  const entry = state(scope);
  if (entry.client) return entry.client.connect();
  if (!isLoggedIn(entry.scope)) throw new Error("[FYERS WS] No valid FYERS session for this account scope.");
  getFullAccessToken(entry.scope);
  entry.client = createScopedFyersWebSocket(entry.scope, tick => {
    if (typeof tickHandler === "function") tickHandler({ ...tick, tenantId: entry.scope.tenantId, userId: entry.scope.userId, accountKey: entry.scope.accountKey });
  });
  try {
    await entry.client.connect();
    if (entry.subscriptions.size) entry.client.subscribe([...entry.subscriptions]);
    return entry.client;
  } catch (error) {
    await entry.client.close();
    entry.client = null;
    throw error;
  }
}
export function subscribe(scope, symbols) {
  const entry = state(scope);
  const values = Array.isArray(symbols) ? symbols : [symbols];
  const normalized = values.map(value => String(value ?? "").trim().toUpperCase()).filter(Boolean);
  for (const symbol of normalized) entry.subscriptions.add(symbol);
  if (entry.client) entry.client.subscribe(normalized);
  else void connectFyersWebSocket(entry.scope).catch(error => console.error("[FYERS WS] Scoped connect failed:", error?.message ?? error));
}
export function unsubscribe(scope, symbols) {
  const entry = state(scope);
  const values = Array.isArray(symbols) ? symbols : [symbols];
  const normalized = values.map(value => String(value ?? "").trim().toUpperCase()).filter(Boolean);
  for (const symbol of normalized) entry.subscriptions.delete(symbol);
  entry.client?.unsubscribe(normalized);
}
export async function disconnect(scope) {
  const key = keyFor(scope);
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  const client = entry.client;
  entry.client = null;
  if (client) await client.close();
}
export function clearSubscriptions(scope) {
  const entry = state(scope);
  const values = [...entry.subscriptions];
  entry.subscriptions.clear();
  entry.client?.unsubscribe(values);
}
export function getStatus(scope) {
  const entry = state(scope);
  return { connected: Boolean(entry.client?.connected), reconnecting: Boolean(entry.client && !entry.client.connected), socket: Boolean(entry.client), subscriptions: entry.subscriptions.size, subscribedSymbols: [...entry.subscriptions], accountKey: entry.scope.accountKey };
}
export default { setTickHandler, connectFyersWebSocket, subscribe, unsubscribe, disconnect, clearSubscriptions, isConnected, getStatus };

//======================================================
// Consolidated scoped FYERS worker transport implementation.
// The SDK socket remains isolated in fyersSocketWorker.js.
//======================================================
// File : server/fyers/scopedWebsocket.js
// Main-thread owner for one isolated FYERS worker per authenticated account.
function validateScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey) {
    throw new Error("[FYERS WS] tenantId, userId and accountKey are required.");
  }
  scope.tenantId = tenantId;
  scope.userId = userId;
  scope.accountKey = accountKey;
}
function scopeLabel(scope) {
  return createHash("sha256")
    .update(`${scope.tenantId}\0${scope.userId}\0${scope.accountKey}`)
    .digest("hex")
    .slice(0, 12);
}

export class ScopedFyersWebSocket {
  constructor(scope, onTick, options = {}) {
    validateScope(scope);
    if (typeof onTick !== "function") throw new Error("[FYERS WS] A tick handler is required.");
    this.scope = { ...scope, tenantId: String(scope.tenantId), userId: String(scope.userId), accountKey: String(scope.accountKey || "primary") };
    this.onTick = onTick;
    this.onStatus = typeof options.onStatus === "function" ? options.onStatus : null;
    this.worker = null;
    this.connected = false;
    this.ready = false;
    this.closed = false;
    this.subscriptions = new Set();
    this.accessToken = null;
    this.readyPromise = null;
    this.restartTimer = null;
    this.restartAttempts = 0;
    this.scopeTag = scopeLabel(scope);
    this.closePromise = null;
  }

  async connect() {
    if (this.closed) throw new Error("[FYERS WS] Scoped socket has been closed.");
    if (this.worker && this.readyPromise) return this.readyPromise;
    if (!isLoggedIn(this.scope)) {
      throw new Error("[FYERS WS] No valid scoped FYERS session for the selected account. Reconnect FYERS in Integrations & Settings.");
    }
    this.accessToken = getFullAccessToken(this.scope);
    if (!this.accessToken) throw new Error("[FYERS WS] FYERS access token is missing.");
    return this.spawnWorker();
  }

  spawnWorker() {
    if (this.closed) return Promise.reject(new Error("[FYERS WS] Socket is closed."));
    if (this.worker && this.readyPromise) return this.readyPromise;
    const worker = new Worker(new URL("./fyersSocketWorker.js", import.meta.url), {
      workerData: { accessToken: this.accessToken, subscriptions: [...this.subscriptions] }
    });
    this.worker = worker;
    this.ready = false;
    this.connected = false;
    this.readyPromise = new Promise((resolve, reject) => {
      let settled = false;
      const startupTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("[FYERS WS] Worker initialization timed out."));
        worker.terminate().catch(() => {});
      }, 15000);

      const settleReady = () => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimer);
        this.ready = true;
        this.restartAttempts = 0;
        resolve(this);
      };
      const settleFailure = error => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimer);
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      worker.on("message", payload => {
        if (!payload || typeof payload !== "object") return;
        if (payload.type === "ready") {
          settleReady();
          return;
        }
        if (payload.type === "fatal") {
          const error = new Error(payload.message || "FYERS worker failed to initialize.");
          settleFailure(error);
          this.notifyStatus("error", error.message);
          return;
        }
        if (payload.type === "connected") {
          this.connected = true;
          this.notifyStatus("connected");
          return;
        }
        if (payload.type === "subscriptions-applied") {
          this.notifyStatus("subscriptions-applied", String(payload.count ?? 0));
          return;
        }
        if (payload.type === "disconnected") {
          this.connected = false;
          this.notifyStatus("disconnected", payload.message || "");
          return;
        }
        if (payload.type === "socket-error") {
          this.notifyStatus("socket-error", payload.message || "FYERS socket error");
          return;
        }
        if (payload.type === "message") {
          const tick = normalizeFyersTick(payload.message);
          if (!tick) return;
          try { this.onTick(tick); }
          catch (error) { console.error("[FYERS WS] Tick callback failed:", error?.message ?? error); }
        }
      });

      worker.on("error", error => {
        settleFailure(error);
        this.connected = false;
        this.notifyStatus("worker-error", error?.message ?? String(error));
      });

      worker.on("exit", code => {
        if (this.worker === worker) this.worker = null;
        this.connected = false;
        this.ready = false;
        if (!settled) settleFailure(new Error(`[FYERS WS] Worker exited during startup (code ${code}).`));
        if (!this.closed) {
          this.notifyStatus("worker-exit", `code ${code}`);
          this.scheduleRestart();
        }
      });
    });
    return this.readyPromise;
  }

  notifyStatus(status, detail = "") {
    if (this.onStatus) {
      try { this.onStatus({ status, detail, scopeTag: this.scopeTag }); }
      catch (error) { console.warn("[FYERS WS] Status callback failed:", error?.message ?? error); }
    }
  }

  scheduleRestart() {
    if (this.closed || this.restartTimer) return;
    this.restartAttempts += 1;
    const delay = Math.min(30000, 1000 * (2 ** Math.min(this.restartAttempts - 1, 5)));
    this.notifyStatus("reconnect-scheduled", String(delay));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.closed || this.worker) return;
      this.spawnWorker().catch(error => {
        this.notifyStatus("restart-failed", error?.message ?? String(error));
        this.scheduleRestart();
      });
    }, delay);
    this.restartTimer.unref?.();
  }

  subscribe(symbol) {
    const values = Array.isArray(symbol) ? symbol : [symbol];
    const added = [];
    for (const value of values) {
      const normalized = String(value ?? "").trim().toUpperCase();
      if (normalized && !this.subscriptions.has(normalized)) {
        this.subscriptions.add(normalized);
        added.push(normalized);
      }
    }
    if (added.length && this.worker) this.worker.postMessage({ type: "subscribe", symbols: added });
    return added;
  }

  unsubscribe(symbol) {
    const values = Array.isArray(symbol) ? symbol : [symbol];
    const removed = [];
    for (const value of values) {
      const normalized = String(value ?? "").trim().toUpperCase();
      if (normalized && this.subscriptions.delete(normalized)) removed.push(normalized);
    }
    if (removed.length && this.worker) this.worker.postMessage({ type: "unsubscribe", symbols: removed });
    return removed;
  }

  async close() {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    this.connected = false;
    this.subscriptions.clear();
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const worker = this.worker;
    this.worker = null;
    this.ready = false;
    this.closePromise = (async () => {
      if (!worker) { this.accessToken = null; return; }
      await new Promise(resolve => {
        let finished = false;
        const finish = () => { if (finished) return; finished = true; clearTimeout(killTimer); resolve(); };
        const killTimer = setTimeout(() => {
          worker.terminate().catch(() => {}).finally(finish);
        }, 1500);
        worker.once("exit", finish);
        try { worker.postMessage({ type: "shutdown" }); }
        catch { worker.terminate().catch(() => {}).finally(finish); }
      });
      this.accessToken = null;
    })();
    return this.closePromise;
  }
}

export function createScopedFyersWebSocket(scope, onTick, options = {}) {
  return new ScopedFyersWebSocket(scope, onTick, options);
}

