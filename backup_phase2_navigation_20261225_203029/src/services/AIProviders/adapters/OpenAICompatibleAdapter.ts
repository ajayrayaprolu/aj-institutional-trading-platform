//==================================================================
// File :src\services\AIProviders\adapters\OpenAICompatibleAdapter.ts
//==================================================================
import { BaseAIAdapter } from "./BaseAIAdapter";
import type { AIProtocol } from "../types/aiProtocoltypes";

export class OpenAICompatibleAdapter extends BaseAIAdapter {
  readonly id = "openai-compatible";
  readonly protocols = ["openai-chat", "openai-responses"] as const satisfies readonly AIProtocol[];
}
