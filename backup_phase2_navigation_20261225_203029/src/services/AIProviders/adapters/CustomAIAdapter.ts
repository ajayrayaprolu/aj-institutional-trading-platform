//==========================================================
// File :src\services\AIProviders\adapters\CustomAIAdapter.ts
//===========================================================
import { BaseAIAdapter } from "./BaseAIAdapter";
import type { AIProtocol } from "../types/aiProtocoltypes";

/** Dispatches only through AJ's server-side connection registry. */
export class CustomAIAdapter extends BaseAIAdapter {
  readonly id = "custom";
  readonly protocols = [
    "openai-chat", "openai-responses", "anthropic-messages",
    "gemini-generate-content", "ollama-chat",
  ] as const satisfies readonly AIProtocol[];
}
