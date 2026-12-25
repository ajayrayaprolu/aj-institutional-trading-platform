//===============================================================
// File: src\services\AIProviders\gateway\aiRequestDispatcher.ts
//===============================================================
import type { AIRequest, AIResponse } from "../types/aiRequesttypes";
import { createAIError } from "../utils/providerErrors";

export async function dispatchAIRequest(request: AIRequest, signal?: AbortSignal): Promise<AIResponse> {
  if (!request.sourceId.trim()) throw createAIError("Select an AI provider.", "SOURCE_REQUIRED");
  if (!request.model.trim()) throw createAIError("Select an AI model.", "MODEL_REQUIRED");
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    throw createAIError("At least one message is required.", "MESSAGES_REQUIRED");
  }
  const response = await fetch("/api/ai-providers/request", {
    method: "POST", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request), signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string; code?: string };
    throw createAIError(body.error || body.message || `AI request failed (${response.status}).`, body.code, response.status);
  }
  const result = await response.json() as AIResponse;
  if (typeof result.text !== "string") throw createAIError("AI gateway returned an invalid response.", "INVALID_RESPONSE");
  return result;
}
