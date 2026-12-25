//======================================================
// src/indicators/AJSpotSniper/TradeLevelSegmentsPrimitive.ts
// AJ-SPOT+SNIPER trade levels, SARMA / TradingView look:
//   a SHORT line at the price, label directly UNDER the line. No full-width lines.
//   - pinRight (newest trade): line runs to a few bars past the last candle, label starts at the last candle
//   - otherwise (previous trade): line sits where the trade happened (entry bar -> exit bar), label at the exit bar
// One primitive draws every level (one draw call, no attach/detach churn). ChartEngine API is unchanged:
//   new TradeLevelSegmentsPrimitive(chart, candleSeries); update(segments); destroy();
// Console helper:  __ajTL  ->  { segments, drawn, offscreen, skipped }
//======================================================

import type {
    IChartApi,
    ISeriesApi,
    ISeriesPrimitive,
    SeriesType,
    Time
} from "lightweight-charts";

export type TradeLevelKind = "entry" | "reentry" | "sl" | "resl" | "tsl" | "tp" | "tp3";

export interface TradeLevelSegment {
    id: string;
    tradeId: number;
    kind: TradeLevelKind;
    from: number;               // epoch seconds, entry bar
    to: number;                 // epoch seconds, last bar of the trade
    startIdx?: number;          // index fallbacks (candle array given to the engine)
    endIdx?: number;
    anchorIdx?: number;         // index of the newest bar
    anchorTime?: number;        // epoch seconds of the newest bar
    pinRight?: boolean;         // newest trade: pinned to the right edge
    dim?: boolean;              // closed trade: faded
    price: number;
    color: string;
    style: "solid" | "dashed";
    label: string;
    connectFromPrice?: number;  // kept for compatibility, not drawn
    icon?: "target";
}

interface BitmapScope {
    context: CanvasRenderingContext2D;
    horizontalPixelRatio: number;
    verticalPixelRatio: number;
    mediaSize: { width: number; height: number };
}

interface DrawTarget {
    useBitmapCoordinateSpace<T>(f: (scope: BitmapScope) => T): T;
}

interface PlacedTag {
    seg: TradeLevelSegment;
    y: number;
    left: number;
}

const TAG_HEIGHT = 16;
const TAG_GAP = 1;
const MAX_LEN_BARS = 14;       // a line is never longer than this many bars
const EXTEND_PINNED = 4;       // pinned line runs this many bars past the newest candle
const EXTEND_PAST = 1.5;       // previous trade: bars past its exit bar

export interface TradeLineDiag {
    segments: number;
    drawn: number;
    offscreen: number;
    skipped: number;
    at: number;
}

export class TradeLevelSegmentsPrimitive {

    private segments: TradeLevelSegment[] = [];
    private requestUpdate: (() => void) | null = null;
    private alive = true;

    private readonly chart: IChartApi;
    private readonly series: ISeriesApi<SeriesType>;

    private readonly paneView: {
        zOrder: () => "top";
        renderer: () => { draw: (target: DrawTarget) => void };
    };

    constructor(chart: IChartApi, series: ISeriesApi<SeriesType>) {
        this.chart = chart;
        this.series = series;
        this.paneView = {
            zOrder: (): "top" => "top",
            renderer: () => ({ draw: (target: DrawTarget) => this.draw(target) })
        };
        series.attachPrimitive(this as unknown as ISeriesPrimitive<Time>);
    }

    // ---- lightweight-charts primitive contract ----
    attached(param: { requestUpdate: () => void }): void {
        this.requestUpdate = param.requestUpdate;
        this.requestUpdate();
    }

    detached(): void {
        this.requestUpdate = null;
    }

    paneViews(): readonly unknown[] {
        return [this.paneView];
    }

    updateAllViews(): void {
        // coordinates are resolved at draw time
    }

    // ---- ChartEngine API ----
    update(segments: readonly TradeLevelSegment[]): void {
        this.segments = segments.filter(s => s && Number.isFinite(s.price) && Number.isFinite(s.from));
        this.requestUpdate?.();
    }

    destroy(): void {
        if (!this.alive) return;
        this.alive = false;
        this.segments = [];
        try {
            this.series.detachPrimitive(this as unknown as ISeriesPrimitive<Time>);
        } catch {
            // chart already removed
        }
    }

    // x of a bar: by time (the chart and the engine use the same epoch seconds); by index as a fallback
    private barX(time: number | undefined, idx: number | undefined, anchorIdx: number | undefined, dataLen: number): number | null {
        const ts = this.chart.timeScale();
        if (time !== undefined && Number.isFinite(time)) {
            const x = ts.timeToCoordinate(time as Time);
            if (x !== null) return x as number;
        }
        if (idx !== undefined && anchorIdx !== undefined && dataLen > 0) {
            const x = ts.logicalToCoordinate(((dataLen - 1) - (anchorIdx - idx)) as never);
            if (x !== null) return x as number;
        }
        return null;
    }

