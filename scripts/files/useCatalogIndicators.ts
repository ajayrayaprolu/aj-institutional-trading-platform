// File : src/charts/useCatalogIndicators.ts
//======================================================
// React glue: draws every catalogue indicator that is switched on for this
// chart. Call it once in ChartEngine, after the existing indicator effects:
//
//     useCatalogIndicators(chart, candles, chartId, symbol, quickTrade?.datasource);
//======================================================
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { IChartApi } from "lightweight-charts";
import type { Candle } from "../types/Candle";
import {
    CatalogEnabledStore,
    CatalogNoticeStore,
    CatalogParamsStore,
    MODULE_INDICATORS
} from "../indicators/_catalog/IndicatorCatalog";
import { IndicatorDataBus } from "../indicators/_catalog/IndicatorDataBus";
import { CatalogChartLayer } from "./CatalogChartLayer";

export function useCatalogIndicators(
    chart: { readonly current: IChartApi | null },
    candles: readonly Candle[],
    chartId: string,
    symbol = "",
    datasource = ""
): void {
    const enabledAll = useSyncExternalStore(CatalogEnabledStore.subscribe, CatalogEnabledStore.getSnapshot, CatalogEnabledStore.getSnapshot);
    const paramsAll = useSyncExternalStore(CatalogParamsStore.subscribe, CatalogParamsStore.getSnapshot, CatalogParamsStore.getSnapshot);
    // async indicators (OI Profile) bump this when new data arrives
    const dataVersion = useSyncExternalStore(IndicatorDataBus.subscribe, IndicatorDataBus.getVersion, IndicatorDataBus.getVersion);
    const layer = useRef<CatalogChartLayer | null>(null);
    const enabledIds = enabledAll[chartId] ?? CatalogEnabledStore.idsFor(chartId);

    useEffect(() => {
        const c = chart.current;
        if (!c) return;
        layer.current ??= new CatalogChartLayer();
        const last = candles.length ? Number(candles[candles.length - 1].close) : Number.NaN;
        const ctx = { chartId, symbol, spot: last, datasource };
        const active = MODULE_INDICATORS
            .filter(e => enabledIds.includes(e.id))
            .map(entry => ({ entry, params: CatalogParamsStore.get(entry), ctx }));
        layer.current.sync(c, candles, active, (id, notice) => CatalogNoticeStore.set(chartId, id, notice));
    }, [chart, candles, enabledIds, paramsAll, chartId, symbol, datasource, dataVersion]);

    useEffect(() => () => {
        layer.current?.dispose();
        layer.current = null;
    }, []);
}
