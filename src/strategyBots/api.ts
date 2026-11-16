import type { StrategyBotConfig, BotState } from './types';
// If AlgoHome already has an authenticated fetch helper (headers/tenant), swap `req` for it.
const BASE = '/api/strategy-bots';
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + path, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as any).error || `HTTP ${r.status}`);
  return j as T;
}
export const listBots = () => req<StrategyBotConfig[]>('');
export const saveBot = (b: StrategyBotConfig) => req<StrategyBotConfig>('', { method: 'POST', body: JSON.stringify(b) });
export const startBot = (id: string, confirmLive = false) => req<StrategyBotConfig>(`/${id}/start`, { method: 'POST', body: JSON.stringify({ confirmLive }) });
export const stopBot = (id: string) => req<StrategyBotConfig>(`/${id}/stop`, { method: 'POST' });
export const exitAll = (id: string) => req<BotState>(`/${id}/exit-all`, { method: 'POST' });
export const deleteBot = (id: string) => req<{ ok: true }>(`/${id}`, { method: 'DELETE' });
export const botState = (id: string) => req<BotState>(`/${id}/state`);
