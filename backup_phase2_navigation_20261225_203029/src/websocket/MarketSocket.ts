// src/websocket/MarketSocket.ts
// AJ_DIAG_20261104: adds reportMarketDiag() (browser -> backend log) and lifecycle reporting. Behaviour is otherwise unchanged.
import { AJLoggingGate } from "@/indicators/AJIndicator/debug/AJLoggingGate";

declare global {
  interface Window {
    __AJ_BINDER_BASE_PATH__?: string;
  }
}

export type MarketQuoteSubscription = { requestId: string; provider: string; symbol: string; exchange?: string; accountKey?: string };
export type MarketQuote = { type: "quote"; requestId: string; provider: string; accountKey?: string; symbol: string; providerSymbol?: string; exchange?: string; ltp: number; price: number; timestamp: number; verified: true };

type QuoteHandler = (quote: MarketQuote) => void;

const diagSeen = new Map<string, number>();
let diagTotal = 0;

/** Temporary diagnostics: posts a small, non-sensitive event to the backend log. Never throws. */
export function reportMarketDiag(event: string, data: Record<string, string | number | boolean | undefined> = {}, throttleMs = 15000): void {
  try {
    if (diagTotal >= 200) return;
    const key = [event, data.requestId, data.reason, data.type, data.state].map(part => String(part ?? "")).join("|");
    const now = Date.now();
    const last = diagSeen.get(key);
    if (last !== undefined && now - last < throttleMs) return;
    diagSeen.set(key, now);
    diagTotal += 1;
    void fetch("/api/market-diag", {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, ...data })
    }).catch(() => undefined);
  } catch { /* diagnostics must never affect the application */ }
}

