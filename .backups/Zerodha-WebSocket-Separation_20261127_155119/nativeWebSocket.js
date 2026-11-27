// File : server/zerodha/nativeWebSocket.js
// Account-scoped native Zerodha WebSocket diagnostic transport.
import WebSocket from "ws";
import { createHash } from "node:crypto";
import { getApiKey, getAccessToken, isLoggedIn } from "./token.js";
import { parseTicks } from "./kiteBinaryParser.js";

const WS_BASE_URL = "wss://ws.kite.trade/";
const sockets = new Map();
function requireScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey) throw new Error("[ZERODHA NATIVE WS] tenantId, userId and accountKey are required.");
  return { ...scope, tenantId, userId, accountKey };
}
function scopeKey(scope) {
  const s = requireScope(scope);
  return createHash("sha256").update(`${s.tenantId}\0${s.userId}\0${s.accountKey}`).digest("hex");
}
function credentials(scope) {
  const s = requireScope(scope);
  if (!isLoggedIn(s)) throw new Error("[ZERODHA NATIVE WS] No Zerodha session for this account scope.");
  const apiKey = getApiKey(s), accessToken = getAccessToken(s);
  if (!apiKey || !accessToken) throw new Error("[ZERODHA NATIVE WS] Scoped API key/access token is missing.");
  return { apiKey, accessToken };
}
function sendJson(socket, payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("[ZERODHA NATIVE WS] WebSocket is not open.");
  socket.send(JSON.stringify(payload));
}
function closeSocket(socket) {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
}
export async function testNativeWebSocket(instrumentToken, scope) {
  if (!instrumentToken) throw new Error("[ZERODHA NATIVE WS] instrumentToken is required.");
  const s = requireScope(scope), key = scopeKey(s);
  if (sockets.has(key)) throw new Error("[ZERODHA NATIVE WS] A diagnostic socket is already active for this account.");
  const { apiKey, accessToken } = credentials(s);
  const socket = new WebSocket(`${WS_BASE_URL}?api_key=${encodeURIComponent(apiKey)}&access_token=${encodeURIComponent(accessToken)}&uid=${Date.now()}`, {
    headers: { "X-Kite-Version": "3", "User-Agent": "AJInstitutional-ZerodhaNativeWS/1.0" }
  });
  socket.binaryType = "nodebuffer";
  sockets.set(key, socket);
  socket.on("open", () => {
    sendJson(socket, { a: "subscribe", v: [Number(instrumentToken)] });
    sendJson(socket, { a: "mode", v: ["full", [Number(instrumentToken)]] });
  });
  socket.on("message", (data, isBinary) => {
    if (!isBinary) return;
    try {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buffer.length <= 1) return;
      for (const tick of parseTicks(buffer)) console.log("[ZERODHA NATIVE WS] Scoped tick:", { accountKey: s.accountKey, tick });
    } catch (error) {
      console.error("[ZERODHA NATIVE WS] Binary parser error:", error?.message ?? error);
    }
  });
  socket.on("error", error => console.error("[ZERODHA NATIVE WS] Socket error:", error?.message ?? error));
  socket.on("close", () => { if (sockets.get(key) === socket) sockets.delete(key); });
  return socket;
}
export function isNativeWebSocketConnected(scope) {
  const socket = sockets.get(scopeKey(scope));
  return Boolean(socket && socket.readyState === WebSocket.OPEN);
}
export function closeNativeWebSocket(scope) {
  const key = scopeKey(scope), socket = sockets.get(key);
  sockets.delete(key);
  closeSocket(socket);
}
