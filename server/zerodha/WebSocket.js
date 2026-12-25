import WebSocket from "ws";
import { createHash } from "node:crypto";
import { getApiKey, getAccessToken, isLoggedIn } from "./token.js";
import { parseTicks } from "./kiteBinaryParser.js";
import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";

const WS_BASE_URL = "wss://ws.kite.trade/";
const diagnosticSockets = new Map();

export class ZerodhaWebSocketTransport {
  connect(state, reconnect) {
    if (state.closed) return null;
    const ws = new WebSocket(
      `wss://ws.kite.trade?api_key=${encodeURIComponent(state.apiKey)}&access_token=${encodeURIComponent(state.accessToken)}`
    );
    state.ws = ws;

    ws.on("open", () => {
      state.retry = 0;
      state.connectedAt = Date.now();
      logMarketDataEvent("ZERODHA", "connected", { transport: "native-websocket" }, state.scope);
      if (state.tokens.size) {
        ws.send(JSON.stringify({ a: "subscribe", v: [...state.tokens.keys()] }));
        ws.send(JSON.stringify({ a: "mode", v: ["full", [...state.tokens.keys()]] }));
        logMarketDataEvent("ZERODHA", "subscribe_sent", {
          tokenCount: state.tokens.size, tokens: [...state.tokens.keys()].map(String)
        }, state.scope);
      }
    });

    ws.on("message", (data, isBinary) => {
      // The ws package may deliver text frames as Buffers too. Only Kite
      // binary frames use the packet-count/packet-length wire format.
      if (!isBinary) {
        const message = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
        if (/error|unauthorized|invalid/i.test(message)) {
          console.warn("[ZERODHA FEED] Kite message rejected for scoped session.");
        }
        return;
      }
      if (!Buffer.isBuffer(data)) data = Buffer.from(data);
      if (data.length <= 2) {
        const now = Date.now();
        if (now - (state.lastHeartbeatLogAt || 0) >= 60000) {
          state.lastHeartbeatLogAt = now;
          logMarketDataEvent("ZERODHA", "heartbeat_received", { frameBytes: data.length }, state.scope);
        }
        return;
      }
      let ticks;
      try {
        ticks = parseTicks(data);
      } catch (error) {
        console.warn("[ZERODHA FEED] Binary tick parse failed:", error?.message);
        return;
      }
      for (const tick of ticks) {
        const row = state.tokens.get(Number(tick.instrument_token));
        if (!row) continue;
        const ltp = Number(tick.last_price);
        if (!Number.isFinite(ltp) || ltp <= 0) continue;
        state.onTick?.({
          provider: "zerodha",
          feedSource: "zerodha",
          symbol: row.tradingsymbol,
          providerSymbol: row.tradingsymbol,
          tradingSymbol: row.tradingsymbol,
          exchange: row.exchange,
          token: Number(row.instrument_token),
          instrumentToken: Number(row.instrument_token),
          instrumentKey: `${row.exchange}:${row.tradingsymbol}`,
          ltp,
          lastPrice: ltp,
          price: ltp,
          timestamp: tick.exchange_timestamp ? new Date(tick.exchange_timestamp).getTime() : Date.now(),
          ohlc: tick.ohlc,
          change: tick.change,
          volume: tick.volume_traded,
          raw: undefined
        });
      }
    });

    ws.on("close", () => {
      if (state.closed) return;
      if (state.ws === ws) state.ws = null;
      logMarketDataEvent("ZERODHA", "disconnected", { transport: "native-websocket" }, state.scope);
      const attempt = state.retry + 1;
      const delay = Math.min(30000, 1000 * Math.pow(2, state.retry++));
      logMarketDataEvent("ZERODHA", "reconnect_scheduled", { attempt, delayMs: delay }, state.scope);
      state.reconnectTimer = setTimeout(() => {
        state.reconnectTimer = null;
        if (!state.closed) reconnect();
      }, delay);
    });
    ws.on("error", error => {
      logMarketDataEvent("ZERODHA", "socket_error", { message: String(error?.message || error).slice(0, 240) }, state.scope);
      console.warn("[ZERODHA FEED] WebSocket error:", error?.message || error);
    });
    return ws;
  }

