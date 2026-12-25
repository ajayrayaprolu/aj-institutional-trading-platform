//===================================================================
// File : src\services\AIProviders\storage\providerConfigService.ts
//======================================================================
import type { AIProviderConfig, SaveAIConnectionInput, AIConnection, AIConnectionTestResult } from "../types/aiProvidertypes";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init, credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string };
    throw new Error(body.error || body.message || `AI provider API failed (${response.status}).`);
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export const providerConfigService = {
  get: () => request<AIProviderConfig>("/api/ai-providers"),
  saveConnection: (input: SaveAIConnectionInput) =>
    request<AIConnection>("/api/ai-providers/connections", { method: "POST", body: JSON.stringify(input) }),
  updateConnection: (id: string, input: SaveAIConnectionInput) =>
    request<AIConnection>(`/api/ai-providers/connections/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteConnection: (id: string) =>
    request<void>(`/api/ai-providers/connections/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testConnection: (id: string) =>
    request<AIConnectionTestResult>(`/api/ai-providers/connections/${encodeURIComponent(id)}/test`, { method: "POST" }),
  discoverModels: (id: string) =>
    request<{ models: AIConnection["models"] }>(`/api/ai-providers/connections/${encodeURIComponent(id)}/models`, { method: "POST" }),
};
