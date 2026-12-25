//===============================================================
// File: src\services\AIProviders\hooks\useAIModels.ts
//===============================================================
//===============================================================
// File: src\services\AIProviders\hooks\useAIModels.ts
//===============================================================
import { useEffect, useState } from "react";
import type { AIModel } from "../types/aiModeltypes";
import { providerConfigService } from "../storage/providerConfigService";

export function useAIModels(connectionId?: string) {
  const [models, setModels] = useState<AIModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (!connectionId) {
      return () => {
        active = false;
      };
    }

    void (async () => {
      await Promise.resolve();

      if (!active) return;

      setLoading(true);
      setError(null);

      try {
        const result = await providerConfigService.discoverModels(connectionId);
        if (active) setModels(result.models);
      } catch (e: unknown) {
        if (active) {
          setError(e instanceof Error ? e.message : "Model discovery failed.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [connectionId]);

  return {
    models: connectionId ? models : [],
    loading: connectionId ? loading : false,
    error: connectionId ? error : null,
  };
}