//======================================================
//File :src\services\AIProviders\registry\providerResolver.ts
//======================================================
import type { AIConnection, AIProviderSource } from "../types/aiProvidertypes";
import type { AIProtocol } from "../types/aiProtocoltypes";

export type ResolvedAISource =
  | { kind: "builtin"; source: AIProviderSource }
  | { kind: "custom"; source: AIConnection };

export function resolveAISource(
  sourceId: string,
  providers: AIProviderSource[],
  connections: AIConnection[],
): ResolvedAISource {
  const custom = connections.find((item) => item.id === sourceId);
  if (custom) {
    if (!custom.enabled) throw new Error("This custom AI connection is disabled.");
    return { kind: "custom", source: custom };
  }
  const builtin = providers.find((item) => item.id === sourceId);
  if (!builtin) throw new Error("The selected AI provider is unavailable.");
  if (!builtin.enabled) throw new Error("This AI provider is disabled.");
  return { kind: "builtin", source: builtin };
}

export function sourceSupportsProtocol(source: ResolvedAISource, protocol: AIProtocol): boolean {
  if (source.kind === "custom") return source.source.protocol === protocol;
  return !source.source.protocol || source.source.protocol === protocol;
}
