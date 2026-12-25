//==========================================================
// File :src\services\AIProviders\adapters\OllamaAdapter.ts
//===========================================================
import { BaseAIAdapter } from "./BaseAIAdapter";
import type { AIProtocol } from "../types/aiProtocoltypes";

export class OllamaAdapter extends BaseAIAdapter {
  readonly id = "ollama";
  readonly protocols = ["ollama-chat"] as const satisfies readonly AIProtocol[];
}
