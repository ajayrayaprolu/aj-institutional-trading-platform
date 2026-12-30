// The original catalogue cards, plus every other indicator found in src/indicators.
import { useEffect, useMemo, useState } from "react";
import { api } from "./aiProviderLatency";
import { displayName } from "./indicatorNames";

export interface CatalogueItem { name: string; category: string; source: string; description: string }
interface Found { name: string; group: string; file: string; description?: string }

// Files the original cards already describe.
const COVERED = new Set(["AJIndicator/", "EMA.ts", "VWAP.ts", "RSI.ts", "ATR.ts", "ADX/", "SuperTrend.ts", "CVD.ts", "BOS.ts", "CHOCH.ts", "LiquiditySweep.ts", "FVG.ts"]);

export function useIndicatorList(base: readonly CatalogueItem[], search: string) {
  const [found, setFound] = useState<Found[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ builtin: Found[] }>("/api/custom-indicators")
      .then(data => setFound(data.builtin ?? []))
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  const items = useMemo(() => {
    const extra: CatalogueItem[] = [];
    for (const item of found) {
      if (COVERED.has(item.file)) continue;
      const openAlgo = item.file.startsWith("Openalgo/");
      const name = displayName(item.file, item.name);
      extra.push({
        name: openAlgo ? `${name} (OpenAlgo)` : name,
        category: openAlgo ? "OpenAlgo" : item.group === "Core" ? "Indicator" : item.group,
        source: `src/indicators/${item.file}`,
        description: item.description ?? `${name} indicator.`,
      });
      if (item.file === "AJSpotSniper/") {
        extra.push({ name: "AJ Spot Mentor", category: "AJ Core", source: "src/indicators/AJSpotSniper/AJSpotMentorEngine.ts", description: "AJ Spot Mentor engine." });
      }
    }
    const query = search.trim().toLowerCase();
    const all = [...base, ...extra.sort((a, b) => a.name.localeCompare(b.name))];
    // OpenAlgo is a long list, so it only appears in search results.
    if (!query) return all.filter(item => item.category !== "OpenAlgo");
    return all.filter(item => `${item.name} ${item.category} ${item.source} ${item.description}`.toLowerCase().includes(query));
  }, [base, found, search]);

  return { items, error };
}
