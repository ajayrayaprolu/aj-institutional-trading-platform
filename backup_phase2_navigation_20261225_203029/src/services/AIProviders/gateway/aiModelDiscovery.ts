//==========================================================
// File :src\services\AIProviders\gateway\aiModelDiscovery.ts
//===========================================================
import { providerConfigService } from "../storage/providerConfigService";
import type { AIModel } from "../types/aiModeltypes";

export async function discoverConnectionModels(connectionId: string): Promise<AIModel[]> {
  const result = await providerConfigService.discoverModels(connectionId);
  return result.models;
}
