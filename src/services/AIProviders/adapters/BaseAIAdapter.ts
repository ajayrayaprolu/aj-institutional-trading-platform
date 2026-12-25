//==========================================================
// File :src\services\AIProviders\adapters\BaseAIAdapter.ts
//===========================================================
import type { AIProtocol } from "../types/aiProtocoltypes";
import type { AIRequest, AIResponse } from "../types/aiRequesttypes";

export interface AIAdapter {
  readonly id: string;
  readonly protocols: readonly AIProtocol[];
  execute(request: AIRequest, signal?: AbortSignal): Promise<AIResponse>;
}

/** Frontend adapters are transport clients for AJ's authenticated backend only.
 * Provider credentials must never be sent to or stored by browser code.
 */
export abstract class BaseAIAdapter implements AIAdapter {
  abstract readonly id: string;
  abstract readonly protocols: readonly AIProtocol[];

  async execute(request: AIRequest, signal?: AbortSignal): Promise<AIResponse> {
    const response = await fetch("/api/ai-providers/request", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string; message?: string; code?: string };
      const error = new Error(body.error || body.message || `AI request failed (${response.status}).`) as Error & { status?: number; code?: string };
      error.status = response.status;
      error.code = body.code;
      throw error;
    }
    const data = await response.json() as AIResponse;
    if (!data || typeof data.text !== "string") throw new Error("AI gateway returned an invalid response.");
    return data;
  }
}
