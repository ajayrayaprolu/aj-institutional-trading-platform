// File : src/charts/OIProfilePrimitive.ts
//======================================================
// Draws the OI Profile on a lightweight-charts series:
//  - Call OI (red) just above each strike line, Put OI (green) just below it
//  - bars are anchored to the right edge of the chart and grow to the left
//  - hovering a bar opens a box left of the cursor:
//      Expiry / Strike / CE OI / CE OI Chg / PE OI / PE OI Chg
//
// The layout, hit-testing, number formatting and canvas drawing are plain
// functions (no chart needed) so they can be tested on their own.
//======================================================
import type {
    IChartApi,
    IPrimitivePaneRenderer,
    IPrimitivePaneView,
    ISeriesApi,
    ISeriesPrimitive,
    MouseEventParams,
    SeriesAttachedParameter,
    SeriesType,
    Time
} from "lightweight-charts";
import type { OIProfileSnapshot, OIStrikeRow } from "../indicators/_catalog/IndicatorMeta";

//--------------------------------------------------
// formatting (Indian units, as in the TradingView tooltip)
//--------------------------------------------------
export function formatOI(v: number): string {
    const a = Math.abs(v);
    const sign = v < 0 ? "-" : "";
    if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2)} L`;
    return `${sign}${a.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

/** Positive changes are compact like OI; negative changes are written in full (as the reference tooltip does). */
export function formatOIChange(v: number): string {
    if (v >= 0) return formatOI(v);
    return `-${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatStrike(v: number): string {
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

//--------------------------------------------------
// layout
//--------------------------------------------------
export interface OIProfileOptions {
    showChange: boolean;
    strikesCount: number;
    spot: number;
}

export interface OILayoutRow {
    row: OIStrikeRow;
    y: number;
    ceValue: number;
    peValue: number;
    ceLen: number;
    peLen: number;
}

export interface OILayout {
    rows: OILayoutRow[];
    width: number;
    height: number;
    barH: number;
    maxBarW: number;
}

export function layoutOIRows(
    snapshot: OIProfileSnapshot,
    opts: OIProfileOptions,
    priceToY: (price: number) => number | null,
    width: number,
    height: number
): OILayout {
    const sorted = [...snapshot.rows]
        .filter(r => Number.isFinite(r.strike))
        .sort((a, b) => a.strike - b.strike);

    // strikes around the current price: strikesCount on each side of the nearest strike
    let atm = Math.floor(sorted.length / 2);
    if (Number.isFinite(opts.spot) && sorted.length) {
        let best = Infinity;
        sorted.forEach((r, i) => {
            const d = Math.abs(r.strike - opts.spot);
            if (d < best) { best = d; atm = i; }
        });
    }
    const n = Math.max(1, opts.strikesCount);
    const used = sorted.slice(Math.max(0, atm - n), Math.min(sorted.length, atm + n + 1));

    const valueOf = (r: OIStrikeRow): [number, number] =>
        opts.showChange ? [r.ceOiChg, r.peOiChg] : [r.ceOi, r.peOi];

    let maxAbs = 0;
    for (const r of used) {
        const [c, p] = valueOf(r);
        maxAbs = Math.max(maxAbs, Math.abs(c), Math.abs(p));
    }
    if (!(maxAbs > 0)) maxAbs = 1;

    const maxBarW = Math.max(30, Math.min(width * 0.22, 170));

    const pos = used.map(r => ({ r, y: priceToY(r.strike) }));
    let minGap = Infinity;
    for (let i = 1; i < pos.length; i++) {
        const a = pos[i - 1].y;
        const b = pos[i].y;
        if (a !== null && b !== null) {
            const gap = Math.abs(a - b);
            if (gap > 0.5) minGap = Math.min(minGap, gap);
        }
    }
    const barH = Number.isFinite(minGap) ? Math.max(2, Math.min(9, minGap * 0.42)) : 6;

    const rows: OILayoutRow[] = [];
    for (const { r, y } of pos) {
        if (y === null || y < -20 || y > height + 20) continue;
        const [ceValue, peValue] = valueOf(r);
        const len = (v: number) => (v === 0 ? 0 : Math.max(1.5, (Math.abs(v) / maxAbs) * maxBarW));
        rows.push({ row: r, y, ceValue, peValue, ceLen: len(ceValue), peLen: len(peValue) });
    }
    return { rows, width, height, barH, maxBarW };
}

/** The strike row under the cursor, if the cursor is on the bar area. */
export function findHoverRow(layout: OILayout, pointer: { x: number; y: number } | null): OILayoutRow | null {
    if (!pointer) return null;
    if (pointer.x < layout.width - layout.maxBarW - 6 || pointer.x > layout.width + 2) return null;
    let best: OILayoutRow | null = null;
    let bestD = Infinity;
    for (const r of layout.rows) {
        const d = Math.abs(pointer.y - r.y);
        if (d <= layout.barH + 1 && d < bestD) { best = r; bestD = d; }
    }
    return best;
}

//--------------------------------------------------
// drawing (plain canvas calls in chart-pane pixel coordinates)
//--------------------------------------------------
const CE_FILL = "rgba(239, 83, 80, 0.38)";
const CE_STROKE = "#ef5350";
const PE_FILL = "rgba(38, 166, 154, 0.38)";
const PE_STROKE = "#26a69a";
const FONT = "12px -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function drawBar(
    ctx: CanvasRenderingContext2D,
    x: number, y: number, w: number, h: number,
    value: number, fill: string, stroke: string, hot: boolean
): void {
    if (w <= 0) return;
    if (value >= 0) {
        ctx.fillStyle = hot ? stroke : fill;
        ctx.globalAlpha = hot ? 0.75 : 1;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    if (value < 0) ctx.setLineDash([3, 2]);   // negative change = hollow, dashed bar
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    ctx.setLineDash([]);
}

export function drawOIProfile(
    ctx: CanvasRenderingContext2D,
    layout: OILayout,
    hover: OILayoutRow | null,
    pointer: { x: number; y: number } | null,
    expiry: string
): void {
    ctx.save();
    const right = layout.width - 1;
    for (const r of layout.rows) {
        const hot = hover === r;
        drawBar(ctx, right - r.ceLen, r.y - layout.barH - 0.5, r.ceLen, layout.barH, r.ceValue, CE_FILL, CE_STROKE, hot);
        drawBar(ctx, right - r.peLen, r.y + 0.5, r.peLen, layout.barH, r.peValue, PE_FILL, PE_STROKE, hot);
    }

    if (hover && pointer) {
        const lines: Array<[string, string, string]> = [
            ["Expiry:", expiry, "#d1d4dc"],
            ["Strike:", formatStrike(hover.row.strike), "#d1d4dc"],
            ["CE OI:", formatOI(hover.row.ceOi), CE_STROKE],
            ["CE OI Chg:", formatOIChange(hover.row.ceOiChg), CE_STROKE],
            ["PE OI:", formatOI(hover.row.peOi), PE_STROKE],
            ["PE OI Chg:", formatOIChange(hover.row.peOiChg), PE_STROKE]
        ];
        ctx.font = FONT;
        const pad = 12;
        const lineH = 21;
        const labelW = Math.max(...lines.map(l => ctx.measureText(l[0]).width));
        const valueW = Math.max(...lines.map(l => ctx.measureText(l[1]).width));
        const boxW = Math.ceil(pad * 2 + labelW + 8 + valueW);
        const boxH = pad * 2 - 6 + lines.length * lineH;
        const boxLeft = Math.max(4, pointer.x - 32 - boxW);
        const boxTop = Math.min(Math.max(4, pointer.y - boxH / 2), Math.max(4, layout.height - boxH - 4));

        ctx.fillStyle = "rgba(30, 34, 45, 0.96)";
        ctx.strokeStyle = "#2a2e39";
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(boxLeft, boxTop, boxW, boxH, 6);
        else ctx.rect(boxLeft, boxTop, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        ctx.textBaseline = "middle";
        lines.forEach(([label, value, color], i) => {
            const ly = boxTop + pad - 3 + lineH / 2 + i * lineH;
            ctx.fillStyle = "#9db2bd";
            ctx.fillText(label, boxLeft + pad, ly);
            ctx.fillStyle = color;
            ctx.fillText(value, boxLeft + pad + labelW + 8, ly);
        });
    }
    ctx.restore();
}

//--------------------------------------------------
// lightweight-charts primitive
//--------------------------------------------------
interface MediaScope {
    context: CanvasRenderingContext2D;
    mediaSize: { width: number; height: number };
}
interface MediaTarget {
    useMediaCoordinateSpace<T>(callback: (scope: MediaScope) => T): T;
}

export class OIProfilePrimitive implements ISeriesPrimitive<Time> {
    private snapshot: OIProfileSnapshot | null = null;
    private opts: OIProfileOptions = { showChange: false, strikesCount: 20, spot: Number.NaN };
    private series: ISeriesApi<SeriesType> | null = null;
    private chart: IChartApi | null = null;
    private requestUpdate: (() => void) | null = null;
    private pointer: { x: number; y: number } | null = null;
    private readonly view: IPrimitivePaneView;

    private readonly onMove = (param: MouseEventParams<Time>): void => {
        const next = param.point ? { x: param.point.x, y: param.point.y } : null;
        const hadHover = this.lastHover !== null;
        this.pointer = next;
        // redraw only when the cursor is on the bars or just left them
        if (next !== null || hadHover) this.requestUpdate?.();
    };
    private lastHover: OILayoutRow | null = null;

    constructor() {
        const renderer: IPrimitivePaneRenderer = {
            draw: (target) => {
                (target as unknown as MediaTarget).useMediaCoordinateSpace(({ context, mediaSize }) => {
                    this.drawInto(context, mediaSize.width, mediaSize.height);
                });
            }
        };
        this.view = { zOrder: () => "top", renderer: () => renderer };
    }

    attached(param: SeriesAttachedParameter<Time>): void {
        this.series = param.series;
        this.chart = param.chart;
        this.requestUpdate = param.requestUpdate;
        param.chart.subscribeCrosshairMove(this.onMove);
    }

    detached(): void {
        this.chart?.unsubscribeCrosshairMove(this.onMove);
        this.series = null;
        this.chart = null;
        this.requestUpdate = null;
    }

    paneViews(): readonly IPrimitivePaneView[] {
        return [this.view];
    }

    updateAllViews(): void {
        // layout is computed while drawing, from the live price scale
    }

    setData(snapshot: OIProfileSnapshot, opts: OIProfileOptions): void {
        this.snapshot = snapshot;
        this.opts = opts;
        this.requestUpdate?.();
    }

    private drawInto(ctx: CanvasRenderingContext2D, width: number, height: number): void {
        const series = this.series;
        if (!series || !this.snapshot) return;
        const layout = layoutOIRows(
            this.snapshot,
            this.opts,
            price => {
                const y = series.priceToCoordinate(price);
                return y === null ? null : Number(y);
            },
            width,
            height
        );
        const hover = findHoverRow(layout, this.pointer);
        this.lastHover = hover;
        drawOIProfile(ctx, layout, hover, this.pointer, this.snapshot.expiry);
    }
}