    private draw(target: DrawTarget): void {

        if (!this.alive) return;

        target.useBitmapCoordinateSpace((scope: BitmapScope) => {

            const diag: TradeLineDiag = { segments: this.segments.length, drawn: 0, offscreen: 0, skipped: 0, at: Date.now() };
            (globalThis as unknown as { __ajTL?: TradeLineDiag }).__ajTL = diag;
            if (this.segments.length === 0) return;

            const ctx = scope.context;
            const rx = scope.horizontalPixelRatio;
            const ry = scope.verticalPixelRatio;
            const paneWidth = scope.mediaSize.width;
            const paneHeight = scope.mediaSize.height;
            const ts = this.chart.timeScale();

            let dataLen: number;
            try {
                const d = (this.series as unknown as { data?: () => readonly unknown[] }).data;
                dataLen = typeof d === "function" ? d.call(this.series).length : 0;
            } catch {
                dataLen = 0;
            }

            let spacing: number;
            try {
                spacing = (ts.options() as { barSpacing?: number }).barSpacing ?? 6;
            } catch {
                spacing = 6;
            }

            const tags: PlacedTag[] = [];

            ctx.save();
            ctx.lineCap = "butt";

            for (const s of this.segments) {

                const y = this.series.priceToCoordinate(s.price);
                if (y === null) { diag.skipped++; continue; }

                const lastX = this.barX(s.anchorTime, s.anchorIdx, s.anchorIdx, dataLen);
                const startX = this.barX(s.from, s.startIdx, s.anchorIdx, dataLen);
                const endX = s.pinRight
                    ? lastX
                    : this.barX(s.to, s.endIdx, s.anchorIdx, dataLen);

                if (endX === null) { diag.skipped++; continue; }

                const x2 = endX + (s.pinRight ? EXTEND_PINNED : EXTEND_PAST) * spacing;
                let x1 = startX === null ? endX - MAX_LEN_BARS * spacing : startX;
                x1 = Math.max(x1, endX - MAX_LEN_BARS * spacing, 0);
                const x2c = Math.min(x2, paneWidth - 2);

                if (x2 < 0 || x1 > paneWidth || x2c <= x1) { diag.offscreen++; continue; }
                if (y < -TAG_HEIGHT || y > paneHeight + TAG_HEIGHT) { diag.offscreen++; continue; }

                ctx.globalAlpha = s.dim ? 0.55 : 1;
                ctx.strokeStyle = s.color;
                ctx.lineWidth = Math.max(1, 1.6 * ry);
                ctx.setLineDash(s.style === "dashed" ? [6 * rx, 4 * rx] : []);
                ctx.beginPath();
                ctx.moveTo(x1 * rx, y * ry);
                ctx.lineTo(x2c * rx, y * ry);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.globalAlpha = 1;

                diag.drawn++;
                if (s.label) tags.push({ seg: s, y, left: Math.min(endX, x2c) });
            }

            // labels directly UNDER their line; moved down when they would overlap another label
            ctx.font = `bold ${11 * ry}px sans-serif`;
            ctx.textBaseline = "middle";
            tags.sort((p, q) => p.y - q.y);
            const placed: { l: number; r: number; t: number; b: number }[] = [];

            for (const t of tags) {

                const text = (t.seg.icon === "target" ? "\u25CE " : "") + t.seg.label;
                const w = ctx.measureText(text).width / rx + 10;
                const left = Math.max(0, Math.min(t.left, paneWidth - w - 2));
                let top = t.y + 1;

                for (let guard = 0; guard < 40; guard++) {
                    const hit = placed.find(p => left < p.r && left + w > p.l && top < p.b + TAG_GAP && top + TAG_HEIGHT > p.t);
                    if (!hit) break;
                    top = hit.b + TAG_GAP;
                }
                placed.push({ l: left, r: left + w, t: top, b: top + TAG_HEIGHT });

                ctx.globalAlpha = t.seg.dim ? 0.7 : 1;
                ctx.fillStyle = t.seg.color;
                this.roundRect(ctx, left * rx, top * ry, w * rx, TAG_HEIGHT * ry, 3 * rx);
                ctx.fill();
                ctx.globalAlpha = 1;

                ctx.fillStyle = "#ffffff";
                ctx.textAlign = "left";
                ctx.fillText(text, (left + 5) * rx, (top + TAG_HEIGHT / 2) * ry);
            }

            ctx.restore();
        });
    }

    private roundRect(
        ctx: CanvasRenderingContext2D,
        x: number, y: number, w: number, h: number, r: number
    ): void {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }
}
