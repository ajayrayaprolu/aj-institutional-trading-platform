//===============================================================
// File: src\services\AIProviders\hooks\useAIProviders.ts
//===============================================================
import { useCallback, useEffect, useState } from "react";
import type { AIProviderConfig } from "../types/aiProvidertypes";
import { providerConfigService } from "../storage/providerConfigService";

export function useAIProviders() {
  const [config, setConfig] = useState<AIProviderConfig>({
    providers: [],
    connections: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await providerConfigService.get();
      setConfig(result);
    } catch (e: unknown) {
      setError(
        e instanceof Error
          ? e.message
          : "Unable to load AI providers."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    providerConfigService
      .get()
      .then((result) => {
        if (active) {
          setConfig(result);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (active) {
          setError(
            e instanceof Error
              ? e.message
              : "Unable to load AI providers."
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return { ...config, loading, error, refresh };
}