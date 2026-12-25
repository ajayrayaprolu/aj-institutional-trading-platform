//==================================================================
// File: src\services\AIProviders\registry\customProviderRegistry.ts
//=================================================================

import type { AIConnection } from "../types/aiProvidertypes";

export class CustomProviderRegistry {
  private connections = new Map<string, AIConnection>();

  replace(connections: AIConnection[]): void {
    this.connections = new Map(connections.map((connection) => [connection.id, connection]));
  }

  get(id: string): AIConnection | undefined { return this.connections.get(id); }
  list(): AIConnection[] { return [...this.connections.values()]; }
  enabled(): AIConnection[] { return this.list().filter((item) => item.enabled); }
}

export const customProviderRegistry = new CustomProviderRegistry();
