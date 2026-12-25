//=============================================================
// File :src\services\AIProviders\adapters\AnthropicAdapater.ts
//=============================================================
import { BaseAIAdapter } from "./BaseAIAdapter";
import type { AIProtocol } from "../types/aiProtocoltypes";

export class AnthropicAdapter extends BaseAIAdapter {
  readonly id = "anthropic";
  readonly protocols = ["anthropic-messages"] as const satisfies readonly AIProtocol[];
}
