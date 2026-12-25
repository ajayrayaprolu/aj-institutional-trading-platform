//============================================================
// File : src\services\AIProviders\utils\proverErrors.ts
//============================================================
import type { AIRequestError } from "../types/aiRequesttypes";

export function createAIError(message: string, code?: string, status?: number): AIRequestError {
  const error = new Error(message) as AIRequestError;
  error.name = "AIProviderError";
  error.code = code;
  error.status = status;
  error.retryable = status === 408 || status === 429 || (status !== undefined && status >= 500);
  return error;
}

export async function readAPIError(response: Response): Promise<AIRequestError> {
  let message = `AI request failed (${response.status}).`;
  let code: string | undefined;
  try {
    const body = await response.json() as { error?: string; message?: string; code?: string };
    message = body.error || body.message || message;
    code = body.code;
  } catch {
    // Keep the status-based message for non-JSON responses.
  }
  return createAIError(message, code, response.status);
}
