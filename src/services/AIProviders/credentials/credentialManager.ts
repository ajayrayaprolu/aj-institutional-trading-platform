import type { CredentialStatus, CredentialWrite } from "./credentialTypes";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init, credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string; };
    throw new Error(body.error || body.message || `Credential operation failed (${response.status}).`);
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export const credentialManager = {
  status: (sourceId: string) =>
    api<CredentialStatus>(`/api/ai-providers/credentials/${encodeURIComponent(sourceId)}`),
  save: (sourceId: string, credential: CredentialWrite) =>
    api<CredentialStatus>(`/api/ai-providers/credentials/${encodeURIComponent(sourceId)}`, {
      method: "PUT", body: JSON.stringify(credential),
    }),
  clear: (sourceId: string) =>
    api<void>(`/api/ai-providers/credentials/${encodeURIComponent(sourceId)}`, { method: "DELETE" }),
};
