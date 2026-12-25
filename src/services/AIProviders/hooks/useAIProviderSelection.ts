//===============================================================
// File: src\services\AIProviders\hooks\useAIProviderSelection.ts
//===============================================================
import { useCallback, useMemo, useState } from "react";
import type { AIProviderSource, AIConnection } from "../types/aiProvidertypes";
import { resolveAISource } from "../registry/providerResolver";

export function useAIProviderSelection(providers: AIProviderSource[], connections: AIConnection[], initial?: string) {
  const [sourceId, setSourceId] = useState(initial || "");
  const selected = useMemo(() => {
    if (!sourceId) return null;
    try { return resolveAISource(sourceId, providers, connections); } catch { return null; }
  }, [sourceId, providers, connections]);
  const select = useCallback((id: string) => setSourceId(id), []);
  return { sourceId, selected, select };
}
