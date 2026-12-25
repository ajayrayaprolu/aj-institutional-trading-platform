//==========================================================
// File :src\services\AIProviders\adapters\GeminiAdapter.ts
//===========================================================
import { BaseAIAdapter } from "./BaseAIAdapter";
import type { AIProtocol } from "../types/aiProtocoltypes";

export class GeminiAdapter extends BaseAIAdapter {
  readonly id = "gemini";
  readonly protocols = ["gemini-generate-content"] as const satisfies readonly AIProtocol[];
}
