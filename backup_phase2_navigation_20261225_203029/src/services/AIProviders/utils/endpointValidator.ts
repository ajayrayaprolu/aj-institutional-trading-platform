//=======================================================
// File : src\services\AIProvers\utils\endpointValidator.ts
//==========================================================
import type { AIProtocol } from "../types/aiProtocoltypes";

export interface EndpointValidation {
  valid: boolean;
  normalized?: string;
  error?: string;
}

/**
 * Client-side usability validation only. The backend MUST repeat validation,
 * resolve DNS safely, block private/link-local targets as policy requires,
 * re-check redirects, and defend against DNS rebinding.
 */
export function validateAIEndpoint(value: string, protocol: AIProtocol): EndpointValidation {
  const raw = value.trim();
  if (!raw) return { valid: false, error: "Endpoint is required." };
  let url: URL;
  try { url = new URL(raw); } catch { return { valid: false, error: "Enter a valid absolute URL." }; }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { valid: false, error: "Only HTTP and HTTPS endpoints are supported." };
  }
  if (url.username || url.password) return { valid: false, error: "Do not put credentials in the endpoint URL." };
  if (url.hash) return { valid: false, error: "Endpoint URLs must not contain fragments." };
  if (protocol !== "ollama-chat" && url.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) {
    return { valid: false, error: "Use HTTPS for non-local endpoints." };
  }
  return { valid: true, normalized: url.toString().replace(/\/$/, "") };
}
