//======================================================
//File :src\services\AIProviders\types\aiModeltypes.ts
//======================================================
import type { AIProtocol } from "./aiProtocoltypes";

export interface AIModel {
  id: string;
  name: string;
  providerId: string;
  connectionId?: string;
  protocol: AIProtocol;
  contextWindow?: number;
  maxOutputTokens?: number;
  capabilities?: Array<"chat" | "vision" | "tools" | "json" | "embeddings">;
  discoveredAt?: string;
  enabled: boolean;
}

export interface AIModelDiscoveryResult {
  connectionId: string;
  models: AIModel[];
  discoveredAt: string;
}
