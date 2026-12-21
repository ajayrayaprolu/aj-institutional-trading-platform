//==============================================================================================================
// File : src/services/strategyApi.ts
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

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({})) as { error?: string; message?: string } & T;
  if (!response.ok) throw new Error(`${response.status}: ${body.error || body.message || "Strategy API request failed"}`);
  return body;
}

const validBroker = (broker: string) => {
  const value = broker.trim().toLowerCase();
  if (!/^(fyers|indstocks|aliceblue|zerodha|yahoo|dhan)$/.test(value)) throw new Error("Select a valid strategy data provider before continuing.");
  return value;
};

export const strategyApi = {
  list: (broker: string) => request<{ success: true; broker: string; strategies: StrategyApiRecord[] }>(`/api/strategies?broker=${encodeURIComponent(validBroker(broker))}`),
  save: (strategy: StrategyApiRecord, broker: string) => request<{ success: true; broker: string; strategy: StrategyApiRecord }>("/api/strategies", {
    method: "POST", body: JSON.stringify({ ...strategy, broker: validBroker(broker) }),
  }),
  remove: (id: string, broker: string) => request<{ success: true; id: string; broker: string }>(`/api/strategies/${encodeURIComponent(id)}?broker=${encodeURIComponent(validBroker(broker))}`, {
    method: "DELETE",
  }),
};
