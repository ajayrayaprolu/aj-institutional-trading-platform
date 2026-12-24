//==============================================================================================================
// File : src/services/savedStrategyApi.ts
/** AJTrade strategy persistence API. All operations are scoped by authenticated account and selected broker. */
//===============================================================================================================
export type StrategyApiRecord = {
  id: string;
  broker?: string;
  name: string;
  underlying: string;
  timeframe: string;
  risk: number;
  rules: unknown[];
  exit: string;
  legs: unknown[];
  updatedAt: string;
  description?: string;
};

interface RequestConfig {
  method?: "GET" | "POST" | "DELETE";
  endpoint?: string;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
}

async function request<T>(endpoint: string, config?: RequestConfig): Promise<T> {
  const { method = "GET", query, body, headers: extraHeaders } = config ?? {};
  // If endpoint looks like an API path (starts with /), use it as base; otherwise use window.location.origin
  const base = endpoint.startsWith("/") ? new URL(endpoint, window.location.origin) : new URL(endpoint, window.location.origin);
  if (query) {
    Object.entries(query).forEach(([key, value]) => base.searchParams.append(key, value));
  }
  const response = await fetch(base.toString(), {
    credentials: "include",
    cache: "no-store",
    method,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const bodyData = await response.json().catch(() => ({})) as { error?: string; message?: string } & T;
  if (!response.ok) throw new Error(`${response.status}: ${bodyData.error || bodyData.message || "Strategy API request failed"}`);
  return bodyData;
}

const validBroker = (broker: string) => {
  const value = broker.trim().toLowerCase();
  if (!/^(fyers|indstocks|aliceblue|zerodha|yahoo|dhan)$/.test(value)) throw new Error("Select a valid strategy data provider before continuing.");
  return value;
};

export const savedStrategyApi = {
  list: (broker: string) => request<{ success: true; broker: string; strategies: StrategyApiRecord[] }>(`/api/strategies?broker=${encodeURIComponent(validBroker(broker))}`),
  save: (strategy: StrategyApiRecord, broker: string) => request<{ success: true; broker: string; strategy: StrategyApiRecord }>("/api/strategies", {
    method: "POST",
    body: { ...strategy, broker: validBroker(broker) },
  }),
  remove: (id: string, broker: string) => request<{ success: true; id: string; broker: string }>(`/api/strategies/${encodeURIComponent(id)}?broker=${encodeURIComponent(validBroker(broker))}`, {
    method: "DELETE",
  }),
    request: <T>(config: RequestConfig & { endpoint?: string }): Promise<T> => {
    const { endpoint = "", ...requestConfig } = config;
    return request<T>(endpoint, requestConfig);
  },
};
