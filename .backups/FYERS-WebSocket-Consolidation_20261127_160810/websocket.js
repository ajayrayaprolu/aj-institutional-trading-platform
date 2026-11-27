// File : server/fyers/websocket.js
// Scope-required FYERS WebSocket facade. Each authenticated account owns its own worker.
import { createHash } from "node:crypto";
import { getFullAccessToken, isLoggedIn } from "./token.js";
import { createScopedFyersWebSocket } from "./scopedWebsocket.js";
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
