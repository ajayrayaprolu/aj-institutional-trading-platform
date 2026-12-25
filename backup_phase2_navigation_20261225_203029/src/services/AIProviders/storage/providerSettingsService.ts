//======================================================
//File :src\services\AIProviders\storage\providerSettingsService.ts
//======================================================
async function request<T>(init: RequestInit): Promise<T> {
  const response = await fetch("/api/ai-providers/settings", {
    ...init, credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `AI settings request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export const providerSettingsService = {
  get: () => request<{ defaultSource?: string }>({ method: "GET" }),
  save: (defaultSource: string) =>
    request<{ defaultSource: string }>({ method: "PUT", body: JSON.stringify({ defaultSource }) }),
};
