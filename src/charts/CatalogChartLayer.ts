// File : src/charts/CatalogChartLayer.ts
//======================================================
// Draws auto-registered indicators on a lightweight-charts chart.
// Plain class (no React) so it can be tested with a fake chart.
//
//  - overlay indicators draw on the price pane
//  - "separate" indicators get their own pane below (like RSI / ADX today)
//  - markers and the OI Profile are attached to an invisible helper line so
//    the existing candle-series markers / primitives are never touched
//======================================================
import {
    HistogramSeries,
    LineSeries,
    createSeriesMarkers,
    type IChartApi,
    type ISeriesApi,
    type ISeriesMarkersPluginApi,
    type SeriesMarker,
    type SeriesType,
    type Time,
    type UTCTimestamp
} from "lightweight-charts";
import type { Candle } from "../types/Candle";
import type { IndicatorContext, IndicatorParams, IndicatorPlot, PlotSeriesSpec } from "../indicators/_catalog/IndicatorMeta";
import type { ModuleEntry } from "../indicators/_catalog/IndicatorCatalog";
import { OIProfilePrimitive } from "./OIProfilePrimitive";

export interface LayerDeps {
    LineSeries: typeof LineSeries;
    HistogramSeries: typeof HistogramSeries;
    createSeriesMarkers: typeof createSeriesMarkers;
}

const DEFAULT_DEPS: LayerDeps = { LineSeries, HistogramSeries, createSeriesMarkers };
const PANE_HEIGHT = 100;

export interface ActiveIndicator {
    entry: ModuleEntry;
    params: IndicatorParams;
    ctx?: IndicatorContext;
}

type DrawnSpec = Extract<PlotSeriesSpec, { kind: "line" | "histogram" }>;

interface Handle {
    series: Map<string, ISeriesApi<SeriesType>>;
    carrier: ISeriesApi<SeriesType> | null;
    markers: ISeriesMarkersPluginApi<Time> | null;
    oi: OIProfilePrimitive | null;
    separate: boolean;
}

/** ascending by time, one point per time (last wins), finite numbers only */
function cleanPoints<T extends { time: number; value?: number }>(pts: readonly T[]): T[] {
    const ok = pts
        .filter(p => Number.isFinite(p.time) && (p.value === undefined || Number.isFinite(p.value)))
        .sort((a, b) => a.time - b.time);
    const out: T[] = [];
    for (const p of ok) {
        if (out.length && out[out.length - 1].time === p.time) out[out.length - 1] = p;
        else out.push(p);
    }
    return out;
}

const asTime = (t: number): UTCTimestamp => t as UTCTimestamp;

export class CatalogChartLayer {
    private readonly deps: LayerDeps;
    private readonly handles = new Map<string, Handle>();
    private owner: IChartApi | null = null;

    constructor(deps: LayerDeps = DEFAULT_DEPS) {
        this.deps = deps;
    }

    sync(
        chart: IChartApi,
        candles: readonly Candle[],
        active: readonly ActiveIndicator[],
        onNotice: (id: string, notice: string | undefined) => void
    ): void {
        // a different chart instance: old handles belong to a disposed chart
        if (this.owner !== chart) {
            this.handles.clear();
            this.owner = chart;
        }

        const wanted = new Set(active.map(a => a.entry.id));
        for (const [id, h] of [...this.handles]) {
            if (!wanted.has(id)) {
                this.teardown(chart, h);
                this.handles.delete(id);
                onNotice(id, undefined);
            }
        }
        for (const a of active) this.apply(chart, candles, a, onNotice);
    }

    dispose(): void {
        const chart = this.owner;
        if (chart) for (const h of this.handles.values()) this.teardown(chart, h);
        this.handles.clear();
        this.owner = null;
    }

    //--------------------------------------------------
    private apply(
        chart: IChartApi,
        candles: readonly Candle[],
        a: ActiveIndicator,
        onNotice: (id: string, notice: string | undefined) => void
    ): void {
        const id = a.entry.id;

        let plot: IndicatorPlot;
        try {
            plot = a.entry.plot(candles, a.params, a.ctx);
        } catch (err) {
            console.error(`[CatalogChartLayer] ${id} plot() failed`, err);
            plot = { series: [], notice: "Indicator error (see console)" };
        }
        onNotice(id, plot.notice);

        let h = this.handles.get(id);

        // nothing to draw: make sure nothing is left on the chart (and no empty pane)
        if (!plot.series.length || !candles.length) {
            if (h) { this.teardown(chart, h); this.handles.delete(id); }
            return;
        }

        if (!h) {
            h = { series: new Map(), carrier: null, markers: null, oi: null, separate: a.entry.meta.pane === "separate" };
            this.handles.set(id, h);
        }

        // pane for "separate" indicators: create once, then reuse
        let paneIndex = 0;
        if (h.separate) {
            const first = h.series.values().next();
            if (first.done) {
                const pane = chart.addPane(true);
                pane.setHeight(PANE_HEIGHT);
                paneIndex = chart.panes().length - 1;
            } else {
                paneIndex = first.value.getPane().paneIndex();
            }
        }

        const seen = new Set<string>();
        let wantsMarkers = false;
        let wantsOI = false;

        for (const spec of plot.series) {
            if (spec.kind === "markers") {
                wantsMarkers = true;
                this.applyMarkers(chart, h, candles, spec);
                continue;
            }
            if (spec.kind === "oiProfile") {
                wantsOI = true;
                this.applyOI(chart, h, candles, spec);
                continue;
            }
            seen.add(spec.id);
            let s = h.series.get(spec.id);
            if (!s) {
                s = this.createSeries(chart, spec, paneIndex);
                h.series.set(spec.id, s);
            } else {
                this.updateOptions(s, spec);
            }
            if (spec.kind === "line") {
                (s as ISeriesApi<"Line">).setData(
                    cleanPoints(spec.data).map(p => ({ time: asTime(p.time), value: p.value }))
                );
            } else {
                (s as ISeriesApi<"Histogram">).setData(
                    cleanPoints(spec.data).map(p => ({ time: asTime(p.time), value: p.value, color: p.color }))
                );
            }
        }

        // series that the indicator no longer produces
        for (const [sid, s] of [...h.series]) {
            if (!seen.has(sid)) { chart.removeSeries(s); h.series.delete(sid); }
        }
        if (!wantsMarkers) this.dropMarkers(h);
        if (!wantsOI) this.dropOI(h);
        if (!wantsMarkers && !wantsOI) this.dropCarrier(chart, h);
    }