  subscribe(state, token) {
    if (state.ws?.readyState !== WebSocket.OPEN) return false;
    state.ws.send(JSON.stringify({ a: "subscribe", v: [token] }));
    state.ws.send(JSON.stringify({ a: "mode", v: ["full", [token]] }));
    logMarketDataEvent("ZERODHA", "subscribe_sent", { token: String(token) }, state.scope);
    return true;
  }

  unsubscribe(state, token) {
    if (state.ws?.readyState !== WebSocket.OPEN) return false;
    state.ws.send(JSON.stringify({ a: "unsubscribe", v: [token] }));
    return true;
  }

  close(state) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    const ws = state.ws;
    state.ws = null;
    try { ws?.close(); } catch { }
  }
}

// Backward-compatible diagnostic WebSocket API formerly in nativeWebSocket.js.
function requireScope(scope) {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  const accountKey = String(scope?.accountKey ?? "primary").trim();
  if (!tenantId || !userId || !accountKey) {
    throw new Error("[ZERODHA NATIVE WS] tenantId, userId and accountKey are required.");
  }
  return { ...scope, tenantId, userId, accountKey };
}

function scopeKey(scope) {
  const s = requireScope(scope);
  return createHash("sha256").update(`${s.tenantId}\0${s.userId}\0${s.accountKey}`).digest("hex");
}

function credentials(scope) {
  const s = requireScope(scope);
  if (!isLoggedIn(s)) throw new Error("[ZERODHA NATIVE WS] No Zerodha session for this account scope.");
  const apiKey = getApiKey(s);
  const accessToken = getAccessToken(s);
  if (!apiKey || !accessToken) throw new Error("[ZERODHA NATIVE WS] Scoped API key/access token is missing.");
  return { apiKey, accessToken };
}

function sendJson(socket, payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    throw new Error("[ZERODHA NATIVE WS] WebSocket is not open.");
  }
  socket.send(JSON.stringify(payload));
}

function closeSocket(socket) {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
}

export async function testNativeWebSocket(instrumentToken, scope) {
  if (!instrumentToken) throw new Error("[ZERODHA NATIVE WS] instrumentToken is required.");
  const s = requireScope(scope);
  const key = scopeKey(s);
  if (diagnosticSockets.has(key)) {
    throw new Error("[ZERODHA NATIVE WS] A diagnostic socket is already active for this account.");
  }
  const { apiKey, accessToken } = credentials(s);
  const socket = new WebSocket(
    `${WS_BASE_URL}?api_key=${encodeURIComponent(apiKey)}&access_token=${encodeURIComponent(accessToken)}&uid=${Date.now()}`,
    { headers: { "X-Kite-Version": "3", "User-Agent": "AJInstitutional-ZerodhaNativeWS/1.0" } }
  );
  socket.binaryType = "nodebuffer";
  diagnosticSockets.set(key, socket);
  socket.on("open", () => {
    sendJson(socket, { a: "subscribe", v: [Number(instrumentToken)] });
    sendJson(socket, { a: "mode", v: ["full", [Number(instrumentToken)]] });
  });
  socket.on("message", (data, isBinary) => {
    if (!isBinary) return;
    try {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buffer.length <= 1) return;
      for (const tick of parseTicks(buffer)) {
        console.log("[ZERODHA NATIVE WS] Scoped tick:", { accountKey: s.accountKey, tick });
      }
    } catch (error) {
      console.error("[ZERODHA NATIVE WS] Binary parser error:", error?.message ?? error);
    }
  });
  socket.on("error", error => console.error("[ZERODHA NATIVE WS] Socket error:", error?.message ?? error));
  socket.on("close", () => {
    if (diagnosticSockets.get(key) === socket) diagnosticSockets.delete(key);
  });
  return socket;
}

export function isNativeWebSocketConnected(scope) {
  const socket = diagnosticSockets.get(scopeKey(scope));
  return Boolean(socket && socket.readyState === WebSocket.OPEN);
}

export function closeNativeWebSocket(scope) {
  const key = scopeKey(scope);
  const socket = diagnosticSockets.get(key);
  diagnosticSockets.delete(key);
  closeSocket(socket);
}
