//===========================================================
// server/zerodha/ZerodhaFeed.js
// Account-scoped feed orchestration and instrument resolution.
//===========================================================
import { ZerodhaWebSocketTransport } from "./WebSocket.js";
import { getScopedApiKey, getScopedAccessToken, isScopedLoggedIn } from "./token.js";
import { getAllInstruments, getByTradingSymbol, getInstrument } from "./instruments/instruments.js";
import { logMarketDataEvent, logMarketDataTick } from "../utils/AJMarketDataLogger.js";

const ROOTS = {
  "NIFTY 50": "NIFTY",
  NIFTY50: "NIFTY",
  "NIFTY BANK": "BANKNIFTY",
  "BANK NIFTY": "BANKNIFTY",
  NIFTYBANK: "BANKNIFTY",
  "BSE SENSEX": "SENSEX"
};
const canonical = value => {
  const s = String(value || "").trim().toUpperCase().replace(/^(NSE|BSE|NFO|BFO):/, "").replace(/\s+/g, " ");
  return ROOTS[s] || s;
};
const scopeId = scope => `${scope?.tenantId || ""}:${scope?.userId || ""}:${scope?.accountKey || "primary"}`;

export class ZerodhaFeed {
  constructor() {
    this.name = "zerodha";
    this.sessions = new Map();
    this.transport = new ZerodhaWebSocketTransport();
  }

  resolveInstrument(symbol) {
    const raw = String(symbol || "").trim().toUpperCase();
    if (!raw) throw new Error("Zerodha symbol is required.");
    let row = null;
    if (raw.includes(":")) {
      const [exchange, tradingSymbol] = raw.split(":", 2);
      row = getInstrument(exchange, tradingSymbol);
    }
    if (!row) row = getByTradingSymbol(raw);
    if (!row) {
      const root = canonical(raw);
      const aliases = root === "NIFTY" ? ["NIFTY 50", "NIFTY50"]
        : root === "BANKNIFTY" ? ["NIFTY BANK", "BANK NIFTY"]
        : root === "SENSEX" ? ["SENSEX", "BSE SENSEX"] : [raw];
      row = getAllInstruments().find(x =>
        aliases.includes(String(x.name || "").toUpperCase()) &&
        String(x.instrument_type || "").toUpperCase() === "INDEX" &&
        Number(x.instrument_token) > 0
      ) || getAllInstruments().find(x =>
        aliases.includes(String(x.tradingsymbol || "").toUpperCase()) &&
        Number(x.instrument_token) > 0
      );
    }
    if (!row || !Number(row.instrument_token)) {
      throw new Error(`Zerodha instrument token not found in instrument master for ${raw}.`);
    }
    return {
      key: row.tradingsymbol,
      symbol: row.tradingsymbol,
      tradingsymbol: row.tradingsymbol,
      exchange: row.exchange,
      token: Number(row.instrument_token),
      instrumentToken: Number(row.instrument_token),
      instrument_type: row.instrument_type,
      strike: Number(row.strike) || undefined,
      expiry: row.expiry || undefined,
      option_type: row.option_type || undefined
    };
  }

  async start(onTick, context = {}) {
    const scope = context.scope;
    const id = scopeId(scope);
    if (!scope?.tenantId || !scope?.userId) throw new Error("Authenticated Zerodha account scope missing.");
    const apiKey = getScopedApiKey(scope);
    const accessToken = getScopedAccessToken(scope);
    if (!isScopedLoggedIn(scope) || !apiKey || !accessToken) {
      throw new Error("Zerodha is not logged in for this account. Please reconnect Zerodha.");
    }

    const existing = this.sessions.get(id);
    if (existing) {
      existing.onTick = onTick;
      return;
    }

    const state = {
      id, scope, apiKey, accessToken, lastTickAt: 0,
      onTick: tick => { state.lastTickAt = Date.now(); logMarketDataTick("ZERODHA", tick, scope); onTick?.(tick); },
      ws: null, tokens: new Map(), closed: false,
      retry: 0, reconnectTimer: null
    };
    this.sessions.set(id, state);
    logMarketDataEvent("ZERODHA", "connecting", { transport: "native-websocket" }, scope);
    this.connect(state);
  }

  connect(state) {
    if (state.closed) return;
    this.transport.connect(state, () => this.connect(state));
  }

  async subscribe(symbol, context = {}) {
    const id = context.scopeKey || scopeId(context.scope);
    const state = this.sessions.get(id);
    if (!state) throw new Error("Zerodha scoped feed is not started.");
    const row = context.instrument || this.resolveInstrument(symbol);
    const token = Number(row.token || row.instrumentToken);
    if (!Number.isSafeInteger(token) || token <= 0) {
      throw new Error(`Invalid Zerodha instrument token for ${symbol}.`);
    }
    state.tokens.set(token, { ...row, instrument_token: token });
    this.transport.subscribe(state, token);
    logMarketDataEvent("ZERODHA", "subscribe_requested", { symbol: row.tradingsymbol || row.symbol, token }, state.scope);
    return { ...row, token, instrumentToken: token };
  }

  async unsubscribe(symbol, context = {}) {
    const id = context.scopeKey || scopeId(context.scope);
    const state = this.sessions.get(id);
    if (!state) return false;
    const row = context.instrument || this.resolveInstrument(symbol);
    const token = Number(row.token || row.instrumentToken || row.instrument_token);
    if (token) {
      state.tokens.delete(token);
      this.transport.unsubscribe(state, token);
      logMarketDataEvent("ZERODHA", "unsubscribe", { token }, state.scope);
    }
    // Keep this account-scoped session alive when its last symbol is removed.
    // FeedManager closes it through stop(context) on logout.
    return true;
  }

  getStatus(context = {}) {
    const id = context.scopeKey || scopeId(context.scope);
    const state = this.sessions.get(id);
    if (!state) return { provider: "zerodha", running: false, connected: false, connecting: false, subscriptions: 0, reconnectAttempts: 0 };
    return {
      provider: "zerodha", running: !state.closed,
      connected: Boolean(state.ws && state.ws.readyState === 1),
      connecting: Boolean(state.ws && state.ws.readyState === 0),
      reconnecting: Boolean(state.reconnectTimer),
      subscriptions: state.tokens.size,
      subscribedSymbols: [...state.tokens.values()].map(row => row.tradingsymbol || row.symbol || String(row.instrument_token)),
      reconnectAttempts: state.retry, lastTickAt: state.lastTickAt ? new Date(state.lastTickAt).toISOString() : null
    };
  }

  async stop(context = {}) {
    const id = context.scopeKey || scopeId(context.scope);
    const state = this.sessions.get(id);
    if (!state) return;
    state.closed = true;
    this.transport.close(state);
    logMarketDataEvent("ZERODHA", "disconnected", {}, state.scope);
    this.sessions.delete(id);
  }
}

export function createZerodhaFeed() {
  return new ZerodhaFeed();
}