    private createSeries(chart: IChartApi, spec: DrawnSpec, paneIndex: number): ISeriesApi<SeriesType> {
        if (spec.kind === "line") {
            return chart.addSeries(this.deps.LineSeries, {
                color: spec.color,
                lineWidth: (spec.lineWidth ?? 2) as 1 | 2 | 3 | 4,
                lineStyle: spec.lineStyle ?? 0,
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            }, paneIndex) as unknown as ISeriesApi<SeriesType>;
        }
        return chart.addSeries(this.deps.HistogramSeries, {
            color: spec.color,
            priceFormat: { type: "volume" },
            lastValueVisible: false,
            priceLineVisible: false
        }, paneIndex) as unknown as ISeriesApi<SeriesType>;
    }

    private updateOptions(s: ISeriesApi<SeriesType>, spec: DrawnSpec): void {
        if (spec.kind === "line") {
            (s as ISeriesApi<"Line">).applyOptions({
                color: spec.color,
                lineWidth: (spec.lineWidth ?? 2) as 1 | 2 | 3 | 4,
                lineStyle: spec.lineStyle ?? 0
            });
        } else {
            (s as ISeriesApi<"Histogram">).applyOptions({ color: spec.color });
        }
    }

    /** Invisible line on the price pane that markers / the OI profile hang on. */
    private ensureCarrier(chart: IChartApi, h: Handle, candles: readonly Candle[]): ISeriesApi<SeriesType> {
        if (!h.carrier) {
            h.carrier = chart.addSeries(this.deps.LineSeries, {
                color: "rgba(0,0,0,0)",
                lineWidth: 1,
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            }, 0) as unknown as ISeriesApi<SeriesType>;
        }
        (h.carrier as ISeriesApi<"Line">).setData(
            cleanPoints(candles.map(c => ({ time: c.time, value: c.close })))
                .map(p => ({ time: asTime(p.time), value: p.value }))
        );
        return h.carrier;
    }

    private applyMarkers(
        chart: IChartApi,
        h: Handle,
        candles: readonly Candle[],
        spec: Extract<PlotSeriesSpec, { kind: "markers" }>
    ): void {
        const carrier = this.ensureCarrier(chart, h, candles);
        if (!h.markers) h.markers = this.deps.createSeriesMarkers(carrier, []);
        const marks: SeriesMarker<Time>[] = cleanPoints(spec.data).map(m => ({
            time: asTime(m.time),
            position: m.position,
            shape: m.shape,
            color: m.color,
            text: m.text
        }));
        h.markers.setMarkers(marks);
    }

    private applyOI(
        chart: IChartApi,
        h: Handle,
        candles: readonly Candle[],
        spec: Extract<PlotSeriesSpec, { kind: "oiProfile" }>
    ): void {
        const carrier = this.ensureCarrier(chart, h, candles);
        if (!h.oi) {
            h.oi = new OIProfilePrimitive();
            carrier.attachPrimitive(h.oi);
        }
        h.oi.setData(spec.snapshot, {
            showChange: spec.showChange,
            strikesCount: spec.strikesCount,
            spot: spec.spot
        });
    }

    private dropMarkers(h: Handle): void {
        if (!h.markers) return;
        try { h.markers.detach(); } catch { /* chart already gone */ }
        h.markers = null;
    }

    private dropOI(h: Handle): void {
        if (!h.oi) return;
        try { h.carrier?.detachPrimitive(h.oi); } catch { /* chart already gone */ }
        h.oi = null;
    }

    private dropCarrier(chart: IChartApi, h: Handle): void {
        if (!h.carrier) return;
        try { chart.removeSeries(h.carrier); } catch { /* chart already gone */ }
        h.carrier = null;
    }

    private teardown(chart: IChartApi, h: Handle): void {
        try {
            const first = h.series.values().next();
            const paneIndex = h.separate && !first.done ? first.value.getPane().paneIndex() : -1;
            this.dropMarkers(h);
            this.dropOI(h);
            this.dropCarrier(chart, h);
            for (const s of h.series.values()) chart.removeSeries(s);
            h.series.clear();
            if (paneIndex > 0 && chart.panes().length > 1) chart.removePane(paneIndex);
        } catch {
            // chart already disposed (unmount): nothing left to clean
            h.series.clear();
        }
    }
}
