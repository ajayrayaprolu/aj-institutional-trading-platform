import { providerConfigService } from "../storage/providerConfigService";
import type { AIConnectionTestResult } from "../types/aiProvidertypes";

export function testAIConnection(connectionId: string): Promise<AIConnectionTestResult> {
  return providerConfigService.testConnection(connectionId);
}
