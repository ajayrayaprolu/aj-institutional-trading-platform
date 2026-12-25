//=================================
// File : src/strategyBots/strategyBotApi.ts
//=================================
import type { StrategyBotConfig, BotState } from './strategyBotTypes';
// If AlgoHome already has an authenticated fetch helper (headers/tenant), swap `req` for it.
const BASE = '/api/strategy-bots';
async function req<T>(path: string, broker: string, init?: RequestInit): Promise<T> {
  const separator = path.includes('?') ? '&' : '?';
  const url = `${BASE}${path}${separator}broker=${encodeURIComponent(broker)}`;
  const r = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const j: unknown = await r.json().catch((): unknown => ({}));
  if (!r.ok) {
    const serverMessage =
      typeof j === "object" &&
      j !== null &&
      "error" in j &&
      typeof j.error === "string"
        ? j.error
        : "";
    throw new Error(serverMessage || `HTTP ${r.status}`);
  }
  return j as T;
}
export const listBots = (broker: string) => req<StrategyBotConfig[]>('', broker);
export const saveBot = (b: StrategyBotConfig, broker: string) => req<StrategyBotConfig>('', broker, { method: 'POST', body: JSON.stringify(b) });
export const startBot = (id: string, broker: string, mode: 'paper' | 'live', confirmLive = false) => req<StrategyBotConfig>(`/${id}/start`, broker, { method: 'POST', body: JSON.stringify({ mode, confirmLive }) });
export const stopBot = (id: string, broker: string) => req<StrategyBotConfig>(`/${id}/stop`, broker, { method: 'POST' });
export const exitAll = (id: string, broker: string) => req<BotState>(`/${id}/exit-all`, broker, { method: 'POST' });
export const deleteBot = (id: string, broker: string) => req<{ ok: true }>(`/${id}`, broker, { method: 'DELETE' });
export const botState = (id: string, broker: string) => req<BotState>(`/${id}/state`, broker);
