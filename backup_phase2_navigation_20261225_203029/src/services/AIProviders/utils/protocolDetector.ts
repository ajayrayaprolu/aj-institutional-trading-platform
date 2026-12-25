//========================================================
// File : src\services\AIProvers\utils\protocolDetector.ts
//========================================================
import type { AIProtocol } from "../types/aiProtocoltypes";

export function protocolLabel(protocol: AIProtocol): string {
  const labels: Record<AIProtocol, string> = {
    "openai-chat": "OpenAI-compatible Chat Completions",
    "openai-responses": "OpenAI Responses API",
    "anthropic-messages": "Anthropic Messages API",
    "gemini-generate-content": "Gemini generateContent",
    "ollama-chat": "Ollama Chat API",
  };
  return labels[protocol];
}

export function protocolsCompatible(a: AIProtocol, b: AIProtocol): boolean {
  return a === b;
}