export class MarketSocket {
  private socket?: WebSocket;
  private reconnectTimer?: number;
  private reconnectAttempts = 0;
  private manuallyClosed = false;
  private everOpened = false;
  private quotesSeen = new Set<string>();
  private subscriptions = new Map<string, MarketQuoteSubscription>();
  private handlers = new Map<string, QuoteHandler>();
  private connecting = false;
  connect(): void {
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) return;
    if (this.connecting) return;
    this.manuallyClosed = false;
    this.connecting = true;
    void this.openAuthenticatedSocket();
  }

  private async openAuthenticatedSocket(): Promise<void> {
    try {
      const ticketResponse = await fetch("/api/auth/ws-ticket", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });

      if (this.manuallyClosed || this.subscriptions.size === 0) return;

      if (ticketResponse.status === 401 || ticketResponse.status === 403) {
        reportMarketDiag("FRONTEND_WS_TICKET_AUTH_REQUIRED", { status: ticketResponse.status }, 15000);
        this.scheduleReconnect(15000);
        return;
      }
      if (!ticketResponse.ok) {
        throw new Error(`WebSocket ticket request failed (${ticketResponse.status}).`);
      }

      const payload = await ticketResponse.json() as { success?: boolean; ticket?: string };
      const ticket = String(payload?.ticket || "");
      if (payload?.success !== true || !/^[A-Za-z0-9_-]{40,60}$/.test(ticket)) {
        throw new Error("The server returned an invalid WebSocket ticket.");
      }
      if (this.manuallyClosed || this.subscriptions.size === 0) return;

      const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
      reportMarketDiag("FRONTEND_WS_CONNECT_ATTEMPT", { host: window.location.host, scheme, auth: "one_time_ticket" }, 10000);
      const binderBasePath = window.__AJ_BINDER_BASE_PATH__;
      const marketSocketPath = binderBasePath
        ? `${binderBasePath}ws/market`
        : "/ws/market";
      const socket = new WebSocket(
        `${scheme}//${window.location.host}${marketSocketPath}`,
        ["aj-market-v1", `aj-ticket.${ticket}`]
      );
      this.socket = socket;

      socket.onopen = () => {
        this.reconnectAttempts = 0;
        this.everOpened = true;
        AJLoggingGate.log("[MARKET WS] Connected");
        reportMarketDiag("FRONTEND_WS_OPEN", { subscriptions: this.subscriptions.size }, 10000);
        for (const sub of this.subscriptions.values()) this.send({ action: "subscribe", ...sub });
      };
      socket.onmessage = event => {
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === "quote" && Number.isFinite(Number(message.ltp)) && Number(message.ltp) > 0) {
            const currentSubscription = this.subscriptions.get(String(message.requestId || ""));
            const expectedAccountKey = String(currentSubscription?.accountKey || "primary");
            const receivedAccountKey = String(message.accountKey || "primary");
            if (!currentSubscription || String(currentSubscription.provider).toLowerCase() !== String(message.provider).toLowerCase() || expectedAccountKey !== receivedAccountKey) {
              reportMarketDiag("FRONTEND_QUOTE_SCOPE_REJECTED", { requestId: String(message.requestId || ""), expectedProvider: String(currentSubscription?.provider || ""), receivedProvider: String(message.provider || ""), expectedAccountKey, receivedAccountKey }, 15000);
              return;
            }
            const handler = this.handlers.get(message.requestId);
            if (!this.quotesSeen.has(message.requestId)) {
              this.quotesSeen.add(message.requestId);
              reportMarketDiag("FRONTEND_QUOTE_RECEIVED", { requestId: String(message.requestId), provider: String(message.provider), symbol: String(message.symbol), exchange: String(message.exchange ?? ""), ltp: Number(message.ltp), hasHandler: Boolean(handler) }, 60000);
            }
            if (!handler) reportMarketDiag("FRONTEND_QUOTE_NO_HANDLER", { requestId: String(message.requestId) }, 30000);
            handler?.(message as MarketQuote);
          }
          else if (message.type === "subscribed") reportMarketDiag("FRONTEND_SUBSCRIBED_ACK", { requestId: String(message.requestId), provider: String(message.provider), identity: String(message.identity ?? ""), exchange: String(message.exchange ?? "") }, 30000);
          else if (message.type === "error") {
            AJLoggingGate.error("[MARKET WS]", message.error);
            reportMarketDiag("FRONTEND_WS_SERVER_ERROR", { requestId: String(message.requestId ?? ""), reason: String(message.error ?? "").slice(0, 160) }, 15000);
          }
        } catch (error) { AJLoggingGate.error("[MARKET WS] Invalid message", error); }
      };
      socket.onclose = event => {
        if (this.socket === socket) this.socket = undefined;
        reportMarketDiag("FRONTEND_WS_CLOSE", { code: event.code, wasClean: event.wasClean, everOpened: this.everOpened, manual: this.manuallyClosed }, 10000);
        if (this.manuallyClosed || this.subscriptions.size === 0) return;
        this.reconnectAttempts += 1;
        const delay = Math.min(2_500 * 2 ** (this.reconnectAttempts - 1), 60_000);
        this.scheduleReconnect(delay);
      };
      socket.onerror = error => {
        AJLoggingGate.error("[MARKET WS] Socket error", error);
        reportMarketDiag("FRONTEND_WS_ERROR", { everOpened: this.everOpened }, 10000);
      };
    } catch (error) {
      AJLoggingGate.error("[MARKET WS] Authenticated connection setup failed", error);
      reportMarketDiag("FRONTEND_WS_TICKET_ERROR", {
        reason: String(error instanceof Error ? error.message : error).slice(0, 160)
      }, 10000);
      this.scheduleReconnect(5000);
    } finally {
      this.connecting = false;
    }
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.manuallyClosed || this.subscriptions.size === 0 || this.reconnectTimer !== undefined) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delayMs);
  }

  subscribe(subscription: MarketQuoteSubscription, onQuote: QuoteHandler): void {
    // Existing workspaces remain on the primary broker account unless an
    // authenticated account selector explicitly supplies another accountKey.
    const normalizedSubscription: MarketQuoteSubscription = {
      ...subscription,
      accountKey: String(subscription.accountKey || "primary").trim() || "primary"
    };
    this.subscriptions.set(subscription.requestId, normalizedSubscription);
    this.handlers.set(subscription.requestId, onQuote);
    this.quotesSeen.delete(subscription.requestId);
    this.connect();
    this.send({ action: "subscribe", ...normalizedSubscription });
  }

  unsubscribe(requestId: string): void {
    const sub = this.subscriptions.get(requestId);
    if (sub) this.send({ action: "unsubscribe", ...sub });
    this.subscriptions.delete(requestId);
    this.handlers.delete(requestId);
    this.quotesSeen.delete(requestId);
  }

  private send(payload: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload));
  }

  disconnect(): void {
    this.manuallyClosed = true;
    if (this.reconnectTimer !== undefined) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    for (const requestId of [...this.subscriptions.keys()]) this.unsubscribe(requestId);
    this.socket?.close();
    this.socket = undefined;
    AJLoggingGate.log("[MARKET WS] Disconnected");
  }
}

export const marketSocket = new MarketSocket();
